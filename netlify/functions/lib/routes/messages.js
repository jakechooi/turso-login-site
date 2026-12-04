// Direct messages between members.
import { db } from "../db.js";
import { createRouter } from "../router.js";
import { requireAuth } from "../auth.js";

const router = createRouter();

router.get("/messages/:otherId", requireAuth, async (req, res) => {
  const user = req.user;
  const otherId = Number(req.params.otherId);
  if (!Number.isInteger(otherId) || otherId <= 0) {
    return res.status(400).json({ error: "Invalid member ID." });
  }

  const result = await db.execute({
    sql: `SELECT id, sender_id, recipient_id, body, created_at
          FROM direct_messages
          WHERE (sender_id = ? AND recipient_id = ?)
             OR (sender_id = ? AND recipient_id = ?)
          ORDER BY created_at ASC, id ASC
          LIMIT 200`,
    args: [user.id, otherId, otherId, user.id],
  });

  res.json({
    messages: result.rows.map((m) => ({
      id: Number(m.id),
      sender_id: Number(m.sender_id),
      recipient_id: Number(m.recipient_id),
      body: String(m.body),
      created_at: Number(m.created_at),
    })),
  });
});

router.post("/messages", requireAuth, async (req, res) => {
  const user = req.user;
  const recipientId = Number(req.body?.recipient_id);
  const body = String(req.body?.body || "").trim();

  if (!recipientId || recipientId === user.id || !body) {
    return res
      .status(400)
      .json({ error: "Invalid recipient or empty message." });
  }

  const insert = await db.execute({
    sql: `INSERT INTO direct_messages (sender_id, recipient_id, body, created_at)
          VALUES (?, ?, ?, ?)
          RETURNING id, created_at`,
    args: [user.id, recipientId, body.slice(0, 1000), Date.now()],
  });
  const created = insert.rows[0];

  res.status(201).json({
    message: {
      id: Number(created.id),
      sender_id: user.id,
      recipient_id: recipientId,
      body: body.slice(0, 1000),
      created_at: Number(created.created_at),
    },
  });
});

export default router;
