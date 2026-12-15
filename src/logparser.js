'use strict';

// Parses single lines of the Path of Exile 2 Client.txt log.
// Returns an event object or null.
//
// Known line shapes (English client):
//   ... [DEBUG Client 123] Generating level 12 area "G1_8" with seed 4711
//   ... [INFO Client 123] [SCENE] Set Source [Ogham Farmlands]
//   ... [INFO Client 123] : You have entered Ogham Farmlands.
//   ... [INFO Client 123] : Chris (Warrior) is now level 13

const RE_GENERATING = /Generating level (\d+) area "([^"]+)"/;
const RE_SCENE = /\[SCENE\] Set Source \[([^\]]+)\]/;
const RE_ENTERED = /: You have entered (.+?)\.?\s*$/;
const RE_LEVEL = /: (.+?) \(([^)]+)\) is now level (\d+)/;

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
  if (m) return { type: 'level', character: m[1], className: m[2], level: Number(m[3]) };

  return null;
}

module.exports = { parseLine };
