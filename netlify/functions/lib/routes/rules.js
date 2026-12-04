// Community rules & guidelines.
import { db } from "../db.js";
import { createRouter } from "../router.js";
import { requireAdmin, requireAuth } from "../auth.js";

const router = createRouter();

router.get("/rules", requireAuth, async (req, res) => {
  const result = await db.execute("SELECT * FROM community_rules ORDER BY id ASC");
  res.json({ rules: result.rows });
});

router.post("/admin/rules", requireAdmin, async (req, res) => {
  const title = String(req.body?.title || "").trim();
  const description = String(req.body?.description || "").trim();
  if (!title || !description) {
    return res.status(400).json({ error: "Title and description required." });
  }

  await db.execute({
    sql: "INSERT INTO community_rules (title, description, updated_at) VALUES (?, ?, ?)",
    args: [title, description, Date.now()],
  });
  res.status(201).json({ ok: true });
});

export default router;
