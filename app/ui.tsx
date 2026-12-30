import Link from "next/link";
import { TYPE_LABEL } from "../lib/categories";
import { formatDay, formatTime } from "../lib/dates";
import type { Transaction } from "../lib/db/schema";
import { formatBaht } from "../lib/money";
import { logout } from "./actions";

export function Header({ current }: { current: "summary" | "list" }) {
  return (
    <header className="top">
      <nav aria-label="เมนูหลัก">
        <Link
          href="/"
          aria-current={current === "summary" ? "page" : undefined}
        >
          สรุปเดือน
        </Link>
        <Link
          href="/transactions"
          aria-current={current === "list" ? "page" : undefined}
        >
          รายการทั้งหมด
        </Link>
      </nav>
      <form action={logout}>
        <button className="quiet">ออกจากระบบ</button>
      </form>
    </header>
  );
}

/** ฝ่ายที่น่าสนใจ: จ่ายให้ใคร หรือได้รับจากใคร */
function counterparty(tx: Transaction): string {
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
    const key = new Date(tx.occurredAt.getTime() + 7 * 3_600_000)
      .toISOString()
      .slice(0, 10);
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
                <time dateTime={tx.occurredAt.toISOString()}>
                  {formatTime(tx.occurredAt)}
                </time>
                <div className="who">
                  <strong>{counterparty(tx)}</strong>
                  <span>
                    {tx.type === "transfer" || tx.type === "pending"
                      ? TYPE_LABEL[tx.type]
                      : tx.category}
                    {tx.note ? `, ${tx.note}` : ""}
                  </span>
                </div>
                <div className="money">
                  <span className="sr">{TYPE_LABEL[tx.type]}</span>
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
