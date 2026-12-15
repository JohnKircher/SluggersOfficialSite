// The public board always renders state.draft. The rehearsal board lives only in
// the commissioner's session and uses the same turn checks as the Discord menus.
export function renderDiscordDraft(root, state, { el, button, label, select, playerName, perform }) {
  const session = state.discord;
  const bot = state.discordBot ?? {};
  const ready = bot.online && bot.ready;
  const caption = text => el('p', 'as-muted', text);
  const mode = session?.mode;
  const test = mode === 'test';
  const finished = session?.status === 'complete';
  const paused = session?.status === 'paused';
  const server = bot.server || 'Super Sluggers League';
  const online = ready ? 'Team channels ready' : bot.online ? 'Bot connected' : 'Bot offline';
  const policy = 'Only Carby and Jmo can confirm picks for their own teams.';
  const oldSelect = root.querySelector('select');
  const header = el('div', 'as-heading', el('h3', '', test ? 'Private draft test' : mode ? 'Official Discord draft' : 'Discord draft'),
    el('span', 'dc-connection' + (bot.online ? ' is-online' : ''), online, bot.online && bot.server ? ' · ' + bot.server : ''));
  const connection = caption(bot.online ? bot.message || 'Keep Sluggers Discord Draft running on your PC.'
    : 'Open Sluggers Discord Draft on your PC to connect to Super Sluggers League. You can rehearse here while the bot is offline.');
  root.hidden = false;
  root.dataset.mode = mode || 'idle';
  root.replaceChildren(header);

  if (!session) {
    const location = select(bot.online ? [['discord', 'Private Discord + website'], ['site', 'Website only']]
      : [['site', 'Website only']], oldSelect?.classList.contains('dc-location') && oldSelect.options.length > 1 ? oldSelect.value : undefined, 'Test location');
    location.className = 'dc-location';
    if (!location.value) location.value = 'site';
    const expectedPick = state.draft.picks.length;
    const startTest = button('Start private test', () =>
      perform('discord-start', { mode: 'test', expectedPick, siteOnly: location.value === 'site' }, 'Private test started.'));
    const rehearsal = el('article', 'dc-choice', el('h4', '', 'Private test'),
      caption('Practice both sides here. For the owner-only Discord room, connect the bot before starting. Test picks stay off the public board.'),
      el('div', 'dc-picker', label('Test location', location), startTest));
    const options = el('div', 'dc-options', rehearsal);
    if (!state.draft.complete) {
      const next = state.teams.find(team => team.id === state.draft.currentTeamId);
      const start = button('Start official draft', () => {
        if (window.confirm(`Start the official draft and send draft boards to both private team channels on ${server}? ${next.name} is up for pick ${expectedPick + 1}. ${policy} Confirmed picks appear publicly.`)) {
          perform('discord-start', { mode: 'live', expectedPick }, 'Official Discord draft started.');
        }
      }, 'as-primary');
      start.disabled = !ready;
      options.append(el('article', 'dc-choice', el('h4', '', 'Official draft'),
        caption(`Pick ${expectedPick + 1} of 18 · ${next.name} is up. ${policy}`),
        caption(ready ? 'Teams alternate until both have nine players. Each confirmed pick goes live on this page.' : 'Connect the bot and set up both private team channels to start.'),
        start));
      root.append(connection, options);
    } else {
      const more = el('details', 'dc-details', el('summary', '', 'Run a separate private test'), connection, rehearsal);
      root.replaceChildren(more);
    }
    return;
  }

  const { id, turn, draft, teams } = session;
  const count = draft.picks.length;
  const current = teams.find(team => team.id === draft.currentTeamId);
  const fields = { id, turn, expectedPick: count };
  const control = (title, action, message, prompt, style = '') => button(title, () => {
    if (!prompt || window.confirm(prompt)) perform(action, fields, message);
  }, style);
  const actions = el('div', 'as-actions dc-actions');
  if (!finished) {
    const pause = paused ? control('Resume draft', 'discord-resume', 'Draft resumed.',
      test ? null : 'Resume the official draft in both Discord channels? Confirmed picks go live.', 'as-primary')
      : control('Pause draft', 'discord-pause', 'Draft paused.');
    pause.disabled = paused && !test && !ready;
    actions.append(pause);
  }
  if (test) {
    actions.append(control('Reset test', 'discord-reset-test', 'Test reset to pick one.',
      'Clear the private picks and restart this test at pick one? The official draft stays as it is.'),
      control('Delete test', 'discord-delete-test', 'Private test deleted.',
        'Delete this private test and its picks? This leaves the official draft untouched.', 'dc-delete'));
  } else {
    actions.append(control(finished ? 'End Discord session' : 'Switch to manual draft', 'discord-end',
      'Discord session closed. All official picks were kept.',
      'Close Discord picking and return control to the commissioner on this page? All confirmed picks will be kept.'));
    if (finished) {
      root.replaceChildren(el('div', 'dc-finish', el('div', '', el('h3', '', 'Discord draft complete'),
        caption('Both rosters are ready. Set Mii colors, boosts and lineups below.')), actions));
      return;
    }
  }

  const byId = new Map(state.pool.map(row => [row.id, row]));
  const picked = new Set(draft.picks.map(row => row.playerId));
  const last = draft.picks.at(-1);
  const lastTeam = teams.find(team => team.id === last?.teamId);
  const progress = el('div', 'dc-turn', el('div', '', el('small', 'dc-kicker', finished ? '18 of 18 picks' :
    (paused ? 'Paused · ' : '') + `Pick ${count + 1} of 18`),
    el('h4', '', finished ? 'Test complete' : current.name + (paused ? ' is next' : ' is on the clock'))),
    last ? el('div', 'dc-last', el('small', 'as-muted', `Last pick · ${lastTeam.name}`), playerName(byId.get(last.playerId))) : null);
  progress.setAttribute('role', 'status');
  root.append(progress);

  if (test) {
    root.append(caption(session.siteOnly
      ? 'Website-only test. To try Discord, connect the bot first, then delete this test and start another.'
      : 'Play both sides here or in the owner’s private Discord room. Only official picks appear publicly.'));
    if (!session.siteOnly && !ready) root.append(connection);
    if (!paused && !finished) {
      const options = state.pool.filter(row => !picked.has(row.id)).sort((a, b) => a.name.localeCompare(b.name));
      const chooser = select([['', 'Choose a player'], ...options.map(row => [row.id, row.name])],
        oldSelect?.dataset.turn === String(turn) && oldSelect.dataset.session === id ? oldSelect.value : '', 'Test player');
      chooser.dataset.turn = turn;
      chooser.dataset.session = id;
      const preview = el('div', 'dc-preview');
      const confirm = button('Confirm test pick', () => {
        if (chooser.value) perform('discord-test-pick', { ...fields, playerId: chooser.value, teamId: current.id }, 'Test pick confirmed.');
      }, 'as-primary');
      const show = () => {
        const row = byId.get(chooser.value);
        confirm.disabled = !row;
        preview.replaceChildren(row ? playerName(row) : el('span', 'as-muted', options.length + ' available'));
      };
      chooser.addEventListener('change', show);
      show();
      root.append(el('div', 'dc-picker dc-test-field', label('Test player · ' + current.name, chooser), preview, confirm));
    }
    if (finished) root.append(caption('Reset to try again or delete the test to return to the official draft.'));
  } else {
    root.append(ready ? caption(policy + ' The public board updates after each confirmation.') : connection);
  }
  root.append(actions, el('div', 'dc-options', ...teams.map(team => {
    const rows = draft.picks.flatMap(({ playerId, teamId }, index) => teamId !== team.id ? [] :
      [el('li', '', el('span', 'dc-number', '#' + (index + 1)), playerName(byId.get(playerId)))]);
    return el('article', 'dc-roster as-' + team.id,
      el('div', 'as-heading', el('h4', '', team.name), el('small', '', rows.length + ' / 9')),
      rows.length ? el('ol', '', ...rows) : caption('Waiting for the first pick.'));
  })));
}
