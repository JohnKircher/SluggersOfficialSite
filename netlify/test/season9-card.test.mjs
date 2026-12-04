import assert from 'node:assert/strict';
import test from 'node:test';
import { previousCardSelections } from '../../season9/reuse-card.mjs';
import { POSITIONS } from '../../scripts/season9-rules.mjs';

const roster = POSITIONS.map((_, index) => ({ id: `player-${index + 1}` }));
const order = roster.map(({ id }) => id);
const lineup = POSITIONS.map((position, index) => ({ position, id: order[index] }));
const current = { id: 'current', week: 4, side: 'home', homeId: 'team', awayId: 'opponent', scheduledAt: '2026-12-20T21:00:00.000Z' };

function fixture(id, week, night, slot, {
  scheduledAt = null, side = 'away', clubId = 'team', adjustment = {}, submitted = true,
} = {}) {
  const card = {
    side, lineup, battingOrder: [...order].reverse(), pitchingOrder: order,
    starPlayerId: order[3], statAdjustments: [{ playerId: order[1], stat: 'fielding', points: 8 }],
    changes: [{ playerId: order[2], kind: 'class', value: 1 }, { playerId: order[4], kind: 'trajectory', value: 'high' }],
    stadium: side === 'away' ? { ban: 'dk-jungle' }
      : { picks: ['mario-stadium-day', 'daisy-cruiser-night'], preferred: 'daisy-cruiser-night' },
    ...adjustment,
  };
  return {
    id, week, night, slot, scheduledAt, side, [`${side}Id`]: clubId,
    submissions: submitted ? { [side]: card } : {},
  };
}

test('reuse takes the last scheduled earlier-week card for the signed-in club and excludes the source stadium and side', () => {
  const chosen = fixture('chosen', 3, 1, 2, { scheduledAt: '2026-12-16T21:00:00.000Z' });
  const fixtures = [
    fixture('newer-week', 5, 2, 1),
    fixture('same-week', 4, 1, 1, { scheduledAt: '2026-12-17T21:00:00.000Z' }),
    fixture('other-team', 3, 2, 4, { clubId: 'other', scheduledAt: '2026-12-18T21:00:00.000Z' }),
    fixture('moved-to-future', 3, 2, 3, { scheduledAt: '2026-12-22T21:00:00.000Z' }),
    fixture('not-yet-submitted', 3, 2, 2, { submitted: false }),
    fixture('scheduled-earlier', 3, 2, 1, { scheduledAt: '2026-12-15T21:00:00.000Z' }),
    chosen,
  ];
  const previous = previousCardSelections(fixtures, current, roster);
  assert.deepEqual([previous.week, previous.night, previous.slot], [3, 1, 2]);
  const { side, stadium, ...copied } = chosen.submissions.away;
  assert.deepEqual(previous.selections, copied);
  previous.selections.battingOrder.reverse();
  assert.deepEqual(chosen.submissions.away.battingOrder, [...order].reverse());
});

test('reuse falls back to night and game order where times are missing', () => {
  const fixtures = [
    fixture('last-week-night-one', 3, 1, 4, { scheduledAt: '2026-12-14T21:00:00.000Z' }),
    fixture('last-week-night-two', 3, 2, 1),
    fixture('last-week-night-two-later', 3, 2, 2),
    fixture('older-week-with-time', 2, 2, 4, { scheduledAt: '2026-12-17T21:00:00.000Z' }),
  ];
  const previous = previousCardSelections(fixtures, current, roster);
  assert.deepEqual([previous.week, previous.night, previous.slot], [3, 2, 2]);
});

test('a roster change skips an incompatible submission and a missing valid card produces no selection', () => {
  const stale = fixture('stale', 3, 2, 1, {
    adjustment: { lineup: [{ position: 'P', id: 'old-player' }, ...lineup.slice(1)] },
  });
  const older = fixture('older', 2, 1, 1);
  assert.equal(previousCardSelections([stale, older], current, roster).week, 2);
  assert.equal(previousCardSelections([stale], current, roster), null);
  assert.equal(previousCardSelections([older], { ...current, side: undefined }, roster), null);
});
