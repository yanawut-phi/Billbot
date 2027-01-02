import { EmbedBuilder } from "discord.js";
import { dayKey, thai } from "../lib/dates";
import type { Db } from "../lib/db/client";
import type { BankMailRow } from "../lib/db/schema";
import { accountLabel } from "../lib/mail/accounts";
import { compareWithSlips, type MailTx } from "../lib/mail/match";
import { formatBaht } from "../lib/money";
import { formatPeriod, periodRange } from "../lib/periods";
import { getState, setState } from "../lib/state";
import { fitLines, plain } from "./ui";

/** รอบล่าสุดที่ส่งแล้ว รายงานครอบคลุมอีเมลที่อ่านก่อนต้นวันนั้น */
const LAST = "last_mail_report";
/** รอถึงแปดโมง เพื่อให้เจ้าของมีเวลาส่งสลิปของเมื่อคืน */
const REPORT_HOUR = 8;

/** วันของรอบล่าสุดที่ถึงเวลาส่งแล้ว ก่อนแปดโมงยังเป็นรอบของเมื่อวาน */
export const reportDay = (now: Date) =>
  dayKey(new Date(now.getTime() - REPORT_HOUR * 60 * 60_000));

const day = thai({ day: "numeric", month: "short" });
const time = thai({ hour: "2-digit", minute: "2-digit" });

function missingLine(mail: MailTx): string {
  const out = mail.direction === "out";
  const other = [
    mail.counterName ?? accountLabel(mail.counterAccount),
    mail.counterBank,
  ]
    .filter((part) => part != null)
    .join(" ");
  return [
    `• ${day.format(mail.occurredAt)}`,
    mail.timeGuessed ? "(อ่านเวลาไม่ออก)" : time.format(mail.occurredAt),
    mail.bank,
    `${out ? "-" : "+"}${formatBaht(mail.amountSatang)}`,
    other && `${out ? "ไปยัง" : "จาก"} ${plain(other)}`,
  ]
    .filter(Boolean)
    .join(" ");
}

const OTHERS: [string, string, BankMailRow["outcome"][]][] = [
  ["ลบหลังบันทึก", "รายการ", ["saved", "matched"]],
  ["อ่านไม่ออก", "ฉบับ", ["unreadable"]],
  ["รออ่าน", "ฉบับ", ["waiting"]],
  ["ไม่ใช่รายการเงิน", "ฉบับ", ["not_transaction"]],
];

/** ส่งรายงานเทียบอีเมลธนาคารกับรายการที่บันทึกวันละครั้ง ถ้าไม่มีอีเมลเลยจะไม่ส่ง ไม่แก้รายการเงิน */
export async function sendMailReport(
  db: Db,
  send: (body: { embeds: EmbedBuilder[] }) => Promise<unknown>,
  now = new Date(),
): Promise<void> {
  const round = reportDay(now);
  const last = await getState(db, LAST);
  const { matched, missing, others } = await compareWithSlips(db, {
    from: last ? periodRange(last).from : null,
    to: periodRange(round).from,
  });
  const total = matched.length + missing.length;
  const days = [...matched, ...missing, ...others]
    .map((mail) => dayKey(mail.processedAt))
    .sort();
  if (days.length === 0) return;

  const period = [...new Set([days[0]!, days.at(-1)!])]
    .map(formatPeriod)
    .join(" ถึง ");
  const description = [
    total > 0 &&
      `อีเมลแจ้ง ${total} รายการ บันทึกแล้ว ${matched.length} ยังไม่บันทึก ${missing.length}`,
    ...OTHERS.map(([label, unit, outcomes]) => {
      const count = others.filter((m) => outcomes.includes(m.outcome)).length;
      return count > 0 && `${label} ${count} ${unit}`;
    }),
    missing.length > 0 &&
      `\nยังไม่ได้บันทึก กดปุ่มใต้อีเมลหรือส่งสลิปในห้องสลิปได้\n${fitLines(missing.map(missingLine), "รายการ")}`,
  ]
    .filter(Boolean)
    .join("\n");
  await send({
    embeds: [
      new EmbedBuilder()
        .setColor(0x7c6cf0)
        .setTitle(`เทียบอีเมลธนาคารกับรายการที่บันทึก ${period}`)
        .setDescription(description)
        .setFooter({
          text: "นับตามวันที่บอทอ่านอีเมล รายงานนี้ไม่แก้รายการที่บันทึกไว้",
        }),
    ],
  });
  await setState(db, LAST, round);
}
