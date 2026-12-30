"use client";

export default function ErrorPage({
  retry,
}: {
  error: Error;
  retry: () => void;
}) {
  return (
    <main className="login">
      <h1>โหลดข้อมูลไม่สำเร็จ</h1>
      <p>
        อาจเชื่อมต่อฐานข้อมูลไม่ได้หรือยังตั้งค่าไม่ครบ ถ้าลองใหม่แล้วยังไม่ได้
        ให้ดู Logs ใน Vercel
      </p>
      <button onClick={() => retry()}>ลองใหม่</button>
    </main>
  );
}
