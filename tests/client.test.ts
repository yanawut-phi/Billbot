import { createServer, type Socket } from "node:net";
import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { connect, poolSize } from "../lib/db/client";
import { isDatabaseSilent } from "../lib/errors";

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

/** ตอบรับการเชื่อมต่อแบบ Postgres แต่ไม่ตอบ query เหมือนเน็ตที่เงียบไปเฉยๆ */
async function silentPostgres() {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.once("data", () =>
      socket.write(
        Buffer.concat([
          Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0]), // AuthenticationOk
          Buffer.from([0x5a, 0, 0, 0, 5, 0x49]), // ReadyForQuery
        ]),
      ),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as { port: number };
  return {
    url: `postgres://user:pass@127.0.0.1:${port}/db?sslmode=disable`,
    stop: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}

it("ฐานข้อมูลไม่ตอบ เลิกรอเองและบอกได้ว่าเป็นเพราะอะไร", async () => {
  const server = await silentPostgres();
  const { db } = connect(server.url, 1);
  const outcome = await Promise.race([
    db.execute(sql`select 1`).then(
      () => "ตอบ",
      (error: unknown) => error,
    ),
    new Promise((done) => setTimeout(done, 9_000, "ค้าง")),
  ]);
  server.stop();
  expect(outcome).toBeInstanceOf(Error);
  expect(isDatabaseSilent(outcome)).toBe(true);
}, 15_000);
it.each(["QUERY_TIMEOUT", "CONNECTION_DESTROYED", "CONNECTION_CLOSED"])(
  "%s ไม่รู้ว่าทำไปแล้วหรือยัง แม้ Drizzle จะห่อไว้",
  (code) => {
    const cause = Object.assign(new Error("x"), { code });
    expect(isDatabaseSilent(new Error("Failed query", { cause }))).toBe(true);
  },
);
it("ข้อผิดพลาดอื่นไม่ถือว่าฐานข้อมูลเงียบ", () => {
  expect(isDatabaseSilent(new Error("QUERY_TIMEOUT"))).toBe(false);
  expect(isDatabaseSilent(null)).toBe(false);
});
