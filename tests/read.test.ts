import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "vitest";
import { explainAiError } from "../lib/gemini";
import { createSlipReader } from "../lib/slips/read";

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

test("หมวดหมู่นอกรายการไม่ทำให้เสียทั้งสลิป และ schema ที่ส่งไปยังบังคับหมวดหมู่", async () => {
  const seen: { url?: string; body?: any } = {};
  const odd = JSON.stringify({ ...slip, category: "ของกิน" });
  expect(await reader(200, reply(odd), seen)(image)).toEqual({
    ...slip,
    category: "อื่นๆ",
  });
  const schema = seen.body.response_format.schema;
  expect(schema.required).toContain("category");
  expect(schema.properties.category).toEqual({
    type: "string",
    enum: expect.arrayContaining(["อาหาร", "อื่นๆ"]),
  });
  // AI ไม่รู้ว่าบัญชีไหนเป็นของเจ้าของ บอทเป็นคนจัดหมวดนี้จากชื่อเอง
  expect(schema.properties.category.enum).not.toContain("เงินออม");
});

test("คำตอบที่ไม่ใช่ JSON ไม่ติดไปในข้อความ error", async () => {
  const error = await reader(
    200,
    reply("สมชาย ใจดี โอนเงิน"),
  )(image).then(
    () => null,
    (e: Error) => e,
  );
  expect(error?.message).toContain("JSON");
  expect(String(error?.stack)).not.toContain("สมชาย");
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

test("Gemini ส่งหัวคำตอบแล้วเงียบกลางคัน เลิกรอตามเพดานเวลา ไม่ค้างตลอดไป", async () => {
  let requests = 0;
  const server = createServer((_, res) => {
    requests++;
    res.writeHead(200, { "content-type": "application/json" });
    res.write('{"id":');
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const toServer = (async (input: any, init?: any) => {
    const request = new Request(input, init);
    return fetch(`http://127.0.0.1:${port}`, {
      method: "POST",
      body: await request.text(),
      signal: init?.signal ?? request.signal,
    });
  }) as typeof fetch;
  const read = createSlipReader({
    apiKey: "test",
    fetch: toServer,
    timeoutMs: 200,
  });
  const error = await Promise.race([
    read(image).catch((e: unknown) => e),
    new Promise((done) => setTimeout(() => done("ยังค้าง"), 8_000)),
  ]);
  server.closeAllConnections();
  server.close();
  expect(explainAiError(error)).toContain("ติดต่อ Gemini ไม่ได้");
  expect(requests).toBe(3);
}, 12_000);
