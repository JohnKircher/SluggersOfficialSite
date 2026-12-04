(() => {
  "use strict";

  const testSite = window.SLUGGERS_TEST_SITE === true;
  const officialSite = window.SLUGGERS_OFFICIAL_SEASON9 === true;
  const season9Site = officialSite || testSite;
  const feed = officialSite ? "/api/season9/public" : testSite ? "/api/public-season" : "/.netlify/functions/league-results";
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "America/New_York" });
  const localDateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  const batting = [
    ["G", "games"], ["PA", "pa"], ["AB", "ab"], ["H", "hits"], ["2B", "doubles"], ["3B", "triples"],
    ["HR", "homeRuns"], ["R", "runs"], ["RBI", "rbi"], ["AVG", "avg", 3], ["OBP", "obp", 3], ["SLG", "slg", 3],
  ];
  const pitching = [
    ["G", "games"], ["IP", "innings"], ["BF", "battersFaced"], ["H", "hitsAllowed"], ["ER", "earnedRuns"],
    ["BB", "walks"], ["SO", "strikeouts"], ["ERA", "era", 2], ["BAA", "baa", 3], ["WHIP", "whip", 2],
  ];
  const careerBatting = [
    ["G", "games"], ["PA", "pa"], ["H", "hits"], ["2B", "doubles"], ["3B", "triples"], ["HR", "homeRuns"],
    ["RBI", "rbi"], ["Verified MVPs", "recordedMvps"],
    ["AVG", "avg", 3], ["OBP", "obp", 3], ["SLG", "slg", 3],
    ["Archived AVG", "archived.avg", 3], ["Archived OBP", "archived.obp", 3], ["Archived SLG", "archived.slg", 3],
  ];
  const careerPitching = [
    ["IP", "innings"], ["SO", "strikeouts"], ["ERA", "era", 2], ["BAA", "baa", 3],
  ];
  const estimatedPitchingFields = ["innings", "era", "baa"];
  const gameBatting = [
    ["PA", "Plate Appearances"], ["AB", "At-Bats"], ["H", "Hits"], ["2B", "Doubles"], ["3B", "Triples"],
    ["HR", "Home Runs"], ["R", "Runs"], ["RBI", "RBI"], ["BB", "Walks"], ["SO", "Strikeouts"],
  ];
  const gamePitching = [
    ["BF", "Batters Faced"], ["H", "Hits Allowed"], ["R", "Runs Allowed"],
    ["ER", "Earned Runs"], ["BB", "Walks"], ["SO", "Strikeouts"],
  ];
  const stadiumArt = {
    "bowser-castle": "Bowser.jpg", "bowser-jr-playroom": "BJ.jpg", "daisy-cruiser": "Daisy.jpg",
    "dk-jungle": "DK.jpg", "luigi-s-mansion": "Luigi.jpg", "luigis-mansion": "Luigi.jpg",
    "mario-stadium": "Mario.jpg", "wario-city": "Wario.jpg", "yoshi-park": "Yoshi.jpg",
  };

  function node(tag, text, ...children) {
    const element = document.createElement(tag);
    if (text !== null) element.textContent = text;
    element.append(...children);
    return element;
  }

  function section(title, ...children) {
    return node("section", null, node("h2", title), ...children);
  }

  function format(value, digits) {
    return value == null ? "—" : Number.isFinite(value) && digits != null ? value.toFixed(digits) : value;
  }

  function name(item) {
    return item.displayName ?? item.name;
  }

  function playerKey(value) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  }

  let artwork;
  function characterArt() {
    artwork ??= Promise.all(["character-art", "character-classes"].map(async (file) => {
      try {
        const response = await fetch(`/data/${file}.json`);
        return response.ok ? await response.json() : {};
      } catch {
        return {};
      }
    }));
    return artwork;
  }

  function imagePath(player, images) {
    return images[player.playerId] ?? images[player.id] ?? images[playerKey(name(player))] ?? null;
  }

  function portrait(player, images, decorative = false) {
    const src = imagePath(player, images);
    if (!src) return null;
    const image = node("img", null);
    image.src = src;
    image.alt = decorative ? "" : name(player);
    image.loading = "lazy";
    image.decoding = "async";
    return image;
  }

  function portraitName(player, images) {
    const image = portrait(player, images, true);
    if (!image) return name(player);
    const label = node("span", null, image, node("span", name(player)));
    label.className = "league-player-label";
    return label;
  }

  function table(title, columns, rows) {
    const headers = columns.map((column) => {
      const cell = node("th", column);
      cell.scope = "col";
      return cell;
    });
    const body = rows.map((row) => node("tr", null, ...row.map((value, index) => {
      const tag = index === 0 ? "th" : "td";
      const cell = value instanceof Node ? node(tag, null, value) : node(tag, format(value));
      if (index === 0) cell.scope = "row";
      return cell;
    })));
    const markup = node("table", null, node("thead", null, node("tr", null, ...headers)), node("tbody", null, ...body));
    markup.className = "standings-table";
    const scroll = node("div", null, markup);
    scroll.className = "league-table-scroll";
    scroll.tabIndex = 0;
    scroll.setAttribute("role", "region");
    scroll.setAttribute("aria-label", title);
    return scroll;
  }

  function statCells(row, columns, allTimePitching = false) {
    return columns.map(([, field, digits]) => {
      if (field === "recordedMvps") return format(row.recordedMvps ?? row.mvps);
      const value = field.startsWith("archived.") ? row.archived?.[field.slice(9)] : row[field];
      if (allTimePitching && estimatedPitchingFields.includes(field)) {
        if ((field === "era" || field === "baa") && value == null && Number.isFinite(row.archived?.[field])) {
          const text = format(row.archived[field], digits);
          const archived = node("span", `${text}†`);
          archived.title = "Archived rate";
          archived.setAttribute("aria-label", `${text}. Archived rate.`);
          return archived;
        }
        if (value != null && row[`${field}Estimated`] === true) {
          const text = format(value, digits);
          const estimate = node("span", `≈${text}`);
          estimate.title = "Estimated career pitching value";
          estimate.setAttribute("aria-label", `Estimated ${text}`);
          return estimate;
        }
      }
      return format(value, digits);
    });
  }

  function playerTables(stats, career, images = {}) {
    const title = career ? "All-time player totals" : "Player statistics";
    const search = node("input", null);
    search.type = "search";
    const label = node("label", "Find a player ", search);
    const discipline = node("select", null);
    for (const [value, text] of [["batting", "Batting"], ["pitching", "Pitching"]]) {
      const option = node("option", text);
      option.value = value;
      discipline.append(option);
    }
    const controls = node("div", null, label, node("label", "Stats ", discipline));
    controls.className = "league-table-controls";
    const hasPitchingEstimates = career && stats.pitching.some((player) =>
      estimatedPitchingFields.some((field) => player[`${field}Estimated`] === true));
    const estimateNote = node("p", `${hasPitchingEstimates ? "≈ marks a career pitching estimate. " : ""}† marks an archived rate when a combined rate is unavailable.`);
    const output = node("div", null);

    function render() {
      const batters = discipline.value === "batting";
      const columns = career
        ? (batters ? careerBatting : careerPitching)
        : (batters ? [...batting, ["MVPs", "mvps"]] : pitching);
      const filter = search.value.trim().toLocaleLowerCase();
      const rows = stats[discipline.value].filter((player) => name(player).toLocaleLowerCase().includes(filter));
      const allTimePitching = career && !batters;
      estimateNote.hidden = !allTimePitching;
      output.replaceChildren(rows.length
        ? table(title, ["Player", ...columns.map(([heading]) => heading)], rows.map((row) => [portraitName(row, images), ...statCells(row, columns, allTimePitching)]))
        : node("p", filter ? "No players match this search." : "No statistics have been recorded."));
    }
    search.addEventListener("input", render);
    discipline.addEventListener("change", render);
    render();
    return section(title, controls, estimateNote, output);
  }

  function formatLeader({ label, value }) {
    if (label === "ERA") return format(value, 2);
    if (label === "Batting average") return format(value, 3);
    return format(value);
  }

  function leadersTable(leaders) {
    const rows = [...leaders.batting, ...leaders.pitching].map((leader) => [
      leader.label, name(leader), formatLeader(leader),
    ]);
    return rows.length ? table("Stat leaders", ["Category", "Player", "Value"], rows) : node("p", "No leaders yet.");
  }

  function gameBoxScore(match, teams, images = {}, { includeHeader = true } = {}) {
    const innings = Array.from({ length: Math.max(...teams.map((team) => team.inningRuns.length)) }, (_, i) => i + 1);
    const box = [
      table("Runs by inning", ["Team", ...innings, "Final"], teams.map((team) => [
        name(team), ...innings.map((inning) => team.inningRuns[inning - 1]), team.score,
      ])),
    ];
    const stadium = includeHeader && testSite && stadiumArt[playerKey(match.stadium)];
    if (stadium) {
      const picture = node("img", null);
      picture.src = `/assets/stadiums/${stadium}`;
      picture.alt = match.stadium;
      picture.className = "league-stadium-image";
      picture.loading = "lazy";
      box.unshift(picture);
    }
    if (includeHeader && match.mvp?.name) box.push(node("p", "MVP: " + match.mvp.name));
    for (const team of teams) {
      const teamName = name(team);
      box.push(node("h3", teamName + " batting"), table(teamName + " batting",
        ["Player", "Pos", ...gameBatting.map(([heading]) => heading)], team.batting.map((player) => [
          portraitName(player, images), player.positions?.join(", "), ...statCells(player.counts, gameBatting),
        ])));
      box.push(node("h3", teamName + " pitching"), table(teamName + " pitching",
        ["Player", "IP", ...gamePitching.map(([heading]) => heading)], team.pitching.map((player) => [
          portraitName(player, images), Math.floor(player.outs / 3) + "." + player.outs % 3, ...statCells(player.counts, gamePitching),
        ])));
    }
    return box;
  }

  function games(matches, openFirst = true, images = {}) {
    if (!matches.length) return [node("p", "No completed games have been published.")];
    return matches.map((match, index) => {
      const teams = ["away", "home"].map((side) => match.teams.find((team) => team.side === side));
      const score = teams.map((team) => name(team) + " " + team.score).join(" · ");
      const date = dateFormat.format(new Date(match.playedAt));
      const summary = node("summary", score, node("small", [date, match.stadium].join(" · ")));
      const detail = node("details", null, summary);
      if (openFirst && index === 0) {
        detail.open = true;
        detail.append(...gameBoxScore(match, teams, images));
      } else {
        detail.addEventListener("toggle", () => {
          if (detail.open && detail.children.length === 1) detail.append(...gameBoxScore(match, teams, images));
        });
      }
      return detail;
    });
  }

  function seasonSections(data) {
    const standings = table("Standings", ["Team", "W", "L", "PCT", "RF", "RA", "DIFF"], data.standings.map((team) => [
      name(team), team.wins, team.losses, format(team.winPct, 3), team.runsFor, team.runsAgainst,
      team.runDiff > 0 ? "+" + team.runDiff : team.runDiff,
    ]));
    return [
      section("Standings", standings),
      section("Match results", ...games(data.matches)),
      section("Stat leaders", leadersTable(data.leaders)),
      playerTables(data.seasonStats, false),
    ];
  }

  function testSeasonSections(data, images, classes) {
    return window.season9UI.sections(data, { images, classes, stadiumArt, playerKey, name, portrait, table, gameBoxScore, leadersTable });
  }

  async function testCareerCards(data) {
    const [images, classes] = await characterArt();
    const battingRows = data?.allTimeStats?.batting ?? [];
    const pitchingRows = data?.allTimeStats?.pitching ?? [];
    const characters = battingRows.map((row) => ({
      name: name(row), image: imagePath(row, images), class: classes[playerKey(name(row))] ?? "—",
      avg: row.avg ?? row.archived?.avg ?? 0, gp: row.games ?? 0, hr: row.homeRuns ?? 0, pa: row.pa ?? 0,
      hits: row.hits ?? 0, slg: row.slg ?? row.archived?.slg ?? 0, obp: row.obp ?? row.archived?.obp ?? 0,
      doubles: row.doubles ?? 0, triples: row.triples ?? 0, rbi: row.rbi,
      archivedRates: row.avg == null && row.archived?.avg != null, recordedMvps: row.recordedMvps ?? row.mvps ?? 0,
    }));
    const pitching = Object.fromEntries(pitchingRows.map((row) => [name(row), {
      ip: row.innings, era: row.era ?? row.archived?.era ?? 0, baa: row.baa ?? row.archived?.baa ?? 0,
      so: row.strikeouts ?? 0, archivedRates: row.era == null && row.archived?.era != null,
    }]));
    return { characters, pitching };
  }

  async function load() {
    try {
      const response = await fetch(feed, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (!response.ok) return null;
      const data = await response.json();
      if (typeof data.season?.label !== "string" || (officialSite && data.season.id !== "season-9") ||
          !Array.isArray(data.matches) || !Array.isArray(data.standings) ||
          (season9Site && (!Array.isArray(data.fixtures) || !Array.isArray(data.clubs))) ||
          ![data.seasonStats, data.allTimeStats, data.leaders].every((part) =>
            Array.isArray(part?.batting) && Array.isArray(part?.pitching))) return null;
      return data;
    } catch {
      return null;
    }
  }

  async function show(view, provided) {
    if (new URLSearchParams(location.search).has("archive")) return false;
    const output = document.getElementById("verified-league");
    const archive = document.getElementById("league-archive");
    if (!output || !archive) return false;
    const data = provided === undefined ? await load() : provided;
    if (!data) {
      if (!season9Site) return false;
      output.replaceChildren(node("h1", view === "season" ? (testSite ? "Season 9 Test" : "Season 9") : "Character Cast & Stats"),
        node("p", "Season data is unavailable. Reload the page to try again."));
      archive.hidden = true;
      output.hidden = false;
      return true;
    }

    const season = view === "season";
    const header = node("header", null, node("h1", season ? data.season.label : season9Site ? "Character Cast & Stats" : "Character statistics"));
    if (season) {
      const archiveLink = node("a", "Season 8 archive");
      archiveLink.href = "?archive";
      header.append(archiveLink);
    }
    const note = "Career totals include verified league games. Archived rates remain available where historical counts don’t support a combined rate.";
    try {
      let contents;
      if (season9Site) {
        const [images, classes] = await characterArt();
        if (season) contents = testSeasonSections(data, images, classes);
        else contents = [node("p", data.allTimeStats.note ?? note), node("details", null,
          node("summary", "Compare career totals"), playerTables(data.allTimeStats, true, images))];
      } else contents = season ? seasonSections(data) : [node("p", note), playerTables(data.allTimeStats, true)];
      output.replaceChildren(header, ...contents);
      archive.hidden = !testSite || season;
      output.hidden = false;
      return true;
    } catch (error) {
      console.warn("Could not display the verified league results.", error);
      return false;
    }
  }

  window.leagueResults = { load, show, testCareerCards };
})();
