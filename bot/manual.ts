import {
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type SlashCommandStringOption,
} from "discord.js";
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORY,
  OPENING,
  OPENING_SAVINGS,
  isExpenseCategory,
  type Category,
  type TxType,
} from "../lib/categories";
import { dayKey, parseDateInput } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { parseBaht } from "../lib/money";
import { firstTransactionDay } from "../lib/overview";
import { periodRange } from "../lib/periods";
import { findSimilar } from "../lib/similar";
import { cleanText } from "../lib/text";
import { NOTE_MAX, saveManual } from "../lib/transactions";
import type { Reply } from "./messages";
import { txLine } from "./tx-line";
import { txMessage } from "./ui";

type Entry = { type: TxType; category: Category };

const INCOME_KINDS = new Map<string, Entry & { label: string }>([
  [
    "income",
    {
      label: "รายรับ เช่น เงินเดือน",
      type: "income",
      category: INCOME_CATEGORY,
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

const amount = (o: SlashCommandStringOption) =>
  o
    .setName("amount")
    .setDescription("จำนวนเงิน เช่น 1,250.50")
    .setRequired(true);
const date = (o: SlashCommandStringOption) =>
  o.setName("date").setDescription("วันที่ เช่น 25/12/2569 (ไม่ใส่ก็ได้)");
const note = (o: SlashCommandStringOption) =>
  o.setName("note").setDescription("โน้ตเพิ่มเติม").setMaxLength(NOTE_MAX);

export const manualCommandDefinitions = [
  new SlashCommandBuilder()
    .setName("income")
    .setDescription("บันทึกเงินเข้าที่ไม่มีสลิป")
    .addStringOption(amount)
    .addStringOption((o) =>
      o
        .setName("kind")
        .setDescription("เป็นเงินแบบไหน (ไม่เลือกคือรายรับ)")
        .addChoices(
          [...INCOME_KINDS].map(([value, { label: name }]) => ({
            name,
            value,
          })),
        ),
    )
    .addStringOption(date)
    .addStringOption(note),
  new SlashCommandBuilder()
    .setName("expense")
    .setDescription("บันทึกรายจ่ายที่ไม่มีสลิป เช่น เงินสด")
    .addStringOption(amount)
    .addStringOption((o) =>
      o
        .setName("category")
        .setDescription("หมวดหมู่ (ไม่เลือกคืออื่นๆ)")
        .addChoices(EXPENSE_CATEGORIES.map((c) => ({ name: c, value: c }))),
    )
    .addStringOption(note)
    .addStringOption(date),
];

type Options = ChatInputCommandInteraction["options"];
/** ส่วนที่ต่างกันของแต่ละคำสั่ง ถ้าเลือกค่าที่ใช้ไม่ได้จะคืนข้อความบอกเหตุผล */
const COMMANDS = new Map<string, (options: Options) => Entry | string>([
  [
    "income",
    (options) =>
      INCOME_KINDS.get(options.getString("kind") ?? "income") ??
      "ชนิดของเงินไม่ถูกต้อง",
  ],
  [
    "expense",
    (options) => {
      const category = options.getString("category") ?? "อื่นๆ";
      return isExpenseCategory(category)
        ? { type: "expense", category }
        : "หมวดหมู่ไม่ถูกต้อง";
    },
  ],
]);

/** ไม่ใส่เวลาถือเป็นต้นวัน ส่วนวันเวลาหลังตอนที่ส่งคำสั่งคือพิมพ์ผิด */
function parseDay(text: string, sentAt: Date): Date | null {
  const date = parseDateInput(
    /[:.]/.test(text) ? text : `${text} 00:00`,
    sentAt,
  );
  return date && date <= sentAt ? date : null;
}

/** เงินที่มีอยู่เดิมต้องลงก่อนรายการแรก ไม่อย่างนั้นวันก่อนหน้าจะดูเหมือนติดลบแล้วหักเงินออมไป */
async function beforeFirst(db: Db, now: Date): Promise<Date> {
  return periodRange((await firstTransactionDay(db)) ?? dayKey(now)).from;
}

/** /income และ /expense */
export function createManualCommands(
  db: Db,
  deliver: (
    interaction: ChatInputCommandInteraction,
    body: Reply,
  ) => Promise<unknown>,
  logError: (error: unknown) => void,
) {
  return async (interaction: ChatInputCommandInteraction): Promise<void> => {
    const entryOf = COMMANDS.get(interaction.commandName);
    if (!entryOf) return;
    const { options, createdAt } = interaction;
    const reject = async (problem: string) => {
      await interaction.reply({
        content: `${problem} (ยังไม่ได้บันทึก)`,
        flags: MessageFlags.Ephemeral,
      });
    };

    const amountSatang = parseBaht(options.getString("amount", true));
    if (amountSatang === null)
      return reject("จำนวนเงินไม่ถูกต้อง ใส่เป็นตัวเลข เช่น 1,250.50");
    const entry = entryOf(options);
    if (typeof entry === "string") return reject(entry);
    const dateText = options.getString("date");
    const typedDate = dateText === null ? null : parseDay(dateText, createdAt);
    if (dateText !== null && !typedDate)
      return reject("วันที่ไม่ถูกต้องหรือยังมาไม่ถึง ใส่แบบ 25/12/2569");

    await interaction.deferReply();
    const tx = await saveManual(db, interaction.id, {
      type: entry.type,
      category: entry.category,
      amountSatang,
      occurredAt:
        typedDate ??
        (entry.type === "transfer"
          ? await beforeFirst(db, createdAt)
          : createdAt),
      note: cleanText(options.getString("note"), NOTE_MAX),
    });
    // บันทึกแล้ว ถ้าหารายการคล้ายกันหรือตอบไม่ได้ ห้ามบอกว่าไม่สำเร็จ เพราะพิมพ์ซ้ำจะกลายเป็นสองรายการ
    const similar =
      entry.type === "transfer"
        ? undefined
        : await findSimilar(db, tx, { except: tx.id }).catch(
            (error: unknown) => {
              logError(error);
              return undefined;
            },
          );
    await deliver(
      interaction,
      txMessage(
        tx,
        similar &&
          `บันทึกให้แล้ว แต่อาจเป็นเงินก้อนเดียวกับที่บันทึกไว้แล้ว: ${txLine(similar)} ถ้าใช่ กด "ลบ" ใต้ข้อความนี้`,
      ),
    ).catch(logError);
  };
}
