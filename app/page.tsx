import Link from "next/link";
import { formatMonth, isMonthKey, monthKey, shiftMonth } from "../lib/dates";
import { getDb } from "../lib/db/client";
import { formatBaht } from "../lib/money";
import { requireSession } from "../lib/session";
import { listTransactions, monthSummary } from "../lib/transactions";
import { Header, Ledger } from "./ui";

export default async function Summary({
  searchParams,
}: {
  searchParams: Promise<{ month?: string | string[] }>;
}) {
  await requireSession();
  const requested = (await searchParams).month;
  const thisMonth = monthKey(new Date());
  const month =
    typeof requested === "string" && isMonthKey(requested)
      ? requested
      : thisMonth;
  const db = getDb();
  const [s, recent] = await Promise.all([
    monthSummary(db, month),
    listTransactions(db, { month }, 8),
  ]);
  const balance = s.income - s.expense;
  const scale = Math.max(s.income, s.expense, 1);
  const topCategory = s.byCategory[0]?.total ?? 1;

  return (
    <>
      <Header current="summary" />
      <main>
        <div className="month">
          <h1>{formatMonth(month)}</h1>
          <nav aria-label="เปลี่ยนเดือน">
            <Link href={`/?month=${shiftMonth(month, -1)}`}>เดือนก่อน</Link>
            {month < thisMonth && (
              <Link href={`/?month=${shiftMonth(month, 1)}`}>เดือนถัดไป</Link>
            )}
          </nav>
        </div>

        <section className="balance" aria-label="ยอดรวมของเดือน">
          <p className="remain">
            <span>{balance >= 0 ? "คงเหลือ" : "จ่ายเกินรายรับ"}</span>
            <strong>{formatBaht(Math.abs(balance))}</strong>
            <span>บาท</span>
          </p>
          <dl className="flows">
            <div className="income">
              <dt>รายรับ</dt>
              <dd>{formatBaht(s.income)}</dd>
              <i style={{ width: `${(s.income / scale) * 100}%` }} />
            </div>
            <div className="expense">
              <dt>รายจ่าย</dt>
              <dd>{formatBaht(s.expense)}</dd>
              <i style={{ width: `${(s.expense / scale) * 100}%` }} />
            </div>
          </dl>
        </section>

        {s.pendingCount > 0 && (
          <p className="notice">
            มี {s.pendingCount} รายการที่ยังไม่รู้ว่าเป็นรายรับหรือรายจ่าย
            จึงยังไม่รวมในยอดนี้ เลือกประเภทได้ที่ข้อความของบอทใน Discord{" "}
            <Link href={`/transactions?month=${month}&type=pending`}>
              ดูรายการ
            </Link>
          </p>
        )}

        <div className="columns">
          <section>
            <h2>จ่ายไปกับอะไร</h2>
            {s.byCategory.length === 0 ? (
              <p className="empty">เดือนนี้ยังไม่มีรายจ่าย</p>
            ) : (
              <ol className="bars">
                {s.byCategory.map((c) => (
                  <li key={c.category}>
                    <Link
                      href={`/transactions?month=${month}&type=expense&category=${encodeURIComponent(c.category)}`}
                    >
                      <span>{c.category}</span>
                      <span className="num">{formatBaht(c.total)}</span>
                      <i
                        style={{ width: `${(c.total / topCategory) * 100}%` }}
                      />
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </section>
          <section>
            <div className="heading">
              <h2>รายการล่าสุด</h2>
              <Link href={`/transactions?month=${month}`}>ดูทั้งเดือน</Link>
            </div>
            <Ledger
              items={recent}
              empty="ยังไม่มีรายการในเดือนนี้ ส่งรูปสลิปในห้อง Discord เพื่อเริ่มบันทึก"
            />
          </section>
        </div>
      </main>
    </>
  );
}
