import express from "express";
import crypto from "node:crypto";
import serverless from "serverless-http";
import { createClient } from "@libsql/client/web";

const app = express();
const COOKIE_NAME = "sid";

const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

let dbReadyPromise = null;

function calculateAge(birthdateStr) {
  if (!birthdateStr) return null;
  const dob = new Date(birthdateStr);
  if (Number.isNaN(dob.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
    age--;
  }
  return age >= 0 ? age : 0;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, originalHex] = String(storedHash).split(":");
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, "hex");
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function isValidAvatarDataUrl(val) {
  if (!val) return true;
  if (typeof val !== "string") return false;
  if (val.length > 350000) return false; // ~260KB max data URL
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
}

async function runStep(label, sql, args = []) {
  try {
    return await db.execute({ sql, args });
  } catch (err) {
    console.error(`DB step failed [${label}]:`, err);
    throw err;
  }
}

function ensureDb() {
  if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
    return Promise.reject(
      new Error("Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN.")
    );
  }

  if (!dbReadyPromise) {
    dbReadyPromise = (async () => {
      await runStep(
        "create_members",
        `CREATE TABLE IF NOT EXISTS members (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          lastname TEXT NOT NULL,
          firstname TEXT NOT NULL,
          middlename TEXT DEFAULT '',
          birthdate TEXT NOT NULL,
          gender TEXT NOT NULL,
          nationality TEXT NOT NULL,
          block_no TEXT NOT NULL,
          lot_no TEXT NOT NULL,
          total_household INTEGER NOT NULL DEFAULT 1,
          user_type TEXT NOT NULL DEFAULT 'member',
          bio TEXT DEFAULT '',
          avatar_color TEXT DEFAULT '#2563eb',
          avatar_url TEXT DEFAULT '',
          created_at INTEGER NOT NULL
        )`
      );

      // Safe migration if members existed before avatar_url was added
      try {
        await db.execute(
          "ALTER TABLE members ADD COLUMN avatar_url TEXT DEFAULT ''"
        );
      } catch {
        // Column already exists
      }

      await runStep(
        "create_sessions",
        `CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          FOREIGN KEY (user_id) REFERENCES members(id) ON DELETE CASCADE
        )`
      );

      await runStep(
        "create_wall_posts",
        `CREATE TABLE IF NOT EXISTS wall_posts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          author_id INTEGER NOT NULL,
          content TEXT NOT NULL,
          is_anonymous INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (author_id) REFERENCES members(id) ON DELETE CASCADE
        )`
      );

      await runStep(
        "create_direct_messages",
        `CREATE TABLE IF NOT EXISTS direct_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sender_id INTEGER NOT NULL,
          recipient_id INTEGER NOT NULL,
          body TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (sender_id) REFERENCES members(id) ON DELETE CASCADE,
          FOREIGN KEY (recipient_id) REFERENCES members(id) ON DELETE CASCADE
        )`
      );

      await runStep(
        "create_monthly_dues",
        `CREATE TABLE IF NOT EXISTS monthly_dues (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          member_id INTEGER NOT NULL,
          billing_month TEXT NOT NULL,
          amount REAL NOT NULL,
          status TEXT NOT NULL DEFAULT 'Unpaid',
          paid_date TEXT DEFAULT '',
          notes TEXT DEFAULT '',
          created_at INTEGER NOT NULL,
          FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE
        )`
      );

      await runStep(
        "create_community_rules",
        `CREATE TABLE IF NOT EXISTS community_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )`
      );

      const existingAdmin = await runStep(
        "check_superadmin",
        "SELECT id FROM members WHERE user_type = 'superadmin' LIMIT 1"
      );

      if (existingAdmin.rows.length === 0) {
        const adminUser = (process.env.ADMIN_USERNAME || "superadmin")
          .trim()
          .toLowerCase();
        const adminPass = process.env.ADMIN_PASSWORD || "Admin12345!";
        await runStep(
          "seed_superadmin",
          `INSERT INTO members
           (username, password_hash, lastname, firstname, middlename, birthdate, gender, nationality, block_no, lot_no, total_household, user_type, bio, avatar_color, avatar_url, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'superadmin', ?, '#0f172a', '', ?)`,
          [
            adminUser,
            hashPassword(adminPass),
            "Administrator",
            "Community",
            "",
            "1990-01-01",
            "Prefer not to say",
            "Filipino",
            "Admin",
            "HQ",
            1,
            "Community Superadmin",
            Date.now(),
          ]
        );
      }

      const rulesCount = await runStep(
        "check_rules",
        "SELECT COUNT(*) as c FROM community_rules"
      );

      if (Number(rulesCount.rows[0].c) === 0) {
        const defaultRules = [
          [
            "1. Quiet Hours & Respect",
            "Please observe community quiet hours from 10:00 PM to 6:00 AM daily. Keep noise at considerate levels.",
            Date.now(),
          ],
          [
            "2. Monthly Association Dues",
            "Monthly dues are settled on or before the 15th of each month to fund security, lighting, and garbage collection.",
            Date.now(),
          ],
          [
            "3. Parking & Common Areas",
            "Park vehicles strictly within your designated Block & Lot frontage and keep road lanes clear for emergency access.",
            Date.now(),
          ],
        ];
        for (const args of defaultRules) {
          await runStep(
            "seed_rule",
            "INSERT INTO community_rules (title, description, updated_at) VALUES (?, ?, ?)",
            args
          );
        }
      }
    })().catch((err) => {
      dbReadyPromise = null;
      throw err;
    });
  }

  return dbReadyPromise;
}

function parseCookies(req) {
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

function formatMember(row) {
  return {
    id: Number(row.id),
    username: String(row.username),
    lastname: String(row.lastname),
    firstname: String(row.firstname),
    middlename: String(row.middlename || ""),
    birthdate: String(row.birthdate),
    age: calculateAge(String(row.birthdate)),
    gender: String(row.gender),
    nationality: String(row.nationality),
    block_no: String(row.block_no),
    lot_no: String(row.lot_no),
    total_household: Number(row.total_household),
    user_type: String(row.user_type),
    bio: String(row.bio || ""),
    avatar_color: String(row.avatar_color || "#2563eb"),
    avatar_url: String(row.avatar_url || ""),
  };
}

async function getAuthenticatedUser(req) {
  await ensureDb();
  const sid = parseCookies(req)[COOKIE_NAME];
  if (!sid) return null;

  const result = await db.execute({
    sql: `SELECT m.*, s.expires_at
          FROM sessions s
          JOIN members m ON m.id = s.user_id
          WHERE s.id = ?`,
    args: [sid],
  });

  const row = result.rows[0];
  if (!row) return null;

  if (Number(row.expires_at) <= Date.now()) {
    await db.execute({ sql: "DELETE FROM sessions WHERE id = ?", args: [sid] });
    return null;
  }

  return formatMember(row);
}

app.use(express.json({ limit: "1mb" }));

app.use(async (req, res, next) => {
  try {
    await ensureDb();
    next();
  } catch (err) {
    console.error("DB init error:", err);
    res
      .status(500)
      .json({ error: "Database connection/configuration error." });
  }
});

// --- AUTH ---
app.post("/api/login", async (req, res) => {
  try {
    await ensureDb();
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    const result = await db.execute({
      sql: "SELECT * FROM members WHERE username = ?",
      args: [username],
    });

    const userRow = result.rows[0];
    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: "Invalid username or password." });
    }

    const userId = Number(userRow.id);
    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(500).json({ error: "Invalid member record ID." });
    }

    const sessionId = crypto.randomBytes(32).toString("hex");
    const expiresAt = Date.now() + 1000 * 60 * 60 * 24 * 7;

    await db.execute({
      sql: "INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
      args: [sessionId, userId, expiresAt],
    });

    const isHttps = req.headers["x-forwarded-proto"] === "https";
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=${encodeURIComponent(sessionId)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${isHttps ? "; Secure" : ""}`
    );

    res.json({ user: formatMember(userRow) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Login failed." });
  }
});

app.get("/api/me", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return res.status(401).json({ error: "Not logged in." });
    res.json({ user });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to check session." });
  }
});

app.post("/api/logout", async (req, res) => {
  try {
    await ensureDb();
    const sid = parseCookies(req)[COOKIE_NAME];
    if (sid) {
      await db.execute({ sql: "DELETE FROM sessions WHERE id = ?", args: [sid] });
    }
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
    );
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Logout failed." });
  }
});

// --- PROFILE CUSTOMIZATION (Any Logged-in Member) ---
app.put("/api/profile", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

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
    return res
      .status(400)
      .json({ error: "Invalid or oversized profile picture." });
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

  const updated = await db.execute({
    sql: "SELECT * FROM members WHERE id = ?",
    args: [user.id],
  });
  res.json({ user: formatMember(updated.rows[0]) });
});

// --- SUPERADMIN: CREATE & LIST MEMBERS ---
app.get("/api/members", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const result = await db.execute(
    "SELECT * FROM members ORDER BY block_no ASC, lot_no ASC, lastname ASC"
  );
  res.json({ members: result.rows.map(formatMember) });
});

app.post("/api/admin/members", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user || user.user_type !== "superadmin") {
    return res
      .status(403)
      .json({ error: "Only the Superadmin can create accounts." });
  }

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
      return res
        .status(400)
        .json({ error: "Password must be at least 8 characters." });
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
      return res
        .status(400)
        .json({ error: "Please fill in all required member fields." });
    }

    const safeType = user_type === "officer" ? "officer" : "member";

    await db.execute({
      sql: `INSERT INTO members
            (username, password_hash, lastname, firstname, middlename, birthdate, gender, nationality, block_no, lot_no, total_household, user_type, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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

// --- COMMUNITY WALL (Named or Anonymous) ---
app.get("/api/wall", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const result = await db.execute(`
    SELECT w.id, w.content, w.is_anonymous, w.created_at, w.author_id,
           m.firstname, m.lastname, m.block_no, m.lot_no, m.avatar_color, m.avatar_url
    FROM wall_posts w
    JOIN members m ON m.id = w.author_id
    ORDER BY w.created_at DESC
    LIMIT 100
  `);

  const posts = result.rows.map((r) => {
    const anon = Number(r.is_anonymous) === 1;
    const isOwner = Number(r.author_id) === user.id;
    const isSuperadmin = user.user_type === "superadmin";
    return {
      id: Number(r.id),
      content: String(r.content),
      is_anonymous: anon,
      created_at: Number(r.created_at),
      author_name: anon
        ? "Anonymous Neighbor"
        : `${r.firstname} ${r.lastname}`,
      author_unit: anon ? "Hidden Unit" : `Blk ${r.block_no} Lot ${r.lot_no}`,
      avatar_color: anon ? "#64748b" : String(r.avatar_color || "#2563eb"),
      avatar_url: anon ? "" : String(r.avatar_url || ""),
      can_delete: isSuperadmin || isOwner,
    };
  });

  res.json({ posts });
});

app.post("/api/wall", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const content = String(req.body?.content || "").trim();
  const isAnonymous = req.body?.is_anonymous ? 1 : 0;

  if (!content || content.length > 1000) {
    return res
      .status(400)
      .json({ error: "Message must be between 1 and 1000 characters." });
  }

  await db.execute({
    sql: "INSERT INTO wall_posts (author_id, content, is_anonymous, created_at) VALUES (?, ?, ?, ?)",
    args: [user.id, content, isAnonymous, Date.now()],
  });

  res.status(201).json({ ok: true });
});

app.delete("/api/wall/:id", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: "Invalid post ID." });
  }

  const existing = await db.execute({
    sql: "SELECT id, author_id FROM wall_posts WHERE id = ?",
    args: [postId],
  });

  const post = existing.rows[0];
  if (!post) {
    return res.status(404).json({ error: "Post not found." });
  }

  const isOwner = Number(post.author_id) === user.id;
  const isSuperadmin = user.user_type === "superadmin";
  if (!isSuperadmin && !isOwner) {
    return res
      .status(403)
      .json({ error: "Only the superadmin or post owner can delete this post." });
  }

  await db.execute({
    sql: "DELETE FROM wall_posts WHERE id = ?",
    args: [postId],
  });

  res.json({ ok: true });
});

// --- DIRECT MESSAGES BETWEEN MEMBERS ---
app.get("/api/messages/:otherId", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const otherId = Number(req.params.otherId);
  const result = await db.execute({
    sql: `SELECT id, sender_id, recipient_id, body, created_at
          FROM direct_messages
          WHERE (sender_id = ? AND recipient_id = ?)
             OR (sender_id = ? AND recipient_id = ?)
          ORDER BY created_at ASC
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

app.post("/api/messages", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const recipientId = Number(req.body?.recipient_id);
  const body = String(req.body?.body || "").trim();

  if (!recipientId || recipientId === user.id || !body) {
    return res
      .status(400)
      .json({ error: "Invalid recipient or empty message." });
  }

  await db.execute({
    sql: "INSERT INTO direct_messages (sender_id, recipient_id, body, created_at) VALUES (?, ?, ?, ?)",
    args: [user.id, recipientId, body.slice(0, 1000), Date.now()],
  });

  res.status(201).json({ ok: true });
});

// --- MONTHLY DUES / PAYMENTS ---
app.get("/api/dues", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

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

app.post("/api/admin/dues", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user || user.user_type !== "superadmin") {
    return res.status(403).json({ error: "Superadmin only." });
  }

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

app.patch("/api/admin/dues/:id", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user || user.user_type !== "superadmin") {
    return res.status(403).json({ error: "Superadmin only." });
  }

  const id = Number(req.params.id);
  const status = req.body?.status === "Paid" ? "Paid" : "Unpaid";
  const paidDate = status === "Paid" ? new Date().toISOString().slice(0, 10) : "";

  await db.execute({
    sql: "UPDATE monthly_dues SET status = ?, paid_date = ? WHERE id = ?",
    args: [status, paidDate, id],
  });

  res.json({ ok: true });
});

// --- COMMUNITY RULES ---
app.get("/api/rules", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const result = await db.execute("SELECT * FROM community_rules ORDER BY id ASC");
  res.json({ rules: result.rows });
});

app.post("/api/admin/rules", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user || user.user_type !== "superadmin") {
    return res.status(403).json({ error: "Superadmin only." });
  }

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

export const handler = serverless(app);