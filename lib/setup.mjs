// Setup helpers: turn answers into config.json, and write macOS launchd agents.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

// "9:00, 18:30" → ["09:00", "18:30"], sorted. Throws on anything else.
export function parseTimes(text) {
  const times = String(text).split(/[\s,]+/).filter(Boolean).map((t) => {
    const m = t.match(/^(\d{1,2}):(\d{2})$/);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`"${t}" isn't a time like 09:00 or 18:30`);
    return `${m[1].padStart(2, "0")}:${m[2]}`;
  });
  if (!times.length) throw new Error("give at least one pickup time");
  return [...new Set(times)].sort();
}

// Slot names for pickup times. Keeps the old names when the number of pickups is unchanged,
// so posts already in queue/ still point at a real slot.
export function slotNames(times, old = {}) {
  const oldNames = Object.entries(old).sort((a, b) => a[1].localeCompare(b[1])).map(([n]) => n);
  if (oldNames.length === times.length) return oldNames;
  const used = {};
  return times.map((t) => {
    const h = Number(t.slice(0, 2));
    const base = h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
    used[base] = (used[base] ?? 0) + 1;
    return used[base] === 1 ? base : `${base}${used[base]}`;
  });
}

export function buildConfig(existing, { handle, times }) {
  const names = slotNames(times, existing.pickups);
  const account = Object.keys(existing.accounts ?? {})[0] ?? "main";
  return {
    ...existing,
    pickups: Object.fromEntries(names.map((n, i) => [n, times[i]])),
    accounts: { ...existing.accounts, [account]: { ...existing.accounts?.[account], platform: "instagram", handle: "@" + handle.replace(/^@+/, "") } },
    port: existing.port ?? 4321,
  };
}

// Install, remove or print a per-user launchd agent.
export function launchAgent(action, { label, root, args, log, schedule, keepAlive }) {
  const plistPath = path.join(os.homedir(), "Library/LaunchAgents", `${label}.plist`);
  const target = `gui/${process.getuid()}`;
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const times = (schedule ?? []).map((t) => {
    const [h, m] = t.split(":").map(Number);
    return `      <dict><key>Hour</key><integer>${h}</integer><key>Minute</key><integer>${m}</integer></dict>`;
  });
  const when = keepAlive
    ? `  <key>RunAtLoad</key><true/>\n  <key>KeepAlive</key><true/>`
    : `  <key>StartCalendarInterval</key>\n  <array>\n${times.join("\n")}\n  </array>`;
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${[process.execPath, path.join(root, "bin", "muse-social.mjs"), ...args].map((a) => `    <string>${esc(a)}</string>`).join("\n")}
  </array>
  <key>WorkingDirectory</key><string>${esc(root)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${esc(process.env.PATH ?? "/usr/bin:/bin")}</string></dict>
${when}
  <key>StandardOutPath</key><string>${esc(log)}</string>
  <key>StandardErrorPath</key><string>${esc(log)}</string>
</dict>
</plist>
`;
  if (action === "print") return plist;
  spawnSync("launchctl", ["bootout", target, plistPath], { stdio: "ignore" });
  if (action === "uninstall") return fs.rmSync(plistPath, { force: true });
  fs.mkdirSync(path.dirname(log), { recursive: true });
  fs.mkdirSync(path.dirname(plistPath), { recursive: true });
  fs.writeFileSync(plistPath, plist);
  const res = spawnSync("launchctl", ["bootstrap", target, plistPath], { stdio: "inherit" });
  if (res.status !== 0) throw new Error(`launchctl couldn't load ${label}`);
}

export const isLoaded = (label) => spawnSync("launchctl", ["print", `gui/${process.getuid()}/${label}`], { stdio: "ignore" }).status === 0;

// Where `muse` lives, looking in the user's login shell too: installers often add it to PATH there,
// and launchd jobs don't read shell profiles.
export function findMuse(command = "muse") {
  if (path.isAbsolute(command)) return fs.existsSync(command) ? command : null;
  const shell = process.env.SHELL || "/bin/zsh";
  for (const argv of [["/bin/sh", ["-c", `command -v ${command}`]], [shell, ["-lc", `command -v ${command}`]]]) {
    const out = spawnSync(argv[0], argv[1], { encoding: "utf8" }).stdout?.trim().split("\n").pop();
    if (out && path.isAbsolute(out)) return out;
  }
  return null;
}
