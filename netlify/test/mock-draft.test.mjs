import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  addMockPick, chemistryWithRoster, createMockDraft, mockRosters, nextMockTurn, restoreMockDraft
} from '../../scripts/mock-draft.mjs';

const players = JSON.parse(readFileSync(new URL('../../data/players.json', import.meta.url), 'utf8'));
const pool = new Set(players);
const teams = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

test('snake rounds fill all eight rosters with nine unique picks and stop', () => {
  const draft = createMockDraft(teams);
  const results = players.slice(0, 72).map(player => addMockPick(draft, player, pool));

  assert.deepEqual(results.slice(0, 17).map(({ team }) => team), [
    0, 1, 2, 3, 4, 5, 6, 7, 7, 6, 5, 4, 3, 2, 1, 0, 0
  ]);
  assert.deepEqual(mockRosters(draft).map(roster => roster.length), Array(8).fill(9));
  assert.equal(nextMockTurn(draft), null);
  assert.equal(addMockPick(draft, players[72], pool), null);
});

test('straight drafts repeat the supplied order and undo reopens the same slot', () => {
  const draft = createMockDraft(teams, false);
  const results = players.slice(0, 9).map(player => addMockPick(draft, player, pool));

  assert.deepEqual(results.map(({ team }) => team), [0, 1, 2, 3, 4, 5, 6, 7, 0]);
  assert.equal(addMockPick(draft, players[0], pool), null);
  assert.equal(addMockPick(draft, 'Not in the pool', pool), null);
  const removed = draft.picks.pop();
  assert.deepEqual(nextMockTurn(draft), { team: 0, round: 2 });
  assert.deepEqual(addMockPick(draft, removed.player, pool), removed);
});

test('reload drops invalid or duplicate picks and caps older overfilled rosters', () => {
  const saved = {
    teams, snake: true,
    picks: [
      ...players.slice(0, 10).map(player => ({ team: 0, player })),
      { team: 1, player: players[0] },
      { team: 2, player: 'Not in the pool' },
      { team: 99, player: players[15] }
    ]
  };
  const draft = restoreMockDraft(saved, null, pool);

  assert.deepEqual(mockRosters(draft), [players.slice(0, 9), [], [], [], [], [], [], []]);
  assert.deepEqual(nextMockTurn(draft), { team: 1, round: 1 });
  assert.deepEqual(addMockPick(draft, players[9], pool), { team: 1, player: players[9] });
});

test('older browser drafts keep their team order, pick mode, and valid picks', () => {
  const legacy = {
    order: teams, keepSnake: false,
    teamRosters: { A: [players[0], players[2]], B: [players[1]] }
  };
  const draft = restoreMockDraft(null, legacy, pool);

  assert.deepEqual(draft.teams, teams);
  assert.equal(draft.snake, false);
  assert.deepEqual(draft.picks.map(({ player }) => player), players.slice(0, 3));
  assert.deepEqual(nextMockTurn(draft), { team: 2, round: 1 });
  assert.deepEqual(restoreMockDraft(JSON.parse(JSON.stringify(draft)), null, pool), draft);
});

test('chemistry keeps matches in either direction and ignores the player themself', () => {
  const chemistry = { A: { likes: ['A', 'B'] }, C: { hates: ['A'] } };
  assert.deepEqual(chemistryWithRoster(chemistry, 'A', ['A', 'B', 'C']), { good: ['B'], bad: ['C'] });
});
