// Netlify Function entry point.
// Route logic lives in ./lib/routes/* so each feature is easy to find.
import express from "express";
import serverless from "serverless-http";
import { ensureDb } from "./lib/db.js";
import authRoutes from "./lib/routes/auth.js";
import profileRoutes from "./lib/routes/profile.js";
import memberRoutes from "./lib/routes/members.js";
import wallRoutes from "./lib/routes/wall.js";
import messageRoutes from "./lib/routes/messages.js";
import duesRoutes from "./lib/routes/dues.js";
import ruleRoutes from "./lib/routes/rules.js";
import amenityRoutes from "./lib/routes/amenities.js";

const app = express();
app.disable("x-powered-by");

app.use(express.json({ limit: "1mb" }));

// Make sure schema/indexes exist once per cold start.
app.use(async (req, res, next) => {
  try {
    await ensureDb();
    next();
  } catch (err) {
    console.error("DB init error:", err);
    res.status(500).json({ error: "Database connection/configuration error." });
  }
});

app.use("/api", authRoutes);
app.use("/api", profileRoutes);
app.use("/api", memberRoutes);
app.use("/api", wallRoutes);
app.use("/api", messageRoutes);
app.use("/api", duesRoutes);
app.use("/api", ruleRoutes);
app.use("/api", amenityRoutes);

app.use("/api", (req, res) => {
  res.status(404).json({ error: "Endpoint not found." });
});

app.use((err, req, res, next) => {
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Invalid JSON body." });
  }
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Unexpected server error." });
});

export const handler = serverless(app);
