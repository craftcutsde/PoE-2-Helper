'use strict';

// Turns parsed log events into per-character progress.
//
// The log does not say which character entered a zone, and level-up lines
// are written for every player in the area, not just for you. Own characters
// are recognised because you see (almost) every one of their level-ups and
// allocate passive points after them. Other players only show up with the
// few level-ups that happened near you.
// Zones are buffered and assigned to the next own character that levels up.

const OWN_COVERAGE = 0.8; // seen level-ups / (level - 1)

class Tracker {
  constructor(campaign, { sinceDate = null } = {}) {
    this.campaign = campaign;
    this.sinceDate = sinceDate; // only list characters played since then (YYYY-MM-DD)
    this.characters = new Map(); // name -> { name, className, level, visited:Set, furthest, levelUps, allocs }
    this.activeName = null;
    this.lastLevelName = null; // most recent level-up, waiting for an allocation
    this.pending = []; // zone positions not yet assigned to a character
    this.lastAreaLevel = null;
    this.lastAreaId = null;
    this.currentZone = null; // { name, areaLevel, pos|null, town:act|null }
    this.observedLevels = {}; // "act-index" -> area level last seen in the log
  }

  _char(name) {
    if (!this.characters.has(name)) {
      this.characters.set(name, { name, className: null, level: 1, visited: new Set(), furthest: null, levelUps: 0, allocs: 0, lastDate: null, evidence: new Set(), confirmed: new Set(), parts: new Map(), history: [] });
    }
    return this.characters.get(name);
  }

  isOwn(char) {
    if (!char || char.allocs < 1) return false;
    return char.levelUps >= OWN_COVERAGE * Math.max(1, char.level - 1);
  }

  _routeIndex(pos) {
    let n = 0;
    for (const act of this.campaign.data.acts) {
      if (act.act === pos.act) return n + pos.index;
      n += act.zones.length;
    }
    return -1;
  }

  _assign(char, item) {
    if (item.town != null) {
      if (char.history[char.history.length - 1] !== 'town') char.history.push('town');
      return;
    }
    if (item.rewardId) {
      const seen = char.parts.get(item.rewardId) || new Set();
      seen.add(item.part);
      char.parts.set(item.rewardId, seen);
      if (seen.size >= item.parts) (item.kind === 'dialog' ? char.confirmed : char.evidence).add(item.rewardId);
      return;
    }
    const pos = item;
    const key = `${pos.act}-${pos.index}`;
    if (char.history[char.history.length - 1] !== key) char.history.push(key);
    char.visited.add(key);
    if (!char.furthest || this._routeIndex(pos) > this._routeIndex(char.furthest)) {
      char.furthest = pos;
    }
  }

  _flushTo(name) {
    if (!name) return;
    const char = this._char(name);
    for (const pos of this.pending) this._assign(char, pos);
    this.pending = [];
  }

  // Assign anything buffered to the active character (call after replay and
  // after each live event so the UI is up to date).
  flush() {
    this._flushTo(this.activeName);
  }

  _activate(name) {
    this._flushTo(name);
    this.activeName = name;
  }

  handle(ev) {
    if (!ev) return false;
    if (ev.type === 'area') {
      this.lastAreaLevel = ev.areaLevel;
      this.lastAreaId = ev.areaId;
      return false;
    }
    if (ev.type === 'level') {
      const char = this._char(ev.character);
      char.className = ev.className;
      char.levelUps++;
      if (ev.level === 2) {
        // Level 2 means a fresh character (possibly re-created with the
        // same name): start its progress over.
        char.visited = new Set();
        char.furthest = null;
        char.evidence = new Set();
        char.confirmed = new Set();
        char.parts = new Map();
        char.history = [];
      }
      char.level = ev.level;
      if (ev.date) char.lastDate = ev.date;
      this.lastLevelName = ev.character;
      if (this.isOwn(char)) {
        this._activate(ev.character);
        return true;
      }
      return false;
    }
    if (ev.type === 'passive') {
      if (!this.lastLevelName) return false;
      const char = this._char(this.lastLevelName);
      char.allocs++;
      this.lastLevelName = null;
      if (this.isOwn(char) && this.activeName !== char.name) {
        this._activate(char.name);
        return true;
      }
      return false;
    }
    if (ev.type === 'dialogue') {
      // Boss/NPC lines that only appear in a reward fight count as evidence.
      const hits = this.campaign.evidence.get(ev.speaker);
      if (!hits) return false;
      let changed = false;
      for (const h of hits) {
        if (h.text && !ev.text.includes(h.text)) continue;
        this.pending.push({ rewardId: h.rewardId, part: h.part, parts: h.parts, kind: h.kind });
        changed = true;
      }
      return changed;
    }
    if (ev.type === 'zone') {
      // "Act 2" etc. is logged as a scene name next to the real town name.
      if (/^Act \d+$/.test(ev.name)) return false;
      if (this.currentZone && this.currentZone.name === ev.name && this.currentZone.areaLevel === this.lastAreaLevel) {
        return false; // same scene reported twice
      }
      const prevAct = this.currentZone && (this.currentZone.pos ? this.currentZone.pos.act : this.currentZone.town);
      // The area id from the preceding "Generating level" line is exact and
      // language independent; the name is the fallback.
      const pos = this.campaign.findByAreaId(this.lastAreaId) || this.campaign.findZone(ev.name, this.lastAreaLevel, prevAct);
      const townById = this.campaign.findTownByAreaId(this.lastAreaId);
      const town = pos ? null : townById != null ? townById : this.campaign.findTown(ev.name);
      this.currentZone = { name: ev.name, areaLevel: this.lastAreaLevel, pos, town };
      // An area id belongs to exactly one scene change. Re-entering an open
      // instance logs no new "Generating" line, so don't reuse a stale id.
      this.lastAreaId = null;
      if (town != null) this.pending.push({ town });
      if (pos) {
        this.lastPos = pos;
        this.pending.push(pos);
        if (this.lastAreaLevel != null) this.observedLevels[`${pos.act}-${pos.index}`] = this.lastAreaLevel;
      }
      return true;
    }
    return false;
  }

  snapshot(name) {
    const charName = name || this.activeName;
    const char = charName ? this.characters.get(charName) : null;
    let own = [...this.characters.values()].filter((c) => this.isOwn(c));
    if (this.sinceDate) {
      const recent = own.filter((c) => c.lastDate && c.lastDate >= this.sinceDate);
      if (recent.length) own = recent;
    }
    own.sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || '') || b.level - a.level);
    return {
      activeName: this.activeName,
      characters: own.map((c) => ({ name: c.name, className: c.className, level: c.level })),
      character: char
        ? { name: char.name, className: char.className, level: char.level, furthest: char.furthest, visited: [...char.visited], evidence: [...char.evidence], confirmed: [...char.confirmed], history: char.history.slice() }
        : null,
      currentZone: this.currentZone,
      observedLevels: this.observedLevels,
      lastPos: this.lastPos || null,
    };
  }
}

module.exports = { Tracker };
