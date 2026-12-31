/**
 * ทดสอบว่า Discord รับข้อความจาก Google ได้สม่ำเสมอแค่ไหน (WP-13 ใน docs/BANK_EMAIL_DESIGN.md)
 * ส่งคำว่า "ทดสอบ" ทุก 10 นาทีเป็นเวลาหนึ่งวัน แล้วส่งผลสรุปเข้าห้องเดียวกัน ไม่อ่าน Gmail
 * วิธีติดตั้งอยู่ใน scripts/gmail/README.md
 *
 * ฟังก์ชันที่กด Run เอง: start เริ่มทดสอบใหม่, showResult ดูผลตอนนี้, stop หยุด
 */
const TEST_HOURS = 24;
const EVERY_MINUTES = 10;
/** ผ่านเมื่อส่งสำเร็จอย่างน้อยเท่านี้ และไม่มีช่วงที่ขาดนานเกินนี้ */
const PASS_PERCENT = 95;
const PASS_GAP_MINUTES = 60;
/** ส่งผลสรุปไม่ได้จนเลยเวลานี้ให้หยุดเอง ผลยังดูได้ด้วย showResult */
const GIVE_UP_HOURS = 36;

const STATE = "webhook-test";
const MINUTE = 60 * 1000;

function start() {
  stop();
  const now = Date.now();
  const state = {
    startedAt: now,
    lastOkAt: now,
    maxGap: 0,
    tries: 0,
    ok: 0,
    failures: {},
  };
  const code = attempt_(state);
  // 403, 429 หรือ 5xx คือสิ่งที่กำลังทดสอบ จึงทดสอบต่อ แต่ลิงก์ผิดส่งกี่ครั้งก็ไม่ผ่าน
  if ([401, 404].includes(code))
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
    if (hours < TEST_HOURS) {
      attempt_(state);
      save_(state);
      return;
    }
    if (!state.endedAt) {
      state.endedAt = Date.now();
      state.maxGap = Math.max(state.maxGap, state.endedAt - state.lastOkAt);
      save_(state);
    }
    if (post_(report_(state)) === 200 || hours >= GIVE_UP_HOURS) stop();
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

function attempt_(state) {
  state.tries++;
  const code = post_(`ทดสอบ ${state.tries}`);
  const now = Date.now();
  if (code === 200) {
    state.ok++;
    state.maxGap = Math.max(state.maxGap, now - state.lastOkAt);
    state.lastOkAt = now;
  } else {
    state.failures[code] = (state.failures[code] || 0) + 1;
  }
  return code;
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
  const percent = (state.ok / state.tries) * 100;
  const gap = Math.round(
    Math.max(state.maxGap, (state.endedAt || Date.now()) - state.lastOkAt) /
      MINUTE,
  );
  const failures = Object.entries(state.failures).map(
    ([code, n]) => `${code} จำนวน ${n} ครั้ง`,
  );
  const passed = percent >= PASS_PERCENT && gap <= PASS_GAP_MINUTES;
  return [
    state.endedAt
      ? `ผลทดสอบ: ${passed ? "ผ่าน" : "ไม่ผ่าน"}`
      : "ผลระหว่างทาง ยังไม่ครบเวลา",
    `ส่งสำเร็จ ${state.ok} จาก ${state.tries} ครั้ง (${percent.toFixed(1)}%)`,
    `ช่วงที่ไม่มีข้อความเข้านานที่สุด ${gap} นาที`,
    failures.length
      ? `ที่ไม่สำเร็จ: ${failures.join(", ")}`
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
