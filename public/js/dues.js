// Monthly dues tab.
import { state, api, escapeHtml } from "./core.js";

export async function loadDues() {
  if (!state.user?.can_view_dues) return;
  const { dues } = await api("/api/dues");
  state.lastLoaded.dues = Date.now();

  const isAdmin = state.user.user_type === "superadmin";
  const tbody = document.getElementById("dues-tbody");
  if (!tbody) return;

  tbody.innerHTML = dues.length
    ? dues
        .map(
          (due) => `
        <tr>
          <td><strong>${escapeHtml(due.billing_month)}</strong></td>
          ${
            isAdmin
              ? `<td>${escapeHtml(due.firstname || "")} ${escapeHtml(due.lastname || "")} (Blk ${escapeHtml(due.block_no || "")} Lot ${escapeHtml(due.lot_no || "")})</td>`
              : ""
          }
          <td>&#8369;${Number(due.amount).toFixed(2)}</td>
          <td><span class="${due.status === "Paid" ? "badge-paid" : "badge-unpaid"}">${escapeHtml(due.status)}</span></td>
          <td>${escapeHtml(due.paid_date || "-")}</td>
          <td>${escapeHtml(due.notes || "-")}</td>
          ${
            isAdmin
              ? `<td><button type="button" class="btn-primary btn-compact" data-action="toggle-due" data-id="${due.id}" data-next="${due.status === "Paid" ? "Unpaid" : "Paid"}">Mark ${due.status === "Paid" ? "Unpaid" : "Paid"}</button></td>`
              : ""
          }
        </tr>`
        )
        .join("")
    : `<tr><td colspan="7">No billing records found.</td></tr>`;
}

async function toggleDue(id, nextStatus, button) {
  if (button) button.disabled = true;
  try {
    await api(`/api/admin/dues/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadDues();
  } catch {
    if (button) button.disabled = false;
  }
}

export function initDues() {
  document.getElementById("dues-tbody")?.addEventListener("click", (event) => {
    const target = event.target.closest('[data-action="toggle-due"]');
    if (!target) return;
    toggleDue(Number(target.dataset.id), target.dataset.next, target);
  });

  document.getElementById("create-due-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(event.target).entries());
    try {
      await api("/api/admin/dues", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      event.target.reset();
      await loadDues();
    } catch {
      // The form stays filled so the admin can retry.
    }
  });
}
