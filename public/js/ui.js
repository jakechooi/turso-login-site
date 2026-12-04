// Layout behaviour: collapsible sidebar + tab switching.
const MOBILE_QUERY = "(max-width: 900px)";
const COLLAPSE_KEY = "sc-sidebar-collapsed";

let mediaQuery = null;
let tabChangeHandler = null;

function layout() {
  return document.getElementById("portal-screen");
}

function isMobile() {
  return mediaQuery ? mediaQuery.matches : window.innerWidth <= 900;
}

function setCollapsed(collapsed) {
  const shell = layout();
  if (!shell) return;
  shell.classList.toggle("sidebar-collapsed", collapsed);
  const toggle = document.getElementById("sidebar-toggle");
  if (toggle) {
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.title = collapsed ? "Expand menu" : "Collapse menu";
  }
  try {
    localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
  } catch {
    // Storage can be unavailable in private mode; ignore.
  }
}

export function openMobileMenu() {
  const shell = layout();
  if (!shell || !isMobile()) return;
  shell.classList.add("sidebar-open");
  document.getElementById("sidebar-backdrop")?.classList.remove("hidden");
  document.body.classList.add("menu-open");
  document.getElementById("sidebar-toggle")?.setAttribute("aria-expanded", "true");
}

export function closeMobileMenu() {
  const shell = layout();
  if (!shell) return;
  shell.classList.remove("sidebar-open");
  document.getElementById("sidebar-backdrop")?.classList.add("hidden");
  document.body.classList.remove("menu-open");
}

function readStoredCollapsed() {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === "1";
  } catch {
    return false;
  }
}

export function initSidebar() {
  mediaQuery = window.matchMedia(MOBILE_QUERY);
  const shell = layout();
  if (!shell) return;

  if (!isMobile()) setCollapsed(readStoredCollapsed());

  document.getElementById("sidebar-toggle")?.addEventListener("click", () => {
    if (isMobile()) closeMobileMenu();
    else setCollapsed(!shell.classList.contains("sidebar-collapsed"));
  });

  document.getElementById("mobile-menu-btn")?.addEventListener("click", openMobileMenu);
  document.getElementById("sidebar-backdrop")?.addEventListener("click", closeMobileMenu);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMobileMenu();
  });

  mediaQuery.addEventListener("change", () => {
    if (isMobile()) {
      shell.classList.remove("sidebar-collapsed");
      closeMobileMenu();
    } else {
      closeMobileMenu();
      setCollapsed(readStoredCollapsed());
    }
  });
}

export function activateTab(tabName) {
  const btn = document.querySelector(`.nav-btn[data-tab="${tabName}"]`);
  if (!btn || btn.classList.contains("hidden")) return;

  document.querySelectorAll(".nav-btn").forEach((b) => {
    const active = b === btn;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });

  document.querySelectorAll(".tab-panel").forEach((panel) => {
    const active = panel.id === `tab-${tabName}`;
    panel.classList.toggle("hidden", !active);
    panel.classList.toggle("active", active);
  });

  closeMobileMenu();
  window.scrollTo({ top: 0, behavior: "auto" });
  tabChangeHandler?.(tabName);
}

export function initTabs(handler) {
  tabChangeHandler = handler;
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => activateTab(btn.dataset.tab));
  });
}

export function showScreen(screen) {
  const login = document.getElementById("login-screen");
  const portal = document.getElementById("portal-screen");
  const isLogin = screen === "login";
  login?.classList.toggle("hidden", !isLogin);
  portal?.classList.toggle("hidden", isLogin);
  if (isLogin) closeMobileMenu();
}
