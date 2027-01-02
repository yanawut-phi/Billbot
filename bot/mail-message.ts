import { EmbedBuilder } from "discord.js";
import { kindLabel } from "../lib/categories";
import { formatDateTime } from "../lib/dates";
import {
  classifyMail,
  ownAccountKind,
  type OwnAccount,
} from "../lib/mail/accounts";
import type { MailTransaction } from "../lib/mail/check";
import { formatBaht } from "../lib/money";
import type { Reply } from "./messages";
import { COLOR, plain, SIGN } from "./ui";

const KIND = { spending: "ใช้จ่าย", saving: "ออม" };
const ending = (account: string | null) => account && `บัญชีลงท้าย ${account}`;
const join = (...parts: (string | null)[]) =>
  plain(parts.filter(Boolean).join(" · ")).slice(0, 1000);

/**
 * สิ่งที่แสดงได้จากอีเมล
 * category เป็น null เมื่อตอบจากที่จำไว้ในฐานข้อมูล ซึ่งไม่เก็บหมวดที่ AI เลือก
 */
type ShownMail = Omit<MailTransaction, "category" | "reference" | "kind"> & {
  category: MailTransaction["category"] | null;
};

/** ทุกรายการในอีเมลหนึ่งฉบับ ในโหมดแจ้งอย่างเดียวไม่มีปุ่มเพราะยังไม่มีรายการให้แก้ */
export function mailMessage(mails: ShownMail[], accounts: OwnAccount[]): Reply {
  const items = mails.map((mail) => describeItem(mail, accounts));
  return {
    content: [
      mails.length > 1 && `อีเมลนี้มี ${mails.length} รายการ`,
      "ทดสอบ ยังไม่ได้บันทึก อ่านจากอีเมลได้ตามนี้",
      ...new Set(items.flatMap(({ notes }) => notes)),
    ]
      .filter(Boolean)
      .join("\n"),
    embeds: items.map(({ embed }) => embed),
  };
}

function describeItem(
  mail: ShownMail,
  accounts: OwnAccount[],
): { embed: EmbedBuilder; notes: (string | false | null)[] } {
  const { bank, ownAccount, counterparty } = mail;
  const kind = ownAccountKind(accounts, bank, ownAccount);
  const tx = classifyMail(
    { ...mail, category: mail.category ?? "อื่นๆ" },
    accounts,
  );
  const own = join(
    bank,
    ownAccount && `${ending(ownAccount)}${kind ? ` (${KIND[kind]})` : ""}`,
  );
  const other =
    join(counterparty.name, counterparty.bank, ending(counterparty.account)) ||
    "อีเมลไม่ได้บอก";
  const out = mail.direction === "out";
  const embed = new EmbedBuilder()
    .setColor(COLOR[tx.type])
    .setTitle(
      `${kindLabel(tx)} ${SIGN[tx.type]}${formatBaht(mail.amountSatang)} บาท`,
    )
    .addFields(
      { name: "จาก", value: out ? own : other, inline: true },
      { name: "ไปยัง", value: out ? other : own, inline: true },
      { name: "วันเวลา", value: formatDateTime(mail.occurredAt) },
    );
  if (mail.category || tx.type === "transfer")
    embed.addFields({ name: "หมวดหมู่", value: tx.category, inline: true });
  return {
    embed,
    notes: [
      mail.timeGuessed && "อ่านวันเวลาในอีเมลไม่ออก เวลาที่เห็นจึงอาจไม่ตรง",
      ownAccount &&
        !kind &&
        `ยังไม่รู้จักบัญชีนี้ของคุณ เพิ่ม \`${bank}/${ownAccount}\` ใน \`OWN_ACCOUNTS\` พร้อมบอกว่าใช้จ่ายหรือออม`,
    ],
  };
}
