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
 * สิ่งที่อ่านได้จากอีเมลในโหมดแจ้งอย่างเดียว ไม่มีปุ่มเพราะยังไม่มีรายการให้แก้
 * category เป็น null เมื่อตอบจากที่จำไว้ในฐานข้อมูล ซึ่งไม่เก็บหมวดที่ AI เลือก
 */
export function mailMessage(
  mail: Omit<MailTransaction, "category" | "reference" | "kind"> & {
    category: MailTransaction["category"] | null;
  },
  accounts: OwnAccount[],
): Reply {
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
    content: [
      "ทดสอบ ยังไม่ได้บันทึก อ่านจากอีเมลได้ตามนี้",
      mail.timeGuessed && "อ่านวันเวลาในอีเมลไม่ออก เวลาที่เห็นจึงอาจไม่ตรง",
      ownAccount &&
        !kind &&
        `ยังไม่รู้จักบัญชีนี้ของคุณ เพิ่ม \`${bank}/${ownAccount}\` ใน \`OWN_ACCOUNTS\` พร้อมบอกว่าใช้จ่ายหรือออม`,
    ]
      .filter(Boolean)
      .join("\n"),
    embeds: [embed],
  };
}
