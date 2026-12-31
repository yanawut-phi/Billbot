import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import {
  LEVEL,
  loadBudgets,
  markAlerted,
  removeBudget,
  setBudget,
  type BudgetStatus,
} from "../lib/budgets";
import { EXPENSE_CATEGORIES, isExpenseCategory } from "../lib/categories";
import { monthKey } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { formatBaht, parseBaht } from "../lib/money";
import { formatPeriod } from "../lib/periods";
import { arabicDigits } from "../lib/text";

const COLOR = { calm: 0x7c6cf0, near: 0xfbb315, over: 0xd9534f };

export const budgetCommandDefinition = new SlashCommandBuilder()
  .setName("budget")
  .setDescription("ตั้งงบต่อเดือนของแต่ละหมวด หรือดูงบทั้งหมดถ้าไม่ใส่อะไร")
  .addStringOption((o) =>
    o
      .setName("category")
      .setDescription("หมวดหมู่ที่จะตั้งงบ")
      .addChoices(EXPENSE_CATEGORIES.map((c) => ({ name: c, value: c }))),
  )
  .addStringOption((o) =>
    o
      .setName("amount")
      .setDescription("งบต่อเดือน เช่น 4,000 (ใส่ 0 เพื่อยกเลิก)"),
  );

/** key เป็นวันหรือเดือนก็ได้ งบเป็นของทั้งเดือนเสมอ */
export const budgetTitle = (key: string) =>
  `งบเดือน${formatPeriod(key.slice(0, 7))}`;

export const budgetLines = (rows: BudgetStatus[]) =>
  rows
    .map(({ category, limit, spent }) => {
      // ปัดลง ไม่ให้ขึ้น 100% ทั้งที่ยังเหลือ
      const percent = Math.floor((spent / limit) * 100);
      const left = limit - spent;
      return `${category} ${formatBaht(spent)} จาก ${formatBaht(limit)} (${percent}%) ${left < 0 ? "เกิน" : "เหลือ"} ${formatBaht(Math.abs(left))}`;
    })
    .join("\n");

export function createBudgetCommand(db: Db) {
  return async (interaction: ChatInputCommandInteraction): Promise<void> => {
    const { options, createdAt } = interaction;
    const reject = async (problem: string) => {
      await interaction.reply({
        content: `${problem} (ยังไม่ได้เปลี่ยนงบ)`,
        flags: MessageFlags.Ephemeral,
      });
    };
    const category = options.getString("category");
    const amount = options.getString("amount");
    let content: string | undefined;

    if (category === null && amount === null) await interaction.deferReply();
    else if (category === null) return reject("เลือก category ที่จะตั้งงบด้วย");
    else if (!isExpenseCategory(category)) return reject("หมวดหมู่ไม่ถูกต้อง");
    else if (amount === null)
      return reject("ใส่ amount เป็นงบต่อเดือนด้วย หรือใส่ 0 เพื่อยกเลิก");
    else if (/^\s*0+(\.0+)?\s*$/.test(arabicDigits(amount))) {
      await interaction.deferReply();
      content = (await removeBudget(db, category))
        ? `ยกเลิกงบ${category}แล้ว`
        : `ไม่ได้ตั้งงบ${category}ไว้`;
    } else {
      const limit = parseBaht(amount);
      if (limit === null)
        return reject("จำนวนเงินไม่ถูกต้อง ใส่เป็นตัวเลข เช่น 4,000");
      await interaction.deferReply();
      await setBudget(db, category, limit, createdAt);
      content = `ตั้งงบ${category}เดือนละ ${formatBaht(limit)} บาทแล้ว`;
    }

    const month = monthKey(createdAt);
    const rows = await loadBudgets(db, month);
    await interaction.editReply(
      rows.length
        ? {
            content,
            embeds: [
              new EmbedBuilder()
                .setColor(COLOR.calm)
                .setTitle(budgetTitle(month))
                .setDescription(budgetLines(rows)),
            ],
          }
        : {
            content: [
              content,
              "ยังไม่ได้ตั้งงบ ตั้งได้ด้วย `/budget` เช่น หมวดอาหาร 4,000",
            ]
              .filter(Boolean)
              .join("\n"),
          },
    );
  };
}

/** เตือนเฉพาะหมวดที่เพิ่งขึ้นระดับ จำหลังส่งสำเร็จ ถ้าส่งไม่ได้รอบหน้าจึงเตือนใหม่ */
export async function sendBudgetAlerts(
  db: Db,
  send: (body: { embeds: EmbedBuilder[] }) => Promise<unknown>,
  now = new Date(),
): Promise<void> {
  const month = monthKey(now);
  const rows = await loadBudgets(db, month);
  const risen = rows.filter((b) => b.level > b.alerted);
  if (risen.length) {
    const over = risen.some((b) => b.level === LEVEL.over);
    await send({
      embeds: [
        new EmbedBuilder()
          .setColor(over ? COLOR.over : COLOR.near)
          .setTitle(
            `${over ? "เกินงบแล้ว" : "ใกล้เต็มงบแล้ว"} ${formatPeriod(month)}`,
          )
          .setDescription(budgetLines(risen)),
      ],
    });
  }
  await markAlerted(db, month, rows);
}
