import Link from "next/link";
import { SAVINGS } from "../../lib/categories";
import { formatBaht } from "../../lib/money";
import { percentChange, type Overview } from "../../lib/overview";
import { formatPeriod, shiftPeriod, type PeriodUnit } from "../../lib/periods";
import { Sparkline } from "../graphics";
import { Icon } from "../icons";
import { signed } from "../ui";

export function Cards({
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
          {o.savingsOut > 0 && (
            <dd className="aside">
              {`จ่ายตรงจากเงินออม ${formatBaht(o.savingsOut)} บาท`}
            </dd>
          )}
          {o.savingsIn > 0 && (
            <dd className="aside">
              {`รับตรงเข้าเงินออม ${formatBaht(o.savingsIn)} บาท`}
            </dd>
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
