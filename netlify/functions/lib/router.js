// Express 4 does not forward rejected promises from async handlers to the
// error middleware. This router wraps every handler so DB errors still return
// a clean JSON 500 instead of hanging the Netlify function.
import express from "express";

function wrap(handler) {
  if (typeof handler !== "function" || handler.length === 4) return handler;
  return function wrapped(req, res, next) {
    try {
      const result = handler(req, res, next);
      if (result && typeof result.then === "function") {
        result.catch(next);
      }
    } catch (err) {
      next(err);
    }
  };
}

const METHODS = ["get", "post", "put", "patch", "delete", "all"];

export function createRouter() {
  const router = express.Router();
  for (const method of METHODS) {
    const original = router[method].bind(router);
    router[method] = (path, ...handlers) =>
      original(path, ...handlers.map(wrap));
  }
  return router;
}
