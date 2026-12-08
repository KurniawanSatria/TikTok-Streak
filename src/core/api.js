import crypto from "node:crypto";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import * as config from "../config.js";
import { signFull } from "./signer_client.js";

const _UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";
const _UID_CACHE_FILE = fileURLToPath(new URL("../.uid_cache.json", import.meta.url));

const _cookieStr = (cookies) => Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");

async function _fetch(url, opts = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(opts.timeout || 10000), ...opts });
  return res;
}

export async function getOwnUserId(cookies = null) {
  cookies = cookies || config.COOKIES;
  const session = cookies.sessionid || "";
  const currentHash = crypto.createHash("sha256").update(session, "utf8").digest("hex").slice(0, 16);

  try {
    const cache = JSON.parse(await fs.readFile(_UID_CACHE_FILE, "utf8"));
    if (cache.session_hash === currentHash) return cache.uid;
  } catch {}

  const res = await _fetch("https://www.tiktok.com/messages?lang=es-419", {
    headers: {
      "accept": "text/html",
      "accept-language": "es-US,es;q=0.9",
      "user-agent": _UA,
      "cookie": _cookieStr(cookies),
    },
  });
  const html = await res.text();

  const m = html.match(/"odinId"\s*:\s*"(\d+)"/);
  if (!m) throw new Error("Couldn't get OWN_USER_ID from the messages page");

  const uid = m[1];
  await fs.writeFile(_UID_CACHE_FILE, JSON.stringify({ session_hash: currentHash, uid }));
  return uid;
}

export async function getUserProfiles(userIds, cookies = null) {
  cookies = cookies || config.COOKIES;
  const idsParam = encodeURIComponent(JSON.stringify(userIds));
  const url = `https://www.tiktok.com/tiktok/v1/im/user/profile/?aid=1988&user_ids=${idsParam}`;

  const res = await _fetch(url, {
    headers: {
      "accept": "*/*",
      "accept-language": "es-US,es;q=0.9",
      "referer": "https://www.tiktok.com/messages?lang=es-419",
      "user-agent": _UA,
      "cookie": _cookieStr(cookies),
    },
  });
  const data = await res.json();
  if (data.status_code !== 0) throw new Error(`TikTok API error: ${data.status_msg}`);
  return (data.users || []).map(u => u.im_user_profile);
}

export async function getItemDetail(itemId, cookies = null, ownUserId = null) {
  cookies = cookies || config.COOKIES;
  const query =
    "WebIdLastTime=1777359527&aid=1988" +
    "&app_language=es-419&app_name=tiktok_web&browser_language=es-US" +
    "&browser_name=Mozilla&browser_online=true&browser_platform=Win32" +
    "&browser_version=5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%29" +
    "%20AppleWebKit%2F537.36%20%28KHTML%2C%20like%20Gecko%29%20Chrome%2F147.0.0.0" +
    `%20Safari%2F537.36&channel=tiktok_web&cookie_enabled=true&coverFormat=2` +
    "&data_collection_enabled=true" +
    `&device_id=${config.DEVICE_ID}` +
    "&device_platform=web_pc&focus_state=true&from_page=user&history_len=5" +
    "&is_fullscreen=false&is_page_visible=true" +
    `&itemId=${itemId}` +
    "&language=es-419" +
    `&odinId=${ownUserId || config.OWN_USER_ID}` +
    "&os=windows&priority_region=CO&referer=&region=CO" +
    "&root_referer=https%3A%2F%2Fwww.tiktok.com%2F" +
    "&screen_height=1080&screen_width=1920&tz_name=America%2FBogota" +
    "&user_is_login=true&video_encoding=dash&webcast_language=es-419";

  const [signedQuery, xGnarly] = signFull(query, "", _UA);
  const url = `https://www.tiktok.com/api/item/detail/?${signedQuery}&X-Gnarly=${encodeURIComponent(xGnarly)}`;

  const res = await _fetch(url, {
    headers: {
      "User-Agent": _UA,
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "es-419,es;q=0.9",
      "Referer": "https://www.tiktok.com/",
      "Cookie": _cookieStr(cookies),
    },
  });
  return await res.json();
}

function _pbStr(field, s) {
  return _pbBytes(field, Buffer.from(s, "utf8"));
}

function _varint(v) {
  v = BigInt(v);
  const out = [];
  while (true) {
    const bits = v & 0x7Fn;
    v >>= 7n;
    out.push(v ? Number(bits | 0x80n) : Number(bits));
    if (!v) break;
  }
  return Buffer.from(out);
}

function _pbVarint(field, v) {
  return Buffer.concat([_varint((BigInt(field) << 3n) | 0n), _varint(v)]);
}

function _pbBytes(field, v) {
  return Buffer.concat([_varint((BigInt(field) << 3n) | 2n), _varint(v.length), v]);
}

export async function fetchInbox(cookies = null, deviceId = null, msToken = null, verifyFp = null) {
  cookies = cookies || config.COOKIES;
  const _BV = "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/151.0.0.0";
  const _FULL_UA = `Mozilla/5.0 ${_BV}`;
  deviceId = deviceId || config.DEVICE_ID || "0";
  msToken = msToken || cookies.msToken || config.MSG_SDK_MS_TOKEN || "";
  verifyFp = verifyFp || cookies.s_v_web_id || "verify_ms75rg2f_ftn5TmOL_0JAu_4qoc_Aq2f_n2UmR5ESX7SX";

  const _kv = (k, v) => _pbBytes(15, Buffer.concat([_pbStr(1, k), _pbStr(2, v)]));

  const body = Buffer.concat([
    _pbVarint(1, 203),
    _pbVarint(2, 10002),
    _pbStr(3, "1.7.0"),
    _pbStr(4, ""),
    _pbVarint(5, 3),
    _pbVarint(6, 1),
    _pbStr(7, "3035f17:feat/call-trace-plugin"),
    _pbBytes(8, _pbBytes(203, _pbVarint(1, 0))),
    _pbStr(9, deviceId),
    _pbStr(11, "web"),
    _kv("aid", "1988"),
    _kv("app_name", "tiktok_web"),
    _kv("channel", "web"),
    _kv("device_platform", "web_pc"),
    _kv("device_id", deviceId),
    _kv("region", "CO"),
    _kv("priority_region", "CO"),
    _kv("os", "windows"),
    _kv("referer", "https://www.tiktok.com/messages"),
    _kv("root_referer", ""),
    _kv("cookie_enabled", "true"),
    _kv("screen_width", "1920"),
    _kv("screen_height", "1080"),
    _kv("browser_language", "es-419"),
    _kv("browser_platform", "Win32"),
    _kv("browser_name", "Mozilla"),
    _kv("browser_version", _BV),
    _kv("browser_online", "true"),
    _kv("verifyFp", verifyFp),
    _kv("app_language", "es-419"),
    _kv("webcast_language", "es-419"),
    _kv("tz_name", "America/Bogota"),
    _kv("is_page_visible", "true"),
    _kv("focus_state", "true"),
    _kv("is_fullscreen", "false"),
    _kv("history_len", "2"),
    _kv("user_is_login", "true"),
    _kv("data_collection_enabled", "true"),
    _kv("from_appID", "1988"),
    _kv("locale", "es-419"),
    _kv("user_agent", _FULL_UA),
    _kv("Web-Sdk-Ms-Token", msToken),
    _pbVarint(18, 1),
  ]);

  const res = await fetch("https://im-api-sg.tiktok.com/v2/message/get_by_user_init", {
    method: "POST",
    body,
    signal: AbortSignal.timeout(15000),
    headers: {
      "Content-Type": "application/x-protobuf",
      "Accept": "application/x-protobuf",
      "Origin": "https://www.tiktok.com",
      "Referer": "https://www.tiktok.com/",
      "User-Agent": _FULL_UA,
      "Cookie": _cookieStr(cookies),
    },
  });
  return Buffer.from(await res.arrayBuffer());
}

export function parseInbox(respBody) {
  function _readVarint(buf, pos) {
    let r = 0n, sh = 0;
    while (pos < buf.length) {
      const b = buf[pos]; pos++;
      r = (r + BigInt(b & 0x7f) * (2n ** BigInt(sh))); sh += 7;
      if (!(b & 0x80)) break;
    }
    return [r <= 0x1FFFFFFFFFFFFFn ? Number(r) : r, pos];
  }

  function _pf(buf) {
    const fields = {};
    let pos = 0;
    while (pos < buf.length) {
      if (buf[pos] === 0) { pos++; continue; }
      let tag;
      try { [tag, pos] = _readVarint(buf, pos); } catch { break; }
      const f = tag >> 3, wt = tag & 7;
      if (wt === 2) {
        let ln;
        try { [ln, pos] = _readVarint(buf, pos); } catch { break; }
        (fields[f] = fields[f] || []).push(buf.subarray(pos, pos + ln)); pos += ln;
      } else if (wt === 0) {
        let v;
        try { [v, pos] = _readVarint(buf, pos); } catch { break; }
        (fields[f] = fields[f] || []).push(v);
      } else if (wt === 1) pos += 8;
      else if (wt === 5) pos += 4;
      else break;
    }
    return fields;
  }

  function _str(fields, key) {
    const v = (fields[key] || [null])[0];
    if (v === null || v === undefined) return "";
    if (Buffer.isBuffer(v)) return v.toString("utf8");
    return String(v);
  }

  const convs = [];
  const top = _pf(respBody);
  for (const f6Blob of top[6] || []) {
    const f6 = _pf(f6Blob);
    for (const f203Blob of f6[203] || []) {
      const f203 = _pf(f203Blob);
      for (const convBlob of f203[2] || []) {
        const conv = _pf(convBlob);
        const convId = _str(conv, 1);
        if (!convId) continue;
        const convType = conv[3] ? conv[3][0] : 1;
        const isGroup = convType === 2;
        const memberCount = conv[7] ? conv[7][0] : 0;
        const unread = conv[11] ? conv[11][0] : 0;
        let name = convId;
        let avatar = "";
        for (const f50Blob of conv[50] || []) {
          const f50 = _pf(f50Blob);
          const n = _str(f50, 5);
          if (n) name = n;
          const a = _str(f50, 7);
          if (a) avatar = a;
        }
        convs.push({
          conv_id: convId,
          name,
          is_group: isGroup,
          unread,
          member_count: memberCount,
          avatar,
        });
      }
    }
  }
  return convs;
}

export async function getConversations(cookies = null, deviceId = null) {
  return parseInbox(await fetchInbox(cookies, deviceId));
}

export async function getGroupNames(cookies = null, deviceId = null) {
  const convs = parseInbox(await fetchInbox(cookies, deviceId));
  const names = {};
  for (const c of convs) {
    if (c.is_group && c.name !== c.conv_id) names[c.conv_id] = c.name;
  }
  return names;
}

export async function getMusicDetail(musicId, cookies = null, ownUserId = null) {
  cookies = cookies || config.COOKIES;
  const query =
    "WebIdLastTime=1777359527&aid=1988" +
    "&app_language=es-419&app_name=tiktok_web&browser_language=es-US" +
    "&browser_name=Mozilla&browser_online=true&browser_platform=Win32" +
    "&browser_version=5.0%20%28Windows%20NT%2010.0%3B%20Win64%3B%20x64%29" +
    "%20AppleWebKit%2F537.36%20%28KHTML%2C%20like%20Gecko%29%20Chrome%2F147.0.0.0" +
    "%20Safari%2F537.36&channel=tiktok_web&cookie_enabled=true" +
    "&data_collection_enabled=true" +
    `&device_id=${config.DEVICE_ID}` +
    "&device_platform=web_pc&focus_state=true&from_page=music" +
    "&is_fullscreen=false&is_page_visible=true&language=es-419" +
    `&musicId=${musicId}` +
    `&odinId=${ownUserId || config.OWN_USER_ID}` +
    "&os=windows&priority_region=CO&referer=&region=CO" +
    "&root_referer=https%3A%2F%2Fwww.tiktok.com%2F" +
    "&screen_height=1080&screen_width=1920&tz_name=America%2FBogota" +
    "&user_is_login=true&webcast_language=es-419";

  const [signedQuery, xGnarly] = signFull(query, "", _UA);
  const url = `https://www.tiktok.com/api/music/detail/?${signedQuery}&X-Gnarly=${encodeURIComponent(xGnarly)}`;

  const res = await _fetch(url, {
    headers: {
      "User-Agent": _UA,
      "Accept": "application/json, text/plain, */*",
      "Accept-Language": "es-419,es;q=0.9",
      "Referer": "https://www.tiktok.com/",
      "Cookie": _cookieStr(cookies),
    },
  });
  return await res.json();
}

export async function getConversationHistory(convId, count = 20, cursor = 0, convShortId = 0, convType = 10011, cookies = null, deviceId = null) {
  cookies = cookies || config.COOKIES;
  const _BV = "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36 Edg/151.0.0.0";
  const _FULL_UA = `Mozilla/5.0 ${_BV}`;
  deviceId = deviceId || config.DEVICE_ID || "0";
  const msToken = cookies.msToken || config.MSG_SDK_MS_TOKEN || "";
  const verifyFp = cookies.s_v_web_id || "verify_ms75rg2f_ftn5TmOL_0JAu_4qoc_Aq2f_n2UmR5ESX7SX";

  const _kv = (k, v) => _pbBytes(15, Buffer.concat([_pbStr(1, k), _pbStr(2, v)]));

  const inner = Buffer.concat([
    _pbStr(1, convId),
    _pbVarint(2, 1),
    _pbVarint(3, convShortId),
    _pbVarint(4, 1),
    _pbVarint(5, cursor),
    _pbVarint(6, count),
  ]);
  const payload = Buffer.concat([
    _pbVarint(1, 301),
    _pbVarint(2, convType),
    _pbStr(3, "1.7.0"),
    _pbStr(4, ""),
    _pbVarint(5, 3),
    _pbVarint(6, 0),
    _pbStr(7, "3035f17:feat/call-trace-plugin"),
    _pbBytes(8, _pbBytes(301, inner)),
    _pbStr(9, deviceId),
    _pbStr(11, "web"),
    _kv("aid", "1988"),
    _kv("app_name", "tiktok_web"),
    _kv("channel", "web"),
    _kv("device_platform", "web_pc"),
    _kv("device_id", deviceId),
    _kv("region", "CO"),
    _kv("priority_region", "CO"),
    _kv("os", "windows"),
    _kv("referer", "https://www.tiktok.com/messages"),
    _kv("root_referer", ""),
    _kv("cookie_enabled", "true"),
    _kv("screen_width", "1920"),
    _kv("screen_height", "1080"),
    _kv("browser_language", "es-419"),
    _kv("browser_platform", "Win32"),
    _kv("browser_name", "Mozilla"),
    _kv("browser_version", _BV),
    _kv("browser_online", "true"),
    _kv("verifyFp", verifyFp),
    _kv("app_language", "es-419"),
    _kv("webcast_language", "es-419"),
    _kv("tz_name", "America/Bogota"),
    _kv("is_page_visible", "true"),
    _kv("focus_state", "true"),
    _kv("is_fullscreen", "false"),
    _kv("history_len", "2"),
    _kv("user_is_login", "true"),
    _kv("data_collection_enabled", "true"),
    _kv("from_appID", "1988"),
    _kv("locale", "es-419"),
    _kv("user_agent", _FULL_UA),
    _kv("Web-Sdk-Ms-Token", msToken),
    _pbVarint(18, 1),
  ]);

  const res = await fetch("https://im-api-sg.tiktok.com/v1/message/get_by_conversation", {
    method: "POST",
    body: payload,
    signal: AbortSignal.timeout(15000),
    headers: {
      "User-Agent": _FULL_UA,
      "Content-Type": "application/x-protobuf",
      "Accept": "application/x-protobuf",
      "Origin": "https://www.tiktok.com",
      "Referer": "https://www.tiktok.com/",
      "Cookie": _cookieStr(cookies),
    },
  });
  return Buffer.from(await res.arrayBuffer());
}

export async function getPendingStrangers(cookies = null, ownUserId = null, deviceId = null) {
  cookies = cookies || config.COOKIES;
  const ownId = ownUserId || config.OWN_USER_ID || "";

  const _kv2 = (key, val) => _pbBytes(15, Buffer.concat([_pbStr(1, key), _pbStr(2, val)]));

  deviceId = deviceId || config.DEVICE_ID || "7643756217525126672";
  const msToken = cookies.msToken || "";
  const verifyFp = cookies.s_v_web_id || config.VERIFY_FP || "";

  const body = Buffer.concat([
    _pbVarint(1, 203),
    _pbVarint(2, 10003),
    _pbStr(3, "1.7.0"),
    _pbStr(4, ""),
    _pbVarint(5, 3),
    _pbVarint(6, 3),
    _pbStr(7, "3035f17:feat/call-trace-plugin"),
    _pbBytes(8, _pbBytes(203, _pbVarint(1, 0))),
    _pbStr(9, deviceId),
    _pbStr(11, "web"),
    _kv2("aid", "1988"),
    _kv2("app_name", "tiktok_web"),
    _kv2("channel", "web"),
    _kv2("device_platform", "web_pc"),
    _kv2("device_id", deviceId),
    _kv2("region", "CO"),
    _kv2("priority_region", "CO"),
    _kv2("os", "windows"),
    _kv2("referer", "https://www.tiktok.com/messages"),
    _kv2("root_referer", ""),
    _kv2("cookie_enabled", "true"),
    _kv2("screen_width", "1920"),
    _kv2("screen_height", "1080"),
    _kv2("browser_language", "es-419"),
    _kv2("browser_platform", "Win32"),
    _kv2("browser_name", "Mozilla"),
    _kv2("browser_version", "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0"),
    _kv2("browser_online", "true"),
    _kv2("verifyFp", verifyFp),
    _kv2("app_language", "es-419"),
    _kv2("webcast_language", "es-419"),
    _kv2("tz_name", "America/Bogota"),
    _kv2("is_page_visible", "true"),
    _kv2("focus_state", "true"),
    _kv2("is_fullscreen", "false"),
    _kv2("history_len", "2"),
    _kv2("user_is_login", "true"),
    _kv2("data_collection_enabled", "true"),
    _kv2("from_appID", "1988"),
    _kv2("locale", "es-419"),
    _kv2("user_agent", "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0"),
    _kv2("Web-Sdk-Ms-Token", msToken),
    _pbVarint(18, 1),
  ]);

  const res = await fetch("https://im-api-sg.tiktok.com/v2/message/get_by_user_init", {
    method: "POST",
    body,
    signal: AbortSignal.timeout(15000),
    headers: {
      "Content-Type": "application/x-protobuf",
      "Accept": "application/x-protobuf",
      "Origin": "https://www.tiktok.com",
      "Referer": "https://www.tiktok.com/",
      "User-Agent": _UA,
      "Cookie": _cookieStr(cookies),
    },
  });
  const respBody = Buffer.from(await res.arrayBuffer());

  function* _iterFields(buf) {
    let pos = 0;
    while (pos < buf.length) {
      let tv;
      try { [tv, pos] = _readVarintSafe(buf, pos); } catch { break; }
      const fn = tv >> 3, wt = tv & 7;
      if (wt === 2) {
        let ln;
        try { [ln, pos] = _readVarintSafe(buf, pos); } catch { break; }
        yield [fn, buf.subarray(pos, pos + ln)];
        pos += ln;
      } else if (wt === 0) {
        let _;
        [_, pos] = _readVarintSafe(buf, pos);
      } else if (wt === 1) pos += 8;
      else if (wt === 5) pos += 4;
      else break;
    }
  }

  function _readVarintSafe(buf, pos) {
    let r = 0n, sh = 0;
    while (pos < buf.length) {
      const b = buf[pos]; pos++;
      r = (r + BigInt(b & 0x7f) * (2n ** BigInt(sh))); sh += 7;
      if (!(b & 0x80)) break;
    }
    return [r <= 0x1FFFFFFFFFFFFFn ? Number(r) : r, pos];
  }

  function _uidFromConv(convId) {
    const parts = convId.split(":");
    if (parts.length !== 4) return "";
    const [a, b] = [parts[2], parts[3]];
    return a === ownId ? b : b === ownId ? a : "";
  }

  const seen = new Set();
  const results = [];
  for (const [fn, f6] of _iterFields(respBody)) {
    if (fn !== 6) continue;
    for (const [fn2, f203] of _iterFields(f6)) {
      if (fn2 !== 203) continue;
      for (const [fn3, item] of _iterFields(f203)) {
        if (fn3 !== 1 && fn3 !== 2) continue;
        for (const [fn4, val] of _iterFields(item)) {
          if (fn4 !== 1) continue;
          let convId;
          try { convId = val.toString("utf8"); } catch { break; }
          if (convId in seen || !convId.startsWith("0:1:")) break;
          const uid = _uidFromConv(convId);
          if (uid && uid !== ownId) {
            seen.add(convId);
            results.push({ conv_id: convId, uid });
          }
          break;
        }
      }
    }
  }
  return results;
}

export async function acceptStranger(convId, toUserId, cookies = null, deviceId = null) {
  cookies = cookies || config.COOKIES;
  deviceId = deviceId || config.DEVICE_ID || "";
  const csrf = cookies.tt_csrf_token || config.TT_CSRF_TOKEN || "";
  const verifyFp = cookies.s_v_web_id || config.VERIFY_FP || "";

  const params = new URLSearchParams({
    aid: "1988",
    app_language: "es-419",
    app_name: "tiktok_web",
    browser_language: "es-419",
    browser_name: "Mozilla",
    browser_online: "true",
    browser_platform: "Win32",
    browser_version: "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0",
    channel: "tiktok_web",
    cookie_enabled: "true",
    data_collection_enabled: "true",
    device_id: deviceId,
    device_platform: "web_pc",
    focus_state: "true",
    history_len: "2",
    is_fullscreen: "false",
    is_page_visible: "true",
    os: "windows",
    priority_region: "CO",
    referer: "https://www.tiktok.com/messages",
    region: "CO",
    screen_height: "1080",
    screen_width: "1920",
    tz_name: "America/Bogota",
    user_is_login: "true",
    verifyFp: verifyFp,
    webcast_language: "es-419",
  });
  const url = `https://www.tiktok.com/api/im/stranger/unlimit?${params}`;
  const body = new URLSearchParams({
    conversation_id: convId,
    to_user_id: toUserId,
  });

  try {
    const res = await fetch(url, {
      method: "POST",
      body: body.toString(),
      signal: AbortSignal.timeout(10000),
      headers: {
        "accept": "*/*",
        "accept-language": "es-419,es;q=0.9",
        "content-type": "application/x-www-form-urlencoded",
        "origin": "https://www.tiktok.com",
        "referer": "https://www.tiktok.com/messages",
        "tt-csrf-token": csrf,
        "user-agent": _UA,
        "cookie": _cookieStr(cookies),
      },
    });
    const data = await res.json();
    return data.status_code === 0;
  } catch {
    return false;
  }
}

export async function ackConversation(convId, cookies = null, msgType = 7) {
  cookies = cookies || config.COOKIES;
  const { buildAckPacket } = await import("./proto.js");
  const body = buildAckPacket({
    convId,
    deviceId: config.DEVICE_ID || "",
    sdkMsToken: cookies.msToken || config.MSG_SDK_MS_TOKEN || "",
    ttPublicKey: config.TT_PUBLIC_KEY || "",
    ttClientData: config.TT_CLIENT_DATA || "",
    msgType,
  });

  const _BV = "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0";

  try {
    const res = await fetch("https://im-api-sg.tiktok.com/v1/message/ack", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(15000),
      headers: {
        "User-Agent": `Mozilla/5.0 ${_BV}`,
        "Content-Type": "application/x-protobuf",
        "Accept": "application/x-protobuf",
        "Origin": "https://www.tiktok.com",
        "Referer": "https://www.tiktok.com/",
        "Cookie": _cookieStr(cookies),
      },
    });
    return res.status === 200;
  } catch {
    return false;
  }
}

export async function blockUser(userId, cookies = null) {
  cookies = cookies || config.COOKIES;
  const csrf = cookies.tt_csrf_token || config.TT_CSRF_TOKEN || "";
  const verifyFp = cookies.s_v_web_id || config.VERIFY_FP || "";
  const deviceId = config.DEVICE_ID || "";

  const params = new URLSearchParams({
    aid: "1988",
    app_language: "es-419",
    app_name: "tiktok_web",
    browser_language: "es-419",
    browser_name: "Mozilla",
    browser_online: "true",
    browser_platform: "Win32",
    browser_version: "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0",
    channel: "tiktok_web",
    cookie_enabled: "true",
    data_collection_enabled: "true",
    device_id: deviceId,
    device_platform: "web_pc",
    focus_state: "true",
    history_len: "2",
    is_fullscreen: "false",
    is_page_visible: "true",
    os: "windows",
    priority_region: "CO",
    referer: "https://www.tiktok.com/messages",
    region: "CO",
    screen_height: "1080",
    screen_width: "1920",
    tz_name: "America/Bogota",
    user_is_login: "true",
    verifyFp: verifyFp,
    webcast_language: "es-419",
  });
  const url = `https://www.tiktok.com/api/commit/relation/block/?${params}`;
  const body = new URLSearchParams({ to_user_id: userId });

  try {
    const res = await fetch(url, {
      method: "POST",
      body: body.toString(),
      signal: AbortSignal.timeout(10000),
      headers: {
        "accept": "*/*",
        "accept-language": "es-419,es;q=0.9",
        "content-type": "application/x-www-form-urlencoded",
        "origin": "https://www.tiktok.com",
        "referer": "https://www.tiktok.com/messages",
        "tt-csrf-token": csrf,
        "user-agent": _UA,
        "cookie": _cookieStr(cookies),
      },
    });
    const data = await res.json();
    return data.status_code === 0;
  } catch {
    return false;
  }
}

