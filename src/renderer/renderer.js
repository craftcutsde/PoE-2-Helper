'use strict';

const $ = (id) => document.getElementById(id);
let campaign = null;
let state = null;
let manualPos = null; // set by prev/next; cleared on zone change
let lastZoneKey = null;

const flat = []; // [{act, index, zone, actData}]
function routeIndex(pos) {
  return pos ? flat.findIndex((f) => f.act === pos.act && f.index === pos.index) : -1;
}

// Full XP while the area level is within 3 + floor(level / 16) of your
// level. Outside of it the classic Path of Exile curve applies (approximation).
function xpBand(charLevel, areaLevel) {
  if (charLevel == null || areaLevel == null) return null;
  const range = 3 + Math.floor(charLevel / 16);
  const diff = charLevel - areaLevel;
  const excess = Math.max(0, Math.abs(diff) - range);
  const pct = excess === 0 ? 100 : Math.round(100 * Math.pow((range + 5) / (range + 5 + Math.pow(excess, 2.5)), 1.5));
  return { status: excess === 0 ? 'ok' : diff > 0 ? 'over' : 'under', diff, range, excess, pct };
}

function rewardId(act, index, i) {
  return `${act}-${index}-${i}`;
}

// A reward counts as done when you ticked it, or when a quest dialogue that
// only appears on completion is in the log ("aus Log"). Nothing is assumed
// from zone progress. Boss fights in the log are only a hint.
function isRewardDone(id) {
  const explicit = state && state.progress.rewards[id];
  if (explicit === true || explicit === false) return explicit;
  return isConfirmed(id);
}

function isConfirmed(id) {
  const ch = state && state.snapshot && state.snapshot.character;
  return !!(ch && ch.confirmed && ch.confirmed.includes(id));
}

function hasEvidence(id) {
  const ch = state && state.snapshot && state.snapshot.character;
  return !!(ch && ch.evidence && ch.evidence.includes(id));
}

// Area level as seen in your log (it can differ from guides), else the guide value.
function levelOf(f) {
  const obs = state && state.snapshot && state.snapshot.observedLevels;
  const seen = obs && obs[`${f.act}-${f.index}`];
  return seen != null ? seen : f.zone.areaLevel;
}

function isVisited(f) {
  const ch = state && state.snapshot && state.snapshot.character;
  return !!(ch && f && ch.visited.includes(`${f.act}-${f.index}`));
}

function missingRequirements(f) {
  const reqs = f.zone.requires || [];
  return reqs.filter((name) => !flat.some((g) => g.act === f.act && g.zone.name === name && isVisited(g)));
}

// Recommended next zone. Linear acts: simply the following zone.
// Hub acts (Act 4 islands): the first required zone not yet visited whose
// requirements are met, in recommended order.
function nextIndex(idx) {
  const f = flat[idx];
  if (!f || !f.actData.hub) return idx + 1 < flat.length ? idx + 1 : -1;
  const candidates = flat
    .map((g, k) => ({ g, k }))
    .filter(({ g, k }) => g.act === f.act && k !== idx && !g.zone.optional && !isVisited(g) && missingRequirements(g).length === 0);
  // Finish the quest chain of the current island first.
  const sameIsland = candidates.find(({ g }) => f.zone.group && g.zone.group === f.zone.group);
  if (sameIsland) return sameIsland.k;
  if (candidates.length) return candidates[0].k;
  const lastOfAct = flat.reduce((acc, g, k) => (g.act === f.act ? k : acc), -1);
  return lastOfAct + 1 < flat.length ? lastOfAct + 1 : -1;
}

// Which zone should the guide show?
function autoPos() {
  const snap = state && state.snapshot;
  if (!snap) return { act: 1, index: 0 };
  const ch = snap.character;
  const cz = snap.currentZone;
  const following = !state.selectedChar || state.selectedChar === snap.activeName;
  if (following && cz && cz.pos) return cz.pos;
  // In the town of an earlier act (e.g. going back for a missed reward):
  // show that act, starting at its first zone with an open reward.
  if (following && cz && cz.town != null && ch && ch.furthest && cz.town < ch.furthest.act) {
    const fi = routeIndex(ch.furthest);
    const inAct = flat.map((g, k) => ({ g, k })).filter(({ g }) => g.act === cz.town);
    const open = inAct.find(({ g, k }) => (g.zone.rewards || []).some((r, i) => !isRewardDone(rewardId(g.act, g.index, i), k, fi)));
    const pick = open || inAct[inAct.length - 1];
    if (pick) return { act: pick.g.act, index: pick.g.index };
  }
  if (ch && ch.furthest) {
    let fi = routeIndex(ch.furthest);
    if (flat[fi] && flat[fi].actData.hub) {
      // In a hub act continue from the zone you were in last, not the "furthest".
      const lp = snap.lastPos;
      if (following && lp && lp.act === ch.furthest.act) fi = routeIndex(lp);
      const n = nextIndex(fi);
      if (n >= 0) return { act: flat[n].act, index: flat[n].index };
    }
    return ch.furthest;
  }
  return { act: 1, index: 0 };
}

function el(tag, attrs = {}, text) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

function rewardItem(r, id, done, character, showZone) {
  const li = el('li', done ? { class: 'done' } : {});
  const cb = el('input', { type: 'checkbox' });
  cb.checked = done;
  cb.disabled = !character;
  cb.addEventListener('change', () => window.helper.setReward(character, id, cb.checked));
  const span = el('span', {}, (r.verified === false ? '⚠️ ' : '') + r.value + ' ');
  span.appendChild(el('span', { class: 'src' }, showZone ? `(${showZone})` : `(${r.source})`));
  if (done && isConfirmed(id) && state.progress.rewards[id] !== true) span.appendChild(el('span', { class: 'evidence ok', title: 'Quest-Dialog in deinem Log gefunden.' }, ' ✓ aus Log'));
  if (!done && hasEvidence(id)) span.appendChild(el('span', { class: 'evidence', title: 'Der Bosskampf steht in deinem Log. Bitte prüfen und abhaken.' }, ' Kampf erkannt'));
  li.append(cb, span);
  return li;
}

function render() {
  if (!campaign || !state) return;
  const snap = state.snapshot;
  const ch = snap && snap.character;
  const character = ch ? ch.name : null;

  // status
  const st = $('status');
  if (state.status.state !== 'live') {
    st.textContent = state.status.message || 'Starte…';
    st.classList.remove('hidden');
  } else if (!ch) {
    st.textContent = 'Noch kein Charakter im Log gefunden. Steig einmal im Level auf, dann erkenne ich ihn.';
    st.classList.remove('hidden');
  } else {
    st.classList.add('hidden');
  }

  // characters
  const sel = $('charSelect');
  sel.innerHTML = '';
  sel.appendChild(el('option', { value: '' }, snap && snap.activeName ? `Aktiv: ${snap.activeName}` : '– Charakter –'));
  for (const c of (snap && snap.characters) || []) {
    const o = el('option', { value: c.name }, `${c.name} (${c.level})`);
    if (state.selectedChar === c.name) o.selected = true;
    sel.appendChild(o);
  }
  $('charLevel').textContent = ch ? `Lvl ${ch.level}` : '';

  // lock
  $('btnLock').textContent = state.clickThrough ? '🔒' : '🔓';
  document.body.classList.toggle('clickthrough', state.clickThrough);

  // zone change resets manual navigation
  const cz = snap && snap.currentZone;
  const zoneKey = cz ? `${cz.name}|${cz.areaLevel}` : null;
  if (zoneKey !== lastZoneKey) {
    manualPos = null;
    lastZoneKey = zoneKey;
  }

  const pos = manualPos || autoPos();
  const idx = routeIndex(pos);
  const entry = flat[idx] || flat[0];
  const actData = entry.actData;
  const zone = entry.zone;
  const furthestIdx = ch ? routeIndex(ch.furthest) : -1;

  $('actBar').innerHTML = '';
  $('actBar').append(
    el('b', {}, `Akt ${actData.act}`),
    document.createTextNode(` · ${actData.town} · Akt-Boss: ${actData.finalBoss} · Ziel-Lvl ${actData.targetLevelAtBoss}`)
  );

  $('zoneName').textContent = zone.name + (zone.optional ? ' (optional)' : '') + (isVisited(entry) ? ' ✓' : '');
  const zoneLevel = levelOf(entry);
  $('zoneLevel').textContent = `Gebiet ${zoneLevel}`;
  $('zoneLevel').title = zoneLevel !== zone.areaLevel ? 'Gebiets-Level aus deinem Log' : 'Gebiets-Level laut Guide';
  const band = ch ? xpBand(ch.level, zoneLevel) : null;
  const xb = $('xpBadge');
  xb.className = 'badge';
  if (band) {
    xb.title = `Volle XP bis ±${band.range} Level um dein Level (Zone ${zoneLevel}, du ${ch.level}).`;
    if (band.status === 'ok') { xb.textContent = `volle XP (±${band.range})`; xb.classList.add('ok'); }
    else if (band.status === 'under') { xb.textContent = `${band.excess} Lvl unter Grenze · ~${band.pct}% XP`; xb.classList.add('bad'); }
    else { xb.textContent = `${band.excess} Lvl über Grenze · ~${band.pct}% XP`; xb.classList.add('warn'); }
  } else xb.textContent = '';

  let hint = '';
  if (manualPos) hint = 'Manuelle Ansicht. "● aktuell" springt zurück.';
  else if (cz && cz.town != null && cz.town !== entry.act) hint = `Du bist in ${cz.name} (Akt ${cz.town}).`;
  else if (cz && cz.town != null) hint = `Du bist in der Stadt (${cz.name}). Angezeigt: als Nächstes empfohlen.`;
  else if (cz && !cz.pos) hint = `Aktuelle Zone „${cz.name}“ ist nicht in der Route. Angezeigt: deine weiteste Zone.`;
  else if (!waypointSafe(zone)) hint = 'Kein Wegpunkt in dieser Zone.';
  const missingReq = missingRequirements(entry);
  if (missingReq.length) {
    hint = `Noch gesperrt. Vorher erledigen: ${missingReq.join(', ')}` + (zone.requiresVerified === false ? ' (Voraussetzung nicht sicher belegt)' : '');
  } else if (actData.hub && !manualPos && cz && cz.town != null) {
    hint = actData.hubNote;
  }
  $('zoneHint').textContent = hint;

  const steps = $('steps');
  steps.innerHTML = '';
  for (const s of zone.steps) steps.appendChild(el('li', {}, s));

  const rewards = $('rewards');
  rewards.innerHTML = '';
  (zone.rewards || []).forEach((r, i) => {
    const id = rewardId(entry.act, entry.index, i);
    rewards.appendChild(rewardItem(r, id, isRewardDone(id, idx, furthestIdx), character));
  });

  const ni = nextIndex(idx);
  const nxt = ni >= 0 ? flat[ni] : null;
  $('nextZone').innerHTML = '';
  if (nxt) {
    $('nextZone').append(document.createTextNode('Als Nächstes: '), el('b', {}, nxt.zone.name), document.createTextNode(` (Gebiet ${levelOf(nxt)})`));
  } else {
    $('nextZone').textContent = 'Kampagne abgeschlossen. Weiter in der Ziggurat Refuge (Endgame).';
  }

  // checklist for the act of the shown zone
  const actList = $('actList');
  actList.innerHTML = '';
  let actTotal = 0;
  let actOpen = 0;
  let actLikely = 0;
  const openNames = [];
  flat.forEach((f, k) => {
    if (f.act !== entry.act) return;
    (f.zone.rewards || []).forEach((r, i) => {
      const id = rewardId(f.act, f.index, i);
      const done = isRewardDone(id, k, furthestIdx);
      actTotal++;
      if (!done) { actOpen++; openNames.push(r.value); if (hasEvidence(id)) actLikely++; }
      const li = rewardItem(r, id, done, character, f.zone.name);
      if (k === idx) li.classList.add('here');
      actList.appendChild(li);
    });
  });
  $('actSummary').textContent = actOpen
    ? `Akt ${entry.act}: noch ${actOpen} von ${actTotal} offen` + (actLikely ? ` (bei ${actLikely} Kampf erkannt)` : '')
    : `Akt ${entry.act}: alles Wichtige erledigt ✓`;
  $('actBox').classList.toggle('complete', actOpen === 0);
  if (!manualPos && cz && cz.town != null && cz.town < (ch && ch.furthest ? ch.furthest.act : 99)) {
    $('zoneHint').textContent = actOpen
      ? `Du bist in ${cz.name} (Akt ${cz.town}). Hier noch ${actOpen} Belohnung(en) offen, siehe Liste.`
      : `Du bist in ${cz.name} (Akt ${cz.town}). In diesem Akt ist alles Wichtige erledigt.`;
  } else if (!manualPos && cz && cz.town != null && cz.town === entry.act && actOpen) {
    const base = actData.hub ? actData.hubNote + ' ' : 'Du bist in der Stadt. ';
    $('zoneHint').textContent = `${base}In Akt ${entry.act} noch ${actOpen} Belohnung(en) offen (Liste unten).`;
  }

  // rewards from earlier acts that are not ticked
  const missed = $('missedList');
  missed.innerHTML = '';
  let count = 0;
  if (furthestIdx >= 0) {
    for (let k = 0; k < furthestIdx; k++) {
      const f = flat[k];
      if (f.act >= entry.act) break;
      (f.zone.rewards || []).forEach((r, i) => {
        const id = rewardId(f.act, f.index, i);
        if (!isRewardDone(id, k, furthestIdx)) {
          missed.appendChild(rewardItem(r, id, false, character, `Akt ${f.act}, ${f.zone.name}`));
          count++;
        }
      });
    }
  }
  $('missedSummary').textContent = `Frühere Akte: ${count} Belohnung(en) nicht abgehakt`;
  $('missedBox').classList.toggle('none', count === 0);

  // settings
  $('logPath').textContent = state.logPath || 'nicht gefunden';
  if (document.activeElement !== $('opacity')) $('opacity').value = state.opacity;
}

function waypointSafe(zone) {
  return zone.waypoint !== false;
}

function nav(delta) {
  const cur = manualPos || autoPos();
  const i = routeIndex(cur) + delta;
  if (i >= 0 && i < flat.length) {
    manualPos = { act: flat[i].act, index: flat[i].index };
    render();
  }
}

async function init() {
  campaign = await window.helper.getCampaign();
  for (const a of campaign.acts) a.zones.forEach((zone, index) => flat.push({ act: a.act, index, zone, actData: a }));

  window.helper.onState((s) => {
    state = s;
    render();
  });
  window.helper.onNav(nav);

  $('charSelect').addEventListener('change', (e) => {
    manualPos = null;
    window.helper.selectChar(e.target.value);
  });
  $('btnPrev').addEventListener('click', () => nav(-1));
  $('btnNext').addEventListener('click', () => nav(1));
  $('btnFollow').addEventListener('click', () => { manualPos = null; render(); });
  $('btnLock').addEventListener('click', () => window.helper.toggleClickThrough());
  $('btnMin').addEventListener('click', () => window.helper.minimize());
  $('btnClose').addEventListener('click', () => window.helper.quit());
  $('btnSettings').addEventListener('click', () => { $('settings').classList.remove('hidden'); $('guide').classList.add('hidden'); });
  $('btnCloseSettings').addEventListener('click', () => { $('settings').classList.add('hidden'); $('guide').classList.remove('hidden'); });
  $('btnChooseLog').addEventListener('click', () => window.helper.chooseLog());
  $('opacity').addEventListener('input', (e) => window.helper.setOpacity(e.target.value));
  $('btnResetRewards').addEventListener('click', () => {
    const ch = state && state.snapshot && state.snapshot.character;
    if (ch) window.helper.resetRewards(ch.name);
  });
}

init();
