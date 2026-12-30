// The queue is plain folders. Each post is a folder holding post.md (frontmatter + caption)
// and its media files. Posts move from queue/ to posted/ or failed/ as Muse handles them.
import fs from "node:fs";
import path from "node:path";

export const FOLDERS = ["queue", "posted", "failed"];
const TYPES = ["post", "carousel", "reel", "story"];
const MEDIA = /\.(jpe?g|png|heic|webp|mp4|mov)$/i;

export function loadConfig(root) {
  const file = path.join(root, "config.json");
  if (!fs.existsSync(file)) {
    throw new Error("config.json not found. Copy config.example.json to config.json and fill it in.");
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// Minimal frontmatter: `key: value` lines between --- fences. Comments after # are dropped.
export function parsePost(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, caption: text.trim() };
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = line.replace(/\s+#.*$/, "").match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (kv) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, "");
  }
  return { meta, caption: match[2].trim() };
}

// When a post becomes due: its date at its slot's pickup time, in the machine's local time.
export function dueAt(meta, config) {
  const time = config.pickups?.[meta.slot];
  if (!time || !/^\d{4}-\d{2}-\d{2}$/.test(meta.date ?? "")) return null;
  const [y, m, d] = meta.date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return new Date(y, m - 1, d, hh, mm);
}

function problems(meta, media, config) {
  const out = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date ?? "")) out.push("date must be YYYY-MM-DD");
  if (!config.pickups?.[meta.slot]) out.push(`slot must be one of: ${Object.keys(config.pickups ?? {}).join(", ")}`);
  if (!config.accounts?.[meta.account]) out.push(`account must be one of: ${Object.keys(config.accounts ?? {}).join(", ")}`);
  if (!TYPES.includes(meta.type ?? "post")) out.push(`type must be one of: ${TYPES.join(", ")}`);
  if (!["draft", "approved"].includes(meta.status)) out.push("status must be draft or approved");
  if (media.length === 0) out.push("no image or video in the folder");
  if ((meta.type ?? "post") === "carousel" && media.length < 2) out.push("a carousel needs at least 2 media files");
  return out;
}

// "2027-01-05-morning-beach-day" → "Beach day": the folder name without its date and slot.
export function titleFrom(id, slot) {
  let words = id.replace(/^\d{4}-\d{2}-\d{2}-?/, "");
  if (slot && words.startsWith(slot)) words = words.slice(slot.length);
  words = words.replace(/[-_]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : id;
}

export function loadFolder(root, folder, config) {
  const dir = path.join(root, folder);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, "post.md")))
    .map((e) => {
      const postDir = path.join(dir, e.name);
      const { meta, caption } = parsePost(fs.readFileSync(path.join(postDir, "post.md"), "utf8"));
      const media = fs.readdirSync(postDir).filter((f) => MEDIA.test(f)).sort();
      const resultFile = path.join(postDir, "result.json");
      const result = fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, "utf8")) : null;
      const due = dueAt(meta, config);
      return {
        id: e.name,
        title: meta.title || titleFrom(e.name, meta.slot),
        folder,
        dir: postDir,
        date: meta.date,
        slot: meta.slot,
        account: meta.account,
        platform: config.accounts?.[meta.account]?.platform,
        handle: config.accounts?.[meta.account]?.handle,
        type: meta.type ?? "post",
        status: folder === "queue" ? meta.status : folder,
        caption,
        media,
        dueAt: due?.toISOString() ?? null,
        problems: folder === "queue" ? problems(meta, media, config) : [],
        result,
      };
    })
    .sort((a, b) => (a.dueAt ?? "").localeCompare(b.dueAt ?? "") || a.id.localeCompare(b.id));
}

export function loadAll(root, config) {
  return FOLDERS.flatMap((f) => loadFolder(root, f, config));
}

// Due = approved, valid, and its pickup time has passed. Missed pickups (machine asleep) still count.
export function duePosts(root, config, now = new Date()) {
  return loadFolder(root, "queue", config).filter(
    (p) => p.status === "approved" && p.problems.length === 0 && new Date(p.dueAt) <= now,
  );
}

function finish(root, id, to, result) {
  if (!/^[\w.-]+$/.test(id)) throw new Error(`bad post id: ${id}`);
  const from = path.join(root, "queue", id);
  if (!fs.existsSync(from)) throw new Error(`no post named ${id} in queue/`);
  fs.mkdirSync(path.join(root, to), { recursive: true });
  const dest = path.join(root, to, id);
  fs.renameSync(from, dest);
  fs.writeFileSync(path.join(dest, "result.json"), JSON.stringify({ ...result, at: new Date().toISOString() }, null, 2) + "\n");
  return dest;
}

export const markPosted = (root, id, url) => finish(root, id, "posted", { ok: true, url: url ?? null });
export const markFailed = (root, id, reason) => finish(root, id, "failed", { ok: false, reason });

// Set frontmatter keys in post.md text, keeping every other line (and its comments) as written.
export function setMeta(text, updates) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const lines = match ? match[1].split(/\r?\n/) : [];
  for (const [k, v] of Object.entries(updates)) {
    const i = lines.findIndex((l) => new RegExp(`^\\s*${k}\\s*:`).test(l));
    const comment = i >= 0 ? (lines[i].match(/\s+#.*$/)?.[0] ?? "") : "";
    if (i >= 0) lines[i] = `${k}: ${v}${comment}`;
    else lines.push(`${k}: ${v}`);
  }
  const front = `---\n${lines.join("\n")}\n---`;
  return match ? front + text.slice(match[0].length) : `${front}\n${text}`;
}

function checkWhen(config, date, slot) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) throw new Error("date must be YYYY-MM-DD");
  if (!config.pickups?.[slot]) throw new Error(`slot must be one of: ${Object.keys(config.pickups ?? {}).join(", ")}`);
}

// Move a queued post to another day and slot by editing its post.md. The folder keeps its name.
export function reschedule(root, config, id, date, slot) {
  if (!/^[\w.-]+$/.test(id)) throw new Error(`bad post id: ${id}`);
  checkWhen(config, date, slot);
  const file = path.join(root, "queue", id, "post.md");
  if (!fs.existsSync(file)) throw new Error(`no post named ${id} in queue/`);
  const text = fs.readFileSync(file, "utf8");
  const { meta } = parsePost(text);
  // The page names untitled posts after their folder, minus its date and slot; pin that name before the slot changes.
  const updates = meta.title ? { date, slot } : { date, slot, title: titleFrom(id, meta.slot) };
  fs.writeFileSync(file, setMeta(text, updates));
}

// Write a new post folder into queue/. files: [{ name, data }] with data in base64, kept in the given order.
export function createPost(root, config, { title, date, slot, account, type = "post", status = "draft", caption = "", files = [] }) {
  checkWhen(config, date, slot);
  if (!config.accounts?.[account]) throw new Error(`account must be one of: ${Object.keys(config.accounts ?? {}).join(", ")}`);
  if (!TYPES.includes(type)) throw new Error(`type must be one of: ${TYPES.join(", ")}`);
  if (!["draft", "approved"].includes(status)) throw new Error("status must be draft or approved");
  const exts = files.map((f) => path.extname(f.name ?? "").toLowerCase());
  if (exts.some((e) => !MEDIA.test(e))) throw new Error("media must be jpg, png, heic, webp, mp4 or mov");
  // One line, and no " #" that the frontmatter reader would take for a comment.
  title = String(title ?? "").replace(/\s+/g, " ").replace(/\s+#+/g, " ").trim();

  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "post";
  const base = `${date}-${slot}-${slug}`;
  let id = base;
  for (let n = 2; fs.existsSync(path.join(root, "queue", id)); n++) id = `${base}-${n}`;
  const dir = path.join(root, "queue", id);
  fs.mkdirSync(dir, { recursive: true });

  const meta = { date, slot, account, type, status, ...(title && { title }) };
  const front = Object.entries(meta).map(([k, v]) => `${k}: ${v}`).join("\n");
  fs.writeFileSync(path.join(dir, "post.md"), `---\n${front}\n---\n${String(caption).trim()}\n`);
  files.forEach((f, i) => fs.writeFileSync(path.join(dir, String(i + 1).padStart(2, "0") + exts[i]), Buffer.from(f.data, "base64")));
  return id;
}

// Edit a queued post: any of title, caption and status. Other frontmatter lines stay as written.
export function updatePost(root, id, { title, caption, status }) {
  if (!/^[\w.-]+$/.test(id)) throw new Error(`bad post id: ${id}`);
  const file = path.join(root, "queue", id, "post.md");
  if (!fs.existsSync(file)) throw new Error(`no post named ${id} in queue/`);
  if (status !== undefined && !["draft", "approved"].includes(status)) throw new Error("status must be draft or approved");
  let text = fs.readFileSync(file, "utf8");
  const updates = {};
  if (status !== undefined) updates.status = status;
  if (title !== undefined) updates.title = String(title).replace(/\s+/g, " ").replace(/\s+#+/g, " ").trim();
  if (Object.keys(updates).length) text = setMeta(text, updates);
  if (caption !== undefined) text = text.replace(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)[\s\S]*$/, (_, front) => `${front.replace(/\r?\n?$/, "\n")}${String(caption).trim()}\n`);
  fs.writeFileSync(file, text);
}

// Take a post off the calendar without deleting it: it moves to removed/, and moving it back restores it.
export function removePost(root, id) {
  if (!/^[\w.-]+$/.test(id)) throw new Error(`bad post id: ${id}`);
  const from = path.join(root, "queue", id);
  if (!fs.existsSync(from)) throw new Error(`no post named ${id} in queue/`);
  fs.mkdirSync(path.join(root, "removed"), { recursive: true });
  let dest = path.join(root, "removed", id);
  for (let n = 2; fs.existsSync(dest); n++) dest = path.join(root, "removed", `${id}-${n}`);
  fs.renameSync(from, dest);
}
