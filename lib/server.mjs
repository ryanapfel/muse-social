import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { FOLDERS, createPost, loadAll, removePost, reschedule, updatePost } from "./queue.mjs";

const TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".heic": "image/heic", ".mp4": "video/mp4", ".mov": "video/quicktime" };

const LIMIT = 300 * 1024 * 1024; // media arrives as base64 JSON

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > LIMIT) { reject(new Error("upload is too large")); req.destroy(); }
      else chunks.push(c);
    });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(new Error("bad JSON")); } });
    req.on("error", reject);
  });
}

// Changes go through routes that edit the queue folders. Both require JSON and a custom header,
// which a browser only sends cross-site after a CORS preflight this server never answers.
async function write(req, res, root, config, url) {
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.headers["x-muse-social"] !== "1" || !String(req.headers["content-type"]).startsWith("application/json")) return send(403, { error: "forbidden" });
  try {
    const body = await readJson(req);
    if (url.pathname === "/api/posts") return send(201, { id: createPost(root, config, body) });
    const move = url.pathname.match(/^\/api\/posts\/([\w.-]+)\/reschedule$/);
    if (move) { reschedule(root, config, move[1], body.date, body.slot); return send(200, { id: move[1] }); }
    const edit = url.pathname.match(/^\/api\/posts\/([\w.-]+)\/(update|remove)$/);
    if (edit?.[2] === "update") { updatePost(root, edit[1], body); return send(200, { id: edit[1] }); }
    if (edit?.[2] === "remove") { removePost(root, edit[1]); return send(200, { id: edit[1] }); }
    send(404, { error: "not found" });
  } catch (e) {
    send(400, { error: e.message });
  }
}

// The schedule page and its API over the queue folders. Binds to localhost only.
export function serve(root, config, port) {
  const page = path.join(root, "web", "index.html");
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "POST") return write(req, res, root, config, url);
    if (url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(fs.readFileSync(page));
    }
    if (url.pathname === "/api/posts") {
      const posts = loadAll(root, config).map(({ dir, ...p }) => p);
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ pickups: config.pickups, accounts: config.accounts, posts }));
    }
    const media = url.pathname.match(/^\/media\/([\w-]+)\/(\w[\w.-]*)\/(\w[\w.-]*)$/);
    if (media && FOLDERS.includes(media[1])) {
      const file = path.join(root, media[1], media[2], media[3]);
      const type = TYPES[path.extname(file).toLowerCase()];
      if (type && fs.existsSync(file)) {
        res.writeHead(200, { "content-type": type });
        return fs.createReadStream(file).pipe(res);
      }
    }
    res.writeHead(404).end("Not found");
  });
  server.listen(port, "127.0.0.1", () => console.log(`Schedule at http://localhost:${port}`));
  return server;
}
