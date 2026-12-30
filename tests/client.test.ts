import { expect, it } from "vitest";
import { poolSize } from "../lib/db/client";

it.each([
  ["1", 1],
  ["10", 10],
  [undefined, 3],
  ["", 3],
  ["0", 3],
  ["-1", 3],
  ["1.5", 3],
  ["abc", 3],
])(
  "จำนวนการเชื่อมต่อ %s ได้ %i ไม่เป็น 0 หรือ NaN ซึ่งทำให้ query ค้าง",
  (value, size) => {
    expect(poolSize(value)).toBe(size);
  },
);
