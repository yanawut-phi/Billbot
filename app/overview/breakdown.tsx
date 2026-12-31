import Link from "next/link";
import type { Overview } from "../../lib/overview";
import { formatPeriod, type PeriodUnit } from "../../lib/periods";
import { signed, tickOf } from "../ui";

/** ตารางเดียวกับกราฟ ทุกตัวเลขในกราฟจึงอ่านได้โดยไม่ต้องชี้ */
export function Breakdown({ unit, o }: { unit: PeriodUnit; o: Overview }) {
  const rows = o.points.filter((p) => p.count > 0).reverse();
  const label = unit === "year" ? "สรุปรายเดือน" : "สรุปรายวัน";
  return (
    <section className="card breakdown">
      <h2 id="breakdown">{label}</h2>
      {rows.length === 0 ? (
        <p className="empty">ยังไม่มีรายการในช่วงนี้</p>
      ) : (
        <table aria-labelledby="breakdown">
          <thead>
            <tr>
              <th scope="col">{unit === "year" ? "เดือน" : "วันที่"}</th>
              <th scope="col">รายรับ</th>
              <th scope="col">รายจ่าย</th>
              <th scope="col">คงเหลือ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.key}>
                <th scope="row">
                  <Link href={`/?period=${p.key}`}>
                    <span className="sr">{formatPeriod(p.key)}</span>
                    <span aria-hidden="true">
                      {unit === "year"
                        ? tickOf(p.key)
                        : `${tickOf(p.key)} ${tickOf(p.key.slice(0, 7))}`}
                    </span>
                  </Link>
                </th>
                <Amount value={p.income} />
                <Amount value={p.expense} />
                <Amount value={p.ready} />
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">รวม</th>
              <Amount value={o.income} />
              <Amount value={o.expense} />
              <Amount value={o.ready} />
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}

const Amount = ({ value }: { value: number }) => (
  <td className={value === 0 ? "zero" : undefined}>{signed(value)}</td>
);
