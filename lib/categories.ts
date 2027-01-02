/** การโอนให้ตัวเองสี่แบบ แต่ละแบบเปลี่ยนเงินที่ใช้ได้ (ready) กับเงินออม (saved) ต่างกัน */
export const SAVINGS = "เงินออม";
export const WITHDRAWAL = "ถอนเงินออม";
/** เงินที่มีอยู่ก่อนเริ่มใช้ระบบ ไม่ใช่รายรับของเดือนที่บันทึก */
export const OPENING = "ยอดยกมา";
export const OPENING_SAVINGS = "เงินออมยกมา";

type Effect = { ready: number; saved: number };
const OWN_MONEY = new Map<string, Effect>([
  [SAVINGS, { ready: -1, saved: 1 }],
  [WITHDRAWAL, { ready: 1, saved: -1 }],
  [OPENING, { ready: 1, saved: 0 }],
  [OPENING_SAVINGS, { ready: 0, saved: 1 }],
]);
const NO_EFFECT: Effect = { ready: 0, saved: 0 };

export const INCOME_CATEGORY = "เงินเดือนและรายได้";

export const CATEGORIES = [
  "อาหาร",
  "เดินทาง",
  "ช้อปปิ้ง",
  "บิลและค่าบริการ",
  "ที่พัก",
  "สุขภาพ",
  "บันเทิง",
  "การศึกษา",
  INCOME_CATEGORY,
  "โอนให้คนอื่น",
  SAVINGS,
  WITHDRAWAL,
  OPENING,
  OPENING_SAVINGS,
  "อื่นๆ",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** หมวดที่ให้ AI เลือก ไม่มีหมวดของเงินตัวเอง เพราะ AI ไม่รู้ว่าบัญชีไหนเป็นของเจ้าของ */
export const SLIP_CATEGORIES = CATEGORIES.filter((c) => !OWN_MONEY.has(c));
export const isSlipCategory = (v: string): v is Category =>
  (SLIP_CATEGORIES as readonly string[]).includes(v);

/** หมวดของรายจ่าย ใช้กับ /expense และ /budget */
export const EXPENSE_CATEGORIES = SLIP_CATEGORIES.filter(
  (c) => c !== INCOME_CATEGORY,
);
export const isExpenseCategory = (v: string): v is Category =>
  (EXPENSE_CATEGORIES as readonly string[]).includes(v);

/** "pending" = ยังไม่รู้ว่าเป็นรายรับหรือรายจ่าย รอเจ้าของเลือกใน Discord */
export const TX_TYPES = ["income", "expense", "transfer", "pending"] as const;
export type TxType = (typeof TX_TYPES)[number];

export const TYPE_LABEL: Record<TxType, string> = {
  income: "รายรับ",
  expense: "รายจ่าย",
  transfer: "โอนระหว่างบัญชีตัวเอง",
  pending: "รอระบุประเภท",
};

type Kind = { type: TxType; category: string };

/** การโอนให้ตัวเองที่เจ้าของเปลี่ยนไปใช้หมวดอื่นไม่นับ เช่น ย้ายเงินระหว่างบัญชีที่ใช้จ่าย */
export const isOwnMoney = (tx: Kind) =>
  tx.type === "transfer" && OWN_MONEY.has(tx.category);
export const isSavings = (tx: Kind) =>
  tx.type === "transfer" && tx.category === SAVINGS;

/** รายการนี้เพิ่ม (1) หรือลด (-1) เงินก้อนไหน atSavings คือรับหรือจ่ายตรงที่บัญชีออม */
export function moneyEffect({
  type,
  category,
  atSavings = false,
}: Kind & { atSavings?: boolean }): Effect {
  if (type === "income" || type === "expense") {
    const change = type === "income" ? 1 : -1;
    return atSavings
      ? { ready: 0, saved: change }
      : { ready: change, saved: 0 };
  }
  if (type === "transfer") return OWN_MONEY.get(category) ?? NO_EFFECT;
  return NO_EFFECT;
}

/** ชื่อของรายการที่แสดงให้เจ้าของเห็น */
export const kindLabel = (tx: Kind): string =>
  isOwnMoney(tx) ? tx.category : TYPE_LABEL[tx.type];

/** หมวดของเงินตัวเองใช้ได้เฉพาะกับการโอนให้ตัวเอง ถ้าแก้แล้วไม่เข้าคู่ ให้ยึดช่องที่เจ้าของเพิ่งเปลี่ยน */
export function reconcile<T extends string>(
  next: { type: TxType; category: T },
  before?: Kind,
): { type: TxType; category: T | Category } {
  const picked = next.category !== before?.category;
  if (next.type === "transfer")
    return before?.type !== "transfer" && !picked
      ? { type: "transfer", category: SAVINGS }
      : next;
  if (!OWN_MONEY.has(next.category)) return next;
  return picked
    ? { type: "transfer", category: next.category }
    : { type: next.type, category: "อื่นๆ" };
}

export const isCategory = (v: string): v is Category =>
  (CATEGORIES as readonly string[]).includes(v);
export const isTxType = (v: string): v is TxType =>
  (TX_TYPES as readonly string[]).includes(v);
