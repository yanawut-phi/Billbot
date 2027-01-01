import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadConfig } from "../bot/config";

const ID = "100000000000000001";
let lines: string[];
beforeEach(() => {
  lines = [];
  vi.spyOn(console, "error").mockImplementation(
    (...args) => void lines.push(args.join(" ")),
  );
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("exit");
  });
  for (const [name, value] of Object.entries({
    DATABASE_URL: "postgresql://user:pass@localhost/db",
    DISCORD_TOKEN: "token",
    DISCORD_OWNER_ID: ID,
    DISCORD_GUILD_ID: ID,
    DISCORD_CHANNEL_ID: ID,
    GEMINI_API_KEY: "key",
    OWNER_NAMES: "สมชาย จริงใจ",
  }))
    vi.stubEnv(name, value);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([undefined, "", "  "])(
  "ห้องสรุปเป็นค่าที่ไม่ใส่ก็ได้ (%j)",
  (value) => {
    vi.stubEnv("DISCORD_SUMMARY_CHANNEL_ID", value);
    expect(loadConfig().summaryChannelId).toBeUndefined();
  },
);
it("ใส่ห้องสรุปแล้วใช้ค่านั้น", () => {
  vi.stubEnv("DISCORD_SUMMARY_CHANNEL_ID", "100000000000000009");
  expect(loadConfig().summaryChannelId).toBe("100000000000000009");
});
it("ใส่ชื่อห้องแทน ID บอกว่าช่องไหนผิด", () => {
  vi.stubEnv("DISCORD_SUMMARY_CHANNEL_ID", "#summary");
  expect(() => loadConfig()).toThrow("exit");
  expect(lines.join("\n")).toContain("DISCORD_SUMMARY_CHANNEL_ID");
});

it.each([undefined, "", "  "])(
  "webhook ของอีเมลเป็นค่าที่ไม่ใส่ก็ได้ (%j)",
  (value) => {
    vi.stubEnv("MAIL_WEBHOOK_ID", value);
    expect(loadConfig().mailWebhookId).toBeUndefined();
  },
);
it("ใส่ id ของ webhook แล้วใช้ค่านั้น", () => {
  vi.stubEnv("MAIL_WEBHOOK_ID", ID);
  expect(loadConfig().mailWebhookId).toBe(ID);
});
it("ใส่ลิงก์ webhook ทั้งลิงก์ บอทไม่เปิดและไม่พิมพ์ลิงก์ลง log", () => {
  vi.stubEnv(
    "MAIL_WEBHOOK_ID",
    `https://discord.com/api/webhooks/${ID}/secret-part`,
  );
  expect(() => loadConfig()).toThrow("exit");
  expect(lines.join("\n")).toContain("MAIL_WEBHOOK_ID");
  expect(lines.join("\n")).not.toContain("secret-part");
});

it.each([undefined, "", "  "])(
  "บัญชีของเจ้าของเป็นค่าที่ไม่ใส่ก็ได้ (%j)",
  (value) => {
    vi.stubEnv("OWN_ACCOUNTS", value);
    expect(loadConfig().ownAccounts).toEqual([]);
  },
);
it("ใส่บัญชีของเจ้าของแล้วรู้ว่าเป็นบัญชีแบบไหน", () => {
  vi.stubEnv("OWN_ACCOUNTS", "KKP/5678:ออม");
  expect(loadConfig().ownAccounts).toEqual([
    { bank: "เกียรตินาคินภัทร", tail: "5678", kind: "saving" },
  ]);
});
it("ใส่บัญชีผิดรูปแบบ บอทไม่เปิดและไม่พิมพ์เลขบัญชีลง log", () => {
  vi.stubEnv("OWN_ACCOUNTS", "KKP/0001115678:ออม");
  expect(() => loadConfig()).toThrow("exit");
  expect(lines.join("\n")).toContain("OWN_ACCOUNTS");
  expect(lines.join("\n")).not.toContain("0001115678");
});
