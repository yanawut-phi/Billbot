import { describe, expect, it, test } from "vitest";
import { interpretMail, type BankMail } from "../lib/mail/check";
import { interpretMails } from "../lib/mail/split";
import { createMailReader, type MailData } from "../lib/mail/read";
import {
  advert,
  failed,
  kkpIn,
  kkpOut,
  kkpOutToSelf,
  OWNER,
  scbAlert,
  scbIn,
  scbLogin,
  scbOut,
} from "./mails";
import * as mails from "./mails";

type Sample = { mail: BankMail; answer: MailData };
/** แปลอีเมลโดยกำหนดคำตอบของ AI เอง over คือส่วนที่ AI ตอบผิด */
const interpret = (
  { mail, answer }: Sample,
  over: Partial<MailData> = {},
  mailOver: Partial<BankMail> = {},
) =>
  interpretMail(
    { ...mail, ...mailOver },
    async () => ({ ...answer, ...over }),
    OWNER,
  );
const unreadable = (reason: string) => ({
  kind: "unreadable",
  reason: expect.stringContaining(reason),
});

describe("อ่านถูก", () => {
  it("เงินเข้าไทยพาณิชย์", async () => {
    expect(await interpret(scbIn)).toEqual({
      kind: "transaction",
      direction: "in",
      bank: "ไทยพาณิชย์",
      amountSatang: 125050,
      occurredAt: new Date("2026-12-30T02:05:00Z"),
      timeGuessed: false,
      ownAccount: "1234",
      counterparty: { account: "4321", name: null, bank: "กสิกรไทย" },
      reference: null,
      category: "อื่นๆ",
    });
  });

  it("เงินเข้าเกียรตินาคินภัทร ปี ค.ศ. ป้ายติดกับค่า ใช้เวลาโอน ไม่ใช่เวลาที่อีเมลมาถึง", async () => {
    expect(await interpret(kkpIn)).toMatchObject({
      kind: "transaction",
      direction: "in",
      bank: "เกียรตินาคินภัทร",
      amountSatang: 70000,
      occurredAt: new Date("2026-12-30T09:39:00Z"),
      timeGuessed: false,
      ownAccount: "5678",
      counterparty: { account: null, name: null, bank: null },
    });
  });

  it("เงินออก ได้ผู้รับ เลขอ้างอิง และหมวด", async () => {
    expect(await interpret(scbOut)).toMatchObject({
      direction: "out",
      amountSatang: 6000,
      counterparty: {
        account: "9876",
        name: "ร้านข้าวแกง ป้าแดง",
        bank: "เกียรตินาคินภัทร",
      },
      reference: "20261230AbC9",
      category: "อาหาร",
    });
  });

  it("แจ้งเตือนธุรกรรมของไทยพาณิชย์ ใช้เวลาทำรายการ ไม่ใช่เวลาเข้าสู่ระบบ", async () => {
    expect(await interpret(scbAlert)).toEqual({
      kind: "transaction",
      direction: "out",
      bank: "ไทยพาณิชย์",
      amountSatang: 5000,
      occurredAt: new Date("2026-12-30T02:05:00Z"),
      timeGuessed: false,
      ownAccount: "1234",
      counterparty: { account: "5678", name: null, bank: "เกียรตินาคินภัทร" },
      reference: null,
      category: "อื่นๆ",
    });
  });

  it("แจ้งการเข้าสู่ระบบอย่างเดียวไม่ใช่รายการ", async () => {
    expect(await interpret(scbLogin)).toEqual({ kind: "not_transaction" });
  });

  it("โฆษณาและรายการที่ไม่สำเร็จไม่ใช่รายการ", async () => {
    expect(await interpret(advert)).toEqual({ kind: "not_transaction" });
    expect(await interpret(failed)).toEqual({ kind: "not_transaction" });
  });

  it("AI ใส่เครื่องหมายลบให้เงินออก", async () => {
    expect(await interpret(scbOut, { amount: "-60.00" })).toMatchObject({
      amountSatang: 6000,
    });
  });

  it("เลขไทย", async () => {
    const text = scbIn.mail.text.replace(/\d/g, (d) =>
      String.fromCharCode(0x0e50 + Number(d)),
    );
    expect(await interpret(scbIn, {}, { text })).toMatchObject({
      amountSatang: 125050,
      occurredAt: new Date("2026-12-30T02:05:00Z"),
      timeGuessed: false,
      ownAccount: "1234",
    });
  });
});

describe("ยอดต้องตรงกับอีเมล", () => {
  it.each([
    ["ยอดที่ไม่มีในอีเมล", "61.00"],
    ["ค่าธรรมเนียม", "5.00"],
    ["ยอดคงเหลือ", "8,400.00"],
    ["เลขบัญชี", "1234"],
    ["ปี", "2569"],
    ["เวลา", "9.05"],
    ["ศูนย์", "0.00"],
    ["ไม่ใช่ตัวเลข", "หกสิบบาท"],
    ["ไม่ตอบ", null],
  ])("AI ตอบ%s ไม่บันทึก", async (_, amount) => {
    expect(await interpret(scbOut, { amount })).toEqual(unreadable("ยอด"));
  });

  it("ค่าธรรมเนียมที่ติดกับยอดในบรรทัดเดียวก็ไม่รับ", async () => {
    const text = kkpOutToSelf.mail.text.replace("0.00 THB\n", "25.00 THB\n");
    expect(await interpret(kkpOutToSelf, {}, { text })).toMatchObject({
      amountSatang: 30000,
    });
    expect(
      await interpret(kkpOutToSelf, { amount: "25.00" }, { text }),
    ).toEqual(unreadable("ยอด"));
  });

  const only = (text: string) => ({
    text: `${text}\nวัน/เวลา: 30 ธ.ค. 2569 - 09:05`,
  });
  it.each([
    "จำนวน (บาท): 60",
    "จำนวนเงิน\n60.00",
    "จำนวนเงิน -60.00 บาท",
    "จำนวนเงิน ฿60.00",
    "จำนวนเงิน THB 60.00",
    "โอนเงิน 60 บาท ยอดเงินคงเหลือ 100.00 บาท",
    "ยอดเงินคงเหลือ 60.00 บาท จำนวนเงิน 60.00 บาท",
    "Amount : 60.00 THBFee : 0.00 THB",
    "ค่าธรรมเนียม : 5.00 บาทจำนวนเงิน\n60.00 บาท",
  ])("รับ: %s", async (line) => {
    expect(await interpret(scbOut, {}, only(line))).toMatchObject({
      amountSatang: 6000,
    });
  });
  it.each([
    "ยอดเงินคงเหลือ\n60.00",
    "จำนวนเงิน 500.00 THBFee : 60.00 THB",
    "จำนวนเงิน\n500.00 THBFee\n60.00 THB",
    "Available balance: 60.00 THB",
    "วงเงินคงเหลือ 60.00 บาท",
    "จำนวนเงิน 60.00 USD",
    "จำนวนเงิน $60.00",
    "จำนวนเงิน 160.00 บาท",
    "จำนวนเงิน 60.005 บาท",
    "จำนวนเงิน 1,060.00 บาท",
  ])("ไม่รับ: %s", async (line) => {
    expect(await interpret(scbOut, {}, only(line))).toEqual(unreadable("ยอด"));
  });
});

describe("วันเวลาต้องตรงกับอีเมล", () => {
  const { receivedAt } = scbIn.mail;
  it.each<[string, Partial<MailData>]>([
    ["วันที่ไม่มีในอีเมล", { day: 29 }],
    ["เดือนไม่มีในอีเมล", { month: 11 }],
    ["วันที่ไม่มีจริง", { day: 31, month: 2 }],
    ["ไม่ตอบวันที่", { day: null }],
  ])("%s ใช้เวลาที่ได้รับ และบอกว่าเดา", async (_, over) => {
    expect(await interpret(scbIn, over)).toMatchObject({
      occurredAt: receivedAt,
      timeGuessed: true,
    });
  });

  it("ไม่พบเวลา ยังใช้วันที่ที่ถูกต้อง", async () => {
    for (const over of [{ hour: 10 }, { minute: 50 }, { hour: null }])
      expect(await interpret(scbIn, over)).toMatchObject({
        occurredAt: new Date("2026-12-29T17:00:00Z"),
        timeGuessed: true,
      });
  });

  it.each([
    ["30 ธันวาคม 2569 09:05", {}],
    ["30 ธ.ค. 69 09.05 น.", { year: 69 }],
    ["30-12-2569 9:05:44", {}],
    ["30 Dec 2026, 09:05", { year: 2026 }],
    ["December 30, 2026 09:05", { year: 2026 }],
    ["2026-12-30 09:05", { year: 2026 }],
    ["30/12/2026 09:05", { year: 2569 }],
  ])("อ่านรูปแบบ %s", async (when, over) => {
    const text = scbIn.mail.text.replace("30 ธ.ค. 2569 - 09:05", when);
    expect(await interpret(scbIn, over, { text })).toMatchObject({
      occurredAt: new Date("2026-12-30T02:05:00Z"),
      timeGuessed: false,
    });
  });

  const printed = (when: string) => ({
    text: scbIn.mail.text.replace("30 ธ.ค. 2569 - 09:05", when),
  });
  it.each(["30 ธ.ค. 2569 - 09:05", "30 ธ.ค. 69 - 09:05", "30/12/26 09:05"])(
    "AI อ่านปีผิด ใช้ปีที่พิมพ์ไว้: %s",
    async (when) => {
      for (const year of [2069, 1969, 2526, 2559, null])
        expect(
          await interpret(scbIn, { year }, printed(when)),
          String(year),
        ).toMatchObject({
          occurredAt: new Date("2026-12-30T02:05:00Z"),
          timeGuessed: false,
        });
    },
  );
  it("ปีที่พิมพ์ไม่ชัดว่าปีไหน ใช้เวลาที่ได้รับ และบอกว่าเดา", async () => {
    for (const when of [
      "30 ธ.ค. 09:05",
      "30 ธ.ค. 09.05 น.",
      "30 ธ.ค. 09 น.",
      "30 ธ.ค. 2569 - 09:05 สมัครเมื่อ 30 ธ.ค. 2568",
    ])
      expect(
        await interpret(scbIn, { year: 2069 }, printed(when)),
        when,
      ).toMatchObject({ occurredAt: receivedAt, timeGuessed: true });
    // AI เอาชั่วโมงมาตอบเป็นปี
    expect(
      await interpret(scbIn, { year: 2023 }, printed("30 ธ.ค. 23:05")),
    ).toMatchObject({ occurredAt: receivedAt, timeGuessed: true });
  });
  it.each([2469, 1999, 1026, 100])(
    "ปี %i เก่าเกินจะเป็นรายการจริง ใช้เวลาที่ได้รับ แม้พิมพ์ในอีเมล",
    async (year) => {
      const mail = printed(`30/12/${String(year).padStart(4, "0")} 09:05`);
      expect(await interpret(scbIn, { year }, mail)).toMatchObject({
        occurredAt: receivedAt,
        timeGuessed: true,
      });
    },
  );
  it("วันเดียวกันสองปี เชื่อปีที่ AI เลือก", async () => {
    const mail = printed("30 ธ.ค. 2569 - 09:05 สมัครเมื่อ 30 ธ.ค. 2568");
    expect(await interpret(scbIn, {}, mail)).toMatchObject({
      occurredAt: new Date("2026-12-30T02:05:00Z"),
      timeGuessed: false,
    });
  });
  it("รายการตั้งล่วงหน้าข้ามปี ไม่บันทึกแม้ AI อ่านปีผิด", async () => {
    const text = scbOut.mail.text.replace("30 ธ.ค. 2569", "5 ม.ค. 2570");
    expect(
      await interpret(scbOut, { day: 5, month: 1, year: 2070 }, { text }),
    ).toEqual(unreadable("ล่วงหน้า"));
  });

  it("เวลาในอนาคตอาจเป็นรายการตั้งล่วงหน้า จึงไม่บันทึก", async () => {
    const text = scbOut.mail.text.replace("30 ธ.ค. 2569", "31 ธ.ค. 2569");
    expect(await interpret(scbOut, { day: 31 }, { text })).toEqual(
      unreadable("ล่วงหน้า"),
    );
    // นาฬิกาของธนาคารเร็วกว่า Google เล็กน้อยได้
    expect(
      await interpret(
        scbOut,
        {},
        { receivedAt: new Date("2026-12-30T02:04:00Z") },
      ),
    ).toMatchObject({ kind: "transaction", timeGuessed: false });
  });
});

describe("หลายรายการในอีเมลฉบับเดียว", () => {
  const [first, second] = mails.SCB_TWO.answers as [MailData, MailData];
  /** ตอบตามลำดับที่ถูกถาม และจำว่าแต่ละครั้งเห็นข้อความอะไร */
  const ask = async (answers: MailData[], mail = mails.SCB_TWO.mail) => {
    const seen: string[] = [];
    const readings = await interpretMails(
      mail,
      async ({ text }) => answers[seen.push(text) - 1]!,
      OWNER,
    );
    return { readings, seen };
  };

  it("ได้ครบทุกรายการ ยอดและเวลาของใครของมัน", async () => {
    const { readings, seen } = await ask([first, second]);
    expect(readings).toMatchObject([
      {
        kind: "transaction",
        amountSatang: 5000,
        occurredAt: new Date("2026-12-30T02:05:00Z"),
        ownAccount: "1234",
        counterparty: { account: "5678", bank: "เกียรตินาคินภัทร" },
      },
      {
        kind: "transaction",
        amountSatang: 120000,
        occurredAt: new Date("2026-12-30T02:07:00Z"),
        ownAccount: "1234",
        counterparty: { account: "4321", bank: "กสิกรไทย" },
      },
    ]);
    expect(seen).toHaveLength(2);
    for (const text of seen) expect(text).toContain("โดยทำธุรกรรมดังนี้");
    expect(seen[0]).not.toContain("1,200.00");
    expect(seen[1]).not.toContain("50.00");
  });
  it("AI ตอบยอดของอีกรายการ ไม่รับทั้งฉบับ และบอกว่ารายการไหน", async () => {
    const { readings } = await ask([first, { ...second, amount: "50.00" }]);
    expect(readings).toEqual([unreadable("รายการที่ 2 จาก 2: ไม่พบยอด")]);
  });
  it("มีเลขข้อนำหน้า หรือมีตัวอักษรที่มองไม่เห็นในหัวข้อ ก็แยกได้", async () => {
    const mark = (before: string) =>
      mails.SCB_TWO.mail.text.replaceAll("ประเภทของรายการ", before);
    for (const text of [
      mark("1. ประเภทของรายการ"),
      mark("ประเภท\u200bของรายการ"),
    ]) {
      const { readings } = await ask([first, second], {
        ...mails.SCB_TWO.mail,
        text,
      });
      expect(readings).toMatchObject([
        { amountSatang: 5000 },
        { amountSatang: 120000 },
      ]);
    }
  });
  it("รายการที่ไม่ใช่เรื่องเงินถูกข้าม ที่เหลือยังอยู่", async () => {
    const text = mails.SCB_TWO.mail.text.replace(
      /จาก ธนาคารไทยพาณิชย์ เบอร์บัญชี xxxxxx1234\nไปยัง ธนาคารKBANK.*\n.*1,200.00 บาท/,
      "เปลี่ยนวงเงินต่อวัน",
    );
    const no = { ...second, is_transaction: false };
    const mail = { ...mails.SCB_TWO.mail, text };
    expect((await ask([first, no], mail)).readings).toMatchObject([
      { amountSatang: 5000 },
    ]);
  });
  it("ห้ารายการยังอ่าน มากกว่านั้นไม่ถาม AI", async () => {
    const [head, item] = mails.scbAlert.mail.text.split(/(?=ประเภทของ)/);
    const many = (n: number) => ({
      ...mails.scbAlert.mail,
      text: head + `${item}\n`.repeat(n),
    });
    const five = await ask(Array(5).fill(first), many(5));
    expect(five.readings).toHaveLength(5);
    const six = await ask([], many(6));
    expect(six.readings).toEqual([unreadable("6 รายการ")]);
    expect(six.seen).toEqual([]);
  });
  it("อีเมลรายการเดียวอ่านครั้งเดียว ได้ผลเหมือนเดิม", async () => {
    for (const { mail, answer } of [scbAlert, scbIn, kkpOut, scbLogin]) {
      const { readings, seen } = await ask([answer], mail);
      expect(readings).toEqual([
        await interpretMail(mail, async () => answer, OWNER),
      ]);
      expect(seen).toEqual([mail.text]);
    }
  });
  it("รูปแบบที่แยกไม่ได้และ AI ไม่ทันสังเกต ต้องไม่เหลือแค่รายการแรก", async () => {
    const text = mails.SCB_TWO.mail.text.replaceAll("ประเภทของรายการ:", "-");
    const { readings } = await ask([first], { ...mails.SCB_TWO.mail, text });
    expect(readings).toEqual([unreadable("หลายรายการ")]);
  });
});

describe("AI ขัดกับอีเมล", () => {
  it("อีเมลบอกว่าได้รับเงิน", async () => {
    for (const mail of [scbIn, kkpIn]) {
      expect(await interpret(mail, { direction: "out" })).toEqual(
        unreadable("เงินเข้า"),
      );
      expect(await interpret(mail, { is_transaction: false })).toEqual(
        unreadable("เงินเข้า"),
      );
    }
  });
  it("มียอดและเลขบัญชีที่ปิดไว้ แต่ AI บอกว่าไม่ใช่รายการ ต้องไม่หายไปเงียบๆ", async () => {
    for (const mail of [kkpOutToSelf, kkpOut, scbOut, scbAlert])
      expect(await interpret(mail, { is_transaction: false })).toEqual(
        unreadable("ไม่ใช่รายการ"),
      );
    const text = "xxx-x-x1234-5 โอนเงิน 60.00 บาท";
    expect(
      await interpret(scbOut, { is_transaction: false }, { text }),
    ).toEqual(unreadable("ไม่ใช่รายการ"));
  });
  it("แจ้งเข้าสู่ระบบ หรือบอกแค่ยอดคงเหลือ ไม่รบกวนเจ้าของ", async () => {
    for (const text of [
      "มีการเข้าสู่ระบบด้วยบัญชี xxxxxx1234 วันที่ 30/12/2026 - 09:05",
      "บัญชี xxxxxx1234 ยอดเงินคงเหลือ 8,400.00 บาท",
    ])
      expect(
        await interpret(advert, {}, { subject: "แจ้งเตือน", text }),
      ).toEqual({ kind: "not_transaction" });
  });
  it("รายการไม่สำเร็จ ไม่รู้ทิศทาง หรือมีหลายรายการ", async () => {
    expect(await interpret(failed, { is_transaction: true })).toEqual(
      unreadable("ไม่สำเร็จ"),
    );
    expect(await interpret(scbOut, { direction: null })).toEqual(
      unreadable("เข้าหรือออก"),
    );
    expect(await interpret(scbOut, { several: true })).toEqual(
      unreadable("หลายรายการ"),
    );
  });
});

describe("อีกฝ่าย", () => {
  const nobody = { account: null, name: null, bank: null };
  it("ชื่อเจ้าของในอีเมลเงินเข้าไม่ใช่ชื่อผู้โอน", async () => {
    for (const account of [null, "X5678"])
      expect(
        await interpret(kkpIn, {
          counterparty: { account, name: "สมชาย ใจดี", bank: "กสิกรไทย" },
        }),
      ).toMatchObject({ counterparty: nobody });
  });
  it("โอนหาตัวเองที่มีเลขบัญชีปลายทาง เก็บชื่อเจ้าของไว้", async () => {
    expect(await interpret(kkpOutToSelf)).toMatchObject({
      ownAccount: "5678",
      counterparty: { account: "1234", name: "สมชาย ใจดี" },
    });
  });
  it("ธนาคารที่อีเมลไม่ได้บอกว่าเป็นของอีกฝ่ายถูกตัดทิ้ง แม้ชื่อนั้นอยู่ในอีเมลเพราะเป็นผู้ส่ง", async () => {
    const self = kkpOutToSelf.answer.counterparty;
    const text = `${kkpOutToSelf.mail.text}\nธนาคารเกียรตินาคินภัทร จำกัด (มหาชน) กรุงเทพมหานคร`;
    for (const bank of [
      "เกียรตินาคินภัทร",
      "KKP",
      "ไทยพาณิชย์",
      "กรุงเทพ",
      "วอลเล็ตอื่น",
    ])
      expect(
        await interpret(
          kkpOutToSelf,
          { counterparty: { ...self, bank } },
          { text },
        ),
        bank,
      ).toMatchObject({ counterparty: { account: "1234", bank: null } });
  });
  it.each([
    ["KBANK", "KBANK", "กสิกรไทย"],
    ["KBANK", "กสิกรไทย", "กสิกรไทย"],
    ["ธ.กสิกรไทย", "KBANK", "กสิกรไทย"],
    ["SCB", "SCB", "ไทยพาณิชย์"],
    ["SCB", "ไทยพาณิชย์", "ไทยพาณิชย์"],
    ["BBL", "กรุงเทพ", "กรุงเทพ"],
    ["TrueMoney", "TrueMoney", "TrueMoney"],
  ])("อีเมลพิมพ์ %s AI ตอบ %s", async (printed, bank, expected) => {
    const text = scbIn.mail.text.replace("KBANK", printed);
    expect(
      await interpret(
        scbIn,
        { counterparty: { account: "xxxxxx4321", name: null, bank } },
        { text },
      ),
    ).toMatchObject({ counterparty: { account: "4321", bank: expected } });
  });
  it("ธนาคารของอีกฝ่ายพิมพ์คนละบรรทัดกับเลขบัญชี", async () => {
    const counterparty = { ...kkpOut.answer.counterparty, bank: "กสิกรไทย" };
    const text = `${kkpOut.mail.text}\nธนาคารผู้รับ : KBANK`;
    expect(await interpret(kkpOut, { counterparty }, { text })).toMatchObject({
      counterparty: { account: "9876", bank: "กสิกรไทย" },
    });
  });
  it("ชื่อ เลขบัญชี หรือเลขอ้างอิงที่ไม่มีในอีเมลถูกตัดทิ้ง", async () => {
    expect(
      await interpret(scbOut, {
        own_account: "xxxxxx1111",
        counterparty: { account: "xxxxxx2222", name: "ร้านอื่น", bank: null },
        reference: "ZZZ999",
      }),
    ).toMatchObject({
      ownAccount: null,
      counterparty: nobody,
      reference: null,
    });
  });
  it("เลขบัญชีเต็มเก็บแค่สี่ตัวท้าย และเลขที่สั้นเกินไปไม่ใช้", async () => {
    const full = scbOut.mail.text.replace("xxxxxx9876", "123-4-59876-0");
    expect(
      await interpret(
        scbOut,
        { counterparty: { ...nobody, account: "123-4-59876-0" } },
        { text: full },
      ),
    ).toMatchObject({ counterparty: { account: "8760" } });
    expect(await interpret(scbOut, { own_account: "x34" })).toMatchObject({
      ownAccount: null,
    });
  });
});

describe("ผู้ส่ง", () => {
  it.each([
    "scb.co.th@evil.test",
    "a@evilscb.co.th",
    "scbeasynet@scb.co.th <x@evil.test>",
    "a@scb.co.th.evil.test",
    "",
  ])("ไม่ใช่ธนาคารที่รู้จัก ไม่ส่งให้ AI: %s", async (from) => {
    let asked = 0;
    const result = await interpretMail(
      { ...scbIn.mail, from },
      async () => {
        asked++;
        return scbIn.answer;
      },
      OWNER,
    );
    expect(result).toEqual(unreadable("ผู้ส่ง"));
    expect(asked).toBe(0);
  });
  it("ที่อยู่ล้วนและโดเมนย่อยใช้ได้", async () => {
    for (const from of ["scbeasynet@scb.co.th", "A@Mail.SCB.co.th"])
      expect(await interpret(scbIn, {}, { from })).toMatchObject({
        bank: "ไทยพาณิชย์",
      });
  });
});

describe("เรียก Gemini", () => {
  const reader = (text: string, seen: { body?: any } = {}) =>
    createMailReader({
      apiKey: "test",
      fetch: (async (input: any, init?: any) => {
        seen.body = await new Request(input, init).json();
        return Response.json({
          id: "x",
          status: "completed",
          steps: [{ type: "model_output", content: [{ type: "text", text }] }],
        });
      }) as typeof fetch,
    });

  test("ส่งหัวข้อกับเนื้อหา ไม่ให้เก็บคำขอ และจำกัดความยาว", async () => {
    const seen: { body?: any } = {};
    const read = reader(JSON.stringify(scbIn.answer), seen);
    expect(await read(scbIn.mail)).toEqual(scbIn.answer);
    expect(seen.body.store).toBe(false);
    const sent = JSON.stringify(seen.body.input);
    expect(sent).toContain("scbeasynet@scb.co.th");
    expect(sent).toContain(scbIn.mail.subject);
    expect(sent).toContain("xxxxxx4321");
    expect(seen.body.response_format.schema.required).toContain("several");
    expect(
      seen.body.response_format.schema.properties.category.enum,
    ).not.toContain("เงินออม");

    await read({ ...scbIn.mail, text: "ก".repeat(50_000) });
    expect(JSON.stringify(seen.body.input).length).toBeLessThan(25_000);
  });

  test("บอก AI ว่าแจ้งเข้าสู่ระบบที่มีรายการโอนอยู่ด้วยถือเป็นรายการ", async () => {
    const seen: { body?: any } = {};
    await reader(JSON.stringify(scbAlert.answer), seen)(scbAlert.mail);
    const rule = JSON.stringify(seen.body.input)
      .split("\\n")
      .find((line) => line.includes("- is_transaction:"));
    expect(rule).toMatch(/เข้าสู่ระบบ.*บอกรายการ.*true/);
  });

  test("หมวดหรือทิศทางนอกรายการไม่ทำให้พัง แต่คำตอบไม่ครบไม่รับ", async () => {
    const odd = { ...scbOut.answer, category: "ของกิน", direction: "ซ้าย" };
    expect(await reader(JSON.stringify(odd))(scbOut.mail)).toMatchObject({
      category: "อื่นๆ",
      direction: null,
    });
    await expect(reader('{"amount":"1"}')(scbOut.mail)).rejects.toThrow();
    const error = await reader("สมชาย โอนเงิน")(scbOut.mail).catch(
      (e: Error) => e,
    );
    expect(String((error as Error).stack)).not.toContain("สมชาย");
  });
});
