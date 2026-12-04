// Direct messages + member directory (used by chat, dues and admin panels).
import {
  state,
  api,
  escapeHtml,
  avatarInner,
  safeColor,
  setStatus,
} from "./core.js";

function memberItemHtml(member) {
  return `
    <button
      type="button"
      class="member-item ${member.id === state.chatMemberId ? "active" : ""}"
      data-member-id="${member.id}"
    >
      <div class="member-row-inner">
        <div class="avatar-circle avatar-34" style="background:${safeColor(member.avatar_color)}">
          ${avatarInner({ name: member.firstname, avatarUrl: member.avatar_url })}
        </div>
        <div class="member-meta">
          <strong>${escapeHtml(member.firstname)} ${escapeHtml(member.lastname)}</strong>
          <div class="member-subline">Blk ${escapeHtml(member.block_no)} Lot ${escapeHtml(member.lot_no)}</div>
          ${member.child_badge ? `<div class="child-subtext">${escapeHtml(member.child_badge)}</div>` : ""}
          ${member.is_delinquent ? `<span class="delinquent-tag member-tag">Delinquent</span>` : ""}
        </div>
      </div>
    </button>`;
}

function renderMemberList() {
  const listEl = document.getElementById("chat-member-list");
  if (!listEl) return;

  const others = state.members.filter((member) => member.id !== state.user?.id);
  listEl.innerHTML = others.length
    ? others.map(memberItemHtml).join("")
    : `<div class="empty-inline">No other members yet.</div>`;
}

function renderDueSelect() {
  const select = document.getElementById("due-member-select");
  if (!select) return;

  const billable = state.members.filter((member) => !member.is_child);
  select.innerHTML = billable
    .map(
      (member) =>
        `<option value="${member.id}">${escapeHtml(member.lastname)}, ${escapeHtml(member.firstname)} (Blk ${escapeHtml(member.block_no)} Lot ${escapeHtml(member.lot_no)})</option>`
    )
    .join("");
}

function renderAdminDelinquencyTable() {
  const tbody = document.getElementById("admin-delinquency-tbody");
  if (!tbody || state.user?.user_type !== "superadmin") return;

  const manageable = state.members.filter((member) => member.user_type !== "superadmin");
  tbody.innerHTML = manageable.length
    ? manageable
        .map((member) => {
          const isDelinquent = Boolean(member.is_delinquent);
          const roleLabel = member.is_child
            ? `Child (${escapeHtml(member.parent_name || "Household")})`
            : escapeHtml(member.user_type);
          const statusBadge = isDelinquent
            ? `<span class="delinquent-tag">Delinquent</span>`
            : `<span class="badge-paid">Active</span>`;
          const actionCell = member.is_child
            ? `<span class="help-hint">Follows Parent</span>`
            : `<button type="button" class="btn-primary btn-compact" data-action="delinquent" data-id="${member.id}" data-next="${!isDelinquent}">${isDelinquent ? "Clear Delinquent" : "Mark Delinquent"}</button>`;

          return `
            <tr>
              <td><strong>${escapeHtml(member.firstname)} ${escapeHtml(member.lastname)}</strong> <span class="help-hint">@${escapeHtml(member.username)}</span></td>
              <td>Blk ${escapeHtml(member.block_no)} Lot ${escapeHtml(member.lot_no)}</td>
              <td>${roleLabel}</td>
              <td>${statusBadge}</td>
              <td>${actionCell}</td>
            </tr>`;
        })
        .join("")
    : `<tr><td colspan="5">No members registered yet.</td></tr>`;
}

export async function loadMembers() {
  const { members } = await api("/api/members");
  state.members = members;
  state.memberMap = new Map(members.map((member) => [member.id, member]));
  state.lastLoaded.members = Date.now();

  if (
    state.chatMemberId &&
    !state.memberMap.has(state.chatMemberId)
  ) {
    state.chatMemberId = null;
  }

  renderMemberList();
  renderDueSelect();
  renderAdminDelinquencyTable();
}

export function setDelinquencyRowState(memberId, isDelinquent) {
  const btn = document.querySelector(
    `#admin-delinquency-tbody [data-action="delinquent"][data-id="${memberId}"]`
  );
  if (!btn) return;
  btn.disabled = true;
  btn.textContent = isDelinquent ? "Clearing..." : "Marking...";
}

export async function openChat(memberId) {
  state.chatMemberId = memberId;
  state.signatures.chat = "";

  const other = state.memberMap.get(memberId);
  const badgeNote = other?.child_badge ? ` • ${other.child_badge}` : "";
  const delinqNote = other?.is_delinquent ? " • [Delinquent]" : "";
  document.getElementById("chat-with-header").textContent = other
    ? `Chat with ${other.firstname} ${other.lastname} (Blk ${other.block_no} Lot ${other.lot_no})${badgeNote}${delinqNote}`
    : "Direct Message";
  document.getElementById("chat-form")?.classList.remove("hidden");

  document.querySelectorAll(".member-item").forEach((el) => {
    el.classList.toggle("active", Number(el.dataset.memberId) === memberId);
  });

  await fetchAndRenderMessages(memberId, { silent: false });
  document.dispatchEvent(new CustomEvent("sc:chat-opened"));
}

function messageBubbleHtml(message) {
  return `<div class="msg-bubble ${message.sender_id === state.user?.id ? "mine" : ""}">${escapeHtml(message.body)}</div>`;
}

function appendMessage(message, { temp = false } = {}) {
  const thread = document.getElementById("chat-thread");
  if (!thread) return null;
  thread.querySelector(".empty-inline")?.remove();
  thread.insertAdjacentHTML("beforeend", messageBubbleHtml(message));
  if (temp) {
    const el = thread.lastElementChild;
    el?.classList.add("msg-temp");
    return el;
  }
  return thread.lastElementChild;
}

export async function fetchAndRenderMessages(otherId, { silent = false } = {}) {
  try {
    const { messages } = await api(`/api/messages/${otherId}`);
    if (otherId !== state.chatMemberId) return;

    const signature = `${otherId}:${messages.length}:${messages[messages.length - 1]?.id || 0}`;
    if (silent && signature === state.signatures.chat) return;
    state.signatures.chat = signature;

    const thread = document.getElementById("chat-thread");
    if (!thread) return;
    const nearBottom =
      thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;

    thread.innerHTML = messages.length
      ? messages.map(messageBubbleHtml).join("")
      : `<div class="empty-inline">No messages yet. Say hello!</div>`;

    if (!silent || nearBottom) thread.scrollTop = thread.scrollHeight;
  } catch {
    if (!silent) {
      const thread = document.getElementById("chat-thread");
      if (thread) {
        thread.innerHTML = `<div class="empty-inline is-error">Could not load messages.</div>`;
      }
    }
  }
}

async function sendMessage(event) {
  event.preventDefault();
  if (!state.chatMemberId || !state.user) return;

  const input = document.getElementById("chat-input");
  const errorEl = document.getElementById("chat-error");
  const body = (input?.value || "").trim();
  if (!body) return;

  const recipient = state.chatMemberId;
  input.value = "";
  setStatus(errorEl, "");

  // Optimistic bubble; the next poll replaces it with the stored message.
  const temp = appendMessage(
    { sender_id: state.user.id, body, created_at: Date.now() },
    { temp: true }
  );

  try {
    await api("/api/messages", {
      method: "POST",
      body: JSON.stringify({ recipient_id: recipient, body }),
    });
    state.signatures.chat = "";
  } catch (err) {
    temp?.remove();
    input.value = body;
    setStatus(errorEl, err.message, true);
  }
}

export function initChat() {
  document.getElementById("chat-member-list")?.addEventListener("click", (event) => {
    const item = event.target.closest("[data-member-id]");
    if (item) openChat(Number(item.dataset.memberId));
  });

  document.getElementById("chat-form")?.addEventListener("submit", sendMessage);
}
