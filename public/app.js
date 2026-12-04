let currentUser = null;
let allMembers = [];
let activeChatMemberId = null;
let chatPollTimer = null;
let wallPollTimer = null;
let lastRenderedChatSignature = "";
let lastRenderedWallSignature = "";
let draftAvatarUrl = "";

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function calcAge(dobStr) {
  if (!dobStr) return "";
  const dob = new Date(dobStr);
  if (Number.isNaN(dob.getTime())) return "";
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
  return age >= 0 ? `${age} yrs old` : "";
}

function isTabActive(tabName) {
  const panel = document.getElementById(`tab-${tabName}`);
  return panel && !panel.classList.contains("hidden") && !document.hidden;
}

function startChatPolling() {
  stopChatPolling();
  chatPollTimer = setInterval(() => {
    if (currentUser && activeChatMemberId && isTabActive("messages")) {
      fetchAndRenderMessages(activeChatMemberId, { silent: true });
    }
  }, 2500);
}

function stopChatPolling() {
  if (chatPollTimer) {
    clearInterval(chatPollTimer);
    chatPollTimer = null;
  }
}

function startWallPolling() {
  stopWallPolling();
  wallPollTimer = setInterval(() => {
    if (currentUser && isTabActive("wall")) {
      loadWall({ silent: true });
    }
  }, 3000);
}

function stopWallPolling() {
  if (wallPollTimer) {
    clearInterval(wallPollTimer);
    wallPollTimer = null;
  }
}

function syncActiveTabPolling(targetTab) {
  if (targetTab === "wall") {
    loadWall({ silent: true });
    startWallPolling();
    stopChatPolling();
  } else if (targetTab === "messages") {
    stopWallPolling();
    if (activeChatMemberId) {
      fetchAndRenderMessages(activeChatMemberId, { silent: true });
      startChatPolling();
    }
  } else {
    stopWallPolling();
    stopChatPolling();
  }
}

function renderAvatarElement(el, { name = "U", color = "#2563eb", avatarUrl = "" }) {
  const initial = (String(name || "U").trim()[0] || "U").toUpperCase();
  el.style.background = color || "#2563eb";
  if (avatarUrl) {
    el.innerHTML = `<img src="${avatarUrl}" alt="${escapeHtml(name)}" />`;
  } else {
    el.textContent = initial;
  }
}

function resizeImageToDataUrl(file, maxSize = 256) {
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
        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// Show / Hide password button on login form
document.getElementById("toggle-pass").addEventListener("click", (e) => {
  const inp = document.getElementById("login-password");
  const isPass = inp.type === "password";
  inp.type = isPass ? "text" : "password";
  e.target.textContent = isPass ? "Hide" : "Show";
});

// Login submit
document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errEl = document.getElementById("login-error");
  errEl.textContent = "";
  try {
    const username = document.getElementById("login-username").value;
    const password = document.getElementById("login-password").value;
    const { user } = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    await enterPortal(user);
  } catch (err) {
    errEl.textContent = err.message;
  }
});

// Logout
document.getElementById("logout-btn").addEventListener("click", async () => {
  stopChatPolling();
  stopWallPolling();
  await api("/api/logout", { method: "POST" });
  currentUser = null;
  activeChatMemberId = null;
  lastRenderedChatSignature = "";
  lastRenderedWallSignature = "";
  draftAvatarUrl = "";
  document.getElementById("portal-screen").classList.add("hidden");
  document.getElementById("login-screen").classList.remove("hidden");
});

// Tab navigation
document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
    btn.classList.add("active");
    const targetTab = btn.dataset.tab;
    document.getElementById(`tab-${targetTab}`).classList.remove("hidden");
    syncActiveTabPolling(targetTab);
  });
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden || !currentUser) return;
  if (isTabActive("wall")) {
    loadWall({ silent: true });
  } else if (isTabActive("messages") && activeChatMemberId) {
    fetchAndRenderMessages(activeChatMemberId, { silent: true });
  }
});

async function enterPortal(user) {
  currentUser = user;
  draftAvatarUrl = user.avatar_url || "";
  document.getElementById("login-screen").classList.add("hidden");
  document.getElementById("portal-screen").classList.remove("hidden");

  renderAvatarElement(document.getElementById("nav-avatar"), {
    name: user.firstname,
    color: user.avatar_color,
    avatarUrl: user.avatar_url,
  });
  document.getElementById("nav-fullname").textContent = `${user.firstname} ${user.lastname}`;
  document.getElementById("nav-unit").textContent = `Blk ${user.block_no} Lot ${user.lot_no} (${user.user_type})`;

  const isAdmin = user.user_type === "superadmin";
  document.querySelectorAll(".admin-only").forEach((el) => {
    el.classList.toggle("hidden", !isAdmin);
  });

  renderProfile();
  await Promise.all([loadWall(), loadMembers(), loadDues(), loadRules()]);

  const activeBtn = document.querySelector(".nav-btn.active");
  syncActiveTabPolling(activeBtn?.dataset.tab || "wall");
}

// --- WALL ---
async function loadWall({ silent = false } = {}) {
  try {
    const { posts } = await api("/api/wall");
    const signature = posts
      .map((p) => `${p.id}:${p.content}:${p.is_anonymous}:${p.can_delete}`)
      .join("|");
    if (silent && signature === lastRenderedWallSignature) return;
    lastRenderedWallSignature = signature;

    const list = document.getElementById("wall-list");
    list.innerHTML = posts.length
      ? posts
          .map((p) => {
            const initial = p.is_anonymous ? "?" : (p.author_name[0] || "U").toUpperCase();
            const avatarInner = p.avatar_url
              ? `<img src="${p.avatar_url}" alt="${escapeHtml(p.author_name)}" />`
              : initial;
            return `
      <div class="card">
        <div class="post-header">
          <div class="post-author">
            <div class="avatar-circle" style="background:${p.avatar_color};width:36px;height:36px;font-size:0.85rem;">
              ${avatarInner}
            </div>
            <div>
              <strong>${escapeHtml(p.author_name)}</strong>
              <div style="font-size:0.78rem;color:#64748b;">
                ${escapeHtml(p.author_unit)} &bull; ${new Date(p.created_at).toLocaleString()}
              </div>
            </div>
          </div>
          ${p.can_delete ? `<button class="eye-btn" style="position:static;transform:none;color:#dc2626;" onclick="deletePost(${p.id})">Delete</button>` : ""}
        </div>
        <div class="post-body">${escapeHtml(p.content)}</div>
      </div>`;
          })
          .join("")
      : `<div class="card">No posts on the community wall yet. Be the first!</div>`;
  } catch {
    if (!silent) {
      document.getElementById("wall-list").innerHTML =
        `<div class="card" style="color:#dc2626;">Could not load community wall.</div>`;
    }
  }
}

window.deletePost = async (id) => {
  await api(`/api/wall/${id}`, { method: "DELETE" });
  lastRenderedWallSignature = "";
  await loadWall();
};

document.getElementById("wall-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const content = document.getElementById("wall-input").value;
  const is_anonymous = document.getElementById("wall-anon").checked;
  await api("/api/wall", {
    method: "POST",
    body: JSON.stringify({ content, is_anonymous }),
  });
  document.getElementById("wall-input").value = "";
  document.getElementById("wall-anon").checked = false;
  lastRenderedWallSignature = "";
  await loadWall();
});

// --- MEMBERS & DIRECT MESSAGES ---
async function loadMembers() {
  const { members } = await api("/api/members");
  allMembers = members;

  const others = members.filter((m) => m.id !== currentUser.id);
  const listEl = document.getElementById("chat-member-list");
  listEl.innerHTML = others.length
    ? others
        .map((m) => {
          const initial = (m.firstname[0] || "U").toUpperCase();
          const avatarInner = m.avatar_url
            ? `<img src="${m.avatar_url}" alt="${escapeHtml(m.firstname)}" />`
            : initial;
          return `
      <button class="member-item ${m.id === activeChatMemberId ? "active" : ""}" data-id="${m.id}" onclick="openChat(${m.id})">
        <div class="member-row-inner">
          <div class="avatar-circle" style="background:${m.avatar_color};width:34px;height:34px;font-size:0.82rem;">
            ${avatarInner}
          </div>
          <div>
            <strong>${escapeHtml(m.firstname)} ${escapeHtml(m.lastname)}</strong>
            <div style="font-size:0.78rem;color:#64748b;">Blk ${escapeHtml(m.block_no)} Lot ${escapeHtml(m.lot_no)}</div>
          </div>
        </div>
      </button>`;
        })
        .join("")
    : `<div style="padding:1rem;color:#64748b;font-size:0.9rem;">No other members yet.</div>`;

  const select = document.getElementById("due-member-select");
  if (select) {
    select.innerHTML = members
      .map(
        (m) =>
          `<option value="${m.id}">${escapeHtml(m.lastname)}, ${escapeHtml(m.firstname)} (Blk ${escapeHtml(m.block_no)} Lot ${escapeHtml(m.lot_no)})</option>`
      )
      .join("");
  }
}

async function fetchAndRenderMessages(otherId, { silent = false } = {}) {
  try {
    const { messages } = await api(`/api/messages/${otherId}`);
    if (otherId !== activeChatMemberId) return;

    const signature = `${otherId}:${messages.length}:${messages[messages.length - 1]?.id || 0}`;
    if (silent && signature === lastRenderedChatSignature) return;
    lastRenderedChatSignature = signature;

    const thread = document.getElementById("chat-thread");
    const nearBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;

    thread.innerHTML = messages.length
      ? messages
          .map(
            (m) => `
        <div class="msg-bubble ${m.sender_id === currentUser.id ? "mine" : ""}">
          ${escapeHtml(m.body)}
        </div>`
          )
          .join("")
      : `<div style="color:#64748b;font-size:0.88rem;">No messages yet. Say hello!</div>`;

    if (!silent || nearBottom) {
      thread.scrollTop = thread.scrollHeight;
    }
  } catch {
    if (!silent) {
      document.getElementById("chat-thread").innerHTML =
        `<div style="color:#dc2626;font-size:0.88rem;">Could not load messages.</div>`;
    }
  }
}

window.openChat = async (otherId) => {
  activeChatMemberId = otherId;
  lastRenderedChatSignature = "";
  const other = allMembers.find((m) => m.id === otherId);
  document.getElementById("chat-with-header").textContent = other
    ? `Chat with ${other.firstname} ${other.lastname} (Blk ${other.block_no} Lot ${other.lot_no})`
    : "Direct Message";
  document.getElementById("chat-form").classList.remove("hidden");

  document.querySelectorAll(".member-item").forEach((el) => {
    el.classList.toggle("active", Number(el.dataset.id) === otherId);
  });

  await fetchAndRenderMessages(otherId, { silent: false });
  startChatPolling();
};

document.getElementById("chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeChatMemberId) return;
  const inp = document.getElementById("chat-input");
  const body = inp.value;
  if (!body.trim()) return;
  inp.value = "";
  await api("/api/messages", {
    method: "POST",
    body: JSON.stringify({ recipient_id: activeChatMemberId, body }),
  });
  await fetchAndRenderMessages(activeChatMemberId, { silent: false });
});

// --- DUES ---
async function loadDues() {
  const { dues } = await api("/api/dues");
  const isAdmin = currentUser.user_type === "superadmin";
  const tbody = document.getElementById("dues-tbody");
  tbody.innerHTML = dues.length
    ? dues
        .map(
          (d) => `
      <tr>
        <td><strong>${escapeHtml(d.billing_month)}</strong></td>
        ${isAdmin ? `<td>${escapeHtml(d.firstname || "")} ${escapeHtml(d.lastname || "")} (Blk ${escapeHtml(d.block_no || "")} Lot ${escapeHtml(d.lot_no || "")})</td>` : ""}
        <td>&#8369;${Number(d.amount).toFixed(2)}</td>
        <td><span class="${d.status === "Paid" ? "badge-paid" : "badge-unpaid"}">${escapeHtml(d.status)}</span></td>
        <td>${escapeHtml(d.paid_date || "-")}</td>
        <td>${escapeHtml(d.notes || "-")}</td>
        ${
          isAdmin
            ? `<td><button class="btn-primary" style="padding:0.35rem 0.65rem;font-size:0.8rem;" onclick="toggleDue(${d.id}, '${d.status === "Paid" ? "Unpaid" : "Paid"}')">Mark ${d.status === "Paid" ? "Unpaid" : "Paid"}</button></td>`
            : ""
        }
      </tr>`
        )
        .join("")
    : `<tr><td colspan="7">No billing records found.</td></tr>`;
}

window.toggleDue = async (id, nextStatus) => {
  await api(`/api/admin/dues/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: nextStatus }),
  });
  loadDues();
};

// --- RULES ---
async function loadRules() {
  const { rules } = await api("/api/rules");
  document.getElementById("rules-list").innerHTML = rules
    .map(
      (r) => `
    <div class="card">
      <h3 style="margin-bottom:0.4rem;">${escapeHtml(r.title)}</h3>
      <p style="color:#334155;line-height:1.55;">${escapeHtml(r.description)}</p>
    </div>`
    )
    .join("");
}

// --- PROFILE ---
function updateProfilePreview() {
  const color = document.getElementById("prof-color").value;
  renderAvatarElement(document.getElementById("prof-preview"), {
    name: currentUser?.firstname || "U",
    color,
    avatarUrl: draftAvatarUrl,
  });
}

function renderProfile() {
  const u = currentUser;
  document.getElementById("profile-readonly").innerHTML = `
    <div><strong>Full Name:</strong> ${escapeHtml(u.lastname)}, ${escapeHtml(u.firstname)} ${escapeHtml(u.middlename)}</div>
    <div><strong>Birthdate &amp; Age:</strong> ${escapeHtml(u.birthdate)} (${u.age} yrs old)</div>
    <div><strong>Gender:</strong> ${escapeHtml(u.gender)}</div>
    <div><strong>Nationality:</strong> ${escapeHtml(u.nationality)}</div>
    <div><strong>Address:</strong> Block ${escapeHtml(u.block_no)}, Lot ${escapeHtml(u.lot_no)}</div>
    <div><strong>Total Household:</strong> ${u.total_household}</div>
    <div><strong>Role:</strong> ${escapeHtml(u.user_type)}</div>
    <div><strong>Username:</strong> @${escapeHtml(u.username)}</div>
  `;
  document.getElementById("prof-color").value = u.avatar_color;
  document.getElementById("prof-bio").value = u.bio;
  draftAvatarUrl = u.avatar_url || "";
  updateProfilePreview();
}

document.getElementById("prof-color").addEventListener("input", updateProfilePreview);

document.getElementById("prof-photo-input").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  const msg = document.getElementById("prof-msg");
  if (!file) return;
  try {
    msg.textContent = "Processing picture...";
    draftAvatarUrl = await resizeImageToDataUrl(file, 256);
    updateProfilePreview();
    msg.textContent = "Picture ready—click Save Profile to apply.";
  } catch (err) {
    msg.textContent = err.message;
  } finally {
    e.target.value = "";
  }
});

document.getElementById("prof-remove-photo").addEventListener("click", () => {
  draftAvatarUrl = "";
  updateProfilePreview();
  document.getElementById("prof-msg").textContent = "Photo removed—click Save Profile to apply.";
});

document.getElementById("profile-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = document.getElementById("prof-msg");
  try {
    const { user } = await api("/api/profile", {
      method: "PUT",
      body: JSON.stringify({
        avatar_color: document.getElementById("prof-color").value,
        avatar_url: draftAvatarUrl,
        bio: document.getElementById("prof-bio").value,
        new_password: document.getElementById("prof-pass").value,
      }),
    });
    document.getElementById("prof-pass").value = "";
    msg.textContent = "Profile updated!";
    await enterPortal(user);
  } catch (err) {
    msg.textContent = err.message;
  }
});

// --- SUPERADMIN FORMS ---
document.getElementById("admin-dob").addEventListener("change", (e) => {
  document.getElementById("admin-auto-age").value = calcAge(e.target.value);
});

document.getElementById("create-member-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = document.getElementById("admin-member-msg");
  const payload = Object.fromEntries(new FormData(e.target).entries());
  try {
    await api("/api/admin/members", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    e.target.reset();
    document.getElementById("admin-auto-age").value = "";
    msg.textContent = "Member account created!";
    loadMembers();
  } catch (err) {
    msg.textContent = err.message;
  }
});

document.getElementById("create-due-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = Object.fromEntries(new FormData(e.target).entries());
  await api("/api/admin/dues", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  e.target.reset();
  loadDues();
});

document.getElementById("create-rule-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = Object.fromEntries(new FormData(e.target).entries());
  await api("/api/admin/rules", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  e.target.reset();
  loadRules();
});

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Auto-restore session on page load without flashing the login form
(async () => {
  try {
    const { user } = await api("/api/me");
    await enterPortal(user);
  } catch {
    document.getElementById("portal-screen").classList.add("hidden");
    document.getElementById("login-screen").classList.remove("hidden");
  }
})();