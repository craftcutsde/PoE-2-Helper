'use strict';

// Turns parsed log events into per-character progress.
//
// The log does not say which character entered a zone, only which character
// levelled up. Zones are buffered and assigned to the next character that
// levels up (or to the last known character when the buffer is flushed).

class Tracker {
  constructor(campaign) {
    this.campaign = campaign;
    this.characters = new Map(); // name -> { name, className, level, visited:Set, furthest:{act,index}|null, current:{...} }
    this.activeName = null;
    this.pending = []; // zone positions not yet assigned to a character
    this.lastAreaLevel = null;
    this.lastAreaId = null;
    this.currentZone = null; // { name, areaLevel, pos|null, town:act|null }
  }

  _char(name) {
    if (!this.characters.has(name)) {
      this.characters.set(name, { name, className: null, level: 1, visited: new Set(), furthest: null });
    }
    return this.characters.get(name);
  }

  _routeIndex(pos) {
    let n = 0;
    for (const act of this.campaign.data.acts) {
      if (act.act === pos.act) return n + pos.index;
      n += act.zones.length;
    }
    return -1;
  }

  _assign(char, pos) {
    char.visited.add(`${pos.act}-${pos.index}`);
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
      // A new character starts at level 1: zones buffered before its first
      // level-up belong to it. Same logic for existing characters.
      if (ev.level === 2) {
        // Level 2 means a fresh character (possibly re-created with the
        // same name): start its progress over.
        char.visited = new Set();
        char.furthest = null;
      }
      this._flushTo(ev.character);
      char.level = ev.level;
      this.activeName = ev.character;
      return true;
    }
    if (ev.type === 'zone') {
      const prevAct = this.currentZone && (this.currentZone.pos ? this.currentZone.pos.act : this.currentZone.town);
      // "Act 2" etc. is logged as a scene name next to the real town name.
      if (/^Act \d+$/.test(ev.name)) return false;
      // The area id from the preceding "Generating level" line is exact and
      // language independent; the name is the fallback.
      const pos = this.campaign.findByAreaId(this.lastAreaId) || this.campaign.findZone(ev.name, this.lastAreaLevel, prevAct);
      const townById = this.campaign.findTownByAreaId(this.lastAreaId);
      const town = pos ? null : townById != null ? townById : this.campaign.findTown(ev.name);
      if (this.currentZone && this.currentZone.name === ev.name && this.currentZone.areaLevel === this.lastAreaLevel) {
        return false; // same scene reported twice
      }
      this.currentZone = { name: ev.name, areaLevel: this.lastAreaLevel, pos, town };
      if (pos) this.pending.push(pos);
      return true;
    }
    return false;
  }

  snapshot(name) {
    const charName = name || this.activeName;
    const char = charName ? this.characters.get(charName) : null;
    return {
      activeName: this.activeName,
      characters: [...this.characters.values()].map((c) => ({ name: c.name, className: c.className, level: c.level })),
      character: char
        ? { name: char.name, className: char.className, level: char.level, furthest: char.furthest, visited: [...char.visited] }
        : null,
      currentZone: this.currentZone,
    };
  }
}

module.exports = { Tracker };
