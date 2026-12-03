(() => {
  "use strict";

  const feed = "/.netlify/functions/league-results";
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "America/New_York" });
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
    ["Verified MVPs", "recordedMvps"],
    ["AVG", "avg", 3], ["OBP", "obp", 3], ["SLG", "slg", 3],
    ["Archived AVG", "archived.avg", 3], ["Archived OBP", "archived.obp", 3], ["Archived SLG", "archived.slg", 3],
  ];
  const careerPitching = [
    ["IP", "innings"], ["SO", "strikeouts"], ["ERA", "era", 2], ["BAA", "baa", 3],
    ["Archived ERA", "archived.era", 2], ["Archived BAA", "archived.baa", 3],
  ];
  const gameBatting = [
    ["PA", "Plate Appearances"], ["AB", "At-Bats"], ["H", "Hits"], ["2B", "Doubles"], ["3B", "Triples"],
    ["HR", "Home Runs"], ["R", "Runs"], ["RBI", "RBI"], ["BB", "Walks"], ["SO", "Strikeouts"],
  ];
  const gamePitching = [
    ["BF", "Batters Faced"], ["H", "Hits Allowed"], ["R", "Runs Allowed"],
    ["ER", "Earned Runs"], ["BB", "Walks"], ["SO", "Strikeouts"],
  ];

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

  function table(title, columns, rows) {
    const headers = columns.map((column) => {
      const cell = node("th", column);
      cell.scope = "col";
      return cell;
    });
    const body = rows.map((row) => node("tr", null, ...row.map((value, index) => {
      const cell = node(index === 0 ? "th" : "td", format(value));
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

  function statCells(row, columns) {
    return columns.map(([, field, digits]) => {
      if (field === "recordedMvps") return format(row.recordedMvps ?? row.mvps);
      const value = field.startsWith("archived.") ? row.archived?.[field.slice(9)] : row[field];
      return format(value, digits);
    });
  }

  function playerTables(stats, career) {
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
    const output = node("div", null);

    function render() {
      const batters = discipline.value === "batting";
      const columns = career
        ? (batters ? careerBatting : careerPitching)
        : (batters ? [...batting, ["MVPs", "mvps"]] : pitching);
      const filter = search.value.trim().toLocaleLowerCase();
      const rows = stats[discipline.value].filter((player) => name(player).toLocaleLowerCase().includes(filter));
      output.replaceChildren(rows.length
        ? table(title, ["Player", ...columns.map(([heading]) => heading)], rows.map((row) => [name(row), ...statCells(row, columns)]))
        : node("p", filter ? "No players match this search." : "No statistics have been recorded."));
    }
    search.addEventListener("input", render);
    discipline.addEventListener("change", render);
    render();
    return section(title, controls, output);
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

  function gameBoxScore(match, teams) {
    const innings = Array.from({ length: Math.max(...teams.map((team) => team.inningRuns.length)) }, (_, i) => i + 1);
    const box = [
      table("Runs by inning", ["Team", ...innings, "Final"], teams.map((team) => [
        name(team), ...innings.map((inning) => team.inningRuns[inning - 1]), team.score,
      ])),
    ];
    if (match.mvp?.name) box.push(node("p", "MVP: " + match.mvp.name));
    for (const team of teams) {
      const teamName = name(team);
      box.push(node("h3", teamName + " batting"), table(teamName + " batting",
        ["Player", "Pos", ...gameBatting.map(([heading]) => heading)], team.batting.map((player) => [
          name(player), player.positions?.join(", "), ...statCells(player.counts, gameBatting),
        ])));
      box.push(node("h3", teamName + " pitching"), table(teamName + " pitching",
        ["Player", "IP", ...gamePitching.map(([heading]) => heading)], team.pitching.map((player) => [
          name(player), Math.floor(player.outs / 3) + "." + player.outs % 3, ...statCells(player.counts, gamePitching),
        ])));
    }
    return box;
  }

  function games(matches) {
    if (!matches.length) return [node("p", "No completed games have been published.")];
    return matches.map((match, index) => {
      const teams = ["away", "home"].map((side) => match.teams.find((team) => team.side === side));
      const score = teams.map((team) => name(team) + " " + team.score).join(" · ");
      const date = dateFormat.format(new Date(match.playedAt));
      const summary = node("summary", score, node("small", [date, match.stadium].join(" · ")));
      const detail = node("details", null, summary);
      if (index === 0) {
        detail.open = true;
        detail.append(...gameBoxScore(match, teams));
      } else {
        detail.addEventListener("toggle", () => {
          if (detail.open && detail.children.length === 1) detail.append(...gameBoxScore(match, teams));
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

  async function load() {
    try {
      const response = await fetch(feed, { cache: "no-store", signal: AbortSignal.timeout(5000) });
      if (!response.ok) return null;
      const data = await response.json();
      if (typeof data.season?.label !== "string" || !Array.isArray(data.matches) || !Array.isArray(data.standings) ||
          ![data.seasonStats, data.allTimeStats, data.leaders].every((part) =>
            Array.isArray(part?.batting) && Array.isArray(part?.pitching))) return null;
      return data;
    } catch {
      return null;
    }
  }

  async function show(view) {
    if (new URLSearchParams(location.search).has("archive")) return false;
    const output = document.getElementById("verified-league");
    const archive = document.getElementById("league-archive");
    if (!output || !archive) return false;
    const data = await load();
    if (!data) return false;

    const season = view === "season";
    const archiveLink = node("a", season ? "Season 8 archive" : "Historical character cards");
    archiveLink.href = "?archive";
    const header = node("header", null, node("h1", season ? data.season.label : "Character statistics"), archiveLink);
    const note = "Career totals include verified league games. Archived rates remain available where historical counts don’t support a combined rate.";
    try {
      const contents = season ? seasonSections(data) : [node("p", note), playerTables(data.allTimeStats, true)];
      output.replaceChildren(header, ...contents);
      archive.hidden = true;
      output.hidden = false;
      return true;
    } catch (error) {
      console.warn("Could not display the verified league results.", error);
      return false;
    }
  }

  window.leagueResults = { load, show };
})();
