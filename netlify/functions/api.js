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

function ensureDb() {
  if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
    return Promise.reject(
      new Error("Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN environment variables.")
    );
  }

  if (!dbReadyPromise) {
    dbReadyPromise = db
      .batch(
        [
          `CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at INTEGER NOT NULL
          )`,
          `CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            expires_at INTEGER NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
          )`,
        ],
        "write"
      )
      .catch((err) => {
        dbReadyPromise = null;
        throw err;
      });
  }

  return dbReadyPromise;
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

async function getAuthenticatedUser(req) {
  const cookies = parseCookies(req);
  const sid = cookies[COOKIE_NAME];
  if (!sid) return null;

  const result = await db.execute({
    sql: `SELECT u.id, u.username, s.expires_at
          FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.id = ?`,
    args: [sid],
  });

  const row = result.rows[0];
  if (!row) return null;

  if (Number(row.expires_at) <= Date.now()) {
    await db.execute({ sql: "DELETE FROM sessions WHERE id = ?", args: [sid] });
    return null;
  }

  return { id: Number(row.id), username: String(row.username) };
}

app.use(express.json());

// Ensure DB tables exist before handling /api routes
app.use(async (req, res, next) => {
  try {
    await ensureDb();
    next();
  } catch (err) {
    console.error("DB init error:", err);
    res.status(500).json({ error: "Database configuration error." });
  }
});

// Register new user
app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      return res.status(400).json({
        error: "Username must be 3–24 characters (letters, numbers, underscores).",
      });
    }
    if (password.length < 8) {
      return res.status(400).json({
        error: "Password must be at least 8 characters long.",
      });
    }

    const passwordHash = hashPassword(password);
    await db.execute({
      sql: "INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)",
      args: [username, passwordHash, Date.now()],
    });

    res.status(201).json({ message: "Account created! You can now log in." });
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({ error: "Username is already taken." });
    }
    console.error("Register error:", err);
    res.status(500).json({ error: "Server error during registration." });
  }
});

// Log in
app.post("/api/login", async (req, res) => {
  try {
    const username = String(req.body?.username || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    const result = await db.execute({
      sql: "SELECT id, username, password_hash FROM users WHERE username = ?",
      args: [username],
    });

    const user = result.rows[0];
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: "Invalid username or password." });
    }

    const sessionId = crypto.randomBytes(32).toString("hex");
    const expiresAt = Date.now() + 1000 * 60 * 60 * 24 * 7; // 7 days

    await db.execute({
      sql: "INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
      args: [sessionId, Number(user.id), expiresAt],
    });

    const isHttps =
      req.headers["x-forwarded-proto"] === "https" || process.env.NODE_ENV === "production";
    const secureFlag = isHttps ? "; Secure" : "";

    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=${encodeURIComponent(sessionId)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${secureFlag}`
    );

    res.json({
      message: "Logged in successfully.",
      user: { id: Number(user.id), username: String(user.username) },
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: "Server error during login." });
  }
});

// Check active session
app.get("/api/me", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ error: "Not authenticated." });
    }
    res.json({ user });
  } catch (err) {
    console.error("Auth check error:", err);
    res.status(500).json({ error: "Server error checking session." });
  }
});

// Log out
app.post("/api/logout", async (req, res) => {
  try {
    const cookies = parseCookies(req);
    const sid = cookies[COOKIE_NAME];
    if (sid) {
      await db.execute({ sql: "DELETE FROM sessions WHERE id = ?", args: [sid] });
    }
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
    );
    res.json({ message: "Logged out." });
  } catch (err) {
    console.error("Logout error:", err);
    res.status(500).json({ error: "Server error during logout." });
  }
});

export const handler = serverless(app);