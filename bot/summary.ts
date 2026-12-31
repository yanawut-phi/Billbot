import { EmbedBuilder } from "discord.js";
import { eq } from "drizzle-orm";
import { loadBudgets, type BudgetStatus } from "../lib/budgets";
import { dayKey } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { botState } from "../lib/db/schema";
import { formatBaht } from "../lib/money";
import { loadOverview, percentChange, type Overview } from "../lib/overview";
import {
  finishedSince,
  formatPeriod,
  unitOf,
  type PeriodUnit,
} from "../lib/periods";
import { budgetLines, budgetTitle } from "./budget";
import { setState } from "./state";

/** ช่วงล่าสุดที่ส่งสรุปไปแล้ว */
const LAST = "last_summary";

const WORDS: Record<
  PeriodUnit,
  { title: string; before: string; average?: string }
> = {
  day: { title: "สรุปวันที่ ", before: "วันก่อนหน้า" },
  month: {
    title: "สรุปเดือน",
    before: "เดือนก่อนหน้า",
    average: "เฉลี่ยวันละ",
  },
  year: { title: "สรุป", before: "ปีก่อนหน้า", average: "เฉลี่ยเดือนละ" },
};

const share = (part: number, whole: number) =>
  `${Math.round((part / whole) * 100) || "<1"}%`;

/** เป็น null เมื่อไม่มียอดเดิมให้เทียบ */
function change(now: number, was: number, before: string): string | null {
  const percent = percentChange(now, was);
  if (percent === null) return null;
  const rounded = Math.round(percent);
  if (rounded === 0) return `ใกล้เคียง${before}`;
  return `${rounded > 0 ? "เพิ่มขึ้น" : "ลดลง"} ${Math.abs(rounded)}% จาก${before}`;
}

export function summaryMessage(
  key: string,
  o: Overview,
  budgets: BudgetStatus[],
) {
  const { title, before, average } = WORDS[unitOf(key)];
  const lines = (...parts: (string | null | false)[]) =>
    parts.filter(Boolean).join("\n");
  const flow = (kind: "income" | "expense") =>
    lines(
      formatBaht(o[kind]),
      o.previous && change(o[kind], o.previous[kind], before),
    );

  const embed = new EmbedBuilder()
    .setColor(0x7c6cf0)
    .setTitle(`${title}${formatPeriod(key)}`)
    .addFields(
      { name: "รายรับ", value: flow("income"), inline: true },
      { name: "รายจ่าย", value: flow("expense"), inline: true },
      { name: "เก็บออม", value: formatBaht(o.savings), inline: true },
      { name: "คงเหลือสะสม", value: formatBaht(o.ready), inline: true },
      {
        name: "เงินออมสะสม",
        value: lines(
          formatBaht(o.saved),
          o.pulled > 0 && `ดึงมาใช้ ${formatBaht(o.pulled)}`,
        ),
        inline: true,
      },
    )
    .setFooter({
      text: "หน่วยเป็นบาท ยอด ณ ตอนที่ส่ง ถ้าเพิ่มหรือแก้รายการทีหลังให้ดูบนเว็บ",
    });
  const note = lines(
    o.count === 0 && "ไม่มีรายการในช่วงนี้",
    o.pendingCount > 0 &&
      `ยังมี ${o.pendingCount} รายการรอระบุประเภท จึงยังไม่รวมในยอด`,
  );
  if (note) embed.setDescription(note);
  if (o.expense > 0) {
    if (average && o.peak)
      embed.addFields(
        { name: average, value: formatBaht(o.average), inline: true },
        {
          name: "จ่ายมากที่สุด",
          value: lines(formatPeriod(o.peak.key), formatBaht(o.peak.expense)),
          inline: true,
        },
      );
    embed.addFields({
      name: "จ่ายไปกับ",
      value: o.byCategory
        .map(
          ({ category, total }) =>
            `${category} ${formatBaht(total)} (${share(total, o.expense)})`,
        )
        .join("\n"),
    });
  }
  if (budgets.length)
    embed.addFields({ name: budgetTitle(key), value: budgetLines(budgets) });
  return { embeds: [embed] };
}

/** ส่งสรุปของทุกช่วงที่จบแล้วแต่ยังไม่ได้ส่ง จำทีละอัน ถ้าพลาดกลางทางรอบหน้าจึงทำต่อจากเดิม */
export async function sendSummaries(
  db: Db,
  send: (body: ReturnType<typeof summaryMessage>) => Promise<unknown>,
  now = new Date(),
): Promise<void> {
  const today = dayKey(now);
  const [last] = await db.select().from(botState).where(eq(botState.key, LAST));
  for (const key of finishedSince(last?.value ?? null, today)) {
    // งบเป็นรายเดือน จึงไม่มีในสรุปรายปี
    const budgets = unitOf(key) === "year" ? [] : await loadBudgets(db, key);
    await send(
      summaryMessage(key, await loadOverview(db, key, today), budgets),
    );
    await setState(db, LAST, key);
  }
}
