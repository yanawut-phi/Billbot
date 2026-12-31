import { isExpenseCategory, type Category } from "./categories";
import type { Db } from "./db/client";
import type { Transaction } from "./db/schema";
import { getState, setState } from "./state";
import { composeThai } from "./text";

/** AI เว้นวรรคและใช้ตัวพิมพ์ไม่เหมือนกันทุกครั้ง จึงเทียบเฉพาะตัวอักษร */
function keyOf(receiver: string | null): string | null {
  const name = composeThai(receiver ?? "")
    .replace(/[\s\u200b-\u200d\u2060\ufeff]+/g, "")
    .toLowerCase();
  return name ? `category:${name}` : null;
}

/** จำหมวดที่เจ้าของเลือกให้ผู้รับคนนี้ คืน false ถ้าเป็นรายการที่จำไม่ได้ */
export async function rememberCategory(
  db: Db,
  tx: Pick<Transaction, "type" | "receiverName" | "category">,
): Promise<boolean> {
  const key = keyOf(tx.receiverName);
  if (tx.type !== "expense" || !key || !isExpenseCategory(tx.category))
    return false;
  await setState(db, key, tx.category);
  return true;
}

export async function recallCategory(
  db: Pick<Db, "select">,
  receiver: string | null,
): Promise<Category | null> {
  const key = keyOf(receiver);
  if (!key) return null;
  const category = await getState(db, key);
  return category && isExpenseCategory(category) ? category : null;
}
