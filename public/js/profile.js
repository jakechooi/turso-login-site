// My Profile + household child accounts.
import {
  state,
  api,
  escapeHtml,
  applyUserChrome,
  renderAvatarElement,
  resizeImageToDataUrl,
  setStatus,
} from "./core.js";
import { loadMembers } from "./chat.js";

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

export function updateProfilePreview() {
  const color = document.getElementById("prof-color")?.value || "#7e22ce";
  renderAvatarElement(document.getElementById("prof-preview"), {
    name: state.user?.firstname || "U",
    color,
    avatarUrl: state.draftAvatar,
  });
}

export function renderProfile() {
  const user = state.user;
  if (!user) return;

  const relationLine = user.is_child
    ? `<div><strong>Household Role:</strong> ${escapeHtml(user.child_badge)}</div>`
    : `<div><strong>Household Quota:</strong> ${user.created_dependents_count} / ${Math.max(0, user.total_household - 1)} child accounts used (Total Household: ${user.total_household})</div>`;

  const statusLine = user.is_delinquent
    ? `<div><strong>Standing:</strong> <span class="delinquent-tag">${escapeHtml(user.delinquent_reason || "Delinquent")}</span></div>`
    : `<div><strong>Standing:</strong> <span class="badge-paid">Active Standing</span></div>`;

  const readonly = document.getElementById("profile-readonly");
  if (readonly) {
    readonly.innerHTML = `
      <div><strong>Full Name:</strong> ${escapeHtml(user.lastname)}, ${escapeHtml(user.firstname)} ${escapeHtml(user.middlename)}</div>
      <div><strong>Birthdate &amp; Age:</strong> ${escapeHtml(user.birthdate)} (${user.age} yrs old)</div>
      <div><strong>Gender:</strong> ${escapeHtml(user.gender)}</div>
      <div><strong>Nationality:</strong> ${escapeHtml(user.nationality)}</div>
      <div><strong>Address:</strong> Block ${escapeHtml(user.block_no)}, Lot ${escapeHtml(user.lot_no)}</div>
      <div><strong>Role:</strong> ${escapeHtml(user.user_type)}</div>
      <div><strong>Username:</strong> @${escapeHtml(user.username)}</div>
      ${relationLine}
      ${statusLine}
    `;
  }

  const colorInput = document.getElementById("prof-color");
  if (colorInput) colorInput.value = user.avatar_color;
  const bioInput = document.getElementById("prof-bio");
  if (bioInput) bioInput.value = user.bio;

  state.draftAvatar = user.avatar_url || "";
  updateProfilePreview();
}

export async function loadHouseholdChildren() {
  const card = document.getElementById("household-children-card");
  if (!card) return;

  if (!state.user?.can_manage_household) {
    card.classList.add("hidden");
    return;
  }
  card.classList.remove("hidden");

  const data = await api("/api/my-household");
  state.lastLoaded.household = Date.now();

  const maxAllowed = Math.max(0, Number(data.total_household) - 1);
  const used = Number(data.created_dependents_count) || 0;
  const remaining = Number(data.remaining_dependent_slots) || 0;

  const quota = document.getElementById("household-quota-text");
  if (quota) {
    quota.textContent = `Total Household: ${data.total_household} • Child Accounts Created: ${used} of ${maxAllowed} allowed (${remaining} slot${remaining === 1 ? "" : "s"} remaining). Child accounts cannot view dues or payments.`;
  }

  const form = document.getElementById("create-child-form");
  const submitBtn = document.getElementById("create-child-btn");
  const disableCreation = remaining <= 0;
  if (submitBtn) {
    submitBtn.disabled = disableCreation;
    submitBtn.style.opacity = disableCreation ? "0.55" : "1";
  }
  form?.querySelectorAll("input, select").forEach((el) => {
    if (el.id !== "child-auto-age") el.disabled = disableCreation;
  });

  const listEl = document.getElementById("household-children-list");
  if (!listEl) return;
  listEl.innerHTML = data.dependents.length
    ? data.dependents
        .map(
          (child) => `
        <div class="child-account-card">
          <div class="avatar-circle avatar-40" style="background:${escapeHtml(child.avatar_color)}">
            ${
              child.avatar_url
                ? `<img src="${escapeHtml(child.avatar_url)}" alt="${escapeHtml(child.firstname)}" loading="lazy" decoding="async" />`
                : escapeHtml((child.firstname[0] || "C").toUpperCase())
            }
          </div>
          <div>
            <strong>${escapeHtml(child.firstname)} ${escapeHtml(child.lastname)}</strong>
            <div class="member-subline">@${escapeHtml(child.username)} &bull; ${child.age ?? ""} yrs</div>
            <span class="child-tag">${escapeHtml(child.child_badge)}</span>
            ${child.is_delinquent ? `<span class="delinquent-tag">Delinquent</span>` : ""}
          </div>
        </div>`
        )
        .join("")
    : `<p class="help-hint">No child accounts created yet.</p>`;
}

async function saveProfile(event) {
  event.preventDefault();
  const msg = document.getElementById("prof-msg");
  const submit = event.target.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;

  try {
    const { user } = await api("/api/profile", {
      method: "PUT",
      body: JSON.stringify({
        avatar_color: document.getElementById("prof-color").value,
        avatar_url: state.draftAvatar,
        bio: document.getElementById("prof-bio").value,
        new_password: document.getElementById("prof-pass").value,
      }),
    });
    document.getElementById("prof-pass").value = "";
    applyUserChrome(user);
    renderProfile();
    setStatus(msg, "Profile updated!");
    loadMembers().catch(() => {});
  } catch (err) {
    setStatus(msg, err.message, true);
  } finally {
    if (submit) submit.disabled = false;
  }
}

async function createChild(event) {
  event.preventDefault();
  const msg = document.getElementById("child-account-msg");
  setStatus(msg, "");
  const payload = Object.fromEntries(new FormData(event.target).entries());

  try {
    const result = await api("/api/household/children", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    event.target.reset();
    document.getElementById("child-auto-age").value = "";
    setStatus(msg, result.message || "Child account created!");

    if (result.user) {
      applyUserChrome(result.user);
      renderProfile();
    }
    await Promise.all([loadHouseholdChildren(), loadMembers()]);
  } catch (err) {
    setStatus(msg, err.message, true);
  }
}

export function initProfile() {
  document.getElementById("prof-color")?.addEventListener("input", updateProfilePreview);
  document.getElementById("profile-form")?.addEventListener("submit", saveProfile);

  document.getElementById("prof-photo-input")?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    const msg = document.getElementById("prof-msg");
    if (!file) return;

    try {
      setStatus(msg, "Processing picture...");
      state.draftAvatar = await resizeImageToDataUrl(file, 256);
      updateProfilePreview();
      setStatus(msg, "Picture ready. Click Save Profile to apply.");
    } catch (err) {
      setStatus(msg, err.message, true);
    } finally {
      event.target.value = "";
    }
  });

  document.getElementById("prof-remove-photo")?.addEventListener("click", () => {
    state.draftAvatar = "";
    updateProfilePreview();
    setStatus(document.getElementById("prof-msg"), "Photo removed. Click Save Profile to apply.");
  });

  document.getElementById("child-dob")?.addEventListener("change", (event) => {
    document.getElementById("child-auto-age").value = calcAge(event.target.value);
  });

  document.getElementById("create-child-form")?.addEventListener("submit", createChild);
}
