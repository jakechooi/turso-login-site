let currentUser = null;
let allMembers = [];
let allAmenities = [];
let activeChatMemberId = null;
let chatPollTimer = null;
let wallPollTimer = null;
let lastRenderedChatSignature = "";
let lastRenderedWallSignature = "";
let draftAvatarUrl = "";
const openCommentPosts = new Set();
const commentsCacheByPost = new Map();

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

function renderAvatarElement(el, { name = "U", color = "#7e22ce", avatarUrl = "" }) {
  const initial = (String(name || "U").trim()[0] || "U").toUpperCase();
  el.style.background = color || "#7e22ce";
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
  openCommentPosts.clear();
  commentsCacheByPost.clear();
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

  const childBadgeEl = document.getElementById("nav-child-badge");
  if (user.is_child) {
    childBadgeEl.textContent = user.child_badge || "Household Child";
    childBadgeEl.classList.remove("hidden");
  } else {
    childBadgeEl.textContent = "";
    childBadgeEl.classList.add("hidden");
  }

  const delinqBadgeEl = document.getElementById("nav-delinquent-badge");
  delinqBadgeEl.classList.toggle("hidden", !user.is_delinquent);

  const isAdmin = user.user_type === "superadmin";
  document.querySelectorAll(".admin-only").forEach((el) => {
    el.classList.toggle("hidden", !isAdmin);
  });

  // Child accounts cannot view monthly dues or payments
  const duesTabBtn = document.querySelector('.nav-btn[data-tab="dues"]');
  if (duesTabBtn) {
    duesTabBtn.classList.toggle("hidden", !user.can_view_dues);
  }
  if (!user.can_view_dues && !document.getElementById("tab-dues").classList.contains("hidden")) {
    document.getElementById("tab-dues").classList.add("hidden");
    document.querySelector('.nav-btn[data-tab="wall"]').click();
  }

  renderProfile();
  await Promise.all([
    loadWall(),
    loadMembers(),
    loadAmenities(),
    user.can_view_dues ? loadDues() : Promise.resolve(),
    loadRules(),
    loadHouseholdChildren(),
  ]);

  const activeBtn = document.querySelector(".nav-btn.active");
  syncActiveTabPolling(activeBtn?.dataset.tab || "wall");
}

// --- WALL (Facebook-style Scrollable Feed, Heart React & Comments) ---
function renderCommentsHtml(postId, comments = []) {
  const itemsHtml = comments.length
    ? comments
        .map((c) => {
          const initial = (c.author_name[0] || "U").toUpperCase();
          const avatarInner = c.avatar_url
            ? `<img src="${c.avatar_url}" alt="${escapeHtml(c.author_name)}" />`
            : initial;
          const childTag = c.child_badge
            ? `<span class="child-tag">${escapeHtml(c.child_badge)}</span>`
            : "";
          const delinqTag = c.is_delinquent
            ? `<span class="delinquent-tag">Delinquent</span>`
            : "";
          return `
      <div class="comment-item">
        <div class="avatar-circle" style="background:${c.avatar_color};width:30px;height:30px;font-size:0.75rem;">
          ${avatarInner}
        </div>
        <div class="comment-bubble">
          <div class="comment-meta">
            <strong>${escapeHtml(c.author_name)}</strong>
            ${childTag}
            ${delinqTag}
            <span class="help-hint">${escapeHtml(c.author_unit)} &bull; ${new Date(c.created_at).toLocaleString()}</span>
            ${c.can_delete ? `<button type="button" class="comment-del-btn" onclick="deleteComment(${postId}, ${c.id})">Delete</button>` : ""}
          </div>
          <div class="comment-text">${escapeHtml(c.content)}</div>
        </div>
      </div>`;
        })
        .join("")
    : `<div class="help-hint" style="padding:0.25rem 0;">No comments yet. Start the conversation!</div>`;

  return `
    <div class="comments-section" id="comments-box-${postId}">
      <div class="comments-list">${itemsHtml}</div>
      <form class="comment-form" onsubmit="submitComment(event, ${postId})">
        <input
          type="text"
          id="comment-input-${postId}"
          placeholder="Write a comment..."
          maxlength="500"
          required
        />
        <button type="submit" class="btn-primary comment-send-btn">Comment</button>
      </form>
    </div>`;
}

async function fetchCommentsForPost(postId) {
  const { comments } = await api(`/api/wall/${postId}/comments`);
  commentsCacheByPost.set(postId, comments);
  return comments;
}

async function loadWall({ silent = false } = {}) {
  try {
    const { posts } = await api("/api/wall");

    for (const postId of Array.from(openCommentPosts)) {
      if (!posts.some((p) => p.id === postId)) {
        openCommentPosts.delete(postId);
      } else {
        await fetchCommentsForPost(postId);
      }
    }

    const openCommentsSig = Array.from(openCommentPosts)
      .map((pid) => {
        const list = commentsCacheByPost.get(pid) || [];
        return `${pid}:${list.length}:${list[list.length - 1]?.id || 0}`;
      })
      .join(",");

    const signature =
      posts
        .map(
          (p) =>
            `${p.id}:${p.content}:${p.is_anonymous}:${p.can_delete}:${p.child_badge}:${p.is_delinquent}:${p.heart_count}:${p.hearted_by_me ? 1 : 0}:${p.comment_count}`
        )
        .join("|") + `##open:${openCommentsSig}`;

    if (silent && signature === lastRenderedWallSignature) return;
    lastRenderedWallSignature = signature;

    const list = document.getElementById("wall-list");
    const prevScrollTop = list.scrollTop;

    list.innerHTML = posts.length
      ? posts
          .map((p) => {
            const initial = p.is_anonymous ? "?" : (p.author_name[0] || "U").toUpperCase();
            const avatarInner = p.avatar_url
              ? `<img src="${p.avatar_url}" alt="${escapeHtml(p.author_name)}" />`
              : initial;
            const childTag = p.child_badge
              ? `<span class="child-tag">${escapeHtml(p.child_badge)}</span>`
              : "";
            const delinqTag = p.is_delinquent
              ? `<span class="delinquent-tag">Delinquent</span>`
              : "";
            const isCommentsOpen = openCommentPosts.has(p.id);
            const commentsHtml = isCommentsOpen
              ? renderCommentsHtml(p.id, commentsCacheByPost.get(p.id) || [])
              : "";

            return `
      <article class="card feed-post">
        <div class="post-header">
          <div class="post-author">
            <div class="avatar-circle" style="background:${p.avatar_color};width:40px;height:40px;font-size:0.9rem;">
              ${avatarInner}
            </div>
            <div>
              <div class="author-name-line">
                <strong>${escapeHtml(p.author_name)}</strong>
                ${childTag}
                ${delinqTag}
              </div>
              <div style="font-size:0.78rem;color:#52525b;">
                ${escapeHtml(p.author_unit)} &bull; ${new Date(p.created_at).toLocaleString()}
              </div>
            </div>
          </div>
          ${p.can_delete ? `<button type="button" class="eye-btn" style="position:static;transform:none;color:#dc2626;" onclick="deletePost(${p.id})">Delete</button>` : ""}
        </div>

        <div class="post-body">${escapeHtml(p.content)}</div>

        <div class="post-stats-bar">
          <span>&#10084;&#65039; ${p.heart_count} ${p.heart_count === 1 ? "Heart" : "Hearts"}</span>
          <span>${p.comment_count} ${p.comment_count === 1 ? "Comment" : "Comments"}</span>
        </div>

        <div class="post-actions-bar">
          <button
            type="button"
            class="feed-action-btn ${p.hearted_by_me ? "hearted" : ""}"
            onclick="toggleHeart(${p.id})"
          >
            <span>${p.hearted_by_me ? "&#10084;&#65039;" : "&#9825;"}</span>
            <span>${p.hearted_by_me ? "Hearted" : "Heart"} (${p.heart_count})</span>
          </button>

          <button
            type="button"
            class="feed-action-btn ${isCommentsOpen ? "active-comments" : ""}"
            onclick="toggleComments(${p.id})"
          >
            <span>&#128172;</span>
            <span>Comments (${p.comment_count})</span>
          </button>
        </div>

        ${commentsHtml}
      </article>`;
          })
          .join("")
      : `<div class="card">No posts on the community wall yet. Be the first!</div>`;

    if (silent && prevScrollTop > 0) {
      list.scrollTop = prevScrollTop;
    }
  } catch {
    if (!silent) {
      document.getElementById("wall-list").innerHTML =
        `<div class="card" style="color:#dc2626;">Could not load community wall.</div>`;
    }
  }
}

window.toggleHeart = async (postId) => {
  await api(`/api/wall/${postId}/react`, { method: "POST" });
  lastRenderedWallSignature = "";
  await loadWall({ silent: true });
};

window.toggleComments = async (postId) => {
  if (openCommentPosts.has(postId)) {
    openCommentPosts.delete(postId);
  } else {
    openCommentPosts.add(postId);
    await fetchCommentsForPost(postId);
  }
  lastRenderedWallSignature = "";
  await loadWall({ silent: true });
  if (openCommentPosts.has(postId)) {
    document.getElementById(`comment-input-${postId}`)?.focus();
  }
};

window.submitComment = async (event, postId) => {
  event.preventDefault();
  const input = document.getElementById(`comment-input-${postId}`);
  const content = input?.value?.trim() || "";
  if (!content) return;
  input.value = "";
  await api(`/api/wall/${postId}/comments`, {
    method: "POST",
    body: JSON.stringify({ content }),
  });
  openCommentPosts.add(postId);
  await fetchCommentsForPost(postId);
  lastRenderedWallSignature = "";
  await loadWall({ silent: true });
};

window.deleteComment = async (postId, commentId) => {
  await api(`/api/wall/comments/${commentId}`, { method: "DELETE" });
  await fetchCommentsForPost(postId);
  lastRenderedWallSignature = "";
  await loadWall({ silent: true });
};

window.deletePost = async (id) => {
  await api(`/api/wall/${id}`, { method: "DELETE" });
  openCommentPosts.delete(id);
  commentsCacheByPost.delete(id);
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
  document.getElementById("wall-list").scrollTop = 0;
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
          const childSub = m.child_badge
            ? `<div class="child-subtext">${escapeHtml(m.child_badge)}</div>`
            : "";
          const delinqSub = m.is_delinquent
            ? `<span class="delinquent-tag" style="margin-top:0.2rem;">Delinquent</span>`
            : "";
          return `
      <button class="member-item ${m.id === activeChatMemberId ? "active" : ""}" data-id="${m.id}" onclick="openChat(${m.id})">
        <div class="member-row-inner">
          <div class="avatar-circle" style="background:${m.avatar_color};width:34px;height:34px;font-size:0.82rem;">
            ${avatarInner}
          </div>
          <div>
            <strong>${escapeHtml(m.firstname)} ${escapeHtml(m.lastname)}</strong>
            <div style="font-size:0.78rem;color:#52525b;">Blk ${escapeHtml(m.block_no)} Lot ${escapeHtml(m.lot_no)}</div>
            ${childSub}
            ${delinqSub}
          </div>
        </div>
      </button>`;
        })
        .join("")
    : `<div style="padding:1rem;color:#52525b;font-size:0.9rem;">No other members yet.</div>`;

  const select = document.getElementById("due-member-select");
  if (select) {
    const billableMembers = members.filter((m) => !m.is_child);
    select.innerHTML = billableMembers
      .map(
        (m) =>
          `<option value="${m.id}">${escapeHtml(m.lastname)}, ${escapeHtml(m.firstname)} (Blk ${escapeHtml(m.block_no)} Lot ${escapeHtml(m.lot_no)})</option>`
      )
      .join("");
  }

  renderAdminDelinquencyTable();
}

function renderAdminDelinquencyTable() {
  const tbody = document.getElementById("admin-delinquency-tbody");
  if (!tbody || currentUser?.user_type !== "superadmin") return;

  const manageable = allMembers.filter((m) => m.user_type !== "superadmin");
  tbody.innerHTML = manageable.length
    ? manageable
        .map((m) => {
          const isDelinq = Boolean(m.is_delinquent);
          const roleLabel = m.is_child
            ? `Child (${escapeHtml(m.parent_name || "Household")})`
            : escapeHtml(m.user_type);
          const statusBadge = isDelinq
            ? `<span class="delinquent-tag">Delinquent</span>`
            : `<span class="badge-paid">Active</span>`;

          const actionCell = m.is_child
            ? `<span class="help-hint">Follows Parent</span>`
            : `<button class="btn-primary" style="padding:0.35rem 0.7rem;font-size:0.8rem;" onclick="setDelinquent(${m.id}, ${!isDelinq})">${isDelinq ? "Clear Delinquent" : "Mark Delinquent"}</button>`;

          return `
      <tr>
        <td><strong>${escapeHtml(m.firstname)} ${escapeHtml(m.lastname)}</strong> <span class="help-hint">@${escapeHtml(m.username)}</span></td>
        <td>Blk ${escapeHtml(m.block_no)} Lot ${escapeHtml(m.lot_no)}</td>
        <td>${roleLabel}</td>
        <td>${statusBadge}</td>
        <td>${actionCell}</td>
      </tr>`;
        })
        .join("")
    : `<tr><td colspan="5">No members registered yet.</td></tr>`;
}

window.setDelinquent = async (memberId, nextDelinquent) => {
  await api(`/api/admin/members/${memberId}/delinquent`, {
    method: "PATCH",
    body: JSON.stringify({ is_delinquent: nextDelinquent }),
  });
  await loadMembers();
  await loadWall();
  await loadAmenities();
  await loadHouseholdChildren();
};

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
      : `<div style="color:#52525b;font-size:0.88rem;">No messages yet. Say hello!</div>`;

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
  const badgeNote = other?.child_badge ? ` • ${other.child_badge}` : "";
  const delinqNote = other?.is_delinquent ? " • [Delinquent]" : "";
  document.getElementById("chat-with-header").textContent = other
    ? `Chat with ${other.firstname} ${other.lastname} (Blk ${other.block_no} Lot ${other.lot_no})${badgeNote}${delinqNote}`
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

// --- AMENITIES / USABLES (Court, Pool, Playground) ---
async function loadAmenities() {
  const data = await api("/api/amenities");
  allAmenities = data.amenities || [];
  const canUse = Boolean(data.can_use);
  const isAdmin = currentUser?.user_type === "superadmin";

  const lockBanner = document.getElementById("amenities-lock-banner");
  lockBanner.classList.toggle("hidden", canUse);

  const listEl = document.getElementById("amenities-list");
  listEl.innerHTML = allAmenities.length
    ? allAmenities
        .map((a) => {
          const statusPill = a.is_available
            ? `<span class="badge-paid">Available</span>`
            : `<span class="badge-unpaid">Closed</span>`;
          const lastUsedText = a.last_used_by
            ? `Last used by <strong>${escapeHtml(a.last_used_by)}</strong> (${new Date(a.last_used_at).toLocaleTimeString()})`
            : "No recent check-in";

          const useBtnDisabled = !canUse || !a.is_available;
          const useBtnLabel = !canUse
            ? "Blocked (Delinquent)"
            : !a.is_available
              ? "Unavailable"
              : `Use ${escapeHtml(a.category)}`;

          const adminToggleBtn = isAdmin
            ? `<button class="btn-secondary-outline" style="margin-top:0.5rem;" onclick="toggleAmenityAvailability(${a.id}, ${!a.is_available})">${a.is_available ? "Set Closed" : "Set Available"}</button>`
            : "";

          return `
      <div class="card amenity-card">
        <div class="amenity-top">
          <div>
            <span class="amenity-cat">${escapeHtml(a.category)}</span>
            <h3 style="margin-top:0.25rem;">${escapeHtml(a.name)}</h3>
          </div>
          ${statusPill}
        </div>
        <p class="help-hint" style="margin:0.5rem 0;"><strong>Schedule:</strong> ${escapeHtml(a.schedule)}</p>
        <p style="font-size:0.9rem;color:#27272a;margin-bottom:0.65rem;">${escapeHtml(a.notes || "Community resident amenity.")}</p>
        <p class="help-hint" style="margin-bottom:0.85rem;">${lastUsedText}</p>
        <div class="amenity-actions">
          <button
            class="btn-primary ${useBtnDisabled ? "btn-disabled" : ""}"
            ${useBtnDisabled ? "disabled" : ""}
            onclick="useAmenity(${a.id})"
          >${useBtnLabel}</button>
          ${adminToggleBtn}
        </div>
      </div>`;
        })
        .join("")
    : `<div class="card">No usable amenities added yet.</div>`;
}

window.useAmenity = async (id) => {
  const msgEl = document.getElementById("amenity-action-msg");
  msgEl.textContent = "";
  try {
    const res = await api(`/api/amenities/${id}/use`, { method: "POST" });
    msgEl.textContent = res.message || "Amenity check-in recorded.";
    await loadAmenities();
  } catch (err) {
    msgEl.textContent = err.message;
  }
};

window.toggleAmenityAvailability = async (id, nextAvail) => {
  await api(`/api/admin/amenities/${id}/toggle`, {
    method: "PATCH",
    body: JSON.stringify({ is_available: nextAvail }),
  });
  await loadAmenities();
};

document.getElementById("create-amenity-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = Object.fromEntries(new FormData(e.target).entries());
  await api("/api/admin/amenities", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  e.target.reset();
  await loadAmenities();
});

// --- DUES ---
async function loadDues() {
  if (!currentUser?.can_view_dues) return;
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
      <p style="color:#27272a;line-height:1.55;">${escapeHtml(r.description)}</p>
    </div>`
    )
    .join("");
}

// --- PROFILE & HOUSEHOLD CHILDREN ---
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
  const relationLine = u.is_child
    ? `<div><strong>Household Role:</strong> ${escapeHtml(u.child_badge)}</div>`
    : `<div><strong>Household Quota:</strong> ${u.created_dependents_count} / ${Math.max(0, u.total_household - 1)} child accounts used (Total Household: ${u.total_household})</div>`;

  const statusLine = u.is_delinquent
    ? `<div><strong>Standing:</strong> <span class="delinquent-tag">${escapeHtml(u.delinquent_reason || "Delinquent")}</span></div>`
    : `<div><strong>Standing:</strong> <span class="badge-paid">Active Standing</span></div>`;

  document.getElementById("profile-readonly").innerHTML = `
    <div><strong>Full Name:</strong> ${escapeHtml(u.lastname)}, ${escapeHtml(u.firstname)} ${escapeHtml(u.middlename)}</div>
    <div><strong>Birthdate &amp; Age:</strong> ${escapeHtml(u.birthdate)} (${u.age} yrs old)</div>
    <div><strong>Gender:</strong> ${escapeHtml(u.gender)}</div>
    <div><strong>Nationality:</strong> ${escapeHtml(u.nationality)}</div>
    <div><strong>Address:</strong> Block ${escapeHtml(u.block_no)}, Lot ${escapeHtml(u.lot_no)}</div>
    <div><strong>Role:</strong> ${escapeHtml(u.user_type)}</div>
    <div><strong>Username:</strong> @${escapeHtml(u.username)}</div>
    ${relationLine}
    ${statusLine}
  `;
  document.getElementById("prof-color").value = u.avatar_color;
  document.getElementById("prof-bio").value = u.bio;
  draftAvatarUrl = u.avatar_url || "";
  updateProfilePreview();
}

async function loadHouseholdChildren() {
  const card = document.getElementById("household-children-card");
  if (!currentUser?.can_manage_household) {
    card.classList.add("hidden");
    return;
  }

  card.classList.remove("hidden");
  const data = await api("/api/my-household");
  const maxAllowed = Math.max(0, Number(data.total_household) - 1);
  const used = Number(data.created_dependents_count) || 0;
  const remaining = Number(data.remaining_dependent_slots) || 0;

  document.getElementById("household-quota-text").textContent =
    `Total Household: ${data.total_household} • Child Accounts Created: ${used} of ${maxAllowed} allowed (${remaining} slot${remaining === 1 ? "" : "s"} remaining). Child accounts cannot view dues or payments.`;

  const form = document.getElementById("create-child-form");
  const submitBtn = document.getElementById("create-child-btn");
  const disableCreation = remaining <= 0;
  submitBtn.disabled = disableCreation;
  submitBtn.style.opacity = disableCreation ? "0.55" : "1";
  form.querySelectorAll("input, select").forEach((el) => {
    if (el.id !== "child-auto-age") el.disabled = disableCreation;
  });

  const listEl = document.getElementById("household-children-list");
  listEl.innerHTML = data.dependents.length
    ? data.dependents
        .map((c) => {
          const initial = (c.firstname[0] || "C").toUpperCase();
          const avatarInner = c.avatar_url
            ? `<img src="${c.avatar_url}" alt="${escapeHtml(c.firstname)}" />`
            : initial;
          const delinqTag = c.is_delinquent
            ? `<span class="delinquent-tag" style="margin-top:0.2rem;">Delinquent</span>`
            : "";
          return `
      <div class="child-account-card">
        <div class="avatar-circle" style="background:${c.avatar_color};width:40px;height:40px;font-size:0.9rem;">
          ${avatarInner}
        </div>
        <div>
          <strong>${escapeHtml(c.firstname)} ${escapeHtml(c.lastname)}</strong>
          <div style="font-size:0.78rem;color:#52525b;">@${escapeHtml(c.username)} &bull; ${c.age ?? ""} yrs</div>
          <span class="child-tag">${escapeHtml(c.child_badge)}</span>
          ${delinqTag}
        </div>
      </div>`;
        })
        .join("")
    : `<p class="help-hint">No child accounts created yet.</p>`;
}

document.getElementById("child-dob").addEventListener("change", (e) => {
  document.getElementById("child-auto-age").value = calcAge(e.target.value);
});

document.getElementById("create-child-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = document.getElementById("child-account-msg");
  msg.textContent = "";
  const payload = Object.fromEntries(new FormData(e.target).entries());
  try {
    const res = await api("/api/household/children", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    e.target.reset();
    document.getElementById("child-auto-age").value = "";
    msg.textContent = res.message || "Child account created!";
    if (res.user) {
      await enterPortal(res.user);
    } else {
      await loadHouseholdChildren();
      await loadMembers();
    }
  } catch (err) {
    msg.textContent = err.message;
  }
});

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