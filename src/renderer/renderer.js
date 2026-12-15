'use strict';

const $ = (id) => document.getElementById(id);
let campaign = null;
let chapters = []; // route chapters from main
let state = null;
let manualChapter = null; // set by prev/next; cleared on zone change
let lastZoneKey = null;

const flat = []; // [{act, index, zone, actData}]
const byKey = new Map(); // "act-index" -> flat entry

// XP multiplier in Path of Exile 2, community formula as used by Exile UI
// (MIT, github.com/Lailloken/Exile-UI, formula credited to GuyThatDies):
//  - area level above you: no penalty up to 3 + floor(level / 16) levels
//  - area level below you: penalty starts right away (no safe zone)
//  - multiplier = ((L + 5) / (L + 5 + d^2.5))^1.3, at least 1 %
// Towns and hideouts give no XP, so they are not rated.
function xpBand(charLevel, areaLevel) {
  if (charLevel == null || areaLevel == null) return null;
  const range = 3 + Math.floor(charLevel / 16);
  const diff = charLevel - areaLevel; // > 0: you are above the area
  const excess = diff > 0 ? diff : Math.max(0, -diff - range);
  const multi = Math.max(0.01, Math.pow((charLevel + 5) / (charLevel + 5 + Math.pow(excess, 2.5)), 1.3));
  const pct = Math.round(multi * 100);
  return { status: excess === 0 ? 'ok' : diff > 0 ? 'over' : 'under', diff, range, excess, pct, maxArea: charLevel + range };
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

function receivedFor(id) {
  const ch = state && state.snapshot && state.snapshot.character;
  return ch && ch.received ? ch.received.find((r) => r.rewardId === id) : null;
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
  if (done && isConfirmed(id) && state.progress.rewards[id] !== true) {
    const rec = receivedFor(id);
    const title = rec ? `Im Log: "You have received …" (${rec.text}) in ${rec.where}.` : 'Quest-Dialog in deinem Log gefunden.';
    span.appendChild(el('span', { class: 'evidence ok', title }, ' ✓ aus Log'));
  }
  if (!done && hasEvidence(id)) span.appendChild(el('span', { class: 'evidence', title: 'Der Bosskampf steht in deinem Log. Bitte prüfen und abhaken.' }, ' Kampf erkannt'));
  li.append(cb, span);
  return li;
}

// Step type icon and coloured highlights (bosses, rewards, quest items),
// idea from poe2leveling.com / PoE2 Leveling Tracker; text is our own.
const STEP_TYPES = [
  [/töten|besiegen/i, '⚔', 'Kampf'],
  [/\+\d|Passivpunkt|Spirit|Resistenz|Aszendenz/i, '★', 'Belohnung'],
  [/Wegpunkt|Portal/i, '◎', 'Wegpunkt/Portal'],
  [/sprechen|beschwören|befreien|^[A-Z][\w' ]+: /, '💬', 'NPC'],
  [/^(Weiter|Zurück|Zum|Zur|Kurz)\b|→/, '➜', 'Weg'],
];
const HIGHLIGHT = new RegExp(
  [
    "(\\(\\+[^)]*\\)|\\+\\d+[^,;)]*)", // rewards
    "((?:[A-Z][\\w'-]*(?:,? (?:the |of the |of |in the )?[A-Z][\\w'-]*)*)(?= töten))", // boss before "töten"
    "((?:[A-Z][\\w'-]* )*(?:Key|Coin|Map Piece|Skull|Vial|Potion|Ingots|Spikes|Fin|Letter|Lute|Cores?|Seals?|Venom|Busts?|Büsten|Book|Buch))", // items
  ].join('|'),
  'g'
);

function stepItem(text) {
  const li = el('li', {});
  const type = STEP_TYPES.find(([re]) => re.test(text));
  li.appendChild(el('span', { class: 'ico', title: type ? type[2] : '' }, type ? type[1] : '•'));
  const body = el('span', {});
  let last = 0;
  for (const m of text.matchAll(HIGHLIGHT)) {
    if (m.index > last) body.appendChild(document.createTextNode(text.slice(last, m.index)));
    if (m[2] && /^(Monster|Alle|Boss)$/.test(m[2])) continue;
    const cls = m[1] ? 't-reward' : m[2] ? 't-boss' : 't-item';
    body.appendChild(el('span', { class: cls }, m[0]));
    last = m.index + m[0].length;
  }
  if (last < text.length) body.appendChild(document.createTextNode(text.slice(last)));
  li.appendChild(body);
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
  } else if (state.versionWarning) {
    st.textContent = '⚠️ ' + state.versionWarning;
    st.classList.remove('hidden');
  } else {
    st.classList.add('hidden');
  }

  // reminder pop-up
  $('reminder').classList.toggle('hidden', !state.reminder);
  $('reminderText').textContent = state.reminder ? state.reminder.text : '';
  document.body.classList.toggle('compact', !!state.compact);
  $('btnCompact').classList.toggle('on', !!state.compact);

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

  const side = manualChapter == null && rv && rv.sideZone ? byKey.get(rv.sideZone) : null;
  const ci = manualChapter != null ? manualChapter : rv && rv.current >= 0 ? rv.current : 0;
  // Side zone (not on the route, e.g. Trial of Chaos): show the zone itself.
  const chap = side ? { act: side.act, zone: side.zone.name, key: rv.sideZone, steps: side.zone.steps || [] } : chapters[ci];
  const entry = side || entryFor(ci) || flat[0];
  const actData = entry.actData;
  const zone = entry.zone;
  const entered = (rv && rv.entered) || [];

  // act bar
  const actChapters = chapters.map((c, i) => ({ c, i })).filter(({ c }) => c.act === chap.act);
  const pos = actChapters.findIndex(({ i }) => i === ci) + 1;
  $('actBar').innerHTML = '';
  $('actBar').append(el('b', {}, `Akt ${actData.act}`), document.createTextNode(side ? ' · Nebengebiet' : ` · ${pos}/${actChapters.length}`));
  $('actBar').title = `Kapitel ${pos} von ${actChapters.length} · Akt-Boss: ${actData.finalBoss}`;

  // chapter card
  $('zoneName').textContent = zone.name + (!side && entered[ci] ? ' ✓' : '');
  const zoneLevel = levelOf(entry);
  $('zoneLevel').textContent = `Gebiet ${zoneLevel}`;
  $('zoneLevel').title = zoneLevel !== zone.areaLevel ? 'Gebiets-Level aus deinem Log' : 'Gebiets-Level laut Guide';
  const band = ch ? xpBand(ch.level, zoneLevel) : null;
  const xb = $('xpBadge');
  xb.className = 'badge';
  xb.textContent = '';
  if (band) {
    xb.title = `Volle XP, solange das Gebiet ${ch.level} bis ${band.maxArea} ist. Bist du über dem Gebietslevel, sinkt die XP sofort (Community-Formel, Näherung). Gebiet ${zoneLevel}, du ${ch.level}.`;
    if (cz && cz.town != null && rv && !rv.inZone) { /* town: no XP */ }
    else if (band.status === 'ok') { xb.textContent = 'volle XP'; xb.classList.add('ok'); }
    else if (band.status === 'under') { xb.textContent = `${band.excess} Lvl zu niedrig · ~${band.pct}% XP`; xb.classList.add('bad'); }
    else { xb.textContent = `${band.excess} Lvl drüber · ~${band.pct}% XP`; xb.classList.add(band.pct >= 85 ? 'ok' : 'warn'); }
  }

  let hint = '';
  if (manualChapter != null) hint = 'Manuelle Ansicht. "● aktuell" springt zurück.';
  else if (rv && !rv.inZone && cz && cz.town != null) hint = `Du bist in ${cz.name}. Als Nächstes:`;
  else if (rv && !rv.inZone && cz) hint = `Du bist in ${cz.name}. Als Nächstes:`;
  else if (side) hint = 'Nebengebiet (kein eigenes Kapitel der Route).';
  if (rv && manualChapter == null && rv.missing && rv.missing.length) hint += ' (Voraussetzungen fehlen noch)';
  $('zoneHint').textContent = hint;

  const steps = $('steps');
  steps.innerHTML = '';
  steps.className = 'steps typed';
  for (const s of chap.steps) steps.appendChild(stepItem(s));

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
  const nextList = (manualChapter != null ? [ci + 1, ci + 2].filter((k) => k < chapters.length) : (rv && rv.next) || []).slice(0, 2);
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
  $('skippedSummary').textContent = `⚠ ${skipped.length} Kapitel übersprungen`;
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
    ? `Akt ${entry.act}: ${actOpen} von ${actTotal} Belohnungen offen` + (actLikely ? ` (${actLikely}× Kampf erkannt)` : '')
    : `Akt ${entry.act}: alle Belohnungen erledigt ✓`;
  $('actBox').classList.toggle('ok', actOpen === 0);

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
  $('missedSummary').textContent = `Frühere Akte: ${count} Belohnung${count === 1 ? '' : 'en'} offen`;
  $('missedBox').classList.toggle('empty', count === 0);

  // rewards seen in the log ("You have received ...")
  const rec = (ch && ch.received) || [];
  const pts = rec.filter((r) => /Passivpunkte/.test(r.text)).length * 2;
  const loose = rec.filter((r) => !r.rewardId);
  $('actSummary').title = rec.length
    ? `Laut Log erhalten: ${pts} Passivpunkte aus Quests\n` + rec.map((r) => `${r.text} in ${r.where || '?'}${r.rewardId ? '' : ' (nicht zuordenbar)'}`).join('\n')
    : '';
  if (loose.length) $('actSummary').textContent += ` · ${loose.length}× Punkte nicht zuordenbar`;

  // settings
  if (document.activeElement !== $('autoHide')) $('autoHide').checked = state.autoHide;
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
  $('btnReminderOk').addEventListener('click', () => window.helper.dismissReminder());
  $('btnCompact').addEventListener('click', () => window.helper.setCompact(!(state && state.compact)));
  $('autoHide').addEventListener('change', (e) => window.helper.setAutoHide(e.target.checked));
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
