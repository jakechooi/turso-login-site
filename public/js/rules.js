// Community rules tab.
import { state, api, escapeHtml } from "./core.js";

export async function loadRules() {
  const { rules } = await api("/api/rules");
  state.lastLoaded.rules = Date.now();

  const list = document.getElementById("rules-list");
  if (!list) return;
  list.innerHTML = rules.length
    ? rules
        .map(
          (rule) => `
      <div class="card rule-card">
        <h3>${escapeHtml(rule.title)}</h3>
        <p>${escapeHtml(rule.description)}</p>
      </div>`
        )
        .join("")
    : `<div class="card empty-card">No community rules posted yet.</div>`;
}

export function initRules() {
  document.getElementById("create-rule-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(event.target).entries());
    try {
      await api("/api/admin/rules", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      event.target.reset();
      await loadRules();
    } catch {
      // Keep the draft so the admin can retry.
    }
  });
}
