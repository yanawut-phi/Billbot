import { isOwnMoney, type Category, type TxType } from "../lib/categories";
import type { Transaction } from "../lib/db/schema";

/** สีผูกกับหมวดหมู่ ไม่ใช่อันดับ เปลี่ยนเดือนแล้วสีเดิมยังหมายถึงหมวดเดิม */
const CATEGORY_LOOK: Record<Category, { color: string; path: string }> = {
  อาหาร: {
    color: "var(--c-orange)",
    path: "M7 11v10M4.5 3v4a2.5 2.5 0 0 0 5 0V3M7 3v8M17 21V3c-2 1-3 3-3 6s1 4 3 4",
  },
  เดินทาง: {
    color: "var(--c-blue)",
    path: "M6 4h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM4 11h16M8 14h.01M16 14h.01M8 17l-2 4M16 17l2 4",
  },
  ช้อปปิ้ง: {
    color: "var(--c-pink)",
    path: "M5 8h14l1 12H4zM8.5 8V6.5a3.5 3.5 0 0 1 7 0V8",
  },
  บิลและค่าบริการ: {
    color: "var(--c-yellow)",
    path: "M13 3 5 14h6l-1 7 8-11h-6z",
  },
  ที่พัก: {
    color: "var(--c-violet)",
    path: "M4 11l8-7 8 7v9H4zM10 20v-6h4v6",
  },
  สุขภาพ: {
    color: "var(--c-aqua)",
    path: "M12 20S4 15 4 9.5A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8 2.5C20 15 12 20 12 20z",
  },
  บันเทิง: {
    color: "var(--c-red)",
    path: "M4 5h16v14H4zM10 9l5 3-5 3z",
  },
  การศึกษา: {
    color: "var(--c-green)",
    path: "M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14",
  },
  เงินเดือนและรายได้: {
    color: "var(--c-aqua)",
    path: "M4 8h16v11H4zM4 8l12-4v4M16 13.5h.01",
  },
  โอนให้คนอื่น: {
    color: "var(--c-silver)",
    path: "M20 4 3 11l7 3 3 7zM10 14l4-4",
  },
  เงินออม: {
    color: "var(--savings)",
    path: "M5 12c0-3.3 3-6 7-6 1.2 0 2.3.2 3.3.7L18 5v3.3c.8.8 1.3 1.7 1.5 2.7H21v4h-2l-2 2v3h-3v-2h-3v2H8v-3c-1.9-1.2-3-3-3-5zM10 9.5h3.5M16 12h.01",
  },
  ถอนเงินออม: {
    color: "var(--savings)",
    path: "M12 15V4M7 9l5-5 5 5M4 15v5h16v-5",
  },
  ยอดยกมา: { color: "var(--balance)", path: "M6 21V4h12l-3 4 3 4H6" },
  เงินออมยกมา: { color: "var(--savings)", path: "M6 21V4h12l-3 4 3 4H6" },
  อื่นๆ: {
    color: "var(--c-grey)",
    path: "M6 12h.01M12 12h.01M18 12h.01",
  },
};

const TYPE_LOOK: Partial<Record<TxType, { color: string; path: string }>> = {
  transfer: { color: "var(--c-grey)", path: "M4 8h15l-3-3M20 16H5l3 3" },
  pending: {
    color: "var(--wait)",
    path: "M9 9a3 3 0 1 1 4.2 2.7c-.8.4-1.2 1-1.2 1.8M12 17.5h.01",
  },
};

export const categoryLook = (category: string) =>
  CATEGORY_LOOK[category as Category] ?? CATEGORY_LOOK["อื่นๆ"];

export const transactionLook = (tx: Transaction) =>
  (isOwnMoney(tx) ? undefined : TYPE_LOOK[tx.type]) ??
  categoryLook(tx.category);

const UI = {
  previous: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  up: "M12 19V6M6 12l6-6 6 6",
  down: "M12 5v13M6 12l6 6 6-6",
  logout: "M14 4H5v16h9M10 12h11M17 8l4 4-4 4",
};

export function Icon({ path }: { path: keyof typeof UI | (string & {}) }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={path in UI ? UI[path as keyof typeof UI] : path} />
    </svg>
  );
}

export function Tile({ look }: { look: { color: string; path: string } }) {
  return (
    <span className="tile" style={{ color: look.color }}>
      <Icon path={look.path} />
    </span>
  );
}
