// ลองอ่านสลิปหนึ่งใบโดยไม่บันทึก: npm run slip:test -- samples/slip.jpg
import { readFile } from "node:fs/promises";
import { explainAiError } from "../lib/gemini";
import { sniffImage } from "../lib/slips/image";
import { withQr } from "../lib/slips/qr";
import { createSlipReader } from "../lib/slips/read";

const path = process.argv[2];
const apiKey = process.env.GEMINI_API_KEY;
if (!path || !apiKey) {
  console.error(
    "วิธีใช้: npm run slip:test -- <ไฟล์รูป> (ต้องใส่ GEMINI_API_KEY ใน .env ก่อน)",
  );
  process.exit(1);
}
const data = await readFile(path).catch(() => {
  console.error(
    `เปิดไฟล์ ${path} ไม่ได้ ตรวจว่าวางรูปไว้แล้วและชื่อไฟล์กับนามสกุลตรงกัน (.jpg, .jpeg หรือ .png)`,
  );
  process.exit(1);
});
const mediaType = sniffImage(data);
if (!mediaType) throw new Error("รองรับเฉพาะ JPG, PNG และ WebP");
const read = withQr(
  createSlipReader({ apiKey, model: process.env.SLIP_MODEL?.trim() }),
  (error) => console.error("หา QR ในรูปไม่ได้:", error),
);
try {
  console.log(JSON.stringify(await read({ data, mediaType }), null, 2));
} catch (error) {
  console.error(explainAiError(error) ?? error);
  process.exitCode = 1;
}
