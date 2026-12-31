import { describe, expect, it, vi } from "vitest";
import { parseSlipQr, readSlipQr, withQr } from "../lib/slips/qr";
import { slip } from "./helpers";
import { slipImage } from "./qr-images";

/** ตัวอย่างสมมติ ธนาคาร 002 เลขอ้างอิง 0002123123121200011 */
const TEXT = "004000060000010103002021900021231231212000115102TH91049C30";
const REFERENCE = "0002123123121200011";

describe("แกะข้อความใน QR ของสลิป", () => {
  it("ได้เลขอ้างอิง ไม่ว่าตัวตรวจจะเป็นตัวพิมพ์เล็กหรือใหญ่", () => {
    expect(parseSlipQr(TEXT)).toBe(REFERENCE);
    expect(parseSlipQr(TEXT.toLowerCase().replace("th", "TH"))).toBe(REFERENCE);
  });
  it.each([
    ["ว่าง", ""],
    ["ลิงก์โฆษณา", "https://example.com/promotion"],
    ["ตัวตรวจไม่ตรง", TEXT.replace("9C30", "9C31")],
    ["เลขเพี้ยนหนึ่งตัว", TEXT.replace("0011", "0012")],
    ["ขาดท้าย", TEXT.slice(0, -1)],
    ["มีส่วนเกินต่อท้าย", `${TEXT}00`],
    ["ความยาวเกินข้อความ", "009900060000019104FFFF"],
    // QR รับเงินพร้อมเพย์ ใช้รูปแบบเดียวกันแต่ไม่ใช่สลิป
    [
      "พร้อมเพย์",
      "00020101021129370016A000000677010111011300668000000005802TH530376463048956",
    ],
    ["อักขระไทย", "ก".repeat(60)],
    [
      "ตัวตรวจถูกแต่เป็น QR ชนิดอื่น",
      "0027000600000201030020206ABC1235102TH9104F23B",
    ],
    [
      "ตัวตรวจถูกแต่ความยาวเลขอ้างอิงเกินจริง",
      "0027000600000101030020299ABC1235102TH91046B67",
    ],
    ["ตัวตรวจถูกแต่ไม่มีเลขอ้างอิง", "0017000600000101030025102TH9104A232"],
  ])("%s ไม่ใช่ QR ของสลิป", (_, text) => {
    expect(parseSlipQr(text)).toBeNull();
  });
});

describe("หา QR ในรูป", () => {
  it.each<[string, Parameters<typeof slipImage>[0]]>([
    ["ภาพหน้าจอ PNG", {}],
    ["JPG ที่บีบมาก", { format: "jpeg", quality: 40, scale: 6 }],
    ["WebP", { format: "webp", scale: 6 }],
    ["QR เล็กในภาพหน้าจอ", { scale: 4 }],
    ["รูปถ่ายใหญ่", { width: 3000, height: 4000, scale: 10, format: "jpeg" }],
    ["รูปย่อ", { width: 540, height: 960, scale: 4 }],
  ])("%s", async (_, options) => {
    expect(await readSlipQr(await slipImage({ qr: "slip", ...options }))).toBe(
      REFERENCE,
    );
  });
  it("ไม่มี QR หรือเป็น QR โฆษณา คืนค่าว่าง", async () => {
    expect(await readSlipQr(await slipImage({}))).toBeNull();
    expect(await readSlipQr(await slipImage({ qr: "ad" }))).toBeNull();
  });
});

describe("รวมกับผลจาก AI", () => {
  const image = {
    data: Buffer.from("ไม่ใช่รูป"),
    mediaType: "image/png" as const,
  };

  it("แนบเลขจาก QR ไปกับข้อมูลสลิป", async () => {
    const data = await slipImage({ qr: "slip" });
    const read = withQr(async () => slip(), vi.fn());
    expect(await read({ ...image, data })).toEqual({
      ...slip(),
      qrReference: REFERENCE,
    });
  });
  it("เปิดรูปหา QR ไม่ได้ ยังใช้ผลจาก AI และบอกใน log", async () => {
    const logError = vi.fn();
    const read = withQr(async () => slip(), logError);
    expect(await read(image)).toEqual({ ...slip(), qrReference: null });
    expect(logError).toHaveBeenCalledTimes(1);
  });
  it("AI อ่านไม่ได้ ยังโยนข้อผิดพลาดเดิมออกไป", async () => {
    const read = withQr(async () => {
      throw new Error("429");
    }, vi.fn());
    await expect(read(image)).rejects.toThrow("429");
  });
});
