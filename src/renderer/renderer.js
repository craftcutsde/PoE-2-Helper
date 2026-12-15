'use strict';

const $ = (id) => document.getElementById(id);
let campaign = null;
let chapters = []; // route chapters from main
let state = null;
let manualChapter = null; // set by prev/next; cleared on zone change
let lastZoneKey = null;

const flat = []; // [{act, index, zone, actData}]
const byKey = new Map(); // "act-index" -> flat entry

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

function entryFor(chapterIndex) {
  const c = chapters[chapterIndex];
  return c ? byKey.get(c.key) : null;
}

function render() {
  if (!campaign || !state) return;
  const snap = state.snapshot;
  const ch = snap && snap.character;
  const character = ch ? ch.name : null;
  const rv = state.route;

  // status
  const st = $('status');
  if (state.status.state !== 'live') {
    st.textContent = state.status.message || 'Starte…';
    st.classList.remove('hidden');
  } else if (!ch) {
    st.textContent = 'Noch kein eigener Charakter im Log gefunden. Steig einmal im Level auf und verteile den Punkt, dann erkenne ich ihn.';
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
  $('btnLock').textContent = state.clickThrough ? '🔒' : '🔓';
  document.body.classList.toggle('clickthrough', state.clickThrough);

  // zone change resets manual navigation
  const cz = snap && snap.currentZone;
  const zoneKey = cz ? `${cz.name}|${cz.areaLevel}` : null;
  if (zoneKey !== lastZoneKey) {
    manualChapter = null;
    lastZoneKey = zoneKey;
  }

  const ci = manualChapter != null ? manualChapter : rv && rv.current >= 0 ? rv.current : 0;
  const chap = chapters[ci];
  const entry = entryFor(ci) || flat[0];
  const actData = entry.actData;
  const zone = entry.zone;
  const entered = (rv && rv.entered) || [];

  // act bar
  const actChapters = chapters.map((c, i) => ({ c, i })).filter(({ c }) => c.act === chap.act);
  const pos = actChapters.findIndex(({ i }) => i === ci) + 1;
  $('actBar').innerHTML = '';
  $('actBar').append(
    el('b', {}, `Akt ${actData.act}`),
    document.createTextNode(` · Kapitel ${pos}/${actChapters.length} · Akt-Boss: ${actData.finalBoss}`)
  );

  // chapter card
  $('zoneName').textContent = zone.name + (entered[ci] ? ' ✓' : '');
  const zoneLevel = levelOf(entry);
  $('zoneLevel').textContent = `Gebiet ${zoneLevel}`;
  $('zoneLevel').title = zoneLevel !== zone.areaLevel ? 'Gebiets-Level aus deinem Log' : 'Gebiets-Level laut Guide';
  const band = ch ? xpBand(ch.level, zoneLevel) : null;
  const xb = $('xpBadge');
  xb.className = 'badge';
  xb.textContent = '';
  if (band) {
    xb.title = `Volle XP bis ±${band.range} Level um dein Level (Zone ${zoneLevel}, du ${ch.level}).`;
    if (band.status === 'ok') { xb.textContent = `volle XP (±${band.range})`; xb.classList.add('ok'); }
    else if (band.status === 'under') { xb.textContent = `${band.excess} Lvl unter Grenze · ~${band.pct}% XP`; xb.classList.add('bad'); }
    else { xb.textContent = `${band.excess} Lvl über Grenze · ~${band.pct}% XP`; xb.classList.add('warn'); }
  }

  let hint = '';
  if (manualChapter != null) hint = 'Manuelle Ansicht. "● aktuell" springt zurück.';
  else if (rv && !rv.inZone && cz && cz.town != null) hint = `Du bist in ${cz.name}. Als Nächstes:`;
  else if (rv && !rv.inZone && cz) hint = `Du bist in ${cz.name}. Als Nächstes:`;
  if (rv && manualChapter == null && rv.missing && rv.missing.length) hint += ' (Voraussetzungen fehlen noch)';
  $('zoneHint').textContent = hint;

  const steps = $('steps');
  steps.innerHTML = '';
  for (const s of chap.steps) steps.appendChild(el('li', {}, s));

  const rewards = $('rewards');
  rewards.innerHTML = '';
  // Rewards belong to the zone; show them on the zone's first chapter that mentions them.
  (zone.rewards || []).forEach((r, i) => {
    const id = rewardId(entry.act, entry.index, i);
    rewards.appendChild(rewardItem(r, id, isRewardDone(id), character));
  });

  // next chapters
  const nz = $('nextZone');
  nz.innerHTML = '';
  const nextList = manualChapter != null ? [ci + 1, ci + 2].filter((k) => k < chapters.length) : (rv && rv.next) || [];
  if (nextList.length) {
    nz.appendChild(document.createTextNode('Danach: '));
    nextList.forEach((k, j) => {
      const e = entryFor(k);
      if (j) nz.appendChild(document.createTextNode(' → '));
      nz.appendChild(el('b', {}, chapters[k].zone));
      if (e) nz.appendChild(document.createTextNode(` (${levelOf(e)})`));
    });
  } else {
    nz.textContent = 'Kampagne abgeschlossen. Weiter in der Ziggurat Refuge (Endgame).';
  }

  // skipped chapters (route order), most relevant first
  const skippedBox = $('skippedBox');
  const sl = $('skippedList');
  sl.innerHTML = '';
  const skipped = (rv && rv.skipped) || [];
  for (const k of skipped) {
    const c = chapters[k];
    const li = el('li', {});
    li.appendChild(el('b', {}, `Akt ${c.act}: ${c.zone}`));
    li.appendChild(el('span', { class: 'src' }, ` – ${c.steps[0]}`));
    li.addEventListener('click', () => { manualChapter = k; render(); });
    sl.appendChild(li);
  }
  $('skippedSummary').textContent = `⚠️ ${skipped.length} Kapitel übersprungen`;
  skippedBox.classList.toggle('hidden', skipped.length === 0);

  // checklist for the act of the shown chapter
  const actList = $('actList');
  actList.innerHTML = '';
  let actTotal = 0;
  let actOpen = 0;
  let actLikely = 0;
  flat.forEach((f) => {
    if (f.act !== entry.act) return;
    (f.zone.rewards || []).forEach((r, i) => {
      const id = rewardId(f.act, f.index, i);
      const done = isRewardDone(id);
      actTotal++;
      if (!done) { actOpen++; if (hasEvidence(id)) actLikely++; }
      const li = rewardItem(r, id, done, character, f.zone.name);
      if (f === entry) li.classList.add('here');
      actList.appendChild(li);
    });
  });
  $('actSummary').textContent = actOpen
    ? `Akt ${entry.act}: noch ${actOpen} von ${actTotal} Belohnungen offen` + (actLikely ? ` (bei ${actLikely} Kampf erkannt)` : '')
    : `Akt ${entry.act}: alle Belohnungen abgehakt ✓`;
  $('actBox').classList.toggle('complete', actOpen === 0);

  // rewards from earlier acts that are not ticked
  const missed = $('missedList');
  missed.innerHTML = '';
  let count = 0;
  flat.forEach((f) => {
    if (f.act >= entry.act) return;
    (f.zone.rewards || []).forEach((r, i) => {
      const id = rewardId(f.act, f.index, i);
      if (!isRewardDone(id)) {
        missed.appendChild(rewardItem(r, id, false, character, `Akt ${f.act}, ${f.zone.name}`));
        count++;
      }
    });
  });
  $('missedSummary').textContent = `Frühere Akte: ${count} Belohnung(en) nicht abgehakt`;
  $('missedBox').classList.toggle('none', count === 0);

  // settings
  $('logPath').textContent = state.logPath || 'nicht gefunden';
  if (document.activeElement !== $('opacity')) $('opacity').value = state.opacity;
}

function nav(delta) {
  const rv = state && state.route;
  const cur = manualChapter != null ? manualChapter : rv && rv.current >= 0 ? rv.current : 0;
  const i = cur + delta;
  if (i >= 0 && i < chapters.length) {
    manualChapter = i;
    render();
  }
}

async function init() {
  campaign = await window.helper.getCampaign();
  chapters = await window.helper.getRoute();
  for (const a of campaign.acts) {
    a.zones.forEach((zone, index) => {
      const f = { act: a.act, index, zone, actData: a };
      flat.push(f);
      byKey.set(`${a.act}-${index}`, f);
    });
  }

  window.helper.onState((s) => {
    state = s;
    render();
  });
  window.helper.onNav(nav);
  window.helper.requestState();

  $('charSelect').addEventListener('change', (e) => {
    manualChapter = null;
    window.helper.selectChar(e.target.value);
  });
  $('btnPrev').addEventListener('click', () => nav(-1));
  $('btnNext').addEventListener('click', () => nav(1));
  $('btnFollow').addEventListener('click', () => { manualChapter = null; render(); });
  $('btnLock').addEventListener('click', () => window.helper.toggleClickThrough());
  $('btnMin').addEventListener('click', () => window.helper.minimize());
  $('btnClose').addEventListener('click', () => window.helper.quit());
  $('btnSettings').addEventListener('click', () => { $('settings').classList.remove('hidden'); $('guide').classList.add('hidden'); });
  $('btnCloseSettings').addEventListener('click', () => { $('settings').classList.add('hidden'); $('guide').classList.remove('hidden'); });
  $('btnChooseLog').addEventListener('click', () => window.helper.chooseLog());
  $('opacity').addEventListener('input', (e) => window.helper.setOpacity(e.target.value));
  $('btnResetRewards').addEventListener('click', () => {
    const c = state && state.snapshot && state.snapshot.character;
    if (c) window.helper.resetRewards(c.name);
  });
}

window.addEventListener('error', (e) => { window.__err = String(e.message); });
init();
