import { MessageFlags, type ModalSubmitInteraction } from "discord.js";
import { isCategory, isTxType, reconcile } from "../lib/categories";
import { rememberCategory } from "../lib/category-memory";
import { parseDateInput } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { parseBaht } from "../lib/money";
import { cleanText } from "../lib/text";
import { isFromMail, NOTE_MAX, reviseTransaction } from "../lib/transactions";
import type { Reply } from "./messages";
import { keepQuestion } from "./slip-question";
import { GONE, plain, txMessage } from "./ui";

/** กดบันทึกในหน้าต่างแก้ไข ถ้าค่าไหนใช้ไม่ได้จะบอกเหตุผลโดยไม่แก้อะไร */
export async function saveEdit(
  db: Db,
  interaction: ModalSubmitInteraction,
  txId: string,
): Promise<void> {
  const fields = interaction.fields;
  const reject = (problem: string) =>
    interaction.reply({
      content: `${problem} (ยังไม่ได้แก้ไข)`,
      flags: MessageFlags.Ephemeral,
    });

  const type = fields.getStringSelectValues("type")[0] ?? "";
  const category = fields.getStringSelectValues("category")[0] ?? "";
  if (!isTxType(type) || !isCategory(category))
    return void (await reject("ประเภทหรือหมวดหมู่ไม่ถูกต้อง"));
  const amountSatang = parseBaht(fields.getTextInputValue("amount"));
  if (amountSatang === null)
    return void (await reject(
      "จำนวนเงินไม่ถูกต้อง ใส่เป็นตัวเลข เช่น 1,250.50",
    ));
  const occurredAt = parseDateInput(fields.getTextInputValue("date"));
  if (!occurredAt)
    return void (await reject(
      "วันเวลาไม่ถูกต้องหรือเป็นวันในอนาคต ใส่แบบ 30/12/2569 14:05",
    ));

  await interaction.deferUpdate();
  const note = cleanText(fields.getTextInputValue("note"), NOTE_MAX);
  // แก้และจำใน transaction เดียวกัน ถ้าจำไม่สำเร็จ กดบันทึกซ้ำจะยังเห็นว่าหมวดเปลี่ยน
  const { tx, learned, guessed } = await db.transaction(async (t) => {
    let picked = false;
    // เปลี่ยนเป็นโอนให้ตัวเองโดยไม่เลือกหมวด reconcile จะเดาว่าฝาก จึงต้องให้สลับได้
    let guessed = false;
    const tx = await reviseTransaction(t, txId, (current) => {
      picked = category !== current.category;
      guessed = !picked && current.type !== "transfer";
      return {
        ...reconcile({ type, category }, current),
        amountSatang,
        occurredAt,
        note,
      };
    });
    return {
      tx,
      learned: !!tx && picked && (await rememberCategory(t, tx)),
      guessed,
    };
  });
  const show = (body: Reply) =>
    interaction.editReply(keepQuestion(interaction.message, body));
  if (!tx) return void (await show(GONE));
  await show(
    txMessage(
      tx,
      learned
        ? `จำแล้ว ครั้งหน้าที่จ่ายให้ ${plain(tx.receiverName!)} จะใช้หมวด${tx.category}`
        : undefined,
      isFromMail(tx) && !guessed,
    ),
  );
}
