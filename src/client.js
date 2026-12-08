import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { WebSocket } from "ws";
import lz4 from "lz4js";
import { DatabaseSync } from "node:sqlite";
import * as config from "./config.js";
import * as _log from "./log.js";
import { listSessions as _listSessions, loadSession, sessionDbPath } from "./sessions.js";
import {
  buildWsPacket,
  buildReactionPacket,
  buildDeletePacket,
  buildDeleteEveryonePacket,
  buildVideoSharePacket,
} from "./core/proto.js";
import {
  getOwnUserId,
  getUserProfiles,
  getItemDetail,
  getMusicDetail,
  getConversations,
  getGroupNames,
  getConversationHistory,
  getPendingStrangers,
  acceptStranger,
  blockUser,
  ackConversation,
} from "./core/api.js";

export const __dirname = path.dirname(fileURLToPath(import.meta.url));
const _USER_CACHE_TTL = 60;

class _BotRestart extends Error {}
class _BotStop extends Error {}

function _avatarUrl(p) {
  const a = p?.avatars?.avatar_thumb || p?.avatars?.avatar_medium || p?.avatars?.avatar_larger ||
    p?.avatar_thumb || p?.avatar_medium || p?.avatar_larger || p?.avatar_url || p?.avatar;
  return (typeof a === "string" ? a : a?.url_list?.[0]) || "";
}

export class AutoStreakClient {
  constructor({ username = null, managed = false, plugins = true } = {}) {
    this._cookies = {};
    this._managed = managed;
    this._pluginsEnabled = plugins;
    this.connected = false;
    if (username) {
      const here = __dirname;
      const cand = [path.join(here, "session"), path.join(here, "..", "session")]
        .find(p => fs.existsSync(path.join(p, `${username}.json`)));
      if (cand) {
        this._cookies = loadSession(username);
        if (!this._cookies) throw new Error(`session file ${username}.json is unreadable`);
        this._activeSession = username;
      } else {
        this._activeSession = username;
      }
    } else {
      this._cookies = { ...config.COOKIES };
      this._activeSession = null;
    }

    const cookie = Object.entries(this._cookies).map(([k, v]) => `${k}=${v}`).join("; ");

    this._wsUrl = config.WS_URL;
    this._headers = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      "Origin": "https://www.tiktok.com",
      "Cookie": cookie,
      "Pragma": "no-cache",
      "Cache-Control": "no-cache",
      "Accept-Encoding": "gzip, deflate, br",
      "Accept-Language": "es-ES,es;q=0.9",
    };
    this._subprotocols = ["binary", "base64", "pbbp2"];
    this.websocket = null;
    this._ownUserId = "";
    this._plugins = {};
    this._pluginMtimes = {};
    this._userCache = {};
    this._groupNames = {};
    this._groupNamesLoaded = false;
    this._acceptedStrangers = new Set();
    this._strangerFailCounts = {};
    this._sentEcho = {};
    this._lastAck = new Map();
    this._initMsgDb();
  }

  _pluginsDir() {
    const here = __dirname;
    const candidates = [
      path.join(here, "src", "plugins"),
      path.join(here, "plugins"),
    ];
    for (const p of candidates) if (fs.existsSync(p)) return p;
    return candidates[0];
  }

  async _loadPlugins() {
    const pdir = this._pluginsDir();
    const current = new Set();
    let files;
    try { files = fs.readdirSync(pdir); } catch { return; }
    for (const fname of files) {
      if (!fname.endsWith(".js") || fname.startsWith("_")) continue;
      const name = fname.slice(0, -3);
      const full = path.join(pdir, fname);
      const mtime = fs.statSync(full).mtimeMs;
      current.add(name);
      if (!(name in this._plugins) || this._pluginMtimes[name] !== mtime) {
        const action = name in this._plugins ? "modified" : "new";
        try {
          const mod = await import(`file://${full}?t=${mtime}`);
          this._plugins[name] = mod;
          this._pluginMtimes[name] = mtime;
          _log.plugin("autostreak", action, name);
        } catch (e) {
          _log.error("autostreak", `error loading plugin ${name}: ${e}`);
        }
      }
    }
    for (const name of Object.keys(this._plugins)) {
      if (!current.has(name)) {
        delete this._plugins[name];
        delete this._pluginMtimes[name];
        _log.plugin("autostreak", "deleted", name);
      }
    }
  }

  _initMsgDb() {
    const here = __dirname;
    const dbPath = this._activeSession
      ? sessionDbPath(this._activeSession)
      : fs.existsSync(path.join(here, "session")) ? path.join(here, "messages.db") : path.join(here, "..", "messages.db");
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this._msgDb = new DatabaseSync(dbPath);
    try {
      this._msgDb.exec(`
        CREATE TABLE IF NOT EXISTS messages (
          msg_id TEXT PRIMARY KEY,
          conv_id TEXT,
          sender_id TEXT,
          awe_type INTEGER,
          ts INTEGER,
          data TEXT
        )
      `);
      this._msgDb.exec("CREATE INDEX IF NOT EXISTS idx_conv ON messages(conv_id, ts)");
    } catch (e) {
      try { this._msgDb.close(); } catch {}
      throw e;
    }
  }

  _storeMsg(msg) {
    const msgId = String(msg.msg_id || "");
    if (!msgId) return;
    const proto = msg.proto || {};
    const rawTs = proto["4"] || proto["10"] || 0;
    const ts = typeof rawTs === "bigint" ? Number(rawTs) : rawTs;
    const json = JSON.stringify(msg, (_k, v) =>
      typeof v === "bigint" ? (v <= 0x1FFFFFFFFFFFFFn ? Number(v) : v.toString()) : v
    );
    this._msgDb.prepare(
      "INSERT OR REPLACE INTO messages(msg_id, conv_id, sender_id, awe_type, ts, data) VALUES (?,?,?,?,?,?)",
    ).run(msgId, msg.conv_id || "", msg.sender_id || "", msg.awe_type || 0, ts, json);
    const clientMsgId = msg.client_msg_id ? String(msg.client_msg_id) : "";
    if (clientMsgId && clientMsgId !== msgId) {
      this._msgDb.prepare(
        "INSERT OR REPLACE INTO messages(msg_id, conv_id, sender_id, awe_type, ts, data) VALUES (?,?,?,?,?,?)",
      ).run(clientMsgId, msg.conv_id || "", msg.sender_id || "", msg.awe_type || 0, ts, json);
    }
    const count = this._msgDb.prepare("SELECT COUNT(*) as c FROM messages").get().c;
    if (count > 1000) {
      this._msgDb.prepare(
        `DELETE FROM messages WHERE msg_id IN (
          SELECT msg_id FROM messages ORDER BY ts ASC LIMIT ?
        )`,
      ).run(count - 1000);
    }
  }

  getMessage(msgId) {
    if (msgId in this._sentEcho) return this._sentEcho[msgId];
    const row = this._msgDb.prepare("SELECT data FROM messages WHERE msg_id = ?").get(String(msgId));
    return row ? JSON.parse(row.data) : null;
  }

  getMessages(convId, limit = 50) {
    const rows = this._msgDb.prepare("SELECT data FROM messages WHERE conv_id = ? ORDER BY ts DESC LIMIT ?").all(convId, limit);
    return rows.map(r => JSON.parse(r.data));
  }

  async fetchHistoryRaw(convId, count = 20, cursor = 0, convShortId = 0, convType = 10011) {
    return await getConversationHistory(convId, count, cursor, convShortId, convType, this._cookies);
  }

  async fetchHistory(convId, count = 20, cursor = 0, convShortId = 0, convType = 10011) {
    const raw = await this.fetchHistoryRaw(convId, count, cursor, convShortId, convType);
    return this._parseHistoryResponse(raw);
  }

  _parseHistoryResponse(raw) {
    function readVarint(buf, pos) {
      let r = 0n, sh = 0n;
      while (pos < buf.length) {
        const b = buf[pos]; pos++;
        r |= BigInt(b & 0x7f) << sh; sh += 7n;
        if (!(b & 0x80)) break;
      }
      return [r <= 0x1FFFFFFFFFFFFFn ? Number(r) : r, pos];
    }
    function skip(buf, pos, wtype) {
      if (wtype === 0) [, pos] = readVarint(buf, pos);
      else if (wtype === 2) { const [ln, p] = readVarint(buf, pos); pos = p + ln; }
      else if (wtype === 1) pos += 8;
      else if (wtype === 5) pos += 4;
      return pos;
    }
    function parseFields(buf) {
      const fields = {};
      let pos = 0;
      while (pos < buf.length) {
        if (buf[pos] === 0) { pos++; continue; }
        let tag;
        try { [tag, pos] = readVarint(buf, pos); } catch { break; }
        const f = tag >> 3, wt = tag & 7;
        if (wt === 2) {
 let ln;
        try { [ln, pos] = readVarint(buf, pos); } catch { break; }
        (fields[f] = fields[f] || []).push(buf.subarray(pos, pos + ln)); pos += ln;
      } else if (wt === 0) {
        let v;
        try { [v, pos] = readVarint(buf, pos); } catch { break; }
        (fields[f] = fields[f] || []).push(v);
      } else pos = skip(buf, pos, wt);
      }
      return fields;
    }
    const top = parseFields(raw);
    if (!(6 in top)) return [];
    const f6 = parseFields(top[6][0]);
    if (!(301 in f6)) return [];
    const f301 = parseFields(f6[301][0]);
    const msgs = [];
    for (const msgBlob of f301[1] || []) {
      const msg = this._parseHistoryMsg(msgBlob);
      if (msg) { this._storeMsg(msg); msgs.push(msg); }
    }
    return msgs;
  }

  _parseHistoryMsg(data) {
    const p = AutoStreakClient._protoToDict(data);
    const convId = p["1"] || "";
       if (!convId || typeof convId !== "string") return null;
    const aweType = parseInt(p["6"] || 0);
    const senderId = String(p["7"] || "");
    const msgId = String(p["3"] || "");
    let clientMsgId = "";
    for (const extra of p["9"] || []) {
      if (typeof extra === "object" && extra["1"] === "s:client_message_id") {
        clientMsgId = extra["2"] || "";
        break;
      }
    }
    const contentRaw = p["8"] || "";
    let text = "";
    let videoId = "", videoCreator = "";
    let musicId = "", musicTitle = "";
    if (typeof contentRaw === "string") {
      try {
        const obj = JSON.parse(contentRaw);
        text = obj.text || "";
        const awe = obj.aweType || aweType;
        if (awe in [800, 810]) {
          videoId = String(obj.itemId || "");
          videoCreator = String(obj.uid || "");
        } else if (awe === 22) {
          musicId = String(obj.music_id || "");
          musicTitle = obj.title || "";
        }
      } catch { text = contentRaw; }
    }
    const isGroup = !convId.startsWith("0:1:");
    return {
      conv_id: convId,
      sender_id: senderId,
      is_group: isGroup,
      text,
      sec_uid: p["14"] || "",
      msg_id: msgId,
      msg_type: 0,
      awe_type: aweType,
      video_id: videoId,
      video_creator: videoCreator,
      music_id: musicId,
      music_title: musicTitle,
      sticker_id: "", sticker_type: 0, sticker_origin_video_id: "",
      sticker_creator_uid: "", sticker_url: "",
      voice_id: "", voice_duration: "",
      live_room_id: "", live_owner_id: "", live_owner_name: "",
      comment_text: "", comment_video_id: "", comment_author_name: "", comment_sticker_url: "",
      profile_uid: "", profile_sec_uid: "", profile_name: "",
      story_item_id: "", story_uid: "", story_title: "",
      greeting_card_text: "",
      group_command: 0, group_added: [], group_removed: [],
      quoted_msg_id: 0, quoted_uid: "", quoted_sec_uid: "",
      quoted_awe_type: 0, quoted_text: "", quoted_video_id: "",
      quoted_video_uid: "", quoted_sticker_id: "", quoted_sticker_url: "",
      proto: p,
      client_msg_id: clientMsgId,
    };
  }

  async getGroupName(convId) {
    if (!this._groupNamesLoaded) {
      try {
        const names = await getGroupNames(this._cookies);
        this._groupNames = { ...this._groupNames, ...names };
      } catch (e) {
        _log.error("autostreak", `error getting group names: ${e}`);
      }
      this._groupNamesLoaded = Object.keys(this._groupNames).length > 0;
    }
    return this._groupNames[convId] || convId;
  }

  async getUser(userId) {
    const entry = this._userCache[userId];
    if (entry && Date.now() - entry.ts < _USER_CACHE_TTL * 1000) return entry.profile;
    try {
      const profiles = await getUserProfiles([userId], this._cookies);
      if (profiles.length > 0) {
        this._userCache[userId] = { profile: profiles[0], ts: Date.now() };
        return profiles[0];
      }
    } catch (e) {
      _log.error("autostreak", `error getting profile ${userId}: ${e}`);
    }
    return entry ? entry.profile : null;
  }

  async getItem(itemId) {
    try { return await getItemDetail(itemId, this._cookies, this._ownUserId); }
    catch (e) { _log.error("autostreak", `error obteniendo video ${itemId}: ${e}`); }
    return null;
  }

  async getMusic(musicId) {
    try { return await getMusicDetail(musicId, this._cookies, this._ownUserId); }
    catch (e) { _log.error("autostreak", `error obteniendo audio ${musicId}: ${e}`); }
    return null;
  }

  async getConversations() {
    return await getConversations(this._cookies);
  }

  async getGroups() {
    const convs = await this.getConversations();
    return convs.filter(c => c.is_group);
  }

  async getPrivateChats() {
    const convs = await this.getConversations();
    return convs.filter(c => !c.is_group);
  }

  async sendMessage({ convId = "", text = "", shortId = 1, quote = null, msg = null, aweType = null } = {}) {
    let isGroup = false;
    if (msg) {
      if (!convId) convId = msg.conv_id;
      isGroup = msg.is_group || false;
      if (!quote) {
        quote = {
          text: msg.text,
          uid: msg.sender_id,
          sec_uid: msg.sec_uid,
          awe_type: msg.awe_type,
          msg_id: msg.msg_id,
          msg_type: msg.msg_type,
        };
      }
    }
    const [packet, msgType, clientId] = buildWsPacket({
      convId, shortId, text,
      deviceId: config.DEVICE_ID,
      sdkMsToken: config.MSG_SDK_MS_TOKEN,
      ttPublicKey: config.TT_PUBLIC_KEY,
      ttClientData: config.TT_CLIENT_DATA,
      quote, isGroup, aweType,
    });
    await this.websocket.send(packet);
    let who = convId;
    try {
      const parts = convId.split(":");
      if (convId.startsWith("0:1:") && parts.length === 4) {
        const other = parts[2] === this._ownUserId ? parts[3] : parts[2];
        const user = await this.getUser(other);
        if (user?.unique_id) who = `@${user.unique_id}`;
      } else {
        const name = await this.getGroupName(convId);
        if (name) who = name;
      }
    } catch {}
    _log.info("send", text ? `[${who}] ${text}` : `[${who}] <non-text msg_type=${msgType}>`);
    this._sentEcho[clientId] = { conv_id: convId, msg_type: Number(msgType), msg_id: 0, client_id: clientId };
    const keys = Object.keys(this._sentEcho);
    while (keys.length > 1000) delete this._sentEcho[keys.shift()];
    return [Number(msgType), clientId];
  }

  async sendVideo(convId, itemId, shortId = 1) {
    const detail = await this.getItem(itemId);
    const [packet, msgType] = buildVideoSharePacket({
      convId, itemDetail: detail,
      deviceId: config.DEVICE_ID,
      sdkMsToken: config.MSG_SDK_MS_TOKEN,
      ttPublicKey: config.TT_PUBLIC_KEY,
      ttClientData: config.TT_CLIENT_DATA,
      shortId,
    });
    await this.websocket.send(packet);
    return Number(msgType);
  }

  async sendReaction({ convId = "", msgType = 0, senderId = "", emoji = "❤️", shortId = 1, msg = null } = {}) {
    if (msg) {
      if (!convId) convId = msg.conv_id;
      if (!msgType) msgType = msg.msg_type;
      if (!senderId) senderId = msg.sender_id;
    }
    const packet = buildReactionPacket({
      convId, msgType, emoji, senderId,
      deviceId: config.DEVICE_ID,
      sdkMsToken: config.MSG_SDK_MS_TOKEN,
      ttPublicKey: config.TT_PUBLIC_KEY,
      ttClientData: config.TT_CLIENT_DATA,
      shortId,
    });
    await this.websocket.send(packet);
  }

  async deleteMessage({ convId = "", msgType = 0, shortId = 1, msg = null } = {}) {
    if (msg) {
      if (!convId) convId = msg.conv_id;
      if (!msgType) msgType = msg.msg_type;
    }
    const packet = buildDeletePacket({
      convId, msgType,
      deviceId: config.DEVICE_ID,
      sdkMsToken: config.MSG_SDK_MS_TOKEN,
      ttPublicKey: config.TT_PUBLIC_KEY,
      ttClientData: config.TT_CLIENT_DATA,
      shortId,
    });
    await this.websocket.send(packet);
  }

  async deleteMessageEveryone({ convId = "", msgType = 0, msgId = 0, msg = null } = {}) {
    if (msg) {
      if (!convId) convId = msg.conv_id;
      if (!msgType) msgType = msg.msg_type;
      if (!msgId) msgId = parseInt(msg.msg_id) || 0;
    }
    const packet = buildDeleteEveryonePacket({
      convId, msgType, msgId,
      deviceId: config.DEVICE_ID,
      sdkMsToken: config.MSG_SDK_MS_TOKEN,
      ttPublicKey: config.TT_PUBLIC_KEY,
      ttClientData: config.TT_CLIENT_DATA,
    });
    await this.websocket.send(packet);
  }

  async removeReaction({ convId = "", msgType = 0, senderId = "", emoji = "❤️", shortId = 1, msg = null } = {}) {
    if (msg) {
      if (!convId) convId = msg.conv_id;
      if (!msgType) msgType = msg.msg_type;
      if (!senderId) senderId = msg.sender_id;
    }
    const packet = buildReactionPacket({
      convId, msgType, emoji, senderId,
      deviceId: config.DEVICE_ID,
      sdkMsToken: config.MSG_SDK_MS_TOKEN,
      ttPublicKey: config.TT_PUBLIC_KEY,
      ttClientData: config.TT_CLIENT_DATA,
      shortId, remove: true,
    });
    await this.websocket.send(packet);
  }

  async blockUser(userId) {
    return await blockUser(userId, this._cookies);
  }

  async download(msg) {
    const awe = msg.awe_type || 0;
    const _UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36";

    const _get = async (url, headers) => {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
      return Buffer.from(await res.arrayBuffer());
    };

    if (awe === 1805) {
      let url = msg.sticker_url || msg.quoted_sticker_url || "";
      if (!url) {
        try { url = msg.proto["20"]["7"]["1"]["2"] || ""; } catch { url = ""; }
      }
      if (!url) return null;
      url = url.replace(/(%3D|=)[^&%=]*$/, "$1");
      let sid = msg.sticker_id || msg.quoted_sticker_id || msg.msg_id || "unknown";
      try {
        for (const e of msg.proto["20"]["7"]["200"]["1"]["2"]) {
          if (e["1"] === "a:sticker_id") { sid = e["2"]; break; }
        }
      } catch {}
      const data = await _get(url, {
        "User-Agent": _UA,
        "Referer": "https://www.tiktok.com/",
        "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        "sec-ch-ua": '"Not=A?Brand";v="99", "Microsoft Edge";v="151", "Chromium";v="151"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
        "Sec-Fetch-Site": "cross-site",
        "Sec-Fetch-Mode": "no-cors",
        "Sec-Fetch-Dest": "image",
      });
      return [data, `${sid}.awebp`];
    }

    if (awe === 800 || awe === 810) {
      const videoId = msg.video_id || msg.quoted_video_id || "";
      if (!videoId) return null;
      const detail = await this.getItem(videoId);
      if (!detail) return null;
      const playUrl = detail?.itemInfo?.itemStruct?.video?.playAddr || "";
      if (!playUrl) return null;
      const cookie = Object.entries(this._cookies).map(([k, v]) => `${k}=${v}`).join("; ");
      const data = await _get(playUrl, {
        "User-Agent": _UA,
        "Referer": "https://www.tiktok.com/",
        "Cookie": cookie,
      });
      return [data, `${videoId}.mp4`];
    }

    if (awe === 1813) {
      const proto = msg.proto || {};
      const voiceUrl = typeof proto["24"] === "object" ? proto["24"]["1"] || "" : "";
      if (!voiceUrl) return null;
      const voiceId = msg.voice_id || msg.msg_id || "unknown";
      const cookie = Object.entries(this._cookies).map(([k, v]) => `${k}=${v}`).join("; ");
      const data = await _get(voiceUrl, {
        "User-Agent": _UA,
        "Referer": "https://www.tiktok.com/",
        "Cookie": cookie,
      });
      return [data, `${voiceId}.mp3`];
    }

    return null;
  }

  static _readVarint(data, i) {
    let r = 0n, sh = 0n;
    while (i < data.length) {
      const b = data[i]; i++;
      r |= BigInt(b & 0x7f) << sh; sh += 7n;
      if (!(b & 0x80)) break;
    }
    return [r <= 0x1FFFFFFFFFFFFFn ? Number(r) : r, i];
  }

  static _protoToDict(data, depth = 0) {
    if (depth > 10) return {};
    const result = {};
    let i = 0;
    while (i < data.length) {
      if (data[i] === 0) { i++; continue; }
      let tag;
      try { [tag, i] = this._readVarint(data, i); } catch { break; }
      const field = tag >> 3;
      const wtype = tag & 7;
      const key = String(field);
      if (wtype === 0) {
        let v;
        try { [v, i] = this._readVarint(data, i); } catch { break; }
        if (key in result) {
          if (!Array.isArray(result[key])) result[key] = [result[key]];
          result[key].push(v);
        } else result[key] = v;
      } else if (wtype === 2) {
        let ln;
        try { [ln, i] = this._readVarint(data, i); } catch { break; }
        if (i + ln > data.length) break;
        const val = data.subarray(i, i + ln); i += ln;
        let parsed;
        try {
          const text = val.toString("utf8");
          const printable = [...text].every(c => c.charCodeAt(0) >= 32 || c === "\t" || c === "\n" || c === "\r");
          parsed = printable ? text : (() => { throw new Error(); })();
        } catch {
          const nested = this._protoToDict(val, depth + 1);
          parsed = Object.keys(nested).length > 0 || val.length <= 2 ? nested : val.toString("hex");
        }
        if (key in result) {
          if (!Array.isArray(result[key])) result[key] = [result[key]];
          result[key].push(parsed);
        } else result[key] = parsed;
      } else if (wtype === 5) i += 4;
      else if (wtype === 1) i += 8;
      else break;
    }
    return result;
  }

  static _parseMsgbody(data) {
    const result = {};
    let i = 0;
    while (i < data.length) {
      if (data[i] === 0) { i++; continue; }
      let tag;
      try { [tag, i] = this._readVarint(data, i); } catch { break; }
      const field = tag >> 3, wtype = tag & 7;
      if (wtype === 0) {
        let v;
        try { [v, i] = this._readVarint(data, i); } catch { break; }
        if (field === 3) result.msg_type = v;
        else if (field === 4) result.msg_id = v;
        else if (field === 5) { if (!("msg_type" in result)) result.msg_type = v; }
        else if (field === 6) result.awe_type = v;
        else if (field === 7) result.sender_id = String(v);
      } else if (wtype === 2) {
        let ln;
        try { [ln, i] = this._readVarint(data, i); } catch { break; }
        if (i + ln > data.length) break;
        const val = data.subarray(i, i + ln); i += ln;
        if (field === 1) {
          try { result.conv_id = val.toString("utf8"); } catch {}
        } else if (field === 8) {
          try {
            const obj = JSON.parse(val.toString("utf8"));
            result.text = obj.text || "";
            const awe = obj.aweType ?? result.awe_type ?? 0;
            result.awe_type = awe;
            if (awe === 800 || awe === 810) {
              result.video_id = String(obj.itemId || "");
              result.video_creator = String(obj.uid || "");
            } else if (awe === 22) {
              result.music_id = String(obj.music_id || "");
              result.music_title = obj.title || "";
            } else if (awe === 1021) {
              result.live_room_id = String(obj.room_id || "");
              result.live_owner_id = String(obj.room_owner_id || "");
              result.live_owner_name = obj.room_owner_name || "";
            } else if (awe === 40) {
              result.comment_text = obj.comment || "";
              result.comment_video_id = String(obj.aweme_id || "");
              result.comment_author_name = obj.author_name || "";
              const imgs = obj.comment_image_list || [];
              if (imgs.length > 0) {
                const urls = imgs[0].url_list || [];
                result.comment_sticker_url = urls[0] || "";
              } else result.comment_sticker_url = "";
            } else if (awe === 50001) {
              result.group_command = obj.command_type || 0;
              result.group_conv_id = String(obj.conversation_id || "");
              result.group_added = (obj.added_participant || []).map(String);
              result.group_removed = (obj.removed_participant || []).map(String);
            } else if (awe === 25) {
              result.profile_uid = String(obj.uid || "");
              result.profile_sec_uid = obj.secUID || "";
              result.profile_name = obj.name || "";
            }
          } catch {}
        } else if (field === 18) {
          try {
            let j = 0;
            while (j < val.length) {
              let t2;
              [t2, j] = this._readVarint(val, j);
              const f2 = t2 >> 3, w2 = t2 & 7;
              if (w2 === 0) {
                let v2;
                [v2, j] = this._readVarint(val, j);
                if (f2 === 1) result.quoted_msg_id = v2;
              } else if (w2 === 2) {
                let ln2;
                [ln2, j] = this._readVarint(val, j);
                const v2 = val.subarray(j, j + ln2); j += ln2;
                if (f2 === 2) {
                  try {
                    const ref = JSON.parse(v2.toString("utf8"));
                    result.quoted_uid = ref.refmsg_uid || "";
                    result.quoted_sec_uid = ref.refmsg_sec_uid || "";
                    result.quoted_awe_type = ref.refmsg_type || 0;
                    const inner = ref.refmsg_content || "";
                    try {
                      const innerObj = JSON.parse(inner);
                      result.quoted_text = innerObj.text || "";
                      if (innerObj.aweType) result.quoted_awe_type = innerObj.aweType;
                      result.quoted_video_id = String(innerObj.itemId || "");
                      result.quoted_video_uid = String(innerObj.uid || "");
                      result.quoted_sticker_id = String(innerObj.stickerId || "");
                    } catch {}
                  } catch {}
                }
              } else break;
            }
          } catch {}
        } else if (field === 14) {
          try { result.sec_uid = val.toString("utf8"); } catch {}
        }
      } else break;
    }
    return result;
  }

  static _decompressLz4Frame(data) {
    const lz4Pos = data.indexOf("__lz4");
    if (lz4Pos === -1) return null;
    let i = lz4Pos + 5;
    if (i >= data.length) return null;
    i += 1;
    let ln = 0, sh = 0;
    while (i < data.length) {
      const b = data[i]; i++;
      ln |= (b & 0x7f) << sh; sh += 7;
      if (!(b & 0x80)) break;
    }
    i += ln;
    if (i >= data.length) return null;
    i += 1;
    let compLen = 0; sh = 0;
    while (i < data.length) {
      const b = data[i]; i++;
      compLen |= (b & 0x7f) << sh; sh += 7;
      if (!(b & 0x80)) break;
    }
    if (i + compLen > data.length) return null;
    const compressed = data.subarray(i, i + compLen);
    try { return Buffer.from(lz4.decompress(compressed)); }
    catch { return null; }
  }

  static _parseDelete(data) {
    const latin = data.toString("latin1");
    if (!latin.includes("s:recall_uid")) return null;
    const convMatch = latin.match(/0:1:\d+:\d+/);
    if (!convMatch) return null;
    const senderMatch = latin.match(/s:recall_uid\x12.([\d]+)/);
    const clientMatch = latin.match(/s:client_message_id\x12\x24([0-9a-f\-]{36})/);
    return {
      conv_id: convMatch[0],
      sender_id: senderMatch ? senderMatch[1] : "",
      client_msg_id: clientMatch ? clientMatch[1] : "",
    };
  }

  static _parseReaction(data) {
    const marker = data.indexOf("s:property_modify");
    if (marker === -1) return null;
    const j = data.indexOf("{", marker);
    if (j === -1) return null;
    let obj;
    try { obj = JSON.parse(data.subarray(j).toString("utf8").split("\0")[0]); } catch {
      try { obj = JSON.parse(data.subarray(j, j + 4096).toString("utf8")); } catch { return null; }
    }
    if (!obj || !obj.Modifys || !obj.Modifys.length) return null;
    const emojiKey = obj.Modifys[0].Key || "";
    if (!emojiKey.startsWith("e:")) return null;
    const convMatch = data.toString("latin1").match(/0:1:(\d+):(\d+)/);
    if (!convMatch) return null;
    return {
      conv_id: convMatch[0],
      sender_id: String(obj.UserId || ""),
      emoji: emojiKey.slice(2),
      msg_type: obj.ServerMessageId || 0,
      op: obj.Modifys[0].Op || 0,
    };
  }

  _parse(data, decompressed = null, _allowOwn = false) {
    const self = this;
    const findMsgbody = (raw, depth = 0) => {
      if (depth > 8) return [null, null];
      let i = 0;
      while (i < raw.length) {
        if (raw[i] === 0) { i++; continue; }
        let tag;
        try { [tag, i] = AutoStreakClient._readVarint(raw, i); } catch { break; }
        const wtype = tag & 7;
        if (wtype === 0) {
          try { [, i] = AutoStreakClient._readVarint(raw, i); } catch { break; }
        } else if (wtype === 2) {
          let ln;
          try { [ln, i] = AutoStreakClient._readVarint(raw, i); } catch { break; }
          if (i + ln > raw.length) break;
          const val = raw.subarray(i, i + ln); i += ln;
          if (ln > 10) {
            const candidate = AutoStreakClient._parseMsgbody(val);
            if (candidate.conv_id && (candidate.text || candidate.awe_type)) {
              return [candidate, val];
            }
            const [result, resultVal] = findMsgbody(val, depth + 1);
            if (result) return [result, resultVal];
          }
        } else break;
      }
      return [null, null];
    };

    let f7Sender;
    let [msg, msgbodyBytes] = findMsgbody(data);
    if (msg) f7Sender = msg.sender_id;
    if (!msg && decompressed) {
      [msg, msgbodyBytes] = findMsgbody(decompressed);
      if (msg) f7Sender = msg.sender_id;
    }
    if (!msg || !msg.conv_id || !(msg.text || msg.awe_type)) return null;

    const isOwn = f7Sender === this._ownUserId;
    const convMatch = msg.conv_id.match(/0:1:(\d+):(\d+)/);
    if (convMatch) {
      const own = this._ownUserId;
      msg.sender_id = convMatch[1] === own ? convMatch[2] : convMatch[1];
    }

    if (isOwn && !_allowOwn) return null;

    const rawSearch = decompressed || data;
    let stickerId = "", stickerType = 0, stickerOriginVideoId = "", stickerCreatorUid = "", stickerUrl = "";
    let voiceId = "", voiceDuration = "";

    const reMatch = (re, buf) => { const m = buf.toString("latin1").match(re); return m ? m : null; };

    if (msg.awe_type === 1805) {
      let m = reMatch(/a:sticker_id\x12.([0-9]+)/, rawSearch);
      if (m) stickerId = m[1];
      m = reMatch(/a:sticker_type\x12.([0-9]+)/, rawSearch);
      if (m) stickerType = parseInt(m[1]);
      m = reMatch(/a:origin_video_id\x12.([0-9]+)/, rawSearch);
      if (m) stickerOriginVideoId = m[1];
      m = reMatch(/a:sticker_creator_user_id\x12.([0-9]+)/, rawSearch);
      if (m) stickerCreatorUid = m[1];
      try { stickerUrl = msg.proto["20"]["7"]["1"]["2"] || ""; } catch { stickerUrl = ""; }
      if (!stickerUrl) {
        const urls = rawSearch.toString("latin1").match(/(https:\/\/[A-Za-z0-9\-._~\/:@!$&'()+,;=%?]+ibyteimg\.com[A-Za-z0-9\-._~\/:@!$&'()+=?%]*\.awebp[A-Za-z0-9\-._~\/:@!$&'()+,;=%?]*)/g);
        if (urls) stickerUrl = urls[0];
      }
    }
    if (msg.quoted_awe_type === 1805) {
      const urls = rawSearch.toString("latin1").match(/(https:\/\/[A-Za-z0-9\-._~\/:@!$&'()+,;=%?]+ibyteimg\.com[A-Za-z0-9\-._~\/:@!$&'()+=?%]*\.awebp[A-Za-z0-9\-._~\/:@!$&'()+,;=%?]*)/g);
      if (urls) msg.quoted_sticker_url = urls[urls.length - 1];
    } else if (msg.awe_type === 1814) {
      const m = reMatch(/\xa2\x01[\x80-\xff][\x00-\xff]\x7a[\x80-\xff][\x00-\xff]\x12.([\x0a])(.)([\x20-\x7e\xc0-\xff].{0,250})/, rawSearch);
      if (m) {
        try { msg.greeting_card_text = Buffer.from(m[3].slice(0, m[2].charCodeAt(0)), "latin1").toString("utf8"); }
        catch {}
      }
    } else if (msg.awe_type === 1823) {
      const latin = rawSearch.toString("latin1");
      if (latin.includes("voip_call_log")) {
        if (latin.includes("cancel") || latin.includes("cancelada") || latin.includes("cancelado")) {
          msg.text = "[llamada de voz cancelada]";
        } else if (latin.includes("missed") || latin.includes("perdida") || latin.includes("perdido")) {
          msg.text = "[llamada de voz perdida]";
        } else if (latin.includes("finaliz")) {
          const mDur = latin.match(/\[llamada de voz\] (\d+:\d+)/);
          msg.text = mDur ? `[llamada de voz] ${mDur[1]}` : "[llamada de voz finalizada]";
        } else msg.text = "[llamada de voz]";
      }
    } else if (msg.awe_type === 1813) {
      const m = reMatch(/\x0a\x20([a-z0-9]{32})/, rawSearch);
      if (m) voiceId = m[1];
      const m2 = reMatch(/\[mensaje de voz\] (\d+:\d+)/, rawSearch);
      if (m2) voiceDuration = m2[1];
    }

    let storyItemId = "", storyUid = "", storyTitle = "";
    if (msg.awe_type === 1 && rawSearch.toString("latin1").includes("share_video_story")) {
      const j = rawSearch.indexOf('{"aweType"');
      if (j !== -1) {
        const text = rawSearch.toString("utf8");
        const j2 = text.indexOf('{"aweType"');
        for (let end = Math.min(j2 + 4096, text.length); end > j2 + 20; end--) {
          try {
            const obj = JSON.parse(text.slice(j2, end));
            storyItemId = String(obj.itemId || "");
            storyUid = String(obj.uid || "");
            storyTitle = obj.content_name || "";
            break;
          } catch {}
        }
      }
      if (storyItemId) msg.awe_type = 1025;
    }

    const isGroup = !msg.conv_id.startsWith("0:1:");
    return {
      conv_id: msg.conv_id || "",
      sender_id: msg.sender_id || "",
      is_own: isOwn,
      is_group: isGroup,
      text: msg.text || "",
      sec_uid: msg.sec_uid || "",
      msg_id: String(msg.msg_id || ""),
      msg_type: msg.msg_type || 0,
      awe_type: msg.awe_type || 0,
      video_id: msg.video_id || "",
      video_creator: msg.video_creator || "",
      music_id: msg.music_id || "",
      music_title: msg.music_title || "",
      sticker_id: stickerId,
      sticker_type: stickerType,
      sticker_origin_video_id: stickerOriginVideoId,
      sticker_creator_uid: stickerCreatorUid,
      sticker_url: stickerUrl,
      voice_id: voiceId,
      voice_duration: voiceDuration,
      live_room_id: msg.live_room_id || "",
      live_owner_id: msg.live_owner_id || "",
      live_owner_name: msg.live_owner_name || "",
      comment_text: msg.comment_text || "",
      comment_video_id: msg.comment_video_id || "",
      comment_author_name: msg.comment_author_name || "",
      comment_sticker_url: msg.comment_sticker_url || "",
      profile_uid: msg.profile_uid || "",
      profile_sec_uid: msg.profile_sec_uid || "",
      profile_name: msg.profile_name || "",
      story_item_id: storyItemId,
      story_uid: storyUid,
      story_title: storyTitle,
      greeting_card_text: msg.greeting_card_text || "",
      group_command: msg.group_command || 0,
      group_added: msg.group_added || [],
      group_removed: msg.group_removed || [],
      quoted_msg_id: msg.quoted_msg_id || 0,
      quoted_uid: msg.quoted_uid || "",
      quoted_sec_uid: msg.quoted_sec_uid || "",
      quoted_awe_type: msg.quoted_awe_type || 0,
      quoted_text: msg.quoted_text || "",
      quoted_video_id: msg.quoted_video_id || "",
      quoted_video_uid: msg.quoted_video_uid || "",
      quoted_sticker_id: msg.quoted_sticker_id || "",
      quoted_sticker_url: msg.quoted_sticker_url || "",
      proto: AutoStreakClient._protoToDict(msgbodyBytes),
    };
  }

  async _strangerLoop() {
    while (true) {
      try {
        const pending = await getPendingStrangers(this._cookies, this._ownUserId);
        for (const entry of pending) {
          const uid = entry.uid;
          const convId = entry.conv_id;
          if (uid === this._ownUserId || this._acceptedStrangers.has(convId)) continue;
          if ((this._strangerFailCounts[convId] || 0) >= 3) continue;
          try {
            const ok = await acceptStranger(convId, uid, this._cookies);
            if (ok) {
              this._acceptedStrangers.add(convId);
              delete this._strangerFailCounts[convId];
              _log.ok("autostreak", `chat accepted: ${uid}`);
            } else {
              this._strangerFailCounts[convId] = (this._strangerFailCounts[convId] || 0) + 1;
              if (this._strangerFailCounts[convId] >= 3) {
                _log.warn("autostreak", `giving up accepting chat from ${uid} after ${this._strangerFailCounts[convId]} attempts`);
              } else {
                _log.warn("autostreak", `couldn't accept chat from ${uid}`);
              }
            }
          } catch (e) {
            this._strangerFailCounts[convId] = (this._strangerFailCounts[convId] || 0) + 1;
            _log.warn("autostreak", `error accepting chat from ${uid}: ${e}`);
          }
        }
      } catch (e) {
        _log.error("autostreak", `error in stranger loop: ${e}`);
      }
      await new Promise(r => setTimeout(r, 10000));
    }
  }

  async _watchPlugins() {
    while (true) {
      await new Promise(r => setTimeout(r, 1000));
      this._loadPlugins();
    }
  }

  async _dispatch(msg) {
    if (!this._pluginsEnabled) return;
    this._storeMsg(msg);
    const convId = msg.conv_id || "";
    const sender = msg.sender_id || "";

    if (convId) {
      const now = Date.now();
      const last = this._lastAck.get(convId) || 0;
      if (now - last > 2000) {
        this._lastAck.set(convId, now);
        ackConversation(convId, this._cookies).catch(() => {});
      }
    }

    if (convId && sender && sender !== this._ownUserId && !this._acceptedStrangers.has(convId)) {
      this._acceptedStrangers.add(convId);
      acceptStranger(convId, sender, this._cookies).catch(() => {});
    }
    for (const [name, plugin] of Object.entries(this._plugins)) {
      try {
        if (plugin.onMessage) await plugin.onMessage(this, msg);
      } catch (e) {
        _log.error("autostreak", `error in plugin ${name}: ${e}`);
      }
    }
  }

  async _dispatchReaction(rxn) {
    for (const [name, plugin] of Object.entries(this._plugins)) {
      try {
        if (plugin.onReaction) await plugin.onReaction(this, rxn);
      } catch (e) {
        _log.error("autostreak", `error in plugin ${name} (reaction): ${e}`);
      }
    }
  }

  async _dispatchDelete(deleted) {
    for (const [name, plugin] of Object.entries(this._plugins)) {
      try {
        if (plugin.onDelete) await plugin.onDelete(this, deleted);
      } catch (e) {
        _log.error("autostreak", `error in plugin ${name} (delete): ${e}`);
      }
    }
  }

  async _heartbeat() {
    while (true) {
      try {
        await this.websocket.send("hi");
        await new Promise(r => setTimeout(r, 10000));
      } catch { break; }
    }
  }

  async _receiver() {
    const ts = () => new Date().toLocaleTimeString("es-ES", { hour12: false });
    while (true) {
      try {
        const raw = Buffer.from(await this.websocket.recv());
        if (raw.includes("sending_ban") || raw.includes('"ban"')) {
          _log.error("autostreak", "No se pudo enviar debido a la restriccion de envio");
          continue;
        }
        const decompressed = AutoStreakClient._decompressLz4Frame(raw);
        const searchEcho = decompressed || raw;
        const mEcho = searchEcho.toString("latin1").match(/s:client_message_id\x12\x24([0-9a-f\-]{36})/);
        let isEcho = false;
        if (mEcho) {
          const uuid = mEcho[1];
          if (uuid in this._sentEcho) {
            isEcho = true;
            const echoMsg = this._parse(raw, decompressed, true);
            if (echoMsg && echoMsg.msg_id) {
              this._sentEcho[uuid].msg_id = parseInt(echoMsg.msg_id);
              this._sentEcho[uuid].msg_type = echoMsg.msg_type;
            }
          }
        }
        const rxn = decompressed ? AutoStreakClient._parseReaction(decompressed) : null;
        if (rxn && rxn.sender_id !== this._ownUserId) {
          const user = await this.getUser(rxn.sender_id);
          const name = user ? `${user.nick_name} (@${user.unique_id})` : rxn.sender_id;
          const action = rxn.op === 0 ? "reacted" : "removed reaction";
          _log.reaction(ts(), name, action, rxn.emoji);
          this._dispatchReaction(rxn);
          continue;
        }
        const searchBuf = decompressed || raw;
        const deleted = AutoStreakClient._parseDelete(searchBuf);
        if (deleted && deleted.sender_id !== this._ownUserId) {
          const user = await this.getUser(deleted.sender_id);
          const name = user ? `${user.nick_name} (@${user.unique_id})` : deleted.sender_id;
          const isGroup = !deleted.conv_id.startsWith("0:1:");
          let groupTag = "";
          if (isGroup) groupTag = await this.getGroupName(deleted.conv_id);
          _log.msg(ts(), name, groupTag, "[deleted a message]");
          this._dispatchDelete(deleted);
          continue;
        }
        const msg = this._parse(raw, decompressed, true);
        if (msg && msg.is_own) {
          if (!isEcho) {
            this._dispatch(msg);
            if (msg.text) {
              const user = await this.getUser(this._ownUserId);
              const name = user ? `${user.nick_name} (@${user.unique_id})` : this._ownUserId;
              const isGroup = !msg.conv_id.startsWith("0:1:");
              const groupTag = isGroup ? await this.getGroupName(msg.conv_id) : "";
              _log.msg(ts(), name, groupTag, msg.text);
            }
          }
        } else if (msg) {
          const dispatched = this._dispatch(msg);
          if (msg.text) {
            const user = await this.getUser(msg.sender_id);
            const name = user ? `${user.nick_name} (@${user.unique_id})` : msg.sender_id;
            const isGroup = !msg.conv_id.startsWith("0:1:");
            const groupTag = isGroup ? await this.getGroupName(msg.conv_id) : "";
            _log.msg(ts(), name, groupTag, msg.text);
          }
          dispatched.catch(() => {});
        }
      } catch (e) {
        if (String(e).includes("Connection closed")) {
          _log.warn("autostreak", "connection closed");
          break;
        }
        _log.error("autostreak", `error recv: ${e}`);
        break;
      }
    }
  }

  async _console() {
    const rl = readline.createInterface({ input: process.stdin });
    for await (const line of rl) {
      const cmd = line.trim().toLowerCase();
      if (cmd === "stop") throw new _BotStop();
      else if (cmd === "close") {
        await this.closeSession();
        throw new _BotStop();
      } else if (cmd === "retry") throw new _BotRestart();
      else if (cmd) _log.info("autostreak", "commands: retry | stop | close");
    }
    // stdin closed (started detached): stay connected, just without commands —
    // returning here would make run() treat it as a lost connection and reconnect-loop
    await new Promise(() => {});
  }

  stop() {
    this._stopRequested = true;
    this.connected = false;
    try { this._ws?.close(); } catch {}
    try { this._msgDb?.close(); } catch {}
  }

  async closeSession() {
    try {
      await fetch("https://www.tiktok.com/logout?redirect_url=https%3A%2F%2Fwww.tiktok.com%2F", {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Referer": "https://www.tiktok.com/",
          "Cookie": Object.entries(this._cookies).map(([k, v]) => `${k}=${v}`).join("; "),
        },
        signal: AbortSignal.timeout(10000),
      });
      _log.ok("autostreak", "session closed on TikTok");
    } catch (e) {
      _log.warn("autostreak", `error closing session on TikTok (${e})`);
    }

    if (this._activeSession) {
      const here = __dirname;
      const cand = [path.join(here, "session"), path.join(here, "..", "session")]
        .find(p => fs.existsSync(path.join(p, `${this._activeSession}.json`)));
      if (cand) {
        try {
          fs.unlinkSync(path.join(cand, `${this._activeSession}.json`));
          _log.ok("autostreak", `credentials deleted: ${this._activeSession}.json`);
        } catch {}
      }
      this._activeSession = null;
    }
    this._cookies = {};
  }

  async run() {
    if (!this._cookies.sessionid) {
      if (!await this._loadSession()) {
        _log.warn("autostreak", "no session found — import cookies with: node src/main.js cookies <path>");
        return;
      }
    }

    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          this._ownUserId = await getOwnUserId(this._cookies);
          break;
        } catch (e) {
          if (String(e).includes("Login expired")) throw e;
          if (attempt < 3) await new Promise(r => setTimeout(r, 3000));
          else throw e;
        }
      }
      const profiles = await getUserProfiles([this._ownUserId], this._cookies);
      if (profiles.length > 0) {
        const p = profiles[0];
        this._avatar = _avatarUrl(p);
        this._nick = p.nick_name || "";
        this._unique = p.unique_id || "";
        _log.ok("autostreak", `connected as: ${p.nick_name} (@${p.unique_id}) [${this._ownUserId}]`);
      } else {
        _log.info("autostreak", `uid: ${this._ownUserId}`);
      }
    } catch (e) {
      if (String(e).includes("Login expired")) {
        _log.warn("autostreak", "session expired or invalid, import new cookies");
        return;
      }
      _log.warn("autostreak", `couldn't verify session (${e}), continuing...`);
    }

    while (true) {
      if (this._stopRequested) return;
      _log.info("autostreak", "connecting...");
      let ws;
      try {
        ws = new WebSocket(this._wsUrl, {
          headers: this._headers,
          protocols: this._subprotocols,
          rejectUnauthorized: false,
        });
        this._ws = ws;

        const msgQueue = [];
        const msgWaiters = [];
        let wsError = null;

        ws.on("message", (data) => {
          const waiter = msgWaiters.shift();
          if (waiter) waiter.resolve(data);
          else msgQueue.push(data);
        });
        ws.on("error", (err) => {
          wsError = err;
          const waiters = msgWaiters.splice(0);
          for (const w of waiters) w.reject(err);
        });
        ws.on("close", () => {
          this.connected = false;
          wsError = wsError || new Error("Connection closed");
          const waiters = msgWaiters.splice(0);
          for (const w of waiters) w.reject(wsError);
        });

        this.websocket = {
          send: (data) => new Promise((resolve, reject) => {
            if (wsError) return reject(wsError);
            ws.send(data, (err) => err ? reject(err) : resolve());
          }),
          recv: () => new Promise((resolve, reject) => {
            if (wsError) return reject(wsError);
            if (msgQueue.length > 0) { resolve(msgQueue.shift()); return; }
            msgWaiters.push({ resolve, reject });
          }),
        };

        await new Promise((resolve, reject) => {
          ws.on("open", resolve);
          ws.on("error", reject);
        });

        this.connected = true;
        _log.ok("autostreak", "connected");
        await this.websocket.send("hi");

        if (this._pluginsEnabled) {
          await this._loadPlugins();

          const startupTasks = [];
          for (const [name, plugin] of Object.entries(this._plugins)) {
            if (plugin.onStart) {
              const t = Promise.resolve(plugin.onStart(this)).catch(e => {
                _log.error("autostreak", `error in plugin ${name} (on_start): ${e}`);
              });
              startupTasks.push(t);
            }
          }
          void Promise.allSettled(startupTasks);
        }

        const tasks = [
          this._heartbeat(),
          this._receiver(),
          ...(this._pluginsEnabled ? [this._watchPlugins(), this._strangerLoop()] : []),
          ...(this._managed ? [] : [this._console()]),
        ];

        await Promise.race(tasks.map(t => Promise.resolve(t)));

      } catch (e) {
        if (this._stopRequested) {
          try { ws?.close(); } catch {}
          return;
        }
        if (e instanceof _BotStop) {
          try { ws?.close(); } catch {}
          return;
        }
        if (e instanceof _BotRestart) {
          try { ws?.close(); } catch {}
          _log.info("autostreak", "restarting...");
          await this.run();
          return;
        }
        _log.warn("autostreak", `connection lost (${e}), reconnecting in 5s...`);
        await new Promise(r => setTimeout(r, 5000));
      }
    }
  }

  async _loadSession() {
    const here = __dirname;
    const candidates = [path.join(here, "session"), path.join(here, "..", "session")];
    const sessDir = candidates.find(p => fs.existsSync(p));
    if (!sessDir) return false;
    const files = fs.readdirSync(sessDir).filter(f => f.endsWith(".json"));
    if (!files.length) return false;
    for (const f of files) {
      const name = f.slice(0, -5);
      const cookies = JSON.parse(fs.readFileSync(path.join(sessDir, f), "utf8"));
      if (cookies.sessionid) {
        _log.info("autostreak", `loading session: ${name}`);
        this._cookies = cookies;
        this._activeSession = name;
        this._headers.Cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
        return true;
      }
    }
    return false;
  }
}
