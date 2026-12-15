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
const P = `${T} Successfully allocated passive skill id: shock3, name: Shock Effect`;
// Own character: every level-up from `from` to `to`, each followed by an allocation.
const own = (name, cls, from, to) => {
  const out = [];
  for (let l = from; l <= to; l++) out.push(`${T} : ${name} (${cls}) is now level ${l}`, P);
  return out;
};

test('parses log lines', () => {
  assert.deepStrictEqual(parseLine(`${D} Generating level 12 area "G1_8" with seed 1`), { type: 'area', areaLevel: 12, areaId: 'G1_8' });
  assert.deepStrictEqual(parseLine(`${T} [SCENE] Set Source [Ogham Farmlands]`), { type: 'zone', name: 'Ogham Farmlands' });
  assert.strictEqual(parseLine(`${T} [SCENE] Set Source [(null)]`), null);
  assert.deepStrictEqual(parseLine(`${T} : You have entered The Grelwood.`), { type: 'zone', name: 'The Grelwood' });
  assert.deepStrictEqual(parseLine(`${T} : Chris (Witch) is now level 13`), { type: 'level', character: 'Chris', className: 'Witch', level: 13, date: '2026-12-15' });
  assert.strictEqual(parseLine(`${T} random chatter`), null);
  assert.deepStrictEqual(parseLine(P), { type: 'passive' });
});

test('finds zones, ignores "The" and case', () => {
  assert.deepStrictEqual(campaign.findZone('Grelwood'), { act: 1, index: 3 });
  assert.deepStrictEqual(campaign.findZone('the spires of deshar'), campaign.findByAreaId('G2_9_2'));
  assert.strictEqual(campaign.findTown('Kingsmarch'), 4);
  assert.strictEqual(campaign.findZone('Hideout'), null);
});

test('xp band', () => {
  assert.strictEqual(xpBand(20, 22).status, 'ok');
  assert.strictEqual(xpBand(20, 25).status, 'under');
  assert.strictEqual(xpBand(40, 33).status, 'over');
  // Above the area there is no safe zone (examples from the tool comparison).
  assert.strictEqual(xpBand(30, 26).pct, 43);
  assert.strictEqual(xpBand(20, 26).pct, 77);
  assert.strictEqual(xpBand(45, 48).pct, 100);
});

test('tracker reconstructs progress per character', () => {
  const tr = new Tracker(campaign);
  const lines = [
    ...own('Main', 'Witch', 2, 20),
    `${T} [SCENE] Set Source [The Riverbank]`,
    `${T} : Alt (Monk) is now level 2`,
    P,
    `${T} [SCENE] Set Source [Clearfell]`,
    `${T} : Alt (Monk) is now level 3`,
    P,
    // main character session
    `${D} Generating level 21 area "G2_3" with seed 1`,
    `${T} [SCENE] Set Source [Keth]`,
    `${T} [SCENE] Set Source [The Ardura Caravan]`,
    `${D} Generating level 28 area "G2_9" with seed 1`,
    `${T} [SCENE] Set Source [Deshar]`,
    `${T} : Stranger (Ranger) is now level 40`,
    ...own('Main', 'Witch', 21, 29),
    `${T} [SCENE] Set Source [The Ardura Caravan]`,
  ];
  for (const l of lines) tr.handle(parseLine(l));
  tr.flush();
  const main = tr.snapshot().character;
  assert.strictEqual(main.name, 'Main');
  assert.strictEqual(main.level, 29);
  assert.deepStrictEqual(main.furthest, campaign.findByAreaId('G2_8'));
  assert.strictEqual(tr.snapshot().currentZone.town, 2);
  assert.deepStrictEqual(tr.snapshot().characters.map((c) => c.name).sort(), ['Alt', 'Main']);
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
    ...own('Main', 'Witch', 2, 25),
  ];
  for (const l of lines) tr.handle(parseLine(l));
  tr.flush();
  const snap = tr.snapshot();
  assert.strictEqual(snap.currentZone.name, 'Valley of the Titans');
  assert.deepStrictEqual(snap.character.furthest, campaign.findByAreaId('G2_6'));
  assert.strictEqual(campaign.findTownByAreaId('G2_town'), 2);
});

test('other players levelling up in the same area are not own characters', () => {
  const tr = new Tracker(campaign);
  const lines = [
    ...own('Main', 'Witch', 2, 10),
    `${D} Generating level 11 area "G1_12" with seed 1`,
    `${T} [SCENE] Set Source [Freythorn]`,
    `${T} : PartyGuy (Warrior) is now level 30`,
    P, // you happen to allocate a point right after their level-up
    `${T} : PartyGuy (Warrior) is now level 31`,
    `${T} : Main (Witch) is now level 11`, P,
  ];
  for (const l of lines) tr.handle(parseLine(l));
  tr.flush();
  const snap = tr.snapshot();
  assert.strictEqual(snap.activeName, 'Main');
  assert.deepStrictEqual(snap.characters.map((c) => c.name), ['Main']);
  assert.deepStrictEqual(snap.character.furthest, campaign.findByAreaId('G1_12'));
});

test('re-entering an instance without a new area id uses the zone name', () => {
  const tr = new Tracker(campaign);
  const lines = [
    ...own('Main', 'Witch', 2, 20),
    `${D} Generating level 20 area "G2_3a" with seed 1`,
    `${T} [SCENE] Set Source [The Halani Gates]`,
    `${D} Generating level 32 area "G2_town" with seed 1`,
    `${T} [SCENE] Set Source [The Ardura Caravan]`,
    `${T} [SCENE] Set Source [The Halani Gates]`,
  ];
  for (const l of lines) tr.handle(parseLine(l));
  tr.flush();
  assert.deepStrictEqual(tr.snapshot().currentZone.pos, campaign.findByAreaId('G2_3a'));
});

test('boss dialogue is evidence, observed area level is kept', () => {
  const tr = new Tracker(campaign);
  const lines = [
    ...own('Main', 'Witch', 2, 3),
    `${D} Generating level 2 area "G1_2" with seed 1`,
    `${T} [SCENE] Set Source [Clearfell]`,
    `${T} Beira of the Rotten Pack: Be still!`,
    `${T} #SomePlayer: Beira of the Rotten Pack lol`,
    `${D} Generating level 48 area "G4_5_1" with seed 1`,
    `${T} [SCENE] Set Source [Abandoned Prison]`,
    ...own('Main', 'Witch', 4, 4),
  ];
  for (const l of lines) tr.handle(parseLine(l));
  tr.flush();
  const snap = tr.snapshot();
  const clearfell = campaign.findByAreaId('G1_2');
  assert.deepStrictEqual(snap.character.evidence, [`${clearfell.act}-${clearfell.index}-0`]);
  const prison = campaign.findByAreaId('G4_5_1');
  assert.strictEqual(snap.observedLevels[`${prison.act}-${prison.index}`], 48);
});

test('quest dialogue confirms a reward only when all parts are seen', () => {
  const tr = new Tracker(campaign);
  const halls = campaign.findByAreaId('G4_4_2');
  const id = `${halls.act}-${halls.index}-0`;
  const lines = [
    ...own('Main', 'Witch', 2, 47),
    `${T} Kaom: Ngamahu smiles upon your strength.`,
    `${T} Maata: The forest smiles upon your bravery.`,
  ];
  for (const l of lines) tr.handle(parseLine(l));
  tr.flush();
  assert.deepStrictEqual(tr.snapshot().character.confirmed, []);
  tr.handle(parseLine(`${T} Rakiata: Tasalio smiles upon your fluidity.`));
  tr.flush();
  assert.deepStrictEqual(tr.snapshot().character.confirmed, [id]);
});

test('reward, focus and version lines are parsed', () => {
  assert.deepStrictEqual(parseLine(`${T} : You have received 2 Passive Skill Points.`), { type: 'reward', kind: 'passive', amount: 2, text: '+2 Passivpunkte' });
  assert.strictEqual(parseLine(`${T} : You have received 2 Weapon Set Passive Skill Points.`), null);
  assert.deepStrictEqual(parseLine(`${T} : Main has received +10% to [Resistances|Cold Resistance].`), { type: 'reward', kind: 'resistance', character: 'Main', text: '+10% to Cold Resistance' });
  assert.deepStrictEqual(parseLine(`${T} [WINDOW] Lost focus`), { type: 'focus', focused: false });
  assert.deepStrictEqual(parseLine(`${T} [HTTP2] User agent: PoE poe2_production/tags/1.0.0b Windows x64`), { type: 'version', version: '1.0.0b' });
});

test('area ids match case-insensitively and without a trailing underscore', () => {
  assert.deepStrictEqual(campaign.findByAreaId('g5_8_2'), campaign.findByAreaId('G5_8_2'));
  assert.ok(campaign.findByAreaId('c_G3_16_'));
  assert.ok(campaign.findByAreaId('G4_11_1b'));
});

test('"You have received" passive points are matched to the quest', () => {
  const tr = new Tracker(campaign);
  const zone = (id, lvl, name) => [`${D} Generating level ${lvl} area "${id}" with seed 1`, `${T} [SCENE] Set Source [${name}]`];
  const got = `${T} : You have received 2 Passive Skill Points.`;
  const lines = [
    ...own('Main', 'Witch', 2, 10),
    ...zone('G1_11', 10, 'Hunting Grounds'),
    got, // in the zone of the reward
    ...zone('G1_13_1', 12, 'Ogham Farmlands'),
    ...zone('G1_town', 15, 'Clearfell Encampment'),
    got, // in town: Ogham Farmlands is the only open passive reward you visited
    ...zone('G3_16', 44, 'Aggorat'),
    ...zone('G3_3', 34, 'Jungle Ruins'),
    ...zone('G3_town', 44, 'Ziggurat Encampment'),
    got, // two candidates (Jungle Ruins, Aggorat): not assigned
  ];
  for (const l of lines) tr.handle(parseLine(l));
  tr.flush();
  const c = tr.snapshot().character;
  const id = (act, name) => `${act}-${data.acts[act - 1].zones.findIndex((z) => z.name === name)}-0`;
  assert.ok(c.confirmed.includes(id(1, 'Hunting Grounds')));
  assert.ok(c.confirmed.includes(id(1, 'Ogham Farmlands')));
  assert.strictEqual(c.received.length, 3);
  assert.strictEqual(c.received[2].rewardId, null);
});

test('ascendancy trials: completion dialogue and allocated ascendancy nodes', () => {
  const tr = new Tracker(campaign);
  const lines = [
    ...own('Main', 'Ranger', 2, 30),
    `${T} Balbala, the Advisor: I knew you would succeed!`,
    `${T} The Trialmaster: Are you ready, Challenger?`,
    `${T} Successfully allocated passive skill id: AscendancyRanger1Small2, name: Projectile Speed`,
  ];
  for (const l of lines) tr.handle(parseLine(l));
  tr.flush();
  const c = tr.snapshot().character;
  const sek = `2-${data.acts[1].zones.findIndex((z) => z.name === 'Trial of the Sekhemas')}-0`;
  const chaos = `3-${data.acts[2].zones.findIndex((z) => z.name === 'The Trial of Chaos')}-0`;
  assert.ok(c.confirmed.includes(sek));
  assert.ok(!c.confirmed.includes(chaos));
  for (const l of [`${T} The Trialmaster: May the strong grow even stronger.`]) tr.handle(parseLine(l));
  tr.flush();
  assert.ok(tr.snapshot().character.confirmed.includes(chaos));
});
