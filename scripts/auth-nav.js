function setupSiteNavigation() {
  for (const nav of document.querySelectorAll(".navbar")) {
    const links = nav.querySelector(".nav-content > .nav-links");
    if (!links || links.previousElementSibling?.classList.contains("nav-toggle")) continue;

    const currentSeason = links.querySelector('a[href="season.html"], a[href="/season.html"]');
    if (currentSeason && !links.querySelector('a[href="/all-star/"]')) {
      const item = document.createElement("li");
      const allStars = document.createElement("a");
      allStars.href = "/all-star/";
      allStars.textContent = "⭐ All-Star Series";
      item.append(allStars);
      currentSeason.parentElement.after(item);
    }

    links.id ||= "site-navigation";
    links.querySelector("a.active")?.setAttribute("aria-current", "page");
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "nav-toggle";
    toggle.textContent = "Menu";
    toggle.setAttribute("aria-controls", links.id);
    toggle.setAttribute("aria-expanded", "false");
    toggle.addEventListener("click", () => {
      toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") === "false"));
    });
    nav.addEventListener("keydown", event => {
      if (event.key !== "Escape" || toggle.getAttribute("aria-expanded") !== "true") return;
      toggle.setAttribute("aria-expanded", "false");
      toggle.focus();
    });
    links.before(toggle);
  }
}

function updateManagerNav() {
  const loginNavItem = document.getElementById("loginNavItem");
  const managerNavItem = document.getElementById("managerNavItem");

  if (!loginNavItem || !managerNavItem) return;

  if (window.SLUGGERS_OFFICIAL_SEASON9 === true) {
    const link = document.createElement("a");
    link.href = "/season9/";
    link.textContent = "🧢 League Management";
    loginNavItem.replaceChildren(link);
    managerNavItem.style.display = "none";
    return;
  }

  if (window.SLUGGERS_TEST_SITE === true) {
    const link = document.createElement("a");
    link.href = "/practice";
    link.textContent = "🧢 Draft & Match Management";
    loginNavItem.replaceChildren(link);
    managerNavItem.style.display = "none";
    return;
  }

  const loggedInTeam = localStorage.getItem("sluggersTeam");

  if (loggedInTeam) {
    loginNavItem.innerHTML = `<a href="#" id="logoutNavBtn">🚪 Logout (${loggedInTeam})</a>`;
    managerNavItem.style.display = "list-item";

    document.getElementById("logoutNavBtn").addEventListener("click", e => {
      e.preventDefault();
      localStorage.removeItem("sluggersTeam");
      localStorage.removeItem("activeMatchId");
      window.location.reload();
    });
  } else {
    loginNavItem.innerHTML = `<a href="team-login.html" onclick="localStorage.setItem('returnAfterLogin', window.location.href)">🔐 Login</a>`;
    managerNavItem.style.display = "none";
  }
}

document.addEventListener("DOMContentLoaded", () => {
  setupSiteNavigation();
  updateManagerNav();
});
