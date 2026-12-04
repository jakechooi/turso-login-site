// Session cookie handling + auth guards.
import { db, ensureDb } from "./db.js";
import { formatMemberRow, MEMBER_COLUMNS } from "./members.js";

export const COOKIE_NAME = "sid";
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export function isValidAvatarDataUrl(val) {
  if (!val) return true;
  if (typeof val !== "string") return false;
  if (val.length > 350000) return false;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
}

export function parseCookies(req) {
  const header = req.headers.cookie || "";
  return Object.fromEntries(
    header
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const idx = part.indexOf("=");
        return idx === -1
          ? [part, ""]
          : [part.slice(0, idx), decodeURIComponent(part.slice(idx + 1))];
      })
  );
}

export function setSessionCookie(res, sessionId, isHttps) {
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=${encodeURIComponent(sessionId)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${isHttps ? "; Secure" : ""}`
  );
}

export function clearSessionCookie(res) {
  res.setHeader(
    "Set-Cookie",
    `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
  );
}

// Replaces the old "load every member on every request" behaviour with a
// single indexed lookup of the current session's member (plus their parent).
export async function getAuthenticatedUser(req) {
  await ensureDb();
  const sid = parseCookies(req)[COOKIE_NAME];
  if (!sid) return null;

  const sessRes = await db.execute({
    sql: `SELECT s.expires_at, ${MEMBER_COLUMNS}
          FROM sessions s
          JOIN members m ON m.id = s.user_id
          LEFT JOIN members p ON p.id = m.parent_member_id
          WHERE s.id = ?
          LIMIT 1`,
    args: [sid],
  });

  const row = sessRes.rows[0];
  if (!row) return null;

  if (Number(row.expires_at) <= Date.now()) {
    await db.execute({ sql: "DELETE FROM sessions WHERE id = ?", args: [sid] });
    return null;
  }

  return formatMemberRow(row);
}

export async function requireAuth(req, res, next) {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return res.status(401).json({ error: "Unauthorized." });
    req.user = user;
    next();
  } catch (err) {
    console.error("Auth error:", err);
    res.status(500).json({ error: "Failed to verify session." });
  }
}

export function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (!req.user || req.user.user_type !== "superadmin") {
      return res.status(403).json({ error: "Superadmin only." });
    }
    next();
  });
}
