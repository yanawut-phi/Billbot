import Link from "next/link";
import { budgetPercent, type BudgetStatus } from "../../lib/budgets";
import { formatBaht } from "../../lib/money";
import { formatPeriod, unitOf } from "../../lib/periods";
import { categoryLook, Tile } from "../icons";

/** ตามลำดับของ LEVEL ใน lib/budgets.ts */
const LEVEL_CLASS = [undefined, "near", "over"] as const;

export function Budgets({
  budgets,
  period,
  today,
}: {
  budgets: BudgetStatus[];
  period: string;
  today: string;
}) {
  const month = period.slice(0, 7);
  const notes = [
    unitOf(period) === "day" && `นับถึงวันที่ ${formatPeriod(period)}`,
    !today.startsWith(month) && "เทียบกับงบที่ตั้งไว้ตอนนี้",
  ].filter(Boolean);
  return (
    <section className="card budgets">
      <h2>{`งบเดือน${formatPeriod(month)}`}</h2>
      {notes.length > 0 && <p>{notes.join(" ")}</p>}
      <ul className="categories">
        {budgets.map(({ category, limit, spent, level }) => {
          const percent = budgetPercent(spent, limit);
          const left = limit - spent;
          return (
            <li key={category} className={LEVEL_CLASS[level]}>
              <Tile look={categoryLook(category)} />
              <Link
                href={`/transactions?period=${month}&type=expense&category=${encodeURIComponent(category)}`}
              >
                {category}
              </Link>
              <b>{`${left < 0 ? "เกิน" : "เหลือ"} ${formatBaht(Math.abs(left))}`}</b>
              <span>{`${formatBaht(spent)} จาก ${formatBaht(limit)} (${percent}%)`}</span>
              <i aria-hidden="true">
                <i style={{ width: `${Math.min(percent, 100)}%` }} />
              </i>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
