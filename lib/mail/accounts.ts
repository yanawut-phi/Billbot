import { SAVINGS, WITHDRAWAL, type Category, type TxType } from "../categories";
import { knownBank } from "./banks";
import type { MailTransaction } from "./check";

export type AccountKind = "spending" | "saving";
export type OwnAccount = {
  bank: string;
  /** เลขท้ายเท่าที่เห็นในอีเมล ไม่ใช่เลขเต็ม */
  tail: string;
  kind: AccountKind;
};

const KINDS = new Map<string, AccountKind>([
  ["ใช้จ่าย", "spending"],
  ["ออม", "saving"],
]);

/** อ่านค่าตั้งแบบ "SCB/1234:ใช้จ่าย,KKP/5678:ออม" ข้อความใน error ไม่มีเลขบัญชี เพราะจะไปอยู่ใน log */
export function parseOwnAccounts(value: string): OwnAccount[] {
  const accounts: OwnAccount[] = [];
  const entries = value.split(",").filter((entry) => entry.trim());
  for (const [index, entry] of entries.entries()) {
    const wrong = (reason: string) =>
      new Error(
        `OWN_ACCOUNTS รายการที่ ${index + 1} ${reason} ต้องเป็นแบบ SCB/1234:ใช้จ่าย หรือ KKP/5678:ออม`,
      );
    const [, name = "", tail = "", label = ""] =
      /^([^/:]+)\/([^/:]+):([^/:]+)$/.exec(entry)?.map((s) => s.trim()) ?? [];
    if (!name) throw wrong("ผิดรูปแบบ");
    const bank = knownBank(name);
    if (!bank) throw wrong("ไม่รู้จักธนาคารนี้");
    if (!/^\d{3,4}$/.test(tail))
      throw wrong("ใส่เฉพาะเลขท้าย 3 ถึง 4 ตัวที่เห็นในอีเมล");
    const kind = KINDS.get(label);
    if (!kind) throw wrong("ไม่บอกว่าใช้จ่ายหรือออม");
    if (accounts.some((a) => a.bank === bank && a.tail === tail))
      throw wrong("ซ้ำกับรายการก่อนหน้า");
    accounts.push({ bank, tail, kind });
  }
  return accounts;
}

/** ใช้แทนชื่อเมื่อรู้แค่เลขท้าย */
export const accountLabel = (account: string | null) =>
  account && `บัญชีลงท้าย ${account}`;

/** บัญชีของเจ้าของที่ตรงกับเลขท้ายนี้ ถ้ารู้ธนาคารต้องตรงด้วย เพราะเลขท้ายของคนอื่นอาจซ้ำกับของเจ้าของ */
export function findOwnAccounts(
  accounts: OwnAccount[],
  bank: string | null,
  account: string | null,
): OwnAccount[] {
  const known = knownBank(bank);
  return accounts.filter(
    (a) => a.tail === account && (!known || a.bank === known),
  );
}

/** ชนิดของบัญชีถ้าเป็นของเจ้าของ ไม่อย่างนั้นเป็น null */
export function ownAccountKind(
  accounts: OwnAccount[],
  bank: string | null,
  account: string | null,
): AccountKind | null {
  const kinds = new Set(
    findOwnAccounts(accounts, bank, account).map((a) => a.kind),
  );
  const [kind] = kinds;
  return kinds.size === 1 ? kind! : null;
}

/** ประเภทและหมวดของรายการจากอีเมล โอนระหว่างบัญชีตัวเองไม่ใช่รายรับหรือรายจ่าย */
export function classifyMail(
  {
    direction,
    bank,
    ownAccount,
    counterparty,
    category,
  }: Pick<
    MailTransaction,
    "direction" | "bank" | "ownAccount" | "counterparty" | "category"
  >,
  accounts: OwnAccount[],
): { type: TxType; category: Category } {
  const other = ownAccountKind(
    accounts,
    counterparty.bank,
    counterparty.account,
  );
  if (!other)
    return { type: direction === "out" ? "expense" : "income", category };
  const own = ownAccountKind(accounts, bank, ownAccount) ?? "spending";
  if (own === other) return { type: "transfer", category: "อื่นๆ" };
  const into = direction === "out" ? other : own;
  return {
    type: "transfer",
    category: into === "saving" ? SAVINGS : WITHDRAWAL,
  };
}
