import {
  isSlipCategory,
  isTxType,
  type Category,
  type TxType,
} from "../lib/categories";
import { isPeriodKey, unitOf } from "../lib/periods";

/** ข้อความเก่าใน Discord ยังมีปุ่มที่ใช้ id เหล่านี้ ถ้าเปลี่ยน ปุ่มเก่าจะกดไม่ได้ */
const PREFIX = {
  edit: "edit",
  delete: "delete",
  confirmDelete: "delete-yes",
  cancelDelete: "delete-no",
  save: "save",
  deposit: "deposit",
  withdraw: "withdraw",
} as const;
type TxAction = keyof typeof PREFIX;

export const customId = {
  edit: (txId: string) => `${PREFIX.edit}:${txId}`,
  delete: (txId: string) => `${PREFIX.delete}:${txId}`,
  confirmDelete: (txId: string) => `${PREFIX.confirmDelete}:${txId}`,
  cancelDelete: (txId: string) => `${PREFIX.cancelDelete}:${txId}`,
  save: (txId: string) => `${PREFIX.save}:${txId}`,
  deposit: (txId: string) => `${PREFIX.deposit}:${txId}`,
  withdraw: (txId: string) => `${PREFIX.withdraw}:${txId}`,
  setType: (type: TxType, txId: string) => `type-${type}:${txId}`,
  /** ระบุรูปด้วย เพราะหนึ่งข้อความมีได้หลายรูป และควรลองใหม่เฉพาะรูปที่พลาด */
  retry: (messageId: string, attachmentId: string) =>
    `retry:${messageId}:${attachmentId}`,
  /** อ่านรูปเดิมอีกครั้งแล้วบันทึก แม้จะคล้ายรายการที่บันทึกจากอีเมล */
  apart: (messageId: string, attachmentId: string) =>
    `apart:${messageId}:${attachmentId}`,
  /** หมวดคือที่ AI เลือก ใส่ไว้ในปุ่มเพราะฐานข้อมูลไม่เก็บ */
  saveMail: (mailId: string, category: Category | null) =>
    `mail:${mailId}${category ? `:${category}` : ""}`,
  /** บันทึกรายการประจำของเดือนนั้น เช่น "2026-12" */
  recurring: (id: string, month: string) => `recurring:${id}:${month}`,
};

export type Action =
  | { kind: TxAction; txId: string }
  | { kind: "setType"; type: TxType; txId: string }
  | { kind: "recurring"; id: string; month: string }
  | { kind: "saveMail"; mailId: string; category: Category | null }
  /** ปุ่มจากบอทรุ่นแรกไม่มี attachmentId หมายถึงลองใหม่ทุกรูปในข้อความ */
  | {
      kind: "retry";
      messageId: string;
      attachmentId?: string;
      apart?: boolean;
    };

/** ไม่รู้จักคืน null */
export function parseCustomId(raw: string): Action | null {
  const [prefix = "", id, detail] = raw.split(":");
  if (!id) return null;
  if (prefix === "retry")
    return { kind: "retry", messageId: id, attachmentId: detail };
  if (prefix === "apart")
    return detail
      ? { kind: "retry", messageId: id, attachmentId: detail, apart: true }
      : null;
  if (prefix === "mail")
    return {
      kind: "saveMail",
      mailId: id,
      category: detail && isSlipCategory(detail) ? detail : null,
    };
  if (prefix === "recurring")
    return detail && isPeriodKey(detail) && unitOf(detail) === "month"
      ? { kind: "recurring", id, month: detail }
      : null;
  if (prefix.startsWith("type-")) {
    const type = prefix.slice("type-".length);
    return isTxType(type) ? { kind: "setType", type, txId: id } : null;
  }
  const kind = (Object.keys(PREFIX) as TxAction[]).find(
    (key) => PREFIX[key] === prefix,
  );
  return kind ? { kind, txId: id } : null;
}
