import { expect, test } from "vitest";
import { createSlipReader, explainAiError } from "../lib/slips/read";

const slip = {
  is_slip: true,
  amount: "1,250.00",
  day: 6,
  month: 12,
  year: 69,
  hour: 18,
  minute: 5,
  sender: { name: "นาย สมชาย ใ***", bank: "กสิกรไทย" },
  receiver: { name: "ร้านกาแฟ", bank: null },
  reference: "ABC123",
  memo: null,
  category: "อาหาร",
};
const image = { data: Buffer.from("fake"), mediaType: "image/png" as const };

function reader(
  status: number,
  body: unknown,
  seen: { url?: string; body?: any } = {},
) {
  const fake = (async (input: any, init?: any) => {
    const request = new Request(input, init);
    seen.url = request.url;
    seen.body = await request.json();
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return createSlipReader({ apiKey: "test", fetch: fake });
}
const reply = (text: string, status = "completed") => ({
  id: "x",
  status,
  steps: [{ type: "model_output", content: [{ type: "text", text }] }],
});

test("ส่งรูปและ schema โดยไม่ให้เก็บคำขอ แล้วอ่านคำตอบได้", async () => {
  const seen: { url?: string; body?: any } = {};
  expect(await reader(200, reply(JSON.stringify(slip)), seen)(image)).toEqual(
    slip,
  );
  expect(seen.body.store).toBe(false);
  expect(seen.body.model).toBe("gemini-3.5-flash-lite");
  expect(seen.body.input[0]).toEqual({
    type: "image",
    mime_type: "image/png",
    data: image.data.toString("base64"),
  });
  expect(seen.body.response_format.schema.required).toContain("amount");
});

test("ไม่รับคำตอบที่ไม่ครบหรือผิดรูปแบบ", async () => {
  await expect(
    reader(200, reply(JSON.stringify(slip), "incomplete"))(image),
  ).rejects.toThrow("ไม่สมบูรณ์");
  await expect(reader(200, reply('{"is_slip":true}'))(image)).rejects.toThrow();
});

test("แปลข้อผิดพลาดของคีย์ โมเดล และโควตา", async () => {
  const explain = (status: number, message: string) =>
    reader(status, [{ error: { code: status, message, status: "X" } }])(
      image,
    ).then(() => "ไม่ error", explainAiError);
  const [key, model, quota] = await Promise.all([
    explain(400, "API key not valid."),
    explain(404, "not found"),
    explain(429, "quota"),
  ]);
  expect(key).toContain("GEMINI_API_KEY");
  expect(model).toContain("SLIP_MODEL");
  expect(quota).toContain("โควตา");
  expect(explainAiError(new Error("x"))).toBeNull();
}, 20_000);
