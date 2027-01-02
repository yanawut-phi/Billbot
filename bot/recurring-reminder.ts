import {
  ButtonStyle,
  EmbedBuilder,
  type ActionRowBuilder,
  type ButtonBuilder,
  type ButtonInteraction,
} from "discord.js";
import { TYPE_LABEL } from "../lib/categories";
import type { Db } from "../lib/db/client";
import { formatBaht } from "../lib/money";
import { formatPeriod } from "../lib/periods";
import { getRecurring, recurringType } from "../lib/recurring";
import {
  dueRounds,
  markHandled,
  recordRound,
  type DueRound,
} from "../lib/recurring-rounds";
import { customId } from "./custom-id";
import type { SerialQueue } from "./queue";
import { COLOR } from "./recurring";
import { mailLine, txLine } from "./tx-line";
import { button, plain, row, txMessage } from "./ui";

type MailUrl = (messageId: string) => string;

/** รายการจริงอาจเป็นอันที่ไม่ได้แสดง จึงต้องบอกว่ายังมีอีก */
const moreLine = (more: number) =>
  more
    ? [`และอีก ${more} รายการที่ยอดใกล้กัน เช็กในเว็บและห้องสลิปก่อนกด`]
    : [];

/** กดบันทึกจากข้อความเตือน */
export async function recordRecurring(
  { db, queue, mailUrl }: { db: Db; queue: SerialQueue; mailUrl: MailUrl },
  interaction: ButtonInteraction,
  { id, month, apart }: { id: string; month: string; apart?: boolean },
): Promise<void> {
  await interaction.deferUpdate();
  // ต่อคิวเดียวกับสลิปและปุ่มใต้อีเมล จะได้เห็นรายการที่กำลังบันทึกอยู่
  const result = await queue.add(async () => {
    const item = await getRecurring(db, id);
    return item && recordRound(db, item, month, interaction.createdAt, apart);
  });
  if (!result) {
    await interaction.editReply({
      content:
        "รายการประจำนี้ถูกยกเลิกไปแล้ว จึงไม่ได้บันทึก ถ้าจ่ายแล้วใช้ `/expense` แทน",
      embeds: [],
      components: [],
    });
    return;
  }
  if (result.kind === "saved") {
    await interaction.editReply(txMessage(result.tx));
    return;
  }
  const { paid, similar, mails, more } = result.round;
  await interaction.editReply({
    content: [
      "ยังไม่ได้บันทึก เพราะอาจเป็นรายการเดียวกับที่มีอยู่แล้ว",
      ...[...(paid ? [paid] : []), ...similar].map((tx) => `• ${txLine(tx)}`),
      ...mails.map(
        (mail) => `• อีเมลที่ยังไม่ได้บันทึก ${mailLine(mail, mailUrl)}`,
      ),
      ...moreLine(more),
      'ถ้าเป็นคนละรายการ กด "บันทึกแยก"',
    ].join("\n"),
    components: [
      row(
        button(
          customId.recurring(id, month, true),
          "บันทึกแยก",
          ButtonStyle.Primary,
        ),
      ),
    ],
  });
}

function reminder(
  { item, month, due, similar, mails, more }: DueRound,
  mailUrl: MailUrl,
) {
  const amount = `${formatBaht(item.amountSatang)} บาท`;
  const section = (title: string, lines: string[]) =>
    lines.length ? ["", title, ...lines.map((text) => `• ${text}`)] : [];
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(COLOR)
        .setTitle(`ยังไม่เห็นรายการประจำ: ${plain(item.name)}`)
        .setDescription(
          [
            `${TYPE_LABEL[recurringType(item)]} ${amount} (${item.category}) ครบกำหนด ${formatPeriod(due)}`,
            "ถ้ามีสลิป ส่งในห้องสลิปได้เลย กดปุ่มนี้เฉพาะรายการที่ไม่มีทั้งสลิปและอีเมล ไม่อย่างนั้นจะนับซ้ำ",
            ...section(
              "อีเมลยอดใกล้กันที่ยังไม่ได้บันทึก ถ้าเป็นรายการนี้ กดบันทึกใต้อีเมลแทนการกดปุ่มนี้",
              mails.map((mail) => mailLine(mail, mailUrl)),
            ),
            ...section(
              "ยอดใกล้กันที่บันทึกไว้แล้ว ถ้าเป็นรายการนี้ แก้หมวดหรือประเภทแทนการกดปุ่ม",
              similar.map(txLine),
            ),
            ...moreLine(more),
          ].join("\n"),
        ),
    ],
    components: [
      row(
        button(
          customId.recurring(item.id, month),
          `บันทึก ${amount}`,
          ButtonStyle.Primary,
        ),
      ),
    ],
  };
}

/** เตือนรายการประจำที่เลยวันครบกำหนดแล้วยังไม่มีในระบบ จำหลังส่งสำเร็จ ถ้าส่งไม่ได้รอบหน้าจึงส่งใหม่ */
export async function sendRecurringReminders(
  db: Db,
  send: (body: {
    embeds: EmbedBuilder[];
    components: ActionRowBuilder<ButtonBuilder>[];
  }) => Promise<unknown>,
  mailUrl: MailUrl,
  now = new Date(),
): Promise<void> {
  for (const round of await dueRounds(db, now)) {
    if (!round.paid) await send(reminder(round, mailUrl));
    await markHandled(db, round);
  }
}
