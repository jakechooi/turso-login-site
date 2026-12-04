// Community wall: feed, hearts, comments.
// Reads use SQL-side aggregation so the server stops downloading every heart
// and comment row just to count them.
import { db } from "../db.js";
import { createRouter } from "../router.js";
import { requireAuth } from "../auth.js";

const router = createRouter();

function authorBadge({ userType, parentFirst, parentLast, parentDelinquent }) {
  const isChild = userType === "child" || Boolean(parentFirst);
  const parentName = parentFirst ? `${parentFirst} ${parentLast}` : "";
  return {
    isChild,
    childBadge: isChild && parentName ? `Child of ${parentName}` : isChild ? "Household Child" : "",
    delinquent: Number(parentDelinquent) === 1,
  };
}

router.get("/wall", requireAuth, async (req, res) => {
  const user = req.user;

  const result = await db.execute({
    sql: `
      SELECT
        w.id, w.content, w.is_anonymous, w.created_at, w.author_id,
        m.firstname, m.lastname, m.block_no, m.lot_no,
        m.user_type AS author_user_type, m.parent_member_id,
        m.is_delinquent, m.avatar_color, m.avatar_url,
        p.firstname AS parent_firstname,
        p.lastname AS parent_lastname,
        p.is_delinquent AS parent_is_delinquent,
        (SELECT COUNT(*) FROM wall_hearts h WHERE h.post_id = w.id) AS heart_count,
        CASE WHEN EXISTS (
          SELECT 1 FROM wall_hearts h
          WHERE h.post_id = w.id AND h.user_id = ?
        ) THEN 1 ELSE 0 END AS hearted_by_me,
        (SELECT COUNT(*) FROM wall_comments c WHERE c.post_id = w.id) AS comment_count
      FROM wall_posts w
      JOIN members m ON m.id = w.author_id
      LEFT JOIN members p ON p.id = m.parent_member_id
      ORDER BY w.created_at DESC, w.id DESC
      LIMIT 100
    `,
    args: [user.id],
  });

  const posts = result.rows.map((r) => {
    const anon = Number(r.is_anonymous) === 1;
    const authorId = Number(r.author_id);
    const isOwner = authorId === user.id;
    const badge = authorBadge({
      userType: r.author_user_type,
      parentFirst: r.parent_firstname,
      parentLast: r.parent_lastname,
      parentDelinquent: r.parent_is_delinquent,
    });

    return {
      id: Number(r.id),
      content: String(r.content),
      is_anonymous: anon,
      created_at: Number(r.created_at),
      author_name: anon
        ? "Anonymous Neighbor"
        : `${r.firstname} ${r.lastname}`,
      author_unit: anon ? "Hidden Unit" : `Blk ${r.block_no} Lot ${r.lot_no}`,
      child_badge: !anon && badge.isChild ? badge.childBadge : "",
      is_delinquent: !anon && (Number(r.is_delinquent) === 1 || badge.delinquent),
      avatar_color: anon ? "#52525b" : String(r.avatar_color || "#7e22ce"),
      avatar_url: anon ? "" : String(r.avatar_url || ""),
      heart_count: Number(r.heart_count) || 0,
      hearted_by_me: Number(r.hearted_by_me) === 1,
      comment_count: Number(r.comment_count) || 0,
      can_delete: user.user_type === "superadmin" || isOwner,
    };
  });

  res.json({ posts });
});

router.post("/wall", requireAuth, async (req, res) => {
  const user = req.user;
  const content = String(req.body?.content || "").trim();
  const isAnonymous = req.body?.is_anonymous ? 1 : 0;

  if (!content || content.length > 1000) {
    return res
      .status(400)
      .json({ error: "Message must be between 1 and 1000 characters." });
  }

  const insert = await db.execute({
    sql: `INSERT INTO wall_posts (author_id, content, is_anonymous, created_at)
          VALUES (?, ?, ?, ?)
          RETURNING id, created_at`,
    args: [user.id, content, isAnonymous, Date.now()],
  });
  const created = insert.rows[0];

  res.status(201).json({
    post: {
      id: Number(created.id),
      content,
      is_anonymous: Boolean(isAnonymous),
      created_at: Number(created.created_at),
      author_name: isAnonymous ? "Anonymous Neighbor" : `${user.firstname} ${user.lastname}`,
      author_unit: isAnonymous ? "Hidden Unit" : `Blk ${user.block_no} Lot ${user.lot_no}`,
      child_badge: !isAnonymous && user.is_child ? user.child_badge : "",
      is_delinquent: !isAnonymous && user.is_delinquent,
      avatar_color: isAnonymous ? "#52525b" : user.avatar_color,
      avatar_url: isAnonymous ? "" : user.avatar_url,
      heart_count: 0,
      hearted_by_me: false,
      comment_count: 0,
      can_delete: true,
    },
  });
});

router.post("/wall/:id/react", requireAuth, async (req, res) => {
  const user = req.user;
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: "Invalid post ID." });
  }

  // One round-trip toggle: try to insert, and delete only when the insert
  // changed nothing (i.e. the heart already existed). changes() refers to the
  // previous statement in the same batch transaction.
  const results = await db.batch([
    {
      sql: `INSERT INTO wall_hearts (post_id, user_id, created_at)
            SELECT ?, ?, ?
            WHERE EXISTS (SELECT 1 FROM wall_posts WHERE id = ?)
            ON CONFLICT(post_id, user_id) DO NOTHING`,
      args: [postId, user.id, Date.now(), postId],
    },
    {
      sql: `DELETE FROM wall_hearts
            WHERE post_id = ? AND user_id = ? AND changes() = 0`,
      args: [postId, user.id],
    },
    {
      sql: "SELECT COUNT(*) AS c FROM wall_hearts WHERE post_id = ?",
      args: [postId],
    },
    {
      sql: "SELECT EXISTS(SELECT 1 FROM wall_hearts WHERE post_id = ? AND user_id = ?) AS hearted",
      args: [postId, user.id],
    },
  ]);

  res.json({
    ok: true,
    hearted: Number(results[3].rows[0]?.hearted) === 1,
    heart_count: Number(results[2].rows[0]?.c) || 0,
  });
});

router.get("/wall/:id/comments", requireAuth, async (req, res) => {
  const user = req.user;
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: "Invalid post ID." });
  }

  const result = await db.execute({
    sql: `
      SELECT
        c.id, c.post_id, c.author_id, c.content, c.created_at,
        m.firstname, m.lastname, m.block_no, m.lot_no,
        m.user_type AS author_user_type, m.parent_member_id,
        m.is_delinquent, m.avatar_color, m.avatar_url,
        p.firstname AS parent_firstname,
        p.lastname AS parent_lastname,
        p.is_delinquent AS parent_is_delinquent
      FROM wall_comments c
      JOIN members m ON m.id = c.author_id
      LEFT JOIN members p ON p.id = m.parent_member_id
      WHERE c.post_id = ?
      ORDER BY c.created_at ASC, c.id ASC
      LIMIT 500
    `,
    args: [postId],
  });

  const comments = result.rows.map((c) => {
    const badge = authorBadge({
      userType: c.author_user_type,
      parentFirst: c.parent_firstname,
      parentLast: c.parent_lastname,
      parentDelinquent: c.parent_is_delinquent,
    });
    return {
      id: Number(c.id),
      post_id: Number(c.post_id),
      content: String(c.content),
      created_at: Number(c.created_at),
      author_name: `${c.firstname} ${c.lastname}`,
      author_unit: `Blk ${c.block_no} Lot ${c.lot_no}`,
      child_badge: badge.isChild ? badge.childBadge : "",
      is_delinquent: Number(c.is_delinquent) === 1 || badge.delinquent,
      avatar_color: String(c.avatar_color || "#7e22ce"),
      avatar_url: String(c.avatar_url || ""),
      can_delete:
        user.user_type === "superadmin" || Number(c.author_id) === user.id,
    };
  });

  res.json({ comments });
});

router.post("/wall/:id/comments", requireAuth, async (req, res) => {
  const user = req.user;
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

  const insert = await db.execute({
    sql: `INSERT INTO wall_comments (post_id, author_id, content, created_at)
          VALUES (?, ?, ?, ?)
          RETURNING id, created_at`,
    args: [postId, user.id, content, Date.now()],
  });
  const created = insert.rows[0];

  res.status(201).json({
    comment: {
      id: Number(created.id),
      post_id: postId,
      content,
      created_at: Number(created.created_at),
      author_name: `${user.firstname} ${user.lastname}`,
      author_unit: `Blk ${user.block_no} Lot ${user.lot_no}`,
      child_badge: user.is_child ? user.child_badge : "",
      is_delinquent: user.is_delinquent,
      avatar_color: user.avatar_color,
      avatar_url: user.avatar_url,
      can_delete: true,
    },
  });
});

router.delete("/wall/comments/:commentId", requireAuth, async (req, res) => {
  const user = req.user;
  const commentId = Number(req.params.commentId);
  if (!Number.isInteger(commentId) || commentId <= 0) {
    return res.status(400).json({ error: "Invalid comment ID." });
  }

  const existing = await db.execute({
    sql: "SELECT id, author_id FROM wall_comments WHERE id = ?",
    args: [commentId],
  });
  const comment = existing.rows[0];
  if (!comment) return res.status(404).json({ error: "Comment not found." });

  const isOwner = Number(comment.author_id) === user.id;
  if (user.user_type !== "superadmin" && !isOwner) {
    return res
      .status(403)
      .json({ error: "Only the superadmin or comment author can delete this." });
  }

  await db.execute({ sql: "DELETE FROM wall_comments WHERE id = ?", args: [commentId] });
  res.json({ ok: true });
});

router.delete("/wall/:id", requireAuth, async (req, res) => {
  const user = req.user;
  const postId = Number(req.params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return res.status(400).json({ error: "Invalid post ID." });
  }

  const existing = await db.execute({
    sql: "SELECT id, author_id FROM wall_posts WHERE id = ?",
    args: [postId],
  });
  const post = existing.rows[0];
  if (!post) return res.status(404).json({ error: "Post not found." });

  const isOwner = Number(post.author_id) === user.id;
  if (user.user_type !== "superadmin" && !isOwner) {
    return res
      .status(403)
      .json({ error: "Only the superadmin or post owner can delete this post." });
  }

  await db.batch([
    { sql: "DELETE FROM wall_hearts WHERE post_id = ?", args: [postId] },
    { sql: "DELETE FROM wall_comments WHERE post_id = ?", args: [postId] },
    { sql: "DELETE FROM wall_posts WHERE id = ?", args: [postId] },
  ]);

  res.json({ ok: true });
});

export default router;
