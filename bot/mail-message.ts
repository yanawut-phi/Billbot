import { ButtonStyle, EmbedBuilder } from "discord.js";
import { kindLabel, type TxType } from "../lib/categories";
import { dayKey, formatDateTime } from "../lib/dates";
import {
  accountLabel,
  ownAccountKind,
  type OwnAccount,
} from "../lib/mail/accounts";
import type { MailReading } from "../lib/mail/check";
import { isAtSavings, type MailPlan } from "../lib/mail/plan";
import { formatBaht } from "../lib/money";
import { customId } from "./custom-id";
import type { Reply } from "./messages";
import { txLine } from "./tx-line";
import { button, COLOR, plain, row, SIGN } from "./ui";

const KIND = { spending: "ใช้จ่าย", saving: "ออม" };
const join = (...parts: (string | null | undefined)[]) =>
  plain(parts.filter(Boolean).join(" · ")).slice(0, 1000);

/** ใช้ทั้งก่อนและหลังกดบันทึก เจ้าของจะได้รู้ว่าหมวดไม่ได้มาจาก AI */
export const rememberedNote = (category: string) =>
  `ใช้หมวด${category} ตามที่คุณเคยแก้ให้ผู้รับนี้`;

/** ไม่บอกแล้วเจ้าของจะสงสัยว่าทำไมคงเหลือไม่เปลี่ยน */
export const savingsNote = (type: TxType) =>
  type === "expense"
    ? "จ่ายจากบัญชีออม จึงหักจากเงินออม ไม่ใช่คงเหลือ"
    : "รับเข้าบัญชีออม จึงเพิ่มในเงินออม ไม่ใช่คงเหลือ";

function status(plans: MailPlan[]): string {
  const left = plans.filter((plan) => !plan.recorded).length;
  if (left === plans.length) return "ยังไม่ได้บันทึก กดปุ่มถ้าต้องการบันทึก";
  if (left > 0) return "กดปุ่มเพื่อบันทึกรายการที่ยังไม่ได้บันทึก";
  return plans.length > 1 ? "ทุกรายการบันทึกไว้แล้ว" : "รายการนี้บันทึกไว้แล้ว";
}

/** ทุกรายการในอีเมลหนึ่งฉบับ พร้อมปุ่มบันทึกของแต่ละรายการที่ยังไม่มีในระบบ */
export function mailMessage(plans: MailPlan[], accounts: OwnAccount[]): Reply {
  const many = plans.length > 1;
  const buttons = plans.flatMap(({ mail, category, recorded, similar }, i) =>
    recorded
      ? []
      : button(
          // ข้อความนี้เตือนเรื่องยอดซ้ำแล้ว กดครั้งเดียวจึงบันทึกได้เลย
          customId.saveMail(mail.mailId, category, !!similar),
          many
            ? `บันทึก ${i + 1} (${formatBaht(mail.amountSatang)})`
            : "บันทึก",
          ButtonStyle.Primary,
        ),
  );
  return {
    content: [
      many && `อีเมลนี้มี ${plans.length} รายการ`,
      `อ่านจากอีเมล ${status(plans)}`,
      ...new Set(plans.flatMap((plan) => notesOf(plan, accounts))),
    ]
      .filter(Boolean)
      .join("\n")
      .slice(0, 2000)
      // จุดตัดอาจตกกลางอีโมจิ
      .toWellFormed(),
    embeds: plans.map((plan) => embedOf(plan, accounts)),
    components: buttons.length ? [row(...buttons)] : [],
  };
}

/** อ่านไม่ได้เพราะเรื่องชั่วคราวหรือค่าตั้งผิด อ่านใหม่ได้เองเมื่อแก้แล้ว */
export type Waiting = { kind: "waiting"; reason: string };

/** ข้อความของฉบับที่ไม่มีรายการให้บันทึก */
export function noItemMessage(
  reading: MailReading | Waiting,
  retry: Reply["components"],
): Reply {
  switch (reading.kind) {
    case "unreadable":
      return {
        content: `อ่านอีเมลฉบับนี้ไม่ออก: ${reading.reason}`,
        components: retry,
      };
    case "waiting":
      return {
        content: `ยังไม่ได้อ่านอีเมลฉบับนี้ บอทจะลองใหม่เอง\n${reading.reason}`,
        components: retry,
      };
    default:
      return { content: "อีเมลฉบับนี้ไม่ใช่รายการเงิน" };
  }
}

function embedOf(
  { mail, kind, leg, recorded }: MailPlan,
  accounts: OwnAccount[],
): EmbedBuilder {
  const { bank, ownAccount } = mail;
  const ownKind = ownAccountKind(accounts, bank, ownAccount);
  const own = join(
    bank,
    ownAccount &&
      `${accountLabel(ownAccount)}${ownKind ? ` (${KIND[ownKind]})` : ""}`,
  );
  const other =
    join(
      mail.counterName,
      mail.counterBank,
      accountLabel(mail.counterAccount),
    ) ||
    join(leg?.bank, leg && accountLabel(leg.ownAccount)) ||
    "อีเมลไม่ได้บอก";
  const out = mail.direction === "out";
  const embed = new EmbedBuilder()
    .setColor(COLOR[kind.type])
    .setTitle(
      `${kindLabel(kind)} ${SIGN[kind.type]}${formatBaht(mail.amountSatang)} บาท`,
    )
    .addFields(
      { name: "จาก", value: out ? own : other, inline: true },
      { name: "ไปยัง", value: out ? other : own, inline: true },
      { name: "วันเวลา", value: formatDateTime(mail.occurredAt) },
      { name: "หมวดหมู่", value: kind.category, inline: true },
    );
  // ให้เจ้าของเห็นว่าจับคู่กับรายการไหน เผื่อจับผิด
  if (recorded)
    embed.addFields({ name: "ตรงกับที่บันทึกไว้", value: txLine(recorded) });
  return embed;
}

function notesOf(plan: MailPlan, accounts: OwnAccount[]): string[] {
  const { mail, kind, recorded, merge, similar } = plan;
  const { bank, ownAccount } = mail;
  const { type } = recorded ?? kind;
  const notes = [
    isAtSavings(mail, type) && savingsNote(type),
    mail.timeGuessed &&
      "อ่านวันเวลาในอีเมลไม่ออก เวลาที่เห็นจึงอาจไม่ตรง และเทียบกับสลิปไม่ได้",
    !recorded && plan.remembered && rememberedNote(kind.category),
    merge &&
      `อีเมลของอีกบัญชีบันทึกเป็น${kindLabel(merge)}ไว้แล้ว ถ้ากดบันทึก รายการนั้นจะเปลี่ยนเป็น${kindLabel(kind)} ไม่เพิ่มรายการใหม่`,
    similar &&
      `${
        dayKey(similar.occurredAt) === dayKey(mail.occurredAt) &&
        similar.amountSatang === mail.amountSatang
          ? "วันเดียวกันมียอดเท่ากันบันทึกไว้แล้ว"
          : "รายการประจำของรอบนี้บันทึกไว้แล้ว"
      }: ${txLine(similar)} ถ้าเป็นรายการเดียวกัน ไม่ต้องกดบันทึก`,
    ownAccount &&
      !ownAccountKind(accounts, bank, ownAccount) &&
      `ยังไม่รู้จักบัญชีนี้ของคุณ เพิ่ม \`${bank}/${ownAccount}\` ใน \`OWN_ACCOUNTS\` พร้อมบอกว่าใช้จ่ายหรือออม`,
  ];
  return notes.filter((note): note is string => !!note);
}
