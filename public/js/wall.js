// Community wall: feed rendering, optimistic hearts, comments and posting.
import {
  state,
  api,
  escapeHtml,
  formatDateTime,
  avatarInner,
  safeColor,
  setStatus,
} from "./core.js";

const pendingHearts = new Set();

const heartCountText = (count) => `${count} ${count === 1 ? "Heart" : "Hearts"}`;
const commentCountText = (count) => `${count} ${count === 1 ? "Comment" : "Comments"}`;

const emptyFeedHtml = () =>
  `<div class="card empty-card">No posts on the community wall yet. Be the first!</div>`;

const emptyCommentsHtml = () =>
  `<div class="help-hint comment-empty">No comments yet. Start the conversation!</div>`;

function avatarBlock({ name, color, avatarUrl }, extraClass = "") {
  return `<div class="avatar-circle ${extraClass}" style="background:${safeColor(color)}">${avatarInner({ name, avatarUrl })}</div>`;
}

function commentItemHtml(postId, comment, { temp = false } = {}) {
  return `
    <div class="comment-item" data-comment-id="${escapeHtml(comment.id)}"${temp ? ' data-temp="1"' : ""}>
      ${avatarBlock(
        {
          name: comment.author_name,
          color: comment.avatar_color,
          avatarUrl: comment.avatar_url,
        },
        "avatar-30"
      )}
      <div class="comment-bubble">
        <div class="comment-meta">
          <strong>${escapeHtml(comment.author_name)}</strong>
          ${comment.child_badge ? `<span class="child-tag">${escapeHtml(comment.child_badge)}</span>` : ""}
          ${comment.is_delinquent ? `<span class="delinquent-tag">Delinquent</span>` : ""}
          <span class="help-hint">${escapeHtml(comment.author_unit)} &bull; ${formatDateTime(comment.created_at)}</span>
          ${
            comment.can_delete && !temp
              ? `<button type="button" class="comment-del-btn" data-action="delete-comment" data-id="${comment.id}" data-post="${postId}">Delete</button>`
              : ""
          }
        </div>
        <div class="comment-text">${escapeHtml(comment.content)}</div>
      </div>
    </div>`;
}

function commentsSectionHtml(postId) {
  const list = state.comments.get(postId) || [];
  const items = list.length
    ? list.map((comment) => commentItemHtml(postId, comment)).join("")
    : emptyCommentsHtml();

  return `
    <div class="comments-section" data-comments-section>
      <div class="comments-list" data-comments-list>${items}</div>
      <form class="comment-form" data-comment-form="${postId}">
        <input
          type="text"
          name="content"
          placeholder="Write a comment..."
          maxlength="500"
          autocomplete="off"
          required
        />
        <button type="submit" class="btn-primary comment-send-btn">Comment</button>
      </form>
      <p class="form-error" data-comment-error></p>
    </div>`;
}

function postArticle(post) {
  const commentsOpen = state.openComments.has(post.id);

  return `
    <article class="card feed-post" data-post-id="${post.id}">
      <div class="post-header">
        <div class="post-author">
          ${avatarBlock(
            {
              name: post.author_name,
              color: post.avatar_color,
              avatarUrl: post.avatar_url,
            },
            "avatar-40"
          )}
          <div class="post-author-meta">
            <div class="author-name-line">
              <strong>${escapeHtml(post.author_name)}</strong>
              ${post.child_badge ? `<span class="child-tag">${escapeHtml(post.child_badge)}</span>` : ""}
              ${post.is_delinquent ? `<span class="delinquent-tag">Delinquent</span>` : ""}
            </div>
            <div class="post-subline">${escapeHtml(post.author_unit)} &bull; ${formatDateTime(post.created_at)}</div>
          </div>
        </div>
        ${
          post.can_delete
            ? `<button type="button" class="post-del-btn" data-action="delete-post" data-id="${post.id}" title="Delete post">Delete</button>`
            : ""
        }
      </div>

      <div class="post-body">${escapeHtml(post.content)}</div>

      <div class="post-stats-bar">
        <span data-role="heart-stats">${heartCountText(post.heart_count)}</span>
        <span data-role="comment-stats">${commentCountText(post.comment_count)}</span>
      </div>

      <div class="post-actions-bar">
        <button
          type="button"
          class="feed-action-btn ${post.hearted_by_me ? "hearted" : ""}"
          data-action="heart"
          data-id="${post.id}"
          aria-pressed="${post.hearted_by_me}"
        >
          <span data-role="heart-icon">${post.hearted_by_me ? "&#10084;&#65039;" : "&#9825;"}</span>
          <span data-role="heart-text">${post.hearted_by_me ? "Hearted" : "Heart"} (${post.heart_count})</span>
        </button>

        <button
          type="button"
          class="feed-action-btn ${commentsOpen ? "active-comments" : ""}"
          data-action="comments"
          data-id="${post.id}"
          aria-expanded="${commentsOpen}"
        >
          <span aria-hidden="true">&#128172;</span>
          <span data-role="comment-text">Comments (${post.comment_count})</span>
        </button>
      </div>

      <div class="comments-mount" data-comments-for="${post.id}">
        ${commentsOpen ? commentsSectionHtml(post.id) : ""}
      </div>
    </article>`;
}

function buildWallSignature(posts) {
  const postSig = posts
    .map((post) =>
      [
        post.id,
        post.content,
        post.is_anonymous ? 1 : 0,
        post.can_delete ? 1 : 0,
        post.child_badge,
        post.is_delinquent ? 1 : 0,
        post.heart_count,
        post.hearted_by_me ? 1 : 0,
        post.comment_count,
      ].join("~")
    )
    .join("|");

  const commentSig = [...state.openComments]
    .map((id) => `${id}:${(state.comments.get(id) || []).map((c) => c.id).join(",")}`)
    .join(";");

  return `${postSig}##${commentSig}`;
}

function currentWallSignature() {
  const posts = state.wallOrder
    .map((id) => state.posts.get(id))
    .filter(Boolean);
  return buildWallSignature(posts);
}

function renderWall(posts) {
  const list = document.getElementById("wall-list");
  if (!list) return;

  // Preserve typing in an open comment box across background re-renders.
  const active = document.activeElement;
  let focusState = null;
  if (active && list.contains(active) && active.matches('input[name="content"]')) {
    const form = active.closest("[data-comment-form]");
    focusState = {
      postId: form?.dataset.commentForm,
      value: active.value,
      start: active.selectionStart,
      end: active.selectionEnd,
    };
  }

  const scrollTop = list.scrollTop;
  list.innerHTML = posts.length ? posts.map(postArticle).join("") : emptyFeedHtml();

  if (focusState?.postId) {
    const input = list.querySelector(
      `[data-comment-form="${focusState.postId}"] input[name="content"]`
    );
    if (input) {
      input.value = focusState.value;
      try {
        input.focus({ preventScroll: true });
        input.setSelectionRange(focusState.start, focusState.end);
      } catch {
        // Some input types do not support selection APIs.
      }
    }
  }

  list.scrollTop = scrollTop;
}

function updatePostStats(post) {
  const article = document.querySelector(`[data-post-id="${post.id}"]`);
  if (!article) return;

  const heartStats = article.querySelector('[data-role="heart-stats"]');
  if (heartStats) heartStats.textContent = heartCountText(post.heart_count);

  const commentStats = article.querySelector('[data-role="comment-stats"]');
  if (commentStats) commentStats.textContent = commentCountText(post.comment_count);

  const heartBtn = article.querySelector('[data-action="heart"]');
  if (heartBtn) {
    heartBtn.classList.toggle("hearted", post.hearted_by_me);
    heartBtn.setAttribute("aria-pressed", String(post.hearted_by_me));
    const icon = heartBtn.querySelector('[data-role="heart-icon"]');
    if (icon) icon.innerHTML = post.hearted_by_me ? "&#10084;&#65039;" : "&#9825;";
    const label = heartBtn.querySelector('[data-role="heart-text"]');
    if (label) {
      label.textContent = `${post.hearted_by_me ? "Hearted" : "Heart"} (${post.heart_count})`;
    }
  }

  const commentBtn = article.querySelector('[data-action="comments"]');
  const commentLabel = commentBtn?.querySelector('[data-role="comment-text"]');
  if (commentLabel) commentLabel.textContent = `Comments (${post.comment_count})`;
}

async function fetchComments(postId) {
  const { comments } = await api(`/api/wall/${postId}/comments`);
  state.comments.set(postId, comments);
  return comments;
}

function renderCommentsMount(postId) {
  const mount = document.querySelector(`[data-comments-for="${postId}"]`);
  if (!mount) return;
  mount.innerHTML = state.openComments.has(postId)
    ? commentsSectionHtml(postId)
    : "";
}

function appendComment(postId, comment, { temp = false } = {}) {
  const list = document.querySelector(
    `[data-post-id="${postId}"] [data-comments-list]`
  );
  if (!list) return;
  list.querySelector(".comment-empty")?.remove();
  list.insertAdjacentHTML("beforeend", commentItemHtml(postId, comment, { temp }));
  list.scrollTop = list.scrollHeight;
}

function ensureCommentPlaceholder(postId) {
  const list = document.querySelector(
    `[data-post-id="${postId}"] [data-comments-list]`
  );
  if (list && !list.querySelector(".comment-item")) {
    list.innerHTML = emptyCommentsHtml();
  }
}

export async function loadWall({ silent = false, force = false } = {}) {
  try {
    const { posts } = await api("/api/wall");
    state.lastLoaded.wall = Date.now();

    // Merge into the existing post objects instead of replacing them. This
    // keeps an in-flight optimistic heart/comment attached to the same object
    // when a background refresh lands at the same time.
    const nextPosts = new Map();
    for (const post of posts) {
      const existing = state.posts.get(post.id);
      if (existing) {
        Object.assign(existing, post);
        nextPosts.set(post.id, existing);
      } else {
        nextPosts.set(post.id, post);
      }
    }
    state.posts = nextPosts;
    state.wallOrder = posts.map((post) => post.id);

    for (const postId of [...state.openComments]) {
      if (!state.posts.has(postId)) {
        state.openComments.delete(postId);
        state.comments.delete(postId);
      }
    }

    // Only refetch comment threads whose count actually changed.
    const pending = [];
    for (const postId of state.openComments) {
      const post = state.posts.get(postId);
      const cached = state.comments.get(postId);
      if (!cached || cached.length !== post.comment_count) {
        pending.push(fetchComments(postId).catch(() => {}));
      }
    }
    if (pending.length) await Promise.all(pending);

    const signature = buildWallSignature(posts);
    if (silent && !force && signature === state.signatures.wall) return;
    state.signatures.wall = signature;
    renderWall(posts);
  } catch {
    if (!silent) {
      const list = document.getElementById("wall-list");
      if (list) {
        list.innerHTML = `<div class="card empty-card is-error">Could not load community wall.</div>`;
      }
    }
  }
}

async function toggleHeart(postId) {
  const post = state.posts.get(postId);
  if (!post || pendingHearts.has(postId)) return;

  pendingHearts.add(postId);
  const previous = { hearted: post.hearted_by_me, count: post.heart_count };

  // Optimistic: paint instantly, then reconcile with the server.
  post.hearted_by_me = !previous.hearted;
  post.heart_count = Math.max(0, previous.count + (post.hearted_by_me ? 1 : -1));
  updatePostStats(post);

  try {
    const result = await api(`/api/wall/${postId}/react`, { method: "POST" });
    const current = state.posts.get(postId) || post;
    current.hearted_by_me = Boolean(result.hearted);
    current.heart_count = Number(result.heart_count) || 0;
    updatePostStats(current);
    state.signatures.wall = currentWallSignature();
  } catch {
    const current = state.posts.get(postId) || post;
    current.hearted_by_me = previous.hearted;
    current.heart_count = previous.count;
    updatePostStats(current);
  } finally {
    pendingHearts.delete(postId);
  }
}

async function toggleComments(postId) {
  const post = state.posts.get(postId);
  if (!post) return;

  const mount = document.querySelector(`[data-comments-for="${postId}"]`);
  const btn = document.querySelector(
    `[data-post-id="${postId}"] [data-action="comments"]`
  );

  if (state.openComments.has(postId)) {
    state.openComments.delete(postId);
    if (mount) mount.innerHTML = "";
    btn?.classList.remove("active-comments");
    btn?.setAttribute("aria-expanded", "false");
    state.signatures.wall = currentWallSignature();
    return;
  }

  state.openComments.add(postId);
  btn?.classList.add("active-comments");
  btn?.setAttribute("aria-expanded", "true");
  if (mount) {
    mount.innerHTML = `<div class="comments-section"><div class="comments-loading">Loading comments...</div></div>`;
  }

  try {
    await fetchComments(postId);
    renderCommentsMount(postId);
    requestAnimationFrame(() => {
      document
        .querySelector(`[data-comment-form="${postId}"] input[name="content"]`)
        ?.focus({ preventScroll: true });
    });
  } catch {
    if (mount) {
      mount.innerHTML = `<div class="comments-section"><p class="form-error">Could not load comments.</p></div>`;
    }
  }
  state.signatures.wall = currentWallSignature();
}

async function submitComment(form) {
  const postId = Number(form.dataset.commentForm);
  const input = form.querySelector('input[name="content"]');
  const content = (input?.value || "").trim();
  if (!content || !state.user) return;

  const post = state.posts.get(postId);
  const errorEl = form.querySelector("[data-comment-error]");
  const sendBtn = form.querySelector('button[type="submit"]');
  setStatus(errorEl, "");
  input.value = "";
  if (sendBtn) sendBtn.disabled = true;

  // Optimistic bubble so the comment appears the instant you press Enter.
  const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  appendComment(
    postId,
    {
      id: tempId,
      content,
      created_at: Date.now(),
      author_name: `${state.user.firstname} ${state.user.lastname}`,
      author_unit: `Blk ${state.user.block_no} Lot ${state.user.lot_no}`,
      child_badge: state.user.is_child ? state.user.child_badge : "",
      is_delinquent: state.user.is_delinquent,
      avatar_color: state.user.avatar_color,
      avatar_url: state.user.avatar_url,
      can_delete: false,
    },
    { temp: true }
  );

  if (post) {
    post.comment_count += 1;
    updatePostStats(post);
  }

  try {
    const { comment } = await api(`/api/wall/${postId}/comments`, {
      method: "POST",
      body: JSON.stringify({ content }),
    });

    document.querySelector(`[data-comment-id="${tempId}"]`)?.remove();
    const cached = state.comments.get(postId) || [];
    if (!cached.some((item) => item.id === comment.id)) cached.push(comment);
    state.comments.set(postId, cached);
    if (!document.querySelector(`[data-comment-id="${comment.id}"]`)) {
      appendComment(postId, comment);
    }

    if (post) {
      post.comment_count = Math.max(post.comment_count, cached.length);
      updatePostStats(post);
    }
    state.signatures.wall = currentWallSignature();
  } catch (err) {
    document.querySelector(`[data-comment-id="${tempId}"]`)?.remove();
    if (post) {
      post.comment_count = Math.max(0, post.comment_count - 1);
      updatePostStats(post);
    }
    if (input) {
      input.value = content;
      input.focus({ preventScroll: true });
    }
    setStatus(errorEl, err.message, true);
  } finally {
    if (sendBtn) sendBtn.disabled = false;
  }
}

async function deleteComment(postId, commentId) {
  const item = document.querySelector(`[data-comment-id="${commentId}"]`);
  const btn = item?.querySelector('[data-action="delete-comment"]');
  if (btn) btn.disabled = true;

  try {
    await api(`/api/wall/comments/${commentId}`, { method: "DELETE" });
    item?.remove();

    const cached = state.comments.get(postId);
    if (cached) {
      const index = cached.findIndex((comment) => comment.id === commentId);
      if (index >= 0) cached.splice(index, 1);
    }
    const post = state.posts.get(postId);
    if (post) {
      post.comment_count = Math.max(0, post.comment_count - 1);
      updatePostStats(post);
    }
    ensureCommentPlaceholder(postId);
    state.signatures.wall = currentWallSignature();
  } catch {
    if (btn) btn.disabled = false;
  }
}

async function deletePost(postId) {
  const article = document.querySelector(`[data-post-id="${postId}"]`);
  try {
    await api(`/api/wall/${postId}`, { method: "DELETE" });
    article?.remove();
    state.posts.delete(postId);
    state.wallOrder = state.wallOrder.filter((id) => id !== postId);
    state.openComments.delete(postId);
    state.comments.delete(postId);

    if (state.posts.size === 0) {
      const list = document.getElementById("wall-list");
      if (list) list.innerHTML = emptyFeedHtml();
    }
    state.signatures.wall = currentWallSignature();
  } catch {
    // Keep the post visible if the request failed.
  }
}

async function submitPost(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const input = document.getElementById("wall-input");
  const anon = document.getElementById("wall-anon");
  const errorEl = document.getElementById("wall-error");
  const content = (input?.value || "").trim();

  if (!content) {
    setStatus(errorEl, "Write something first.", true);
    return;
  }

  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;

  try {
    const { post } = await api("/api/wall", {
      method: "POST",
      body: JSON.stringify({ content, is_anonymous: anon?.checked || false }),
    });

    if (input) input.value = "";
    if (anon) anon.checked = false;
    setStatus(errorEl, "");

    state.posts.set(post.id, post);
    state.wallOrder.unshift(post.id);

    const list = document.getElementById("wall-list");
    if (list) {
      list.querySelector(".empty-card")?.remove();
      list.insertAdjacentHTML("afterbegin", postArticle(post));
      list.scrollTop = 0;
    }
    state.signatures.wall = currentWallSignature();
  } catch (err) {
    setStatus(errorEl, err.message, true);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

export function initWall() {
  const form = document.getElementById("wall-form");
  const list = document.getElementById("wall-list");
  if (form) form.addEventListener("submit", submitPost);

  list?.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || !list.contains(target)) return;

    const id = Number(target.dataset.id);
    switch (target.dataset.action) {
      case "heart":
        toggleHeart(id);
        break;
      case "comments":
        toggleComments(id);
        break;
      case "delete-post":
        deletePost(id);
        break;
      case "delete-comment":
        deleteComment(Number(target.dataset.post), id);
        break;
      default:
        break;
    }
  });

  list?.addEventListener("submit", (event) => {
    const commentForm = event.target.closest("[data-comment-form]");
    if (!commentForm) return;
    event.preventDefault();
    submitComment(commentForm);
  });
}
