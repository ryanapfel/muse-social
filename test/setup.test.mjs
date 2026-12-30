import { test } from "node:test";
import assert from "node:assert/strict";
import { buildConfig, parseTimes, slotNames } from "../lib/setup.mjs";

test("parseTimes accepts loose input and rejects bad times", () => {
  assert.deepEqual(parseTimes("18:00, 9:00"), ["09:00", "18:00"]);
  assert.deepEqual(parseTimes("12:30 12:30"), ["12:30"]);
  assert.throws(() => parseTimes("9am"), /isn't a time/);
  assert.throws(() => parseTimes("25:00"), /isn't a time/);
  assert.throws(() => parseTimes(""), /at least one/);
});

test("slotNames name by time of day, and keep old names when the count is unchanged", () => {
  assert.deepEqual(slotNames(["09:00", "18:00"]), ["morning", "evening"]);
  assert.deepEqual(slotNames(["08:00", "11:00", "13:00"]), ["morning", "morning2", "afternoon"]);
  assert.deepEqual(slotNames(["10:00", "19:30"], { am: "09:00", pm: "18:00" }), ["am", "pm"]);
});

test("buildConfig sets handle and pickups, keeps everything else", () => {
  const cfg = buildConfig({ port: 5000, muse: { command: "/x/muse" } }, { handle: "me", times: ["09:00", "18:00"] });
  assert.deepEqual(cfg, { port: 5000, muse: { command: "/x/muse" }, pickups: { morning: "09:00", evening: "18:00" }, accounts: { main: { platform: "instagram", handle: "@me" } } });
  assert.equal(buildConfig(cfg, { handle: "@@new", times: ["07:00", "20:00"] }).accounts.main.handle, "@new");
});
