// Auth routes: login / me / logout.
import crypto from "node:crypto";
import { db } from "../db.js";
import { createRouter } from "../router.js";
import { verifyPassword } from "../passwords.js";
import {
  MEMBER_COLUMNS,
  MEMBER_FROM,
  formatMemberRow,
} from "../members.js";
import {
  COOKIE_NAME,
  SESSION_TTL_MS,
  clearSessionCookie,
  parseCookies,
  requireAuth,
  setSessionCookie,
} from "../auth.js";

const router = createRouter();

router.post("/login", async (req, res) => {
  try {
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    const result = await db.execute({
      sql: `SELECT ${MEMBER_COLUMNS} ${MEMBER_FROM} WHERE m.username = ? LIMIT 1`,
      args: [username],
    });
    const row = result.rows[0];

    if (!row || !verifyPassword(password, row.password_hash)) {
      return res.status(401).json({ error: "Invalid username or password." });
    }

    const userId = Number(row.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(500).json({ error: "Invalid member record ID." });
    }

    const sessionId = crypto.randomBytes(32).toString("hex");
    await db.execute({
      sql: "INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
      args: [sessionId, userId, Date.now() + SESSION_TTL_MS],
    });

    const isHttps = req.headers["x-forwarded-proto"] === "https";
    setSessionCookie(res, sessionId, isHttps);

    res.json({ user: formatMemberRow(row) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Login failed." });
  }
});

router.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

router.post("/logout", async (req, res) => {
  try {
    const sid = parseCookies(req)[COOKIE_NAME];
    if (sid) {
      await db.execute({ sql: "DELETE FROM sessions WHERE id = ?", args: [sid] });
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Logout failed." });
  }
});

export default router;
