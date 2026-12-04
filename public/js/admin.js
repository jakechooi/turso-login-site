// Superadmin tools: create members, toggle delinquency.
import { state, api, setStatus } from "./core.js";
import {
  loadMembers,
  setDelinquencyRowState,
} from "./chat.js";
import { loadWall } from "./wall.js";
import { loadAmenities } from "./amenities.js";
import { loadHouseholdChildren } from "./profile.js";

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

async function setDelinquent(memberId, nextDelinquent) {
  setDelinquencyRowState(memberId, nextDelinquent);

  try {
    await api(`/api/admin/members/${memberId}/delinquent`, {
      method: "PATCH",
      body: JSON.stringify({ is_delinquent: nextDelinquent }),
    });
    // Refresh the views that show inherited status.
    await Promise.allSettled([
      loadMembers(),
      loadWall({ silent: true, force: true }),
      loadAmenities(),
      state.user?.can_manage_household ? loadHouseholdChildren() : Promise.resolve(),
    ]);
  } catch {
    await loadMembers().catch(() => {});
  }
}

export function initAdmin() {
  document.getElementById("admin-dob")?.addEventListener("change", (event) => {
    document.getElementById("admin-auto-age").value = calcAge(event.target.value);
  });

  document
    .getElementById("admin-delinquency-tbody")
    ?.addEventListener("click", (event) => {
      const target = event.target.closest('[data-action="delinquent"]');
      if (!target) return;
      setDelinquent(Number(target.dataset.id), target.dataset.next === "true");
    });

  document
    .getElementById("create-member-form")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const msg = document.getElementById("admin-member-msg");
      const payload = Object.fromEntries(new FormData(event.target).entries());
      try {
        await api("/api/admin/members", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        event.target.reset();
        document.getElementById("admin-auto-age").value = "";
        setStatus(msg, "Member account created!");
        await loadMembers();
      } catch (err) {
        setStatus(msg, err.message, true);
      }
    });
}
