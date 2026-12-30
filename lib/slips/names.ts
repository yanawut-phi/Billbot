import type { TxType } from "../categories";
import { composeThai } from "../text";

const LATIN_TITLES = new Set(["MR", "MRS", "MS", "MISS"]);
const THAI_TITLES = ["นางสาว", "น.ส.", "นส.", "ด.ช.", "ด.ญ.", "นาย", "นาง"];
/** x ตัวเดียวท้ายชื่อเป็นตัวอักษรจริง เช่น MAX ต้องมีอย่างน้อยสองตัวจึงถือว่าปิดชื่อ */
const MASK = /(?:[*.•]|[xX]{2,})+$/;

function tokens(name: string): string[][] {
  const base = composeThai(name)
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .trim();
  const variants = [base];
  for (const title of THAI_TITLES)
    if (base.startsWith(title)) variants.push(base.slice(title.length));
  return variants.map((v) => {
    const parts = v.trim().split(/\s+/).filter(Boolean);
    if (
      parts.length > 1 &&
      LATIN_TITLES.has(parts[0]!.replace(/\./g, "").toUpperCase())
    )
      parts.shift();
    return parts;
  });
}

/** ธนาคารมักปิดนามสกุล เช่น "นาย สมชาย จ***" จึงเทียบแค่ส่วนที่มองเห็น */
function tokenMatches(onSlip: string, owner: string): boolean {
  const target = owner.toUpperCase();
  const slip = onSlip.toUpperCase();
  if (slip === target) return true;
  const visible = slip.replace(MASK, "");
  return visible !== slip && visible.length > 0 && target.startsWith(visible);
}

export function isOwnerName(
  slipName: string | null,
  ownerNames: string[],
): boolean {
  if (!slipName) return false;
  for (const owner of ownerNames) {
    for (const o of tokens(owner)) {
      for (const s of tokens(slipName)) {
        if (!s[0] || !o[0] || s[0].replace(MASK, "").length < 2) continue;
        if (!tokenMatches(s[0], o[0])) continue;
        const slipLast = s.at(-1)!;
        const ownerLast = o.at(-1)!;
        if (
          s.length === 1 ||
          o.length === 1 ||
          tokenMatches(slipLast, ownerLast)
        )
          return true;
      }
    }
  }
  return false;
}

export function classify(
  sender: string | null,
  receiver: string | null,
  ownerNames: string[],
): TxType {
  const out = isOwnerName(sender, ownerNames);
  const into = isOwnerName(receiver, ownerNames);
  if (out && into) return "transfer";
  if (out) return "expense";
  if (into) return "income";
  return "pending";
}
