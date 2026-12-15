'use strict';

const fs = require('fs');
const readline = require('readline');
const { parseLine } = require('./logparser');

const RELEVANT = /Generating level|\[SCENE\]|You have entered|is now level|Successfully allocated passive|received|\[WINDOW\]|User agent: PoE|\[INFO Client \d+\] [^\[:]{1,60}: /;

// Common install locations of Path of Exile 2 on Windows.
function candidateLogPaths() {
  const drives = ['C', 'D', 'E', 'F', 'G'];
  const rel = [
    'Program Files (x86)\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
    'Program Files\\Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
    'SteamLibrary\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
    'Steam\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
    'Games\\SteamLibrary\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt',
    'Program Files (x86)\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt',
    'Program Files\\Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt',
    'Grinding Gear Games\\Path of Exile 2\\logs\\Client.txt',
    'Games\\Path of Exile 2\\logs\\Client.txt',
    'Epic Games\\PathOfExile2\\logs\\Client.txt',
  ];
  const out = [];
  for (const d of drives) for (const r of rel) out.push(`${d}:\\${r}`);
  return out;
}

// Steam libraries listed in Steam's libraryfolders.vdf (idea from
// wraeclastXP, MIT, github.com/matthewloverton/wraeclastXP).
function steamLibraryLogPaths() {
  const vdfs = [
    'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf',
    'C:\\Program Files\\Steam\\steamapps\\libraryfolders.vdf',
  ];
  const out = [];
  for (const vdf of vdfs) {
    let text;
    try {
      text = fs.readFileSync(vdf, 'utf8');
    } catch (_) {
      continue;
    }
    for (const m of text.matchAll(/"path"\s+"([^"]+)"/g)) {
      const lib = m[1].replace(/\\\\/g, '\\');
      out.push(`${lib}\\steamapps\\common\\Path of Exile 2\\logs\\Client.txt`);
    }
  }
  return out;
}

function findLogFile() {
  for (const p of [...steamLibraryLogPaths(), ...candidateLogPaths()]) {
    try {
      if (fs.statSync(p).isFile()) return p;
    } catch (_) {
      /* not there */
    }
  }
  return null;
}

// Reads the whole log once, calling onEvent for every parsed event.
// Resolves with the byte offset where live tailing should continue.
function replay(file, onEvent) {
  return new Promise((resolve, reject) => {
    let size;
    try {
      size = fs.statSync(file).size;
    } catch (err) {
      reject(err);
      return;
    }
    const stream = fs.createReadStream(file, { encoding: 'utf8', end: Math.max(0, size - 1) });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
    rl.on('line', (line) => {
      if (!RELEVANT.test(line)) return;
      const ev = parseLine(line);
      if (ev) onEvent(ev);
    });
    rl.on('close', () => resolve(size));
    stream.on('error', reject);
  });
}

// Polls the file for appended data (the game keeps it open, so fs.watch is
// unreliable on Windows).
class Tail {
  constructor(file, offset, onEvent, intervalMs = 500) {
    this.file = file;
    this.offset = offset;
    this.onEvent = onEvent;
    this.rest = '';
    this.timer = setInterval(() => this._poll(), intervalMs);
  }

  _poll() {
    let size;
    try {
      size = fs.statSync(this.file).size;
    } catch (_) {
      return;
    }
    if (size < this.offset) {
      // Log was truncated or rotated.
      this.offset = 0;
      this.rest = '';
    }
    if (size === this.offset) return;
    const fd = fs.openSync(this.file, 'r');
    try {
      const len = size - this.offset;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, this.offset);
      this.offset = size;
      const text = this.rest + buf.toString('utf8');
      const lines = text.split(/\r?\n/);
      this.rest = lines.pop();
      for (const line of lines) {
        if (!RELEVANT.test(line)) continue;
        const ev = parseLine(line);
        if (ev) this.onEvent(ev);
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  stop() {
    clearInterval(this.timer);
  }
}

module.exports = { findLogFile, replay, Tail, candidateLogPaths, steamLibraryLogPaths };
