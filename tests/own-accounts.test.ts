import { describe, expect, it } from "vitest";
import {
  classifyMail,
  ownAccountKind,
  parseOwnAccounts,
} from "../lib/mail/accounts";
import { interpretMail, type MailTransaction } from "../lib/mail/check";
import * as mails from "./mails";

const ACCOUNTS = parseOwnAccounts("SCB/1234:ใช้จ่าย,KKP/5678:ออม");

describe("อ่านค่าตั้ง OWN_ACCOUNTS", () => {
  it("รู้ธนาคาร เลขท้าย และชนิดของแต่ละบัญชี", () => {
    expect(ACCOUNTS).toEqual([
      { bank: "ไทยพาณิชย์", tail: "1234", kind: "spending" },
      { bank: "เกียรตินาคินภัทร", tail: "5678", kind: "saving" },
    ]);
  });
  it.each([
    " scb / 1234 : ใช้จ่าย , KKP/5678:ออม, ",
    "ไทยพาณิชย์/1234:ใช้จ่าย,เกียรตินาคินภัทร/5678:ออม",
  ])("เว้นวรรค ตัวพิมพ์เล็ก และชื่อเต็มใช้ได้ (%s)", (value) => {
    expect(parseOwnAccounts(value)).toEqual(ACCOUNTS);
  });
  it.each(["", "  ", ","])("ไม่ใส่ก็ได้ (%j)", (value) => {
    expect(parseOwnAccounts(value)).toEqual([]);
  });
  it("ธนาคารเดียวมีหลายบัญชีได้", () => {
    expect(parseOwnAccounts("SCB/1234:ใช้จ่าย,SCB/987:ออม")).toHaveLength(2);
  });
  it.each([
    ["ไม่มีชนิด", "SCB/1234"],
    ["ไม่มีธนาคาร", "1234:ออม"],
    ["ชนิดที่ไม่รู้จัก", "SCB/1234:ลงทุน"],
    ["ธนาคารที่ไม่รู้จัก", "ABC/1234:ออม"],
    ["เลขสั้นไป", "SCB/12:ออม"],
    ["เลขเต็มทั้งบัญชี", "SCB/0001111234:ออม"],
    ["เลขที่ยังปิดไว้", "SCB/x1234:ออม"],
    ["มีส่วนเกิน", "SCB/1234:ออม:ออม"],
    ["ใส่บัญชีเดิมซ้ำ", "KKP/5678:ออม,SCB/1234:ออม,scb/1234:ใช้จ่าย"],
  ])("%s ไม่รับ และบอกลำดับที่ผิดโดยไม่แสดงเลขบัญชี", (_, value) => {
    const position = value.split(",").length;
    let message = "";
    try {
      parseOwnAccounts(value);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(`รายการที่ ${position} `);
    expect(message).not.toMatch(/0001111234|x1234|\/12:|987/);
  });
});

describe("บัญชีนี้เป็นของเจ้าของหรือไม่", () => {
  it.each([
    ["เลขและธนาคารตรง", "KKP", "5678", "saving"],
    ["ชื่อธนาคารเขียนแบบเต็ม", "ธนาคารไทยพาณิชย์", "1234", "spending"],
    ["เลขตรงแต่คนละธนาคาร จึงเป็นของคนอื่น", "กสิกรไทย", "5678", null],
    ["อีเมลไม่บอกธนาคาร ใช้เลขท้ายอย่างเดียว", null, "5678", "saving"],
    [
      "ชื่อที่ไม่ใช่ธนาคารที่รู้จัก ไม่ถือว่าขัดกัน",
      "พร้อมเพย์",
      "5678",
      "saving",
    ],
    ["เลขไม่ตรง", "KKP", "9999", null],
    ["อีเมลไม่บอกเลข", "KKP", null, null],
  ])("%s", (_, bank, account, kind) => {
    expect(ownAccountKind(ACCOUNTS, bank, account)).toBe(kind);
  });
  it("สองธนาคารเลขท้ายซ้ำกันแต่คนละชนิด ถ้าไม่รู้ธนาคารจะไม่เดา", () => {
    const same = parseOwnAccounts("SCB/1234:ใช้จ่าย,KKP/1234:ออม");
    expect(ownAccountKind(same, null, "1234")).toBeNull();
    expect(ownAccountKind(same, "KKP", "1234")).toBe("saving");
  });
});

describe("จัดประเภทรายการจากอีเมล", () => {
  const FOUR = parseOwnAccounts(
    "SCB/1111:ใช้จ่าย,SCB/2222:ใช้จ่าย,KKP/3333:ออม,KKP/4444:ออม",
  );
  const mail = (
    direction: "in" | "out",
    ownAccount: string | null,
    account: string | null,
  ): MailTransaction => ({
    kind: "transaction",
    direction,
    bank: /[34]/.test(ownAccount ?? "") ? "เกียรตินาคินภัทร" : "ไทยพาณิชย์",
    amountSatang: 100_00,
    occurredAt: new Date("2026-12-30T05:30:00Z"),
    timeGuessed: false,
    ownAccount,
    counterparty: { account, name: null, bank: null },
    reference: null,
    category: "อาหาร",
  });
  it.each<[string, "in" | "out", string | null, string | null, string, string]>(
    [
      ["จ่ายคนอื่น", "out", "1111", "9999", "expense", "อาหาร"],
      ["จ่ายคนอื่นจากบัญชีออม", "out", "3333", "9999", "expense", "อาหาร"],
      ["รับจากคนอื่น", "in", "1111", "9999", "income", "อาหาร"],
      ["รับโดยไม่บอกว่าจากใคร", "in", "3333", null, "income", "อาหาร"],
      ["ใช้จ่าย ไป ออม", "out", "1111", "3333", "transfer", "เงินออม"],
      ["ใช้จ่าย ไป ออม ขาเข้า", "in", "3333", "1111", "transfer", "เงินออม"],
      ["ออม ไป ใช้จ่าย", "out", "3333", "1111", "transfer", "ถอนเงินออม"],
      ["ออม ไป ใช้จ่าย ขาเข้า", "in", "1111", "3333", "transfer", "ถอนเงินออม"],
      ["ใช้จ่าย ไป ใช้จ่าย", "out", "1111", "2222", "transfer", "อื่นๆ"],
      ["ออม ไป ออม", "in", "3333", "4444", "transfer", "อื่นๆ"],
      [
        "ไม่รู้บัญชีต้นทาง ถือเป็นใช้จ่าย",
        "out",
        null,
        "3333",
        "transfer",
        "เงินออม",
      ],
    ],
  )("%s", (_, direction, own, other, type, category) => {
    expect(classifyMail(mail(direction, own, other), FOUR)).toEqual({
      type,
      category,
    });
  });
  it("ไม่ได้ตั้ง OWN_ACCOUNTS นับเป็นรายจ่ายและรายรับ", () => {
    expect(classifyMail(mail("out", "1111", "3333"), []).type).toBe("expense");
    expect(classifyMail(mail("in", "3333", "1111"), []).type).toBe("income");
  });
  it.each<[keyof typeof mails, string, string]>([
    ["scbIn", "income", "อื่นๆ"],
    ["scbOut", "expense", "อาหาร"],
    ["kkpIn", "income", "อื่นๆ"],
    ["kkpOut", "expense", "โอนให้คนอื่น"],
    ["kkpOutToSelf", "transfer", "ถอนเงินออม"],
  ])("อีเมลตัวอย่าง %s", async (name, type, category) => {
    const { mail, answer } = mails[name] as typeof mails.scbIn;
    const reading = await interpretMail(mail, async () => answer, mails.OWNER);
    expect(classifyMail(reading as MailTransaction, ACCOUNTS)).toEqual({
      type,
      category,
    });
  });
});
