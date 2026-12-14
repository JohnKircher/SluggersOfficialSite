import assert from 'node:assert/strict';
import test from 'node:test';
import table from '../../data/chemistry.json' with { type: 'json' };
import { newSeason } from '../lib/season9-model.mjs';
import { newAllStarEvent, viewAllStarEvent } from '../lib/all-star-model.mjs';
import { chemistryWithRoster } from '../../scripts/mock-draft.mjs';
import { connection, battingLinks, fieldPairs, rosterLinks, miiSuggestion } from '../../scripts/lineup-chemistry.mjs';
const { catalog } = newSeason();
const { pool } = viewAllStarEvent(newAllStarEvent());
const allStar = name => pool.find(row => row.name === name);

test('every Season 9 card pairing agrees with the verified mock draft', () => {
  for (const row of catalog) for (const other of catalog) {
    if (row.id === other.id) continue;
    const { good, bad } = chemistryWithRoster(table, row.name, [other.name]);
    assert.equal(connection(table, row, other), good.length ? 'good' : bad.length ? 'bad' : 'neutral', row.name + ' + ' + other.name);
  }
});

test('All-Star board resolves display names, including King K. Rool and Blue Pianta', () => {
  const standard = pool.filter(row => !row.mii);
  for (const player of standard) for (const teammate of standard) {
    if (player.id === teammate.id) continue;
    const names = [player, teammate].map(row => catalog.find(other => other.engineName === row.engineName).name);
    const { good, bad } = chemistryWithRoster(table, names[0], [names[1]]);
    assert.equal(connection(table, player, teammate), good.length ? 'good' : bad.length ? 'bad' : 'neutral');
  }
});

test('duplicate color and gender remain two distinct players with neutral chemistry', () => {
  const [one, two] = pool.filter(row => row.mii).slice(0, 2);
  const blue = { color: 'Blue', gender: 'male' };
  const [first, second] = [one, two].map(row => ({ ...row, miiSlot: blue }));
  assert.equal(connection(table, first, second), 'neutral');
  assert.equal(connection(table, first, { ...second, miiSlot: { ...blue, gender: 'female' } }), 'good');
  assert.equal(connection(table, first, two), 'pending');
  assert.deepEqual(rosterLinks(table, allStar('Blue Pianta'), [first, second]).good, [first, second]);
  assert.deepEqual(miiSuggestion(table, one, [allStar('Blue Pianta')], ['Black', 'Blue']),
    { color: 'Blue', targets: [allStar('Blue Pianta')] });
  assert.equal(connection(table, { ...first, color: 'Yellow', gender: 'female', miiSlot: null }, allStar('Yellow Pianta')), 'good');
});

test('field links are unique undirected pairs and batting order wraps', () => {
  const order = ['Daisy', 'Bowser', 'Hammer Bro'].map(allStar);
  const pairs = fieldPairs(table, order.map((player, i) => ({ player, position: ['P','C','SS'][i] })));
  assert.equal(pairs.filter(row => row.kind === 'bad').length, 1);
  assert.deepEqual(pairs.find(row => row.kind === 'bad').to.player, order[2]);
  assert.deepEqual(battingLinks(table, order).map(row => row.kind), ['neutral', 'good', 'bad']);
  assert.equal(battingLinks(table, order)[2].next, order[0]);
  assert.equal(connection(null, order[0], order[1]), 'unknown');
});
