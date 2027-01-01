import { parseDatabaseUrl } from "../lib/db/client";
import { parseOwnAccounts, type OwnAccount } from "../lib/mail/accounts";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) fail(`ยังไม่ได้ใส่ ${name} ในไฟล์ .env (ดูวิธีใน README.md)`);
  return value;
}

function discordId(name: string): string {
  const value = required(name);
  if (!/^\d{17,20}$/.test(value))
    fail(`${name} ต้องเป็นตัวเลข ID ของ Discord 17-20 หลัก`);
  return value;
}

function databaseUrl(): string {
  const value = required("DATABASE_URL");
  try {
    parseDatabaseUrl(value);
  } catch (error) {
    fail((error as Error).message);
  }
  return value;
}

function ownerNames(): string[] {
  const names = required("OWNER_NAMES")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  // ถ้าชื่อไม่ใช่ของเจ้าของ ทุกสลิปจะกลายเป็น "รอระบุประเภท"
  if (names.length === 0 || names.includes("Somchai Jaidee"))
    fail("OWNER_NAMES ยังไม่ใช่ชื่อจริงของคุณ แก้ในไฟล์ .env ก่อน");
  return names;
}

function ownAccounts(): OwnAccount[] {
  try {
    return parseOwnAccounts(process.env.OWN_ACCOUNTS ?? "");
  } catch (error) {
    fail((error as Error).message);
  }
}

export function loadConfig() {
  return {
    databaseUrl: databaseUrl(),
    token: required("DISCORD_TOKEN"),
    ownerId: discordId("DISCORD_OWNER_ID"),
    guildId: discordId("DISCORD_GUILD_ID"),
    channelId: discordId("DISCORD_CHANNEL_ID"),
    /** ไม่ใส่ก็ได้ บอทจะไม่ส่งสรุป */
    summaryChannelId: process.env.DISCORD_SUMMARY_CHANNEL_ID?.trim()
      ? discordId("DISCORD_SUMMARY_CHANNEL_ID")
      : undefined,
    /** ไม่ใส่ก็ได้ บอทจะไม่อ่านอีเมลธนาคาร */
    mailWebhookId: process.env.MAIL_WEBHOOK_ID?.trim()
      ? discordId("MAIL_WEBHOOK_ID")
      : undefined,
    geminiKey: required("GEMINI_API_KEY"),
    model: process.env.SLIP_MODEL?.trim(),
    ownerNames: ownerNames(),
    /** ไม่ใส่ก็ได้ ใช้แยกการโอนหาตัวเองในอีเมลธนาคาร */
    ownAccounts: ownAccounts(),
  };
}
export type Config = ReturnType<typeof loadConfig>;
