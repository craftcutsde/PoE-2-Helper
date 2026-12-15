'use strict';

// Lookup helpers over the campaign data file.

function normalize(name) {
  return String(name).toLowerCase().replace(/^the /, '').replace(/[^a-z0-9]/g, '');
}

class Campaign {
  constructor(data) {
    this.data = data;
    this.byName = new Map(); // normalized name -> [{act, index}]
    this.towns = new Map(); // normalized town name -> act number
    this.byAreaId = new Map(); // area id from Client.txt -> {act, index}
    this.townIds = new Map(); // town area id -> act number
    this.evidence = new Map(); // speaker -> [{ rewardId, text }]
    for (const act of data.acts) {
      this.towns.set(normalize(act.town), act.act);
      if (act.townAreaId) this.townIds.set(act.townAreaId, act.act);
      act.zones.forEach((zone, index) => {
        if (zone.areaId) this.byAreaId.set(zone.areaId, { act: act.act, index });
        for (const alt of zone.altAreaIds || []) this.byAreaId.set(alt, { act: act.act, index });
        (zone.rewards || []).forEach((r, i) => {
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
    return (areaId && this.byAreaId.get(areaId)) || null;
  }

  findTownByAreaId(areaId) {
    const act = areaId ? this.townIds.get(areaId) : undefined;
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

// Full XP when the area level is within 3 + floor(charLevel / 16).
function xpBand(charLevel, areaLevel) {
  if (charLevel == null || areaLevel == null) return null;
  const range = 3 + Math.floor(charLevel / 16);
  const diff = charLevel - areaLevel;
  if (Math.abs(diff) <= range) return { status: 'ok', diff, range };
  return { status: diff > 0 ? 'overleveled' : 'underleveled', diff, range };
}

module.exports = { Campaign, xpBand, normalize };
