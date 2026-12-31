import jsQR from "jsqr";
import sharp from "sharp";
import type { SlipReader } from "./read";

/** CRC-16/CCITT-FALSE ตามมาตรฐาน EMVCo */
function crc16(text: string): string {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, "latin1")) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** แยกข้อความแบบ รหัส 2 หลัก ความยาว 2 หลัก แล้วตามด้วยค่า คืน null ถ้าไม่ลงตัวพอดี */
function parseTags(text: string): Map<string, string> | null {
  const tags = new Map<string, string>();
  for (let at = 0; at < text.length;) {
    const head = /^(\d{2})(\d{2})$/.exec(text.slice(at, at + 4));
    if (!head) return null;
    const end = at + 4 + Number(head[2]);
    if (end > text.length) return null;
    tags.set(head[1]!, text.slice(at + 4, end));
    at = end;
  }
  return tags;
}

/** รูปแบบ QR ตรวจสอบสลิปที่ธนาคารไทยใช้ร่วมกัน */
const SLIP_QR = "000001";

/** เลขอ้างอิงใน QR ของสลิป คืน null ถ้าเป็น QR อื่น เช่น โฆษณาหรือ QR รับเงิน */
export function parseSlipQr(text: string): string | null {
  const tags = parseTags(text);
  if (tags?.get("91")?.toUpperCase() !== crc16(text.slice(0, -4))) return null;
  const slip = parseTags(tags.get("00") ?? "");
  const reference = slip?.get("02") ?? "";
  return slip?.get("00") === SLIP_QR && /^[\x21-\x7e]+$/.test(reference)
    ? reference
    : null;
}

/** ด้านยาวของรูปที่ลองหา QR รูปเล็กเร็วกว่าและมักพอ ถ้าไม่เจอค่อยใช้รูปใหญ่ขึ้น */
const SIDES = [1200, 2400];
/** กันรูปไฟล์เล็กที่ขยายแล้วกินหน่วยความจำจนบอทดับ */
const MAX_PIXELS = 50_000_000;

export async function readSlipQr(image: Buffer): Promise<string | null> {
  for (const side of SIDES) {
    const { data, info } = await sharp(image, {
      limitInputPixels: MAX_PIXELS,
      failOn: "none",
    })
      .rotate()
      .resize(side, side, { fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const found = jsQR(new Uint8ClampedArray(data), info.width, info.height, {
      inversionAttempts: "dontInvert",
    });
    if (found) return parseSlipQr(found.data);
    if (Math.max(info.width, info.height) < side) break;
  }
  return null;
}

/** อ่าน QR ไปพร้อมกับ AI ถ้าหา QR ไม่ได้ยังใช้ผลจาก AI ตามเดิม */
export const withQr =
  (read: SlipReader, logError: (error: unknown) => void): SlipReader =>
  async (image) => {
    const [slip, qrReference] = await Promise.all([
      read(image),
      readSlipQr(image.data).catch((error: unknown) => {
        logError(error);
        return null;
      }),
    ]);
    return { ...slip, qrReference };
  };
