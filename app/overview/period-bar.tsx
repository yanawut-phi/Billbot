import Link from "next/link";
import {
  formatPeriod,
  isPeriodKey,
  PERIOD_UNITS,
  periodOptions,
  shiftPeriod,
  switchUnit,
  type PeriodUnit,
} from "../../lib/periods";
import { Icon } from "../icons";
import { PeriodPicker } from "../period-picker";

const UNIT_LABEL: Record<PeriodUnit, string> = {
  day: "วัน",
  month: "เดือน",
  year: "ปี",
};

export function PeriodBar({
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
