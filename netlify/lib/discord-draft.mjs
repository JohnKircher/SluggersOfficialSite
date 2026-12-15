import { createHash, randomBytes } from 'node:crypto';
import { AllStarError, commissionerAction, newAllStarEvent, viewAllStarEvent } from './all-star-model.mjs';

const teams = ['carby', 'jmo'];
const nonce = () => randomBytes(8).toString('hex');
const fingerprint = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const fresh = (bot, now) => Boolean(bot && now - bot.seen < 65_000);
const conflict = reason => { throw new AllStarError(409, reason); };
const invalid = reason => { throw new AllStarError(422, reason); };
const denied = () => { throw new AllStarError(403, 'This room or member cannot confirm that pick.'); };
function snowflake(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{15,19}$/.test(value)) invalid('Invalid Discord ID.');
  return value;
}

// Discord account and channel IDs are private, even in the commissioner's browser.
function configuration(input) {
  if (!input || input.server !== 'Super Sluggers League' || input.policy !== 'captain') invalid('Invalid draft room configuration.');
  const config = { guildId: snowflake(input.guildId), ownerId: snowflake(input.ownerId),
    testChannelId: snowflake(input.testChannelId), server: input.server.trim(), policy: input.policy, teams: null };
  if (input.teams != null) {
    const ids = new Set();
    const rooms = new Set([config.testChannelId]);
    config.teams = {};
    for (const side of teams) {
      const row = input.teams[side];
      if (!row || !Array.isArray(row.ids) || row.ids.length !== 4) invalid('Choose four GMs per team.');
      const members = row.ids.map(snowflake).sort();
      const captainId = snowflake(row.captainId);
      const channelId = snowflake(row.channelId);
      if (!members.includes(captainId)) invalid('The captain must be on their own team.');
      members.forEach(id => ids.add(id));
      rooms.add(channelId);
      config.teams[side] = { channelId, captainId, rosterHash: fingerprint(members) };
    }
    if (ids.size !== 8 || rooms.size !== 3) invalid('Teams need distinct members and rooms.');
  }
  return config;
}

function binding(config, mode) {
  const { guildId, ownerId, testChannelId, policy, teams } = config;
  return fingerprint(mode === 'test' ? [guildId, ownerId, testChannelId] : [guildId, policy, teams]);
}

function botView(record, now) {
  const { discordBot: bot, discord: room } = record;
  const online = fresh(bot, now);
  const config = bot?.config;
  const changed = room && !room.siteOnly && config && room.binding !== binding(config, room.mode);
  const ready = online && Boolean(config.teams) && !changed;
  const message = !online ? 'Open Sluggers Discord Draft on the league PC.'
    : changed ? 'Room access changed. Restore the original setup or end this session.'
    : !ready ? 'Private room connected. Select both teams in Discord to open the live rooms.'
    : 'Both team rooms are connected.';
  return { online, ready, message, server: config?.server ?? '', policy: 'captain' };
}

function activeEvent(record) {
  return record.discord.mode === 'test' ? record.discord.practice : record.event;
}

function roomView(record, toBot = false) {
  const room = record.discord;
  if (!room || (toBot && room.siteOnly)) return null;
  const { id, turn, mode, status, siteOnly } = room;
  const { draft, teams, pool } = viewAllStarEvent(activeEvent(record));
  return { id, turn, mode, status, siteOnly, draft, teams, ...(toBot ? { pool } : {}) };
}

export function privateView(record, now) {
  return { ...viewAllStarEvent(record.event, true), discord: roomView(record), discordBot: botView(record, now) };
}

function openRoom(record, mode, siteOnly) {
  record.discord = { id: nonce(), turn: nonce(), mode, status: 'active', siteOnly,
    binding: siteOnly ? null : binding(record.discordBot.config, mode),
    ...(mode === 'test' ? { practice: newAllStarEvent() } : {}) };
}
function checkTurn(record, form) {
  const room = record.discord;
  if (!room || form.id !== room.id || form.turn !== room.turn
      || form.expectedPick !== activeEvent(record).picks.length) conflict('That turn has ended. Check the latest board.');
}
function choose(record, form) {
  const room = record.discord;
  const event = activeEvent(record);
  if (room.status !== 'active') conflict('The draft is paused or finished.');
  if (viewAllStarEvent(event).draft.currentTeamId !== form.teamId) conflict('The other team is on the clock.');
  commissionerAction(event, { action: 'pick', playerId: form.playerId, expectedPick: form.expectedPick });
  room.turn = nonce();
  if (viewAllStarEvent(event).draft.complete) room.status = 'complete';
}

export function manageDraft(record, form, now) {
  const room = record.discord;
  const { action } = form;
  if (typeof action !== 'string' || !action.startsWith('discord-')) {
    if (room && ['pick', 'undo'].includes(action)) {
      if (room.mode !== 'live' || room.status !== 'complete') conflict('End the Discord session before editing official picks.');
      delete record.discord;
    }
    return commissionerAction(record.event, form);
  }
  const bot = botView(record, now);
  if (action === 'discord-start') {
    if (room || form.expectedPick !== record.event.picks.length) conflict('The draft changed. Refresh before starting.');
    if (!['test','live'].includes(form.mode)) invalid('Choose test or live.');
    if (form.mode === 'live') {
      if (viewAllStarEvent(record.event).draft.complete) conflict('All 18 picks are complete.');
      if (!bot.ready) conflict('Connect both private rooms first.');
    }
    openRoom(record, form.mode, form.mode === 'test' && (form.siteOnly === true || !bot.online));
    return;
  }
  checkTurn(record, form);
  if (room.mode === 'test') {
    if (action === 'discord-reset-test') return openRoom(record, 'test', room.siteOnly || !bot.online || room.binding !== binding(record.discordBot.config, 'test'));
    if (action === 'discord-delete-test') { delete record.discord; return; }
    if (action === 'discord-test-pick') return choose(record, form);
  } else if (action === 'discord-end') {
    delete record.discord;
    return;
  }
  if (action === 'discord-pause' && room.status === 'active') room.status = 'paused';
  else if (action === 'discord-resume' && room.status === 'paused') {
    if (room.mode === 'live' && !bot.ready) conflict('Reconnect the same rooms first.');
    room.status = 'active';
  } else conflict('This command is unavailable for the current draft.');
  room.turn = nonce();
}

// A scoped bot credential can report room membership and submit a single
// on-clock pick. Only a signed-in commissioner can open or switch a session.
export function botAction(record, form, now) {
  const room = record.discord;
  if (form.action === 'pulse') {
    const config = configuration(form.config);
    const old = record.discordBot;
    const changed = !old || now - old.seen >= 24000 || fingerprint(config) !== fingerprint(old.config);
    if (changed) record.discordBot = { config, seen: now };
    const mismatch = Boolean(room && !room.siteOnly && room.binding !== binding(config, room.mode));
    return { changed, result: { ok: true, mismatch, session: mismatch ? null : roomView(record, true) } };
  }
  if (form.action !== 'confirm') invalid('Unknown Discord action.');
  checkTurn(record, form);
  const bot = record.discordBot;
  if (!fresh(bot, now) || room.siteOnly || room.binding !== binding(bot.config, room.mode)) denied();
  const config = bot.config;
  if (form.guildId !== config.guildId || !teams.includes(form.teamId)) denied();
  if (room.mode === 'test') {
    if (form.channelId !== config.testChannelId || form.userId !== config.ownerId) denied();
  } else {
    const team = config.teams[form.teamId];
    if (form.channelId !== team.channelId || form.userId !== team.captainId) denied();
  }
  choose(record, form);
  return { result: { ok: true, session: roomView(record, true) } };
}
