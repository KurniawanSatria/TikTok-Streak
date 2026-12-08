import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SESSION_DIR = path.join(__dirname, "..", "session");

export function loadSession(username) {
  try { return JSON.parse(fs.readFileSync(path.join(SESSION_DIR, `${username}.json`), "utf8")); }
  catch { return null; }
}

export function listSessions() {
  try { return fs.readdirSync(SESSION_DIR).filter(f => f.endsWith(".json")).map(f => f.slice(0, -5)); }
  catch { return []; }
}

export function parseCookies(text) {
  const source = text.replace(/^\uFEFF/, "").trim();
  const cookies = {};
  if (source.startsWith("{") || source.startsWith("[")) {
    const data = JSON.parse(source);
    if (Array.isArray(data)) {
      for (const c of data) {
        if (c.domain && !/(^|\.)tiktok\.com$/i.test(c.domain)) continue;
        cookies[c.name] = c.value;
      }
    } else Object.assign(cookies, data);
  } else if (source.includes("\t")) {
    for (let line of source.split(/\r?\n/)) {
      line = line.replace(/^#HttpOnly_/, "");
      if (!line || line.startsWith("#")) continue;
      const fields = line.split("\t");
      if (fields.length !== 7) throw new Error("Invalid Netscape cookie row (expected 7 tab-separated fields)");
      if (/(^|\.)tiktok\.com$/i.test(fields[0])) cookies[fields[5]] = fields[6];
    }
  } else {
    for (const pair of source.replace(/^Cookie:\s*/i, "").split(";")) {
      const i = pair.indexOf("=");
      if (i < 1) throw new Error("Invalid Cookie header");
      cookies[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
    }
  }
  for (const [name, value] of Object.entries(cookies)) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || typeof value !== "string" || /[\r\n;\x00]/.test(value)) {
      throw new Error("Invalid cookie name or value");
    }
  }
  if (!cookies.sessionid) throw new Error("TikTok sessionid not found in cookies file");
  return cookies;
}

export function readCookies(file) {
  return parseCookies(fs.readFileSync(file, "utf8"));
}

export function writeCookies(cookies, username = "_temp") {
  fs.mkdirSync(SESSION_DIR, { recursive: true });
  const p = path.join(SESSION_DIR, `${username}.json`);
  fs.writeFileSync(p, JSON.stringify(cookies, null, 2));
  return p;
}

export function sessionDbPath(username) {
  return path.join(SESSION_DIR, "..", "db", `${username}.db`);
}
