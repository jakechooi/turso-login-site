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
  if (val.length > 350000) return false;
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
          parent_member_id INTEGER DEFAULT NULL,
          is_delinquent INTEGER NOT NULL DEFAULT 0,
          bio TEXT DEFAULT '',
          avatar_color TEXT DEFAULT '#7e22ce',
          avatar_url TEXT DEFAULT '',
          created_at INTEGER NOT NULL
        )`
      );

      for (const alterSql of [
        "ALTER TABLE members ADD COLUMN avatar_url TEXT DEFAULT ''",
        "ALTER TABLE members ADD COLUMN parent_member_id INTEGER DEFAULT NULL",
        "ALTER TABLE members ADD COLUMN is_delinquent INTEGER NOT NULL DEFAULT 0",
      ]) {
        try {
          await db.execute(alterSql);
        } catch {
          // Column already exists
        }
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
        "create_wall_hearts",
        `CREATE TABLE IF NOT EXISTS wall_hearts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          post_id INTEGER NOT NULL,
          user_id INTEGER NOT NULL,
          created_at INTEGER NOT NULL,
          UNIQUE(post_id, user_id),
          FOREIGN KEY (post_id) REFERENCES wall_posts(id) ON DELETE CASCADE,
          FOREIGN KEY (user_id) REFERENCES members(id) ON DELETE CASCADE
        )`
      );

      await runStep(
        "create_wall_comments",
        `CREATE TABLE IF NOT EXISTS wall_comments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          post_id INTEGER NOT NULL,
          author_id INTEGER NOT NULL,
          content TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          FOREIGN KEY (post_id) REFERENCES wall_posts(id) ON DELETE CASCADE,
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

      await runStep(
        "create_amenities",
        `CREATE TABLE IF NOT EXISTS amenities (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'Facility',
          schedule TEXT DEFAULT '6:00 AM - 9:00 PM',
          notes TEXT DEFAULT '',
          is_available INTEGER NOT NULL DEFAULT 1,
          last_used_by TEXT DEFAULT '',
          last_used_at INTEGER DEFAULT NULL,
          created_at INTEGER NOT NULL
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
           (username, password_hash, lastname, firstname, middlename, birthdate, gender, nationality, block_no, lot_no, total_household, user_type, parent_member_id, is_delinquent, bio, avatar_color, avatar_url, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'superadmin', NULL, 0, ?, '#09090b', '', ?)`,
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
            "Sun Communities 1 HOA Superadmin",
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

      const amenitiesCount = await runStep(
        "check_amenities",
        "SELECT COUNT(*) as c FROM amenities"
      );

      if (Number(amenitiesCount.rows[0].c) === 0) {
        const defaultAmenities = [
          [
            "Covered Basketball Court",
            "Court",
            "6:00 AM - 10:00 PM",
            "Open for resident basketball & recreational games.",
            1,
            Date.now(),
          ],
          [
            "Community Swimming Pool",
            "Pool",
            "7:00 AM - 8:00 PM",
            "Proper swimwear required; shower before entering.",
            1,
            Date.now(),
          ],
          [
            "Children's Playground",
            "Playground",
            "6:00 AM - 7:30 PM",
            "Adult supervision recommended for young kids.",
            1,
            Date.now(),
          ],
        ];
        for (const args of defaultAmenities) {
          await runStep(
            "seed_amenity",
            "INSERT INTO amenities (name, category, schedule, notes, is_available, created_at) VALUES (?, ?, ?, ?, ?, ?)",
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

function buildMemberList(rows) {
  const byId = new Map();
  for (const r of rows) {
    byId.set(Number(r.id), r);
  }

  const childCountByParent = new Map();
  for (const r of rows) {
    const pid = r.parent_member_id ? Number(r.parent_member_id) : null;
    if (pid) {
      childCountByParent.set(pid, (childCountByParent.get(pid) || 0) + 1);
    }
  }

  return rows.map((row) => {
    const id = Number(row.id);
    const parentId = row.parent_member_id ? Number(row.parent_member_id) : null;
    const parentRow = parentId ? byId.get(parentId) : null;
    const isChild = row.user_type === "child" || Boolean(parentId);
    const totalHousehold = Math.max(1, Number(row.total_household) || 1);
    const createdDependents = childCountByParent.get(id) || 0;
    const maxAdditionalDependents = isChild
      ? 0
      : Math.max(0, totalHousehold - 1);

    const ownDelinquent = Number(row.is_delinquent) === 1;
    const parentDelinquent =
      parentRow && Number(parentRow.is_delinquent) === 1;
    const isDelinquent = Boolean(ownDelinquent || parentDelinquent);

    return {
      id,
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
      total_household: totalHousehold,
      user_type: String(row.user_type),
      is_child: isChild,
      parent_member_id: parentId,
      parent_name: parentRow
        ? `${parentRow.firstname} ${parentRow.lastname}`
        : "",
      child_badge: isChild && parentRow
        ? `Child of ${parentRow.firstname} ${parentRow.lastname}`
        : isChild
          ? "Household Child"
          : "",
      is_delinquent: isDelinquent,
      delinquent_reason: !isDelinquent
        ? ""
        : isChild && parentDelinquent && parentRow
          ? `Delinquent (Household under ${parentRow.firstname} ${parentRow.lastname})`
          : "Delinquent",
      can_view_dues: !isChild,
      can_manage_household: !isChild,
      can_use_amenities: !isDelinquent,
      created_dependents_count: createdDependents,
      remaining_dependent_slots: Math.max(
        0,
        maxAdditionalDependents - createdDependents
      ),
      bio: String(row.bio || ""),
      avatar_color: String(row.avatar_color || "#7e22ce"),
      avatar_url: String(row.avatar_url || ""),
    };
  });
}

async function getAuthenticatedUser(req) {
  await ensureDb();
  const sid = parseCookies(req)[COOKIE_NAME];
  if (!sid) return null;

  const sessRes = await db.execute({
    sql: `SELECT m.*, s.expires_at
          FROM sessions s
          JOIN members m ON m.id = s.user_id
          WHERE s.id = ?`,
    args: [sid],
  });

  const row = sessRes.rows[0];
  if (!row) return null;

  if (Number(row.expires_at) <= Date.now()) {
    await db.execute({ sql: "DELETE FROM sessions WHERE id = ?", args: [sid] });
    return null;
  }

  const allRowsRes = await db.execute("SELECT * FROM members");
  const formattedList = buildMemberList(allRowsRes.rows);
  return formattedList.find((m) => m.id === Number(row.id)) || null;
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

    const allRowsRes = await db.execute("SELECT * FROM members");
    const formattedUser = buildMemberList(allRowsRes.rows).find(
      (m) => m.id === userId
    );
    res.json({ user: formattedUser });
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

  const updatedUser = await getAuthenticatedUser(req);
  res.json({ user: updatedUser });
});

// --- HOUSEHOLD CHILD / DEPENDENT ACCOUNTS ---
app.get("/api/my-household", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const result = await db.execute({
    sql: "SELECT * FROM members WHERE parent_member_id = ? ORDER BY id ASC",
    args: [user.id],
  });

  const dependents = buildMemberList(result.rows).map((child) => {
    const inheritedDelinquent = Boolean(user.is_delinquent || child.is_delinquent);
    return {
      ...child,
      is_delinquent: inheritedDelinquent,
      delinquent_reason: inheritedDelinquent
        ? `Delinquent (Household under ${user.firstname} ${user.lastname})`
        : "",
    };
  });

  res.json({
    total_household: user.total_household,
    created_dependents_count: dependents.length,
    remaining_dependent_slots: user.remaining_dependent_slots,
    can_manage_household: user.can_manage_household,
    dependents,
  });
});

app.post("/api/household/children", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  if (!user.can_manage_household) {
    return res
      .status(403)
      .json({ error: "Child accounts cannot create sub-accounts." });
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
      return res
        .status(400)
        .json({ error: "Password must be at least 8 characters." });
    }
    if (!firstname || !birthdate || !gender) {
      return res
        .status(400)
        .json({ error: "Please fill in child first name, birthdate, and gender." });
    }

    const safeColor = /^#[0-9a-fA-F]{6}$/.test(avatar_color || "")
      ? avatar_color
      : "#9333ea";

    await db.execute({
      sql: `INSERT INTO members
            (username, password_hash, lastname, firstname, middlename, birthdate, gender, nationality, block_no, lot_no, total_household, user_type, parent_member_id, is_delinquent, bio, avatar_color, avatar_url, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'child', ?, ?, ?, ?, '', ?)`,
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

    const refreshedUser = await getAuthenticatedUser(req);
    res.status(201).json({
      message: "Child account created under your household.",
      user: refreshedUser,
    });
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "Username already exists." });
    }
    console.error(err);
    res.status(500).json({ error: "Failed to create child account." });
  }
});

// --- SUPERADMIN: CREATE, LIST & DELINQUENCY CONTROL ---
app.get("/api/members", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const result = await db.execute(
    "SELECT * FROM members ORDER BY block_no ASC, lot_no ASC, lastname ASC"
  );
  res.json({ members: buildMemberList(result.rows) });
});

app.patch("/api/admin/members/:id/delinquent", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user || user.user_type !== "superadmin") {
    return res
      .status(403)
      .json({ error: "Only the Superadmin can update delinquency status." });
  }

  const memberId = Number(req.params.id);
  if (!Number.isInteger(memberId) || memberId <= 0) {
    return res.status(400).json({ error: "Invalid member ID." });
  }

  const existingRes = await db.execute({
    sql: "SELECT id, user_type FROM members WHERE id = ?",
    args: [memberId],
  });
  const target = existingRes.rows[0];
  if (!target) {
    return res.status(404).json({ error: "Member not found." });
  }
  if (target.user_type === "superadmin") {
    return res
      .status(400)
      .json({ error: "Superadmin account cannot be marked delinquent." });
  }

  const flag = req.body?.is_delinquent ? 1 : 0;
  await db.execute({
    sql: "UPDATE members SET is_delinquent = ? WHERE id = ?",
    args: [flag, memberId],
  });

  await db.execute({
    sql: "UPDATE members SET is_delinquent = ? WHERE parent_member_id = ?",
    args: [flag, memberId],
  });

  res.json({ ok: true, is_delinquent: Boolean(flag) });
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

// --- COMMUNITY WALL (Feed, Hearts & Comments) ---
app.get("/api/wall", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const allMembersRes = await db.execute("SELECT * FROM members");
  const memberMap = new Map(
    buildMemberList(allMembersRes.rows).map((m) => [m.id, m])
  );

  const [postsRes, heartsRes, commentsRes] = await Promise.all([
    db.execute(`
      SELECT w.id, w.content, w.is_anonymous, w.created_at, w.author_id
      FROM wall_posts w
      ORDER BY w.created_at DESC
      LIMIT 100
    `),
    db.execute("SELECT post_id, user_id FROM wall_hearts"),
    db.execute("SELECT post_id FROM wall_comments"),
  ]);

  const heartCountByPost = new Map();
  const heartedByMeSet = new Set();
  for (const h of heartsRes.rows) {
    const pid = Number(h.post_id);
    const uid = Number(h.user_id);
    heartCountByPost.set(pid, (heartCountByPost.get(pid) || 0) + 1);
    if (uid === user.id) heartedByMeSet.add(pid);
  }

  const commentCountByPost = new Map();
  for (const c of commentsRes.rows) {
    const pid = Number(c.post_id);
    commentCountByPost.set(pid, (commentCountByPost.get(pid) || 0) + 1);
  }

  const posts = postsRes.rows.map((r) => {
    const postId = Number(r.id);
    const anon = Number(r.is_anonymous) === 1;
    const authorId = Number(r.author_id);
    const author = memberMap.get(authorId);
    const isOwner = authorId === user.id;
    const isSuperadmin = user.user_type === "superadmin";

    return {
      id: postId,
      content: String(r.content),
      is_anonymous: anon,
      created_at: Number(r.created_at),
      author_name: anon
        ? "Anonymous Neighbor"
        : author
          ? `${author.firstname} ${author.lastname}`
          : "Community Member",
      author_unit: anon
        ? "Hidden Unit"
        : author
          ? `Blk ${author.block_no} Lot ${author.lot_no}`
          : "",
      child_badge: !anon && author?.is_child ? author.child_badge : "",
      is_delinquent: !anon && Boolean(author?.is_delinquent),
      avatar_color: anon
        ? "#52525b"
        : String(author?.avatar_color || "#7e22ce"),
      avatar_url: anon ? "" : String(author?.avatar_url || ""),
      heart_count: heartCountByPost.get(postId) || 0,
      hearted_by_me: heartedByMeSet.has(postId),
      comment_count: commentCountByPost.get(postId) || 0,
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

app.post("/api/wall/:id/react", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: "Invalid post ID." });
  }

  const existing = await db.execute({
    sql: "SELECT id FROM wall_hearts WHERE post_id = ? AND user_id = ?",
    args: [postId, user.id],
  });

  let hearted = false;
  if (existing.rows.length > 0) {
    await db.execute({
      sql: "DELETE FROM wall_hearts WHERE post_id = ? AND user_id = ?",
      args: [postId, user.id],
    });
    hearted = false;
  } else {
    await db.execute({
      sql: "INSERT INTO wall_hearts (post_id, user_id, created_at) VALUES (?, ?, ?)",
      args: [postId, user.id, Date.now()],
    });
    hearted = true;
  }

  const countRes = await db.execute({
    sql: "SELECT COUNT(*) as c FROM wall_hearts WHERE post_id = ?",
    args: [postId],
  });

  res.json({
    ok: true,
    hearted,
    heart_count: Number(countRes.rows[0]?.c || 0),
  });
});

app.get("/api/wall/:id/comments", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: "Invalid post ID." });
  }

  const allMembersRes = await db.execute("SELECT * FROM members");
  const memberMap = new Map(
    buildMemberList(allMembersRes.rows).map((m) => [m.id, m])
  );

  const commentsRes = await db.execute({
    sql: `SELECT id, post_id, author_id, content, created_at
          FROM wall_comments
          WHERE post_id = ?
          ORDER BY created_at ASC`,
    args: [postId],
  });

  const comments = commentsRes.rows.map((c) => {
    const authorId = Number(c.author_id);
    const author = memberMap.get(authorId);
    const isOwner = authorId === user.id;
    const isSuperadmin = user.user_type === "superadmin";

    return {
      id: Number(c.id),
      post_id: Number(c.post_id),
      content: String(c.content),
      created_at: Number(c.created_at),
      author_name: author
        ? `${author.firstname} ${author.lastname}`
        : "Community Member",
      author_unit: author ? `Blk ${author.block_no} Lot ${author.lot_no}` : "",
      child_badge: author?.is_child ? author.child_badge : "",
      is_delinquent: Boolean(author?.is_delinquent),
      avatar_color: String(author?.avatar_color || "#7e22ce"),
      avatar_url: String(author?.avatar_url || ""),
      can_delete: isSuperadmin || isOwner,
    };
  });

  res.json({ comments });
});

app.post("/api/wall/:id/comments", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const postId = Number(req.params.id);
  const content = String(req.body?.content || "").trim();

  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: "Invalid post ID." });
  }
  if (!content || content.length > 500) {
    return res
      .status(400)
      .json({ error: "Comment must be between 1 and 500 characters." });
  }

  const postRes = await db.execute({
    sql: "SELECT id FROM wall_posts WHERE id = ?",
    args: [postId],
  });
  if (postRes.rows.length === 0) {
    return res.status(404).json({ error: "Post not found." });
  }

  await db.execute({
    sql: "INSERT INTO wall_comments (post_id, author_id, content, created_at) VALUES (?, ?, ?, ?)",
    args: [postId, user.id, content, Date.now()],
  });

  res.status(201).json({ ok: true });
});

app.delete("/api/wall/comments/:commentId", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  const commentId = Number(req.params.commentId);
  if (!Number.isInteger(commentId) || commentId <= 0) {
    return res.status(400).json({ error: "Invalid comment ID." });
  }

  const existing = await db.execute({
    sql: "SELECT id, author_id FROM wall_comments WHERE id = ?",
    args: [commentId],
  });
  const comment = existing.rows[0];
  if (!comment) {
    return res.status(404).json({ error: "Comment not found." });
  }

  const isOwner = Number(comment.author_id) === user.id;
  const isSuperadmin = user.user_type === "superadmin";
  if (!isSuperadmin && !isOwner) {
    return res
      .status(403)
      .json({ error: "Only the superadmin or comment author can delete this." });
  }

  await db.execute({
    sql: "DELETE FROM wall_comments WHERE id = ?",
    args: [commentId],
  });

  res.json({ ok: true });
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

// --- MONTHLY DUES / PAYMENTS (Blocked for Child Accounts) ---
app.get("/api/dues", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });
  if (!user.can_view_dues) {
    return res
      .status(403)
      .json({ error: "Child accounts do not have access to monthly dues or payments." });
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

// --- AMENITIES / USABLES (Court, Pool, Playground) ---
app.get("/api/amenities", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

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

app.post("/api/admin/amenities", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user || user.user_type !== "superadmin") {
    return res.status(403).json({ error: "Superadmin only." });
  }

  const name = String(req.body?.name || "").trim();
  const category = String(req.body?.category || "Facility").trim();
  const schedule = String(req.body?.schedule || "6:00 AM - 9:00 PM").trim();
  const notes = String(req.body?.notes || "").trim();

  if (!name) {
    return res.status(400).json({ error: "Amenity name is required." });
  }

  await db.execute({
    sql: `INSERT INTO amenities (name, category, schedule, notes, is_available, created_at)
          VALUES (?, ?, ?, ?, 1, ?)`,
    args: [name, category, schedule, notes, Date.now()],
  });

  res.status(201).json({ ok: true });
});

app.patch("/api/admin/amenities/:id/toggle", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user || user.user_type !== "superadmin") {
    return res.status(403).json({ error: "Superadmin only." });
  }

  const id = Number(req.params.id);
  const nextAvail = req.body?.is_available ? 1 : 0;

  await db.execute({
    sql: "UPDATE amenities SET is_available = ? WHERE id = ?",
    args: [nextAvail, id],
  });

  res.json({ ok: true });
});

app.post("/api/amenities/:id/use", async (req, res) => {
  const user = await getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ error: "Unauthorized." });

  if (user.is_delinquent || !user.can_use_amenities) {
    return res.status(403).json({
      error:
        "Access denied: Delinquent accounts (and children under delinquent households) cannot use community amenities.",
    });
  }

  const id = Number(req.params.id);
  const amenityRes = await db.execute({
    sql: "SELECT * FROM amenities WHERE id = ?",
    args: [id],
  });
  const amenity = amenityRes.rows[0];
  if (!amenity) {
    return res.status(404).json({ error: "Amenity not found." });
  }
  if (Number(amenity.is_available) !== 1) {
    return res
      .status(400)
      .json({ error: "This amenity is currently unavailable." });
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

export const handler = serverless(app);