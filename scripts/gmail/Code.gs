/**
 * ส่งอีเมลแจ้งรายการของธนาคารจาก Gmail เข้าห้องสลิปใน Discord ให้บอทอ่าน
 * แบบเต็มอยู่ใน docs/BANK_EMAIL_DESIGN.md วิธีติดตั้งอยู่ใน scripts/gmail/README.md
 *
 * ฟังก์ชันที่กด Run เอง: install เริ่มทำงาน, stop หยุด
 * ค่าใน Script Properties: WEBHOOK_URL (ความลับ) และ SENDERS (ที่อยู่อีเมลของธนาคาร คั่นด้วยจุลภาค)
 */
const EVERY_MINUTES = 10;
/** ของค้างมากกว่านี้ทยอยส่งในรอบถัดไป */
const MAX_PER_ROUND = 20;
const MAX_TEXT = 20000;
const STATE = "bank-mail";
/** Google เก็บค่าละไม่เกิน 9 KB */
const MAX_STATE_PART = 8000;
const DAY = 24 * 60 * 60 * 1000;
const SECRET_SUBJECT =
  /(?<![a-z])otp(?![a-z])|password|passcode|verification code|one[- ]?time pin|รหัส\s*(?:ผ่าน|ยืนยัน)/i;

function install() {
  const ran = withLock_(30 * 1000, () => {
    webhookUrl_();
    senders_();
    if (typeof Gmail === "undefined")
      throw new Error(
        "ยังไม่ได้เปิด Gmail API วางเนื้อหาของ appsscript.json ให้ครบก่อน",
      );
    const now = Date.now();
    // ติดตั้งซ้ำใช้ของเดิมต่อ อีเมลที่มาระหว่างหยุดจะได้ไม่หาย
    const state = load_() || {
      startedAt: now,
      since: now,
      lastOkAt: 0,
      sent: {},
    };
    findNew_(state);
    const ok = send_(
      state,
      `heartbeat เริ่มทำงานแล้ว จะตรวจอีเมลทุก ${EVERY_MINUTES} นาที`,
    );
    save_(state);
    stop();
    ScriptApp.newTrigger("checkMail")
      .timeBased()
      .everyMinutes(EVERY_MINUTES)
      .create();
    console.log(
      ok
        ? "ติดตั้งแล้ว ดูข้อความ heartbeat ในห้องสลิป"
        : "ติดตั้งแล้ว ข้อความแรกจะตามไปในรอบถัดไป",
    );
  });
  if (!ran) throw new Error("รอบก่อนยังไม่จบ รอหนึ่งนาทีแล้วรันใหม่");
}

function stop() {
  ScriptApp.getProjectTriggers()
    .filter((trigger) => trigger.getHandlerFunction() === "checkMail")
    .forEach((trigger) => ScriptApp.deleteTrigger(trigger));
}

/** Google เรียกเองตามเวลา ไม่ต้องกด */
function checkMail() {
  withLock_(1000, () => {
    const state = load_();
    if (!state) return stop();
    const now = Date.now();
    const mails = findNew_(state);
    for (const [i, id] of mails.slice(0, MAX_PER_ROUND).entries()) {
      // ส่งรัวเกินไปจะถูก Discord ปฏิเสธเพราะตัวเราเอง
      if (i > 0) Utilities.sleep(1000);
      const { content, file } = describe_(
        Gmail.Users.Messages.get("me", id, { format: "full" }),
      );
      if (!send_(state, content, file)) return;
      state.sent[id] = Date.now();
      save_(state);
    }
    if (mails.length <= MAX_PER_ROUND) {
      state.since = now;
      // ฉบับที่ส่งก่อนช่วงที่จะค้นอีก ไม่ต้องจำแล้ว
      for (const [id, at] of Object.entries(state.sent))
        if (at < now - 2 * DAY) delete state.sent[id];
    }
    // บอทจะเตือนถ้าไม่ได้ยินอะไรเกิน 26 ชั่วโมง
    if (now - state.lastOkAt >= DAY)
      send_(state, "heartbeat ยังทำงานอยู่ ไม่มีอีเมลใหม่จากธนาคาร");
    save_(state);
  });
}

// ---------- Gmail ----------

/** id ของอีเมลที่ยังไม่ได้ส่ง จากเก่าไปใหม่ ค้นย้อนเผื่อหนึ่งวันเพราะอีเมลอาจโผล่ช้า */
function findNew_(state) {
  const after = Math.max(state.since - DAY, state.startedAt);
  const options = {
    q: `from:(${senders_().join(" OR ")}) after:${Math.floor(after / 1000)}`,
    // เจ้าของลบอีเมลธนาคารลงถังขยะบ้าง อีเมลปลอมในสแปมถูกกันด้วย isVerified_
    includeSpamTrash: true,
    maxResults: 500,
  };
  const ids = [];
  do {
    const page = Gmail.Users.Messages.list("me", options);
    ids.push(...(page.messages || []).map(({ id }) => id));
    options.pageToken = page.nextPageToken;
  } while (options.pageToken);
  return ids.filter((id) => !state.sent[id]).reverse();
}

/** สิ่งที่จะส่งเข้า Discord แทนอีเมลหนึ่งฉบับ */
function describe_({ id, internalDate, payload }) {
  const values = (name) =>
    payload.headers
      .filter((header) => header.name.toLowerCase() === name)
      .map((header) => header.value);
  const from = values("from").map(addressOf_);
  if (
    from.length !== 1 ||
    !senders_().includes(from[0]) ||
    !isVerified_(values("authentication-results")[0] || "", from[0])
  )
    return {
      content:
        "unverified มีอีเมลที่อ้างว่ามาจากธนาคาร แต่ Gmail ยืนยันผู้ส่งไม่ได้ จึงไม่ส่งเนื้อหามา เปิดดูเองใน Gmail",
    };
  const subject = decodeWords_(values("subject")[0] || "")
    // อักขระที่มองไม่เห็นซึ่งใช้ตัดคำไทย จะทำให้หาคำว่ารหัสผ่านไม่เจอ
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  // ไม่ตรวจคำเหล่านี้ในเนื้อหา เพราะท้ายอีเมลธนาคารมักเตือนเรื่อง OTP อยู่แล้ว
  if (SECRET_SUBJECT.test(subject))
    return {
      content:
        "skipped-otp ข้ามอีเมลธนาคารหนึ่งฉบับ เพราะหัวข้อพูดถึง OTP หรือรหัสผ่าน",
    };
  const text = maskAccounts_(maskBalance_(textOf_(payload))).slice(0, MAX_TEXT);
  return {
    content: "",
    // รูปแบบนี้ต้องตรงกับ lib/mail/file.ts
    file: Utilities.newBlob(
      [
        `id: ${id}`,
        `from: ${from[0]}`,
        `received: ${new Date(Number(internalDate)).toISOString()}`,
        `subject: ${maskAccounts_(subject)}`,
        "",
        text,
      ].join("\n"),
      "text/plain",
      `mail-${id}.txt`,
    ),
  };
}

function addressOf_(from) {
  const [, address = from] = /<([^<>]*)>\s*$/.exec(from) || [];
  return address.trim().toLowerCase();
}

/**
 * Gmail ตรวจแล้วว่าอีเมลมาจากโดเมนของผู้ส่งจริง
 * ดูเฉพาะหัวบนสุดซึ่ง Gmail เป็นคนใส่ หัวที่อยู่ต่ำกว่านั้นผู้ส่งปลอมมาเองได้
 */
function isVerified_(results, address) {
  if (!/^\s*mx\.google\.com\s*;/i.test(results)) return false;
  // ข้อความในเครื่องหมายคำพูดและวงเล็บมาจากผู้ส่งได้
  let clean = results.replace(/"(?:[^"\\]|\\.)*"/g, "");
  for (let before = ""; before !== clean;) {
    before = clean;
    clean = clean.replace(/\([^()]*\)/g, "");
  }
  const dmarc = clean.split(";").filter((part) => /^\s*dmarc=/i.test(part));
  const [, domain] =
    /^\s*dmarc=pass\s.*?\bheader\.from=([\w.-]+)/i.exec(dmarc.join(";")) || [];
  return (
    dmarc.length === 1 &&
    !!domain &&
    `.${address.split("@").pop()}`.endsWith(`.${domain.toLowerCase()}`)
  );
}

// ---------- แปลงเป็นข้อความ ----------

/** ใช้ข้อความล้วนถ้ามี ไม่อย่างนั้นแปลงจาก HTML ไม่อ่านไฟล์แนบ */
function textOf_(payload) {
  const read = (type) =>
    allParts_(payload)
      .filter((part) => part.mimeType === type && !part.filename)
      .map(decodePart_)
      .join("\n");
  return tidy_(read("text/plain")) || tidy_(htmlToText_(read("text/html")));
}

function allParts_(part) {
  return [part, ...(part.parts || []).flatMap(allParts_)];
}

function decodePart_({ body, headers }) {
  const data = body && body.data;
  if (!data) return "";
  const type = (headers || []).find(
    ({ name }) => name.toLowerCase() === "content-type",
  );
  const [, charset] = /charset="?([\w-]+)/i.exec(type ? type.value : "") || [];
  // เอกสารของ Google ไม่ได้บอกว่าได้เป็นข้อความ base64 หรือถอดมาให้แล้ว จึงรับทั้งสองแบบ
  const bytes =
    typeof data === "string" ? Utilities.base64DecodeWebSafe(data) : data;
  return decodeBytes_(bytes, charset);
}

/** ลอง UTF-8 ก่อนเสมอ เพราะ Gmail อาจแปลงให้แล้วโดยไม่แก้ชื่อรหัสอักขระในหัว */
function decodeBytes_(bytes, charset) {
  const blob = Utilities.newBlob(bytes);
  const text = blob.getDataAsString("UTF-8");
  if (!charset || !text.includes("\ufffd")) return text;
  try {
    return blob.getDataAsString(charset);
  } catch {
    return text;
  }
}

/**
 * หัวข้อภาษาไทยอาจมาในรูป =?UTF-8?B?...?= ซึ่งทำให้มองไม่เห็นคำว่ารหัสผ่าน
 * ตัวอักษรหนึ่งตัวอาจถูกแบ่งอยู่ในสองคำที่ติดกัน จึงต่อไบต์ให้ครบก่อนถอด
 */
function decodeWords_(text) {
  return text
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(
      /=\?([\w-]+)\?[BQ]\?[^?]*\?=(?:=\?\1\?[BQ]\?[^?]*\?=)*/gi,
      (words, charset) => {
        try {
          const bytes = [...words.matchAll(/\?([BQ])\?([^?]*)\?=/gi)].flatMap(
            ([, kind, data]) =>
              kind.toUpperCase() === "B"
                ? Array.from(Utilities.base64Decode(data))
                : quotedBytes_(data),
          );
          return decodeBytes_(bytes, charset);
        } catch {
          // หัวข้อผิดรูปแบบฉบับเดียวต้องไม่ขวางฉบับอื่น
          return words;
        }
      },
    );
}

function quotedBytes_(data) {
  return (data.replace(/_/g, " ").match(/=[\da-f]{2}|[^]/gi) || []).map(
    (char) => {
      const code =
        char.length > 1 ? parseInt(char.slice(1), 16) : char.charCodeAt(0);
      // Apps Script ใช้ไบต์แบบมีเครื่องหมาย
      return (code << 24) >> 24;
    },
  );
}

function htmlToText_(html) {
  return html
    .replace(/<!--[^]*?-->/g, "")
    .replace(/<(head|style|script)\b[^]*?<\/\1\s*>/gi, "")
    .replace(/\s+/g, " ")
    .replace(
      /<(?:br|\/?(?:p|div|tr|table|li|ul|ol|h[1-6]|blockquote))\b[^>]*>/gi,
      "\n",
    )
    .replace(/<\/?t[dh]\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (entity, name) => {
      if (name[0] !== "#") return ENTITIES[name.toLowerCase()] || entity;
      const code = /x/i.test(name[1])
        ? parseInt(name.slice(2), 16)
        : Number(name.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/\s*\n\s*/g, "\n");
}
const ENTITIES = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function tidy_(text) {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * ปิดเฉพาะตัวเลขหลังคำว่ายอดคงเหลือ ไม่ปิดทั้งบรรทัด เพราะบางธนาคารพิมพ์หลายช่องติดกัน
 * ตัวเลขอาจอยู่บรรทัดถัดๆ ไป แต่ถ้ามีข้อความอื่นคั่นแปลว่าเป็นของช่องอื่น
 */
function maskBalance_(text) {
  return text.replace(
    /((?:คงเหลือ|ยอดเงินที่ใช้ได้|ยอดที่ใช้ได้|balance)[^\p{Nd}\n]{0,40}(?:\n(?:บาท|THB|[^\p{L}\p{M}\p{Nd}\n]){0,10}){0,3})\p{Nd}[\p{Nd},.]*/giu,
    "$1(ปิดไว้)",
  );
}

/**
 * เลขตั้งแต่ 10 หลักขึ้นไป เช่น เลขบัญชี พร้อมเพย์ หรือบัตร เหลือแค่สี่ตัวท้ายซึ่งพอให้บอทรู้ว่าเป็นบัญชีไหน
 * เว้นเลขอ้างอิงที่มีป้ายบอก และจำนวนเงินที่ไม่มีจุลภาค
 */
function maskAccounts_(text) {
  return text.replace(
    /((?:อ้างอิง|(?<![a-z])ref(?:erence)?(?![a-z]))(?:[.\s]*(?:no|number|id)(?![a-z]))?[^\p{L}\p{M}\p{Nd}]{0,10}[a-z]{0,10})?(?<!\p{Nd}-?)\p{Nd}(?:-?\p{Nd}){9,}(?!-?\p{Nd}|\.\p{Nd}{2}(?!\p{Nd}))/giu,
    (number, reference) =>
      reference ? number : `xxxxxx${number.replace(/-/g, "").slice(-4)}`,
  );
}

// ---------- Discord ----------

/** คืน false ถ้าควรลองใหม่รอบถัดไป ส่วนปัญหาที่ลองใหม่ก็ไม่หายให้หยุดพร้อม error */
function send_(state, content, file) {
  const code = post_(content, file);
  if (code === 200) {
    state.lastOkAt = Date.now();
    return true;
  }
  if (code === 401 || code === 404) {
    // Discord ห้ามเรียกลิงก์ที่ตอบ 404 ซ้ำ
    stop();
    throw new Error(
      `Discord ไม่รับลิงก์นี้ (รหัส ${code}) ใส่ WEBHOOK_URL ใหม่ แล้วรัน install อีกครั้ง`,
    );
  }
  if (code !== "ต่อไม่ได้" && code !== 403 && code !== 429 && code < 500)
    throw new Error(`Discord ไม่รับข้อความนี้ (รหัส ${code})`);
  console.log(`ส่งไม่ผ่าน (${code}) จะลองใหม่รอบถัดไป`);
  return false;
}

/** คืนรหัสสถานะ หรือ "ต่อไม่ได้" */
function post_(content, file) {
  const url = webhookUrl_();
  const payload = {
    payload_json: JSON.stringify({
      content,
      // 4096 คือส่งแบบไม่แจ้งเตือน
      flags: 4096,
      allowed_mentions: { parse: [] },
    }),
  };
  if (file) payload["files[0]"] = file;
  try {
    return UrlFetchApp.fetch(`${url}?wait=true`, {
      method: "post",
      payload,
      muteHttpExceptions: true,
    }).getResponseCode();
  } catch {
    // ห้ามแสดง error เดิม เพราะข้อความของมันอาจมีลิงก์ webhook ซึ่งเป็นความลับ
    return "ต่อไม่ได้";
  }
}

// ---------- ค่าตั้งและสิ่งที่จำไว้ ----------

function property_(name) {
  return (
    PropertiesService.getScriptProperties().getProperty(name) || ""
  ).trim();
}

function webhookUrl_() {
  const url = property_("WEBHOOK_URL");
  if (
    !/^https:\/\/(\w+\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(
      url,
    )
  )
    throw new Error(
      "ยังไม่ได้ใส่ WEBHOOK_URL ใน Project Settings > Script Properties หรือคัดลอกมาไม่ครบ",
    );
  return url;
}

function senders_() {
  const senders = property_("SENDERS")
    .toLowerCase()
    .split(",")
    .map((sender) => sender.trim())
    .filter(Boolean);
  if (
    senders.length === 0 ||
    !senders.every((sender) => /^[\w.+-]+@[\w.-]+$/.test(sender))
  )
    throw new Error(
      "SENDERS ใน Script Properties ต้องเป็นที่อยู่อีเมลของธนาคาร คั่นด้วยจุลภาค",
    );
  return senders;
}

/** สิ่งที่จำไว้แบ่งเก็บหลายช่อง ช่องที่เป็น END แปลว่าจบแล้ว หลังจากนั้นคือของเก่า */
const END = "end";
const partName_ = (n) => (n ? `${STATE}-${n}` : STATE);

function load_() {
  let saved = "";
  for (let n = 0; ; n++) {
    const part = property_(partName_(n));
    if (!part || part === END) return saved && JSON.parse(saved);
    saved += part;
  }
}

function save_(state) {
  const text = JSON.stringify(state);
  const parts = {};
  let n = 0;
  for (let at = 0; at < text.length; at += MAX_STATE_PART)
    parts[partName_(n++)] = text.slice(at, at + MAX_STATE_PART);
  parts[partName_(n)] = END;
  PropertiesService.getScriptProperties().setProperties(parts);
}

/** กันสองรอบทำงานซ้อนกัน คืน false ถ้ารอบก่อนยังไม่จบ */
function withLock_(wait, job) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(wait)) return false;
  try {
    job();
    return true;
  } finally {
    lock.releaseLock();
  }
}
