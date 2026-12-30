#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig, loadAll, duePosts, markPosted, markFailed } from "../lib/queue.mjs";
import { serve } from "../lib/server.mjs";
import { buildConfig, findMuse, isLoaded, launchAgent, parseTimes } from "../lib/setup.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [cmd, ...args] = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : (args[i + 1] ?? "");
};

const USAGE = `muse-social <command>

  setup [--handle @me] [--pickups "09:00, 18:00"] [--yes]
                            set up this computer: config, pickups, always-on web page
  doctor                    check the setup and say what's left
  uninstall                 stop the pickups and the web page (keeps your posts)

  list                      every post: queued, posted, failed
  due [--json]              approved posts whose pickup time has passed
  done <id> [--url URL]     move a post to posted/ (Muse calls this)
  fail <id> --reason TEXT   move a post to failed/ (Muse calls this)
  run                       one pickup: hand due posts to Muse (the schedule calls this)
  serve [--port 4321]       web view of the schedule`;

const configFile = path.join(root, "config.json");
const config = ["list", "due", "done", "fail", "run", "serve", "doctor"].includes(cmd) ? loadConfig(root) : null;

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
  case "setup":
    await setup().catch((e) => { console.error(`\nSetup stopped: ${e.message}`); process.exitCode = 1; });
    break;
  case "doctor":
    process.exitCode = (await doctor(config)) ? 0 : 1;
    break;
  case "uninstall":
    for (const a of Object.values(agents({ pickups: {} }))) launchAgent("uninstall", a);
    console.log("Pickups and the web page are stopped. Your posts and config.json are untouched; delete this folder to remove everything.");
    break;
  default:
    console.log(USAGE);
}

// The two background jobs: a pickup at each pickup time, and the web page, kept running.
function agents(cfg) {
  return {
    pickup: { label: "com.muse-social.pickup", root, args: ["run"], log: path.join(root, "logs", "pickup.log"), schedule: Object.values(cfg.pickups) },
    page: { label: "com.muse-social.page", root, args: ["serve"], log: path.join(root, "logs", "page.log"), keepAlive: true },
  };
}

async function setup() {
  const interactive = process.stdin.isTTY && !args.includes("--yes");
  const rl = interactive ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
  const ask = async (q, def) => (rl ? (await rl.question(`${q}${def ? ` [${def}]` : ""}: `)).trim() || def : def);
  const yes = async (q, def) => /^y/i.test(await ask(`${q} (y/n)`, def ? "y" : "n"));

  console.log("\nmuse-social setup. Press Enter to keep the value in [brackets].\n");
  const existing = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, "utf8")) : {};
  const oldHandle = Object.values(existing.accounts ?? {})[0]?.handle;

  let handle = flag("handle") ?? (await ask("Instagram account to post to, like @yourname", oldHandle !== "@your_handle" ? oldHandle : undefined));
  while (!handle?.replace(/^@+/, "")) {
    if (!rl) throw new Error("setup needs --handle @yourname");
    handle = await ask("Instagram account to post to, like @yourname");
  }
  let times;
  for (let text = flag("pickups") ?? (await ask("Pickup times (24-hour, comma separated)", Object.values(existing.pickups ?? {}).sort().join(", ") || "09:00, 18:00")); !times;) {
    try { times = parseTimes(text); } catch (e) {
      if (!rl) throw e;
      console.log(`  ${e.message}`);
      text = await ask("Pickup times (24-hour, comma separated)", "09:00, 18:00");
    }
  }

  const cfg = buildConfig(existing, { handle, times });
  fs.writeFileSync(configFile, JSON.stringify(cfg, null, 2) + "\n");
  fs.mkdirSync(path.join(root, "queue"), { recursive: true });
  console.log(`\n✓ Saved config.json: ${Object.values(cfg.accounts)[0].handle}, pickups at ${times.join(" and ")}`);

  // launchd jobs don't load shell profiles, so make sure the pickup job can find muse.
  const muse = findMuse(cfg.muse?.command);
  if (muse) process.env.PATH = `${path.dirname(muse)}:${process.env.PATH}`;
  const { pickup, page } = agents(cfg);
  launchAgent("install", pickup);
  launchAgent("install", page);
  console.log(`✓ Pickups scheduled; the web page starts with your Mac and stays on`);

  if (muse && rl && (await yes("\nOpen Muse now to sign in and trust this folder? Do this once", true))) {
    console.log("\nIn Muse: trust this folder, sign in, then type /mcp and check Instagram is listed. Quit Muse when done to come back here.\n");
    spawnSync(muse, [], { cwd: root, stdio: "inherit" });
  }
  if (rl && findMuse("tailscale") && (await yes("\nShare the page with your other devices over Tailscale?", false))) {
    spawnSync("tailscale", ["serve", "--bg", `--https=${cfg.port}`, `http://127.0.0.1:${cfg.port}`], { stdio: "inherit" });
  }
  rl?.close();

  console.log("");
  const ok = await doctor(cfg);
  if (ok && interactive) spawnSync("open", [`http://localhost:${cfg.port}`]);
  process.exitCode = ok ? 0 : 1;
}

async function doctor(cfg) {
  const lines = [];
  const check = (ok, text, fix) => { lines.push(`${ok ? "✓" : "✗"} ${text}${ok || !fix ? "" : `\n    ${fix}`}`); return ok; };
  const handle = Object.values(cfg.accounts ?? {})[0]?.handle;
  let ok = check(handle && handle !== "@your_handle", `Posting to ${handle}, pickups at ${Object.values(cfg.pickups ?? {}).join(" and ")}`, "Run: node bin/muse-social.mjs setup");

  const muse = findMuse(cfg.muse?.command);
  ok = check(!!muse, muse ? `Muse Code installed (${muse})` : "Muse Code isn't installed", "Install: curl -fsSL https://dev.meta.ai/install.sh | bash   then run setup again") && ok;
  ok = check(isLoaded("com.muse-social.pickup"), "Pickups scheduled", "Run: node bin/muse-social.mjs setup") && ok;

  const url = `http://localhost:${cfg.port ?? 4321}`;
  let up = false;
  for (let i = 0; i < 10 && !up; i++) {
    up = await fetch(`http://127.0.0.1:${cfg.port ?? 4321}/api/posts`).then((r) => r.ok, () => false);
    if (!up) await new Promise((r) => setTimeout(r, 300));
  }
  ok = check(up, up ? `Web page running at ${url}` : "Web page isn't running", `Run: node bin/muse-social.mjs setup   (log: logs/page.log)`) && ok;

  console.log(lines.join("\n"));
  console.log(`
Still to do by hand, once:
  • Sign in to Muse and trust this folder: cd ${root} && muse
  • Connect Instagram in Muse (Settings → Connectors → Instagram, or /mcp in muse), using ${handle ?? "your account"}.

Then add posts with New post at ${url}, or drop folders into queue/.`);
  return ok;
}
