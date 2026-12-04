// Community amenities / usables.
import { db } from "../db.js";
import { createRouter } from "../router.js";
import { requireAdmin, requireAuth } from "../auth.js";

const router = createRouter();

router.get("/amenities", requireAuth, async (req, res) => {
  const user = req.user;
  const result = await db.execute("SELECT * FROM amenities ORDER BY id ASC");
  res.json({
    amenities: result.rows.map((a) => ({
      id: Number(a.id),
      name: String(a.name),
      category: String(a.category || "Facility"),
      schedule: String(a.schedule || ""),
      notes: String(a.notes || ""),
      is_available: Number(a.is_available) === 1,
      last_used_by: String(a.last_used_by || ""),
      last_used_at: a.last_used_at ? Number(a.last_used_at) : null,
    })),
    can_use: user.can_use_amenities,
    is_delinquent: user.is_delinquent,
  });
});

router.post("/admin/amenities", requireAdmin, async (req, res) => {
  const name = String(req.body?.name || "").trim();
  const category = String(req.body?.category || "Facility").trim();
  const schedule = String(req.body?.schedule || "6:00 AM - 9:00 PM").trim();
  const notes = String(req.body?.notes || "").trim();

  if (!name) return res.status(400).json({ error: "Amenity name is required." });

  await db.execute({
    sql: `INSERT INTO amenities (name, category, schedule, notes, is_available, created_at)
          VALUES (?, ?, ?, ?, 1, ?)`,
    args: [name, category, schedule, notes, Date.now()],
  });

  res.status(201).json({ ok: true });
});

router.patch("/admin/amenities/:id/toggle", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid amenity ID." });
  }

  const nextAvail = req.body?.is_available ? 1 : 0;
  await db.execute({
    sql: "UPDATE amenities SET is_available = ? WHERE id = ?",
    args: [nextAvail, id],
  });

  res.json({ ok: true });
});

router.post("/amenities/:id/use", requireAuth, async (req, res) => {
  const user = req.user;

  if (user.is_delinquent || !user.can_use_amenities) {
    return res.status(403).json({
      error:
        "Access denied: Delinquent accounts (and children under delinquent households) cannot use community amenities.",
    });
  }

  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid amenity ID." });
  }

  const amenityRes = await db.execute({
    sql: "SELECT * FROM amenities WHERE id = ?",
    args: [id],
  });
  const amenity = amenityRes.rows[0];
  if (!amenity) return res.status(404).json({ error: "Amenity not found." });
  if (Number(amenity.is_available) !== 1) {
    return res.status(400).json({ error: "This amenity is currently unavailable." });
  }

  const usedByLabel = `${user.firstname} ${user.lastname} (Blk ${user.block_no} Lot ${user.lot_no})`;
  const now = Date.now();

  await db.execute({
    sql: "UPDATE amenities SET last_used_by = ?, last_used_at = ? WHERE id = ?",
    args: [usedByLabel, now, id],
  });

  res.json({
    ok: true,
    message: `You checked in to use ${amenity.name}.`,
    last_used_by: usedByLabel,
    last_used_at: now,
  });
});

export default router;
