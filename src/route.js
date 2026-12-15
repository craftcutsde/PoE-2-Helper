'use strict';

// Chapter-based route: the order in which a speedrunner plays the campaign,
// including revisits (e.g. Cemetery of the Eternals three times in Act 1).
//
// Progress is derived from the order of zones a character entered:
//  - Linear acts: a pointer moves forward to the next chapter in that zone.
//    Chapters it jumps over are "skipped" and get flagged.
//  - Hub acts (Act 4 islands, Act 6 dreams): chapters are grouped; groups can
//    be done in any order once their requirements are complete.

class Route {
  constructor(routeData, campaign) {
    this.campaign = campaign;
    this.chapters = [];
    for (const act of routeData.acts) {
      for (const ch of act.chapters) {
        const pos = campaign.findZone(ch.zone, null, act.act);
        this.chapters.push({
          act: act.act,
          hub: !!act.hub,
          zone: ch.zone,
          key: pos ? `${pos.act}-${pos.index}` : null,
          steps: ch.steps,
          group: ch.group || null,
          requires: ch.requires || [],
          optional: !!ch.optional,
        });
      }
    }
  }

  // history: ordered list of "act-index" zone keys and "town" markers.
  //
  // Players rarely follow a guide exactly, so progress is counted per zone
  // instead of matched in order: every separate visit of a zone completes the
  // next chapter of that zone. Going to town and back through a portal is the
  // same visit; coming in from another zone is a new one.
  progress(history) {
    const entered = new Array(this.chapters.length).fill(false);
    const visits = new Map();
    let lastZone = null;
    let p = -1;
    for (const h of history) {
      if (h === 'town') continue;
      if (h === lastZone) continue;
      lastZone = h;
      const n = (visits.get(h) || 0) + 1;
      visits.set(h, n);
      let seen = 0;
      for (let i = 0; i < this.chapters.length; i++) {
        if (this.chapters[i].key !== h) continue;
        seen++;
        if (seen === n) {
          entered[i] = true;
          p = Math.max(p, i);
          break;
        }
      }
    }
    const skipped = [];
    for (let i = 0; i < p; i++) {
      const c = this.chapters[i];
      if (entered[i] || c.optional) continue;
      if (!c.hub || this._actPassed(c.act, p)) skipped.push(i);
    }
    return { entered, pointer: p, skipped };
  }

  _actPassed(act, p) {
    return p >= 0 && this.chapters[p].act > act;
  }

  _firstNotEntered(pred, entered) {
    return this.chapters.findIndex((c, i) => pred(c) && !entered[i]);
  }

  _groupDone(act, group, entered) {
    return this.chapters.every((c, i) => c.act !== act || c.group !== group || entered[i]);
  }

  _requirementsMet(c, entered) {
    return c.requires.every((g) => this._groupDone(c.act, g, entered));
  }

  // Recommended chapter after chapter i (or the first one if i < 0).
  nextAfter(i, entered) {
    const c = i >= 0 ? this.chapters[i] : null;
    if (c && c.hub) {
      // Finish the current group first.
      for (let k = i + 1; k < this.chapters.length; k++) {
        const n = this.chapters[k];
        if (n.act !== c.act || n.group !== c.group) break;
        if (!entered[k]) return k;
      }
      return this.firstOpenInAct(c.act, entered, i);
    }
    let n = i + 1;
    while (n < this.chapters.length && !this.chapters[n].hub && entered[n]) n++;
    if (n >= this.chapters.length) return -1;
    if (this.chapters[n].hub) return this.firstOpenInAct(this.chapters[n].act, entered, -1);
    return n;
  }

  // First chapter of the act whose group is open and unlocked, in route order.
  firstOpenInAct(act, entered, exclude) {
    for (let k = 0; k < this.chapters.length; k++) {
      const n = this.chapters[k];
      if (n.act !== act || k === exclude || entered[k] || n.optional) continue;
      if (this._requirementsMet(n, entered)) return k;
    }
    // Act finished: first chapter of the next act.
    const nextAct = this.chapters.findIndex((n) => n.act > act);
    if (nextAct < 0) return -1;
    return this.chapters[nextAct].hub ? this.firstOpenInAct(this.chapters[nextAct].act, entered, -1) : nextAct;
  }

  // Which chapter to show for the zone you are in right now (or -1).
  chapterForZone(key, prog) {
    if (!key) return -1;
    const p = prog.pointer;
    if (p >= 0 && this.chapters[p].key === key) return p;
    // Last entered chapter in that zone (hub acts, revisits).
    let best = -1;
    this.chapters.forEach((c, i) => {
      if (c.key === key && prog.entered[i]) best = i;
    });
    if (best >= 0) return best;
    return this.chapters.findIndex((c) => c.key === key);
  }

  missingRequirements(i, entered) {
    const c = this.chapters[i];
    return c.requires.filter((g) => !this._groupDone(c.act, g, entered));
  }
}

module.exports = { Route };
