const _NO_COLOR = process.stdout.isTTY === false || process.env.NO_COLOR;

const _R = _NO_COLOR ? "" : `\x1b[0m`;
const _DIM = _NO_COLOR ? "" : `\x1b[2m`;

const _CYAN = _NO_COLOR ? "" : `\x1b[96m`;
const _GREEN = _NO_COLOR ? "" : `\x1b[92m`;
const _YELLOW = _NO_COLOR ? "" : `\x1b[93m`;
const _RED = _NO_COLOR ? "" : `\x1b[91m`;
const _MAGENTA = _NO_COLOR ? "" : `\x1b[95m`;
const _BOLD = _NO_COLOR ? "" : `\x1b[1m`;

function _tag(color, tag) { return `${color}${_BOLD}[${tag}]${_R}`; }

export function info(tag, msg) { console.log(`${_tag(_CYAN, tag)} ${msg}`); }
export function ok(tag, msg) { console.log(`${_tag(_GREEN, tag)} ${_GREEN}${msg}${_R}`); }
export function warn(tag, msg) { console.log(`${_tag(_YELLOW, tag)} ${_YELLOW}${msg}${_R}`); }
export function error(tag, msg) { console.log(`${_tag(_RED, tag)} ${_RED}${msg}${_R}`); }

export function msg(ts, sender, group, text) {
  const tsPart = `${_DIM}[${ts}]${_R}`;
  const groupPart = group ? ` ${_MAGENTA}[${group}]${_R}` : "";
  console.log(`${tsPart}${groupPart} ${_BOLD}${sender}${_R}: ${text}`);
}

export function reaction(ts, sender, action, emoji) {
  const tsPart = `${_DIM}[${ts}]${_R}`;
  console.log(`${tsPart} ${_BOLD}${sender}${_R}: [${_YELLOW}${action} ${emoji}${_R}]`);
}

export function plugin(tag, action, name) {
  const color = action === "new" ? _GREEN : action === "deleted" ? _RED : _YELLOW;
  console.log(`${_tag(_CYAN, tag)} plugin ${color}${action}${_R}: ${name}`);
}
