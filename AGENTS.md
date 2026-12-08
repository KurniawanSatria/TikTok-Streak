# AGENTS.md

## What this is

TikTok DM bot in plain JS running on Node 22.5+ (including Node 24). It talks directly to TikTok's internal WebSocket/REST APIs with hand-rolled protobuf and request signers (no browser automation). There is no lint, typecheck, or CI; verification is the four test scripts.

## Commands

```bash
npm install
node src/main.js                         # start bot (loads every session/*.json), then keep a command prompt
node index.js                             # what the host runs: same thing, no arguments
node src/main.js login                    # QR login: the QR is drawn in the terminal, 2FA code is typed there too
                                          # (saves session/<uid>.json; optional: login <name>)
node src/main.js cookies <file>.json      # import cookies (must contain sessionid); writes session/_temp.json, rename to <username>.json
node smoke.js                             # signer, proto, client, sqlite checks
node test_scheduler.js
node test_recv.js
node test_autoreact.js
```

Run all four test scripts after changes. They are plain scripts printing PASS/FAIL (some exit 1 on failure), not a test framework. Tests must not hit the network — use fake bots and the `__setRecipientsForTest` / `__setConfirmWaitForTest` hooks in `src/plugins/scheduler.js`.

## Gotchas

- ESM (`"type": "module"`): relative imports need the `.js` extension.
- Protobuf ints above 2^53 (e.g. msg_type `7524542718409605381`) are BigInt. Varint parsing must accumulate in BigInt (`LttkClient._readVarint`) — plain `<<` goes negative past bit 31 and TikTok silently drops the message/reaction. End 32-bit bitwise ops with `>>> 0`; use `Math.imul` for FNV-style hashing.
- The signers are a port of a Python original and were verified byte-exact — don't refactor `src/signers/` or `src/core/signer_client.js` output format.
- Outgoing messages go over the WebSocket as prebuilt protobuf packets (`build*Packet` in `src/core/proto.js`), not REST. REST calls in `src/core/api.js` must be signed with `signFull()` (appends X-Dynosaur/X-Gnarly/X-Bogus to the query).
- Private conversation ids are ordered numerically: `0:1:{smaller uid}:{larger uid}`. A mis-ordered id is silently dropped by TikTok (no echo → scheduler marks UNCONFIRMED). Use the sorted constructor in `scheduler.js _convIdFor`.
- Config (WS URL, tokens, device ids) is hardcoded constants in `src/config.js`; there is no env loading — edit the file.
- One process can host many sessions (`session/*.json`). Each session gets its own db at `db/<username>.db`; only the session-less client (config `COOKIES`) uses the legacy root `messages.db`. Per-session REST calls in `core/api.js` must be handed `cookies`/`ownUserId` — never fall back to `config.COOKIES` inside a session.
- Plugins are every `src/plugins/*.js` not starting with `_`. They hot-reload by mtime (1 s watcher) and export optional `onStart(bot)`, `onMessage(bot, msg)`, `onReaction`, `onDelete`. Errors thrown in hooks are caught and logged; they don't stop the bot.
- Browser login needs a real Chrome/Brave; the host has none, so a portable `bin/chrome-linux64/chrome` ships alongside the bot (excluded from SFTP sync, found automatically, needs `--no-sandbox`). The login page stays headless: the terminal reads the QR pixels off its canvas and types the 2FA code into it over CDP, so there is no window to open.
- Terminal only: `index.js` starts every session in `session/*.json` plus the prompt in `src/main.js` (`login`, `start`, `close`, `remove`, `settings`, `stop`). There is no web dashboard.
- Incoming WS frames may be LZ4-compressed (`__lz4` marker) — parse the decompressed buffer when present.
- `messages.db` at repo root is the Bun SQLite message store, auto-pruned to 1000 rows; safe to delete while the bot is stopped.
- Scheduler recipients live in the `recipients(uid, username)` table of `messages.db` (empty by default); users add/remove themselves with `/autostreak on` / `/autostreak off` inside a private chat. Messages are in `MESSAGE` at the top of `src/plugins/scheduler.js`; it sends once a day at 22:00 WIB (only the first configured time is used).
