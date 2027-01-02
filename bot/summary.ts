import { EmbedBuilder } from "discord.js";
import { loadBudgets, type BudgetStatus } from "../lib/budgets";
import { dayKey } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { describeError } from "../lib/errors";
import { formatBaht } from "../lib/money";
import { loadOverview, percentChange, type Overview } from "../lib/overview";
import {
  finishedSince,
  formatPeriod,
  unitOf,
  type PeriodUnit,
} from "../lib/periods";
import { budgetLines, budgetTitle } from "./budget";
import { drawBars, type DrawBars } from "./chart";
import { getState, setState } from "../lib/state";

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

const CHART_FILE = "chart.png";

/** รายวันเห็นทั้งเดือนจนถึงวันนั้น เป็น null เมื่อไม่มีรายจ่ายให้วาด */
function chartOf(key: string, o: Overview) {
  const unit = unitOf(key);
  const bars = o.points.map((p) => ({
    label: String(Number(p.key.slice(-2))),
    value: unit === "day" && p.key > key ? 0 : p.expense,
  }));
  if (bars.every((b) => b.value === 0)) return null;
  const marked = unit === "day" ? key : o.peak!.key;
  const name = `แท่งสว่างคือ ${formatPeriod(marked)}`;
  return {
    bars,
    marked: o.points.findIndex((p) => p.key === marked),
    title: `กราฟรายจ่ายแต่ละ${unit === "year" ? "เดือน" : "วัน"}`,
    caption:
      unit !== "day"
        ? `${name} ซึ่งจ่ายมากที่สุด`
        : o.expense > 0
          ? name
          : `${formatPeriod(marked)} ไม่มีรายจ่าย`,
  };
}

/** draw เป็น null เมื่อแนบรูปในห้องนั้นไม่ได้ */
async function summaryMessage(
  key: string,
  o: Overview,
  budgets: BudgetStatus[],
  draw: DrawBars | null,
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
          o.savingsOut > 0 && `จ่ายตรง ${formatBaht(o.savingsOut)}`,
          o.savingsIn > 0 && `รับตรง ${formatBaht(o.savingsIn)}`,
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

  const chart = draw && chartOf(key, o);
  const image =
    chart &&
    (await draw(chart.bars, chart.marked).catch((error: unknown) => {
      // กราฟเป็นของเสริม ต้องไม่ทำให้ยอดส่งไม่ออก
      console.error(`วาดกราฟไม่สำเร็จ ส่งแต่ข้อความ: ${describeError(error)}`);
      return null;
    }));
  if (!image) return { embeds: [embed], files: [] };
  // Discord วางรูปไว้ล่างสุด คำอธิบายจึงต้องเป็นหัวข้อสุดท้าย
  embed
    .addFields({ name: chart.title, value: chart.caption })
    .setImage(`attachment://${CHART_FILE}`);
  return {
    embeds: [embed],
    files: [
      {
        attachment: image,
        name: CHART_FILE,
        description: `${chart.title} ${chart.caption}`,
      },
    ],
  };
}

/** ส่งสรุปของทุกช่วงที่จบแล้วแต่ยังไม่ได้ส่ง จำทีละอัน ถ้าพลาดกลางทางรอบหน้าจึงทำต่อจากเดิม */
export async function sendSummaries(
  db: Db,
  send: (body: Awaited<ReturnType<typeof summaryMessage>>) => Promise<unknown>,
  now = new Date(),
  draw: DrawBars | null = drawBars,
): Promise<void> {
  const today = dayKey(now);
  const last = await getState(db, LAST);
  for (const key of finishedSince(last, today)) {
    // งบเป็นรายเดือน จึงไม่มีในสรุปรายปี
    const budgets = unitOf(key) === "year" ? [] : await loadBudgets(db, key);
    const overview = await loadOverview(db, key, today);
    await send(await summaryMessage(key, overview, budgets, draw));
    await setState(db, LAST, key);
  }
}
