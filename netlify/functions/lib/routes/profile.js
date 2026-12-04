// Profile customisation + household child accounts.
import { db } from "../db.js";
import { createRouter } from "../router.js";
import { hashPassword } from "../passwords.js";
import {
  MEMBER_COLUMNS,
  MEMBER_FROM,
  buildMemberList,
  getMemberById,
} from "../members.js";
import { isValidAvatarDataUrl, requireAuth } from "../auth.js";

const router = createRouter();

router.put("/profile", requireAuth, async (req, res) => {
  const user = req.user;
  try {
    const bio = String(req.body?.bio || "").slice(0, 240);
    const avatarColor = /^#[0-9a-fA-F]{6}$/.test(req.body?.avatar_color || "")
      ? req.body.avatar_color
      : user.avatar_color;
    const newPassword = String(req.body?.new_password || "");
    const hasAvatarUrlField = Object.prototype.hasOwnProperty.call(
      req.body || {},
      "avatar_url"
    );
    const avatarUrl = hasAvatarUrlField
      ? String(req.body?.avatar_url || "")
      : user.avatar_url;

    if (!isValidAvatarDataUrl(avatarUrl)) {
      return res.status(400).json({ error: "Invalid or oversized profile picture." });
    }
    if (newPassword && newPassword.length < 8) {
      return res
        .status(400)
        .json({ error: "New password must be at least 8 characters." });
    }

    if (newPassword) {
      await db.execute({
        sql: "UPDATE members SET bio = ?, avatar_color = ?, avatar_url = ?, password_hash = ? WHERE id = ?",
        args: [bio, avatarColor, avatarUrl, hashPassword(newPassword), user.id],
      });
    } else {
      await db.execute({
        sql: "UPDATE members SET bio = ?, avatar_color = ?, avatar_url = ? WHERE id = ?",
        args: [bio, avatarColor, avatarUrl, user.id],
      });
    }

    res.json({ user: await getMemberById(user.id) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update profile." });
  }
});

router.get("/my-household", requireAuth, async (req, res) => {
  const user = req.user;
  const result = await db.execute({
    sql: `SELECT ${MEMBER_COLUMNS} ${MEMBER_FROM}
          WHERE m.parent_member_id = ?
          ORDER BY m.id ASC`,
    args: [user.id],
  });
  const dependents = buildMemberList(result.rows);

  res.json({
    total_household: user.total_household,
    created_dependents_count: dependents.length,
    remaining_dependent_slots: user.remaining_dependent_slots,
    can_manage_household: user.can_manage_household,
    dependents,
  });
});

router.post("/household/children", requireAuth, async (req, res) => {
  const user = req.user;

  if (!user.can_manage_household) {
    return res.status(403).json({ error: "Child accounts cannot create sub-accounts." });
  }
  if (user.remaining_dependent_slots <= 0) {
    return res.status(400).json({
      error: `You have reached your household limit (${user.total_household} total household members).`,
    });
  }

  try {
    const {
      firstname,
      lastname,
      middlename = "",
      birthdate,
      gender,
      nationality,
      username,
      password,
      bio = "",
      avatar_color = "#9333ea",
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
    if (!firstname || !birthdate || !gender) {
      return res
        .status(400)
        .json({ error: "Please fill in child first name, birthdate, and gender." });
    }

    const safeColor = /^#[0-9a-fA-F]{6}$/.test(avatar_color || "")
      ? avatar_color
      : "#9333ea";

    const insert = await db.execute({
      sql: `INSERT INTO members
            (username, password_hash, lastname, firstname, middlename, birthdate, gender, nationality, block_no, lot_no, total_household, user_type, parent_member_id, is_delinquent, bio, avatar_color, avatar_url, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'child', ?, ?, ?, ?, '', ?)
            RETURNING id`,
      args: [
        cleanUsername,
        hashPassword(String(password)),
        String(lastname || user.lastname).trim(),
        String(firstname).trim(),
        String(middlename).trim(),
        String(birthdate),
        String(gender).trim(),
        String(nationality || user.nationality).trim(),
        String(user.block_no),
        String(user.lot_no),
        user.id,
        user.is_delinquent ? 1 : 0,
        String(bio || `Child of ${user.firstname} ${user.lastname}`).slice(0, 240),
        safeColor,
        Date.now(),
      ],
    });

    const childId = Number(insert.rows[0]?.id);
    res.status(201).json({
      message: "Child account created under your household.",
      user: await getMemberById(user.id),
      child: childId ? await getMemberById(childId) : null,
    });
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "Username already exists." });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to create child account." });
  }
});

export default router;
