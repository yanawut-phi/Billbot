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
  isOwnMoney,
  isSavings,
  kindLabel,
  SAVINGS,
  TX_TYPES,
  TYPE_LABEL,
  WITHDRAWAL,
  type TxType,
} from "../lib/categories";
import { formatDateInput, formatDateTime } from "../lib/dates";
import type { Transaction } from "../lib/db/schema";
import { formatBaht } from "../lib/money";
import { isManual, NOTE_MAX } from "../lib/transactions";
import { customId } from "./custom-id";

export const COLOR: Record<TxType, number> = {
  income: 0x1f8a5b,
  expense: 0xb4423c,
  transfer: 0x5b6b7a,
  pending: 0xd99a1c,
};
export const SIGN: Record<TxType, string> = {
  income: "+",
  expense: "-",
  transfer: "",
  pending: "",
};

/** maskedLink กันข้อความบนสลิปกลายเป็นลิงก์ที่ซ่อนปลายทาง */
export const plain = (text: string) =>
  escapeMarkdown(text, { maskedLink: true });
/** รวมเป็นรายการเท่าที่ Discord รับได้ (คำอธิบายยาวไม่เกิน 4,096 ตัว) ที่เหลือบอกเป็นจำนวน */
export function fitLines(all: string[], unit: string): string {
  const lines: string[] = [];
  let length = 0;
  for (const text of all) {
    length += text.length + 1;
    if (length > 3800) break;
    lines.push(text);
  }
  const hidden = all.length - lines.length;
  if (hidden) lines.push(`และอีก ${hidden} ${unit}`);
  return lines.join("\n");
}
const party = (name: string | null, bank: string | null) =>
  plain([name ?? "ไม่ทราบชื่อ", bank].filter(Boolean).join(" · ")).slice(
    0,
    1000,
  );

export const button = (id: string, label: string, style: ButtonStyle) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
export const row = (...buttons: ButtonBuilder[]) =>
  new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);

/** ชื่อบนสลิปเป็นเจ้าของทั้งสองฝั่ง บอทจึงไม่รู้ว่าเงินเข้าหรือออกจากบัญชีออม ให้เจ้าของสลับเองได้ */
function savingsButtons(tx: Transaction): ButtonBuilder[] {
  if (tx.type !== "transfer") return [];
  const all = {
    [SAVINGS]: button(customId.deposit(tx.id), SAVINGS, ButtonStyle.Primary),
    [WITHDRAWAL]: button(
      customId.withdraw(tx.id),
      WITHDRAWAL,
      ButtonStyle.Primary,
    ),
  };
  if (isOwnMoney(tx) && !(tx.category in all)) return [];
  return Object.entries(all)
    .filter(([category]) => category !== tx.category)
    .map(([, b]) => b);
}

export function txMessage(tx: Transaction, heading?: string) {
  const embed = new EmbedBuilder()
    .setColor(COLOR[tx.type])
    .setTitle(
      `${kindLabel(tx)} ${SIGN[tx.type]}${formatBaht(tx.amountSatang)} บาท`,
    )
    .addFields(
      ...(isManual(tx)
        ? []
        : [
            {
              name: "จาก",
              value: party(tx.senderName, tx.senderBank),
              inline: true,
            },
            {
              name: "ไปยัง",
              value: party(tx.receiverName, tx.receiverBank),
              inline: true,
            },
          ]),
      { name: "วันเวลา", value: formatDateTime(tx.occurredAt) },
      { name: "หมวดหมู่", value: tx.category, inline: true },
    );
  if (tx.note)
    embed.addFields({
      name: "โน้ต",
      value: plain(tx.note).slice(0, 1000),
      inline: true,
    });
  if (tx.reference)
    embed.setFooter({ text: `อ้างอิง ${tx.reference}`.slice(0, 2000) });

  const components = [
    row(
      ...savingsButtons(tx),
      button(customId.edit(tx.id), "แก้ไข", ButtonStyle.Secondary),
      button(customId.delete(tx.id), "ลบ", ButtonStyle.Secondary),
    ),
  ];
  if (tx.type === "pending") {
    components.unshift(
      row(
        button(
          customId.setType("income", tx.id),
          "รายรับ",
          ButtonStyle.Success,
        ),
        button(
          customId.setType("expense", tx.id),
          "รายจ่าย",
          ButtonStyle.Danger,
        ),
        button(
          customId.setType("transfer", tx.id),
          "โอนให้ตัวเอง",
          ButtonStyle.Primary,
        ),
      ),
    );
  }
  const ask =
    tx.type === "pending"
      ? "บันทึกแล้ว แต่ไม่แน่ใจว่าเป็นรายรับหรือรายจ่าย เลือกให้หน่อย"
      : isSavings(tx)
        ? `โอนเข้าบัญชีตัวเอง นับเป็นเงินออม ถ้าเป็นการถอนกลับมาใช้ กด "${WITHDRAWAL}"`
        : "";
  return {
    content: [heading, ask].filter(Boolean).join("\n"),
    embeds: [embed],
    components,
  };
}

/** แทนข้อความของรายการที่ไม่มีแล้ว */
export const GONE = {
  content: "รายการนี้ถูกลบไปแล้ว",
  embeds: [],
  components: [],
};
export const IMAGE_GONE = {
  content: "ไม่มีรูปนี้ในข้อความแล้ว ส่งรูปมาใหม่ได้เลย",
  components: [],
};
/** คงปุ่มไว้ให้กดใหม่หลังแก้ค่าแล้ว เจอเมื่อเปิดบอทไว้สองที่แล้วตั้งค่าไม่เหมือนกัน */
export const NOT_READING_MAIL = {
  content:
    "บอทที่เปิดอยู่ไม่ได้อ่านอีเมลจาก webhook นี้ ตรวจค่า `MAIL_WEBHOOK_ID` ของบอท เปิดบอทใหม่ แล้วกดอีกครั้ง",
};

export const confirmDelete = (id: string) => [
  row(
    button(customId.confirmDelete(id), "ยืนยันลบ", ButtonStyle.Danger),
    button(customId.cancelDelete(id), "ไม่ลบ", ButtonStyle.Secondary),
  ),
];

export const retryRow = (messageId: string, attachmentId: string) => [
  row(
    button(
      customId.retry(messageId, attachmentId),
      "ลองอ่านใหม่",
      ButtonStyle.Primary,
    ),
  ),
];

export function editModal(tx: Transaction): ModalBuilder {
  // ห้ามตัดค่าเดิม เพราะกดบันทึกแล้วส่วนที่ตัดจะหาย อีโมจิหนึ่งตัวนับเป็นสองหน่วย จึงยาวเกิน max ได้
  const text = (id: string, value: string, max: number, required: boolean) =>
    new TextInputBuilder()
      .setCustomId(id)
      .setStyle(TextInputStyle.Short)
      .setValue(value)
      .setMaxLength(Math.max(max, value.length))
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
    .setCustomId(customId.save(tx.id))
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
        .setTextInputComponent(text("note", tx.note ?? "", NOTE_MAX, false)),
    );
}
