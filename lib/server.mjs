import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { FOLDERS, loadAll } from "./queue.mjs";

const TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".heic": "image/heic", ".mp4": "video/mp4", ".mov": "video/quicktime" };

// Read-only view of the queue folders. Binds to localhost only.
export function serve(root, config, port) {
  const page = path.join(root, "web", "index.html");
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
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
