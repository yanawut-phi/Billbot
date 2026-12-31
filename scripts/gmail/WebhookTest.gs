/**
 * ทดสอบว่าข้อความจาก Google ถึง Discord ครบไหมเมื่อส่งซ้ำจนสำเร็จ (WP-13 ใน docs/BANK_EMAIL_DESIGN.md)
 * สร้างข้อความ "ทดสอบ" ทุก 10 นาทีเป็นเวลาหนึ่งวัน ข้อความที่ส่งไม่ผ่านจะส่งใหม่ในรอบถัดไป
 * แล้วส่งผลสรุปเข้าห้องเดียวกัน ไม่อ่าน Gmail
 * วิธีติดตั้งอยู่ใน scripts/gmail/README.md
 *
 * ฟังก์ชันที่กด Run เอง: start เริ่มทดสอบใหม่, showResult ดูผลตอนนี้, stop หยุด
 */
const TEST_HOURS = 24;
const EVERY_MINUTES = 10;
/** ผ่านเมื่อถึงครบทุกข้อความ และไม่มีข้อความที่ช้าหรือช่วงที่เงียบนานเกินนี้ */
const PASS_MINUTES = 60;
/** ส่งไม่ครบหรือส่งผลสรุปไม่ได้จนเลยเวลานี้ให้หยุดเอง ผลยังดูได้ด้วย showResult */
const GIVE_UP_HOURS = 36;
/** ของค้างมากกว่านี้ทยอยส่งในรอบถัดไป */
const MAX_PER_ROUND = 20;

/** ชื่อไม่ซ้ำกับรุ่นที่ส่งครั้งเดียว ("webhook-test") ซึ่งเก็บข้อมูลคนละแบบ */
const STATE = "webhook-resend-test";
const MINUTE = 60 * 1000;

function start() {
  stop();
  const now = Date.now();
  const state = {
    startedAt: now,
    lastOkAt: now,
    maxGap: 0,
    maxDelay: 0,
    created: 0,
    onTime: 0,
    late: 0,
    queue: [],
    failures: {},
  };
  add_(state);
  const code = flush_(state);
  if (isBadLink_(code))
    throw new Error(
      `Discord ไม่รับลิงก์นี้ (รหัส ${code}) คัดลอก Webhook URL มาใส่ใหม่ แล้วรัน start อีกครั้ง`,
    );
  save_(state);
  ScriptApp.newTrigger("tick").timeBased().everyMinutes(EVERY_MINUTES).create();
  console.log(
    code === 200
      ? `เริ่มแล้ว ดูข้อความแรกใน Discord ผลสรุปจะมาในอีกราว ${TEST_HOURS} ชั่วโมง`
      : `เริ่มแล้ว แต่ข้อความแรกยังไม่ผ่าน (${code}) จะลองใหม่ทุก ${EVERY_MINUTES} นาที`,
  );
}

/** Google เรียกเองตามเวลา ไม่ต้องกด */
function tick() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const state = load_();
    if (!state) return stop();
    const hours = (Date.now() - state.startedAt) / MINUTE / 60;
    if (hours < TEST_HOURS) add_(state);
    const code = flush_(state);
    // ครบวันแล้วยังรอส่งของที่ค้างให้หมดก่อน จึงจะรู้ว่าถึงครบไหม
    const finished = hours >= TEST_HOURS && state.queue.length === 0;
    if (finished || isBadLink_(code) || hours >= GIVE_UP_HOURS)
      state.endedAt = state.endedAt || Date.now();
    save_(state);
    if (!state.endedAt) return;
    const answer = isBadLink_(code) ? code : post_(report_(state));
    if (answer === 200 || isBadLink_(answer) || hours >= GIVE_UP_HOURS) stop();
  } finally {
    lock.releaseLock();
  }
}

/** ผลอยู่ใน Execution log ด้านล่างของหน้าแก้ไข */
function showResult() {
  const state = load_();
  console.log(state ? report_(state) : "ยังไม่ได้เริ่ม รัน start ก่อน");
}

function stop() {
  ScriptApp.getProjectTriggers()
    .filter((trigger) => trigger.getHandlerFunction() === "tick")
    .forEach((trigger) => ScriptApp.deleteTrigger(trigger));
}

/** ข้อความใหม่หนึ่งข้อความ แทนอีเมลธนาคารหนึ่งฉบับ */
function add_(state) {
  state.queue.push({ n: ++state.created, at: Date.now() });
}

/**
 * ส่งของที่ค้างจากเก่าไปใหม่ ข้อความจะออกจากคิวเมื่อ Discord ตอบว่าได้รับแล้วเท่านั้น
 * ถ้าไม่ผ่านให้หยุด ที่เหลือรอรอบหน้า คืนรหัสของครั้งสุดท้าย
 */
function flush_(state) {
  let code = 200;
  for (let i = 0; state.queue.length > 0 && i < MAX_PER_ROUND; i++) {
    // ส่งรัวเกินไปจะถูก Discord ปฏิเสธเพราะตัวเราเอง
    if (i > 0) Utilities.sleep(1000);
    const { n, at } = state.queue[0];
    const waited = Date.now() - at;
    const late = waited >= MINUTE;
    code = post_(
      late ? `ทดสอบ ${n} (ส่งซ้ำ ช้า ${minutes_(waited)} นาที)` : `ทดสอบ ${n}`,
    );
    if (code !== 200) {
      state.failures[code] = (state.failures[code] || 0) + 1;
      break;
    }
    const now = Date.now();
    state.queue.shift();
    state[late ? "late" : "onTime"]++;
    state.maxDelay = Math.max(state.maxDelay, now - at);
    state.maxGap = Math.max(state.maxGap, now - state.lastOkAt);
    state.lastOkAt = now;
  }
  return code;
}

/**
 * 403, 429 และ 5xx คือสิ่งที่กำลังทดสอบ จึงส่งซ้ำ แต่ webhook ที่ถูกลบหรือลิงก์ผิดส่งกี่ครั้งก็ไม่ผ่าน
 * และ Discord ห้ามเรียกลิงก์ที่ตอบ 404 ซ้ำ
 */
function isBadLink_(code) {
  return code === 401 || code === 404;
}

function minutes_(ms) {
  return Math.round(ms / MINUTE);
}

/** คืนรหัสสถานะ หรือ "ต่อไม่ได้" */
function post_(content) {
  const url = webhookUrl_();
  try {
    return UrlFetchApp.fetch(`${url}?wait=true`, {
      method: "post",
      contentType: "application/json",
      // 4096 คือส่งแบบไม่แจ้งเตือน
      payload: JSON.stringify({
        content,
        flags: 4096,
        allowed_mentions: { parse: [] },
      }),
      muteHttpExceptions: true,
    }).getResponseCode();
  } catch {
    // ห้ามแสดง error เดิม เพราะข้อความของมันอาจมีลิงก์ webhook ซึ่งเป็นความลับ
    return "ต่อไม่ได้";
  }
}

function webhookUrl_() {
  const url = (
    PropertiesService.getScriptProperties().getProperty("WEBHOOK_URL") || ""
  ).trim();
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

function report_(state) {
  const until = state.endedAt || Date.now();
  const waiting = state.queue.length;
  const oldest = waiting ? until - state.queue[0].at : 0;
  const delay = minutes_(Math.max(state.maxDelay, oldest));
  const gap = minutes_(Math.max(state.maxGap, until - state.lastOkAt));
  const failures = Object.entries(state.failures).map(
    ([code, n]) => `${code} จำนวน ${n} ครั้ง`,
  );
  const passed = waiting === 0 && delay <= PASS_MINUTES && gap <= PASS_MINUTES;
  return [
    state.endedAt
      ? `ผลทดสอบ: ${passed ? "ผ่าน" : "ไม่ผ่าน"}`
      : "ผลระหว่างทาง ยังไม่ครบเวลา",
    `ถึง Discord ${state.created - waiting} จาก ${state.created} ข้อความ`,
    `ถึงทันที ${state.onTime} มาช้า ${state.late} ช้าที่สุด ${delay} นาที`,
    `ช่วงที่ไม่มีข้อความเข้านานที่สุด ${gap} นาที`,
    failures.length
      ? `ครั้งที่ไม่สำเร็จ: ${failures.join(", ")}`
      : "ไม่มีครั้งที่ไม่สำเร็จ",
  ].join("\n");
}

function load_() {
  const saved = PropertiesService.getScriptProperties().getProperty(STATE);
  return saved && JSON.parse(saved);
}

function save_(state) {
  PropertiesService.getScriptProperties().setProperty(
    STATE,
    JSON.stringify(state),
  );
}
