import type { SlipImage } from "./read";

// Gemini จำกัดคำขอละ 20 MB รวม base64 ซึ่งใหญ่ขึ้นราวหนึ่งในสาม
export const MAX_IMAGE_BYTES = 7_000_000;

/** ดูชนิดไฟล์จากเนื้อไฟล์จริง เพราะนามสกุลอาจไม่ตรง */
export function sniffImage(data: Buffer): SlipImage["mediaType"] | null {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])))
    return "image/jpeg";
  if (data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])))
    return "image/png";
  if (
    data.toString("latin1", 0, 4) === "RIFF" &&
    data.toString("latin1", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}
