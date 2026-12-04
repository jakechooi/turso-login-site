// Shared state + tiny helpers used by every feature module.
export const state = {
  user: null,
  members: [],
  memberMap: new Map(),
  amenities: [],
  amenityCanUse: true,
  posts: new Map(),
  wallOrder: [],
  openComments: new Set(),
  comments: new Map(),
  chatMemberId: null,
  chatMessages: [],
  draftAvatar: "",
  signatures: { wall: "", chat: "" },
  lastLoaded: {
    wall: 0,
    members: 0,
    amenities: 0,
    dues: 0,
    rules: 0,
    household: 0,
  },
};

export const POLL_MS = {
  wall: 12000,
  chat: 4000,
};

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

export function formatDateTime(ts) {
  const date = new Date(Number(ts));
  return Number.isNaN(date.getTime()) ? "" : dateTimeFormatter.format(date);
}

export function formatTime(ts) {
  const date = new Date(Number(ts));
  return Number.isNaN(date.getTime()) ? "" : timeFormatter.format(date);
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function initialOf(name) {
  return (String(name || "U").trim()[0] || "U").toUpperCase();
}

export function safeColor(color) {
  return /^#[0-9a-fA-F]{6}$/.test(String(color || "")) ? color : "#7e22ce";
}

// Returns the inner HTML of an avatar circle.
export function avatarInner({ name = "U", avatarUrl = "" } = {}) {
  if (avatarUrl) {
    return `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" loading="lazy" decoding="async" />`;
  }
  return escapeHtml(initialOf(name));
}

export async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data;
}

export function isTabActive(tabName) {
  const panel = document.getElementById(`tab-${tabName}`);
  return Boolean(panel && !panel.classList.contains("hidden") && !document.hidden);
}

export function resizeImageToDataUrl(file, maxSize = 256) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image file."));
      img.onload = () => {
        const scale = Math.min(maxSize / img.width, maxSize / img.height, 1);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function renderAvatarElement(el, { name = "U", color = "#7e22ce", avatarUrl = "" }) {
  if (!el) return;
  el.style.background = safeColor(color);
  if (avatarUrl) {
    el.innerHTML = `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(name)}" />`;
  } else {
    el.textContent = initialOf(name);
  }
}

// Update all the shared chrome that depends on the signed-in member.
export function applyUserChrome(user) {
  state.user = user;

  const navAvatar = document.getElementById("nav-avatar");
  if (navAvatar) {
    renderAvatarElement(navAvatar, {
      name: user.firstname,
      color: user.avatar_color,
      avatarUrl: user.avatar_url,
    });
  }

  document.getElementById("nav-fullname").textContent =
    `${user.firstname} ${user.lastname}`;
  document.getElementById("nav-unit").textContent =
    `Blk ${user.block_no} Lot ${user.lot_no} (${user.user_type})`;

  const childBadgeEl = document.getElementById("nav-child-badge");
  childBadgeEl.textContent = user.is_child ? user.child_badge || "Household Child" : "";
  childBadgeEl.classList.toggle("hidden", !user.is_child);

  document
    .getElementById("nav-delinquent-badge")
    .classList.toggle("hidden", !user.is_delinquent);

  const isAdmin = user.user_type === "superadmin";
  document.querySelectorAll(".admin-only").forEach((el) => {
    el.classList.toggle("hidden", !isAdmin);
  });

  const duesTabBtn = document.querySelector('.nav-btn[data-tab="dues"]');
  if (duesTabBtn) duesTabBtn.classList.toggle("hidden", !user.can_view_dues);
  if (!user.can_view_dues) {
    const duesPanel = document.getElementById("tab-dues");
    if (duesPanel && !duesPanel.classList.contains("hidden")) {
      document.querySelector('.nav-btn[data-tab="wall"]')?.click();
    }
  }
}

export function setStatus(el, message, isError = false) {
  if (!el) return;
  el.textContent = message || "";
  el.classList.toggle("is-error", Boolean(isError));
}
