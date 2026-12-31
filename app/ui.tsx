import Link from "next/link";
import { kindLabel } from "../lib/categories";
import { dayKey, formatDay, formatTime, thai } from "../lib/dates";
import type { Transaction } from "../lib/db/schema";
import { formatBaht } from "../lib/money";
import { unitOf } from "../lib/periods";
import { isManual } from "../lib/transactions";
import { logout } from "./actions";
import { Icon, Tile, transactionLook } from "./icons";

/** ชื่อของช่องในกราฟ: "30" หรือ "ธ.ค." */
export const tickOf = (key: string) =>
  unitOf(key) === "day"
    ? String(Number(key.slice(8)))
    : thai({ month: "short" }).format(new Date(`${key}-15T12:00:00+07:00`));

export const signed = (satang: number) =>
  `${satang < 0 ? "−" : ""}${formatBaht(Math.abs(satang))}`;

export function Header({ current }: { current: "overview" | "list" }) {
  return (
    <header className="top">
      <p className="brand">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 2h14v20l-2.3-2-2.4 2-2.3-2-2.3 2-2.4-2L5 22z" />
          <path d="M9 8h6M9 12.5h6" />
        </svg>
        <span>สมุดรายรับรายจ่าย</span>
      </p>
      <nav aria-label="เมนูหลัก">
        <Link
          href="/"
          aria-current={current === "overview" ? "page" : undefined}
        >
          ภาพรวม
        </Link>
        <Link
          href="/transactions"
          aria-current={current === "list" ? "page" : undefined}
        >
          รายการทั้งหมด
        </Link>
      </nav>
      <form action={logout}>
        <button className="quiet">
          <Icon path="logout" />
          <span>ออกจากระบบ</span>
        </button>
      </form>
    </header>
  );
}

/** ฝ่ายที่น่าสนใจ: จ่ายให้ใคร หรือได้รับจากใคร รายการที่พิมพ์เองไม่มีคู่โอน จึงใช้โน้ตแทน */
function titleOf(tx: Transaction): string {
  if (isManual(tx)) return tx.note ?? "บันทึกเอง";
  if (tx.type === "income") return tx.senderName ?? "ไม่ทราบผู้โอน";
  if (tx.type === "pending")
    return `${tx.senderName ?? "ไม่ทราบผู้โอน"} ไปยัง ${tx.receiverName ?? "ไม่ทราบผู้รับ"}`;
  return tx.receiverName ?? "ไม่ทราบผู้รับ";
}

const SIGN = { income: "+", expense: "−", transfer: "", pending: "" } as const;

export function Ledger({
  items,
  empty,
}: {
  items: Transaction[];
  empty: string;
}) {
  if (items.length === 0) return <p className="empty">{empty}</p>;
  const days = new Map<string, Transaction[]>();
  for (const tx of items) {
    const key = dayKey(tx.occurredAt);
    days.set(key, [...(days.get(key) ?? []), tx]);
  }
  return (
    <div className="ledger">
      {[...days].map(([key, list]) => (
        <section key={key} aria-labelledby={`d${key}`}>
          <h3 id={`d${key}`}>{formatDay(list[0]!.occurredAt)}</h3>
          <ul>
            {list.map((tx) => (
              <li key={tx.id} className={tx.type}>
                <Tile look={transactionLook(tx)} />
                <div className="who">
                  <strong>{titleOf(tx)}</strong>
                  <span>
                    <time dateTime={tx.occurredAt.toISOString()}>
                      {formatTime(tx.occurredAt)}
                    </time>{" "}
                    {tx.type === "transfer" || tx.type === "pending"
                      ? kindLabel(tx)
                      : tx.category}
                    {tx.note && !isManual(tx) ? `, ${tx.note}` : ""}
                  </span>
                </div>
                <div className="money">
                  <span className="sr">{kindLabel(tx)}</span>
                  <b>
                    {SIGN[tx.type]}
                    {formatBaht(tx.amountSatang)}
                  </b>
                  {tx.messageUrl?.startsWith("https://discord.com/") && (
                    <a href={tx.messageUrl} target="_blank" rel="noreferrer">
                      ดูสลิป
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
