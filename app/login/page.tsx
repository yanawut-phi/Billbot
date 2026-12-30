import type { Metadata } from "next";
import { LoginForm } from "./form";

export const metadata: Metadata = { title: "เข้าสู่ระบบ" };

export default function LoginPage() {
  return (
    <main className="login">
      <h1>สมุดรายรับรายจ่าย</h1>
      <LoginForm />
    </main>
  );
}
