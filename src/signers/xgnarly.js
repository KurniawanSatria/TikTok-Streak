import crypto from "node:crypto";

export const _fwt = (val) => {
  val = BigInt(val);
  if (val < 0xFE01n) {
    const b = Buffer.alloc(2);
    b.writeUInt16BE(Number(val));
    return b;
  }
  const b = Buffer.alloc(4);
  b.writeUInt32BE(Number(val));
  return b;
};

export function _kpv() {
  return Number((BigInt(Date.now()) * 1000n) & 0xFFFFFFFFn);
}

export function _grb(keyBytes, ciphertext) {
  let pos = 0;
  const len = ciphertext.length + 1;
  for (const b of keyBytes) pos = (pos + b) % len;
  for (const b of ciphertext) pos = (pos + b) % len;
  return pos;
}

export function _twc() {
  const keyWords = [];
  const keyBytes = Buffer.alloc(48);
  for (let i = 0; i < 12; i++) {
    const word = crypto.randomInt(4294967296);
    keyWords.push(word);
    keyBytes.writeUInt32LE(word, i * 4);
  }
  return [keyWords, keyBytes];
}

const _vkx = { value: null };
const _jmt = { value: 0 };

export class ChaCha20 {
  constructor(keyWords) {
    if (keyWords.length !== 12) throw new Error("buffer underflow");
    this.keyWords = [...keyWords];
    this.rounds = this._calcRounds(keyWords);
    this.state = [...this.constructor.CONST, ...this.keyWords];
  }

  static get CONST() { return [1196819126, 600974999, 3863347763, 1451689750]; }

  static _u32(x) { return x & 0xFFFFFFFF; }
  static _rotl(x, n) { return ((x << n) | (x >>> (32 - n))) & 0xFFFFFFFF; }

  _calcRounds(keyWords) {
    let acc = 0;
    for (const w of keyWords) acc = (acc + (w & 0xF)) & 0xF;
    return acc + 5;
  }

  static _quarter(s, a, b, c, d) {
    s[a] = this._u32(s[a] + s[b]);
    s[d] = this._rotl(s[d] ^ s[a], 16);
    s[c] = this._u32(s[c] + s[d]);
    s[b] = this._rotl(s[b] ^ s[c], 12);
    s[a] = this._u32(s[a] + s[b]);
    s[d] = this._rotl(s[d] ^ s[a], 8);
    s[c] = this._u32(s[c] + s[d]);
    s[b] = this._rotl(s[b] ^ s[c], 7);
  }

  static _block(state, rounds) {
    const w = [...state];
    let r = 0;
    while (r < rounds) {
      this._quarter(w, 0, 4, 8, 12);
      this._quarter(w, 1, 5, 9, 13);
      this._quarter(w, 2, 6, 10, 14);
      this._quarter(w, 3, 7, 11, 15);
      r += 1;
      if (r >= rounds) break;
      this._quarter(w, 0, 5, 10, 15);
      this._quarter(w, 1, 6, 11, 12);
      this._quarter(w, 2, 7, 12, 13);
      this._quarter(w, 3, 4, 13, 14);
      r += 1;
    }
    for (let i = 0; i < 16; i++) w[i] = this._u32(w[i] + state[i]);
    return w;
  }

  encrypt(data) {
    const buf = Buffer.from(data);
    ChaCha20._cryptInPlace(this.state, this.rounds, buf);
    return buf;
  }

  decrypt(data) { return this.encrypt(data); }

  static _cryptInPlace(state16, rounds, data) {
    const nFull = Math.floor(data.length / 4);
    const leftover = data.length % 4;
    const words = new Array((data.length + 3) >> 2).fill(0);

    for (let i = 0; i < nFull; i++) {
      const j = 4 * i;
      words[i] = data[j] | (data[j + 1] << 8) | (data[j + 2] << 16) | (data[j + 3] << 24);
    }
    if (leftover) {
      for (let c = 0; c < leftover; c++) {
        words[nFull] |= data[4 * nFull + c] << (8 * c);
      }
    }

    const state = [...state16];
    let off = 0;
    while (off + 16 < words.length) {
      const stream = this._block(state, rounds);
      state[12] = this._u32(state[12] + 1);
      for (let k = 0; k < 16; k++) words[off + k] ^= stream[k];
      off += 16;
    }
    const stream = this._block(state, rounds);
    for (let k = 0; k < words.length - off; k++) {
      words[off + k] ^= stream[k];
    }

    for (let i = 0; i < nFull; i++) {
      const j = 4 * i;
      const w = words[i];
      data[j] = w & 0xFF;
      data[j + 1] = (w >> 8) & 0xFF;
      data[j + 2] = (w >> 16) & 0xFF;
      data[j + 3] = (w >> 24) & 0xFF;
    }
    if (leftover) {
      const w = words[nFull];
      for (let c = 0; c < leftover; c++) {
        data[4 * nFull + c] = (w >> (8 * c)) & 0xFF;
      }
    }
  }

  static keyBytesToWords(keyBytes) {
    const words = [];
    for (let i = 0; i < 12; i++) words.push(keyBytes.readUInt32LE(i * 4));
    return words;
  }
}

export function _bzq() {
  if (_vkx.value === null) _rwp();
  const block = ChaCha20._block(_vkx.value, 8);
  const hi = block[_jmt.value];
  const lo = (block[_jmt.value + 8] & 0xFFFFFFF0) >> 11;
  if (_jmt.value === 7) {
    _vkx.value[12] = ChaCha20._u32(_vkx.value[12] + 1);
    _jmt.value = 0;
  } else {
    _jmt.value += 1;
  }
  return (hi + 4294967296 * lo) / (2 ** 53);
}

export function _nfl() {
  return Math.floor(_bzq() * 4294967296);
}

function _rwp() {
  const nowMs = Date.now();
  _vkx.value = [
    2517678443, 2718276124, 3212677781, 2633865432,
    217618912, 2931180889, 1498001188, 2157053261,
    211147047, 185100057, 2903579748, 3732962506,
    (nowMs & 0xFFFFFFFF) >>> 0,
    crypto.randomInt(4294967296),
    crypto.randomInt(4294967296),
    crypto.randomInt(4294967296),
  ];
  _jmt.value = 0;
}

function _dxh(values) {
  for (let idx = values.length - 1; idx > 0; idx--) {
    const swapIdx = Math.floor(_bzq() * (idx + 1));
    [values[idx], values[swapIdx]] = [values[swapIdx], values[idx]];
  }
}

function _smz(enc, keyBytes) {
  const encBytes = Buffer.from(enc, "latin1");
  const insertPos = _grb(keyBytes, encBytes);
  return "K" + enc.slice(0, insertPos) + keyBytes.toString("latin1") + enc.slice(insertPos);
}

const _B64_STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
const _B64_ALT = "u09tbS3UvgDEe6r-ZVMXzLpsAohTn7mdINQlW412GqBjfYiyk8JORCF5/xKHwacP=";

function _translate(s, from, to) {
  let out = "";
  for (const ch of s) {
    const i = from.indexOf(ch);
    out += i === -1 ? ch : to[i];
  }
  return out;
}

function _qxl(s) {
  return Buffer.from(s, "latin1").toString("base64").split("").map(c => {
    const i = _B64_STD.indexOf(c);
    return i === -1 ? c : _B64_ALT[i];
  }).join("");
}

function _hcr(s) {
  return Buffer.from(s, "latin1").split("").map(c => {
    const i = _B64_ALT.indexOf(c);
    return i === -1 ? c : _B64_STD[i];
  }).join("");
}

function _znd(obj) {
  let result = 0;
  const len = Object.keys(obj).length;
  for (let i = 1; i <= len; i++) {
    const v = obj[i];
    if (typeof v === "number") {
      result ^= v;
    } else {
      const bytes = Buffer.from(String(v), "utf8").slice(0, 4);
      let val = 0;
      for (const b of bytes) val = ((val << 8) | b) >>> 0;
      result ^= val;
    }
  }
  return result >>> 0;
}

export function _uvg(obj) {
  let result = 0;
  for (let i = 1; i <= Object.keys(obj).length; i++) {
    const v = obj[i];
    if (typeof v === "number") result ^= v;
  }
  return result >>> 0;
}

function _ptk(envcode, timestamp, field8) {
  const xorHalf = ((timestamp >> 16) ^ (field8 >> 16) ^ (timestamp & 0xFFFF) ^ (field8 & 0xFFFF)) >>> 0;
  return (((envcode << 16) | xorHalf) >>> 0);
}

function _mbs(timestamp, canvas, field8) {
  const low = ((timestamp & 0xFFFF) ^ (field8 & 0xFFFF)) >>> 0;
  const high = ((canvas & 0xFFFF) ^ (field8 >> 16)) >>> 0;
  return (((high << 16) | low) >>> 0);
}

function _ejw(qs, body, ua, envcode, ubcode, ts, canvas, f8, version, scmVer, totalReqs, encReqs) {
  const obj = {
    1: envcode,
    2: ubcode,
    3: crypto.createHash("md5").update(qs, "utf8").digest("hex"),
    4: crypto.createHash("md5").update(body, "utf8").digest("hex"),
    5: crypto.createHash("md5").update(ua, "utf8").digest("hex"),
    6: ts,
    7: canvas,
    8: f8,
    9: version,
  };

  const versionsWith1011 = ["5.1.1", "5.1.2", "5.1.3", "5.2.0", "5.2.1", "5.3.0", "5.3.1", "5.3.2"];
  const versionsWith1213 = ["5.1.3", "5.2.0", "5.2.1", "5.3.0", "5.3.1", "5.3.2"];
  const versionsWith15 = ["5.2.1", "5.3.0", "5.3.1", "5.3.2"];

  if (versionsWith1011.includes(version)) {
    obj[10] = scmVer;
    obj[11] = 1;
  }
  if (versionsWith1213.includes(version)) {
    obj[12] = totalReqs;
    obj[13] = encReqs;
    obj[14] = _ptk(envcode, ts, f8);
  }
  if (versionsWith15.includes(version)) {
    obj[15] = _mbs(ts, canvas, f8);
  }

  obj[Object.keys(obj).length + 1] = _znd(obj);
  obj[0] = _uvg(obj);

  let keyOrder;
  if (["5.1.0", "5.2.0", "5.2.1", "5.3.0"].includes(version)) {
    keyOrder = Array.from({ length: Object.keys(obj).length }, (_, i) => i);
    _dxh(keyOrder);
  } else {
    keyOrder = [0, 12, 15, 13, 4, 8, 11, 7, 5, 3, 10, 14, 6, 9, 1, 2].filter(idx => idx in obj);
  }

  return { obj, keyOrder };
}

function _lrq(obj, keyOrder) {
  const buf = [Buffer.from([Object.keys(obj).length])];
  for (const idx of keyOrder) {
    const v = obj[idx];
    const valBytes = (typeof v === "number") ? _fwt(v) : Buffer.from(String(v), "latin1");
    buf.push(Buffer.from([idx]));
    buf.push(_fwt(valBytes.length));
    buf.push(valBytes);
  }
  return Buffer.concat(buf);
}

export { _ejw, _lrq, _smz, _qxl };

export function packXgnarly(qs, body, ua, opts = {}) {
  const {
    ubcode = 0, canvas = 1245783967,
    version = "5.3.0", scm_version = "1.0.0.382",
    timestamp = null, field8 = null, total_reqs = 1,
    enc_reqs = 1, envcode = 1, key_words = null, field_order = null,
  } = opts;

  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  const f8 = field8 ?? _kpv();

  const { obj, keyOrder } = _ejw(qs, body, ua, envcode, ubcode, ts, canvas, f8, version, scm_version, total_reqs, enc_reqs);
  const payload = _lrq(obj, field_order ?? keyOrder);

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

  const cipher = new ChaCha20(kw);
  const enc = cipher.encrypt(payload).toString("latin1");
  const finalStr = _smz(enc, keyBytes);
  return _qxl(finalStr);
}
