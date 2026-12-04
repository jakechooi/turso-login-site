// Member listing + superadmin member management.
import { db } from "../db.js";
import { createRouter } from "../router.js";
import { hashPassword } from "../passwords.js";
import { listMembers } from "../members.js";
import { requireAdmin, requireAuth } from "../auth.js";

const router = createRouter();

router.get("/members", requireAuth, async (req, res) => {
  res.json({ members: await listMembers() });
});

router.patch("/admin/members/:id/delinquent", requireAdmin, async (req, res) => {
  const memberId = Number(req.params.id);
  if (!Number.isInteger(memberId) || memberId <= 0) {
    return res.status(400).json({ error: "Invalid member ID." });
  }

  const existingRes = await db.execute({
    sql: "SELECT id, user_type FROM members WHERE id = ?",
    args: [memberId],
  });
  const target = existingRes.rows[0];
  if (!target) return res.status(404).json({ error: "Member not found." });
  if (target.user_type === "superadmin") {
    return res
      .status(400)
      .json({ error: "Superadmin account cannot be marked delinquent." });
  }

  const flag = req.body?.is_delinquent ? 1 : 0;
  // One round-trip: parent + children updated together.
  await db.batch([
    {
      sql: "UPDATE members SET is_delinquent = ? WHERE id = ?",
      args: [flag, memberId],
    },
    {
      sql: "UPDATE members SET is_delinquent = ? WHERE parent_member_id = ?",
      args: [flag, memberId],
    },
  ]);

  res.json({ ok: true, is_delinquent: Boolean(flag) });
});

router.post("/admin/members", requireAdmin, async (req, res) => {
  try {
    const {
      lastname,
      firstname,
      middlename = "",
      birthdate,
      gender,
      nationality,
      block_no,
      lot_no,
      total_household,
      user_type = "member",
      username,
      password,
    } = req.body || {};

    const cleanUsername = String(username || "").trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
      return res
        .status(400)
        .json({ error: "Username must be 3–24 letters, numbers, or _." });
    }
    if (!password || String(password).length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters." });
    }
    if (
      !lastname ||
      !firstname ||
      !birthdate ||
      !gender ||
      !nationality ||
      !block_no ||
      !lot_no
    ) {
      return res.status(400).json({ error: "Please fill in all required member fields." });
    }

    const safeType = user_type === "officer" ? "officer" : "member";

    await db.execute({
      sql: `INSERT INTO members
            (username, password_hash, lastname, firstname, middlename, birthdate, gender, nationality, block_no, lot_no, total_household, user_type, parent_member_id, is_delinquent, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?)`,
      args: [
        cleanUsername,
        hashPassword(String(password)),
        String(lastname).trim(),
        String(firstname).trim(),
        String(middlename).trim(),
        String(birthdate),
        String(gender).trim(),
        String(nationality).trim(),
        String(block_no).trim(),
        String(lot_no).trim(),
        Math.max(1, Number(total_household) || 1),
        safeType,
        Date.now(),
      ],
    });

    res.status(201).json({ message: "Member account created." });
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "Username already exists." });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to create member." });
  }
});

export default router;
