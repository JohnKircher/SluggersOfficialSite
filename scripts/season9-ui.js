(() => {
  "use strict";

  const leagueDate = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York",
  });
  const scheduledDate = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
  });
  const standingsLegend = [
    ["bye", "Division bye"], ["qualifier", "Playoff field"], ["out", "Outside playoff field"],
  ];
  const statViews = {
    batting: {
      filters: [["Batting average", "avg"], ["Games played", "games"], ["Home runs", "homeRuns"], ["RBI", "rbi"]],
      sorts: [["Batting average", "avg"], ["Games played", "games"], ["Home runs", "homeRuns"],
        ["Hits", "hits"], ["RBI", "rbi"], ["On-base percentage", "obp"], ["Slugging", "slg"], ["MVPs", "mvps"]],
    },
    pitching: {
      filters: [["Innings pitched", "outs"], ["ERA", "era"], ["Batting avg. against", "baa"], ["Strikeouts", "strikeouts"]],
      sorts: [["Innings pitched", "outs"], ["ERA", "era"], ["Batting avg. against", "baa"], ["Strikeouts", "strikeouts"]],
    },
  };

  function element(tag, className, ...children) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    item.append(...children);
    return item;
  }

  function control(text, action, className = "s9-button") {
    const button = element("button", className, text);
    button.type = "button";
    button.addEventListener("click", action);
    return button;
  }

  function selectOf(options, label) {
    const select = element("select");
    select.setAttribute("aria-label", label);
    for (const [value, text] of options) {
      const option = element("option", "", text);
      option.value = value;
      select.append(option);
    }
    return select;
  }

  function labeled(title, ...fields) {
    return element("label", "s9-field", element("span", "", title), ...fields);
  }

  function view(title, ...children) {
    return element("section", "s9-view", element("h2", "s9-view-title", title), ...children);
  }

  function divisionChip(division) {
    return element("span", `s9-division s9-${division}`, division === "east" ? "East" : "West");
  }

  function orderedStandings(data) {
    const byId = new Map(data.standings.map((row) => [row.id, row]));
    const rows = data.clubs.map((club) => {
      const row = byId.get(club.id);
      return { ...club, wins: row?.wins ?? 0, losses: row?.losses ?? 0,
        winPct: row?.winPct ?? 0, runDiff: row?.runDiff ?? 0, games: [] };
    });
    const records = new Map(rows.map((row) => [row.id, row.games]));
    const matches = [...data.matches].sort((a, b) => Date.parse(a.playedAt) - Date.parse(b.playedAt));
    for (const match of matches) {
      const [one, two] = match.teams;
      if (!one || !two || one.score === two.score) continue;
      records.get(one.clubId)?.push({ win: one.score > two.score, side: one.side });
      records.get(two.clubId)?.push({ win: two.score > one.score, side: two.side });
    }
    const order = (a, b) => b.winPct - a.winPct || b.runDiff - a.runDiff || a.name.localeCompare(b.name);
    rows.sort(order);
    const byes = ["east", "west"].map((division) => rows.find((row) => row.division === division)).filter(Boolean).sort(order);
    const remainder = rows.filter((row) => !byes.includes(row));
    return [
      ...byes.map((row) => ({ ...row, seed: "bye" })),
      ...remainder.map((row, index) => ({ ...row, seed: index < 4 ? "qualifier" : "out" })),
    ];
  }

  function streak(games) {
    const last = games[games.length - 1];
    if (!last) return "—";
    let count = 1;
    for (let index = games.length - 2; index >= 0 && games[index].win === last.win; index--) count++;
    return (last.win ? "W" : "L") + count;
  }

  function standingsView(data, table) {
    const ranked = orderedStandings(data);
    const hasGames = data.matches.length > 0;
    const title = "Season 9 Standings";
    const legend = element("div", "s9-seeding-legend", ...standingsLegend.map(([key, label]) =>
      element("span", `s9-seed-${key}`, label)));
    if (!ranked.length) return view(title, element("p", "s9-empty", "Teams will appear when divisions are finalized."));
    const standings = table(title, ["Team", "W", "L", "PCT", "Diff", "Streak", "Home W", "Away W"], ranked.map((row) => {
      const team = element("span", "s9-standing-team", row.name, divisionChip(row.division));
      const diff = row.runDiff > 0 ? "+" + row.runDiff : row.runDiff;
      const splitWins = (side) => row.games.filter((game) => game.win && game.side === side).length;
      return [team, row.wins, row.losses, row.wins + row.losses ? row.winPct.toFixed(3) : "—", diff,
        streak(row.games), splitWins("home"), splitWins("away")];
    }));
    standings.classList.add("s9-standings");
    if (hasGames) standings.querySelectorAll("tbody tr").forEach((row, i) => row.classList.add(`s9-seed-${ranked[i].seed}`));
    return view(title, ...(hasGames ? [legend] : []), standings, element("p", "s9-standings-note",
      "Seeds are provisional. Win percentage comes first, then run differential. Exact ties display alphabetically."));
  }

  function statLine(label, value, digits) {
    const text = value == null ? "—" : digits !== undefined ? Number(value).toFixed(digits) : value;
    return element("div", "", element("dt", "", label), element("dd", "", text));
  }

  function rosterGrid(players, reports, art, { teamLabels = false, mode = "overview" } = {}) {
    const roster = element("div", "s9-roster cards");
    if (!players.length) return element("p", "s9-empty", "No players match these filters.");
    for (const player of players) {
      const { batting: bat, pitching: pitch } = reports.get(player.id) ?? {};
      const playerName = element("h3", "", player.name);
      const image = art.portrait(player, art.images);
      const className = "character-card card-hover-pop s9-player" + (player.captain ? " captain-card" : "");
      const playerClass = art.classes[art.playerKey(player.name)];
      const stats = mode === "pitching"
        ? [["GP", pitch?.games], ["IP", pitch?.innings], ["ERA", pitch?.era, 2], ["BAA", pitch?.baa, 3], ["SO", pitch?.strikeouts]]
        : [["AVG", bat?.avg, 3], ["HR", bat?.homeRuns], ["RBI", bat?.rbi], ["GP", bat?.games],
          ...(mode === "overview" ? [["IP", pitch?.innings], ["ERA", pitch?.era, 2], ["BAA", pitch?.baa, 3]] : [["H", bat?.hits]])];
      const card = element("article", className);
      if (image) card.append(image);
      if (bat?.mvps) {
        const badge = element("span", "mvp-badge", `${bat.mvps} ★`);
        badge.setAttribute("aria-label", `${bat.mvps} game MVP award${bat.mvps === 1 ? "" : "s"}`);
        card.append(badge);
      }
      card.append(playerName);
      if (playerClass) card.append(element("p", "s9-player-class", `Class: ${playerClass}`));
      if (teamLabels && player.team) card.append(element("p", "s9-team-label", `Team: ${player.team}`));
      const hasStats = mode === "pitching" ? pitch : bat || pitch;
      card.append(hasStats ? element("dl", "s9-player-stats", ...stats.map(([label, value, digits]) =>
        statLine(label, value, digits))) : element("p", "s9-player-empty", mode === "pitching" ? "No innings pitched" : "No games played"));
      roster.append(card);
    }
    return roster;
  }

  function seasonPlayers(data) {
    const reports = new Map();
    const players = new Map(data.clubs.flatMap((club) =>
      club.roster.map((player) => [player.id, { ...player, team: club.name, clubId: club.id }])));
    const appearedOn = new Map(data.matches.flatMap((match) => match.teams.flatMap((team) =>
      [...team.batting, ...team.pitching].map((player) => [player.playerId, team]))));
    for (const group of ["batting", "pitching"]) {
      for (const row of data.seasonStats[group]) {
        const team = appearedOn.get(row.playerId);
        if (!players.has(row.playerId)) players.set(row.playerId, {
          id: row.playerId, name: row.name, team: team?.displayName, clubId: team?.clubId,
        });
        reports.set(row.playerId, { ...reports.get(row.playerId), [group]: row });
      }
    }
    return { reports, players: [...players.values()] };
  }

  function seasonLeaders(data, art) {
    return element("details", "s9-leaders", element("summary", "", "Stat leaders"), art.leadersTable(data.leaders));
  }

  function statGrid(data, active, art) {
    let mode = "batting";
    const filters = element("div", "s9-stat-rules");
    const sortField = labeled("Sort by");
    const panel = element("div", "s9-stat-output");
    const team = selectOf([["", "All teams"], ...data.clubs.map((club) => [club.id, club.name])], "Team");
    const playerClasses = [...new Set(Object.values(art.classes))].sort();
    const playerClass = selectOf([["", "All classes"], ...playerClasses.map((value) => [value, value])], "Class");
    let sort;
    let rules;
    const toggle = control("Switch to Pitching Stats", () => {
      mode = mode === "batting" ? "pitching" : "batting";
      toggle.textContent = mode === "batting" ? "Switch to Pitching Stats" : "Switch to Batting Stats";
      buildRules();
    });
    const reset = control("Reset filters", () => {
      playerClass.value = "";
      team.value = "";
      buildRules();
    }, "s9-button s9-secondary");
    function render() {
      const filtered = active.players.filter((player) => {
        if (playerClass.value && playerClass.value !== art.classes[art.playerKey(player.name)]) return false;
        if (team.value && team.value !== player.clubId) return false;
        const stats = active.reports.get(player.id)?.[mode];
        return rules.every(({ field, input, operator }) => {
          if (input.value === "") return true;
          if (stats?.[field] == null) return false;
          const actual = field === "outs" ? stats.outs / 3 : stats[field];
          return operator.value === "minimum" ? actual >= input.valueAsNumber : actual <= input.valueAsNumber;
        });
      });
      filtered.sort((a, b) => {
        const label = a.name.localeCompare(b.name);
        if (!sort.value) return label;
        const asc = ["era", "baa"].includes(sort.value);
        const left = active.reports.get(a.id)?.[mode]?.[sort.value];
        const right = active.reports.get(b.id)?.[mode]?.[sort.value];
        return left == null ? (right == null ? label : 1) : right == null ? -1 : ((asc ? left - right : right - left) || label);
      });
      panel.replaceChildren(rosterGrid(filtered, active.reports, art, { teamLabels: true, mode: mode === "pitching" ? mode : "overview" }));
    }
    function buildRules() {
      rules = statViews[mode].filters.map(([title, field]) => {
        const operator = selectOf([["minimum", "At least"], ["maximum", "At most"]], `${title} comparison`);
        const input = element("input");
        input.type = "number";
        input.min = "0";
        input.step = ["avg", "baa", "era", "outs"].includes(field) ? "any" : "1";
        input.setAttribute("aria-label", title);
        input.addEventListener("input", render);
        operator.addEventListener("change", render);
        return { field, input, operator, markup: labeled(title, element("span", "s9-rule", operator, input)) };
      });
      sort = selectOf([["", "Player name"], ...statViews[mode].sorts.map(([label, field]) => [field, label])], "Sort by");
      sort.addEventListener("change", render);
      sortField.replaceChildren(element("span", "", "Sort by"), sort);
      filters.replaceChildren(...rules.map(({ markup }) => markup));
      render();
    }
    team.addEventListener("change", render);
    playerClass.addEventListener("change", render);
    buildRules();
    return [element("div", "s9-filter s9-stat-filter",
      element("div", "s9-filter-line", labeled("Class", playerClass), labeled("Team", team), sortField, toggle, reset), filters), panel];
  }

  function when(fixture, match) {
    if (match?.playedAt) {
      const played = new Date(match.playedAt);
      if (!Number.isNaN(played.valueOf())) return leagueDate.format(played) + " ET";
    }
    if (fixture.scheduledAt) {
      const zoned = /(?:Z|[+-]\d\d:\d\d)$/.test(fixture.scheduledAt);
      const scheduled = new Date(zoned ? fixture.scheduledAt : fixture.scheduledAt + "Z");
      if (!Number.isNaN(scheduled.valueOf())) return (zoned ? leagueDate : scheduledDate).format(scheduled) + " ET";
    }
    return "Time to be set";
  }

  function matchup(data, art, fixture) {
    const match = data.matches.get(fixture.id);
    const teams = ["away", "home"].map((side) => match?.teams.find((team) => team.side === side) ?? {
      side, clubId: fixture[`${side}Id`], displayName: data.clubs.get(fixture[`${side}Id`])?.name ?? side,
    });
    const stadium = fixture.matchCard?.stadium ?? match?.stadium;
    const image = element("img", "s9-venue-art");
    image.src = "/assets/stadiums/" + (stadium ? art.stadiumArt[art.playerKey(stadium)] ?? "tbd.jpg" : "tbd.jpg");
    image.alt = stadium ?? "Stadium to be set";
    image.loading = "lazy";
    return { match, teams, stadium, image, time: when(fixture, match),
      day: fixture.matchCard?.day ?? match?.day, ban: fixture.matchCard?.awayBan, banSuccessful: fixture.matchCard?.banSuccessful };
  }

  function matchBadge(text, kind) {
    return element("span", `s9-match-badge s9-badge-${kind}`, text);
  }

  function dayAndBan(info) {
    const line = element("div", "s9-match-venue");
    if (info.day) {
      const kind = info.day.toLowerCase();
      line.append(matchBadge(kind === "night" ? "Night" : "Day", kind));
    }
    if (info.ban) {
      line.append(element("span", "s9-ban", `${info.ban} banned`));
      if (typeof info.banSuccessful === "boolean") line.append(element("span", "s9-ban-result", `Ban successful: ${info.banSuccessful ? "yes" : "no"}`));
    }
    return line;
  }

  function teamScores(teams, match, art) {
    return element("div", "s9-scores", ...teams.map((team, index) => {
      const won = match && team.score > teams[1 - index].score;
      return element("div", "s9-score-team" + (won ? " s9-winner" : ""), element("span", "s9-side", team.side === "away" ? "Away" : "Home"),
        element("strong", "", art.name(team)), element("b", "", match ? team.score : "—"));
    }));
  }

  function mvpAward(match, art, showPortrait = false) {
    if (!match?.mvp?.name) return null;
    const image = showPortrait ? art.portrait(match.mvp, art.images, true) : null;
    return element("div", "s9-match-mvp", ...(image ? [image] : []),
      element("span", "", "★ MVP"), element("strong", "", match.mvp.name));
  }

  function matchCard(data, art, fixture, open, club) {
    const info = matchup(data, art, fixture);
    const { match, teams } = info;
    const result = club && match ? teams.find((team) => team.clubId === club.id) : null;
    const won = result && result.score > teams.find((team) => team.clubId !== club.id)?.score;
    const badge = result ? matchBadge(won ? "Won" : "Lost", won ? "won" : "lost")
      : matchBadge(match ? "Final" : "Upcoming", match ? "final" : "upcoming");
    const cover = element("div", "s9-match-cover", info.image, badge);
    const content = element("div", "s9-match-content", dayAndBan(info), teamScores(teams, match, art),
      element("p", "s9-game-time", club ? `Week ${fixture.week} · ${info.time}` : info.time));
    const mvp = mvpAward(match, art);
    if (mvp) content.append(mvp);
    content.append(control("View Match Card", () => open(fixture), "s9-button s9-open-match"));
    const card = element("article", "s9-match-card", cover, content);
    card.id = fixture.id;
    return card;
  }

  function matchesGrid(data, art, fixtures, open, club = null) {
    if (!fixtures.length) return element("p", "s9-empty", "Matchups appear after team setup is finalized.");
    const weeks = [...new Set(fixtures.map(({ week }) => week))].sort((a, b) => a - b);
    const week = selectOf([["", "All weeks"], ...weeks.map((item) => [item, `Week ${item}`])], "Filter by week");
    const results = selectOf([["", "All matches"], ["finished", "Finished"], ["upcoming", "Upcoming"]], "Match status");
    const groups = element("div", "s9-match-groups");
    const ordered = [...fixtures].sort((a, b) => a.week - b.week || a.night - b.night || a.slot - b.slot);
    const grid = (selected) => element("div", "s9-match-grid", ...selected.map((fixture) => matchCard(data, art, fixture, open, club)));
    function render() {
      const selected = ordered.filter((fixture) => (!week.value || Number(week.value) === fixture.week)
        && (!results.value || data.matches.has(fixture.id) === (results.value === "finished")));
      if (!selected.length) {
        groups.replaceChildren(element("p", "s9-empty", "No matches fit these filters."));
        return;
      }
      if (club) {
        groups.replaceChildren(grid(selected));
        return;
      }
      groups.replaceChildren(...weeks.flatMap((item) => {
        const matches = selected.filter((fixture) => fixture.week === item);
        return matches.length ? [element("section", "s9-match-week", element("h3", "", `Week ${item}`), grid(matches))] : [];
      }));
    }
    week.addEventListener("change", render);
    results.addEventListener("change", render);
    render();
    return element("div", "", element("div", "s9-filter", labeled("Filter by week", week), labeled("Match status", results)), groups);
  }

  function detailsDialog(data, art) {
    const dialog = element("dialog", "s9-match-dialog");
    dialog.setAttribute("aria-labelledby", "s9-match-title");
    function open(fixture) {
      const info = matchup(data, art, fixture);
      const { match, teams } = info;
      const title = element("h2", "", `${art.name(teams[0])} at ${art.name(teams[1])}`);
      title.id = "s9-match-title";
      const close = control("Close Match Card", () => dialog.close(), "s9-button s9-secondary");
      const header = element("header", "s9-dialog-header", element("div", "", title,
        element("p", "", `Week ${fixture.week} · Night ${fixture.night} · ${info.time}`)), close);
      const hero = element("div", "s9-dialog-hero", info.image, element("div", "s9-dialog-scoreboard",
        element("h3", "", info.stadium ?? "Stadium to be set"), dayAndBan(info), teamScores(teams, match, art)));
      const body = element("div", "s9-dialog-body", hero);
      const award = mvpAward(match, art, true);
      if (award) body.append(award);
      if (match) {
        body.append(element("h3", "s9-innings-title", "Runs by inning"),
          ...art.gameBoxScore(match, teams, art.images, { includeHeader: false }));
      } else body.append(element("p", "s9-empty", "The box score will appear after the game is recorded."));
      dialog.replaceChildren(header, body);
      if (!dialog.open) dialog.showModal();
    }
    dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
    return { dialog, open };
  }

  function sections(payload, art) {
    const data = { clubs: new Map(payload.clubs.map((club) => [club.id, club])),
      matches: new Map(payload.matches.map((match) => [match.matchId, match])) };
    const active = seasonPlayers(payload);
    const { dialog, open } = detailsDialog(data, art);
    const nav = element("nav", "season-tabs s9-nav");
    nav.setAttribute("aria-label", "Season views");
    const panel = element("div", "s9-panel");
    const views = [
      ["Standings", () => standingsView(payload, art.table)],
      ["Matches", () => view("Matches", matchesGrid(data, art, payload.fixtures, open))],
      ["Season 9 Stats", () => view("Season 9 Stats", ...statGrid(payload, active, art), seasonLeaders(payload, art))],
      ...payload.clubs.map((club) => [club.name, () => element("div", "", view(club.name,
        rosterGrid(club.roster, active.reports, art)), view(`${club.name}'s Games`,
        matchesGrid(data, art, payload.fixtures.filter(({ homeId, awayId }) => [homeId, awayId].includes(club.id)), open, club)))]),
    ];
    function show(index) {
      [...nav.children].forEach((button, current) => {
        button.classList.toggle("active", current === index);
        button.setAttribute("aria-pressed", String(current === index));
      });
      panel.replaceChildren(views[index][1]());
    }
    views.forEach(([label], index) => nav.append(control(label, () => show(index), "tab")));
    const requested = payload.fixtures.find((fixture) => `#${encodeURIComponent(fixture.id)}` === location.hash);
    show(requested ? 1 : 0);
    if (requested) requestAnimationFrame(() => open(requested));
    return [element("div", "s9-season", nav, panel, dialog)];
  }

  window.season9UI = { sections };
})();
