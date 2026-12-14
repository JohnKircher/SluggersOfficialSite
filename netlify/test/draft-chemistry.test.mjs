import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import chemistry from '../../data/chemistry.json' with { type: 'json' };
import { chemistryWithRoster } from '../../scripts/mock-draft.mjs';
import { availableDraftPlayers } from '../../season9/official-draft.mjs';
import { newSeason } from '../lib/season9-model.mjs';

test('Daisy has bad chemistry with Hammer Bro only among the three Bros', () => {
  const bros = ['Fire Bro', 'Boomerang Bro', 'Hammer Bro'];
  assert.deepEqual(chemistryWithRoster(chemistry, 'Daisy', bros), { good: [], bad: ['Hammer Bro'] });

  const state = newSeason();
  const daisy = state.catalog.find(player => player.name === 'Daisy');
  state.clubs[0].roster.push(daisy);
  state.draft.picks.push({ playerId: daisy.id, clubId: state.clubs[0].id });
  const { options } = availableDraftPlayers(state, chemistry, 'Bro', 'bad');
  assert.deepEqual(options.map(({ player }) => player.name), ['Hammer Bro']);
});

test('every draft pairing matches the game chemistry table using native character IDs', () => {
  const source = name => readFileSync(new URL('../../scripts/stat-adjuster/' + name + '.js', import.meta.url), 'utf8');
  const context = vm.createContext({});
  vm.runInContext(source('bytes'), context);
  const { players, data } = vm.runInContext(source('consts').split('let chemistryOffsets =')[0] + '\n;({ players, data })', context);
  const byName = new Map(players.map(player => [player.name, player]));
  const { catalog } = newSeason();
  for (const player of catalog) {
    const row = byName.get(player.engineName);
    const teammates = catalog.filter(other => other.id !== player.id);
    const expected = { good: [], bad: [] };
    for (const teammate of teammates) {
      const column = byName.get(teammate.engineName).old[9];
      const rating = data[row.offset + 0x30 + column];
      if (rating === 2) expected.good.push(teammate.name);
      if (rating === 0) expected.bad.push(teammate.name);
    }
    assert.deepEqual(chemistryWithRoster(chemistry, player.name, teammates.map(p => p.name)), expected, player.name);
  }
});
