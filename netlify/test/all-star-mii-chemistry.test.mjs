import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { miiChemistry } from '../../all-star/mii-chemistry.mjs';
import gameRoster from '../lib/season9-catalog.json' with { type: 'json' };
import mockChemistry from '../../data/chemistry.json' with { type: 'json' };

function colorAndGender(engineName) {
  const [, color, female] = /^(.+) Mii( \(F\))?$/.exec(engineName);
  return { color, gender: female ? 'female' : 'male' };
}

test('Mii preview matches both directions of the stock game chemistry table', () => {
  const source = name => readFileSync(new URL(`../../scripts/stat-adjuster/${name}.js`, import.meta.url), 'utf8');
  const context = vm.createContext({});
  vm.runInContext(source('bytes'), context);
  const prefix = source('consts').split('let chemistryOffsets =')[0];
  const { players, data } = vm.runInContext(`${prefix}\n;({ players, data });`, context);
  const byName = new Map(players.map(player => [player.name, player]));
  const rating = (name, teammateName) =>
    data[byName.get(name).offset + 0x30 + byName.get(teammateName).old[9]];
  for (const engineName of gameRoster.miiEngineSlots) {
    const slot = colorAndGender(engineName);
    for (const [name, teammateEngineName] of gameRoster.builtIn) {
      const expected = {
        toTeammate: rating(engineName, teammateEngineName),
        fromTeammate: rating(teammateEngineName, engineName),
      };
      assert.deepEqual(miiChemistry(slot, { name, engineName: teammateEngineName }), expected, `${engineName} with ${name}`);
      assert.deepEqual(miiChemistry(slot, { name }), expected, `${engineName} with the display name ${name}`);
    }
    for (const teammateEngineName of gameRoster.miiEngineSlots) {
      const teammateSlot = colorAndGender(teammateEngineName);
      assert.deepEqual(miiChemistry(slot, { name: 'Selected Mii', mii: true }, teammateSlot), {
        toTeammate: rating(engineName, teammateEngineName),
        fromTeammate: rating(teammateEngineName, engineName),
      }, `${engineName} with ${teammateEngineName}`);
    }
  }
});

test('existing 19 mock draft slots agree with the game table', () => {
  const appearances = new Map(gameRoster.miiEngineSlots.map(engineName => {
    const slot = colorAndGender(engineName);
    return [`${slot.color} Mii ${slot.gender === 'female' ? 'Female' : 'Male'}`, slot];
  }));
  for (const [name, { likes, hates }] of Object.entries(mockChemistry)) {
    const slot = appearances.get(name);
    if (!slot) continue;
    for (const teammate of Object.keys(mockChemistry)) {
      const { toTeammate, fromTeammate } = miiChemistry(slot, { name: teammate }, appearances.get(teammate));
      const expected = likes.includes(teammate) ? 2 : hates.includes(teammate) ? 0 : 1;
      assert.equal(toTeammate, expected, `${name} to ${teammate}`);
      assert.equal(fromTeammate, expected, `${teammate} to ${name}`);
    }
  }
});

test('Fire Bro and Funky Kong use their built-in columns, and opposite genders pair within a color', () => {
  const good = { toTeammate: 2, fromTeammate: 2 };
  const neutral = { toTeammate: 1, fromTeammate: 1 };
  assert.deepEqual(miiChemistry({ color: 'Red', gender: 'female' }, { name: 'Fire Bro' }), good);
  assert.deepEqual(miiChemistry({ color: 'Orange', gender: 'male' }, { name: 'Fire Bro' }), neutral);
  assert.deepEqual(miiChemistry({ color: 'Light Blue', gender: 'female' }, { name: 'Funky Kong' }), good);
  assert.deepEqual(miiChemistry({ color: 'Yellow', gender: 'male' }, { name: 'Funky Kong' }), neutral);
  const player = { name: 'Selected Mii', mii: true, miiSlot: { color: 'Black', gender: 'female' } };
  assert.deepEqual(miiChemistry({ color: 'Black', gender: 'male' }, player), good);
  assert.deepEqual(miiChemistry({ color: 'Blue', gender: 'male' }, player), neutral);
  assert.deepEqual(miiChemistry({ color: 'Black', gender: 'female' }, player), neutral);
});

test('invalid appearance and unassigned Miis produce no chemistry preview', () => {
  assert.equal(miiChemistry({ color: 'Teal', gender: 'male' }, { name: 'Mario' }), null);
  assert.equal(miiChemistry({ color: 'Red', gender: 'female' }, { name: 'Badlands', mii: true }), null);
});
