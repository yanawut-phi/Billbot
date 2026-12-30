import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  escapeMarkdown,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import {
  CATEGORIES,
  TX_TYPES,
  TYPE_LABEL,
  type TxType,
} from "../lib/categories";
import { formatDateInput, formatDateTime } from "../lib/dates";
import type { Transaction } from "../lib/db/schema";
import { formatBaht } from "../lib/money";

const COLOR: Record<TxType, number> = {
  income: 0x1f8a5b,
  expense: 0xb4423c,
  transfer: 0x5b6b7a,
  pending: 0xd99a1c,
};
const SIGN: Record<TxType, string> = {
  income: "+",
  expense: "-",
  transfer: "",
  pending: "",
};

const party = (name: string | null, bank: string | null) =>
  escapeMarkdown([name ?? "ไม่ทราบชื่อ", bank].filter(Boolean).join(" · ")).slice(
    0,
    1000,
  );

const button = (id: string, label: string, style: ButtonStyle) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const row = (...buttons: ButtonBuilder[]) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);

export function txMessage(tx: Transaction, heading?: string) {
  const embed = new EmbedBuilder()
    .setColor(COLOR[tx.type])
    .setTitle(
      `${TYPE_LABEL[tx.type]} ${SIGN[tx.type]}${formatBaht(tx.amountSatang)} บาท`,
    )
    .addFields(
      { name: "จาก", value: party(tx.senderName, tx.senderBank), inline: true },
      {
        name: "ไปยัง",
        value: party(tx.receiverName, tx.receiverBank),
        inline: true,
      },
      { name: "วันเวลา", value: formatDateTime(tx.occurredAt) },
      { name: "หมวดหมู่", value: tx.category, inline: true },
    );
  if (tx.note)
    embed.addFields({
      name: "โน้ต",
      value: escapeMarkdown(tx.note).slice(0, 1000),
      inline: true,
    });
  if (tx.reference)
    embed.setFooter({ text: `อ้างอิง ${tx.reference}`.slice(0, 2000) });

  const components = [
    row(
      button(`edit:${tx.id}`, "แก้ไข", ButtonStyle.Secondary),
      button(`delete:${tx.id}`, "ลบ", ButtonStyle.Secondary),
    ),
  ];
  if (tx.type === "pending") {
    components.unshift(
      row(
        button(`type-income:${tx.id}`, "รายรับ", ButtonStyle.Success),
        button(`type-expense:${tx.id}`, "รายจ่าย", ButtonStyle.Danger),
        button(`type-transfer:${tx.id}`, "โอนให้ตัวเอง", ButtonStyle.Primary),
      ),
    );
  }
  const ask =
    tx.type === "pending"
      ? "บันทึกแล้ว แต่ไม่แน่ใจว่าเป็นรายรับหรือรายจ่าย เลือกให้หน่อย"
      : "";
  return {
    content: [heading, ask].filter(Boolean).join("\n"),
    embeds: [embed],
    components,
  };
}

export const confirmDelete = (id: string) => [
  row(
    button(`delete-yes:${id}`, "ยืนยันลบ", ButtonStyle.Danger),
    button(`delete-no:${id}`, "ไม่ลบ", ButtonStyle.Secondary),
  ),
];

/** ระบุรูปด้วย เพราะหนึ่งข้อความมีได้หลายรูป และควรลองใหม่เฉพาะรูปที่พลาด */
export const retryRow = (messageId: string, attachmentId: string) => [
  row(
    button(
      `retry:${messageId}:${attachmentId}`,
      "ลองอ่านใหม่",
      ButtonStyle.Primary,
    ),
  ),
];

export function editModal(tx: Transaction): ModalBuilder {
  const text = (id: string, value: string, max: number, required: boolean) =>
    new TextInputBuilder()
      .setCustomId(id)
      .setStyle(TextInputStyle.Short)
      .setValue(value.slice(0, max))
      .setMaxLength(max)
      .setRequired(required);
  const select = (
    id: string,
    options: { label: string; value: string }[],
    current: string,
  ) =>
    new StringSelectMenuBuilder()
      .setCustomId(id)
      .addOptions(options.map((o) => ({ ...o, default: o.value === current })));
  const types = TX_TYPES.filter(
    (t) => t !== "pending" || tx.type === "pending",
  );

  return new ModalBuilder()
    .setCustomId(`save:${tx.id}`)
    .setTitle("แก้ไขรายการ")
    .addLabelComponents(
      new LabelBuilder().setLabel("ประเภท").setStringSelectMenuComponent(
        select(
          "type",
          types.map((t) => ({ label: TYPE_LABEL[t], value: t })),
          tx.type,
        ),
      ),
      new LabelBuilder()
        .setLabel("จำนวนเงิน (บาท)")
        .setTextInputComponent(
          text("amount", formatBaht(tx.amountSatang), 20, true),
        ),
      new LabelBuilder()
        .setLabel("วันเวลา")
        .setDescription("เช่น 30/12/2569 14:05")
        .setTextInputComponent(
          text("date", formatDateInput(tx.occurredAt), 20, true),
        ),
      new LabelBuilder().setLabel("หมวดหมู่").setStringSelectMenuComponent(
        select(
          "category",
          CATEGORIES.map((c) => ({ label: c, value: c })),
          tx.category,
        ),
      ),
      new LabelBuilder()
        .setLabel("โน้ต")
        .setTextInputComponent(text("note", tx.note ?? "", 200, false)),
    );
}
