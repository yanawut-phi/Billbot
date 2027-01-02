import {
  ActionRowBuilder,
  ButtonBuilder,
  ComponentType,
  MessageFlags,
  type ButtonInteraction,
} from "discord.js";
import type { Category } from "../lib/categories";
import type { Db } from "../lib/db/client";
import type { OwnAccount } from "../lib/mail/accounts";
import { recordMail, type Recorded } from "../lib/mail/record";
import { rememberedNote, savingsNote } from "./mail-message";
import { customId } from "./custom-id";
import type { SerialQueue } from "./queue";
import { txLine } from "./tx-line";
import { txMessage } from "./ui";

const HEADING: Record<Recorded["how"], string> = {
  saved: "บันทึกจากอีเมลแล้ว",
  recorded: "รายการนี้บันทึกไว้แล้ว ไม่ได้บันทึกซ้ำ",
  merged: "รวมกับอีเมลของอีกบัญชีเป็นรายการเดียวแล้ว",
};

/** ปุ่มเดิมของข้อความ โดยเปลี่ยนเฉพาะปุ่มที่เพิ่งกด รายการอื่นในฉบับเดียวกันยังกดได้ */
const changePressed = (
  interaction: ButtonInteraction,
  change: (button: ButtonBuilder, label: string) => ButtonBuilder,
) =>
  interaction.message.components.flatMap((line) => {
    if (line.type !== ComponentType.ActionRow) return [];
    const buttons = line.components.flatMap((item) => {
      if (item.type !== ComponentType.Button) return [];
      const button = ButtonBuilder.from(item);
      return item.customId === interaction.customId
        ? change(button, item.label ?? "")
        : button;
    });
    return new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
  });

/** ปุ่มบันทึกใต้อีเมล */
export async function saveFromMail(
  {
    db,
    queue,
    accounts,
  }: { db: Db; queue: SerialQueue; accounts: OwnAccount[] },
  interaction: ButtonInteraction,
  {
    mailId,
    category,
    apart = false,
  }: { mailId: string; category: Category | null; apart?: boolean },
): Promise<void> {
  await interaction.deferUpdate();
  // ต่อคิวเดียวกับสลิป ไม่อย่างนั้นสลิปของรายการนี้ที่กำลังอ่านอยู่จะบันทึกซ้ำ
  const result = await queue.add(() =>
    recordMail(db, mailId, category, accounts, { askFirst: !apart }),
  );
  if (!result) {
    await interaction.followUp({
      content:
        "ไม่พบอีเมลฉบับนี้ในฐานข้อมูล ถ้าบอทเพิ่งตอบ รอสักครู่แล้วกดใหม่",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (result.how === "similar") {
    await interaction.editReply({
      content: [
        `ยังไม่ได้บันทึก เพราะอาจเป็นรายการเดียวกับที่บันทึกไว้แล้ว: ${txLine(result.tx)} ถ้าเป็นคนละรายการ กด "บันทึกแยก"`,
        interaction.message.content,
      ]
        .join("\n")
        .slice(0, 2000)
        // จุดตัดอาจตกกลางอีโมจิ
        .toWellFormed(),
      components: changePressed(interaction, (button, label) =>
        button
          .setCustomId(customId.saveMail(mailId, category, true))
          .setLabel(label.replace("บันทึก", "บันทึกแยก")),
      ),
    });
    return;
  }
  const { how, tx, remembered, atSavings } = result;
  const body = txMessage(
    tx,
    [
      HEADING[how],
      atSavings && savingsNote(tx.type),
      how === "saved" && remembered && rememberedNote(tx.category),
    ]
      .filter(Boolean)
      .join("\n"),
  );
  if (interaction.message.embeds.length < 2) {
    await interaction.editReply(body);
    return;
  }
  await interaction.followUp(body);
  await interaction.editReply({
    components: changePressed(interaction, (button) =>
      button.setLabel("บันทึกแล้ว").setDisabled(true),
    ),
  });
}
