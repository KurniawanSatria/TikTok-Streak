import { getPendingStrangers } from "../core/api.js";
import { readSettings } from "../settings.js";

let MESSAGE = ["STRIK","STREAK","API"];

let RECIPIENTS = [];

const WIB = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit", minute: "2-digit", hour12: false,
  hourCycle: "h23",
});

const TIMES = ["22:00"];

const QUOTES_URL = "https://quotes.liupurnomo.com/api/quotes?category=motivasi&page=1";

let QUOTES = [];

const _cfg = (bot) => readSettings(bot?._activeSession || "");
const _times = (bot) => {
  const t = _cfg(bot).times;
  // one streak a day: only the first configured hour is used, the rest are ignored
  return Array.isArray(t) && t.length ? [t[0]] : TIMES;
};

let CONFIRM_WAIT = 3000;
const SEND_TIMEOUT = 15000;
const CONFIRM_POLL_INTERVAL = 50;

const STATE = Symbol.for("autostreak.scheduler.state");

export async function onStart(bot) {
  const state = bot[STATE] || (bot[STATE] = { started: false, sent: new Set(), usernames: null });
  if (state.started) return;
  state.started = true;
  // no /autostreak on needed: every dm the account already has goes on the list by itself
  await _sync(bot).catch((e) => console.error(`[scheduler] sync: ${e.message || e}`));
  bot._schedulerTask = _loop(bot, state).catch(e => {
    console.error(`[scheduler] loop stopped: ${e}`);
    state.started = false;
  });
}

export function __setRecipientsForTest(recipients, messages) {
  RECIPIENTS = recipients.slice();
  if (messages) MESSAGE = Array.isArray(messages) ? messages : [messages];
}

export function __setConfirmWaitForTest(ms) {
  CONFIRM_WAIT = ms;
}

export function __setQuotesForTest(quotes) {
  QUOTES = Array.isArray(quotes) ? quotes : [];
}

async function _waitForEcho(bot, clientId) {
  const deadline = Date.now() + CONFIRM_WAIT;
  while (true) {
    const echo = bot._sentEcho?.[clientId];
    if (echo && echo.msg_id) return true;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    await new Promise(r => setTimeout(r, Math.min(CONFIRM_POLL_INTERVAL, remaining)));
  }
}

function _db(bot) {
  const db = bot._msgDb;
  if (!db) return null;
  db.exec("CREATE TABLE IF NOT EXISTS recipients(uid TEXT PRIMARY KEY, username TEXT)");
  db.exec("CREATE TABLE IF NOT EXISTS optout(uid TEXT PRIMARY KEY)");
  db.exec("CREATE TABLE IF NOT EXISTS sent(uid TEXT, ts INTEGER)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_sent ON sent(uid, ts)");
  return db;
}

export function syncRecipients(bot, conversations) {
  const db = _db(bot);
  if (!db || !bot._ownUserId) return 0;
  const upsert = db.prepare("INSERT OR REPLACE INTO recipients(uid, username) VALUES (?,?)");
  const skip = new Set(db.prepare("SELECT uid FROM optout").all().map((r) => r.uid));
  let n = 0;
  for (const c of conversations || []) {
    const uid = _uidFromConv(c.conv_id || "", bot._ownUserId);
    if (!uid || uid === bot._ownUserId || skip.has(uid)) continue;
    upsert.run(uid, c.name || "");
    n++;
  }
  return n;
}

function _targets(bot) {
  if (RECIPIENTS.length) return RECIPIENTS.map(uid => ({ uid, username: "" }));
  const db = _db(bot);
  if (!db) return [];
  return db.prepare("SELECT uid, username FROM recipients ORDER BY username, uid").all()
    .map(r => ({ uid: r.uid, username: r.username || "" }));
}

async function _quotes(total) {
  if (QUOTES.length) return QUOTES;
  try {
    const res = await fetch(`${QUOTES_URL}&limit=${total}`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    return (Array.isArray(body.data) ? body.data : [])
      .map((q) => String(q.text || "").trim())
      .filter(Boolean);
  } catch (e) {
    console.error(`[scheduler] quotes fetch failed: ${e}`);
    return [];
  }
}

const _wibDay = (ms = Date.now()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

// consecutive days with at least one send, ending today (or yesterday while today has not sent yet)
export function streakDays(db, uid) {
  let days;
  try { days = db.prepare("SELECT DISTINCT date(ts / 1000, 'unixepoch', '+7 hours') d FROM sent WHERE uid = ?").all(uid).map((r) => r.d); }
  catch { return 0; }
  const set = new Set(days);
  let at = Date.parse(_wibDay() + "T00:00:00Z");
  if (!set.has(_wibDay(at))) at -= 86400000;
  let n = 0;
  while (set.has(_wibDay(at))) { n++; at -= 86400000; }
  return n;
}

export function totalStreak(db, uids) {
  return uids.reduce((sum, uid) => sum + streakDays(db, uid), 0);
}

const _streakText = (quote) => quote ? `streak for today\n\n${quote}` : MESSAGE[Math.floor(Math.random() * MESSAGE.length)];

export async function onMessage(bot, msg) {
  const text = msg.text.trim();
  if (text.toLowerCase() === "/blast") await _send(bot, bot[STATE]);

  // /liststreak: who is on the list, from the same table the scheduler reads
  if (/^\/liststreak$/i.test(text) && msg.sender_id && msg.conv_id?.startsWith("0:1:")) {
    const db = _db(bot);
    if (!db) return;
    try {
      const rows = db.prepare("SELECT uid, username FROM recipients ORDER BY username, uid").all();
      const body = rows.map((r, i) => `${i + 1}. ${r.username ? "@" + r.username : r.uid} - ${streakDays(db, r.uid)} hari`).join("\n");
      const total = totalStreak(db, rows.map((r) => r.uid));
      await bot.sendMessage({
        convId: msg.conv_id,
        text: `Autostreak list (${rows.length}) - total ${total} hari streak - kirim ${_times(bot).join(" and ")} WIB\n${body || "(kosong)"}`,
      });
    } catch (e) {
      console.error(`[scheduler] liststreak: ${e}`);
    }
    return;
  }

  const cmd = text.match(/^\/autostreak(?:\s+(on|off))?$/i);
  if (!cmd || !msg.sender_id || !msg.conv_id || !msg.conv_id.startsWith("0:1:")) return;

  const db = _db(bot);
  if (!db) return;
  const action = (cmd[1] || "").toLowerCase();
  try {
    if (action === "on" || action === "off") {
      const profile = typeof bot.getUser === "function" ? await bot.getUser(msg.sender_id) : null;
      if (action === "on") {
        db.prepare("DELETE FROM optout WHERE uid = ?").run(msg.sender_id);
        db.prepare("INSERT OR REPLACE INTO recipients(uid, username) VALUES (?,?)")
          .run(msg.sender_id, profile?.unique_id || "");
      } else {
        // opt out sticks, otherwise the next auto-sync would put them straight back
        db.prepare("INSERT OR REPLACE INTO optout(uid) VALUES (?)").run(msg.sender_id);
        db.prepare("DELETE FROM recipients WHERE uid = ?").run(msg.sender_id);
      }
    }
    const reply = action === "on"
      ? `Autostreak enabled. You're on the list - streaks go out at ${_times(bot).join(" and ")} WIB.`
      : action === "off"
        ? "Autostreak disabled. You've been removed from the list."
        : "usage: /autostreak on | /autostreak off";
    await bot.sendMessage({ convId: msg.conv_id, text: reply });
  } catch (e) {
    console.error(`[scheduler] autostreak: ${e}`);
  }
}

async function _sync(bot) {
  if (typeof bot.getConversations !== "function") return;
  const conversations = await bot.getConversations();
  const n = syncRecipients(bot, conversations);
  console.log(`[scheduler] sync: ${n} dm di daftar`);
}

async function _loop(bot, state) {
  let lastSync = Date.now();
  while (true) {
    const now = new Date();
    // conversations can appear later; refresh the list now and then
    if (Date.now() - lastSync > 10 * 60 * 1000) {
      lastSync = Date.now();
      await _sync(bot).catch((e) => console.error(`[scheduler] sync: ${e.message || e}`));
    }
    const parts = WIB.format(now).split(/[:\s]/);
    const hh = parseInt(parts[0]) || 0;
    const mm = parseInt(parts[1]) || 0;

    for (const t of _times(bot)) {
      const [th, tm] = t.split(":").map(Number);
      const diffMin = (hh - th) * 60 + (mm - tm);
      if (diffMin >= 0 && diffMin < 60) {
        const key = `${now.toDateString()} ${t}`;
        if (!state.sent.has(key)) {
          state.sent.add(key);
          try { await _send(bot, state); } catch (e) { console.error(`[scheduler] send failed: ${e}`); }
        }
      }
    }
    await new Promise(r => setTimeout(r, 30000));
  }
}


function _convIdFor(bot, id) {
  if (id.includes(":")) return id;
  const [a, b] = BigInt(bot._ownUserId) < BigInt(id) ? [bot._ownUserId, id] : [id, bot._ownUserId];
  return `0:1:${a}:${b}`;
}

function _uidFromConv(convId, ownUserId) {
  const parts = convId.split(":");
  if (parts.length !== 4 || !convId.startsWith("0:1:")) return "";
  if (parts[2] === ownUserId) return parts[3];
  if (parts[3] === ownUserId) return parts[2];
  return "";
}

async function _usernameMap(bot, state) {
  if (state.usernames) return state.usernames;
  const ids = new Set(Object.keys(bot._userCache || {}));
  let conversations;
  try { conversations = await bot.getConversations(); } catch {}
  for (const c of conversations || []) {
    const uid = _uidFromConv(c.conv_id, bot._ownUserId);
    if (uid && uid !== bot._ownUserId) ids.add(uid);
  }
  if (bot._cookies) {
    try {
      for (const e of await getPendingStrangers(bot._cookies, bot._ownUserId)) {
        if (e.uid && e.uid !== bot._ownUserId) ids.add(e.uid);
      }
    } catch {}
  }

  const map = {};
  for (const uid of ids) {
    const profile = typeof bot.getUser === "function" ? await bot.getUser(uid) : null;
    if (profile?.unique_id) map[profile.unique_id.toLowerCase()] = uid;
  }
  state.usernames = map;
  return map;
}

async function _resolveConvId(bot, id, conversations, state) {
  if (!/^\d+$/.test(id) && !id.includes(":")) {
    const map = await _usernameMap(bot, state);
    const uid = map[id.replace(/^@/, "").toLowerCase()];
    if (!uid) {
      console.error(`[scheduler] username "${id}" not found (belum ada chat/percakapan)`);
      return "";
    }
    return _convIdFor(bot, uid);
  }

  if (id.includes(":") || typeof bot.getConversations !== "function") {
    return _convIdFor(bot, id);
  }

  try {
    const list = conversations || await bot.getConversations();
    const conversation = list.find((entry) => {
      if (!entry.conv_id || !entry.conv_id.startsWith("0:1:")) return false;
      const parts = entry.conv_id.split(":");
      return parts.length === 4 &&
        (parts[2] === id || parts[3] === id) &&
        (parts[2] === bot._ownUserId || parts[3] === bot._ownUserId);
    });
    return conversation?.conv_id || _convIdFor(bot, id);
  } catch (e) {
    console.error(`[scheduler] couldn't load conversations: ${e}`);
    return _convIdFor(bot, id);
  }
}

async function _send(bot, state) {
  let ok = 0;
  const failed = [];
  const pending = [];
  const targets = _targets(bot);
  const quotes = targets.length ? await _quotes(targets.length) : [];
  let quoteIdx = 0;
  let conversations;
  if (typeof bot.getConversations === "function" && targets.some(t => !t.uid.includes(":"))) {
    try {
      conversations = await bot.getConversations();
    } catch (e) {
      console.error(`[scheduler] couldn't load conversations: ${e}`);
    }
  }

  for (const target of targets) {
    const id = target.uid;
    let convId;
    try {
      convId = await _resolveConvId(bot, id, conversations, state);
      if (!convId) throw new Error("no conversation id");
      const text = _streakText(quotes.length ? quotes[quoteIdx++ % quotes.length] : "");
      let timer;
      let result;
      try {
        result = await Promise.race([
          bot.sendMessage({ convId, text }),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`send timeout ${SEND_TIMEOUT}ms`)), SEND_TIMEOUT);
            timer.unref?.();
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      if (!Array.isArray(result) || result.length < 2 || !result[1]) {
        throw new Error("sendMessage returned an invalid result");
      }
      ok++;
      pending.push({ id, convId, clientId: result[1] });
    } catch (e) {
      failed.push(id);
      console.error(`[scheduler] failed ${convId || id}: ${e}`);
    }
  }

  const unconfirmed = [];
  for (const { id, convId, clientId } of pending) {
    if (await _waitForEcho(bot, clientId)) {
      console.log(`[scheduler] delivered   ${convId}`);
      try { _db(bot).prepare("INSERT INTO sent(uid, ts) VALUES (?,?)").run(id, Date.now()); } catch {}
    } else {
      unconfirmed.push(id);
      console.log(`[scheduler] UNCONFIRMED ${convId} (belum ada chat/percakapan?)`);
    }
  }

  const summary = `[scheduler] done: ${ok - unconfirmed.length} delivered, ${unconfirmed.length} unconfirmed, ${failed.length} failed`;
  console.log(summary);
  if (unconfirmed.length) console.log(`[scheduler] unconfirmed ids: ${unconfirmed.join(", ")}`);
  if (failed.length) console.log(`[scheduler] failed ids: ${failed.join(", ")}`);
}
