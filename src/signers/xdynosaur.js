import { ChaCha20, _grb, _kpv, _twc, _fwt } from "./xgnarly.js";

function _cvn(cipher, keyBytes) {
  const pos = _grb(keyBytes, cipher);
  return Buffer.concat([cipher.slice(0, pos), keyBytes, cipher.slice(pos)]);
}

function _wdp(packed) {
  const keyLen = 48;
  for (let pos = 0; pos + keyLen <= packed.length; pos++) {
    const test = packed.slice(pos, pos + keyLen);
    const cipher = Buffer.concat([packed.slice(0, pos), packed.slice(pos + keyLen)]);
    if (_grb(test, cipher) === pos) return [test, cipher];
  }
  throw new Error("alignment fault");
}

const _B64_STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
const _B64_ALT = "u09tbS3UvgDEe6r-ZVMXzLpsAohTn7mdINQlW412GqBjfYiyk8JORCF5/xKHwacP=";

function _gzt(data) {
  return data.toString("base64").split("").map(c => {
    const i = _B64_STD.indexOf(c);
    return i === -1 ? c : _B64_ALT[i];
  }).join("");
}

function _ykm(text) {
  const clean = text.replace(/\s+/g, "").split("").map(c => {
    const i = _B64_ALT.indexOf(c);
    return i === -1 ? c : _B64_STD[i];
  }).join("");
  return Buffer.from(clean, "base64");
}

function _bjx(signType, mode) {
  return ((signType & 0x03) << 6) | 0x08 | (mode & 0x07);
}

function _rhl(header) {
  return {
    sign_type: (header >> 6) & 0x03,
    has_flag_8: !!(header & 0x08),
    mode: header & 0x07,
  };
}

function _qpw(text) {
  let h = 2166136260;
  const bytes = Buffer.from(text, "utf8");
  for (const b of bytes) {
    const x = ((h ^ b) >>> 0);
    const product = Math.imul(x, 16777619) >>> 0;
    h = ((product + product * 32) & 0xFFFFFFFF) >>> 0;
  }
  return h >>> 0;
}

function _fvs(value) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(value >>> 0);
  return b;
}

function _nzr(data) {
  if (data.length !== 4) return null;
  return data.readUInt32BE(0);
}

function _wjb(text) {
  text = String(text);
  const out = Buffer.alloc(Math.max(text.length, 4) + 2);
  for (let idx = 0; idx < text.length; idx++) {
    let val = (text.charCodeAt(idx) ^ (103 + idx)) + ((idx & 0xAA) + 1);
    val = (val << 2) + ((val << 2) >> 8);
    out[idx] = ((val & 0xFF) ^ 0xBB) + 1 & 0xFF;
  }
  for (let idx = text.length; idx < 4; idx++) out[idx] = 0xDD + idx;
  out.writeUInt16BE(text.length, out.length - 2);
  return out;
}

function _kmd(text) {
  text = String(text);
  const out = Buffer.alloc(Math.max(text.length, 4) + 2);
  for (let idx = 0; idx < text.length; idx++) {
    let val = ((text.charCodeAt(idx) ^ (102 + idx)) + (idx & 0xAA)) ^ 0xA5;
    val = (val << 1) + ((val << 1) >> 8);
    out[idx] = (val & 0xFF) ^ 0xBB;
  }
  for (let idx = text.length; idx < 4; idx++) out[idx] = 0xDD + idx;
  out.writeUInt16BE(text.length, out.length - 2);
  return out;
}

function _uzq(tag, value) {
  return Buffer.concat([Buffer.from([tag]), _fwt(value.length), value]);
}

function _dlv(records) {
  return Buffer.concat(records.map(rec => _uzq(rec.tag, rec.value)));
}

const FIXED_VALUE = Buffer.from([94, 222, 223, 224, 0, 1]);

function _srj(envcode, timestamp, field8) {
  const xorHalf = (timestamp >> 16) ^ (field8 >> 16) ^ (timestamp & 0xFFFF) ^ (field8 & 0xFFFF);
  return ((envcode << 16) | xorHalf) & 0xFFFFFFFF;
}

function _ecp(qs, body, ua, ubcode, canvas, version, scmVer, ts, field8, totalReqs, encReqs, envcode, exProof, exScm, exDigest, exProofHash) {
  const entries = [
    [32, FIXED_VALUE],
    [33, FIXED_VALUE],
    [34, FIXED_VALUE],
    [35, _wjb("0")],
    [36, _wjb(_srj(envcode, ts, field8))],
    [37, _wjb(encReqs)],
    [38, _wjb(envcode)],
    [39, _wjb(ts)],
    [40, _wjb(exProof)],
    [41, _wjb("0")],
    [42, _wjb(version)],
    [43, _fvs(_qpw(body))],
    [44, _wjb(canvas)],
    [45, _wjb("0")],
    [46, _fvs(_qpw(qs))],
    [47, _wjb(totalReqs)],
    [48, _fvs(_qpw(ua))],
    [49, _wjb(scmVer)],
    [50, _wjb(exScm)],
    [51, _wjb(exDigest)],
    [52, _wjb(field8)],
    [53, _wjb("0")],
    [54, _wjb(ubcode)],
    [55, _wjb("0")],
    [56, _fvs(exProofHash === null ? _qpw(body) : exProofHash)],
  ];

  let checksum = 0;
  for (const [, val] of entries) checksum ^= val[1];
  entries[0] = [32, _kmd(checksum)];

  return _dlv(entries.map(([t, v]) => ({ tag: t, value: v })));
}

export function packXdynosaur(qs, body, ua, opts = {}) {
  const {
    ubcode = 0, canvas = 1245783967,
    version = "5.3.0", scm_version = "1.0.0.382",
    timestamp = null, field8 = null, total_reqs = 1,
    enc_reqs = 1, envcode = 1, ex_proof = 0,
    sign_type = 1, mode = 3, key_words = null,
  } = opts;

  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  const f8 = field8 ?? _kpv();

  let exScm, exDigest, exProofHash;
  if (version === "5.3.0") {
    exScm = "1.0.0.2695";
    exDigest = "1b98a897ac64bcef2414bf38b8549d4c";
    exProofHash = 0x0D4CBEA1;
  } else if (["5.3.1", "5.3.2"].includes(version)) {
    exScm = "0";
    exDigest = "0";
    exProofHash = null;
  } else {
    throw new Error(`unknown descriptor: ${version}`);
  }

  const payload = _ecp(
    qs, body, ua, ubcode, canvas, version, scm_version,
    ts, f8, total_reqs, enc_reqs, envcode,
    ex_proof, exScm, exDigest, exProofHash
  );

  let kw = key_words;
  let keyBytes;
  if (kw === null) {
    [kw, keyBytes] = _twc();
  } else {
    if (kw.length !== 12) throw new Error("invalid operand");
    kw = kw.map(w => w & 0xFFFFFFFF);
    keyBytes = Buffer.concat(kw.map(w => {
      const b = Buffer.alloc(4); b.writeUInt32LE(w); return b;
    }));
  }

  const encrypted = new ChaCha20(kw).encrypt(payload);
  const packed = _cvn(encrypted, keyBytes);
  const header = Buffer.from([_bjx(sign_type, mode)]);
  return _gzt(Buffer.concat([header, packed]));
}
