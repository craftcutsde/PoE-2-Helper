'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { Campaign } = require('../src/campaign');
const { Route } = require('../src/route');

const load = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', f), 'utf8'));
const campaign = new Campaign(load('campaign-1.0.json'));
const route = new Route(load('route-1.0.json'), campaign);
const key = (name, act) => {
  const p = campaign.findZone(name, null, act);
  return `${p.act}-${p.index}`;
};
const idx = (zone, nth = 0) => route.chapters.map((c, i) => ({ c, i })).filter(({ c }) => c.zone === zone)[nth].i;

test('every chapter zone resolves', () => {
  assert.ok(route.chapters.every((c) => c.key));
});

test('Act 1 revisits of the cemetery advance chapter by chapter', () => {
  const h = ['Clearfell', 'The Grelwood', 'The Red Vale', 'town', 'The Grelwood', 'The Grim Tangle', 'Cemetery of the Eternals',
    'Mausoleum of the Praetor', 'town', 'Cemetery of the Eternals'].map((z) => (z === 'town' ? z : key(z, 1)));
  const prog = route.progress(h);
  assert.strictEqual(prog.pointer, idx('Cemetery of the Eternals', 1));
  assert.deepStrictEqual(prog.skipped, []);
  assert.strictEqual(route.nextAfter(prog.pointer, prog.entered), idx('Tomb of the Consort'));
});

test('jumping ahead flags skipped chapters', () => {
  const h = ['Clearfell', 'The Grelwood', 'The Red Vale', 'town', 'The Grelwood', 'The Grim Tangle', 'Cemetery of the Eternals',
    'Mausoleum of the Praetor', 'town', 'Cemetery of the Eternals', 'Tomb of the Consort', 'town', 'Cemetery of the Eternals',
    'Hunting Grounds', 'Ogham Farmlands'].map((z) => (z === 'town' ? z : key(z, 1)));
  const prog = route.progress(h);
  assert.deepStrictEqual(prog.skipped, [idx('Freythorn')]);
});

test('Act 4 islands: finish the current island, then the first open one', () => {
  const act3 = route.chapters.filter((c) => c.act === 3).map((c) => c.key);
  const h = [...act3, 'town', key("Kedge Bay", 4), key("Journey's End", 4), key('Shrike Island', 4), 'town', key('Abandoned Prison', 4)];
  const prog = route.progress(h);
  const prison = route.chapterForZone(key('Abandoned Prison', 4), prog);
  assert.strictEqual(route.nextAfter(prison, prog.entered), idx('Solitary Confinement'));
  prog.entered[idx('Solitary Confinement')] = true;
  assert.strictEqual(route.nextAfter(idx('Solitary Confinement'), prog.entered), idx('Isle of Kin'));
  assert.deepStrictEqual(route.missingRequirements(idx('Arastas'), prog.entered), ['kin', 'hinekora', 'kedge', 'whakapanu']);
});
