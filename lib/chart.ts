/** เส้นบอกค่าของแกนตั้ง ทีละ 1, 2 หรือ 5 คูณสิบยกกำลัง ครอบทุกค่าและรวมศูนย์เสมอ */
export function axisTicks(values: number[]): number[] {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  if (min === max) return [0];
  const rough = (max - min) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].find((n) => n * power >= rough)! * power;
  const [low, high] = [Math.floor(min / step), Math.ceil(max / step)];
  return Array.from({ length: high - low + 1 }, (_, i) => (low + i) * step);
}
