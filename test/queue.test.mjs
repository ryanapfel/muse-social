import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parsePost, dueAt, duePosts, loadAll, markPosted, markFailed } from "../lib/queue.mjs";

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
