import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exec } from "node:child_process";
import * as log from "./log.js";
import * as config from "./config.js";
import { signFull } from "./core/signer_client.js";
import { getOwnUserId } from "./core/api.js";
import { writeCookies } from "./sessions.js";
import QRCode from "qrcode";

const _UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";
const _NEXT = encodeURIComponent("https://www.tiktok.com");
const _LANG = "en-GB";
const _APPLANG = "en";
const _REGION = "ID";
const _AID = "1459";
const _qrFile = (token) => path.join(os.tmpdir(), `tiktok-qr-${String(token).replace(/[^\w-]/g, "").slice(0, 12)}.png`);
const _sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const _seg = (n) => Array.from({ length: n }, () => "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 62)]).join("");
const _VERIFY_FP = `verify_${_seg(8)}_${_seg(8)}_${_seg(4)}_${_seg(4)}_${_seg(4)}_${_seg(12)}`;
const _DID = String(config.DEVICE_ID || String(Date.now()) + String(Math.floor(Math.random() * 1e6)).padStart(6, "0"));

const _SECRET_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const _clientSecret = () => Array.from({ length: 8 }, () => _SECRET_CHARS[Math.floor(Math.random() * 36)]).join("");

const _openFile = {
  win32: (p) => `start "" "${p}"`,
  darwin: (p) => `open "${p}"`,
}[process.platform] || ((p) => `xdg-open "${p}"`);

function _makeJar() {
  const cookies = { s_v_web_id: _VERIFY_FP };
  return {
    cookies,
    take(res) {
      for (const c of res.headers.getSetCookie()) {
        const [kv] = c.split(";");
        const i = kv.indexOf("=");
        cookies[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
      }
    },
    get(url, opts = {}) {
      return fetch(url, {
        ...opts,
        headers: {
          "user-agent": _UA,
          cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; "),
          ...opts.headers,
        },
      });
    },
  };
}

async function _requestQr(jar) {
  const qs =
    `multi_login=1&did=${_DID}&locale=${_LANG}&app_language=${_APPLANG}&aid=${_AID}` +
    `&account_sdk_source=web&sdk_version=%221.0.19%22&language=${_LANG}` +
    `&next=${_NEXT}&browser_name=chrome&unified_sdk=1&verifyFp=&target_aid=&standalone_aid=` +
    `&shark_extra=${_sharkExtra()}`;
  const res = await jar.get(
    `https://www.tiktok.com/passport/web/get_qrcode/?${qs}`,
    { headers: { accept: "application/json" } },
  );
  jar.take(res);
  const { token, qrcode_index_url, ttwid_migration_ticket: ttwidTicket } = (await res.json()).data;
  const clientSecret = _clientSecret();
  const index = new URL(qrcode_index_url);
  index.searchParams.set("next_url", `${index.searchParams.get("next_url")}?client_secret=${clientSecret}`);
  const png = (await QRCode.toBuffer(index.toString(), { type: "png", margin: 1, width: 420 })).toString("base64");
  log.info("login", `qr ${clientSecret} ${index.toString().slice(0, 160)}`);
  return { token, png, jar, ttwidTicket, clientSecret, created: Date.now() };
}

export async function startQrLogin() {
  const jar = _makeJar();
  await jar.get("https://www.tiktok.com/login/qrcode").then(jar.take);
  return await _requestQr(jar);
}

export async function refreshQrLogin({ jar }) {
  return await _requestQr(jar);
}

function _sharkExtra() {
  return encodeURIComponent(JSON.stringify({
    aid: Number(_AID), app_name: "Tik_Tok_Login", channel: "tiktok_web", device_platform: "web_pc",
    device_id: _DID, region: _REGION, priority_region: "", os: "windows", referer: "", root_referer: "",
    cookie_enabled: true, screen_width: 1920, screen_height: 1080, browser_language: _LANG,
    browser_platform: "Win32", browser_name: "Mozilla", browser_version: _UA, browser_online: true,
    verifyFp: _VERIFY_FP, app_language: _APPLANG, webcast_language: _LANG, tz_name: "Asia/Jakarta",
    is_page_visible: true, focus_state: true, is_fullscreen: false, history_len: 3,
    user_is_login: false, data_collection_enabled: false,
  }));
}

const _HOSTS = ["web-sg.tiktok.com", "login-us.www.tiktok.com", "login-eu.www.tiktok.com"];

export async function pollQrLogin(handle) {
  const { token, jar } = handle;
  let qs =
    `next=${_NEXT}&multi_login=1&did=${_DID}&locale=${_LANG}&app_language=${_APPLANG}&aid=${_AID}` +
    `&account_sdk_source=web&sdk_version=%221.0.19%22&language=${_LANG}` +
    `&token=${encodeURIComponent(token)}`;
  if (handle.twofa?.ticket) qs += `&passport_ticket=${encodeURIComponent(handle.twofa.ticket)}`;
  qs += `&unified_sdk=1&verifyFp=${_VERIFY_FP}&target_aid=&standalone_aid=&shark_extra=${_sharkExtra()}`;
  const [signed, gnarly] = signFull(qs, "", _UA, encodeURIComponent(jar.cookies.msToken || ""));
  const headers = {
    accept: "application/json, text/javascript",
    "accept-language": "en-GB,en;q=0.9",
    referer: "https://www.tiktok.com/login/qrcode",
  };
  if (jar.cookies.tt_csrf_token) headers["x-tt-passport-csrf-token"] = jar.cookies.tt_csrf_token;
  if (handle.ttwidTicket) headers["x-tt-passport-ttwid-ticket"] = handle.ttwidTicket;

  const hosts = handle.twofa?.ticket
    ? [...new Set([handle.twofa.apiDomain, ..._HOSTS].filter(Boolean))]
    : [_HOSTS[0]];
  let res, body, data;
  for (const host of hosts) {
    res = await jar.get(
      `https://${host}/passport/web/check_qrconnect/?${signed}&X-Gnarly=${encodeURIComponent(gnarly)}`,
      { headers },
    );
    jar.take(res);
    body = await res.json();
    const all = Array.isArray(body.data) ? body.data : [body.data || {}];
    data = all.find((x) => x.client_secret === handle.clientSecret) || all[0];
    if (data.status !== "expired") break;
  }
  if (handle.verified || data.error_code || data.status !== "new") {
    const age = Math.round((Date.now() - (handle.created || Date.now())) / 1000);
    const guard = res.headers.get("tt-ticket-guard-result");
    log.warn("login", `qr poll +${age}s ${hosts.length > 1 ? hosts.join(",") : hosts[0]}: ${JSON.stringify(body).slice(0, 240)} cookies=${Object.keys(jar.cookies).join(",")} guard=${guard} err=${res.headers.get("bd-tt-error-code")}`);
  }
  if (data.ttwid_migration_ticket) handle.ttwidTicket = data.ttwid_migration_ticket;
  if (data.error_code === 2135) handle.twofa = _readTwofa(res.headers, handle.twofa);
  if (data.redirect_url) {
    await jar.get(data.redirect_url, { headers: { referer: "https://www.tiktok.com/login/qrcode" } }).then(jar.take).catch(() => {});
    log.info("login", `qr redirect: ${data.redirect_url.slice(0, 120)} cookies=${Object.keys(jar.cookies).join(",")}`);
  }
  return data;
}

const _METHOD_LABELS = { 1: "telepon", 2: "email", 3: "password" };

function _readTwofa(headers, prev = {}) {
  const raw = headers.get("x-tt-verify-idv-decision-conf");
  if (!raw) return { ...prev, missing: true };
  if (!prev.ticket) log.info("login", `idv conf: ${raw.slice(0, 2000)}`);
  try {
    const conf = JSON.parse(raw);
    const methods = (conf.extra || []).map((x) => ({
      type: x.type,
      label: _METHOD_LABELS[x.type] || "metode lain",
      info: x.info || "",
      pseudoId: x.pseudo_id || "",
    }));
    let apiDomain = "";
    try {
      const inner = new URL(new URL(conf.url).searchParams.get("url") || "");
      apiDomain = new URL(inner.searchParams.get("api_domain") || "").host;
    } catch {}
    const pick = prev.chosen
      ? { pseudoId: prev.pseudoId, type: prev.type, info: prev.info, chosen: true }
      : methods.find((m) => m.type === 2) || methods[0] || {};
    return { ...pick, apiDomain, ticket: conf.passport_ticket || prev.ticket || "", methods };
  } catch {
    return { ...prev, missing: true };
  }
}

const _mix = (v) =>
  Buffer.from(String(v), "utf8").toString("hex").replace(/../g, (b) => (parseInt(b, 16) ^ 5).toString(16).padStart(2, "0"));

async function _authenticate(handle, fields) {
  let qs = `verifyFp=${_VERIFY_FP}&locale=${_LANG}&app_language=${_LANG}&shark_extra=${_sharkExtra()}`;
  const msToken = handle.jar.cookies.msToken;
  if (msToken) qs += `&msToken=${encodeURIComponent(msToken)}`;
  const body = Object.entries(fields).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  const [signed, gnarly] = signFull(qs, body, _UA, encodeURIComponent(handle.jar.cookies.msToken || ""));
  const headers = {
    "content-type": "application/x-www-form-urlencoded",
    accept: "application/json, text/javascript",
    origin: "https://www.tiktok.com",
    referer: "https://www.tiktok.com/",
    "accept-language": _LANG,
    "x-tt-passport-csrf-token": handle.jar.cookies.tt_csrf_token || "",
  };
  if (handle.ttwidTicket) headers["x-tt-passport-ttwid-ticket"] = handle.ttwidTicket;
  const res = await handle.jar.get(
    `https://${handle.twofa?.apiDomain || "web-sg.tiktok.com"}/passport/aaas/authenticate/?${signed}&X-Gnarly=${encodeURIComponent(gnarly)}`,
    { method: "POST", headers, body },
  );
  handle.jar.take(res);
  const r = await res.json();
  log.info("login", `idv ${fields.action}: ${JSON.stringify(r).slice(0, 220)} cookies=${Object.keys(handle.jar.cookies).join(",")}`);
  if (r.message !== "success") throw new Error(r.data?.description || r.message || "verifikasi gagal");
  return r.data || {};
}

export async function send2faCode(handle, type) {
  const t = handle.twofa || {};
  if (!t.ticket) throw new Error("tiket verifikasi hilang, scan ulang");
  const method = (t.methods || []).find((m) => String(m.type) === String(type)) || (t.methods || [])[0] || {};
  if (method.pseudoId) Object.assign(t, { pseudoId: method.pseudoId, type: method.type, info: method.info, chosen: true });
  await _authenticate(handle, {
    mix_mode: 0,
    pseudo_id: t.pseudoId || "PID00000000000000000",
    challenge_type: t.type || 2,
    action: 3,
    passport_ticket: t.ticket,
    aid: _AID,
    fixed_mix_mode: 0,
  });
  log.info("login", `verifikasi: kode dikirim ke ${t.info || "email/HP terdaftar"}`);
  return { type: t.type, info: t.info || "" };
}

export async function submit2faCode(handle, code) {
  const t = handle.twofa || {};
  if (!t.ticket) throw new Error("sesi verifikasi hilang, scan ulang");
  await _authenticate(handle, {
    mix_mode: 1,
    code: _mix(code),
    pseudo_id: t.pseudoId || "PID00000000000000000",
    challenge_type: t.type || 2,
    action: 4,
    passport_ticket: t.ticket,
    aid: _AID,
    fixed_mix_mode: 1,
  });
  log.ok("login", "verifikasi: kode diterima");
  return true;
}

export async function submit2faPassword(handle, password) {
  const t = handle.twofa || {};
  if (!t.ticket) throw new Error("sesi verifikasi hilang, scan ulang");
  const method = (t.methods || []).find((m) => m.type === 3);
  if (!method) throw new Error("akun ini nggak punya metode password");
  await _authenticate(handle, {
    mix_mode: 1,
    password: _mix(password),
    pseudo_id: method.pseudoId || t.pseudoId || "PID00000000000000000",
    challenge_type: 3,
    action: 5,
    passport_ticket: t.ticket,
    aid: _AID,
    fixed_mix_mode: 1,
  });
  log.ok("login", "verifikasi: password diterima");
  return true;
}

export async function saveLogin(cookies, name = null) {
  if (!cookies.sessionid) throw new Error("TikTok sent no sessionid");
  const safe = /^[A-Za-z0-9._-]{1,64}$/.test(name || "") ? name : null;
  const username = safe || await getOwnUserId(cookies).catch(() => null) || "session";
  return { username, path: writeCookies(cookies, username) };
}

export async function qrLogin(name = null) {
  let handle = await startQrLogin();

  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) handle = await refreshQrLogin(handle);
    const file = _qrFile(handle.token);
    fs.writeFileSync(file, Buffer.from(handle.png, "base64"));
    exec(_openFile(file), () => {});
    log.info("login", `scan this QR with the TikTok app (or open ${file})`);

    while (true) {
      await _sleep(2000);
      let data;
      try {
        data = await pollQrLogin(handle);
      } catch (e) {
        log.warn("login", `poll failed, retrying: ${e.message || e}`);
        continue;
      }
      if (data.status === "new") continue;
      if (data.status === "scanned") { log.info("login", "scanned, confirm in the app"); continue; }
      if (data.status === "confirmed") {
        try {
          const { username, path: p } = await saveLogin(handle.jar.cookies, name);
          log.ok("login", `session ${username} saved to ${p}, start the bot to use it`);
          return { username, path: p };
        } catch (e) {
          log.error("login", String(e));
          return null;
        }
      }
      log.warn("login", data.description || `QR ${data.status || "error"}, asking for a new one`);
      break;
    }
  }

  log.error("login", "login not confirmed, giving up");
  return null;
}
