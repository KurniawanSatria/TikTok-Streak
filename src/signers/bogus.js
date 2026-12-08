import crypto from "node:crypto";

const shift_array = "Dkdpgh4ZKsQB80/Mfvw36XI1R25-WUAlEi7NLboqYTOPuzmFjJnryx9HVGcaStCe";
const magic = 536919696;
const STD_TABLE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";

function md5_2x(string) {
  return crypto.createHash("md5")
    .update(crypto.createHash("md5").update(string, "utf8").digest())
    .digest("hex");
}

function rc4_encrypt(plaintext, key) {
  const s_box = Array.from({ length: 256 }, (_, i) => i);
  let index = 0;
  for (let i = 0; i < 256; i++) {
    index = (index + s_box[i] + key[i % key.length]) % 256;
    [s_box[i], s_box[index]] = [s_box[index], s_box[i]];
  }
  let i = 0;
  index = 0;
  let ciphertext = "";
  for (const char of plaintext) {
    i = (i + 1) % 256;
    index = (index + s_box[i]) % 256;
    [s_box[i], s_box[index]] = [s_box[index], s_box[i]];
    const keystream = s_box[(s_box[i] + s_box[index]) % 256];
    ciphertext += String.fromCharCode(char.charCodeAt(0) ^ keystream);
  }
  return ciphertext;
}

function b64_encode(string, key_table = STD_TABLE) {
  const last_list = [];
  for (let i = 0; i < string.length; i += 3) {
    let num_1, num_2, num_3;
    const has_n2 = i + 1 < string.length;
    const has_n3 = i + 2 < string.length;
    num_1 = string.charCodeAt(i);
    const try_get = (idx) => string.charCodeAt(idx);
    num_2 = try_get(i + 1);
    num_3 = try_get(i + 2);
    const arr_1 = num_1 >> 2;
    const arr_2 = (3 & num_1) << 4 | (num_2 >> 4);
    const arr_3 = has_n2 ? ((15 & num_2) << 2) | (num_3 >> 6) : undefined;
    const arr_4 = has_n3 ? 63 & num_3 : undefined;
    last_list.push(arr_1, arr_2, arr_3, arr_4);
  }
  return last_list.map(v => key_table[v]).join("");
}

function filter_salt(num_list) {
  return [3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 4, 6, 8, 10, 12, 14, 16, 18, 20]
    .map(x => num_list[x - 1]);
}

function scramble(a, k, b, l, c, m, d, n, e, o, f, p, g, q, h, r, i, s, j) {
  return String.fromCharCode(a, k, b, l, c, m, d, n, e, o, f, p, g, q, h, r, i, s, j);
}

function checksum(salt_list) {
  let checksum = 64;
  for (const x of salt_list.slice(3)) checksum ^= x;
  return checksum;
}

function _x_bogus(params, user_agent, timestamp, data = "") {
  const md5_data = md5_2x(data);
  const md5_params = md5_2x(params);
  const md5_ua = crypto.createHash("md5")
    .update(b64_encode(rc4_encrypt(user_agent, [0, 1, 14])), "utf8")
    .digest("hex");

  const salt_list = [
    timestamp, magic, 64, 0, 1, 14,
    parseInt(md5_params.slice(-4, -2), 16), parseInt(md5_params.slice(-2), 16),
    parseInt(md5_data.slice(-4, -2), 16), parseInt(md5_data.slice(-2), 16),
    parseInt(md5_ua.slice(-4, -2), 16), parseInt(md5_ua.slice(-2), 16),
  ];
  for (const i of [24, 16, 8, 0]) salt_list.push((timestamp >> i) & 0xFF);
  for (const i of [24, 16, 8, 0]) salt_list.push((salt_list[1] >> i) & 0xFF);
  salt_list.push(checksum(salt_list), 255);

  const num_list = filter_salt(salt_list);
  const rc4_num_list = rc4_encrypt(scramble(...num_list), [255]);
  return b64_encode(String.fromCharCode(2, 255) + rc4_num_list, shift_array);
}

export function sign(params, ua) {
  return params + "&X-Bogus=" + _x_bogus(params, ua, Math.floor(Date.now() / 1000));
}

export function sign_ws(stub_hex, bogus_index, random_byte = null) {
  const WS_ALPHA = "Dkdpgh4ZKsQB80/Mfvw36XI1R25+WUAlEi7NLboqYTOPuzmFjJnryx9HVGcaStCe=";
  const stub_digest = crypto.createHash("md5")
    .update(Buffer.from(stub_hex, "hex"))
    .digest();
  const b6 = stub_digest[14], b7 = stub_digest[15];
  const ua9 = [bogus_index & 0xFF, 0x00, 0x49, 0x08, 0x45, 0x3f, b6, b7, 0x8d];
  const checksum = ua9.reduce((a, b) => a ^ b, 0);
  const ua10_str = ua9.concat([checksum]).map(b => String.fromCharCode(b)).join("");
  if (random_byte === null) {
    random_byte = Math.floor(Math.random() * 255) & 0xFF;
  }
  const rc4_result = rc4_encrypt(ua10_str, [random_byte]);
  const pre_str = String.fromCharCode(0x60, random_byte) + rc4_result;
  return b64_encode(pre_str, WS_ALPHA);
}
