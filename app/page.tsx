import Link from "next/link";
import { loadBudgets } from "../lib/budgets";
import { dayKey } from "../lib/dates";
import { getDb } from "../lib/db/client";
import { loadOverview } from "../lib/overview";
import {
  formatPeriod,
  isPeriodKey,
  unitOf,
  type PeriodUnit,
} from "../lib/periods";
import { requireSession } from "../lib/session";
import { silentSince } from "../lib/state";
import { LIST_LIMIT, listTransactions } from "../lib/transactions";
import { Breakdown } from "./overview/breakdown";
import { Budgets } from "./overview/budgets";
import { Cards } from "./overview/cards";
import { PeriodBar } from "./overview/period-bar";
import { Spending } from "./overview/spending";
import { Trend } from "./trend";
import { Header, Ledger, tickOf } from "./ui";

/** ให้ยาวใกล้เคียงกับตารางสรุปที่อยู่ข้างกัน */
const RECENT: Record<PeriodUnit, number> = {
  day: LIST_LIMIT,
  month: 15,
  year: 8,
};

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSession();
  const params = await searchParams;
  const today = dayKey(new Date());
  // month คือชื่อเดิมก่อนมีรายวันและรายปี เก็บไว้ให้ลิงก์ที่บันทึกไว้ยังใช้ได้
  const requested = params.period ?? params.month;
  const period =
    typeof requested === "string" && isPeriodKey(requested)
      ? requested
      : today.slice(0, 7);
  const unit = unitOf(period);
  const db = getDb();
  const [o, items, budgets, silent] = await Promise.all([
    loadOverview(db, period, today),
    listTransactions(db, { period }, RECENT[unit]),
    // งบเป็นรายเดือน จึงไม่มีในหน้ารายปี
    unit === "year" ? [] : loadBudgets(db, period),
    // เป็นแค่คำเตือนเสริม อ่านไม่ได้ต้องไม่ทำให้ไม่เห็นยอด
    silentSince(db, today).catch(() => null),
  ]);
  const listHref = `/transactions?period=${period}`;
  const chartOf = unit === "day" ? period.slice(0, 7) : period;

  return (
    <>
      <Header current="overview" />
      <main>
        <PeriodBar period={period} unit={unit} today={today} first={o.first} />
        {silent && (
          <p className="notice">
            บอทไม่ได้ส่งสรุปมาเกินสองวันแล้ว (ล่าสุดคือของวันที่{" "}
            {formatPeriod(silent)}) รายการใหม่จึงอาจยังไม่เข้ามา เช็กว่าบอทใน
            Railway ยังทำงานอยู่
          </p>
        )}
        <Cards
          period={period}
          unit={unit}
          o={o}
          today={today}
          listHref={listHref}
        />

        {o.pendingCount > 0 && (
          <p className="notice">
            มี {o.pendingCount} รายการที่ยังไม่รู้ว่าเป็นรายรับหรือรายจ่าย
            จึงยังไม่รวมในยอดนี้ เลือกประเภทได้ที่ข้อความของบอทใน Discord{" "}
            <Link href={`${listHref}&type=pending`}>ดูรายการ</Link>
          </p>
        )}

        <div className={`board ${unit}`}>
          <Trend
            // เปลี่ยนช่วงแล้วเริ่มใหม่ ไม่อย่างนั้นจุดที่ชี้ค้างจะไปอยู่ผิดวัน
            key={chartOf}
            title={`${unit === "year" ? "รายเดือนใน" : "รายวันใน"}${formatPeriod(chartOf)}`}
            points={o.points.map((p) => ({
              ...p,
              label: formatPeriod(p.key),
              tick: tickOf(p.key),
            }))}
            selected={unit === "day" ? period : undefined}
          />
          <div className="side">
            {budgets.length > 0 && (
              <Budgets budgets={budgets} period={period} today={today} />
            )}
            <Spending o={o} listHref={listHref} />
          </div>
          {unit !== "day" && <Breakdown unit={unit} o={o} />}
          <section className="card recent">
            <div className="heading">
              <h2>{unit === "day" ? "รายการทั้งวัน" : "รายการล่าสุด"}</h2>
              {o.count > items.length && (
                <Link href={listHref}>ดูทั้งหมด {o.count} รายการ</Link>
              )}
            </div>
            <Ledger
              items={items}
              empty="ยังไม่มีรายการในช่วงนี้ ส่งรูปสลิปในห้อง Discord เพื่อเริ่มบันทึก"
            />
          </section>
        </div>
      </main>
    </>
  );
}
