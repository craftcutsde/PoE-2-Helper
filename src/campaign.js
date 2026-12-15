'use strict';

// Lookup helpers over the campaign data file.

function normalize(name) {
  return String(name).toLowerCase().replace(/^the /, '').replace(/[^a-z0-9]/g, '');
}

// Area ids are compared case-insensitively. Some ids are logged with a
// trailing underscore (e.g. "c_G3_16_", noted by Exile UI), which is dropped.
function areaKey(id) {
  return String(id).toLowerCase().replace(/_+$/, '');
}

class Campaign {
  constructor(data) {
    this.data = data;
    this.byName = new Map(); // normalized name -> [{act, index}]
    this.towns = new Map(); // normalized town name -> act number
    this.byAreaId = new Map(); // area id from Client.txt -> {act, index}
    this.townIds = new Map(); // town area id -> act number
    this.evidence = new Map(); // speaker -> [{ rewardId, text }]
    this.rewards = []; // [{ id, act, index, key, type }]
    for (const act of data.acts) {
      this.towns.set(normalize(act.town), act.act);
      if (act.townAreaId) this.townIds.set(areaKey(act.townAreaId), act.act);
      act.zones.forEach((zone, index) => {
        if (zone.areaId) this.byAreaId.set(areaKey(zone.areaId), { act: act.act, index });
        for (const alt of zone.altAreaIds || []) this.byAreaId.set(areaKey(alt), { act: act.act, index });
        (zone.rewards || []).forEach((r, i) => {
          this.rewards.push({ id: `${act.act}-${index}-${i}`, act: act.act, index, key: `${act.act}-${index}`, type: r.type });
          if (!r.evidence) return;
          // evidence: { kind: 'fight' | 'dialog', all: [{ speaker, text? }] }
          // 'fight' = boss talked (hint only), 'dialog' = quest dialogue that
          // only appears when the reward was earned. All parts must be seen.
          const parts = r.evidence.all;
          parts.forEach((part, k) => {
            const list = this.evidence.get(part.speaker) || [];
            list.push({ rewardId: `${act.act}-${index}-${i}`, text: part.text || null, part: k, parts: parts.length, kind: r.evidence.kind });
            this.evidence.set(part.speaker, list);
          });
        });
        const key = normalize(zone.name);
        if (!this.byName.has(key)) this.byName.set(key, []);
        this.byName.get(key).push({ act: act.act, index });
      });
    }
  }

  getAct(actNumber) {
    return this.data.acts.find((a) => a.act === actNumber) || null;
  }

  // Finds a zone by name. Uses the area level (if known) and the current
  // act to pick between duplicates.
  findZone(name, areaLevel, currentAct) {
    const hits = this.byName.get(normalize(name));
    if (!hits || hits.length === 0) return null;
    if (hits.length === 1) return hits[0];
    if (areaLevel != null) {
      const exact = hits.find((h) => this.getAct(h.act).zones[h.index].areaLevel === areaLevel);
      if (exact) return exact;
    }
    if (currentAct != null) {
      const same = hits.find((h) => h.act === currentAct);
      if (same) return same;
    }
    return hits[0];
  }

  findByAreaId(areaId) {
    if (!areaId) return null;
    const k = areaKey(areaId);
    return this.byAreaId.get(k) || this.byAreaId.get(k.replace(/^c_/, '')) || null;
  }

  findTownByAreaId(areaId) {
    const act = areaId ? this.townIds.get(areaKey(areaId)) : undefined;
    return act == null ? null : act;
  }

  findTown(name) {
    const act = this.towns.get(normalize(name));
    return act == null ? null : act;
  }

  // Position after the given one, crossing into the next act if needed.
  next(pos) {
    const act = this.getAct(pos.act);
    if (pos.index + 1 < act.zones.length) return { act: pos.act, index: pos.index + 1 };
    const nextAct = this.getAct(pos.act + 1);
    return nextAct ? { act: nextAct.act, index: 0 } : null;
  }

  prev(pos) {
    if (pos.index > 0) return { act: pos.act, index: pos.index - 1 };
    const prevAct = this.getAct(pos.act - 1);
    return prevAct ? { act: prevAct.act, index: prevAct.zones.length - 1 } : null;
  }

  zoneAt(pos) {
    const act = pos && this.getAct(pos.act);
    return act ? act.zones[pos.index] || null : null;
  }
}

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

module.exports = { Campaign, xpBand, normalize };
