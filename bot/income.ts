import {
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import {
  OPENING,
  OPENING_SAVINGS,
  type Category,
  type TxType,
} from "../lib/categories";
import { dayKey, parseDateInput } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { parseBaht } from "../lib/money";
import { firstTransactionDay } from "../lib/overview";
import { periodRange } from "../lib/periods";
import { cleanText } from "../lib/text";
import { NOTE_MAX, saveManual } from "../lib/transactions";
import type { Reply } from "./slip-flow";
import { txMessage } from "./ui";

const KINDS = new Map<
  string,
  { label: string; type: TxType; category: Category }
>([
  [
    "income",
    {
      label: "รายรับ เช่น เงินเดือน",
      type: "income",
      category: "เงินเดือนและรายได้",
    },
  ],
  [
    "opening",
    {
      label: "เงินใช้จ่ายที่มีอยู่ก่อนรายการแรกในระบบ",
      type: "transfer",
      category: OPENING,
    },
  ],
  [
    "savings",
    {
      label: "เงินออมที่มีอยู่ก่อนรายการแรกในระบบ",
      type: "transfer",
      category: OPENING_SAVINGS,
    },
  ],
]);

export const incomeCommandDefinition = new SlashCommandBuilder()
  .setName("income")
  .setDescription("บันทึกเงินที่ไม่มีสลิป")
  .addStringOption((o) =>
    o
      .setName("amount")
      .setDescription("จำนวนเงิน เช่น 28,000")
      .setRequired(true),
  )
  .addStringOption((o) =>
    o
      .setName("kind")
      .setDescription("เป็นเงินแบบไหน (ไม่เลือกคือรายรับ)")
      .addChoices(
        [...KINDS].map(([value, { label: name }]) => ({ name, value })),
      ),
  )
  .addStringOption((o) =>
    o.setName("date").setDescription("วันที่ได้เงิน เช่น 25/12/2569"),
  )
  .addStringOption((o) =>
    o.setName("note").setDescription("โน้ตเพิ่มเติม").setMaxLength(NOTE_MAX),
  );

/** ไม่ใส่เวลาถือเป็นต้นวัน */
const parseDay = (text: string, near: Date) =>
  parseDateInput(/[:.]/.test(text) ? text : `${text} 00:00`, near);

/** เงินที่มีอยู่เดิมต้องลงก่อนรายการแรก ไม่อย่างนั้นวันก่อนหน้าจะดูเหมือนติดลบแล้วหักเงินออมไป */
async function beforeFirst(db: Db, now: Date): Promise<Date> {
  return periodRange((await firstTransactionDay(db)) ?? dayKey(now)).from;
}

export function createIncomeCommand(
  db: Db,
  deliver: (
    interaction: ChatInputCommandInteraction,
    body: Reply,
  ) => Promise<unknown>,
  logError: (error: unknown) => void,
) {
  return async (interaction: ChatInputCommandInteraction): Promise<void> => {
    const { options, createdAt } = interaction;
    const reject = (problem: string) =>
      interaction.reply({
        content: `${problem} (ยังไม่ได้บันทึก)`,
        flags: MessageFlags.Ephemeral,
      });

    const amountSatang = parseBaht(options.getString("amount", true));
    if (amountSatang === null)
      return void (await reject(
        "จำนวนเงินไม่ถูกต้อง ใส่เป็นตัวเลข เช่น 28,000",
      ));
    const kind = KINDS.get(options.getString("kind") ?? "income");
    if (!kind) return void (await reject("ชนิดของเงินไม่ถูกต้อง"));
    const dateText = options.getString("date");
    const date = dateText === null ? null : parseDay(dateText, createdAt);
    if (dateText !== null && !date)
      return void (await reject(
        "วันที่ไม่ถูกต้องหรือเป็นวันในอนาคต ใส่แบบ 25/12/2569",
      ));

    await interaction.deferReply();
    const tx = await saveManual(db, interaction.id, {
      type: kind.type,
      category: kind.category,
      amountSatang,
      occurredAt:
        date ??
        (kind.type === "income" ? createdAt : await beforeFirst(db, createdAt)),
      note: cleanText(options.getString("note"), NOTE_MAX),
    });
    // บันทึกแล้ว ถ้าตอบไม่ได้ห้ามบอกว่าไม่สำเร็จ เพราะพิมพ์ซ้ำจะกลายเป็นสองรายการ
    await deliver(interaction, txMessage(tx)).catch(logError);
  };
}
