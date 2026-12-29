#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig, loadAll, duePosts, markPosted, markFailed } from "../lib/queue.mjs";
import { serve } from "../lib/server.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [cmd, ...args] = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : (args[i + 1] ?? "");
};

const USAGE = `muse-social <command>

  list                      every post: queued, posted, failed
  due [--json]              approved posts whose pickup time has passed
  done <id> [--url URL]     move a post to posted/ (Muse calls this)
  fail <id> --reason TEXT   move a post to failed/ (Muse calls this)
  run                       one pickup: hand due posts to Muse (the schedule calls this)
  serve [--port 4321]       web view of the schedule
  schedule install|uninstall|print   the twice-a-day pickup (macOS launchd)`;

const config = cmd && cmd !== "help" ? loadConfig(root) : null;

switch (cmd) {
  case "list": {
    for (const p of loadAll(root, config)) {
      const flags = p.problems.length ? `  ! ${p.problems.join("; ")}` : "";
      console.log(`${p.folder.padEnd(6)} ${String(p.date).padEnd(10)} ${String(p.slot).padEnd(8)} ${String(p.status).padEnd(8)} ${p.id}${flags}`);
    }
    break;
  }
  case "due": {
    const due = duePosts(root, config);
    if (args.includes("--json")) {
      console.log(JSON.stringify(due.map(({ problems, result, folder, ...p }) => p), null, 2));
    } else if (due.length === 0) {
      console.log("Nothing due.");
    } else {
      for (const p of due) console.log(`${p.id}  (${p.type}, ${p.media.length} file(s), ${p.handle})`);
    }
    break;
  }
  case "done":
    console.log(`posted: ${markPosted(root, args[0], flag("url"))}`);
    break;
  case "fail":
    if (!flag("reason")) throw new Error("fail needs --reason");
    console.log(`failed: ${markFailed(root, args[0], flag("reason"))}`);
    break;
  case "run": {
    const due = duePosts(root, config);
    console.log(`[${new Date().toISOString()}] pickup: ${due.length} post(s) due`);
    if (due.length === 0) break; // nothing to do, so don't spend a Muse request
    const muse = config.muse ?? {};
    const command = muse.command ?? "muse";
    const museArgs = muse.args ?? ["exec", "--prompt-file", "prompts/pickup.md", "--disable-approval"];
    const res = spawnSync(command, museArgs, { cwd: root, stdio: "inherit" });
    if (res.error?.code === "ENOENT") {
      console.error(`Can't find "${command}". Install Muse Code and run \`muse login\`, or set muse.command in config.json.`);
      process.exit(1);
    }
    if (res.error) throw res.error;
    process.exitCode = res.status ?? 1;
    break;
  }
  case "serve":
    serve(root, config, Number(flag("port") ?? config.port ?? 4321));
    break;
  case "schedule":
    schedule(args[0]);
    break;
  default:
    console.log(USAGE);
}

function schedule(action) {
  const label = config.scheduleLabel ?? "com.muse-social.pickup";
  const plistPath = path.join(os.homedir(), "Library/LaunchAgents", `${label}.plist`);
  const target = `gui/${process.getuid()}`;
  const times = Object.values(config.pickups).map((t) => {
    const [h, m] = t.split(":").map(Number);
    return `      <dict><key>Hour</key><integer>${h}</integer><key>Minute</key><integer>${m}</integer></dict>`;
  });
  const log = path.join(root, "logs", "pickup.log");
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${esc(process.execPath)}</string>
    <string>${esc(path.join(root, "bin", "muse-social.mjs"))}</string>
    <string>run</string>
  </array>
  <key>WorkingDirectory</key><string>${esc(root)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${esc(process.env.PATH ?? "/usr/bin:/bin")}</string></dict>
  <key>StartCalendarInterval</key>
  <array>
${times.join("\n")}
  </array>
  <key>StandardOutPath</key><string>${esc(log)}</string>
  <key>StandardErrorPath</key><string>${esc(log)}</string>
</dict>
</plist>
`;
  if (action === "print") return console.log(plist);
  if (action === "install") {
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.mkdirSync(path.dirname(plistPath), { recursive: true });
    spawnSync("launchctl", ["bootout", target, plistPath], { stdio: "ignore" });
    fs.writeFileSync(plistPath, plist);
    const res = spawnSync("launchctl", ["bootstrap", target, plistPath], { stdio: "inherit" });
    if (res.status !== 0) throw new Error("launchctl bootstrap failed");
    return console.log(`Pickups scheduled at ${Object.values(config.pickups).join(" and ")}. Log: ${log}`);
  }
  if (action === "uninstall") {
    spawnSync("launchctl", ["bootout", target, plistPath], { stdio: "ignore" });
    fs.rmSync(plistPath, { force: true });
    return console.log("Pickups unscheduled.");
  }
  console.log("schedule install | uninstall | print");
}
