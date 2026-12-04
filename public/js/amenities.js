// Amenities / usables tab.
import { state, api, escapeHtml, formatTime, setStatus } from "./core.js";

function amenityCardHtml(amenity) {
  const canUse = state.amenityCanUse;
  const statusPill = amenity.is_available
    ? `<span class="badge-paid">Available</span>`
    : `<span class="badge-unpaid">Closed</span>`;
  const lastUsedText = amenity.last_used_by
    ? `Last used by <strong>${escapeHtml(amenity.last_used_by)}</strong> (${formatTime(amenity.last_used_at)})`
    : "No recent check-in";

  const disabled = !canUse || !amenity.is_available;
  const label = !canUse
    ? "Blocked (Delinquent)"
    : !amenity.is_available
      ? "Unavailable"
      : `Use ${escapeHtml(amenity.category)}`;

  const adminToggle =
    state.user?.user_type === "superadmin"
      ? `<button type="button" class="btn-secondary-outline" data-action="toggle-amenity" data-id="${amenity.id}" data-next="${!amenity.is_available}">${amenity.is_available ? "Set Closed" : "Set Available"}</button>`
      : "";

  return `
    <div class="card amenity-card" data-amenity-id="${amenity.id}">
      <div class="amenity-top">
        <div>
          <span class="amenity-cat">${escapeHtml(amenity.category)}</span>
          <h3>${escapeHtml(amenity.name)}</h3>
        </div>
        ${statusPill}
      </div>
      <p class="help-hint amenity-line"><strong>Schedule:</strong> ${escapeHtml(amenity.schedule)}</p>
      <p class="amenity-notes">${escapeHtml(amenity.notes || "Community resident amenity.")}</p>
      <p class="help-hint amenity-line">${lastUsedText}</p>
      <div class="amenity-actions">
        <button
          type="button"
          class="btn-primary ${disabled ? "btn-disabled" : ""}"
          data-action="use-amenity"
          data-id="${amenity.id}"
          ${disabled ? "disabled" : ""}
        >${label}</button>
        ${adminToggle}
      </div>
    </div>`;
}

export async function loadAmenities() {
  const data = await api("/api/amenities");
  state.amenities = data.amenities || [];
  state.amenityCanUse = Boolean(data.can_use);
  state.lastLoaded.amenities = Date.now();

  document
    .getElementById("amenities-lock-banner")
    ?.classList.toggle("hidden", state.amenityCanUse);

  const listEl = document.getElementById("amenities-list");
  if (!listEl) return;
  listEl.innerHTML = state.amenities.length
    ? state.amenities.map(amenityCardHtml).join("")
    : `<div class="card empty-card">No usable amenities added yet.</div>`;
}

async function useAmenity(id, button) {
  const msgEl = document.getElementById("amenity-action-msg");
  setStatus(msgEl, "");
  if (button) {
    button.disabled = true;
    button.textContent = "Checking in...";
  }

  try {
    const result = await api(`/api/amenities/${id}/use`, { method: "POST" });
    setStatus(msgEl, result.message || "Amenity check-in recorded.");
    await loadAmenities();
  } catch (err) {
    setStatus(msgEl, err.message, true);
    if (button) {
      button.disabled = false;
      button.textContent = "Try again";
    }
  }
}

async function toggleAvailability(id, nextAvailable, button) {
  if (button) button.disabled = true;
  try {
    await api(`/api/admin/amenities/${id}/toggle`, {
      method: "PATCH",
      body: JSON.stringify({ is_available: nextAvailable }),
    });
    await loadAmenities();
  } catch (err) {
    setStatus(document.getElementById("amenity-action-msg"), err.message, true);
    if (button) button.disabled = false;
  }
}

export function initAmenities() {
  document.getElementById("amenities-list")?.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target) return;

    const id = Number(target.dataset.id);
    if (target.dataset.action === "use-amenity") {
      useAmenity(id, target);
    } else if (target.dataset.action === "toggle-amenity") {
      toggleAvailability(id, target.dataset.next === "true", target);
    }
  });

  document
    .getElementById("create-amenity-form")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const payload = Object.fromEntries(new FormData(event.target).entries());
      try {
        await api("/api/admin/amenities", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        event.target.reset();
        await loadAmenities();
      } catch (err) {
        setStatus(document.getElementById("amenity-action-msg"), err.message, true);
      }
    });
}
