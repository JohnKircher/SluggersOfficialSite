export const POINT_BUDGET = 30;
export const CHANGE_BUDGET = 2;
export const MAX_MIIS_PER_TEAM = 8;

export const STAT_RULES = Object.freeze({
  fielding: { label: 'Fielding', max: 150, multiplier: 1 },
  speed: { label: 'Speed', max: 150, multiplier: 1 },
  slapContactSize: { label: 'Slap Contact Size', max: 150, multiplier: 3 },
  slapHitPower: { label: 'Slap Hit Power', max: 150, multiplier: 1 },
  chargeContactSize: { label: 'Charge Contact Size', max: 150, multiplier: 3 },
  chargeHitPower: { label: 'Charge Hit Power', max: 150, multiplier: 1 },
  pitchingStamina: { label: 'Pitching Stamina', max: 150, multiplier: 1 },
  curveballSpeed: { label: 'Curveball Speed', max: 200, multiplier: 1 },
  fastballSpeed: { label: 'Fastball Speed', max: 200, multiplier: 1 },
  curveballCurve: { label: 'Curveball Curve', max: 200, multiplier: 1 },
});

export const CLASSES = Object.freeze({ 0: 'Balanced', 1: 'Power', 2: 'Speed', 3: 'Technique' });
export const TRAJECTORIES = Object.freeze(['low', 'medium', 'high']);
export const POSITIONS = Object.freeze(['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF']);

export const STADIUM_FAMILIES = Object.freeze({
  'bowser': 'Bowser Castle / Bowser Jr. Playroom',
  'wario-city': 'Wario City',
  'luigis-mansion': "Luigi's Mansion",
  'yoshi-park': 'Yoshi Park',
  'mario-stadium': 'Mario Stadium',
  'dk-jungle': 'DK Jungle',
  'daisy-cruiser': 'Daisy Cruiser',
});

export const STADIUMS = Object.freeze([
  { slug: 'bowser-castle', venue: 'Bowser Castle', family: 'bowser', times: ['night'] },
  { slug: 'bowser-jr-playroom', venue: 'Bowser Jr. Playroom', family: 'bowser', times: ['day'] },
  ...Object.entries(STADIUM_FAMILIES).filter(([family]) => family !== 'bowser').map(([family, venue]) => ({
    slug: family, venue, family, times: ['day', 'night'],
  })),
].flatMap(({ slug, venue, family, times }) => times.map(time => ({
  id: `${slug}-${time}`, label: `${venue} (${time === 'day' ? 'Day' : 'Night'})`, venue, family, time,
}))));

const stadiumById = new Map(STADIUMS.map(stadium => [stadium.id, stadium]));

export function validateSubmission(input, roster) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['A match submission is required.'] };
  const rosterById = new Map(roster.map(player => [player.id, player]));
  if (input.side !== 'home' && input.side !== 'away') errors.push('Choose home or away.');

  const lineup = [];
  const usedPlayers = new Set();
  const usedPositions = new Set();
  if (!Array.isArray(input.lineup) || input.lineup.length !== POSITIONS.length) {
    errors.push('Fill all nine fielding positions.');
  } else {
    for (const entry of input.lineup) {
      const player = rosterById.get(entry?.id);
      const position = entry?.position;
      if (!player || usedPlayers.has(player.id) || !POSITIONS.includes(position) || usedPositions.has(position)) {
        errors.push('Use one different roster player in each fielding position.');
        break;
      }
      usedPlayers.add(player.id);
      usedPositions.add(position);
      lineup.push({ ...player, position });
    }
  }

  const starPlayerId = input.starPlayerId ?? null;
  if (starPlayerId !== null && !usedPlayers.has(starPlayerId)) errors.push('Star Player must be one of the nine fielded players.');

  const statAdjustments = [];
  const statKeys = new Set();
  let pointsSpent = 0;
  if (!Array.isArray(input.statAdjustments) || input.statAdjustments.length > POINT_BUDGET) {
    errors.push('Enter a valid list of stat adjustments.');
  } else {
    for (const row of input.statAdjustments) {
      if (!usedPlayers.has(row?.playerId) || !Object.hasOwn(STAT_RULES, row?.stat) || !Number.isInteger(row?.points) || row.points < 1 || row.points > POINT_BUDGET) {
        errors.push('Each stat adjustment needs a fielded player, an allowed stat, and whole points from 1 to 30.');
        continue;
      }
      const key = `${row.playerId}:${row.stat}`;
      if (statKeys.has(key)) errors.push('Combine repeated adjustments for the same player and stat into one row.');
      statKeys.add(key);
      pointsSpent += row.points;
      statAdjustments.push({ playerId: row.playerId, stat: row.stat, points: row.points });
    }
    if (pointsSpent > POINT_BUDGET) errors.push(`You have ${POINT_BUDGET} stat points. These choices spend ${pointsSpent}.`);
  }

  const changes = [];
  const changedFields = new Set();
  if (!Array.isArray(input.changes) || input.changes.length > CHANGE_BUDGET) {
    errors.push(`Choose at most ${CHANGE_BUDGET} class and trajectory changes combined.`);
  } else {
    for (const row of input.changes) {
      const validClass = row?.kind === 'class' && Number.isInteger(row.value) && Object.hasOwn(CLASSES, row.value);
      const validTrajectory = row?.kind === 'trajectory' && TRAJECTORIES.includes(row.value);
      if (!usedPlayers.has(row?.playerId) || (!validClass && !validTrajectory)) {
        errors.push('Each class or trajectory change needs a fielded player and an allowed value.');
        continue;
      }
      const key = `${row.playerId}:${row.kind}`;
      if (changedFields.has(key)) errors.push('Choose only one class and one trajectory per player.');
      changedFields.add(key);
      changes.push({ playerId: row.playerId, kind: row.kind, value: row.value });
    }
  }

  let stadium;
  if (input.side === 'home') {
    const picks = input.stadium?.picks;
    const preferred = input.stadium?.preferred;
    if (!Array.isArray(picks) || picks.length !== 2 || !picks.every(pick => stadiumById.has(pick))) {
      errors.push('Choose two allowed home stadium options.');
    } else if (stadiumById.get(picks[0]).family === stadiumById.get(picks[1]).family) {
      errors.push('Choose two stadium families so one away ban cannot block both picks.');
    } else if (!picks.includes(preferred)) {
      errors.push('The preferred stadium must be one of your two picks.');
    } else {
      stadium = { picks: [...picks], preferred };
    }
  } else if (input.side === 'away') {
    const ban = input.stadium?.ban;
    if (typeof ban !== 'string' || !Object.hasOwn(STADIUM_FAMILIES, ban)) errors.push('Choose one allowed away stadium ban.');
    else stadium = { ban };
  }

  const battingOrder = validateOrder(input.battingOrder, lineup.map(player => player.id), 'batting', errors);
  const pitchingOrder = validateOrder(input.pitchingOrder, lineup.map(player => player.id), 'pitching', errors);
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  return { ok: true, errors, submission: { side: input.side, lineup, battingOrder, pitchingOrder, starPlayerId, statAdjustments, changes, stadium },
    summary: { pointsSpent, pointsRemaining: POINT_BUDGET - pointsSpent, changesUsed: changes.length } };
}

function validateOrder(order, fielded, label, errors) {
  if (order === undefined) return [...fielded]; // Local form uses fielding order until integrated with the lineup editor.
  if (!Array.isArray(order) || order.length !== fielded.length || new Set(order).size !== fielded.length || order.some(id => !fielded.includes(id))) {
    errors.push(`Include every fielded player exactly once in the ${label} order.`);
    return [];
  }
  return [...order];
}

export function resolveStadium(home, away) {
  const eligible = home.picks.map(id => stadiumById.get(id)).filter(stadium => stadium && stadium.family !== away.ban);
  return eligible.find(stadium => stadium.id === home.preferred) ?? eligible[0] ?? null;
}

export function pitchingPlan(submission) {
  const starter = submission.lineup.find(player => player.position === 'P').id;
  return { starter, relief: submission.pitchingOrder.filter(id => id !== starter) };
}
