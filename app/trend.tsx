"use client";

import { useRouter } from "next/navigation";
import {
  useState,
  useTransition,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { axisTicks } from "../lib/chart";
import { formatBaht } from "../lib/money";
import type { Point } from "../lib/overview";

const METRICS = {
  expense: { label: "รายจ่าย", color: "var(--expense)" },
  income: { label: "รายรับ", color: "var(--income)" },
  ready: { label: "คงเหลือ", color: "var(--balance)" },
  saved: { label: "เงินออม", color: "var(--savings)" },
} as const;
type Metric = keyof typeof METRICS;

export type TrendPoint = Point & {
  /** ชื่อเต็มในกล่องข้อความ */
  label: string;
  /** ชื่อย่อใต้แกน */
  tick: string;
};

export function Trend({
  title,
  points,
  selected,
}: {
  title: string;
  points: TrendPoint[];
  /** วันที่กำลังดูอยู่ */
  selected?: string;
}) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();
  const [metric, setMetric] = useState<Metric>("expense");
  const [active, setActive] = useState<number | null>(null);

  const rows = points.slice(0, points.findLastIndex((p) => !p.future) + 1);
  const values = rows.map((p) => p[metric]);
  const ticks = axisTicks(values);
  const [low, high] = [ticks[0]!, ticks.at(-1)!];
  const empty = low === high;

  const x = (i: number) => ((i + 0.5) / points.length) * 100;
  const y = (value: number) => 100 - ((value - low) / (high - low || 1)) * 100;
  const line = values.map((v, i) => `${x(i)},${y(v)}`).join(" L");

  const chosen = rows.findIndex((p) => p.key === selected);
  const marked = active ?? (chosen >= 0 ? chosen : null);
  const last = rows.length - 1;
  const dot = marked ?? last;
  const shown = marked === null ? undefined : rows[marked];

  const open = (i: number) =>
    startTransition(() =>
      router.push(`/?period=${rows[i]!.key}`, { scroll: false }),
    );
  const indexAt = (event: MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const i = Math.floor(
      ((event.clientX - box.left) / box.width) * points.length,
    );
    return Math.min(Math.max(i, 0), last);
  };
  // นิ้วไม่มีการชี้ค้าง แตะครั้งแรกจึงแสดงตัวเลข แตะซ้ำจึงเปิด
  const onClick = (event: MouseEvent<HTMLElement>) => {
    const i = indexAt(event);
    const touch =
      (event.nativeEvent as globalThis.PointerEvent).pointerType === "touch";
    if (touch && active !== i) setActive(i);
    else open(i);
  };
  const onMouse =
    (update: (event: PointerEvent<HTMLElement>) => void) =>
    (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse") update(event);
    };
  const onKeyDown = (event: KeyboardEvent) => {
    const at = marked ?? last;
    const target: Record<string, number> = {
      ArrowLeft: at - 1,
      ArrowRight: at + 1,
      Home: 0,
      End: last,
    };
    if (event.key === "Enter") return open(at);
    if (!(event.key in target)) return;
    event.preventDefault();
    setActive(Math.min(Math.max(target[event.key]!, 0), last));
  };

  return (
    <section className="card trend" aria-busy={loading}>
      <div className="heading">
        <h2>{title}</h2>
        <div className="segments" role="group" aria-label="ตัวเลขในกราฟ">
          {(Object.keys(METRICS) as Metric[]).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={metric === m}
              onClick={() => setMetric(m)}
            >
              {METRICS[m].label}
            </button>
          ))}
        </div>
      </div>
      <div className="plot" style={{ color: METRICS[metric].color }}>
        <div className="scale" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ top: `${y(t)}%` }}>
              {new Intl.NumberFormat("th-TH").format(t / 100)}
            </span>
          ))}
        </div>
        {rows.length === 0 ? (
          <div className="canvas">
            <p className="empty">ช่วงนี้ยังมาไม่ถึง</p>
          </div>
        ) : (
          <div
            className="canvas"
            role="slider"
            tabIndex={0}
            aria-label={`กราฟ${METRICS[metric].label} กดลูกศรซ้ายขวาเพื่อเลื่อน กด Enter เพื่อเปิดดู`}
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={dot}
            aria-valuetext={`${rows[dot]!.label} ${METRICS[metric].label} ${formatBaht(values[dot]!)} บาท`}
            onPointerMove={onMouse((event) => setActive(indexAt(event)))}
            onPointerLeave={onMouse(() => setActive(null))}
            onBlur={() => setActive(null)}
            onClick={onClick}
            onKeyDown={onKeyDown}
          >
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="wash" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="currentColor" stopOpacity=".38" />
                  <stop offset="1" stopColor="currentColor" stopOpacity=".04" />
                </linearGradient>
              </defs>
              {ticks.map((t) => (
                <line
                  key={t}
                  className={t === 0 ? "base" : undefined}
                  x1="0"
                  x2="100"
                  y1={y(t)}
                  y2={y(t)}
                />
              ))}
              {!empty && (
                <>
                  <path
                    className="area"
                    d={`M${x(0)},${y(0)} L${line} L${x(last)},${y(0)}Z`}
                  />
                  <path className="line" d={`M${line}`} />
                </>
              )}
            </svg>
            {empty && (
              <p className="empty">
                ยังไม่มี
                {METRICS[metric].label}
                ในช่วงนี้
              </p>
            )}
            {marked !== null && (
              <i className="crosshair" style={{ left: `${x(marked)}%` }} />
            )}
            {!empty && (
              <i
                className="dot"
                style={{ left: `${x(dot)}%`, top: `${y(values[dot]!)}%` }}
              />
            )}
            {shown && active !== null && (
              <div
                className="tooltip"
                style={{
                  left: `clamp(6rem, ${x(marked!)}%, calc(100% - 6rem))`,
                }}
              >
                <span>{shown.label}</span>
                {(Object.keys(METRICS) as Metric[]).map((m) => (
                  <span key={m} className={m === metric ? "lead" : undefined}>
                    <i style={{ background: METRICS[m].color }} />
                    {METRICS[m].label}
                    <b>{formatBaht(shown[m])}</b>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="ticks" aria-hidden="true">
          {points.map((p, i) => (
            <span
              key={p.key}
              className={i === chosen ? "chosen" : undefined}
              // จอแคบแสดงเฉพาะบางช่อง ไม่อย่างนั้นตัวเลขชนกัน
              data-minor={
                points.length > 12 ? (i + 1) % 5 !== 0 && i !== 0 : i % 2 === 1
              }
            >
              {p.tick}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
