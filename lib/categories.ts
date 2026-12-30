export const CATEGORIES = [
  "อาหาร",
  "เดินทาง",
  "ช้อปปิ้ง",
  "บิลและค่าบริการ",
  "ที่พัก",
  "สุขภาพ",
  "บันเทิง",
  "การศึกษา",
  "เงินเดือนและรายได้",
  "โอนให้คนอื่น",
  "อื่นๆ",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** "pending" = ยังไม่รู้ว่าเป็นรายรับหรือรายจ่าย รอเจ้าของเลือกใน Discord */
export const TX_TYPES = ["income", "expense", "transfer", "pending"] as const;
export type TxType = (typeof TX_TYPES)[number];

export const TYPE_LABEL: Record<TxType, string> = {
  income: "รายรับ",
  expense: "รายจ่าย",
  transfer: "โอนระหว่างบัญชีตัวเอง",
  pending: "รอระบุประเภท",
};

export const isCategory = (v: string): v is Category =>
  (CATEGORIES as readonly string[]).includes(v);
export const isTxType = (v: string): v is TxType =>
  (TX_TYPES as readonly string[]).includes(v);
