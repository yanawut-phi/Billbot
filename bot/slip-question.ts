import { ComponentType, type Message } from "discord.js";
import { parseCustomId } from "./custom-id";
import type { Reply } from "./messages";

const NOT_SAVED = "ยังไม่ได้บันทึกสลิปนี้";

/** คำถามเมื่อสลิปอาจซ้ำกับรายการเดิม สองบรรทัดพอดี canApart คือมีปุ่มบันทึกแยกให้กด */
export const question = (source: string, canApart: boolean) =>
  [
    `อาจเป็นรายการเดียวกับ${source} จึง${NOT_SAVED}`,
    canApart
      ? 'ถ้าเป็นคนละรายการ กด "บันทึกแยก"'
      : "ถ้าเป็นคนละรายการ ส่งรูปนี้ในห้องโดยไม่ใช้ /slip แล้วกดปุ่มที่ขึ้นมา",
  ].join("\n");

type Shown = Pick<Message, "content" | "components">;

/** แถวที่มีปุ่มกลับไปอ่านสลิป คือปุ่มบันทึกแยก */
const hasApart = (line: Shown["components"][number]) =>
  line.type === ComponentType.ActionRow &&
  line.components.some(
    (item) =>
      item.type === ComponentType.Button &&
      parseCustomId(item.customId ?? "")?.kind === "retry",
  );

/**
 * ใต้คำถามมีปุ่มแก้ไขและลบของรายการเดิมด้วย กดแล้วคำถามต้องยังอยู่
 * ไม่อย่างนั้นเจ้าของจะลบรายการเดิมไปโดยไม่รู้ว่าสลิปยังไม่ได้บันทึก
 * body คือข้อความใหม่ของรายการเดิม ถ้าข้อความนี้ไม่ใช่คำถามจะคืน body ตามเดิม
 */
export function keepQuestion(message: Shown | null, body: Reply): Reply {
  if (!message) return body;
  const apart = message.components.filter(hasApart);
  if (!apart.length && !message.content.includes(NOT_SAVED)) return body;
  const kept = { ...body, components: [...(body.components ?? []), ...apart] };
  const isGone = body.embeds?.length === 0;
  const next = apart.length
    ? 'กด "บันทึกแยก" เพื่อบันทึก'
    : "ส่งสลิปใหม่เพื่อบันทึก";
  return {
    ...kept,
    content: isGone
      ? `${body.content} แต่${NOT_SAVED} ${next}`
      : [...message.content.split("\n").slice(0, 2), body.content]
          .filter(Boolean)
          .join("\n"),
  };
}
