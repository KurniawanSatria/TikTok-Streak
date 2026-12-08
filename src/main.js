import readline from "node:readline";
import fs from "node:fs";
import path from "node:path";
import * as log from "./log.js";
import { listSessions, readCookies, writeCookies, sessionDbPath, SESSION_DIR } from "./sessions.js";
import { AutoStreakClient } from "./client.js";
import { browserLogin } from "./browser_login.js";
import { DEFAULTS, readSettings, writeSettings } from "./settings.js";

console.clear();

function _input() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const buffered = [];
  let waiting = null;
  rl.on("line", (line) => {
    if (waiting) { const done = waiting; waiting = null; done(line); }
    else buffered.push(line);
  });
  rl.on("close", () => { if (waiting) { const done = waiting; waiting = null; done(null); } });
  const next = () => (buffered.length ? Promise.resolve(buffered.shift()) : new Promise((r) => { waiting = r; }));
  return { rl, next, ask: async (q) => { if (q) process.stdout.write(q); return next(); } };
}

const _parseTimes = (v) => String(v || "").split(",").map((t) => t.trim()).filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
const _settingsText = (s) => {
  const v = { ...DEFAULTS, ...readSettings(s) };
  return v.times.join(", ");
};
const COMMANDS = "commands: login [name] | list | start [username] | close [username] | remove <username> | settings [username] [HH:MM,HH:MM] | stop";

async function _runAll() {
  const bots = {};
  const botInstances = {};
  const _done = new Set();

  const _start = (username) => {
    if (bots[username] && !_done.has(username)) return;
    let bot;
    try {
      bot = new AutoStreakClient({ username, managed: true });
    } catch (e) {
      log.error("autostreak", `can't start ${username}: ${e.message}`);
      return;
    }
    log.info("autostreak", `starting session: ${username}`);
    botInstances[username] = bot;
    _done.delete(username);
    bots[username] = bot.run().finally(() => _done.add(username));
  };

  const _closeSession = async (username) => {
    const bot = botInstances[username];
    if (bot) {
      try { await bot.closeSession(); }
      catch (e) { log.warn("autostreak", `error closing session ${username}: ${e}`); }
    }
    log.ok("autostreak", `session ${username} closed`);
  };

  const _stopSession = async (username) => {
    const bot = botInstances[username];
    if (bot) bot.stop();
    await bots[username];
    log.ok("autostreak", `session ${username} stopped`);
  };

  const _removeSession = async (username) => {
    if (!listSessions().includes(username)) throw new Error(`unknown session: ${username}`);
    await _stopSession(username);
    await _closeSession(username);
    fs.rmSync(path.join(SESSION_DIR, `${username}.json`), { force: true });
    fs.rmSync(sessionDbPath(username), { force: true });
    delete bots[username];
    delete botInstances[username];
    _done.delete(username);
    log.ok("autostreak", `session ${username} deleted`);
  };

  const _pick = async (ask, candidates, what) => {
    if (candidates.length === 1) return candidates[0];
    log.info("autostreak", `choose a session to ${what}:`);
    for (const [i, name] of candidates.entries()) log.info("autostreak", `  ${i + 1}. ${name}`);
    const choice = String((await ask("")) || "").trim();
    if (/^\d+$/.test(choice)) {
      const name = candidates[parseInt(choice) - 1];
      if (name) return name;
      log.warn("autostreak", "invalid number");
    }
    return candidates.includes(choice) ? choice : null;
  };

  const sessions = listSessions();
  if (!sessions.length) {
    log.warn("autostreak", "no session found. Type `login` to scan a QR (or drop cookies in session/<name>.json)");
  } else {
    for (const s of sessions) _start(s);
  }

  const { rl, next, ask } = _input();
  log.info("autostreak", COMMANDS);

  let stopping = false;
  while (true) {
    const line = await next();
    if (line === null) break;
    const [cmd, ...rest] = line.trim().split(/\s+/);
    const c = (cmd || "").toLowerCase();

    if (c === "login") {
      const saved = await browserLogin(rest[0] || null, ask)
        .catch((e) => { log.error("login", String(e)); return null; });
      if (saved) _start(saved.username);
    } else if (c === "list") {
      if (!listSessions().length) log.info("autostreak", "no sessions");
      for (const name of Object.keys(bots)) {
        log.info("autostreak", `  ${name}: ${_done.has(name) ? "stopped" : "active"}`);
      }
    } else if (c === "start") {
      const targets = rest[0] ? [rest[0]] : listSessions();
      for (const name of targets) {
        if (!listSessions().includes(name)) { log.warn("autostreak", `session not found: ${name}`); continue; }
        _start(name);
      }
    } else if (c === "close") {
      const active = Object.keys(bots).filter((n) => !_done.has(n));
      if (!active.length) { log.info("autostreak", "no active sessions to close"); continue; }
      const target = rest[0] || await _pick(ask, active, "close");
      if (!target) continue;
      if (!(target in bots)) { log.warn("autostreak", `session not found: ${target}`); continue; }
      await _closeSession(target);
    } else if (c === "remove") {
      if (!rest[0]) { log.warn("autostreak", "usage: remove <username>"); continue; }
      await _removeSession(rest[0]).catch((e) => log.error("autostreak", e.message));
    } else if (c === "settings") {
      const [target, times] = rest;
      if (!target) {
        for (const s of listSessions()) log.info("autostreak", `  ${s}: ${_settingsText(s)}`);
        continue;
      }
      if (!listSessions().includes(target)) { log.warn("autostreak", `session not found: ${target}`); continue; }
      if (!times) { log.info("autostreak", `${target}: ${_settingsText(target)}`); continue; }
      const t = _parseTimes(times);
      if (!t.length) { log.warn("autostreak", "jam harus format HH:MM, misal 22:00,00:00"); continue; }
      writeSettings(target, { times: t });
      log.ok("autostreak", `${target}: ${_settingsText(target)}`);
    } else if (c === "stop") {
      stopping = true;
      for (const name of Object.keys(bots)) botInstances[name]?.stop();
      break;
    } else if (c) {
      log.info("autostreak", COMMANDS);
    }
  }
  rl.close();
  if (stopping) process.exit(0);
}

function _importCookies(filePath) {
  try {
    const p = writeCookies(readCookies(filePath));
    log.ok("cookies", `imported to ${p}, restart the bot to apply`);
  } catch (e) {
    log.error("cookies", String(e));
    process.exit(1);
  }
}

const args = process.argv.slice(2);

if (args[0] === "cookies") {
  _importCookies(args[1] || "cookies.json");
} else if (args[0] === "login") {
  const { rl, ask } = _input();
  browserLogin(args[1] || null, ask)
    .then(() => { rl.close(); process.exit(0); })
    .catch((e) => { log.error("login", String(e)); process.exit(1); });
} else if (args[0] === "session") {
  for (const s of listSessions()) log.info("autostreak", `session: ${s}`);
} else {
  void _runAll().catch((e) => log.error("autostreak", String(e)));
}
