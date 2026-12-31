import { createElement as h, type CSSProperties } from "react";
import { axisTicks } from "../lib/chart";

/** value เป็นสตางค์ label ใช้ได้แค่ตัวเลข เพราะฟอนต์ที่มากับ Next.js ไม่มีภาษาไทย */
export type Bar = { label: string; value: number };
/** marked คือลำดับของแท่งที่เน้น */
export type DrawBars = (bars: Bar[], marked?: number) => Promise<Buffer>;

// Discord ย่อรูปเหลือกว้างราว 400 จึงวาดใหญ่กว่าและใช้ตัวหนังสือใหญ่
const WIDTH = 1000;
const HEIGHT = 400;
export const PLOT = { left: 130, top: 28, width: 850, height: 310 };
const FONT = 28;
/** สีชุดเดียวกับเว็บ (app/globals.css) */
const COLOR = {
  card: "#121214",
  line: "#2a2a30",
  ink: "#f3f3f5",
  soft: "#a0a0aa",
  bar: "#6a60a6",
  marked: "#9887ef",
};

/** ย่อหลักแสนขึ้นไป ไม่ให้ยาวเกินที่ว่างข้างกราฟ */
function tickText(satang: number): string {
  const baht = satang / 100;
  const [size, unit] =
    baht >= 1_000_000
      ? [1_000_000, "M"]
      : baht >= 100_000
        ? [1_000, "K"]
        : [1, ""];
  return `${(baht / size).toLocaleString("en-US")}${unit}`;
}

/** ตำแหน่งของทุกอย่างในรูป แยกจากการวาดเพื่อให้ทดสอบได้ */
export function layoutBars(bars: Bar[], marked = -1) {
  const steps = axisTicks(bars.map((b) => b.value / 100)).map((v) => v * 100);
  const max = steps.at(-1)! || 1;
  const bottom = PLOT.top + PLOT.height;
  const slot = PLOT.width / bars.length;
  const width = Math.min(slot * 0.64, 48);
  const everyLabel = bars.length <= 12;
  return {
    ticks: steps.map((value) => ({
      value,
      text: tickText(value),
      y: bottom - (value / max) * PLOT.height,
    })),
    columns: bars.map(({ label, value }, i) => ({
      label,
      x: PLOT.left + slot * i + (slot - width) / 2,
      width,
      height: value > 0 ? Math.max((value / max) * PLOT.height, 3) : 0,
      // วันที่สองหลักกว้างกว่าหนึ่งช่อง ป้ายที่ติดกับแท่งที่เน้นจึงต้องหลบ
      showLabel:
        everyLabel ||
        i === marked ||
        ((i === 0 || (i + 1) % 5 === 0) && Math.abs(i - marked) !== 1),
    })),
  };
}

const box = (key: string, style: CSSProperties, text?: string) =>
  h("div", { key, style: { position: "absolute", ...style } }, text);

export const drawBars: DrawBars = async (bars, marked) => {
  const { ticks, columns } = layoutBars(bars, marked);
  const bottom = PLOT.top + PLOT.height;
  const image = h(
    "div",
    {
      style: {
        display: "flex",
        width: "100%",
        height: "100%",
        background: COLOR.card,
        color: COLOR.soft,
        fontSize: FONT,
        lineHeight: 1,
      },
    },
    ticks.flatMap(({ value, text, y }) => [
      box(`line${value}`, {
        left: PLOT.left,
        top: y,
        width: PLOT.width,
        height: 2,
        background: COLOR.line,
      }),
      box(
        `tick${value}`,
        {
          display: "flex",
          justifyContent: "flex-end",
          left: 0,
          top: y - FONT / 2,
          width: PLOT.left - 18,
        },
        text,
      ),
    ]),
    columns.flatMap(({ label, x, width, height, showLabel }, i) => [
      box(`bar${label}`, {
        left: x,
        top: bottom - height,
        width,
        height,
        background: i === marked ? COLOR.marked : COLOR.bar,
        borderTopLeftRadius: Math.min(5, height),
        borderTopRightRadius: Math.min(5, height),
      }),
      showLabel &&
        box(
          `label${label}`,
          {
            display: "flex",
            justifyContent: "center",
            left: x + width / 2 - 40,
            top: bottom + 18,
            width: 80,
            color: i === marked ? COLOR.ink : COLOR.soft,
          },
          label,
        ),
    ]),
  );
  // โหลดเมื่อต้องวาดเท่านั้น เพราะใช้แรมเพิ่มราว 100 MB
  const { ImageResponse } = await import("next/og");
  const response = new ImageResponse(image, { width: WIDTH, height: HEIGHT });
  return Buffer.from(await response.arrayBuffer());
};
