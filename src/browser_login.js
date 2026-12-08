import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as log from "./log.js";
import { saveLogin } from "./login.js";

const PORT = 9333;
const PROFILE = path.join(os.tmpdir(), "autostreak-browser-profile");
const URL_QR = "https://www.tiktok.com/login/qrcode";
const W = 430, H = 700;
const HEADLESS = !process.env.AUTOSTREAK_BROWSER_WINDOW;
const _UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
const _sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const _EXES = [
  [process.env["PROGRAMFILES"], "BraveSoftware/Brave-Browser/Application/brave.exe"],
  [process.env["PROGRAMFILES(X86)"], "BraveSoftware/Brave-Browser/Application/brave.exe"],
  [process.env.LOCALAPPDATA, "BraveSoftware/Brave-Browser/Application/brave.exe"],
  [process.env["PROGRAMFILES"], "Google/Chrome/Application/chrome.exe"],
  [process.env["PROGRAMFILES(X86)"], "Google/Chrome/Application/chrome.exe"],
  [process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"],
  [path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "bin/chrome-linux64/chrome"],
];

function _exe() {
  if (process.env.AUTOSTREAK_CHROME) return process.env.AUTOSTREAK_CHROME;
  for (const [base, rel] of _EXES) {
    const p = base && path.join(base, rel);
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function _elfCpu(p) {
  try {
    const b = Buffer.alloc(20);
    const fd = fs.openSync(p, "r");
    fs.readSync(fd, b, 0, 20, 0);
    fs.closeSync(fd);
    if (b[0] !== 0x7f || b[1] !== 0x45) return null;
    return { 0x3e: "x64", 0xb7: "arm64", 0xf3: "riscv64" }[b[18]] || `0x${b[18].toString(16)}`;
  } catch {
    return null;
  }
}

const _alive = () => fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false);
export const browserAlive = _alive;
function _unlock() {
  for (const f of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
    try { fs.rmSync(path.join(PROFILE, f), { force: true }); } catch {}
  }
}

const _page = async () => {
  const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).catch(() => []);
  return list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) || null;
};

async function _cmd(method, params = {}) {
  const page = await _page();
  if (!page) return null;
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const result = await new Promise((res, rej) => {
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m.result ?? m.error ?? null); };
    ws.onerror = rej;
    ws.send(JSON.stringify({ id: 1, method, params }));
  });
  ws.close();
  return result;
}

export async function startBrowserLogin() {
  if (!(await _alive())) {
    const exe = _exe();
    if (!exe) throw new Error("Brave/Chrome nggak ketemu di komputer ini (isi AUTOSTREAK_CHROME atau taruh bin/chrome-linux64/chrome)");
    const cpu = _elfCpu(exe);
    if (cpu && cpu !== process.arch) throw new Error(`${exe} itu binary ${cpu}, tapi host ini ${process.arch} — nggak bisa dijalanin`);
    _unlock();
    const BLOG = path.join(os.tmpdir(), "autostreak-browser.log");
    const fd = fs.openSync(BLOG, "w");
    const child = spawn(exe, [
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      `--window-size=${W},${H}`,
      `--user-agent=${_UA}`,
      ...(HEADLESS ? ["--headless=new", "--disable-gpu"] : []),
      ...(process.platform === "linux" ? ["--no-sandbox"] : []),
      "--no-first-run",
      "--no-default-browser-check",
      URL_QR,
    ], { stdio: ["ignore", "ignore", fd], detached: true });
    fs.closeSync(fd);
    child.unref();
    let code = null;
    child.on("exit", (c) => { code = c; });
    for (let i = 0; i < 80 && code === null && !(await _alive()); i++) await _sleep(250);
    if (!(await _alive())) {
      const why = fs.readFileSync(BLOG, "utf8").trim().split("\n").slice(-2).join(" | ");
      throw new Error(`browser gagal nyala (exit ${code}) ${why || exe}`);
    }
    await _sleep(1500);
  }
  await _cmd("Network.clearBrowserCookies").catch(() => {});
  await _cmd("Page.navigate", { url: URL_QR }).catch(() => {});
  await _sleep(2000);
  return { port: PORT, profile: PROFILE };
}

export async function browserCookies() {
  const all = (await _cmd("Network.getAllCookies"))?.cookies || [];
  const jar = {};
  for (const c of all) if (c.name && /(^|\.)tiktok\.com$/.test(c.domain)) jar[c.name] = c.value;
  return jar;
}

const _QR_JS = `(() => {
  const c = [...document.querySelectorAll('canvas')].find((x) => x.width > 100 && x.width === x.height);
  if (!c) return null;
  const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  // a transparent canvas pixel reads as black, so put the qr on white first
  const lum = (x, y) => {
    const i = (y * c.width + x) << 2, a = px[i + 3] / 255;
    return (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) * a + 255 * (1 - a);
  };
  const finder = (rows, x, y) =>
    ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111']
      .every((p, i) => rows[y + i].slice(x, x + 7) === p);
  for (let n = 21; n <= 41; n += 4) {
    const s = c.width / n, rows = [];
    let ok = true;
    for (let y = 0; y < n && ok; y++) {
      let line = '';
      for (let x = 0; x < n; x++) {
        const v = lum(Math.floor((x + 0.5) * s), Math.floor((y + 0.5) * s));
        if (v > 90 && v < 165) { ok = false; break; } // gray: the grid is off, so this n is wrong
        line += v < 128 ? '1' : '0';
      }
      rows.push(line);
    }
    if (ok && finder(rows, 0, 0) && finder(rows, n - 7, 0) && finder(rows, 0, n - 7)) return rows;
  }
  return null;
})()`;

function _qrText(rows) {
  const out = [];
  for (let y = -2; y < rows.length + 2; y++) {
    let line = "    ";
    for (let x = 0; x < rows.length; x++) line += y < 0 || y >= rows.length ? "  " : rows[y][x] === "1" ? "██" : "  ";
    out.push(line + "    ");
  }
  return out.join("\n");
}

export async function browserType(text) {
  const ok = await browserEval(`(() => {
    const i = [...document.querySelectorAll('input')].find(x => /code/i.test(x.placeholder || ''));
    if (!i) return false;
    i.focus(); i.select();
    return true;
  })()`);
  if (!ok) throw new Error("kolom kode belum muncul di browser");
  await _cmd("Input.insertText", { text });
}

export async function browserState() {
  const s = await browserEval(`(() => ({
    t: document.body ? document.body.innerText.slice(0, 4000) : '',
    code: [...document.querySelectorAll('input')].some((x) => /code|verification/i.test(x.placeholder || '')),
  }))()`).catch(() => null) || { t: "", code: false };
  // the code box only shows up after a method is picked, so an input means we are past that step
  if (s.code) return "verify";
  if (/choose a (way|method)|send (the )?code|get (the )?code|text me|authenticator|verification method|verify (your )?identity/i.test(s.t)) return "method";
  if (/Log in with QR code|Scan with your/i.test(s.t)) return "qr";
  return "other";
}

// the verification step lives in a modal; the rest of tiktok is full of "Follow"/"Message"/"View all" buttons
const _PICKABLE = `(() => {
  const KW = /(e-?mail|sms|text me|phone|whats?app|authenticator|verification|verify|send (the )?code|kode|nomor)/i;
  const modal = [...document.querySelectorAll('[role="dialog"], [class*="Modal" i], [class*="modal" i]')]
    .find((d) => d.offsetParent && /verify|verification|choose|method|code/i.test(d.innerText || ''));
  const pool = [...(modal || document).querySelectorAll('button, [role="button"], a')];
  return pool.filter((e) => {
    const t = (e.innerText || '').trim().replace(/\\s+/g, ' ');
    const r = e.getBoundingClientRect();
    if (!t || t.length > 90 || r.width < 10 || r.height < 10 || e.disabled) return false;
    return modal ? true : KW.test(t);
  });
})()`;

export async function browserChoices() {
  return (await browserEval(`(() => ${_PICKABLE}.map((e) => e.innerText.trim().replace(/\\s+/g, ' ').slice(0, 70)).slice(0, 6))()`)) || [];
}

export async function browserPick(n) {
  return browserEval(`(() => { const e = ${_PICKABLE}[${Number(n) || 0}]; if (!e) return false; e.click(); return true; })()`);
}

// the page shows a frame and forwards taps, so the login browser can stay off screen
export async function browserShot() {
  const r = await _cmd("Page.captureScreenshot", { format: "png" }).catch(() => null);
  return r?.data || "";
}

export async function browserClick(x, y) {
  const cx = Number(x) || 0, cy = Number(y) || 0;
  for (const type of ["mousePressed", "mouseReleased"]) {
    await _cmd("Input.dispatchMouseEvent", { type, x: cx, y: cy, button: "left", clickCount: 1 });
    if (type === "mousePressed") await _sleep(60);
  }
  return true;
}

export async function browserEval(expression) {
  const r = await _cmd("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }).catch(() => null);
  return r?.result?.value ?? null;
}

export async function browserSubmitCode() {
  return browserEval(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => /^(Next|Continue|Verify|Submit)$/i.test(x.innerText.trim()) && !x.disabled);
    if (!b) return false;
    b.click();
    return true;
  })()`);
}

export async function closeBrowserLogin() {
  const v = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json()).catch(() => null);
  if (!v?.webSocketDebuggerUrl) return;
  const ws = new WebSocket(v.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; }).catch(() => null);
  ws.send(JSON.stringify({ id: 1, method: "Browser.close" }));
  await _sleep(300);
  ws.close();
}

export async function browserLogin(name = null, ask = null, timeoutMs = 600000) {
  await startBrowserLogin();
  log.info("login", "scan this QR with the TikTok app");
  let printed = "", state = "", lastQr = 0, asked = 0, askedMethod = 0;
  for (let i = 0; i < timeoutMs / 1000; i++) {
    await _sleep(1000);
    const jar = await browserCookies().catch(() => ({}));
    if (jar.sessionid) {
      const saved = await saveLogin(jar, name);
      log.ok("login", `session ${saved.username} saved to ${saved.path}`);
      await closeBrowserLogin().catch(() => {});
      return saved;
    }
    if (!(await _alive())) throw new Error("browser ketutup sebelum login selesai, coba lagi");
    const now = await browserState().catch(() => "other");
    if (now !== state) {
      state = now;
      if (now === "method") log.info("login", "tiktok minta pilih metode verifikasi");
      if (now === "verify") log.info("login", "verifikasi 2FA: masukkan kode yang dikirim ke email/HP akun");
    }
    // tiktok will not send the code until a method is chosen, so that screen needs its own step
    if (now === "method" && ask && Date.now() - askedMethod > 5000) {
      askedMethod = Date.now();
      const list = await browserChoices().catch(() => []);
      if (list.length) {
        console.log(list.map((t, n) => `  ${n + 1}. ${t}`).join("\n"));
        const pick = String((await ask("pilih metode (enter = 1): ")) || "").trim();
        const n = Math.max(1, parseInt(pick, 10) || 1) - 1;
        if (await browserPick(n).catch(() => false)) log.info("login", `metode ${n + 1} dipilih`);
        else log.warn("login", "pilihan metode gagal, coba pilih lagi");
        await _sleep(1500);
        continue;
      }
    }
    if (now === "qr" && Date.now() - lastQr > 5000) {
      lastQr = Date.now();
      const rows = await browserEval(_QR_JS).catch(() => null);
      const text = rows ? _qrText(rows) : "";
      if (text && text !== printed) { printed = text; console.log(text); }
    }
    if (now === "verify" && ask && Date.now() - asked > 20000) {
      asked = Date.now();
      const code = String((await ask("kode 2FA (enter = lewati): ")) || "").trim();
      if (!code) continue;
      try {
        await browserType(code);
        await browserSubmitCode();
        log.info("login", "kode dikirim");
      } catch (e) {
        log.warn("login", `input kode gagal: ${e.message || e}`);
      }
    }
  }
  throw new Error("login timed out, nothing saved");
}

