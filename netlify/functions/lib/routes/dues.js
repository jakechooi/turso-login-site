// Monthly dues / payments.
import { db } from "../db.js";
import { createRouter } from "../router.js";
import { requireAdmin, requireAuth } from "../auth.js";

const router = createRouter();

router.get("/dues", requireAuth, async (req, res) => {
  const user = req.user;

  if (!user.can_view_dues) {
    return res.status(403).json({
      error: "Child accounts do not have access to monthly dues or payments.",
    });
  }

  if (user.user_type === "superadmin") {
    const result = await db.execute(`
      SELECT d.*, m.firstname, m.lastname, m.block_no, m.lot_no
      FROM monthly_dues d
      JOIN members m ON m.id = d.member_id
      ORDER BY d.created_at DESC
    `);
    return res.json({ dues: result.rows });
  }

  const result = await db.execute({
    sql: "SELECT * FROM monthly_dues WHERE member_id = ? ORDER BY created_at DESC",
    args: [user.id],
  });
  res.json({ dues: result.rows });
});

router.post("/admin/dues", requireAdmin, async (req, res) => {
  const {
    member_id,
    billing_month,
    amount,
    status = "Unpaid",
    paid_date = "",
    notes = "",
  } = req.body || {};

  if (!member_id || !billing_month || amount === undefined) {
    return res
      .status(400)
      .json({ error: "Member, billing month, and amount are required." });
  }

  await db.execute({
    sql: `INSERT INTO monthly_dues (member_id, billing_month, amount, status, paid_date, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [
      Number(member_id),
      String(billing_month).trim(),
      Number(amount),
      String(status),
      String(paid_date),
      String(notes),
      Date.now(),
    ],
  });

  res.status(201).json({ ok: true });
});

router.patch("/admin/dues/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid billing ID." });
  }

  const status = req.body?.status === "Paid" ? "Paid" : "Unpaid";
  const paidDate = status === "Paid" ? new Date().toISOString().slice(0, 10) : "";

  await db.execute({
    sql: "UPDATE monthly_dues SET status = ?, paid_date = ? WHERE id = ?",
    args: [status, paidDate, id],
  });

  res.json({ ok: true });
});

export default router;
