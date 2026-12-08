# AutoStreak — TikTok DM & Streak Bot

English | [Bahasa Indonesia](README.id.md)

A lightweight, multi-session TikTok Direct Message and daily streak bot written in plain JavaScript (ESM) for **Node.js 22.5+**.

AutoStreak communicates directly with TikTok's internal WebSocket and REST APIs using custom protobuf packet builders and byte-exact request signers (`X-Gnarly`, `X-Dynosaur`, `X-Bogus`) — no browser automation is used while the bot is running.

> **Disclaimer:** This project uses reverse-engineered internal TikTok APIs and is not affiliated with TikTok. Use at your own risk.
>
> *Looking for the legacy Puppeteer + GitHub Actions version? Check the [`puppeteer-version`](https://github.com/KurniawanSatria/TikTok-Streak/tree/puppeteer-version) branch.*

---

## Features

- **Direct WebSocket & REST Protocol** — Sends and receives DMs, reactions, deletions, and read receipts over TikTok's binary protobuf WebSocket (with LZ4 frame decompression) and signed REST endpoints.
- **Multi-Session Support** — Host multiple TikTok accounts in a single Node.js process (`session/<name>.json`), each with its own isolated SQLite database (`db/<name>.db`).
- **Headless Terminal QR Login** — Scan the TikTok login QR code directly inside your terminal (with interactive 2FA code support over Chrome DevTools Protocol).
- **Flexible Cookie Import** — Import cookies from JSON (object or extension array), Netscape `cookies.txt`, or a raw `Cookie:` HTTP header.
- **Automatic Daily Streak Scheduler** — Auto-syncs existing 1-on-1 DM conversations, sends daily streak messages with motivational quotes at a configurable WIB (`Asia/Jakarta`) time, verifies WebSocket delivery echoes, and tracks consecutive streak days.
- **Auto-Read Receipts** — Automatically acknowledges incoming messages (`/v1/message/ack`), throttled per conversation.
- **Hot-Reloading Plugins** — Drop `.js` plugins into `src/plugins/` to handle `onStart`, `onMessage`, `onReaction`, and `onDelete` without restarting the bot.

---

## Requirements

- **Node.js `>= 22.5.0`** (required for the built-in `node:sqlite` module; Node 22.5+ and Node 24 supported).
- **Google Chrome or Brave** *(optional, only required for terminal `login` QR flow)*.
  - On headless Linux servers without a system browser, place a portable binary at `bin/chrome-linux64/chrome` or set the `AUTOSTREAK_CHROME` environment variable.
  - Set `AUTOSTREAK_BROWSER_WINDOW=1` if you want to see the browser window during QR login instead of headless mode.

---

## Installation

```bash
npm install
```

---

## Quick Start

### 1. Log in or import cookies

**Option A — Terminal QR Login (Recommended):**

```bash
npm run login
# or give the session a custom name:
node src/main.js login myaccount
```

Scan the QR code rendered in your terminal using the TikTok mobile app and enter any 2FA verification code if prompted. Your session will be saved to `session/<name>.json`.

**Option B — Import Cookies File:**

```bash
node src/main.js cookies cookies.json
```

Accepts JSON (`{"sessionid": "..."}` or browser extension cookie array), Netscape tab-separated format, or a raw `Cookie:` header string (must include `sessionid`). Saves to `session/_temp.json` — rename it to `session/<username>.json`.

### 2. Start the bot

```bash
npm start
# equivalent to:
node src/main.js
# or:
node index.js
```

All sessions in `session/*.json` will start automatically, followed by an interactive terminal prompt.

---

## Interactive Console Commands

Once the bot is running in the terminal, you can manage sessions live:

| Command | Description |
| :--- | :--- |
| `login [name]` | Launch terminal QR login and immediately start the new session |
| `list` | List all loaded sessions and their current state (`active` / `stopped`) |
| `start [username]` | Start a specific session, or start all saved sessions if omitted |
| `close [username]` | Log out / close an active TikTok session (keeps the session file) |
| `remove <username>` | Stop, log out, and delete `session/<username>.json` and `db/<username>.db` |
| `settings [username] [HH:MM]` | View or update the daily streak schedule in WIB (e.g. `settings myaccount 22:00`) |
| `stop` | Stop all running sessions and exit the process |

You can also list saved session files from the CLI without starting the bot:

```bash
node src/main.js session
```

---

## Chat Commands (DM)

Send these commands in a TikTok Direct Message to an active bot account:

| Command | Scope | Description |
| :--- | :--- | :--- |
| `/autostreak on` | Private DM | Opt in to the daily streak list |
| `/autostreak off` | Private DM | Opt out of the daily streak list (persists across auto-syncs) |
| `/liststreak` | Private DM | Display all recipients, consecutive streak days per user, total streak days, and scheduled time |
| `/blast` | DM | Manually trigger the streak broadcast immediately |

---

## How the Streak Scheduler Works

1. **Auto-Sync Recipients:** On startup (and every 10 minutes), `src/plugins/scheduler.js` fetches the account's existing 1-on-1 DM conversations and adds them to the session's `recipients` SQLite table, skipping anyone in the `optout` table.
2. **Daily Schedule:** Once per day at the configured WIB (`Asia/Jakarta`) time (defaults to `22:00` WIB; only the first configured time is used), the bot sends a streak message to every recipient. If the bot starts up within 60 minutes after the scheduled time and hasn't sent today's streak yet, it catches up automatically.
3. **Message Content & Quotes:** Fetches unique motivational quotes from `quotes.liupurnomo.com` (`streak for today\n\n<quote>`). If the quote API is unreachable, it falls back to `STRIK`, `STREAK`, or `API`.
4. **Delivery Confirmation:** Each outgoing WebSocket message waits for TikTok's server echo before recording a confirmed delivery in the `sent` table used to calculate consecutive streak days.

---

## Writing Plugins

Every `.js` file inside `src/plugins/` (except files starting with `_`) is loaded automatically and **hot-reloaded** whenever the file is modified.

A plugin can export any of the following async hooks:

```js
export async function onStart(bot) {
  // Called when the WebSocket connects or when the plugin is hot-reloaded
}

export async function onMessage(bot, msg) {
  // Called on incoming DMs
  if (msg.text.trim() === "/ping") {
    await bot.sendMessage({ convId: msg.conv_id, text: "pong" });
  }
}

export async function onReaction(bot, event) {
  // Called when a message reaction is added/removed
}

export async function onDelete(bot, event) {
  // Called when a message is deleted
}
```

---

## Project Structure

```text
├── index.js                 # Host entry point (imports src/main.js)
├── package.json
├── session/                 # Per-account cookie files (<username>.json)
├── db/                      # Per-account SQLite databases (<username>.db) & settings.json
└── src/
    ├── main.js              # CLI entry point & interactive multi-session console
    ├── client.js            # AutoStreakClient (WebSocket, LZ4, protobuf, SQLite, plugins)
    ├── browser_login.js     # Headless Chrome/Brave CDP QR & 2FA terminal login
    ├── login.js             # QR login helpers & session persistence
    ├── sessions.js          # Cookie parser & session file helpers
    ├── settings.js          # Per-session schedule configuration (db/settings.json)
    ├── config.js            # WebSocket URL, device parameters, and static config
    ├── log.js               # Colored terminal logger
    ├── core/
    │   ├── api.js           # Signed REST API calls (profiles, inbox, history, ack, strangers)
    │   ├── proto.js         # Protobuf packet builders (send, react, delete, share video)
    │   └── signer_client.js # signFull() query/body signer (X-Gnarly, X-Dynosaur, X-Bogus)
    ├── signers/
    │   ├── xgnarly.js       # X-Gnarly signer (ChaCha20)
    │   ├── xdynosaur.js     # X-Dynosaur signer (ChaCha20)
    │   └── bogus.js         # X-Bogus signer (RC4 + MD5)
    └── plugins/
        └── scheduler.js     # Daily auto-streak scheduler & DM commands
```
