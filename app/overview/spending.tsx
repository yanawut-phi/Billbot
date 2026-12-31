import Link from "next/link";
import { formatBaht } from "../../lib/money";
import type { CategoryTotal, Overview } from "../../lib/overview";
import { Donut, REST_COLOR, splitSlices, totalOf } from "../graphics";
import { categoryLook, Tile } from "../icons";

export function Spending({ o, listHref }: { o: Overview; listHref: string }) {
  const { shown, rest } = splitSlices(o.byCategory);
  const percentOf = (total: number) => {
    const percent = (total / o.expense) * 100;
    return percent < 1 ? "ไม่ถึง 1%" : `${Math.round(percent)}%`;
  };
  const row = (c: CategoryTotal, slice: number) => (
    <li key={c.category} data-slice={slice}>
      <Tile look={categoryLook(c.category)} />
      <Link
        href={`${listHref}&type=expense&category=${encodeURIComponent(c.category)}`}
      >
        {c.category}
      </Link>
      <b>{formatBaht(c.total)}</b>
      <span>{c.count} รายการ</span>
      <span>{percentOf(c.total)}</span>
    </li>
  );
  return (
    <section className="card spending">
      <h2>จ่ายไปกับอะไร</h2>
      {o.byCategory.length === 0 ? (
        <p className="empty">ยังไม่มีรายจ่ายในช่วงนี้</p>
      ) : (
        <>
          <Donut items={o.byCategory}>
            <strong>{formatBaht(o.expense)}</strong>
            <span>รายจ่ายรวม</span>
          </Donut>
          <ol className="categories">
            {shown.map(row)}
            {rest.length > 0 && (
              <li className="rest" data-slice={shown.length}>
                <span>
                  <i style={{ background: REST_COLOR }} />
                  หมวดที่เหลือรวมกัน
                </span>
                <span>{percentOf(totalOf(rest))}</span>
              </li>
            )}
            {rest.map((c) => row(c, shown.length))}
          </ol>
        </>
      )}
    </section>
  );
}
