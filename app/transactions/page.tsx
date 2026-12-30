import type { Metadata } from "next";
import Link from "next/link";
import {
  CATEGORIES,
  isCategory,
  isTxType,
  TX_TYPES,
  TYPE_LABEL,
} from "../../lib/categories";
import { isMonthKey } from "../../lib/dates";
import { getDb } from "../../lib/db/client";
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
  const [month, type, category, q] = [
    get("month"),
    get("type"),
    get("category"),
    get("q"),
  ];
  const filter: Filter = {
    month: isMonthKey(month) ? month : undefined,
    type: isTxType(type) ? type : undefined,
    category: isCategory(category) ? category : undefined,
    q: q || undefined,
  };
  const items = await listTransactions(getDb(), filter);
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
            เดือน
            <input type="month" name="month" defaultValue={filter.month} />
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
            ? `แสดง ${LIST_LIMIT} รายการล่าสุด เลือกเดือนเพื่อดูรายการเก่ากว่านี้`
            : `พบ ${items.length} รายการ`}
          {filtered && <Link href="/transactions">ล้างตัวกรอง</Link>}
        </p>
        <Ledger
          items={items}
          empty={
            filtered
              ? "ไม่มีรายการที่ตรงกับตัวกรอง"
              : "ยังไม่มีรายการ ส่งรูปสลิปในห้อง Discord เพื่อเริ่มบันทึก"
          }
        />
      </main>
    </>
  );
}
