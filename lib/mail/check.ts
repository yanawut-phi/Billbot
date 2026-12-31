import type { Category } from "../categories";
import { bangkokDate, toChristianYear } from "../dates";
import { parseBaht } from "../money";
import { isOwnerName } from "../slips/names";
import { arabicDigits, cleanText, composeThai } from "../text";
import type { BankMail, MailData, MailReader } from "./read";

export type { BankMail } from "./read";
export type Counterparty = {
  /** เลขท้ายที่มองเห็น ไม่เกินสี่ตัว */
  account: string | null;
  name: string | null;
  bank: string | null;
};
export type MailTransaction = {
  kind: "transaction";
  direction: "in" | "out";
  /** ธนาคารของเจ้าของ รู้จากผู้ส่งอีเมล */
  bank: string;
  amountSatang: number;
  occurredAt: Date;
  /** ไม่พบวันหรือเวลาที่ AI ตอบในอีเมล จึงใช้เวลาที่ได้รับหรือต้นวันนั้นแทน */
  timeGuessed: boolean;
  ownAccount: string | null;
  counterparty: Counterparty;
  reference: string | null;
  category: Category;
};
export type MailReading =
  | MailTransaction
  | { kind: "not_transaction" }
  /** reason แสดงให้เจ้าของเห็นได้ ไม่มีเนื้อหาอีเมล */
  | { kind: "unreadable"; reason: string };

/** ถ้าใช้ธนาคารเพิ่ม ให้เพิ่มโดเมนของผู้ส่งที่นี่ */
const BANKS: Record<string, string> = {
  "scb.co.th": "ไทยพาณิชย์",
  "kkpfg.com": "เกียรตินาคินภัทร",
};

function bankOf(from: string): string | null {
  const address = /<([^<>]*)>\s*$/.exec(from)?.[1] ?? from;
  const host = address.trim().toLowerCase().split("@").at(-1)!;
  const known = Object.entries(BANKS).find(
    ([domain]) => host === domain || host.endsWith(`.${domain}`),
  );
  return known?.[1] ?? null;
}

const CURRENCY = /(?:บาท|THB|Baht|฿)/i;
const FOREIGN = "USD|EUR|GBP|JPY|CNY|HKD|SGD|KRW|TWD|AUD|MYR|VND|LAK";
const MONEY =
  /(?<![\d.,]|\d-)(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?(?![.,]?\d)/g;
/** ตัวเลขเงินที่ตามหลังคำเหล่านี้ไม่ใช่ยอดของรายการ */
const NOT_AMOUNT =
  /คงเหลือ|balance|available|ค่าธรรมเนียม|\bfees?\b|\bcharges?\b|วงเงิน|\blimit\b/i;

const LEADING_CURRENCY = new RegExp(`^\\s*${CURRENCY.source}`, "i");
const FOREIGN_AFTER = new RegExp(`^\\s*(?:${FOREIGN})(?![A-Za-z])`);
const FOREIGN_BEFORE = new RegExp(`(?:${FOREIGN}|[$€£¥])\\)?[\\s:-]*$`);
const hasLetters = (text: string) => /\p{L}/u.test(text.replace(CURRENCY, ""));

/**
 * ตัวเลขทุกตัวในอีเมลที่อาจเป็นยอดของรายการ หน่วยเป็นสตางค์
 * ดูป้ายที่อยู่ก่อนตัวเลขแทนทั้งบรรทัด เพราะบางธนาคารพิมพ์หลายช่องติดกันในบรรทัดเดียว
 */
function* amountsIn(text: string): Generator<number> {
  // แบบตาราง ป้ายอยู่บรรทัดบน และอาจต่อท้ายค่าของช่องก่อนหน้า
  let above = "";
  for (const line of text.split("\n")) {
    let end = 0;
    const since = (index?: number) =>
      line.slice(end, index).replace(LEADING_CURRENCY, "");
    for (const match of line.matchAll(MONEY)) {
      const before = since(match.index);
      const label = hasLetters(before) ? before : `${above} ${before}`;
      end = match.index + match[0].length;
      const after = line.slice(end);
      const isMoney =
        match[0].includes(".") ||
        LEADING_CURRENCY.test(after) ||
        /\((?:บาท|THB|Baht)\)[^\p{L}]*$/iu.test(label);
      if (
        isMoney &&
        !FOREIGN_AFTER.test(after) &&
        !FOREIGN_BEFORE.test(label) &&
        !NOT_AMOUNT.test(label)
      )
        yield parseBaht(match[0]) ?? 0;
    }
    if (line.trim()) above = hasLetters(since()) ? since() : line;
  }
}

/** ชื่อเดือนทุกแบบที่ธนาคารใช้: ธ.ค. ธันวาคม Dec December */
const monthNames = (month: number) =>
  ["th-TH", "en-US"].flatMap((locale) =>
    (["short", "long"] as const).map((style) =>
      new Intl.DateTimeFormat(locale, { month: style, timeZone: "UTC" })
        .format(Date.UTC(2026, month - 1, 1))
        .replaceAll(".", "\\."),
    ),
  );

/**
 * ปี ค.ศ. ของวันที่นี้ตามที่พิมพ์ในอีเมล ไม่ใช้ปีที่ AI ตอบตรงๆ เพราะเคยอ่าน 2569 เป็น 2069
 * คำตอบของ AI ใช้แค่เลือกเมื่ออีเมลมีวันเดียวกันหลายปี
 */
function printedYear(
  text: string,
  day: number,
  month: number,
  answered: number | null,
  near: Date,
): number | null {
  // ปีสองหลักต้องไม่ใช่ชั่วโมงของเวลาที่ตามมา เช่น "30 ธ.ค. 09:05"
  const y = "(\\d{4}(?!\\d)|\\d{2}(?![:.]?\\d))";
  const names = `(?:${monthNames(month).join("|")})\\.?`;
  const dd = `0?${day}`;
  const mm = `0?${month}`;
  const years = new Set(
    [
      `${dd}\\s*[/.-]\\s*${mm}\\s*[/.-]\\s*${y}`,
      `${dd}\\s*${names},?\\s*${y}`,
      `${names}\\s*${dd},?\\s*${y}`,
      `(\\d{4})-${mm}-${dd}(?!\\d)`,
    ].flatMap((pattern) =>
      Array.from(
        text.matchAll(new RegExp(`(?<!\\d)${pattern}`, "gi")),
        (match) => toChristianYear(Number(match[1]), near),
      ),
    ),
  );
  if (answered !== null) {
    const year = toChristianYear(answered, near);
    if (years.has(year)) return year;
  }
  const [only] = years;
  return years.size === 1 && Math.abs(only! - near.getUTCFullYear()) <= 1
    ? only!
    : null;
}

const hasTime = (text: string, hour: number, minute: number) =>
  new RegExp(
    `(?<![\\d:.])0?${hour}[:.]${String(minute).padStart(2, "0")}(?!\\d)`,
  ).test(text);

/** วันเวลาที่ทั้ง AI ตอบและพิมพ์อยู่ในอีเมล */
function transactionTime(
  text: string,
  { day, month, year, hour, minute }: MailData,
  receivedAt: Date,
): Pick<MailTransaction, "occurredAt" | "timeGuessed"> {
  const printed =
    day !== null && month !== null
      ? printedYear(text, day, month, year, receivedAt)
      : null;
  if (day !== null && month !== null && printed !== null) {
    const time =
      hour !== null && minute !== null && hasTime(text, hour, minute)
        ? { hour, minute }
        : null;
    const date = bangkokDate(
      { day, month, year: printed, ...(time ?? { hour: 0, minute: 0 }) },
      receivedAt,
    );
    if (date) return { occurredAt: date, timeGuessed: time === null };
  }
  return { occurredAt: receivedAt, timeGuessed: true };
}

const squash = (text: string) => text.replace(/\s+/g, "").toLowerCase();

/** ข้อความที่ AI คัดลอกมา ใช้ได้เฉพาะเมื่อมีอยู่ในอีเมลจริง */
function quoted(text: string, value: string | null, max: number) {
  const cleaned = cleanText(value, max);
  return cleaned && squash(text).includes(squash(arabicDigits(cleaned)))
    ? cleaned
    : null;
}

function accountTail(text: string, value: string | null): string | null {
  const digits = arabicDigits(value ?? "").replace(/\D/g, "");
  return digits.length >= 3 && text.replace(/[\s-]/g, "").includes(digits)
    ? digits.slice(-4)
    : null;
}

/** ชื่อที่ใช้แสดงกับแบบที่ธนาคารพิมพ์ ชื่อต้องตรงกับที่ใช้ใน BANKS */
const BANK_NAMES: [string, RegExp][] = [
  ["ไทยพาณิชย์", /\bSCB\b|ไทยพาณิชย์/i],
  ["เกียรตินาคินภัทร", /\bKKP\b|เกียรตินาคิน|Kiatnakin/i],
  ["กสิกรไทย", /\bKBANK\b|กสิกร|Kasikorn/i],
  ["กรุงไทย", /\bKTB\b|กรุงไทย|Krungthai/i],
  ["กรุงเทพ", /\bBBL\b|กรุงเทพ(?!ม|ฯ)|Bangkok Bank/i],
  ["กรุงศรี", /\bBAY\b|กรุงศรี|Krungsri/i],
  ["ทีทีบี", /\bTTB\b|ทีทีบี|ทหารไทยธนชาต/i],
  ["ออมสิน", /\bGSB\b|ออมสิน/i],
];

/**
 * ธนาคารของอีกฝ่ายตามที่พิมพ์ในอีเมล AI เคยตอบธนาคารที่ส่งอีเมลมาแทนเมื่อไม่มีบอกไว้
 * ชื่อธนาคารผู้ส่งอยู่ในทุกฉบับ จึงนับเฉพาะเมื่ออยู่บรรทัดเดียวกับเลขบัญชีของอีกฝ่าย
 */
function counterpartyBank(
  text: string,
  value: string | null,
  account: string | null,
  ownBank: string,
): string | null {
  const [name, printed] =
    BANK_NAMES.find(([, pattern]) => pattern.test(value ?? "")) ?? [];
  if (!name || !printed) return quoted(text, value, 100);
  const where =
    name === ownBank
      ? text
          .split("\n")
          .filter((line) => account && accountTail(line, account))
          .join("\n")
      : text;
  return printed.test(where) ? name : null;
}

/** นาฬิกาของธนาคารกับของ Google ต่างกันได้เล็กน้อย */
const CLOCK_SKEW_MS = 10 * 60_000;
const INCOMING = /(?:คุณ|ท่าน)ได้รับเงิน|รับเงินเข้าบัญชี|receiving funds/i;
/** เลขบัญชีที่ธนาคารปิดไว้ เช่น xxxxxx1234 X5678 xxx-x-x1234-5 โฆษณาไม่มี */
const MASKED_ACCOUNT = /(?<![a-z])[x*•][-x*•]*\d{3}/i;
const FAILED = /ไม่สำเร็จ|unsuccessful|failed/i;
const FAILED_MARK = /\((?:ไม่สำเร็จ|unsuccessful|failed)\)/i;

const unreadable = (reason: string): MailReading => ({
  kind: "unreadable",
  reason,
});

/** ให้ AI อ่านอีเมล แล้วเทียบคำตอบกับข้อความจริง ถ้ายอดหรือทิศทางยืนยันไม่ได้จะไม่คืนเป็นรายการ */
export async function interpretMail(
  mail: BankMail,
  read: MailReader,
  ownerNames: string[],
): Promise<MailReading> {
  const bank = bankOf(mail.from);
  if (!bank) return unreadable("ไม่รู้จักผู้ส่งอีเมลนี้");
  const data = await read(mail);

  const text = arabicDigits(
    composeThai(`${mail.subject}\n${mail.text}`)
      .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
      .replace(/\r\n?/g, "\n"),
  );
  const failed =
    FAILED.test(composeThai(mail.subject)) || FAILED_MARK.test(text);
  const incoming = !failed && INCOMING.test(text);
  const amounts = [...amountsIn(text)];
  if (!data.is_transaction) {
    // AI เคยมองข้ามการโอนหาตัวเอง ถ้าเชื่อทันทีรายการจะหายโดยเจ้าของไม่รู้
    const looksLikeOne =
      incoming ||
      (!failed && amounts.some(Boolean) && MASKED_ACCOUNT.test(text));
    return looksLikeOne
      ? unreadable("ดูเหมือนแจ้งเงินเข้าหรือออก แต่ AI ตอบว่าไม่ใช่รายการ")
      : { kind: "not_transaction" };
  }
  if (failed)
    return unreadable("อีเมลบอกว่ารายการไม่สำเร็จ แต่ AI ตอบว่าสำเร็จ");
  if (data.several) return unreadable("อีเมลนี้มีหลายรายการ");
  if (!data.direction) return unreadable("ไม่รู้ว่าเงินเข้าหรือออก");
  if (incoming && data.direction === "out")
    return unreadable("อีเมลบอกว่าเป็นเงินเข้า แต่ AI ตอบว่าเงินออก");

  const amountSatang = parseBaht(data.amount?.replace(/^\s*[-+−]/, "") ?? "");
  if (!amountSatang || !amounts.includes(amountSatang))
    return unreadable("ไม่พบยอดที่ AI ตอบในอีเมล");

  const time = transactionTime(text, data, mail.receivedAt);
  if (time.occurredAt.getTime() > mail.receivedAt.getTime() + CLOCK_SKEW_MS)
    return unreadable("เวลาทำรายการยังมาไม่ถึง อาจเป็นรายการตั้งล่วงหน้า");

  const ownAccount = accountTail(text, data.own_account);
  const other = accountTail(text, data.counterparty.account);
  const account = other === ownAccount ? null : other;
  const printedName = quoted(text, data.counterparty.name, 200);
  // อีเมลเงินเข้าของบางธนาคารมีแต่ชื่อเจ้าของ ถ้าไม่มีเลขบัญชีของอีกฝ่ายจึงไม่ใช่หลักฐานว่าโอนหาตัวเอง
  const name =
    !account && isOwnerName(printedName, ownerNames) ? null : printedName;
  return {
    kind: "transaction",
    direction: data.direction,
    bank,
    amountSatang,
    ...time,
    ownAccount,
    counterparty: {
      account,
      name,
      bank:
        account || name
          ? counterpartyBank(text, data.counterparty.bank, account, bank)
          : null,
    },
    reference: quoted(text, data.reference, 100),
    category: data.category,
  };
}
