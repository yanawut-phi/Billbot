// ลองให้ Gemini จริงอ่านอีเมลสมมติทุกฉบับ แล้วเทียบกับคำตอบที่ถูก ไม่บันทึกอะไร: npm run mail:test
import { isDeepStrictEqual } from "node:util";
import { interpretMail, type MailReading } from "../lib/mail/check";
import { createMailReader, type MailData } from "../lib/mail/read";
import { explainAiError } from "../lib/slips/read";
import * as mails from "../tests/mails";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error("ต้องใส่ GEMINI_API_KEY ใน .env ก่อน");
  process.exit(1);
}
const read = createMailReader({
  apiKey,
  model: process.env.SLIP_MODEL?.trim(),
});
const { OWNER, ...samples } = mails;
/** หมวดเป็นดุลยพินิจของ AI จึงไม่เทียบ */
const facts = (reading: MailReading) => ({ ...reading, category: undefined });

try {
  let wrong = 0;
  for (const [name, { mail, answer }] of Object.entries(samples)) {
    const expected = await interpretMail(mail, async () => answer, OWNER);
    let reply: MailData | undefined;
    const actual = await interpretMail(
      mail,
      async (m) => (reply = await read(m)),
      OWNER,
    );
    const ok = isDeepStrictEqual(facts(actual), facts(expected));
    console.log(`${ok ? "ถูก" : "ผิด"} ${name}`);
    if (ok) continue;
    wrong++;
    console.log("ควรได้", expected, "\nแต่ได้", actual, "\nAI ตอบ", reply);
  }
  console.log(wrong ? `อ่านผิด ${wrong} ฉบับ` : "อ่านถูกทุกฉบับ");
  if (wrong) process.exitCode = 1;
} catch (error) {
  console.error(explainAiError(error) ?? error);
  process.exitCode = 1;
}
