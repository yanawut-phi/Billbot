import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  createSession,
  isValidSession,
  SESSION_SECONDS,
  tryLogin,
} from "../lib/auth";
import type { Db } from "../lib/db/client";
import { clearDb, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(async () => {
  vi.stubEnv("WEB_PASSWORD", "a-long-test-password");
  vi.stubEnv("SESSION_SECRET", "s".repeat(32));
  await clearDb(db);
});

it("เซสชันใช้ได้จนหมดอายุ และปลอมไม่ได้", () => {
  const token = createSession(1000);
  expect(isValidSession(token, 2000)).toBe(true);
  expect(isValidSession(token, 1000 + SESSION_SECONDS * 1000)).toBe(false);
  const [, signature] = token.split(".");
  expect(isValidSession(`9999999999999.${signature}`, 2000)).toBe(false);
  for (const bad of [undefined, "", "abc", `${token}.x`])
    expect(isValidSession(bad, 2000)).toBe(false);
});
it("เปลี่ยนรหัสผ่านแล้วเซสชันเก่าใช้ไม่ได้", () => {
  const token = createSession(1000);
  vi.stubEnv("WEB_PASSWORD", "another-long-password");
  expect(isValidSession(token, 2000)).toBe(false);
});
it("ไม่ยอมทำงานถ้าตั้งรหัสอ่อนเกินไป", () => {
  vi.stubEnv("WEB_PASSWORD", "");
  expect(() => createSession()).toThrow("WEB_PASSWORD");
});
it("เดารหัสผิดหลายครั้งถูกพักเฉพาะ IP นั้น", async () => {
  const at = new Date("2026-12-30T00:00:00Z");
  expect(await tryLogin(db, "a-long-test-password", "1.1.1.1", at)).toBe("ok");
  for (let i = 0; i < 8; i++)
    expect(await tryLogin(db, "nope", "1.1.1.1", at)).toBe("wrong");
  expect(await tryLogin(db, "a-long-test-password", "1.1.1.1", at)).toBe(
    "blocked",
  );
  expect(await tryLogin(db, "a-long-test-password", "2.2.2.2", at)).toBe("ok");
  expect(
    await tryLogin(
      db,
      "a-long-test-password",
      "1.1.1.1",
      new Date(at.getTime() + 16 * 60_000),
    ),
  ).toBe("ok");
});
