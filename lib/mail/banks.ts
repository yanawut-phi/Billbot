/** ถ้าใช้ธนาคารเพิ่ม ให้เพิ่มโดเมนของผู้ส่งที่นี่ */
const BANKS: Record<string, string> = {
  "scb.co.th": "ไทยพาณิชย์",
  "kkpfg.com": "เกียรตินาคินภัทร",
};

/** ธนาคารเจ้าของอีเมลฉบับนี้ ดูจากผู้ส่ง */
export function bankOf(from: string): string | null {
  const address = /<([^<>]*)>\s*$/.exec(from)?.[1] ?? from;
  const host = address.trim().toLowerCase().split("@").at(-1)!;
  const known = Object.entries(BANKS).find(
    ([domain]) => host === domain || host.endsWith(`.${domain}`),
  );
  return known?.[1] ?? null;
}

/** ชื่อที่ใช้แสดงกับแบบที่ธนาคารพิมพ์ ชื่อต้องตรงกับที่ใช้ใน BANKS */
export const BANK_NAMES: [string, RegExp][] = [
  ["ไทยพาณิชย์", /\bSCB\b|ไทยพาณิชย์/i],
  ["เกียรตินาคินภัทร", /\bKKP\b|เกียรตินาคิน|Kiatnakin/i],
  ["กสิกรไทย", /\bKBANK\b|กสิกร|Kasikorn/i],
  ["กรุงไทย", /\bKTB\b|กรุงไทย|Krungthai/i],
  ["กรุงเทพ", /\bBBL\b|กรุงเทพ(?!ม|ฯ)|Bangkok Bank/i],
  ["กรุงศรี", /\bBAY\b|กรุงศรี|Krungsri/i],
  ["ทีทีบี", /\bTTB\b|ทีทีบี|ทหารไทยธนชาต/i],
  ["ออมสิน", /\bGSB\b|ออมสิน/i],
];

/** ชื่อเดียวกันไม่ว่าจะเขียนเต็มหรือย่อ เป็น null ถ้าไม่ใช่ธนาคารที่รู้จัก */
export const knownBank = (text: string | null): string | null =>
  BANK_NAMES.find(([, pattern]) => pattern.test(text ?? ""))?.[0] ?? null;
