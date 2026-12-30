import type { ReactNode } from "react";
import type { CategoryTotal } from "../lib/overview";
import { categoryLook } from "./icons";

/** เส้นแนวโน้มในการ์ดตัวเลข ค่าจริงอยู่ในกราฟใหญ่และตาราง จึงไม่มีตัวเลขกำกับ */
export function Sparkline({
  values,
  color,
}: {
  values: number[];
  color: string;
}) {
  if (values.length < 2) return null;
  const min = Math.min(0, ...values);
  const span = Math.max(0, ...values) - min || 1;
  const line = values
    .map(
      (v, i) =>
        `${((i / (values.length - 1)) * 100).toFixed(2)},${(38 - ((v - min) / span) * 36).toFixed(2)}`,
    )
    .join(" ");
  return (
    <svg
      className="sparkline"
      viewBox="0 0 100 40"
      preserveAspectRatio="none"
      aria-hidden="true"
      style={{ color }}
    >
      <polygon points={`0,40 ${line} 100,40`} />
      <polyline points={line} />
    </svg>
  );
}

/** มากกว่านี้ชิ้นเล็กจนแยกไม่ออก จึงรวมหมวดท้ายๆ เป็นชิ้นเดียว */
const MAX_SLICES = 6;
const GAP = 1.2;
export const REST_COLOR = "var(--c-rest)";

/** หมวดที่มีชิ้นของตัวเองในวงกลม กับหมวดที่ถูกรวมกัน */
export function splitSlices(items: CategoryTotal[]) {
  const own = items.length > MAX_SLICES ? MAX_SLICES - 1 : items.length;
  return { shown: items.slice(0, own), rest: items.slice(own) };
}

export const totalOf = (items: CategoryTotal[]) =>
  items.reduce((n, c) => n + c.total, 0);

export function Donut({
  items,
  children,
}: {
  items: CategoryTotal[];
  children: ReactNode;
}) {
  const { shown, rest } = splitSlices(items);
  const total = totalOf(items);
  const slices = [
    ...shown.map((c) => ({
      total: c.total,
      color: categoryLook(c.category).color,
    })),
    ...(rest.length > 0 ? [{ total: totalOf(rest), color: REST_COLOR }] : []),
  ];
  const gap = slices.length > 1 ? GAP : 0;
  let start = 0;
  return (
    <div className="donut">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        {slices.map((slice, i) => {
          const share = (slice.total / total) * 100;
          const offset = start;
          start += share;
          return (
            <circle
              key={i}
              className="slice"
              data-slice={i}
              cx="60"
              cy="60"
              r="50"
              pathLength="100"
              strokeDasharray={`${Math.max(share - gap, 0.6)} 100`}
              strokeDashoffset={-offset - gap / 2}
              style={{ stroke: slice.color }}
            />
          );
        })}
      </svg>
      <div>{children}</div>
    </div>
  );
}
