import crypto from "node:crypto";
import { sign_ws } from "../signers/bogus.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0";
const BV = "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36 Edg/151.0.0.0";
const CMD = 10015;
const CMD_REACT = 705;
const CMD_REACT_FRAME = 10010;
const CMD_UNREACT_FRAME = 10154;
const CMD_DELETE = 701;
const CMD_DELETE_FRAME = 10021;
const CMD_ACK = 706;

const MSG_TYPE_QUOTE = 7524542718409605381n;
const MSG_TYPE_PLAIN = 7524577932753895688n;

const REACTIONS = {
  "\u2764\ufe0f": 7643714214541166097n,
  "\ud83d\ude02":   7643714214541166098n,
  "\ud83d\ude2e":   7643714214541166099n,
  "\ud83d\ude22":   7643714214541166100n,
  "\ud83d\ude21":   7643714214541166101n,
  "\ud83d\udc4d":   7643714214541166102n,
};

export { REACTIONS };

function encodeVarint(v) {
  v = BigInt(v);
  const out = [];
  while (true) {
    const bits = v & 0x7Fn;
    v >>= 7n;
    out.push(v ? Number(bits | 0x80n) : Number(bits));
    if (!v) break;
  }
  return Buffer.from(out);
}

function fVarint(field, v) {
  return Buffer.concat([encodeVarint((BigInt(field) << 3n) | 0n), encodeVarint(v)]);
}

function fBytes(field, v) {
  return Buffer.concat([encodeVarint((BigInt(field) << 3n) | 2n), encodeVarint(v.length), v]);
}

function fStr(field, s) {
  return fBytes(field, Buffer.from(s, "utf8"));
}

function fHeader(k, v) {
  return fBytes(5, Buffer.concat([fStr(1, k), fStr(2, v)]));
}

function fCtx(k, v) {
  return fBytes(15, Buffer.concat([fStr(1, k), fStr(2, v)]));
}

function _buildVideoShareBody(convId, shortId, itemDetail, clientId) {
  const itemInfo = itemDetail.itemInfo || {};
  const video = itemInfo.itemStruct || itemDetail;
  const itemId = String(video.id || "");
  const author = video.author || {};
  const uid = String(author.id || "");
  const secUid = author.secUid || "";

  const videoCover = (video.video && video.video.cover) || "";
  const avatarThumb = author.avatarThumb || "";
  const thumbUrl = videoCover || avatarThumb || "";
  const originCover = (video.video && video.video.originCover) || videoCover;
  const coverW = (video.video && video.video.width) || 720;
  const coverH = (video.video && video.video.height) || 1280;
  const contentName = video.desc || "";

  const _urlObj = (url) => ({ url_list: [url], uri: url });

  const payload = {
    aweType: 800,
    itemId: itemId,
    uid: uid,
    secUID: secUid,
    content_thumb: _urlObj(thumbUrl),
    content_name: contentName,
    cover_url: _urlObj(originCover),
    cover_width: coverW,
    cover_height: coverH,
  };
  const contentStr = JSON.stringify(payload);
  return Buffer.concat([
    fStr(1, convId),
    fVarint(2, shortId),
    fVarint(3, MSG_TYPE_PLAIN),
    fStr(4, contentStr),
    Buffer.concat([
      fBytes(5, Buffer.concat([fStr(1, "s:mentioned_users"), fStr(2, "")])),
      fBytes(5, Buffer.concat([fStr(1, "s:client_message_id"), fStr(2, clientId)])),
    ]),
    fVarint(6, 8),
    fStr(7, "deprecated"),
    fStr(8, clientId),
  ]);
}

function _buildMsgBody(convId, shortId, text, clientId, quote, isGroup, aweType) {
  if (isGroup) {
    const awe = quote ? 703 : 0;
    const contentStr = JSON.stringify({ aweType: awe, text });
    let body = Buffer.concat([
      fStr(1, convId),
      fVarint(2, 2),
      fVarint(3, BigInt(convId)),
      fStr(4, contentStr),
      Buffer.concat([
        fBytes(5, Buffer.concat([fStr(1, "s:mentioned_users"), fStr(2, "")])),
        fBytes(5, Buffer.concat([fStr(1, "s:client_message_id"), fStr(2, clientId)])),
      ]),
      fVarint(6, 7),
      fStr(7, "deprecated"),
      fStr(8, clientId),
    ]);
    if (quote) {
      const sub11 = Buffer.concat([
        fVarint(1, BigInt(quote.msg_type || 0)),
        fStr(2, JSON.stringify({
          content: JSON.stringify({ aweType: quote.awe_type || 0, text: quote.text }),
          refmsg_content: JSON.stringify(JSON.stringify({ aweType: quote.awe_type || 0, text: quote.text })),
          refmsg_sec_uid: quote.sec_uid || "",
          refmsg_type: 7,
          refmsg_uid: quote.uid,
          refmsg_sub_type: "",
          refmsg_template_quote: "",
        })),
        fVarint(3, BigInt(quote.msg_type || 0)),
        fVarint(4, BigInt(quote.msg_id || 0)),
      ]);
      body = Buffer.concat([body, fBytes(11, sub11)]);
    }
    return body;
  }

  let sub11;
  let contentStr;
  let field3Val;

  if (quote) {
    contentStr = JSON.stringify({ aweType: 703, text });
    const quotedInner = JSON.stringify({ aweType: quote.awe_type || 0, text: quote.text });
    const refObj = {
      content: quotedInner,
      refmsg_content: JSON.stringify(quotedInner),
      refmsg_sec_uid: quote.sec_uid || "",
      refmsg_type: 7,
      refmsg_uid: quote.uid,
      refmsg_sub_type: "",
      refmsg_template_quote: "",
    };
    sub11 = Buffer.concat([
      fVarint(1, BigInt(quote.msg_type || 7643712568255399440n)),
      fVarint(3, BigInt(quote.msg_type || 7643712568255399440n)),
      fVarint(4, BigInt(quote.msg_id || 0)),
    ]);
    field3Val = 7524542718409605381n;
  } else {
    contentStr = JSON.stringify({ aweType: aweType ?? 0, text });
    field3Val = 7305620471088775430n;
  }

  let body = Buffer.concat([
    fStr(1, convId),
    fVarint(2, shortId),
    fVarint(3, field3Val),
    fStr(4, contentStr),
    Buffer.concat([
      fBytes(5, Buffer.concat([fStr(1, "s:mentioned_users"), fStr(2, "")])),
      fBytes(5, Buffer.concat([fStr(1, "s:client_message_id"), fStr(2, clientId)])),
    ]),
    fVarint(6, 7),
    fStr(7, "deprecated"),
    fStr(8, clientId),
  ]);
  if (quote) body = Buffer.concat([body, fBytes(11, sub11)]);
  return body;
}

function _buildReactionBody(convId, shortId, msgType, emoji, senderId, clientId, remove) {
  const emojiStr = `e:${emoji}`;
  const sub6 = Buffer.concat([
    fVarint(1, remove ? 1 : 0),
    fBytes(2, Buffer.from(emojiStr, "utf8")),
    fStr(4, senderId),
  ]);
  const inner = Buffer.concat([
    fStr(1, convId),
    fVarint(2, shortId),
    fVarint(3, 7524577932753895688n),
    fVarint(4, msgType),
    fStr(5, clientId),
    fBytes(6, sub6),
  ]);
  return fBytes(1, inner);
}

function _buildRequestBody(msgBody, deviceId, sdkMsToken, ttPublicKey, ttClientData) {
  const ctx = [
    ["aid", "1988"],
    ["app_name", "tiktok_web"],
    ["channel", "web"],
    ["device_platform", "web_pc"],
    ["device_id", deviceId],
    ["region", "CO"],
    ["priority_region", "CO"],
    ["os", "windows"],
    ["referer", "https://www.tiktok.com/messages?lang=es-419"],
    ["root_referer", ""],
    ["cookie_enabled", "true"],
    ["screen_width", "1920"],
    ["screen_height", "1080"],
    ["browser_language", "es-ES"],
    ["browser_platform", "Win32"],
    ["browser_name", "Mozilla"],
    ["browser_version", BV],
    ["browser_online", "true"],
    ["verifyFp", ""],
    ["app_language", "es-419"],
    ["webcast_language", "es-419"],
    ["tz_name", "America/Bogota"],
    ["is_page_visible", "true"],
    ["focus_state", "true"],
    ["is_fullscreen", "false"],
    ["history_len", "3"],
    ["user_is_login", "true"],
    ["data_collection_enabled", "true"],
    ["from_appID", "1988"],
    ["locale", "es-419"],
    ["user_agent", UA],
    ["Web-Sdk-Ms-Token", sdkMsToken],
    ["tt-ticket-guard-public-key", ttPublicKey],
    ["tt-ticket-guard-client-data", ttClientData],
    ["tt-ticket-guard-version", "2"],
    ["tt-ticket-guard-iteration-version", "0"],
    ["tt-ticket-guard-web-version", "1"],
  ];
  return Buffer.concat([
    fVarint(1, 100),
    fVarint(2, CMD),
    fStr(3, "1.7.0"),
    fStr(4, ""),
    fVarint(5, 3),
    fVarint(6, 0),
    fStr(7, "e465244:feat/call-trace-plugin"),
    fBytes(8, fBytes(100, msgBody)),
    fStr(9, deviceId),
    fStr(11, "web"),
    Buffer.concat(ctx.map(([k, v]) => fCtx(k, v))),
    fVarint(18, 1),
  ]);
}

export function buildWsPacket({ convId, shortId = 1, text, deviceId, sdkMsToken, ttPublicKey = "", ttClientData = "", bogusIndex = 1, quote = null, isGroup = false, aweType = null }) {
  const clientId = crypto.randomUUID();
  const seqId = Date.now();

  let msgType;
  if (isGroup) msgType = convId;
  else if (quote) msgType = 7524542718409605381n;
  else msgType = 7305620471088775430n;

  const msgBody = _buildMsgBody(convId, shortId, text, clientId, quote, isGroup, aweType);
  const requestBody = _buildRequestBody(msgBody, deviceId, sdkMsToken, ttPublicKey, ttClientData);

  const rawForSign = Buffer.concat([
    fVarint(1, CMD),
    fVarint(2, seqId),
    fVarint(3, 5),
    fVarint(4, 1),
    fStr(7, "pb"),
    fBytes(8, requestBody),
  ]);
  const xBogus = sign_ws(rawForSign.subarray(0, 16).toString("hex").slice(0, 32), bogusIndex);

  const frameHeaders = [
    ["X-Bogus", xBogus],
    ["aid", "1988"],
    ["app_name", "tiktok_web"],
    ["channel", "web"],
    ["device_platform", "web_pc"],
    ["device_id", deviceId],
    ["region", "CO"],
    ["priority_region", "CO"],
    ["os", "windows"],
    ["referer", "https://www.tiktok.com/messages?lang=es-419"],
    ["root_referer", ""],
    ["cookie_enabled", "true"],
    ["screen_width", "1920"],
    ["screen_height", "1080"],
    ["browser_language", "es-ES"],
    ["browser_platform", "Win32"],
    ["browser_name", "Mozilla"],
    ["browser_version", BV],
    ["browser_online", "true"],
    ["verifyFp", ""],
    ["app_language", "es-419"],
    ["webcast_language", "es-419"],
    ["tz_name", "America/Bogota"],
    ["is_page_visible", "true"],
    ["focus_state", "true"],
    ["is_fullscreen", "false"],
    ["history_len", "3"],
    ["user_is_login", "true"],
    ["data_collection_enabled", "true"],
    ["from_appID", "1988"],
    ["locale", "es-419"],
    ["user_agent", UA],
    ["Web-Sdk-Ms-Token", sdkMsToken],
  ];

  const packet = Buffer.concat([
    fVarint(1, CMD),
    fVarint(2, seqId),
    fVarint(3, 5),
    fVarint(4, 1),
    Buffer.concat(frameHeaders.map(([k, v]) => fHeader(k, v))),
    fStr(7, "pb"),
    fBytes(8, requestBody),
  ]);
  return [packet, msgType, clientId];
}

export function buildVideoSharePacket({ convId, itemDetail, deviceId, sdkMsToken, ttPublicKey = "", ttClientData = "", shortId = 1, bogusIndex = 1 }) {
  const clientId = crypto.randomUUID();
  const seqId = Date.now();
  const msgBody = _buildVideoShareBody(convId, shortId, itemDetail, clientId);
  const requestBody = _buildRequestBody(msgBody, deviceId, sdkMsToken, ttPublicKey, ttClientData);

  const rawForSign = Buffer.concat([
    fVarint(1, CMD), fVarint(2, seqId), fVarint(3, 5), fVarint(4, 1),
    fStr(7, "pb"), fBytes(8, requestBody),
  ]);
  const xBogus = sign_ws(rawForSign.toString("hex").slice(0, 32), bogusIndex);

  return [
    Buffer.concat([
      fVarint(1, CMD), fVarint(2, seqId), fVarint(3, 5), fVarint(4, 1),
      fHeader("X-Bogus", xBogus),
      fHeader("aid", "1988"), fHeader("app_name", "tiktok_web"), fHeader("channel", "web"),
      fHeader("device_platform", "web_pc"), fHeader("device_id", deviceId),
      fHeader("region", "CO"), fHeader("priority_region", "CO"), fHeader("os", "windows"),
      fHeader("referer", "https://www.tiktok.com/messages?lang=es-419"),
      fHeader("root_referer", ""), fHeader("cookie_enabled", "true"),
      fHeader("screen_width", "1920"), fHeader("screen_height", "1080"),
      fHeader("browser_language", "es-ES"), fHeader("browser_platform", "Win32"),
      fHeader("browser_name", "Mozilla"), fHeader("browser_version", BV),
      fHeader("browser_online", "true"), fHeader("verifyFp", ""),
      fHeader("app_language", "es-419"), fHeader("webcast_language", "es-419"),
      fHeader("tz_name", "America/Bogota"), fHeader("is_page_visible", "true"),
      fHeader("focus_state", "true"), fHeader("is_fullscreen", "false"),
      fHeader("history_len", "3"), fHeader("user_is_login", "true"),
      fHeader("data_collection_enabled", "true"), fHeader("from_appID", "1988"),
      fHeader("locale", "es-419"), fHeader("user_agent", UA),
      fHeader("Web-Sdk-Ms-Token", sdkMsToken),
      fStr(7, "pb"), fBytes(8, requestBody),
    ]),
    MSG_TYPE_PLAIN,
  ];
}

export function buildReactionPacket({ convId, msgType, emoji, senderId, deviceId, sdkMsToken, ttPublicKey = "", ttClientData = "", shortId = 1, bogusIndex = 1, remove = false }) {
  const clientId = crypto.randomUUID();
  const seqId = Date.now();
  const frameCmd = remove ? CMD_UNREACT_FRAME : CMD_REACT_FRAME;

  const reactBody = _buildReactionBody(convId, shortId, msgType, emoji, senderId, clientId, remove);
  const ctx = [
    ["aid", "1988"], ["app_name", "tiktok_web"], ["channel", "web"],
    ["device_platform", "web_pc"], ["device_id", deviceId],
    ["region", "CO"], ["priority_region", "CO"], ["os", "windows"],
    ["referer", "https://www.tiktok.com/messages?lang=es-419"], ["root_referer", ""],
    ["cookie_enabled", "true"], ["screen_width", "1920"], ["screen_height", "1080"],
    ["browser_language", "es-ES"], ["browser_platform", "Win32"],
    ["browser_name", "Mozilla"], ["browser_version", BV],
    ["browser_online", "true"], ["verifyFp", ""],
    ["app_language", "es-419"], ["webcast_language", "es-419"],
    ["tz_name", "America/Bogota"], ["is_page_visible", "true"],
    ["focus_state", "true"], ["is_fullscreen", "false"],
    ["history_len", "3"], ["user_is_login", "true"],
    ["data_collection_enabled", "true"], ["from_appID", "1988"],
    ["locale", "es-419"], ["user_agent", UA],
    ["Web-Sdk-Ms-Token", sdkMsToken],
    ["tt-ticket-guard-public-key", ttPublicKey],
    ["tt-ticket-guard-client-data", ttClientData],
    ["tt-ticket-guard-version", "2"],
    ["tt-ticket-guard-iteration-version", "0"],
    ["tt-ticket-guard-web-version", "1"],
  ];
  const requestBody = Buffer.concat([
    fVarint(1, CMD_REACT), fVarint(2, CMD_REACT), fStr(3, "1.7.0"),
    fStr(4, ""), fVarint(5, 3), fVarint(6, 0),
    fStr(7, "e465244:feat/call-trace-plugin"),
    fBytes(8, Buffer.concat([fBytes(CMD_REACT, reactBody), fStr(2, "deprecated")])),
    fStr(9, deviceId), fStr(11, "web"),
    Buffer.concat(ctx.map(([k, v]) => fCtx(k, v))),
    fVarint(18, 1),
  ]);

  const rawForSign = Buffer.concat([
    fVarint(1, frameCmd), fVarint(2, seqId), fVarint(3, 5), fVarint(4, 1),
    fStr(7, "pb"), fBytes(8, requestBody),
  ]);
  const xBogus = sign_ws(rawForSign.toString("hex").slice(0, 32), bogusIndex);

  return Buffer.concat([
    fVarint(1, frameCmd), fVarint(2, seqId), fVarint(3, 5), fVarint(4, 1),
    fHeader("X-Bogus", xBogus),
    fHeader("aid", "1988"), fHeader("app_name", "tiktok_web"), fHeader("channel", "web"),
    fHeader("device_platform", "web_pc"), fHeader("device_id", deviceId),
    fHeader("region", "CO"), fHeader("priority_region", "CO"), fHeader("os", "windows"),
    fHeader("referer", "https://www.tiktok.com/messages?lang=es-419"),
    fHeader("root_referer", ""), fHeader("cookie_enabled", "true"),
    fHeader("screen_width", "1920"), fHeader("screen_height", "1080"),
    fHeader("browser_language", "es-ES"), fHeader("browser_platform", "Win32"),
    fHeader("browser_name", "Mozilla"), fHeader("browser_version", BV),
    fHeader("browser_online", "true"), fHeader("verifyFp", ""),
    fHeader("app_language", "es-419"), fHeader("webcast_language", "es-419"),
    fHeader("tz_name", "America/Bogota"), fHeader("is_page_visible", "true"),
    fHeader("focus_state", "true"), fHeader("is_fullscreen", "false"),
    fHeader("history_len", "3"), fHeader("user_is_login", "true"),
    fHeader("data_collection_enabled", "true"), fHeader("from_appID", "1988"),
    fHeader("locale", "es-419"), fHeader("user_agent", UA),
    fHeader("Web-Sdk-Ms-Token", sdkMsToken),
    fStr(7, "pb"), fBytes(8, requestBody),
  ]);
}

export function buildDeleteEveryonePacket({ convId, msgType, msgId, deviceId, sdkMsToken, ttPublicKey = "", ttClientData = "", bogusIndex = 1 }) {
  const seqId = Date.now();
  const deleteBody = Buffer.concat([
    fStr(1, convId), fVarint(2, msgType), fVarint(3, 1), fVarint(4, msgId), fVarint(5, 0),
  ]);
  const ctx = [
    ["aid", "1988"], ["app_name", "tiktok_web"], ["channel", "web"],
    ["device_platform", "web_pc"], ["device_id", deviceId],
    ["region", "CO"], ["priority_region", "CO"], ["os", "windows"],
    ["referer", "https://www.tiktok.com/messages?lang=es-419"], ["root_referer", ""],
    ["cookie_enabled", "true"], ["screen_width", "1920"], ["screen_height", "1080"],
    ["browser_language", "es-ES"], ["browser_platform", "Win32"],
    ["browser_name", "Mozilla"], ["browser_version", BV],
    ["browser_online", "true"], ["verifyFp", ""],
    ["app_language", "es-419"], ["webcast_language", "es-419"],
    ["tz_name", "America/Bogota"], ["is_page_visible", "true"],
    ["focus_state", "true"], ["is_fullscreen", "false"],
    ["history_len", "3"], ["user_is_login", "true"],
    ["data_collection_enabled", "true"], ["from_appID", "1988"],
    ["locale", "es-419"], ["user_agent", UA],
    ["Web-Sdk-Ms-Token", sdkMsToken],
    ["tt-ticket-guard-public-key", ttPublicKey],
    ["tt-ticket-guard-client-data", ttClientData],
    ["tt-ticket-guard-version", "2"],
    ["tt-ticket-guard-iteration-version", "0"],
    ["tt-ticket-guard-web-version", "1"],
  ];
  const requestBody = Buffer.concat([
    fVarint(1, CMD_DELETE), fVarint(2, CMD_DELETE), fStr(3, "1.7.0"),
    fStr(4, ""), fVarint(5, 1), fVarint(6, 0),
    fBytes(8, fBytes(CMD_DELETE, deleteBody)),
    fStr(9, deviceId), fStr(11, "web"),
    Buffer.concat(ctx.map(([k, v]) => fCtx(k, v))),
    fVarint(18, 0),
  ]);

  const rawForSign = Buffer.concat([
    fVarint(1, CMD_DELETE), fVarint(2, seqId), fVarint(3, 5), fVarint(4, 1),
    fStr(7, "pb"), fBytes(8, requestBody),
  ]);
  const xBogus = sign_ws(rawForSign.toString("hex").slice(0, 32), bogusIndex);

  return Buffer.concat([
    fVarint(1, CMD_DELETE), fVarint(2, seqId), fVarint(3, 5), fVarint(4, 1),
    fHeader("X-Bogus", xBogus),
    fHeader("aid", "1988"), fHeader("app_name", "tiktok_web"), fHeader("channel", "web"),
    fHeader("device_platform", "web_pc"), fHeader("device_id", deviceId),
    fHeader("region", "CO"), fHeader("priority_region", "CO"), fHeader("os", "windows"),
    fHeader("referer", "https://www.tiktok.com/messages?lang=es-419"),
    fHeader("root_referer", ""), fHeader("cookie_enabled", "true"),
    fHeader("screen_width", "1920"), fHeader("screen_height", "1080"),
    fHeader("browser_language", "es-ES"), fHeader("browser_platform", "Win32"),
    fHeader("browser_name", "Mozilla"), fHeader("browser_version", BV),
    fHeader("browser_online", "true"), fHeader("verifyFp", ""),
    fHeader("app_language", "es-419"), fHeader("webcast_language", "es-419"),
    fHeader("tz_name", "America/Bogota"), fHeader("is_page_visible", "true"),
    fHeader("focus_state", "true"), fHeader("is_fullscreen", "false"),
    fHeader("history_len", "3"), fHeader("user_is_login", "true"),
    fHeader("data_collection_enabled", "true"), fHeader("from_appID", "1988"),
    fHeader("locale", "es-419"), fHeader("user_agent", UA),
    fHeader("Web-Sdk-Ms-Token", sdkMsToken),
    fStr(7, "pb"), fBytes(8, requestBody),
  ]);
}

function _buildAckBody(convId, msgType = 7) {
  return Buffer.concat([
    fStr(2, convId),
    fVarint(3, 1),
    fVarint(4, msgType),
    fVarint(5, 1),
  ]);
}

export function buildAckPacket({ convId, deviceId, sdkMsToken, ttPublicKey = "", ttClientData = "", msgType = 7 }) {
  const ctx = [
    ["aid", "1988"], ["app_name", "tiktok_web"], ["channel", "web"],
    ["device_platform", "web_pc"], ["device_id", deviceId],
    ["region", "CO"], ["priority_region", "CO"], ["os", "windows"],
    ["referer", "https://www.tiktok.com/messages?lang=es-419"], ["root_referer", ""],
    ["cookie_enabled", "true"], ["screen_width", "1920"], ["screen_height", "1080"],
    ["browser_language", "es-ES"], ["browser_platform", "Win32"],
    ["browser_name", "Mozilla"], ["browser_version", BV],
    ["browser_online", "true"], ["verifyFp", ""],
    ["app_language", "es-419"], ["webcast_language", "es-419"],
    ["tz_name", "America/Bogota"], ["is_page_visible", "true"],
    ["focus_state", "true"], ["is_fullscreen", "false"],
    ["history_len", "3"], ["user_is_login", "true"],
    ["data_collection_enabled", "true"], ["from_appID", "1988"],
    ["locale", "es-419"], ["user_agent", UA],
    ["Web-Sdk-Ms-Token", sdkMsToken],
    ["tt-ticket-guard-public-key", ttPublicKey],
    ["tt-ticket-guard-client-data", ttClientData],
    ["tt-ticket-guard-version", "2"],
    ["tt-ticket-guard-iteration-version", "0"],
    ["tt-ticket-guard-web-version", "1"],
  ];
  return Buffer.concat([
    fVarint(1, CMD_ACK),
    fVarint(2, CMD_ACK),
    fStr(3, "1.8.3"),
    fStr(4, ""),
    fVarint(5, 3),
    fVarint(6, 0),
    fStr(7, "0120411:master"),
    fBytes(8, fBytes(CMD_ACK, _buildAckBody(convId, msgType))),
    fStr(9, deviceId),
    fStr(11, "web"),
    Buffer.concat(ctx.map(([k, v]) => fCtx(k, v))),
    fVarint(18, 1),
  ]);
}

export function buildDeletePacket({ convId, msgType, deviceId, sdkMsToken, ttPublicKey = "", ttClientData = "", shortId = 1, bogusIndex = 1 }) {
  const seqId = Date.now();
  const bodyConst = msgType === MSG_TYPE_QUOTE ? MSG_TYPE_QUOTE : MSG_TYPE_PLAIN;

  const deleteBody = Buffer.concat([
    fStr(1, convId), fVarint(2, bodyConst), fVarint(3, shortId), fVarint(4, msgType),
  ]);
  const ctx = [
    ["aid", "1988"], ["app_name", "tiktok_web"], ["channel", "web"],
    ["device_platform", "web_pc"], ["device_id", deviceId],
    ["region", "CO"], ["priority_region", "CO"], ["os", "windows"],
    ["referer", "https://www.tiktok.com/messages?lang=es-419"], ["root_referer", ""],
    ["cookie_enabled", "true"], ["screen_width", "1920"], ["screen_height", "1080"],
    ["browser_language", "es-ES"], ["browser_platform", "Win32"],
    ["browser_name", "Mozilla"], ["browser_version", BV],
    ["browser_online", "true"], ["verifyFp", ""],
    ["app_language", "es-419"], ["webcast_language", "es-419"],
    ["tz_name", "America/Bogota"], ["is_page_visible", "true"],
    ["focus_state", "true"], ["is_fullscreen", "false"],
    ["history_len", "3"], ["user_is_login", "true"],
    ["data_collection_enabled", "true"], ["from_appID", "1988"],
    ["locale", "es-419"], ["user_agent", UA],
    ["Web-Sdk-Ms-Token", sdkMsToken],
    ["tt-ticket-guard-public-key", ttPublicKey],
    ["tt-ticket-guard-client-data", ttClientData],
    ["tt-ticket-guard-version", "2"],
    ["tt-ticket-guard-iteration-version", "0"],
    ["tt-ticket-guard-web-version", "1"],
  ];
  const requestBody = Buffer.concat([
    fVarint(1, CMD_DELETE), fVarint(2, CMD_DELETE_FRAME), fStr(3, "1.7.0"),
    fStr(4, ""), fVarint(5, 3), fVarint(6, 0),
    fStr(7, "e465244:feat/call-trace-plugin"),
    fBytes(8, Buffer.concat([fBytes(CMD_DELETE, deleteBody), fStr(2, "deprecated")])),
    fStr(9, deviceId), fStr(11, "web"),
    Buffer.concat(ctx.map(([k, v]) => fCtx(k, v))),
    fVarint(18, 1),
  ]);

  const rawForSign = Buffer.concat([
    fVarint(1, CMD_DELETE_FRAME), fVarint(2, seqId), fVarint(3, 5), fVarint(4, 1),
    fStr(7, "pb"), fBytes(8, requestBody),
  ]);
  const xBogus = sign_ws(rawForSign.toString("hex").slice(0, 32), bogusIndex);

  return Buffer.concat([
    fVarint(1, CMD_DELETE_FRAME), fVarint(2, seqId), fVarint(3, 5), fVarint(4, 1),
    fHeader("X-Bogus", xBogus),
    fHeader("aid", "1988"), fHeader("app_name", "tiktok_web"), fHeader("channel", "web"),
    fHeader("device_platform", "web_pc"), fHeader("device_id", deviceId),
    fHeader("region", "CO"), fHeader("priority_region", "CO"), fHeader("os", "windows"),
    fHeader("referer", "https://www.tiktok.com/messages?lang=es-419"),
    fHeader("root_referer", ""), fHeader("cookie_enabled", "true"),
    fHeader("screen_width", "1920"), fHeader("screen_height", "1080"),
    fHeader("browser_language", "es-ES"), fHeader("browser_platform", "Win32"),
    fHeader("browser_name", "Mozilla"), fHeader("browser_version", BV),
    fHeader("browser_online", "true"), fHeader("verifyFp", ""),
    fHeader("app_language", "es-419"), fHeader("webcast_language", "es-419"),
    fHeader("tz_name", "America/Bogota"), fHeader("is_page_visible", "true"),
    fHeader("focus_state", "true"), fHeader("is_fullscreen", "false"),
    fHeader("history_len", "3"), fHeader("user_is_login", "true"),
    fHeader("data_collection_enabled", "true"), fHeader("from_appID", "1988"),
    fHeader("locale", "es-419"), fHeader("user_agent", UA),
    fHeader("Web-Sdk-Ms-Token", sdkMsToken),
    fStr(7, "pb"), fBytes(8, requestBody),
  ]);
}

