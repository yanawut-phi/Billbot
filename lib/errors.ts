/** ช่องที่บอกสาเหตุได้โดยไม่มีข้อมูลของผู้ใช้ ห้ามเพิ่ม detail, params, url หรือ requestBody */
const SAFE_FIELDS = [
  "code",
  "status",
  "constraint",
  "constraint_name",
  "table",
  "table_name",
];

function headline(error: Error): string {
  // Drizzle ต่อค่าทุกช่องของ query ไว้ท้าย message ซึ่งรวมชื่อและยอดเงิน
  const message =
    "params" in error && "query" in error
      ? `Failed query: ${error.query}`
      : error.message;
  const fields = SAFE_FIELDS.flatMap((key) => {
    const value = (error as unknown as Record<string, unknown>)[key];
    return typeof value === "string" || typeof value === "number"
      ? [`${key}=${value}`]
      : [];
  });
  return `${error.name}: ${message}${fields.length ? ` (${fields.join(", ")})` : ""}`;
}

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
