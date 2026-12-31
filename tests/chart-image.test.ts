import { afterEach, expect, it, vi } from "vitest";
import { drawBars, layoutBars, PLOT } from "../bot/chart";

const bars = (...values: number[]) =>
  values.map((value, i) => ({ label: String(i + 1), value }));

afterEach(() => vi.unstubAllGlobals());

it("ความสูงของแท่งเป็นสัดส่วนกับยอด และไม่ล้นพื้นที่กราฟ", () => {
  const { columns } = layoutBars(bars(100_00, 200_00, 0));
  expect(columns[1]!.height).toBeCloseTo(columns[0]!.height * 2);
  expect(columns[1]!.height).toBeLessThanOrEqual(PLOT.height);
  expect(columns[2]!.height).toBe(0);
});
it("ยอดเล็กมากยังเห็นเป็นแท่ง ไม่หายไปเหมือนไม่ได้จ่าย", () => {
  const { columns } = layoutBars(bars(1_00, 100_000_00));
  expect(columns[0]!.height).toBeGreaterThanOrEqual(3);
});
it.each([1, 12, 28, 31])("%i แท่งไม่ซ้อนกันและไม่ล้นขอบ", (count) => {
  const { columns } = layoutBars(bars(...Array(count).fill(50_00)));
  columns.forEach(({ x, width }, i) => {
    expect(x).toBeGreaterThanOrEqual(PLOT.left);
    expect(x + width).toBeLessThanOrEqual(PLOT.left + PLOT.width);
    if (i) expect(x).toBeGreaterThan(columns[i - 1]!.x + columns[i - 1]!.width);
  });
});
it("เส้นบอกค่าเริ่มที่ศูนย์และครอบยอดสูงสุด", () => {
  const { ticks } = layoutBars(bars(7048_00, 300_00));
  expect(ticks[0]).toMatchObject({ value: 0, y: PLOT.top + PLOT.height });
  expect(ticks.at(-1)!.value).toBeGreaterThanOrEqual(7048_00);
});
it.each([
  [5_50, "6"],
  [70_000_00, "80,000"],
  [205_000_00, "300K"],
  [9_999_999_999_99, "10,000M"],
])("ยอด %i สตางค์ ตัวเลขแกนสั้นพอไม่ถูกตัด (%s)", (value, text) => {
  expect(layoutBars(bars(value)).ticks.at(-1)!.text).toBe(text);
});
it("ป้ายวันที่ไม่แน่นเกินไป แต่มีของแท่งที่เน้นเสมอ", () => {
  const labels = (marked: number) =>
    layoutBars(bars(...Array(31).fill(1_00)), marked)
      .columns.filter((c) => c.showLabel)
      .map((c) => c.label);
  expect(labels(0)).toEqual(["1", "5", "10", "15", "20", "25", "30"]);
  expect(labels(28)).toEqual(["1", "5", "10", "15", "20", "25", "29"]);
});
it("ได้รูป PNG โดยไม่ต่อเน็ต", async () => {
  // data: คือไฟล์ที่ฝังอยู่ในโค้ดของตัววาดรูป ไม่ใช่การต่อเน็ต
  const real = fetch;
  vi.stubGlobal("fetch", (url: any, init: any) => {
    if (!String(url).startsWith("data:")) throw new Error("ห้ามต่อเน็ต");
    return real(url, init);
  });
  const png = await drawBars(bars(120_00, 9_999_999_999_99, 0), 1);
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect(png.readUInt32BE(16)).toBeGreaterThanOrEqual(800);
  const other = await drawBars(bars(120_00, 9_999_999_999_99, 0), 0);
  expect(other.equals(png)).toBe(false);
});
