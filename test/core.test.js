'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { parseLine } = require('../src/logparser');
const { Campaign, xpBand } = require('../src/campaign');
const { Tracker } = require('../src/tracker');
const { replay, Tail } = require('../src/logwatcher');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'campaign-1.0.json'), 'utf8'));
const campaign = new Campaign(data);
const T = '2026/12/15 14:00:00 123456 cff945b9 [INFO Client 4242]';
const D = '2026/12/15 14:00:00 123456 cff945b9 [DEBUG Client 4242]';

test('parses log lines', () => {
  assert.deepStrictEqual(parseLine(`${D} Generating level 12 area "G1_8" with seed 1`), { type: 'area', areaLevel: 12, areaId: 'G1_8' });
  assert.deepStrictEqual(parseLine(`${T} [SCENE] Set Source [Ogham Farmlands]`), { type: 'zone', name: 'Ogham Farmlands' });
  assert.strictEqual(parseLine(`${T} [SCENE] Set Source [(null)]`), null);
  assert.deepStrictEqual(parseLine(`${T} : You have entered The Grelwood.`), { type: 'zone', name: 'The Grelwood' });
  assert.deepStrictEqual(parseLine(`${T} : Chris (Witch) is now level 13`), { type: 'level', character: 'Chris', className: 'Witch', level: 13 });
  assert.strictEqual(parseLine(`${T} random chatter`), null);
});

test('finds zones, ignores "The" and case', () => {
  assert.deepStrictEqual(campaign.findZone('Grelwood'), { act: 1, index: 3 });
  assert.deepStrictEqual(campaign.findZone('the spires of deshar'), campaign.findByAreaId('G2_9_2'));
  assert.strictEqual(campaign.findTown('Kingsmarch'), 4);
  assert.strictEqual(campaign.findZone('Hideout'), null);
});

test('xp band', () => {
  assert.strictEqual(xpBand(20, 22).status, 'ok');
  assert.strictEqual(xpBand(20, 25).status, 'underleveled');
  assert.strictEqual(xpBand(40, 33).status, 'overleveled');
});

test('tracker reconstructs progress per character', () => {
  const tr = new Tracker(campaign);
  const lines = [
    `${T} [SCENE] Set Source [The Riverbank]`,
    `${T} : Alt (Monk) is now level 2`,
    `${T} [SCENE] Set Source [Clearfell]`,
    `${T} : Alt (Monk) is now level 3`,
    // main character session
    `${D} Generating level 21 area "G2_3" with seed 1`,
    `${T} [SCENE] Set Source [Keth]`,
    `${T} [SCENE] Set Source [The Ardura Caravan]`,
    `${D} Generating level 28 area "G2_9" with seed 1`,
    `${T} [SCENE] Set Source [Deshar]`,
    `${T} : Main (Witch) is now level 29`,
    `${T} [SCENE] Set Source [The Ardura Caravan]`,
  ];
  for (const l of lines) tr.handle(parseLine(l));
  tr.flush();
  const main = tr.snapshot().character;
  assert.strictEqual(main.name, 'Main');
  assert.strictEqual(main.level, 29);
  assert.deepStrictEqual(main.furthest, campaign.findByAreaId('G2_8'));
  assert.strictEqual(tr.snapshot().currentZone.town, 2);
  const alt = tr.snapshot('Alt').character;
  assert.deepStrictEqual(alt.furthest, { act: 1, index: 1 });
});

test('replay + tail read a log file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poe2h-'));
  const file = path.join(dir, 'Client.txt');
  fs.writeFileSync(file, `${T} [SCENE] Set Source [Clearfell]\r\n${T} : Main (Witch) is now level 3\r\n`);
  const evs = [];
  const off = await replay(file, (e) => evs.push(e));
  assert.strictEqual(evs.length, 2);
  const live = [];
  const tail = new Tail(file, off, (e) => live.push(e), 20);
  fs.appendFileSync(file, `${T} [SCENE] Set Source [The Grelwood]\r\n${T} : Main (Wi`);
  await new Promise((r) => setTimeout(r, 80));
  fs.appendFileSync(file, `tch) is now level 4\r\n`);
  await new Promise((r) => setTimeout(r, 80));
  tail.stop();
  assert.deepStrictEqual(live.map((e) => e.type), ['zone', 'level']);
  assert.strictEqual(live[1].level, 4);
});

test('area id wins over name; "Act N" scene names are ignored', () => {
  const tr = new Tracker(campaign);
  const lines = [
    `${D} Generating level 32 area "G2_town" with seed 1`,
    `${T} [SCENE] Set Source [(null)]`,
    `${T} [SCENE] Set Source [Act 2]`,
    `${T} [SCENE] Set Source [The Ardura Caravan]`,
    `${D} Generating level 24 area "G2_6" with seed 1`,
    `${T} [SCENE] Set Source [Valley of the Titans]`,
    `${T} : Main (Witch) is now level 25`,
  ];
  for (const l of lines) tr.handle(parseLine(l));
  tr.flush();
  const snap = tr.snapshot();
  assert.strictEqual(snap.currentZone.name, 'Valley of the Titans');
  assert.deepStrictEqual(snap.character.furthest, campaign.findByAreaId('G2_6'));
  assert.strictEqual(campaign.findTownByAreaId('G2_town'), 2);
});
