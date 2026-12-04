import { validateSubmission } from '../scripts/season9-rules.mjs';

const validSide = side => side === 'home' || side === 'away';
const timestamp = value => typeof value === 'string' ? Date.parse(value) : NaN;

export function previousCardSelections(fixtures, current, roster) {
  if (!validSide(current.side) || !Number.isInteger(current.week)) return null;
  const clubId = current[`${current.side}Id`];
  if (!clubId) return null;
  const currentTime = timestamp(current.scheduledAt);
  const valid = fixtures.flatMap(fixture => {
    if (fixture.id === current.id || !Number.isInteger(fixture.week) || fixture.week >= current.week
        || !validSide(fixture.side) || fixture[`${fixture.side}Id`] !== clubId) return [];
    const time = timestamp(fixture.scheduledAt);
    if (Number.isFinite(currentTime) && time >= currentTime) return [];
    const submission = fixture.submissions?.[fixture.side];
    if (submission?.side !== fixture.side) return [];
    const verdict = validateSubmission(submission, roster);
    if (!verdict.ok) return [];
    const { lineup, battingOrder, pitchingOrder, starPlayerId, statAdjustments, changes } = verdict.submission;
    return [{
      week: fixture.week, night: fixture.night, slot: fixture.slot, time,
      selections: { lineup, battingOrder, pitchingOrder, starPlayerId, statAdjustments, changes },
    }];
  });
  if (!valid.length) return null;

  const week = Math.max(...valid.map(card => card.week));
  const latestWeek = valid.filter(card => card.week === week);
  const useTimes = latestWeek.every(card => Number.isFinite(card.time));
  latestWeek.sort((a, b) => (useTimes ? b.time - a.time : 0) || b.night - a.night || b.slot - a.slot);
  return latestWeek[0];
}
