import { describe, expect, it } from "vitest";
import { parseMailFile } from "../lib/mail/file";

const FILE = `id: 18f0c2a9b7d3e415
from: SCB Easy <scbeasynet@scb.co.th>
received: 2026-12-31T05:31:02.000Z
subject: แจ้งผลการโอนเงิน: สำเร็จ

จากบัญชี: xxxxxx1234

id: ไม่ใช่หัว`;

describe("อ่านไฟล์อีเมลที่สคริปต์ส่งมา", () => {
  it("แยกหัวกับเนื้อหา", () => {
    expect(parseMailFile(FILE)).toEqual({
      id: "18f0c2a9b7d3e415",
      from: "SCB Easy <scbeasynet@scb.co.th>",
      receivedAt: new Date("2026-12-31T05:31:02Z"),
      subject: "แจ้งผลการโอนเงิน: สำเร็จ",
      text: "จากบัญชี: xxxxxx1234\n\nid: ไม่ใช่หัว",
    });
  });
  it("ขึ้นบรรทัดแบบ Windows และไม่มีหัวข้อหรือเนื้อหาก็อ่านได้", () => {
    expect(
      parseMailFile(
        "\ufeffid: a1\r\nfrom: a@scb.co.th\r\nreceived: 2026-12-31T05:31:02Z\r\nsubject: \r\n\r\nก\r\nข",
      ),
    ).toMatchObject({ id: "a1", subject: "", text: "ก\nข" });
    expect(
      parseMailFile("id: a1\nfrom: a@b\nreceived: 2026-12-31T05:31:02Z"),
    ).toMatchObject({ subject: "", text: "" });
  });
  it.each([
    ["ไฟล์ว่าง", ""],
    ["ไม่มี id", FILE.replace(/^id.*\n/, "")],
    ["ไม่มีผู้ส่ง", FILE.replace(/from.*\n/, "")],
    ["ไม่มีเวลา", FILE.replace(/received.*\n/, "")],
    ["เวลาผิดรูปแบบ", FILE.replace("2026-12-31T05:31:02.000Z", "เมื่อวาน")],
    ["ปีเกินที่ฐานข้อมูลรับได้", FILE.replace("2026-12-31", "+010000-01-01")],
    ["ปีติดลบ", FILE.replace("2026-12-31", "-000044-03-15")],
    ["id แปลก", FILE.replace("18f0c2a9b7d3e415", "../x y")],
    ["หัวอยู่หลังบรรทัดว่าง", `\n${FILE}`],
  ])("%s ถือว่าไฟล์ไม่ครบ", (_, content) => {
    expect(parseMailFile(content)).toBeNull();
  });
});
