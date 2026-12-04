const historyUrl = "https://script.google.com/macros/s/AKfycbzNu8Pat_xmwDBGy1kBDZklsd1xtOV0ycgng9DOelgzCPSJnnbSJRn0GZq1md8uCN4TfA/exec?mode=h2h";
const colors = ["#ffc44c", "#6ed8ff", "#79e5a1", "#f290ba", "#b8a6ff", "#ff866f", "#8ee3db", "#c8cf79"];
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/New_York" });
const practiceSite = globalThis.SLUGGERS_TEST_SITE === true;

const element = (tag, text, ...children) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  node.append(...children);
  return node;
};

export function normalizedGames(source) {
  return source.flatMap(game => {
    const { homeGM: home, awayGM: away, homeScore, awayScore, matchId, playedAt } = game;
    const season = typeof game.season === "number" ? game.season : Number(String(game.season).match(/^Season\s*(\d+)$/i)?.[1]);
    if (!Number.isInteger(season) || season < 1 || typeof home !== "string" || typeof away !== "string" ||
        !home || !away || home === away || ![homeScore, awayScore].every(score => Number.isSafeInteger(score) && score >= 0) || homeScore === awayScore) return [];
    return [{ season, home, away, homeScore, awayScore, matchId, playedAt: Number.isFinite(Date.parse(playedAt)) ? playedAt : null,
      winner: homeScore > awayScore ? home : away, loser: homeScore > awayScore ? away : home,
      margin: Math.abs(homeScore - awayScore), runs: homeScore + awayScore }];
  }).sort((a, b) => a.season - b.season || (a.playedAt || "").localeCompare(b.playedAt || ""));
}

export function appendOfficialGames(history, season) {
  const aliases = new Map(history.flatMap(game => [game.homeGM, game.awayGM])
    .filter(name => typeof name === "string").map(name => [name.toLowerCase(), name]));
  const clubNames = new Map((season?.clubs ?? []).map(club => [club.id, club.name]));
  const nameOf = (team) => {
    const name = clubNames.get(team.clubId) ?? team.displayName ?? team.name;
    return aliases.get(name?.toLowerCase()) ?? name;
  };
  const played = (season?.matches ?? []).flatMap(match => {
    const home = match.teams?.find(team => team.side === "home");
    const away = match.teams?.find(team => team.side === "away");
    if (!home || !away) return [];
    return [{ season: 9, matchId: match.matchId, playedAt: match.playedAt, homeGM: nameOf(home), awayGM: nameOf(away),
      homeScore: home.score, awayScore: away.score }];
  });
  return [...history, ...played];
}

function table(labels, rows, heading) {
  const head = element("thead", null, element("tr", null, ...labels.map(label => {
    const th = element("th", label);
    th.scope = "col";
    return th;
  })));
  const body = element("tbody", null, ...rows.map(row => element("tr", null, ...row.map((value, i) => {
    const cell = element(i ? "td" : "th", typeof value === "object" ? null : value);
    if (!i) cell.scope = "row";
    if (typeof value === "object") cell.append(value);
    return cell;
  }))));
  const scroll = element("div", null, element("table", null, head, body));
  scroll.className = "rivalry-table";
  scroll.setAttribute("aria-label", heading);
  scroll.setAttribute("role", "region");
  scroll.tabIndex = 0;
  return scroll;
}

function gameLink(game) {
  const label = `${game.away} ${game.awayScore} · ${game.home} ${game.homeScore}`;
  if (!game.matchId) return element("span", label);
  const link = element("a", label);
  link.href = `season.html#${encodeURIComponent(game.matchId)}`;
  return link;
}

export function summarize(games, first, second) {
  const meetings = games.filter(game => [game.home, game.away].includes(first) && [game.home, game.away].includes(second)).reverse();
  const firstWins = meetings.filter(game => game.winner === first).length;
  const firstRuns = meetings.reduce((sum, game) => sum + (game.home === first ? game.homeScore : game.awayScore), 0);
  const secondRuns = meetings.reduce((sum, game) => sum + (game.home === second ? game.homeScore : game.awayScore), 0);
  const lastWinner = meetings[0]?.winner;
  const ended = meetings.findIndex(game => game.winner !== lastWinner);
  return { meetings, firstWins, secondWins: meetings.length - firstWins, firstRuns, secondRuns,
    oneRunGames: meetings.filter(game => game.margin === 1).length,
    streak: lastWinner ? `${lastWinner} W${ended < 0 ? meetings.length : ended}` : "—",
    biggest: meetings.reduce((best, game) => !best || game.margin > best.margin ? game : best, null),
    highest: meetings.reduce((best, game) => !best || game.runs > best.runs ? game : best, null) };
}

function renderComparison(games, first, second) {
  const target = document.getElementById("rivalry-result");
  if (first === second) return target.replaceChildren(element("p", "Choose two different managers."));
  const { meetings, firstWins, secondWins, firstRuns, secondRuns, oneRunGames, streak, biggest, highest } = summarize(games, first, second);
  if (!meetings.length) return target.replaceChildren(element("p", `${first} and ${second} have no recorded meetings.`));
  const leader = firstWins === secondWins ? "Series tied" : `${firstWins > secondWins ? first : second} leads`;
  const hero = element("div", null, element("p", `${meetings.length} recorded meetings`),
    element("h2", `${first} vs ${second}`), element("span", `${firstWins}–${secondWins}`), element("strong", leader));
  hero.className = "rivalry-score";
  const metrics = element("dl");
  metrics.className = "rivalry-metrics";
  const values = [
    ["Runs", `${firstRuns}–${secondRuns}`], ["Current streak", streak], ["One-run games", oneRunGames],
    ["Largest margin", `${biggest.winner} by ${biggest.margin}`], ["Highest scoring game", `${highest.runs} runs`],
  ];
  for (const [label, value] of values) metrics.append(element("div", null, element("dt", label), element("dd", value)));
  const history = meetings.map(game => [practiceSite && game.season === 9 ? "Season 9 Test" : `Season ${game.season}`,
    game.playedAt ? date.format(new Date(game.playedAt)) : "—", gameLink(game), `${game.winner} by ${game.margin}`]);
  target.replaceChildren(hero, metrics, element("h3", "Match history"), table(["Season", "Date", "Result", "Winner"], history, "Match history"));
}

function records(games, managers) {
  const stats = Object.fromEntries(managers.map(name => [name, { wins: 0, losses: 0, scored: 0, allowed: 0 }]));
  for (const game of games) {
    stats[game.winner].wins++;
    stats[game.loser].losses++;
    stats[game.home].scored += game.homeScore;
    stats[game.home].allowed += game.awayScore;
    stats[game.away].scored += game.awayScore;
    stats[game.away].allowed += game.homeScore;
  }
  return Object.entries(stats).map(([name, row]) => ({ name, ...row,
    percentage: row.wins / (row.wins + row.losses), diff: row.scored - row.allowed }))
    .sort((a, b) => b.wins - a.wins || b.diff - a.diff || a.name.localeCompare(b.name));
}

function renderChart(games, managers) {
  const canvas = document.getElementById("gm-wins-chart");
  const context = canvas.getContext("2d");
  if (!context) return;
  const width = Math.max(canvas.parentElement.clientWidth, 280);
  const height = 272;
  const scale = window.devicePixelRatio || 1;
  canvas.width = width * scale;
  canvas.height = height * scale;
  context.scale(scale, scale);
  const seasons = [...new Set(games.map(game => game.season))];
  const series = managers.map(manager => {
    let wins = 0;
    return seasons.map(season => (wins += games.filter(game => game.season === season && game.winner === manager).length));
  });
  const ceiling = Math.max(10, Math.ceil(Math.max(...series.flat()) / 10) * 10);
  const x = i => 36 + i * (width - 56) / Math.max(1, seasons.length - 1);
  const y = wins => height - 30 - wins * (height - 50) / ceiling;
  context.font = "12px system-ui";
  context.fillStyle = "#aebac9";
  context.strokeStyle = "#354052";
  for (let step = 0; step <= 5; step++) {
    const wins = Math.round(ceiling * step / 5);
    const at = y(wins);
    context.beginPath(); context.moveTo(x(0), at); context.lineTo(width - 16, at); context.stroke();
    context.fillText(wins, 2, at + 4);
  }
  seasons.forEach((season, i) => context.fillText(`S${season}`, x(i) - 7, height - 9));
  series.forEach((values, index) => {
    context.strokeStyle = context.fillStyle = colors[index % colors.length];
    context.lineWidth = 2;
    context.beginPath();
    values.forEach((wins, i) => i ? context.lineTo(x(i), y(wins)) : context.moveTo(x(i), y(wins)));
    context.stroke();
    values.forEach((wins, i) => {
      context.beginPath(); context.arc(x(i), y(wins), 3, 0, 2 * Math.PI); context.fill();
    });
  });
}

async function start() {
  const status = document.getElementById("rivalry-status");
  try {
    const official = window.SLUGGERS_OFFICIAL_SEASON9 === true;
    const archived = official ? "/data/season9-rivalry-history.json" : practiceSite ? "/api/rivalries" : historyUrl;
    const [response, season] = await Promise.all([
      fetch(archived, { signal: AbortSignal.timeout(8000) }),
      official ? window.leagueResults.load() : null,
    ]);
    if (!response.ok) throw new Error("Could not load the rivalry archive.");
    const data = await response.json();
    const historical = Array.isArray(data) ? data : data.matches;
    const games = normalizedGames(official ? appendOfficialGames(historical, season) : historical);
    if (!games.length) throw new Error("No rivalry records are available.");
    const managers = [...new Set(games.flatMap(game => [game.home, game.away]))].sort((a, b) => a.localeCompare(b));
    const first = document.getElementById("gm1");
    const second = document.getElementById("gm2");
    for (const select of [first, second]) select.replaceChildren(...managers.map(manager => element("option", manager)));
    const recent = games.at(-1);
    first.value = recent.season === 9 ? recent.home : (managers.includes("Tom") ? "Tom" : managers[0]);
    second.value = recent.season === 9 ? recent.away : (managers.includes("Kircher") ? "Kircher" : managers[1]);
    const compare = () => renderComparison(games, first.value, second.value);
    document.getElementById("rivalry-controls").addEventListener("submit", event => { event.preventDefault(); compare(); });
    document.getElementById("rivalry-legend").replaceChildren(...managers.map((manager, index) => {
      const swatch = element("span");
      swatch.style.backgroundColor = colors[index % colors.length];
      return element("li", null, swatch, document.createTextNode(manager));
    }));
    const rows = records(games, managers).map(row => [row.name, row.wins, row.losses, row.percentage.toFixed(3),
      row.scored, row.allowed, row.diff > 0 ? `+${row.diff}` : row.diff]);
    document.getElementById("gm-records").replaceChildren(table(["Manager", "W", "L", "PCT", "RF", "RA", "Diff"], rows, "All-time records"));
    status.hidden = true;
    document.getElementById("rivalry-tools").hidden = false;
    document.getElementById("rivalry-history").hidden = false;
    compare();
    renderChart(games, managers);
    new ResizeObserver(() => renderChart(games, managers)).observe(document.querySelector(".rivalry-chart"));
  } catch {
    status.textContent = "Rivalry records are unavailable right now. Reload the page to try again.";
  }
}

if (typeof document !== "undefined") start();
