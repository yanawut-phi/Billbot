import { globSync } from "node:fs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createSession, SESSION_COOKIE, SESSION_SECONDS } from "../../lib/auth";
import { dayKey } from "../../lib/dates";
import {
  bankMails,
  botState,
  budgets,
  transactions,
} from "../../lib/db/schema";
import { formatPeriod, shiftPeriod } from "../../lib/periods";
import { LAST_SUMMARY } from "../../lib/state";
import { PASSWORD, SECRET, startWeb } from "./server";

/** หาจากไฟล์จริง หน้าใหม่จึงถูกตรวจเองโดยไม่ต้องมาเพิ่มในรายการ */
const ROUTES = globSync("app/**/{page.tsx,page.ts,route.ts,route.tsx}")
  .map((file) => file.replaceAll("\\", "/"))
  .map(
    (file) =>
      file
        .replace(/^app/, "")
        .replace(/\/[^/]+$/, "")
        .replace(/\/\([^)]+\)/g, "")
        .replace(/\[[^\]]+\]/g, "1") || "/",
  );
const PUBLIC = ["/login"];
const PRIVATE = ROUTES.filter((route) => !PUBLIC.includes(route));

const MARKER = "ร้านลับเฉพาะเจ้าของ";
let web: Awaited<ReturnType<typeof startWeb>>;

beforeAll(async () => {
  vi.stubEnv("WEB_PASSWORD", PASSWORD);
  vi.stubEnv("SESSION_SECRET", SECRET);
  web = await startWeb();
  const row = {
    type: "expense" as const,
    amountSatang: 6500,
    occurredAt: new Date(),
    category: "อาหาร",
  };
  await web.db.insert(transactions).values([
    { ...row, receiverName: MARKER, dedupeKey: "1" },
    {
      ...row,
      receiverName: "<img src=x onerror=alert(1)>",
      messageUrl: "javascript:alert(1)",
      dedupeKey: "2",
    },
    {
      ...row,
      receiverName: "ร้านมีลิงก์",
      messageUrl: "https://discord.com/channels/1/2/3",
      dedupeKey: "3",
    },
  ]);
  // เดือนที่จ่ายเกินจนต้องใช้เงินออม อยู่คนละปีกับรายการอื่น
  const past = (
    day: number,
    type: "income" | "expense" | "transfer",
    baht: number,
    category: string,
    note: string | null = null,
  ) => ({
    type,
    amountSatang: baht * 100,
    occurredAt: new Date(`2021-03-${String(day).padStart(2, "0")}T05:00:00Z`),
    category,
    note,
    dedupeKey: note ? `manual:${day}` : `past:${day}`,
  });
  await web.db.insert(transactions).values([
    past(1, "income", 20000, "เงินเดือนและรายได้", "เงินเดือนมีนาคม"),
    past(2, "transfer", 8000, "เงินออม"),
    past(20, "expense", 15000, "ช้อปปิ้ง"),
    past(25, "transfer", 1234, "ถอนเงินออม"),
    past(26, "expense", 1234, "อาหาร"),
    {
      ...past(1, "expense", 40, "อาหาร"),
      occurredAt: new Date("2022-06-01T05:00:00Z"),
      dedupeKey: "manual:cash",
    },
    // 1,160 จากงบ 4,000 ถ้าหารก่อนคูณจะได้ 28.99
    {
      ...past(1, "expense", 1160, "เดินทาง"),
      occurredAt: new Date("2022-08-01T05:00:00Z"),
      dedupeKey: "past:travel",
    },
  ]);
  // จ่ายและรับตรงที่บัญชีออม รู้จากอีเมลธนาคารที่คู่กัน
  for (const [id, type, direction, baht] of [
    ["00000000-0000-4000-8000-000000000001", "expense", "out", 500],
    ["00000000-0000-4000-8000-000000000002", "income", "in", 12],
  ] as const) {
    const tx = {
      ...past(1, type, baht, "อื่นๆ"),
      occurredAt: new Date("2022-10-01T05:00:00Z"),
      dedupeKey: `mail:${id}`,
    };
    await web.db.insert(transactions).values({ id, ...tx });
    await web.db.insert(bankMails).values({
      mailId: id,
      outcome: "saved",
      transactionId: id,
      direction,
      amountSatang: tx.amountSatang,
      occurredAt: tx.occurredAt,
      ownKind: "saving",
    });
  }
  await web.db.insert(budgets).values([
    { category: "อาหาร", limitSatang: 2000_00 },
    { category: "ช้อปปิ้ง", limitSatang: 10000_00 },
    { category: "เดินทาง", limitSatang: 4000_00 },
  ]);
});
afterAll(() => web?.stop());

const cookie = (value: string) => ({
  headers: { cookie: `${SESSION_COOKIE}=${value}` },
});
const page = async (path: string) => {
  const response = await web.get(path, cookie(createSession()));
  return { status: response.status, html: await response.text() };
};

describe("ต้องล็อกอินก่อนเห็นข้อมูล", () => {
  it("หาหน้าเว็บเจอ", () => {
    expect(PRIVATE).toEqual(expect.arrayContaining(["/", "/transactions"]));
  });
  it.each(PRIVATE)("%s", async (route) => {
    const expired = createSession(Date.now() - (SESSION_SECONDS + 60) * 1000);
    const [, signature] = createSession().split(".");
    const attempts: Record<string, RequestInit> = {
      ไม่มีคุกกี้: {},
      ลายเซ็นปลอม: cookie("9999999999999.AAAA"),
      ต่ออายุเอง: cookie(`9999999999999.${signature}`),
      หมดอายุ: cookie(expired),
    };
    for (const [name, init] of Object.entries(attempts)) {
      const response = await web.get(route, init);
      expect(await response.text(), name).not.toContain(MARKER);
      expect(response.status, name).toBe(307);
      expect(response.headers.get("location"), name).toMatch(/\/login$/);
    }
    expect((await page(route)).html).toContain(MARKER);
  });
  // เวลากดลิงก์ในเว็บ Next ขอเฉพาะข้อมูลของหน้าด้วย header นี้ ไม่ได้ขอ HTML
  it.each(PRIVATE)("%s แบบขอเฉพาะข้อมูลหน้า", async (route) => {
    const data = async (init: Record<string, string>) =>
      (
        await web.get(`${route}?_rsc`, { headers: { rsc: "1", ...init } })
      ).text();
    expect(await data({})).not.toContain(MARKER);
    expect(await data(cookie(createSession()).headers)).toContain(MARKER);
  });
});

describe("ล็อกอิน", () => {
  /** ส่งฟอร์มแบบเดียวกับเบราว์เซอร์ที่ปิด JavaScript */
  async function login(password: string, ip: string, origin?: string) {
    const html = await (await web.get("/login")).text();
    const body = new FormData();
    for (const [input] of html.matchAll(/<input[^>]+type="hidden"[^>]*>/g)) {
      const attribute = (key: string) =>
        new RegExp(` ${key}="([^"]*)"`)
          .exec(input)?.[1]
          ?.replaceAll("&quot;", '"')
          .replaceAll("&amp;", "&") ?? "";
      body.append(attribute("name"), attribute("value"));
    }
    body.append("password", password);
    const response = await web.get("/login", {
      method: "POST",
      body,
      headers: { "x-forwarded-for": ip, ...(origin && { origin }) },
    });
    return {
      status: response.status,
      setCookie: response.headers.get("set-cookie"),
      location: response.headers.get("location"),
      html: await response.text(),
    };
  }

  it("รหัสถูก ได้คุกกี้ที่ใช้เข้าได้และ JavaScript อ่านไม่ได้", async () => {
    const r = await login(PASSWORD, "10.0.0.1");
    expect(r.status).toBe(303);
    expect(r.location).toMatch(/\/$/);
    expect(r.setCookie).toMatch(/HttpOnly/i);
    expect(r.setCookie).toMatch(/Secure/i);
    expect(r.setCookie).toMatch(/SameSite=lax/i);
    const value = r.setCookie!.split(";")[0]!.split("=")[1]!;
    expect((await web.get("/", cookie(value))).status).toBe(200);
  });
  it("รหัสผิดไม่ได้คุกกี้ และผิดครบ 8 ครั้งแล้วรหัสถูกก็ยังเข้าไม่ได้", async () => {
    for (let i = 0; i < 8; i++) {
      const r = await login("wrong-password", "10.0.0.2");
      expect(r.setCookie).toBeNull();
      expect(r.html).toContain("รหัสผ่านไม่ถูกต้อง");
    }
    const blocked = await login(PASSWORD, "10.0.0.2");
    expect(blocked.setCookie).toBeNull();
    expect(blocked.html).toContain("รอ 15 นาที");
  });
  it("เว็บอื่นส่งฟอร์มล็อกอินมาแทนไม่ได้", async () => {
    const r = await login(PASSWORD, "10.0.0.3", "https://evil.example");
    expect(r.setCookie).toBeNull();
  });
});

describe("ภาพรวม", () => {
  const today = dayKey(new Date());
  it.each([
    ["วัน", today, `/?period=${today}`],
    ["เดือน", today.slice(0, 7), `/?period=${today.slice(0, 7)}`],
    ["ปี", today.slice(0, 4), `/?period=${today.slice(0, 4)}`],
    ["ลิงก์เดือนแบบเดิม", today.slice(0, 7), `/?month=${today.slice(0, 7)}`],
    ["ค่าเริ่มต้นเป็นเดือนนี้", today.slice(0, 7), "/"],
  ])("%s", async (_, key, path) => {
    const { status, html } = await page(path);
    expect(status).toBe(200);
    expect(html).toContain(`<h1>${formatPeriod(key)}</h1>`);
    // สามรายการ รายการละ 65 บาท
    expect(html).toContain("195.00");
    expect(html).toContain(MARKER);
  });
  const card = (html: string, label: string) =>
    new RegExp(`<dt>(?:<a[^>]*>)?${label}(?:</a>)?</dt><dd>([^<]*)</dd>`).exec(
      html,
    )?.[1];
  it("จ่ายและรับตรงที่บัญชีออม เปลี่ยนเฉพาะเงินออม และบอกว่าเท่าไร", async () => {
    const before = (await page("/?period=2022-09")).html;
    const after = (await page("/?period=2022-10")).html;
    expect(card(before, "เงินออม")).toBe("2,566.00");
    expect(card(after, "เงินออม")).toBe("2,078.00");
    expect(card(after, "คงเหลือ")).toBe(card(before, "คงเหลือ"));
    expect(card(after, "รายจ่าย")).toBe("500.00");
    expect(card(after, "รายรับ")).toBe("12.00");
    expect(after).toContain("จ่ายตรงจากเงินออม 500.00 บาท");
    expect(after).toContain("รับตรงเข้าเงินออม 12.00 บาท");
    expect(after).not.toContain("ดึงจากเงินออม");
    expect(before).not.toContain("ตรงจากเงินออม");
  });
  it("จ่ายเกินแล้วบอกว่าดึงจากเงินออมเท่าไร ยอดสองก้อนไม่นับซ้ำ", async () => {
    // 20 มี.ค. ขาด 3,000 จึงดึงมา แล้ววันที่ 25-26 ถอนเองมาใช้อีก 1,234
    const month = (await page("/?period=2021-03")).html;
    expect(card(month, "คงเหลือ")).toBe("0.00");
    expect(card(month, "เงินออม")).toBe("3,766.00");
    expect(month).toContain("ดึงจากเงินออม 3,000.00 บาท");
    const before = (await page("/?period=2021-03-19")).html;
    expect(card(before, "คงเหลือ")).toBe("12,000.00");
    expect(card(before, "เงินออม")).toBe("8,000.00");
    expect(before).not.toContain("ดึงจากเงินออม");
    // เดือนถัดไปที่ไม่มีรายการยังเห็นยอดที่ยกมา
    expect(card((await page("/?period=2021-04")).html, "เงินออม")).toBe(
      "3,766.00",
    );
  });
  it("แสดงงบของทั้งเดือน ดูรายวันนับถึงวันนั้น ส่วนรายปีไม่มี", async () => {
    const month = (await page("/?period=2021-03")).html;
    expect(month).toContain("งบเดือนมีนาคม 2564");
    expect(month).toContain("เกิน 5,000.00");
    expect(month).toContain("เหลือ 766.00");
    expect(month).toContain("เทียบกับงบที่ตั้งไว้ตอนนี้");
    const day = (await page("/?period=2021-03-19")).html;
    expect(day).toContain("งบเดือนมีนาคม 2564");
    expect(day).toContain("เหลือ 10,000.00");
    expect(day).not.toContain("เกิน 5,000.00");
    expect((await page("/?period=2021")).html).not.toContain("งบเดือน");
    expect((await page("/")).html).not.toContain("งบที่ตั้งไว้ตอนนี้");
  });
  it("เปอร์เซ็นต์ของงบตรงกับใน Discord", async () => {
    const { html } = await page("/?period=2022-08");
    expect(html).toContain("1,160.00 จาก 4,000.00 (29%)");
  });
  it("รายการที่พิมพ์เองแสดงโน้ตเป็นชื่อ และแยกการถอนออกจากการออม", async () => {
    const { html } = await page("/transactions?period=2021-03");
    expect(html).toContain("<strong>เงินเดือนมีนาคม</strong>");
    expect(html).not.toContain("ไม่ทราบผู้โอน");
    // หลัง </main> คือข้อมูลของ React ซึ่งมีตัวเลือกในตัวกรองอยู่ด้วย
    const list = html.slice(
      html.indexOf('class="ledger"'),
      html.indexOf("</main>"),
    );
    expect(list).toContain("ช้อปปิ้ง");
    expect(list).toContain("ถอนเงินออม");
    expect(list).not.toContain("โอนระหว่างบัญชีตัวเอง");
  });
  it("รายจ่ายที่พิมพ์เองโดยไม่ใส่โน้ต ไม่บอกว่าไม่ทราบผู้รับ", async () => {
    const { html } = await page("/transactions?period=2022-06");
    expect(html).toContain("<strong>บันทึกเอง</strong>");
    expect(html).toContain("40.00");
    expect(html).not.toContain("ไม่ทราบผู้รับ");
  });
  it("ช่วงที่ไม่มีรายการบอกวิธีเริ่ม ไม่ใช่หน้าว่าง", async () => {
    const { html } = await page("/?period=2020-01");
    expect(html).not.toContain(MARKER);
    expect(html).toContain("ส่งรูปสลิปในห้อง Discord");
  });
  describe("บอกเมื่อบอทเงียบ", () => {
    const SILENT = "บอทไม่ได้ส่งสรุป";
    const sentUntil = (key: string) =>
      web.db
        .insert(botState)
        .values({ key: LAST_SUMMARY, value: key })
        .onConflictDoUpdate({ target: botState.key, set: { value: key } });
    it("ไม่เคยตั้งห้องสรุป หรือยังส่งตามปกติ ไม่เตือน", async () => {
      expect((await page("/")).html).not.toContain(SILENT);
      await sentUntil(shiftPeriod(today, -1));
      expect((await page("/")).html).not.toContain(SILENT);
    });
    it("ขาดไปสองคืน เตือนพร้อมวันสุดท้ายที่ส่ง ไม่ว่าดูช่วงไหน", async () => {
      const last = shiftPeriod(today, -3);
      await sentUntil(last);
      for (const path of ["/", "/?period=2021"]) {
        const { html } = await page(path);
        expect(html).toContain(SILENT);
        expect(html).toContain(formatPeriod(last));
      }
    });
    it("อ่านสถานะของบอทไม่ได้ ยอดยังแสดงตามปกติ", async () => {
      await web.db.execute(sql`alter table bot_state rename to hidden`);
      try {
        const { status, html } = await page("/");
        expect(status).toBe(200);
        expect(html).toContain(MARKER);
        expect(html).not.toContain(SILENT);
      } finally {
        await web.db.execute(sql`alter table hidden rename to bot_state`);
      }
    });
  });
  it("หน้ารายการกรองตามวันและปีได้", async () => {
    expect((await page(`/transactions?period=${today}`)).html).toContain(
      MARKER,
    );
    expect((await page("/transactions?period=2020")).html).not.toContain(
      MARKER,
    );
  });
});

describe("ค่าแปลกและความผิดพลาด", () => {
  it.each([
    "/?month=2026-13",
    "/?month=a&month=b",
    "/?month=%00",
    "/?period=2026-02-30",
    "/?period=2026&period=2025",
    "/?period=2000",
    "/?period=2099-12-31",
    "/transactions?period=2099-12-31",
    "/transactions?period=2026-1",
    "/transactions?q=%00",
    "/transactions?q=%25_%5C",
    `/transactions?q=${encodeURIComponent("😀".repeat(300))}`,
    "/transactions?type=x&category=%27%3B--&month=9999-99",
    "/transactions?__proto__=1&q[]=1",
  ])("%s", async (path) => expect((await page(path)).status).toBe(200));

  it("ชื่อที่เป็น HTML แสดงเป็นข้อความ และเปิดได้เฉพาะลิงก์ของ Discord", async () => {
    const { html } = await page("/transactions");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="https://discord.com/channels/1/2/3"');
  });
  it("ห้ามฝังในเว็บอื่นและห้ามเครื่องมือค้นหาเก็บ", async () => {
    const { headers } = await web.get("/login");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("x-robots-tag")).toContain("noindex");
    expect(headers.get("x-powered-by")).toBeNull();
  });
  it("ฐานข้อมูลล่มไม่บอกรายละเอียดภายใน และกลับมาใช้ได้เอง", async () => {
    await web.dbDown();
    const down = await page("/");
    await web.dbUp();
    expect(down.status).toBe(500);
    expect(down.html).not.toMatch(/ECONNREFUSED|postgres:|select /i);
    expect((await page("/")).html).toContain(MARKER);
  });
});
