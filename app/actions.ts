"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  createSession,
  SESSION_COOKIE,
  SESSION_SECONDS,
  tryLogin,
} from "../lib/auth";
import { getDb } from "../lib/db/client";

export async function login(
  _previous: string | null,
  form: FormData,
): Promise<string | null> {
  const password = String(form.get("password") ?? "").slice(0, 500);
  // บน Vercel ค่านี้ถูกเขียนทับโดยแพลตฟอร์ม ผู้เรียกปลอมเองไม่ได้
  const ip =
    (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const result = await tryLogin(getDb(), password, ip);
  if (result === "blocked")
    return "ใส่รหัสผิดหลายครั้งเกินไป รอ 15 นาทีแล้วลองใหม่";
  if (result === "wrong") return "รหัสผ่านไม่ถูกต้อง";
  (await cookies()).set(SESSION_COOKIE, createSession(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SESSION_SECONDS,
    path: "/",
  });
  redirect("/");
}

export async function logout(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
