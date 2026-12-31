import { GoogleGenAI, type Interactions } from "@google/genai";
import { z } from "zod";

export type GeminiOptions = {
  apiKey: string;
  model?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

/**
 * เพดานเวลาของ SDK ไม่ตัดการอ่านเนื้อคำตอบ ถ้า Gemini เงียบกลางคัน คิวของบอทจะค้างตลอดไป
 * จึงอ่านเนื้อให้จบภายใต้เพดานเดียวกันก่อนส่งต่อให้ SDK
 */
const withDeadline =
  (send: typeof fetch, ms: number): typeof fetch =>
  async (input, init) => {
    const response = await send(input, {
      ...init,
      signal: AbortSignal.timeout(ms),
    });
    return new Response(await response.arrayBuffer(), response);
  };

/** ถาม Gemini ให้ตอบเป็น JSON ตาม schema ผู้เรียกต้องตรวจคำตอบเองอีกครั้ง */
export function createGemini(options: GeminiOptions) {
  const timeout = options.timeoutMs ?? 30_000;
  const client = new GoogleGenAI({
    apiKey: options.apiKey,
    httpOptions: { fetch: withDeadline(options.fetch ?? fetch, timeout) },
  });
  return async (
    input: Interactions.Content[],
    schema: z.ZodType,
  ): Promise<unknown> => {
    const response = await client.interactions.create(
      {
        model: options.model || DEFAULT_MODEL,
        // ไม่ให้ Google เก็บคำขอไว้ให้เรียกดูย้อนหลัง (คนละเรื่องกับการนำข้อมูลไปพัฒนาผลิตภัณฑ์ในแพ็กเกจฟรี)
        store: false,
        input,
        generation_config: { thinking_level: "low", max_output_tokens: 4096 },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: z.toJSONSchema(schema),
        },
      },
      // เวลาต่อครั้ง รวมลองซ้ำแล้วราว 1 นาทีครึ่ง หรือไม่เกิน 4 นาทีถ้า Gemini ขอให้รอก่อนลองใหม่
      { timeout, maxRetries: 2 },
    );
    if (response.status !== "completed" || !response.output_text) {
      throw new Error(`AI ตอบกลับไม่สมบูรณ์ (${response.status})`);
    }
    try {
      return JSON.parse(response.output_text);
    } catch {
      // ไม่แนบ error เดิม เพราะข้อความของมันมีเนื้อหาบนสลิปหรืออีเมล
      throw new Error("AI ตอบกลับมาไม่ใช่ JSON");
    }
  };
}
