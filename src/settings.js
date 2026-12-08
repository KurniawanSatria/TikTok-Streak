import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "db", "settings.json");

export const DEFAULTS = { times: ["22:00"], prompt: "" };

export function readSettings(username) {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8"))[username] || {}; }
  catch { return {}; }
}

export function writeSettings(username, value) {
  let all = {};
  try { all = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch {}
  all[username] = value;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(all, null, 2));
}
