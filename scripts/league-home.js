async function updateHomeLeagueResults() {
  const seasonLabel = document.getElementById("home-season-label");
  const latestFinal = document.getElementById("home-latest-final");
  if (!seasonLabel || !latestFinal) return;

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

  latestFinal.querySelector("a").textContent = `Latest final · ${awayName} ${away.score}, ${homeName} ${home.score}`;
  latestFinal.hidden = false;
}

updateHomeLeagueResults();
