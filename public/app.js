// App bootstrap: auth, screen switching and lightweight polling.
import {
  state,
  api,
  applyUserChrome,
  isTabActive,
  setStatus,
  POLL_MS,
} from "./js/core.js";
import { initSidebar, initTabs, showScreen } from "./js/ui.js";
import { initWall, loadWall } from "./js/wall.js";
import { initChat, loadMembers, fetchAndRenderMessages } from "./js/chat.js";
import { initAmenities, loadAmenities } from "./js/amenities.js";
import { initDues, loadDues } from "./js/dues.js";
import { initRules, loadRules } from "./js/rules.js";
import { initProfile, renderProfile, loadHouseholdChildren } from "./js/profile.js";
import { initAdmin } from "./js/admin.js";

let wallTimer = null;
let chatTimer = null;
let activePollingTab = "wall";

function stopTimers() {
  if (wallTimer) clearTimeout(wallTimer);
  if (chatTimer) clearTimeout(chatTimer);
  wallTimer = null;
  chatTimer = null;
}

function scheduleWallPoll() {
  clearTimeout(wallTimer);
  wallTimer = setTimeout(async () => {
    if (!state.user) return;
    if (isTabActive("wall")) await loadWall({ silent: true });
    scheduleWallPoll();
  }, POLL_MS.wall);
}

function scheduleChatPoll() {
  clearTimeout(chatTimer);
  chatTimer = setTimeout(async () => {
    if (!state.user) return;
    if (isTabActive("messages") && state.chatMemberId) {
      await fetchAndRenderMessages(state.chatMemberId, { silent: true });
    }
    scheduleChatPoll();
  }, POLL_MS.chat);
}

function syncPolling(tab = activePollingTab) {
  activePollingTab = tab;
  stopTimers();
  if (!state.user) return;
  if (tab === "wall") scheduleWallPoll();
  if (tab === "messages" && state.chatMemberId) scheduleChatPoll();
}

function isStale(key, ms = 60000) {
  return Date.now() - (state.lastLoaded[key] || 0) > ms;
}

function handleTabChange(tab) {
  syncPolling(tab);

  if (tab === "wall") {
    loadWall({ silent: true }).catch(() => {});
    return;
  }
  if (tab === "messages") {
    if (state.chatMemberId) {
      fetchAndRenderMessages(state.chatMemberId, { silent: true }).catch(() => {});
    }
    if (isStale("members")) loadMembers().catch(() => {});
    return;
  }
  if (tab === "amenities" && isStale("amenities")) loadAmenities().catch(() => {});
  if (tab === "dues" && isStale("dues")) loadDues().catch(() => {});
  if (tab === "rules" && isStale("rules")) loadRules().catch(() => {});
  if (tab === "admin" && isStale("members")) loadMembers().catch(() => {});
  if (tab === "profile") {
    renderProfile();
    if (state.user?.can_manage_household && isStale("household")) {
      loadHouseholdChildren().catch(() => {});
    }
  }
}

async function enterPortal(user) {
  applyUserChrome(user);
  state.signatures.wall = "";
  state.signatures.chat = "";
  showScreen("portal");
  renderProfile();

  const jobs = [loadWall(), loadMembers(), loadAmenities(), loadRules()];
  if (user.can_view_dues) jobs.push(loadDues());
  if (user.can_manage_household) jobs.push(loadHouseholdChildren());

  await Promise.allSettled(jobs);
  syncPolling(document.querySelector(".nav-btn.active")?.dataset.tab || "wall");
}

function resetSessionState() {
  stopTimers();
  state.user = null;
  state.members = [];
  state.memberMap = new Map();
  state.amenities = [];
  state.posts = new Map();
  state.wallOrder = [];
  state.openComments.clear();
  state.comments.clear();
  state.chatMemberId = null;
  state.chatMessages = [];
  state.draftAvatar = "";
  state.signatures.wall = "";
  state.signatures.chat = "";
  Object.keys(state.lastLoaded).forEach((key) => {
    state.lastLoaded[key] = 0;
  });
}

function initAuth() {
  document.getElementById("toggle-pass")?.addEventListener("click", (event) => {
    const input = document.getElementById("login-password");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    event.currentTarget.textContent = show ? "Hide" : "Show";
  });

  document.getElementById("login-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorEl = document.getElementById("login-error");
    const button = document.getElementById("login-btn");
    setStatus(errorEl, "");

    if (button) button.disabled = true;
    try {
      const { user } = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({
          username: document.getElementById("login-username").value,
          password: document.getElementById("login-password").value,
        }),
      });
      document.getElementById("login-password").value = "";
      await enterPortal(user);
    } catch (err) {
      setStatus(errorEl, err.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  });

  document.getElementById("logout-btn")?.addEventListener("click", async () => {
    try {
      await api("/api/logout", { method: "POST" });
    } catch {
      // Log out locally even if the request fails.
    }
    resetSessionState();
    showScreen("login");
  });
}

function initVisibilityHandling() {
  document.addEventListener("visibilitychange", () => {
    if (!state.user) return;
    if (document.hidden) {
      stopTimers();
      return;
    }
    syncPolling();
    if (isTabActive("wall")) loadWall({ silent: true }).catch(() => {});
    if (isTabActive("messages") && state.chatMemberId) {
      fetchAndRenderMessages(state.chatMemberId, { silent: true }).catch(() => {});
    }
  });
}

function initModules() {
  initSidebar();
  initTabs(handleTabChange);
  initWall();
  initChat();
  initAmenities();
  initDues();
  initRules();
  initProfile();
  initAdmin();
  initAuth();
  initVisibilityHandling();

  // A new chat thread starts its own fast poll while the Messages tab is open.
  document.addEventListener("sc:chat-opened", () => {
    if (isTabActive("messages")) syncPolling("messages");
  });

  // Restore an existing session without flashing the login form.
  (async () => {
    try {
      const { user } = await api("/api/me");
      await enterPortal(user);
    } catch {
      showScreen("login");
    }
  })();
}

initModules();
