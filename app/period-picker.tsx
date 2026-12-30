"use client";

import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import {
  bucketsOf,
  formatPeriod,
  isPeriodKey,
  type PeriodUnit,
} from "../lib/periods";

/** เลือกวัน เดือน หรือปีแล้วเปิดทันที */
export function PeriodPicker({
  unit,
  current,
  today,
  options,
}: {
  unit: PeriodUnit;
  current: string;
  today: string;
  options: { year: string; months: string[] }[];
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [value, setValue] = useOptimistic(current);
  const open = (key: string) => {
    if (!isPeriodKey(key) || key === current) return;
    startTransition(() => {
      setValue(key);
      router.push(`/?period=${key}`);
    });
  };

  // ช่องวันที่ของเบราว์เซอร์แสดงเป็น ค.ศ. ตามภาษาเครื่อง จึงใช้รายการเลือกที่เป็น พ.ศ. เหมือนส่วนอื่น
  const monthOf = (key: string) => key.slice(0, 7);
  const openMonth = (month: string) => {
    if (unit !== "day") return open(month);
    const days = bucketsOf(month).filter((day) => day <= today);
    open(
      days.findLast((day) => day.slice(8) <= value.slice(8)) ?? `${month}-01`,
    );
  };
  if (unit === "year")
    return (
      <select
        aria-label="เลือกปี"
        value={value}
        onChange={(event) => open(event.target.value)}
      >
        {options.map(({ year }) => (
          <option key={year} value={year}>
            {formatPeriod(year)}
          </option>
        ))}
      </select>
    );
  return (
    <>
      {unit === "day" && (
        <select
          aria-label="เลือกวันที่"
          value={value}
          onChange={(event) => open(event.target.value)}
        >
          {bucketsOf(value)
            .filter((day) => day <= today || day === value)
            .map((day) => (
              <option key={day} value={day}>
                {Number(day.slice(8))}
              </option>
            ))}
        </select>
      )}
      <select
        aria-label="เลือกเดือน"
        value={monthOf(value)}
        onChange={(event) => openMonth(event.target.value)}
      >
        {options.map(({ year, months }) => (
          <optgroup key={year} label={formatPeriod(year)}>
            {months.map((month) => (
              <option key={month} value={month}>
                {formatPeriod(month)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </>
  );
}
