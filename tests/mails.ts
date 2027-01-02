import type { BankMail } from "../lib/mail/check";
import type { MailData } from "../lib/mail/read";

/** อีเมลสมมติทั้งหมด ชื่อ เลขบัญชี และยอดไม่ใช่ของใคร ห้ามใส่อีเมลจริงในไฟล์นี้ */
export const OWNER = ["สมชาย ใจดี", "Somchai Jaidee"];

const SCB = "SCB Easy <scbeasynet@scb.co.th>";
const KKP = "Kiatnakin Phatra Bank <no-reply@kkpfg.com>";
const KKP_FOOTER = `ข้อพึงระวัง
- ธนาคารไม่มีนโยบายสอบถามข้อมูลส่วนตัว เช่น username, password และ SMS OTP
- เอกสารฉบับนี้มีข้อมูลส่วนบุคคล ตามพระราชบัญญัติคุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562`;

const nothing = { account: null, name: null, bank: null };
const answer = (over: Partial<MailData>): MailData => ({
  is_transaction: true,
  several: false,
  direction: "out",
  amount: null,
  day: 30,
  month: 12,
  year: 2569,
  hour: 9,
  minute: 5,
  own_account: "xxxxxx1234",
  counterparty: nothing,
  reference: null,
  category: "อื่นๆ",
  ...over,
});

type Sample = { mail: BankMail; answer: MailData };
const sample = (
  from: string,
  received: string,
  subject: string,
  text: string,
  over: Partial<MailData>,
): Sample => ({
  mail: { from, receivedAt: new Date(received), subject, text },
  answer: answer(over),
});

export const scbIn = sample(
  SCB,
  "2026-12-30T02:06:10Z",
  "SCB Easy App: คุณได้รับเงินผ่านรายการพร้อมเพย์",
  `เรียน คุณสมชาย ใจดี

คุณได้รับเงินผ่านรายการพร้อมเพย์ โดยมีรายละเอียด ดังนี้

จาก: KBANK / xxxxxx4321
จำนวน (บาท): 1,250.50
เข้าบัญชี: xxxxxx1234
วัน/เวลา: 30 ธ.ค. 2569 - 09:05

ขอแสดงความนับถือ
ธนาคารไทยพาณิชย์ จำกัด (มหาชน)

กรุณาอย่าตอบกลับ หากมีข้อสงสัยกรุณาติดต่อธนาคารที่ 02-777-7777`,
  {
    direction: "in",
    amount: "1,250.50",
    counterparty: { account: "xxxxxx4321", name: null, bank: "กสิกรไทย" },
  },
);

/** ป้ายกับค่าติดกันในบรรทัดเดียว และมีรายการเดียวกันสองภาษา เหมือนรูปแบบจริงของธนาคารนี้ */
export const kkpIn = sample(
  KKP,
  "2026-12-30T10:02:00Z",
  "แจ้งรายการรับเงินเข้าบัญชี",
  `เรียน คุณสมชาย ใจดี
เรื่อง แจ้งรายการรับเงินเข้าบัญชี X5678 (สำเร็จ)

วันที่ทำรายการ : 30/12/2026 - 16:39
เข้าบัญชีเลขที่บัญชี : X5678ชื่อบัญชี : สมชาย ใจดีจำนวนเงิน : 700.00 THB
ขอแสดงความนับถือ

${KKP_FOOTER}

Dear Somchai Jaidee
Subject : Notification of receiving funds (Success)

Transaction date : 30/12/2026 - 16:39
Into account Account no. : X5678 Account name : Somchai Jaidee Amount : 700.00 THB`,
  {
    direction: "in",
    amount: "700.00",
    year: 2026,
    hour: 16,
    minute: 39,
    own_account: "X5678",
  },
);

export const scbOut = sample(
  SCB,
  "2026-12-30T02:06:10Z",
  "SCB Easy App: รายการโอนเงินสำเร็จ",
  `เรียน คุณสมชาย ใจดี

ท่านได้ทำรายการโอนเงิน โดยมีรายละเอียด ดังนี้

จากบัญชี: xxxxxx1234
ไปยัง: KKP / xxxxxx9876
ชื่อผู้รับ: ร้านข้าวแกง ป้าแดง
จำนวน (บาท): 60.00
ค่าธรรมเนียม (บาท): 5.00
ยอดเงินคงเหลือ (บาท): 8,400.00
วัน/เวลา: 30 ธ.ค. 2569 - 09:05
หมายเลขอ้างอิง: 20261230AbC9`,
  {
    amount: "60.00",
    counterparty: {
      account: "xxxxxx9876",
      name: "ร้านข้าวแกง ป้าแดง",
      bank: "เกียรตินาคินภัทร",
    },
    reference: "20261230AbC9",
    category: "อาหาร",
  },
);

const SCB_ALERT_FOOTER = `บริการอัตโนมัตินี้ เป็นการเพิ่มการป้องกันและแจ้งเตือนการทำธุรกรรมจากบัญชีของคุณ หากคุณไม่ได้เข้าสู่ระบบหรือทำรายการในช่วงเวลาดังกล่าว กรุณาติดต่อธนาคารทันทีที่ 02-777-7777
ธนาคารไทยพาณิชย์ จำกัด (มหาชน)
ธนาคารไม่มีนโยบายสอบถามข้อมูลเฉพาะ เช่น username, password, หมายเลขบัญชี หรือ หมายเลขบัตรเครดิต`;

/** เงินออกแบบที่ไทยพาณิชย์ส่งจริง ขึ้นต้นเหมือนแจ้งการเข้าสู่ระบบ ธนาคารพิมพ์เลขบัญชีปลายทางเต็ม แต่สคริปต์ปิดก่อนส่ง */
export const scbAlert = sample(
  SCB,
  "2026-12-30T02:08:10Z",
  "แจ้งเตือนจากแอพ SCB Easy: บริการอัตโนมัติแจ้งเตือนการทำธุรกรรม",
  `เรียน สมชาย ใจดี
ธนาคารขอแจ้งว่า คุณได้เข้าสู่ระบบ แอพ SCB Easy ครั้งล่าสุด เมื่อวันที่ 30 ธ.ค. 2569 เวลา 09:03:12 น. โดยทำธุรกรรมดังนี้
ประเภทของรายการ: โอนเงินไปธนาคารอื่น
รายละเอียด: จาก ธนาคารไทยพาณิชย์ เบอร์บัญชี xxxxxx1234
ไปยัง ธนาคารKKP เบอร์บัญชี xxxxxx5678
จำนวนเงิน 50.00 บาท
วันและเวลาการทำรายการ: 30 ธ.ค. 2569 ณ 09:05:42
${SCB_ALERT_FOOTER}`,
  {
    amount: "50.00",
    counterparty: {
      account: "xxxxxx5678",
      name: null,
      bank: "เกียรตินาคินภัทร",
    },
  },
);

/** สองรายการในการเข้าแอปครั้งเดียว เป็นรูปแบบที่คาดไว้ ยังไม่เคยเห็นฉบับจริง */
export const SCB_TWO = {
  mail: {
    ...scbAlert.mail,
    text: scbAlert.mail.text.replace(
      "บริการอัตโนมัตินี้",
      `ประเภทของรายการ: โอนเงินไปธนาคารอื่น
รายละเอียด: จาก ธนาคารไทยพาณิชย์ เบอร์บัญชี xxxxxx1234
ไปยัง ธนาคารKBANK เบอร์บัญชี xxxxxx4321
จำนวนเงิน 1,200.00 บาท
วันและเวลาการทำรายการ: 30 ธ.ค. 2569 ณ 09:07:15
บริการอัตโนมัตินี้`,
    ),
  },
  /** คำตอบของแต่ละรายการตามลำดับในอีเมล */
  answers: [
    scbAlert.answer,
    {
      ...scbAlert.answer,
      amount: "1,200.00",
      minute: 7,
      counterparty: { account: "xxxxxx4321", name: null, bank: "กสิกรไทย" },
      category: "โอนให้คนอื่น",
    },
  ] satisfies MailData[],
};

/** แจ้งการเข้าสู่ระบบอย่างเดียว ไม่มีรายการเงิน */
export const scbLogin = sample(
  SCB,
  "2026-12-30T02:03:40Z",
  "แจ้งเตือนจากแอพ SCB Easy: บริการอัตโนมัติแจ้งเตือนการเข้าสู่ระบบ",
  `เรียน สมชาย ใจดี
ธนาคารขอแจ้งว่า คุณได้เข้าสู่ระบบ แอพ SCB Easy ครั้งล่าสุด เมื่อวันที่ 30 ธ.ค. 2569 เวลา 09:03:12 น.
${SCB_ALERT_FOOTER}`,
  { is_transaction: false, direction: null, own_account: null, minute: 3 },
);

export const kkpOut = sample(
  KKP,
  "2026-12-30T10:02:00Z",
  "แจ้งรายการโอนเงิน",
  `เรียน คุณสมชาย ใจดี
เรื่อง แจ้งรายการโอนเงิน (สำเร็จ)

วันที่ทำรายการ : 30/12/2026 - 16:39
จากบัญชีเลขที่บัญชี : X5678จำนวนเงิน : 450.00 THBค่าธรรมเนียม : 0.00 THB
ไปยังบัญชี : X9876ชื่อบัญชี : วิภา ตัวอย่าง

${KKP_FOOTER}`,
  {
    amount: "450.00",
    year: 2026,
    hour: 16,
    minute: 39,
    own_account: "X5678",
    counterparty: { account: "X9876", name: "วิภา ตัวอย่าง", bank: null },
    category: "โอนให้คนอื่น",
  },
);

/** โอนกลับเข้าบัญชีตัวเองอีกธนาคาร ชื่อผู้รับจึงเป็นชื่อเจ้าของจริง */
export const kkpOutToSelf = sample(
  KKP,
  "2026-12-30T10:02:00Z",
  "แจ้งรายการโอนเงิน",
  `เรียน คุณสมชาย ใจดี
เรื่อง แจ้งรายการโอนเงิน (สำเร็จ)

วันที่ทำรายการ : 30/12/2026 - 16:39
จากบัญชีเลขที่บัญชี : X5678จำนวนเงิน : 300.00 THBค่าธรรมเนียม : 0.00 THB
ไปยังบัญชี : X1234ชื่อบัญชี : สมชาย ใจดี

${KKP_FOOTER}`,
  {
    amount: "300.00",
    year: 2026,
    hour: 16,
    minute: 39,
    own_account: "X5678",
    // อีเมลไม่ได้บอกธนาคารปลายทาง คำตอบที่ถูกจึงเป็น null
    counterparty: { account: "X1234", name: "สมชาย ใจดี", bank: null },
  },
);

export const advert = sample(
  SCB,
  "2026-12-30T02:06:10Z",
  "รับเครดิตเงินคืนสูงสุด 500.00 บาท",
  "สมัครวันนี้ถึง 31 ธ.ค. 2569 รับเครดิตเงินคืน 500.00 บาท เมื่อใช้จ่ายครบ 5,000.00 บาท",
  {
    is_transaction: false,
    direction: null,
    own_account: null,
    day: null,
    month: null,
    year: null,
    hour: null,
    minute: null,
  },
);

export const failed = sample(
  KKP,
  "2026-12-30T10:02:00Z",
  "แจ้งรายการโอนเงิน",
  `เรื่อง แจ้งรายการโอนเงิน (ไม่สำเร็จ)

วันที่ทำรายการ : 30/12/2026 - 16:39
จากบัญชีเลขที่บัญชี : X5678จำนวนเงิน : 300.00 THB`,
  {
    is_transaction: false,
    amount: "300.00",
    year: 2026,
    hour: 16,
    minute: 39,
    own_account: "X5678",
  },
);
