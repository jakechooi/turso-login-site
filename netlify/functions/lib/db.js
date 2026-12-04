// ---------------------------------------------------------------------------
// Database connection + one-time schema bootstrap.
// Keeping this in its own module makes the routes easier to scan.
// ---------------------------------------------------------------------------
import { createClient } from "@libsql/client/web";
import { hashPassword } from "./passwords.js";

export const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

let dbReadyPromise = null;

export async function runStep(label, sql, args = []) {
  try {
    return await db.execute({ sql, args });
  } catch (err) {
    console.error(`DB step failed [${label}]:`, err);
    throw err;
  }
}

// Indexes are created once and are the single biggest win for read speed.
// Without them every heart/comment count scanned the entire table.
const INDEXES = [
  ["idx_members_parent", "CREATE INDEX IF NOT EXISTS idx_members_parent ON members(parent_member_id)"],
  ["idx_sessions_user", "CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)"],
  ["idx_wall_posts_created", "CREATE INDEX IF NOT EXISTS idx_wall_posts_created ON wall_posts(created_at DESC)"],
  ["idx_wall_posts_author", "CREATE INDEX IF NOT EXISTS idx_wall_posts_author ON wall_posts(author_id)"],
  ["idx_wall_hearts_post", "CREATE INDEX IF NOT EXISTS idx_wall_hearts_post ON wall_hearts(post_id)"],
  ["idx_wall_hearts_user", "CREATE INDEX IF NOT EXISTS idx_wall_hearts_user ON wall_hearts(user_id)"],
  ["idx_wall_comments_post", "CREATE INDEX IF NOT EXISTS idx_wall_comments_post ON wall_comments(post_id, created_at)"],
  ["idx_dm_pair", "CREATE INDEX IF NOT EXISTS idx_dm_pair ON direct_messages(sender_id, recipient_id, created_at)"],
  ["idx_dues_member", "CREATE INDEX IF NOT EXISTS idx_dues_member ON monthly_dues(member_id, created_at DESC)"],
  ["idx_dues_created", "CREATE INDEX IF NOT EXISTS idx_dues_created ON monthly_dues(created_at DESC)"],
];

async function seedAdmin() {
  const existingAdmin = await runStep(
    "check_superadmin",
    "SELECT id FROM members WHERE user_type = 'superadmin' LIMIT 1"
  );
  if (existingAdmin.rows.length > 0) return;

  const adminUser = (process.env.ADMIN_USERNAME || "superadmin").trim().toLowerCase();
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

async function seedRules() {
  const count = await runStep("check_rules", "SELECT COUNT(*) as c FROM community_rules");
  if (Number(count.rows[0].c) !== 0) return;

  const defaults = [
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
  for (const args of defaults) {
    await runStep(
      "seed_rule",
      "INSERT INTO community_rules (title, description, updated_at) VALUES (?, ?, ?)",
      args
    );
  }
}

async function seedAmenities() {
  const count = await runStep("check_amenities", "SELECT COUNT(*) as c FROM amenities");
  if (Number(count.rows[0].c) !== 0) return;

  const defaults = [
    ["Covered Basketball Court", "Court", "6:00 AM - 10:00 PM", "Open for resident basketball & recreational games.", 1, Date.now()],
    ["Community Swimming Pool", "Pool", "7:00 AM - 8:00 PM", "Proper swimwear required; shower before entering.", 1, Date.now()],
    ["Children's Playground", "Playground", "6:00 AM - 7:30 PM", "Adult supervision recommended for young kids.", 1, Date.now()],
  ];
  for (const args of defaults) {
    await runStep(
      "seed_amenity",
      "INSERT INTO amenities (name, category, schedule, notes, is_available, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      args
    );
  }
}

export function ensureDb() {
  if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
    return Promise.reject(new Error("Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN."));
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

      // Legacy databases may be missing newer columns.
      for (const alterSql of [
        "ALTER TABLE members ADD COLUMN avatar_url TEXT DEFAULT ''",
        "ALTER TABLE members ADD COLUMN parent_member_id INTEGER DEFAULT NULL",
        "ALTER TABLE members ADD COLUMN is_delinquent INTEGER NOT NULL DEFAULT 0",
      ]) {
        try {
          await db.execute(alterSql);
        } catch {
          // Column already exists.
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

      for (const [label, sql] of INDEXES) {
        await runStep(label, sql);
      }

      await seedAdmin();
      await seedRules();
      await seedAmenities();
    })().catch((err) => {
      dbReadyPromise = null;
      throw err;
    });
  }

  return dbReadyPromise;
}
