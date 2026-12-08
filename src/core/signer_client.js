import { packXdynosaur } from "../signers/xdynosaur.js";
import { packXgnarly } from "../signers/xgnarly.js";
import { sign as signBogus, sign_ws as signWs } from "../signers/bogus.js";

const _UA_DEFAULT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";

const _SIGN_OPTS = {
  envcode: 1,
  canvas: 411533585,
  ubcode: 8,
  version: "5.3.2",
  scm_version: "2.0.0.561",
};

const _reqCounter = { total: 0, enc: 0 };

function _nextReqCounts() {
  _reqCounter.total += 1;
  _reqCounter.enc += 1;
  return [_reqCounter.total, _reqCounter.enc];
}

const pyQuote = (s) => encodeURIComponent(s).replace(
  /[!'()*]/g,
  (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
);

export function signFull(params, body = "", ua = "", msToken = "") {
  const _ua = ua || _UA_DEFAULT;
  const [totalReqs, encReqs] = _nextReqCounts();
  const opts = { ..._SIGN_OPTS, total_reqs: totalReqs, enc_reqs: encReqs };

  const dyno = packXdynosaur(params, body, _ua, opts);
  const ms = "&msToken=" + msToken;
  const gnarly_qs = params + ms + "&X-Dynosaur=" + pyQuote(dyno) + "&X-Bogus=1";
  const gnarly = packXgnarly(gnarly_qs, body, _ua, opts);
  const signed = params + ms + "&X-Dynosaur=" + pyQuote(dyno) + "&X-Bogus=1";
  return [signed, gnarly];
}

export { signBogus, signWs };
