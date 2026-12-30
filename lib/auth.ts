import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, count, eq, gt, lt } from "drizzle-orm";
import type { Db } from "./db/client";
import { loginFailures } from "./db/schema";

export const SESSION_COOKIE = "slip_session";
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
const MAX_FAILURES = 8;
const WINDOW_MS = 15 * 60 * 1000;

function secrets() {
  const password = process.env.WEB_PASSWORD ?? "";
  const secret = process.env.SESSION_SECRET ?? "";
  if (password.length < 12)
    throw new Error("WEB_PASSWORD ต้องยาวอย่างน้อย 12 ตัวอักษร");
  if (secret.length < 32)
    throw new Error("SESSION_SECRET ต้องยาวอย่างน้อย 32 ตัวอักษร");
  return { password, secret };
}

const digest = (v: string) => createHash("sha256").update(v).digest();
const sameText = (a: string, b: string) =>
  timingSafeEqual(digest(a), digest(b));

/** ลงนามด้วยรหัสผ่านร่วมด้วย เปลี่ยนรหัสผ่านแล้วทุกเครื่องต้องล็อกอินใหม่ */
function sign(expires: string): string {
  const { password, secret } = secrets();
  return createHmac("sha256", `${secret}\n${password}`)
    .update(`session:${expires}`)
    .digest("base64url");
}

export function createSession(now = Date.now()): string {
  const expires = String(now + SESSION_SECONDS * 1000);
  return `${expires}.${sign(expires)}`;
}

export function isValidSession(
  token: string | undefined,
  now = Date.now(),
): boolean {
  const [expires, signature, extra] = token?.split(".") ?? [];
  if (!expires || !signature || extra !== undefined || !/^\d+$/.test(expires))
    return false;
  return sameText(signature, sign(expires)) && Number(expires) > now;
}

export type LoginResult = "ok" | "wrong" | "blocked";

export async function tryLogin(
  db: Db,
  password: string,
  ip: string,
  now = new Date(),
): Promise<LoginResult> {
  const { password: expected, secret } = secrets();
  const ipHash = createHmac("sha256", secret).update(`ip:${ip}`).digest("hex");
  const since = new Date(now.getTime() - WINDOW_MS);
  // จดก่อนแล้วค่อยนับ ถ้านับก่อน คำขอที่ยิงมาพร้อมกันจะเห็นยอดเก่าเหมือนกันหมดและผ่านเพดานไปได้
  const [mine] = await db
    .insert(loginFailures)
    .values({ ipHash, failedAt: now })
    .returning({ id: loginFailures.id });
  const [row] = await db
    .select({ n: count() })
    .from(loginFailures)
    .where(
      and(eq(loginFailures.ipHash, ipHash), gt(loginFailures.failedAt, since)),
    );
  if ((row?.n ?? 0) > MAX_FAILURES) {
    // ลองซ้ำระหว่างถูกพักไม่ต่อเวลาพักออกไป
    await db.delete(loginFailures).where(eq(loginFailures.id, mine!.id));
    return "blocked";
  }
  if (sameText(password, expected)) {
    await db.delete(loginFailures).where(eq(loginFailures.ipHash, ipHash));
    return "ok";
  }
  await db.delete(loginFailures).where(lt(loginFailures.failedAt, since));
  return "wrong";
}
