import Link from "next/link";
import { loadBudgets, type BudgetStatus } from "../lib/budgets";
import { SAVINGS } from "../lib/categories";
import { dayKey, thai } from "../lib/dates";
import { getDb } from "../lib/db/client";
import { formatBaht } from "../lib/money";
import {
  loadOverview,
  percentChange,
  type CategoryTotal,
  type Overview,
} from "../lib/overview";
import {
  formatPeriod,
  isPeriodKey,
  PERIOD_UNITS,
  periodOptions,
  shiftPeriod,
  switchUnit,
  unitOf,
  type PeriodUnit,
} from "../lib/periods";
import { requireSession } from "../lib/session";
import { LIST_LIMIT, listTransactions } from "../lib/transactions";
import { Donut, REST_COLOR, Sparkline, splitSlices, totalOf } from "./graphics";
import { categoryLook, Icon, Tile } from "./icons";
import { PeriodPicker } from "./period-picker";
import { Trend } from "./trend";
import { Header, Ledger } from "./ui";

const UNIT_LABEL: Record<PeriodUnit, string> = {
  day: "วัน",
  month: "เดือน",
  year: "ปี",
};
/** ให้ยาวใกล้เคียงกับตารางสรุปที่อยู่ข้างกัน */
const RECENT: Record<PeriodUnit, number> = {
  day: LIST_LIMIT,
  month: 15,
  year: 8,
};

/** ชื่อของช่องในกราฟ: "30" หรือ "ธ.ค." */
const tickOf = (key: string) =>
  unitOf(key) === "day"
    ? String(Number(key.slice(8)))
    : thai({ month: "short" }).format(new Date(`${key}-15T12:00:00+07:00`));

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
  const [o, items, budgets] = await Promise.all([
    loadOverview(db, period, today),
    listTransactions(db, { period }, RECENT[unit]),
    // งบเป็นรายเดือน จึงไม่มีในหน้ารายปี
    unit === "year" ? [] : loadBudgets(db, period),
  ]);
  const listHref = `/transactions?period=${period}`;
  const chartOf = unit === "day" ? period.slice(0, 7) : period;

  return (
    <>
      <Header current="overview" />
      <main>
        <PeriodBar period={period} unit={unit} today={today} first={o.first} />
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

function PeriodBar({
  period,
  unit,
  today,
  first,
}: {
  period: string;
  unit: PeriodUnit;
  today: string;
  first: string | null;
}) {
  const previous = shiftPeriod(period, -1);
  const next = shiftPeriod(period, 1);
  return (
    <div className="period">
      <h1>{formatPeriod(period)}</h1>
      <nav className="segments" aria-label="ดูสรุปเป็น">
        {PERIOD_UNITS.map((u) => (
          <Link
            key={u}
            href={`/?period=${switchUnit(period, u, today)}`}
            aria-current={u === unit ? "true" : undefined}
          >
            {UNIT_LABEL[u]}
          </Link>
        ))}
      </nav>
      <nav className="step" aria-label="เลื่อนช่วงเวลา">
        {isPeriodKey(previous) && (
          <Link
            href={`/?period=${previous}`}
            aria-label={`ก่อนหน้า ${formatPeriod(previous)}`}
          >
            <Icon path="previous" />
          </Link>
        )}
        <PeriodPicker
          unit={unit}
          current={period}
          today={today}
          options={periodOptions(first, today, period)}
        />
        {next <= today.slice(0, period.length) ? (
          <Link
            href={`/?period=${next}`}
            aria-label={`ถัดไป ${formatPeriod(next)}`}
          >
            <Icon path="next" />
          </Link>
        ) : (
          <span aria-hidden="true">
            <Icon path="next" />
          </span>
        )}
      </nav>
    </div>
  );
}

const signed = (satang: number) =>
  `${satang < 0 ? "−" : ""}${formatBaht(Math.abs(satang))}`;

function Cards({
  period,
  unit,
  o,
  today,
  listHref,
}: {
  period: string;
  unit: PeriodUnit;
  o: Overview;
  today: string;
  listHref: string;
}) {
  const before = formatPeriod(shiftPeriod(period, -1));
  const partial = unit !== "day" && today.startsWith(period);
  const elapsed = o.points.filter((p) => !p.future);
  // วันเดียวไม่มีแนวโน้มให้ดู
  const trend = (values: number[], color: string) =>
    unit !== "day" && <Sparkline values={values} color={color} />;

  return (
    <section aria-label={`ยอดรวม${formatPeriod(period)}`}>
      <p className="compared">
        {o.previous
          ? `เทียบกับ${partial ? "ช่วงเดียวกันของ" : ""} ${before}`
          : `${before} ยังมีข้อมูลไม่ครบ จึงไม่เทียบให้`}
        <br />
        คงเหลือกับเงินออมเป็นยอดสะสมตั้งแต่รายการแรก
      </p>
      <dl className="cards">
        <div className="card">
          <dt>คงเหลือ</dt>
          <dd>{signed(o.ready)}</dd>
          <ChangeInBaht now={o.ready} before={o.previous?.ready} />
          {o.pulled > 0 && (
            <dd className="aside">
              {`ดึงจากเงินออม ${formatBaht(o.pulled)} บาท`}
            </dd>
          )}
          {trend(
            elapsed.map((p) => p.ready),
            "var(--balance)",
          )}
        </div>
        {(
          [
            ["รายรับ", "income", "up"],
            ["รายจ่าย", "expense", "down"],
          ] as const
        ).map(([label, key, goodWhen]) => {
          const percent = o.previous && percentChange(o[key], o.previous[key]);
          return (
            <div className="card" key={key}>
              <dt>{label}</dt>
              <dd>{formatBaht(o[key])}</dd>
              {percent !== null && (
                <Change
                  by={percent}
                  text={`${Math.abs(percent).toLocaleString("th-TH", { maximumFractionDigits: 1 })}%`}
                  goodWhen={goodWhen}
                />
              )}
              {trend(
                elapsed.map((p) => p[key]),
                `var(--${key})`,
              )}
            </div>
          );
        })}
        <div className="card">
          <dt>
            <Link href={`${listHref}&type=transfer`}>{SAVINGS}</Link>
          </dt>
          <dd>{signed(o.saved)}</dd>
          <ChangeInBaht now={o.saved} before={o.previous?.saved} />
          {o.savings > 0 && (
            <dd className="aside">{`ออมเพิ่ม ${formatBaht(o.savings)} บาท`}</dd>
          )}
          {trend(
            elapsed.map((p) => p.saved),
            "var(--savings)",
          )}
        </div>
        <div className="card">
          <dt>จ่ายเฉลี่ยต่อ{unit === "year" ? "เดือน" : "วัน"}</dt>
          <dd>{formatBaht(o.average)}</dd>
          <dd className="aside">
            {unit === "day" && `ของ${formatPeriod(period.slice(0, 7))}`}
            {unit !== "day" && o.peak && (
              <>
                มากสุด{" "}
                <Link href={`/?period=${o.peak.key}`}>
                  {formatPeriod(o.peak.key)}
                </Link>
                <br />
                {formatBaht(o.peak.expense)} บาท
              </>
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

const ChangeInBaht = ({ now, before }: { now: number; before?: number }) =>
  before === undefined ? null : (
    <Change
      by={now - before}
      text={formatBaht(Math.abs(now - before))}
      goodWhen="up"
    />
  );

function Change({
  by,
  text,
  goodWhen,
}: {
  by: number;
  text: string;
  goodWhen: "up" | "down";
}) {
  if (by === 0) return <dd className="change">เท่าเดิม</dd>;
  const direction = by > 0 ? "up" : "down";
  return (
    <dd className={`change ${direction === goodWhen ? "good" : "bad"}`}>
      <Icon path={direction} />
      <span className="sr">{by > 0 ? "เพิ่มขึ้น" : "ลดลง"}</span>
      {text}
    </dd>
  );
}

/** ตามลำดับของ LEVEL ใน lib/budgets.ts */
const LEVEL_CLASS = [undefined, "near", "over"] as const;

function Budgets({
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
          const percent = Math.floor((spent / limit) * 100);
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

function Spending({ o, listHref }: { o: Overview; listHref: string }) {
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

/** ตารางเดียวกับกราฟ ทุกตัวเลขในกราฟจึงอ่านได้โดยไม่ต้องชี้ */
function Breakdown({ unit, o }: { unit: PeriodUnit; o: Overview }) {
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
