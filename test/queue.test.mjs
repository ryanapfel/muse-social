import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parsePost, dueAt, duePosts, loadAll, markPosted, markFailed, reschedule, createPost, updatePost, removePost } from "../lib/queue.mjs";

const config = {
  pickups: { morning: "09:00", evening: "18:00" },
  accounts: { main: { platform: "instagram", handle: "@me" } },
};

function repo(posts) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "muse-social-"));
  for (const [id, front, files = ["01.jpg"]] of posts) {
    const dir = path.join(root, "queue", id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "post.md"), `---\n${front}\n---\nCaption for ${id}\n#tag`);
    for (const f of files) fs.writeFileSync(path.join(dir, f), "x");
  }
  return root;
}

const front = (date, slot, status = "approved", extra = "") =>
  `date: ${date}\nslot: ${slot}\naccount: main\nstatus: ${status}  # comment\n${extra}`;

test("parsePost reads frontmatter, drops comments, keeps the caption intact", () => {
  const { meta, caption } = parsePost("---\ndate: 2027-01-05\nstatus: approved # ready\n---\nLine one\n\nLine two #tag");
  assert.deepEqual(meta, { date: "2027-01-05", status: "approved" });
  assert.equal(caption, "Line one\n\nLine two #tag");
});

test("dueAt is the date at the slot's pickup time, local", () => {
  assert.deepEqual(dueAt({ date: "2027-01-05", slot: "evening" }, config), new Date(2027, 0, 5, 18, 0));
  assert.equal(dueAt({ date: "2027-01-05", slot: "lunch" }, config), null);
});

test("due = approved, valid, and pickup time passed (missed pickups included)", () => {
  const root = repo([
    ["a-missed", front("2027-01-04", "evening")],
    ["b-now", front("2027-01-05", "morning")],
    ["c-later", front("2027-01-05", "evening")],
    ["d-draft", front("2027-01-05", "morning", "draft")],
    ["e-no-media", front("2027-01-05", "morning"), []],
    ["f-bad-slot", front("2027-01-05", "lunch")],
    ["g-thin-carousel", front("2027-01-05", "morning", "approved", "type: carousel")],
  ]);
  const ids = duePosts(root, config, new Date(2027, 0, 5, 9, 0)).map((p) => p.id);
  assert.deepEqual(ids, ["a-missed", "b-now"]);

  const byId = Object.fromEntries(loadAll(root, config).map((p) => [p.id, p]));
  assert.match(byId["e-no-media"].problems.join(), /no image or video/);
  assert.match(byId["f-bad-slot"].problems.join(), /slot must be/);
  assert.match(byId["g-thin-carousel"].problems.join(), /at least 2/);
});

test("done and fail move the post out of the queue and record the result", () => {
  const root = repo([["a", front("2027-01-05", "morning")], ["b", front("2027-01-05", "morning")]]);
  markPosted(root, "a", "https://instagram.com/p/xyz");
  markFailed(root, "b", "needs approval");
  assert.deepEqual(duePosts(root, config, new Date(2030, 0, 1)), []);

  const byId = Object.fromEntries(loadAll(root, config).map((p) => [p.id, p]));
  assert.equal(byId.a.folder, "posted");
  assert.equal(byId.a.result.url, "https://instagram.com/p/xyz");
  assert.equal(byId.b.folder, "failed");
  assert.equal(byId.b.result.reason, "needs approval");
  assert.throws(() => markPosted(root, "a"), /no post named a/);
  assert.throws(() => markPosted(root, "../x"), /bad post id/);
});

test("reschedule edits date and slot, keeps comments and the page title", () => {
  const root = repo([["2027-01-05-morning-beach-day", front("2027-01-05", "morning")]]);
  reschedule(root, config, "2027-01-05-morning-beach-day", "2027-01-09", "evening");
  const text = fs.readFileSync(path.join(root, "queue", "2027-01-05-morning-beach-day", "post.md"), "utf8");
  assert.match(text, /status: approved  # comment/);
  assert.match(text, /Caption for 2027-01-05-morning-beach-day\n#tag$/);
  const [p] = loadAll(root, config);
  assert.equal(p.date, "2027-01-09");
  assert.equal(p.slot, "evening");
  assert.equal(p.title, "Beach day");
  assert.throws(() => reschedule(root, config, "2027-01-05-morning-beach-day", "2027-01-09", "lunch"), /slot must be/);
  assert.throws(() => reschedule(root, config, "nope", "2027-01-09", "evening"), /no post named/);
  assert.throws(() => reschedule(root, config, "../x", "2027-01-09", "evening"), /bad post id/);
});

test("createPost writes a valid folder that the queue picks up", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "muse-social-"));
  const post = { title: "Beach day #1", date: "2027-01-05", slot: "morning", account: "main", type: "carousel", status: "approved",
    caption: "Sun.\n\n#beach", files: [{ name: "IMG_2.JPG", data: "eA==" }, { name: "b.mov", data: "eA==" }] };
  const id = createPost(root, config, post);
  assert.equal(id, "2027-01-05-morning-beach-day-1");
  assert.equal(createPost(root, config, post), id + "-2");
  const [p] = loadAll(root, config);
  assert.equal(p.title, "Beach day 1");
  assert.deepEqual(p.media, ["01.jpg", "02.mov"]);
  assert.equal(p.caption, "Sun.\n\n#beach");
  assert.deepEqual(p.problems, []);
  assert.equal(duePosts(root, config, new Date(2027, 0, 5, 9, 0)).length, 2);
  assert.throws(() => createPost(root, config, { ...post, files: [{ name: "x.exe", data: "" }] }), /media must be/);
  assert.throws(() => createPost(root, config, { ...post, account: "other" }), /account must be/);
});

test("updatePost edits caption, title and status; removePost takes it off the calendar", () => {
  const root = repo([["a", front("2027-01-05", "morning", "draft")]]);
  updatePost(root, "a", { caption: "New words\n\n#tag", status: "approved", title: "Hello" });
  let [p] = loadAll(root, config);
  assert.equal(p.caption, "New words\n\n#tag");
  assert.equal(p.status, "approved");
  assert.equal(p.title, "Hello");
  updatePost(root, "a", { status: "draft" });
  [p] = loadAll(root, config);
  assert.equal(p.status, "draft");
  assert.equal(p.caption, "New words\n\n#tag");
  assert.throws(() => updatePost(root, "a", { status: "posted" }), /draft or approved/);
  removePost(root, "a");
  assert.deepEqual(loadAll(root, config), []);
  assert.ok(fs.existsSync(path.join(root, "removed", "a", "post.md")));
});
