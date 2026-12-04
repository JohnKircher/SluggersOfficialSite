async function updateHomeLeagueResults() {
  const seasonLabel = document.getElementById("home-season-label");
  const latestFinal = document.getElementById("home-latest-final");
  if (!seasonLabel || !latestFinal) return;

  if (window.SLUGGERS_OFFICIAL_SEASON9) seasonLabel.textContent = "Season 9";
  else if (window.SLUGGERS_TEST_SITE) seasonLabel.textContent = "Season 9 Test";
  const snapshot = await window.leagueResults?.load?.();
  const label = snapshot?.season.label.trim();
  if (!label) return;
  seasonLabel.textContent = label;

  const latest = snapshot.matches[0];
  if (!Array.isArray(latest?.teams)) return;

  const away = latest.teams.find((team) => team?.side === "away");
  const home = latest.teams.find((team) => team?.side === "home");
  const awayName = away?.displayName || away?.name;
  const homeName = home?.displayName || home?.name;
  if (!awayName || !homeName || !Number.isSafeInteger(away.score) || !Number.isSafeInteger(home.score)) return;

  const link = latestFinal.querySelector("a");
  link.textContent = `Latest final · ${awayName} ${away.score}, ${homeName} ${home.score}`;
  if ((window.SLUGGERS_TEST_SITE || window.SLUGGERS_OFFICIAL_SEASON9) && latest.matchId) {
    link.href = `season.html#${encodeURIComponent(latest.matchId)}`;
  }
  latestFinal.hidden = false;
}

updateHomeLeagueResults();
