/** ช่องที่บอกสาเหตุได้โดยไม่มีข้อมูลของผู้ใช้ ห้ามเพิ่ม detail, params, url หรือ requestBody */
const SAFE_FIELDS = [
  "code",
  "status",
  "constraint",
  "constraint_name",
  "table",
  "table_name",
];

/** คำสั่งที่เขียนครั้งละพันแถวยาวเป็นแสนตัว ถ้าไม่ตัดจะกลบสาเหตุที่อยู่ถัดไป */
const MAX_MESSAGE = 500;

function headline(error: Error): string {
  // Drizzle ต่อค่าทุกช่องของ query ไว้ท้าย message ซึ่งรวมชื่อและยอดเงิน
  const message =
    "params" in error && "query" in error
      ? `Failed query: ${error.query}`
      : error.message;
  const shown =
    message.length > MAX_MESSAGE
      ? `${message.slice(0, MAX_MESSAGE)}…`
      : message;
  const fields = SAFE_FIELDS.flatMap((key) => {
    const value = (error as unknown as Record<string, unknown>)[key];
    return typeof value === "string" || typeof value === "number"
      ? [`${key}=${value}`]
      : [];
  });
  return `${error.name}: ${shown}${fields.length ? ` (${fields.join(", ")})` : ""}`;
}

/** หารหัสในสาเหตุที่ซ้อนอยู่ด้วย เพราะ Drizzle ห่อ error ของฐานข้อมูลไว้อีกชั้น */
function hasCode(error: unknown, ...codes: string[]): boolean {
  for (let depth = 0; error instanceof Error && depth < 5; depth++) {
    if ("code" in error && codes.includes(String(error.code))) return true;
    error = error.cause;
  }
  return false;
}

/** ส่งคำสั่งไปแล้วแต่ไม่ได้คำตอบ จึงไม่รู้ว่าฐานข้อมูลทำไปแล้วหรือยัง */
export const isDatabaseSilent = (error: unknown) =>
  hasCode(error, "QUERY_TIMEOUT", "CONNECTION_DESTROYED", "CONNECTION_CLOSED");

/** โค้ดใหม่กว่าฐานข้อมูล เพราะยังไม่ได้รัน db:migrate */
export const isTableMissing = (error: unknown) => hasCode(error, "42P01");

/** ข้อความสำหรับ log ที่คัดลอกไปถามคนอื่นได้ ไม่มีข้อมูลบนสลิป */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const lines = [headline(error)];
  let cause = error.cause;
  for (let depth = 0; cause instanceof Error && depth < 4; depth++) {
    lines.push(`สาเหตุ: ${headline(cause)}`);
    cause = cause.cause;
  }
  const frames = (error.stack ?? "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line));
  return [...lines, ...frames.slice(0, 8)].join("\n");
}

/** ใช้กับ catch ของตารางที่เพิ่มทีหลัง บอทอาจขึ้นรุ่นใหม่ก่อนรัน db:migrate */
export function noTable(error: unknown): [] {
  if (isTableMissing(error)) return [];
  throw error;
}
