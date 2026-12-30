import type { Metadata } from "next";
import Link from "next/link";
import {
  CATEGORIES,
  isCategory,
  isTxType,
  TX_TYPES,
  TYPE_LABEL,
} from "../../lib/categories";
import { dayKey } from "../../lib/dates";
import { getDb } from "../../lib/db/client";
import { firstTransactionDay } from "../../lib/overview";
import {
  formatPeriod,
  isPeriodKey,
  periodOptions,
  unitOf,
} from "../../lib/periods";
import { requireSession } from "../../lib/session";
import {
  LIST_LIMIT,
  listTransactions,
  type Filter,
} from "../../lib/transactions";
import { Header, Ledger } from "../ui";

export const metadata: Metadata = { title: "รายการทั้งหมด" };

type Params = Promise<Record<string, string | string[] | undefined>>;

export default async function Transactions({
  searchParams,
}: {
  searchParams: Params;
}) {
  await requireSession();
  const params = await searchParams;
  const get = (key: string) =>
    typeof params[key] === "string" ? params[key].trim().slice(0, 100) : "";
  const [period, type, category, q] = [
    // month คือชื่อเดิม เก็บไว้ให้ลิงก์ที่บันทึกไว้ยังใช้ได้
    get("period") || get("month"),
    get("type"),
    get("category"),
    get("q"),
  ];
  const filter: Filter = {
    period: isPeriodKey(period) ? period : undefined,
    type: isTxType(type) ? type : undefined,
    category: isCategory(category) ? category : undefined,
    q: q || undefined,
  };
  const db = getDb();
  const [items, first] = await Promise.all([
    listTransactions(db, filter),
    firstTransactionDay(db),
  ]);
  const filtered = Object.values(filter).some(Boolean);

  return (
    <>
      <Header current="list" />
      <main>
        <h1>รายการทั้งหมด</h1>
        <form className="filters" key={JSON.stringify(filter)}>
          <label>
            ค้นหา
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="ชื่อ โน้ต หรือเลขอ้างอิง"
            />
          </label>
          <label>
            ช่วงเวลา
            <select name="period" defaultValue={filter.period ?? ""}>
              <option value="">ทุกช่วงเวลา</option>
              {filter.period && unitOf(filter.period) === "day" && (
                <option value={filter.period}>
                  {formatPeriod(filter.period)}
                </option>
              )}
              {periodOptions(first, dayKey(new Date()), filter.period).map(
                ({ year, months }) => (
                  <optgroup key={year} label={formatPeriod(year)}>
                    <option value={year}>ทั้ง{formatPeriod(year)}</option>
                    {months.map((month) => (
                      <option key={month} value={month}>
                        {formatPeriod(month)}
                      </option>
                    ))}
                  </optgroup>
                ),
              )}
            </select>
          </label>
          <label>
            ประเภท
            <select name="type" defaultValue={filter.type ?? ""}>
              <option value="">ทุกประเภท</option>
              {TX_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </label>
          <label>
            หมวดหมู่
            <select name="category" defaultValue={filter.category ?? ""}>
              <option value="">ทุกหมวดหมู่</option>
              {CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <button>กรองรายการ</button>
        </form>
        <p className="count">
          {items.length === LIST_LIMIT
            ? `แสดง ${LIST_LIMIT} รายการล่าสุด เลือกช่วงเวลาเพื่อดูรายการเก่ากว่านี้`
            : `พบ ${items.length} รายการ`}
          {filtered && <Link href="/transactions">ล้างตัวกรอง</Link>}
        </p>
        <div className="card">
          <Ledger
            items={items}
            empty={
              filtered
                ? "ไม่มีรายการที่ตรงกับตัวกรอง"
                : "ยังไม่มีรายการ ส่งรูปสลิปในห้อง Discord เพื่อเริ่มบันทึก"
            }
          />
        </div>
      </main>
    </>
  );
}
