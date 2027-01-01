import type { BankMail } from "./read";

/**
 * แยกไฟล์ที่ scripts/gmail/Code.gs ส่งเข้าห้อง หัวเป็น "ชื่อ: ค่า" จนถึงบรรทัดว่างแรก ที่เหลือคือเนื้ออีเมล
 * คืน null ถ้าหัวไม่ครบ
 */
export function parseMailFile(
  content: string,
): (BankMail & { id: string }) | null {
  const lines = content
    .replace(/^\ufeff/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n");
  const blank = lines.indexOf("");
  const end = blank < 0 ? lines.length : blank;
  const headers = new Map<string, string>();
  for (const line of lines.slice(0, end)) {
    const [, name, value] = /^(\w+):(.*)$/.exec(line) ?? [];
    // ถ้าชื่อซ้ำใช้บรรทัดแรก บรรทัดหลังๆ อาจหลุดมาจากหัวข้ออีเมล
    if (name && !headers.has(name)) headers.set(name, value!.trim());
  }
  const id = headers.get("id") ?? "";
  const from = headers.get("from");
  const received = headers.get("received") ?? "";
  const receivedAt = new Date(received);
  // ปีที่ไม่ใช่สี่หลัก เช่น +010000 ฐานข้อมูลไม่รับ แล้วบอทจะวนอ่านข้อความนี้ไม่จบ
  if (
    !/^\w{1,64}$/.test(id) ||
    !from ||
    !/^\d{4}-/.test(received) ||
    isNaN(receivedAt.getTime())
  )
    return null;
  return {
    id,
    from,
    receivedAt,
    subject: headers.get("subject") ?? "",
    text: lines.slice(end + 1).join("\n"),
  };
}
