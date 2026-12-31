import {
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type ActionRowBuilder,
  type ButtonBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from "discord.js";
import { isSlipCategory, SLIP_CATEGORIES, TYPE_LABEL } from "../lib/categories";
import { thai } from "../lib/dates";
import type { Db } from "../lib/db/client";
import type { Recurring, Transaction } from "../lib/db/schema";
import { formatBaht, isZeroBaht, parseBaht } from "../lib/money";
import { formatPeriod, periodRange } from "../lib/periods";
import {
  dueDay,
  dueRounds,
  getRecurring,
  listRecurring,
  markHandled,
  recurringType,
  removeRecurring,
  saveRecurring,
  type DueRound,
} from "../lib/recurring";
import { arabicDigits, cleanText } from "../lib/text";
import { saveManual } from "../lib/transactions";
import { customId } from "./custom-id";
import { button, plain, row, txMessage } from "./ui";

const COLOR = 0x7c6cf0;
const NAME_MAX = 50;
/** Discord รับคำอธิบายไม่เกิน 4,096 ตัว เผื่อที่ไว้บอกจำนวนที่เหลือ */
const LIST_MAX = 4000;

export const recurringCommandDefinition = new SlashCommandBuilder()
  .setName("recurring")
  .setDescription(
    "ตั้งรายการที่มีทุกเดือน ให้บอทเตือนถ้ายังไม่เห็น หรือดูทั้งหมดถ้าไม่ใส่อะไร",
  )
  .addStringOption((o) =>
    o
      .setName("name")
      .setDescription("ชื่อรายการ เช่น ค่าเน็ต (ชื่อเดิมคือแก้ของเดิม)")
      .setMaxLength(NAME_MAX),
  )
  .addStringOption((o) =>
    o
      .setName("amount")
      .setDescription("จำนวนเงินต่อเดือน เช่น 599 (ใส่ 0 เพื่อยกเลิก)"),
  )
  .addStringOption((o) =>
    o.setName("day").setDescription("วันที่ครบกำหนดของทุกเดือน 1 ถึง 31"),
  )
  .addStringOption((o) =>
    o
      .setName("category")
      .setDescription("หมวดหมู่ (ไม่เลือกคือบิลและค่าบริการ)")
      .addChoices(SLIP_CATEGORIES.map((c) => ({ name: c, value: c }))),
  );

const line = (item: Recurring) =>
  `ทุกวันที่ ${item.day} ${plain(item.name)} ${TYPE_LABEL[recurringType(item)]} ${formatBaht(item.amountSatang)} (${item.category})`;

function describe(items: Recurring[]): string {
  const lines: string[] = [];
  let length = 0;
  for (const text of items.map(line)) {
    length += text.length + 1;
    if (length > LIST_MAX) break;
    lines.push(text);
  }
  const hidden = items.length - lines.length;
  if (hidden) lines.push(`และอีก ${hidden} รายการ`);
  return lines.join("\n");
}

function parseDay(text: string): number | null {
  const day = /^\s*\d{1,2}\s*$/.test(arabicDigits(text))
    ? Number(arabicDigits(text))
    : 0;
  return day >= 1 && day <= 31 ? day : null;
}

/** /recurring hasSummaryRoom บอกว่ามีห้องให้ส่งคำเตือนหรือไม่ */
export function createRecurringCommand(db: Db, hasSummaryRoom: boolean) {
  return async (interaction: ChatInputCommandInteraction): Promise<void> => {
    const { options, createdAt } = interaction;
    const reject = async (problem: string) => {
      await interaction.reply({
        content: `${problem} (ยังไม่ได้เปลี่ยนรายการประจำ)`,
        flags: MessageFlags.Ephemeral,
      });
    };
    const [rawName, amount, dayText, category] = [
      "name",
      "amount",
      "day",
      "category",
    ].map((option) => options.getString(option)) as (string | null)[];
    let content = "";

    if ([rawName, amount, dayText, category].every((v) => v == null))
      await interaction.deferReply();
    else {
      const name = cleanText(rawName, NAME_MAX);
      if (!name) return reject("ใส่ name เป็นชื่อรายการด้วย");
      if (amount == null)
        return reject("ใส่ amount เป็นจำนวนเงินด้วย หรือใส่ 0 เพื่อยกเลิก");
      if (isZeroBaht(amount)) {
        await interaction.deferReply();
        content = (await removeRecurring(db, name))
          ? `ยกเลิก${plain(name)}แล้ว`
          : `ไม่ได้ตั้ง${plain(name)}ไว้`;
      } else {
        const amountSatang = parseBaht(amount);
        if (amountSatang === null)
          return reject("จำนวนเงินไม่ถูกต้อง ใส่เป็นตัวเลข เช่น 599");
        if (dayText == null)
          return reject("ใส่ day เป็นวันที่ครบกำหนดของทุกเดือนด้วย");
        const day = parseDay(dayText);
        if (day === null)
          return reject("วันที่ครบกำหนดต้องเป็นตัวเลข 1 ถึง 31");
        if (category != null && !isSlipCategory(category))
          return reject("หมวดหมู่ไม่ถูกต้อง");
        await interaction.deferReply();
        await saveRecurring(
          db,
          { name, day, amountSatang, category: category ?? undefined },
          createdAt,
        );
        content = `ตั้ง${plain(name)}แล้ว ${
          hasSummaryRoom
            ? "ถ้าเลยวันครบกำหนดแล้วยังไม่เห็นรายการ จะเตือนในห้องสรุป"
            : "แต่จะยังไม่เตือน เพราะไม่ได้ใส่ DISCORD_SUMMARY_CHANNEL_ID ใน .env"
        }`;
      }
    }

    const items = await listRecurring(db);
    await interaction.editReply(
      items.length
        ? {
            content,
            embeds: [
              new EmbedBuilder()
                .setColor(COLOR)
                .setTitle("รายการประจำทุกเดือน")
                .setDescription(describe(items))
                .setFooter({ text: "ยกเลิกได้โดยใส่ amount เป็น 0" }),
            ],
          }
        : {
            content: [
              content,
              "ยังไม่ได้ตั้งรายการประจำ ตั้งได้ด้วย `/recurring` เช่น ค่าเน็ต 599 วันที่ 5",
            ]
              .filter(Boolean)
              .join("\n"),
          },
    );
  };
}

/** กดบันทึกจากข้อความเตือน กดซ้ำได้รายการเดิม */
export async function recordRecurring(
  db: Db,
  interaction: ButtonInteraction,
  { id, month }: { id: string; month: string },
): Promise<void> {
  await interaction.deferUpdate();
  const item = await getRecurring(db, id);
  if (!item) {
    await interaction.editReply({
      content:
        "รายการประจำนี้ถูกยกเลิกไปแล้ว จึงไม่ได้บันทึก ถ้าจ่ายแล้วใช้ `/expense` แทน",
      embeds: [],
      components: [],
    });
    return;
  }
  const tx = await saveManual(db, `recurring:${id}:${month}`, {
    type: recurringType(item),
    category: item.category,
    amountSatang: item.amountSatang,
    occurredAt: periodRange(dueDay(month, item.day)).from,
    note: item.name,
  });
  await interaction.editReply(txMessage(tx));
}

const similarLine = (tx: Transaction) => {
  const name =
    tx.note ??
    (tx.type === "income" ? tx.senderName : tx.receiverName) ??
    "ไม่มีชื่อ";
  const day = thai({ day: "numeric", month: "short" }).format(tx.occurredAt);
  const kind = tx.type === "pending" ? TYPE_LABEL.pending : tx.category;
  return `• ${day} ${plain(name.slice(0, 80))} ${formatBaht(tx.amountSatang)} (${kind})`;
};

function reminder({ item, month, due, similar }: DueRound) {
  const amount = `${formatBaht(item.amountSatang)} บาท`;
  return {
    embeds: [
      new EmbedBuilder()
        .setColor(COLOR)
        .setTitle(`ยังไม่เห็นรายการประจำ: ${plain(item.name)}`)
        .setDescription(
          [
            `${TYPE_LABEL[recurringType(item)]} ${amount} (${item.category}) ครบกำหนด ${formatPeriod(due)}`,
            "ถ้ามีสลิป ส่งในห้องสลิปได้เลย กดปุ่มนี้เฉพาะรายการที่ไม่มีสลิป ไม่อย่างนั้นจะนับซ้ำ",
            ...(similar.length
              ? [
                  "",
                  "ยอดใกล้กันที่บันทึกไว้แล้ว ถ้าเป็นรายการนี้ แก้หมวดหรือประเภทแทนการกดปุ่ม",
                  ...similar.map(similarLine),
                ]
              : []),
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
  now = new Date(),
): Promise<void> {
  for (const round of await dueRounds(db, now)) {
    if (!round.paid) await send(reminder(round));
    await markHandled(db, round);
  }
}
