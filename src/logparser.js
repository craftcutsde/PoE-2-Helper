'use strict';

// Parses single lines of the Path of Exile 2 Client.txt log.
// Returns an event object or null.
//
// Known line shapes (English client):
//   ... [DEBUG Client 123] Generating level 12 area "G1_8" with seed 4711
//   ... [INFO Client 123] [SCENE] Set Source [Ogham Farmlands]
//   ... [INFO Client 123] : You have entered Ogham Farmlands.
//   ... [INFO Client 123] : Chris (Warrior) is now level 13
//   ... [INFO Client 123] Successfully allocated passive skill id: shock3, name: Shock Effect
//
// Level-up lines are also written for other players in the same area, so
// passive allocations (which only the local player does) are used to tell
// own characters apart.

const RE_GENERATING = /Generating level (\d+) area "([^"]+)"/;
const RE_SCENE = /\[SCENE\] Set Source \[([^\]]+)\]/;
const RE_ENTERED = /: You have entered (.+?)\.?\s*$/;
const RE_LEVEL = /: (.+?) \(([^)]+)\) is now level (\d+)/;
const RE_PASSIVE = /Successfully allocated passive skill id: /;
// NPC and boss dialogue: "[INFO Client 123] Beira of the Rotten Pack: Be still!"
// (player chat has a channel prefix like # $ % & @, or is filtered by the
// tracker, which only looks at known speakers).
const RE_DIALOGUE = /\[INFO Client \d+\] ([^\[\]#$%&@:][^:]{0,60}): (.*)$/;

function parseLine(line) {
  let m = line.match(RE_GENERATING);
  if (m) return { type: 'area', areaLevel: Number(m[1]), areaId: m[2] };

  m = line.match(RE_SCENE);
  if (m) {
    const name = m[1].trim();
    if (!name || name === '(null)' || name === '(unknown)') return null;
    return { type: 'zone', name };
  }

  m = line.match(RE_ENTERED);
  if (m) return { type: 'zone', name: m[1].trim() };

  m = line.match(RE_LEVEL);
  if (m) {
    const d = line.match(/^(\d{4})\/(\d{2})\/(\d{2})/);
    const ev = { type: 'level', character: m[1], className: m[2], level: Number(m[3]) };
    if (d) ev.date = `${d[1]}-${d[2]}-${d[3]}`;
    return ev;
  }

  if (RE_PASSIVE.test(line)) return { type: 'passive' };

  m = line.match(RE_DIALOGUE);
  if (m) return { type: 'dialogue', speaker: m[1], text: m[2] };

  return null;
}

module.exports = { parseLine };
