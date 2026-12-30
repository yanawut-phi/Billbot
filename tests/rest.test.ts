import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { DiscordAPIError, REST } from "discord.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { makeRequest } from "../bot/rest";

let server: Server;
let rest: REST;
beforeAll(async () => {
  server = createServer((req, res) => {
    const json = { "content-type": "application/json" };
    if (req.url!.endsWith("/empty")) return void res.writeHead(204).end();
    if (req.url!.endsWith("/rejected"))
      return void res.writeHead(400, json).end('{"code":50035,"message":"x"}');
    res.writeHead(200, json);
    if (req.url!.endsWith("/stalled")) return void res.write('{"id":');
    res.end('{"id":"5"}');
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  rest = new REST({
    api: `http://127.0.0.1:${port}`,
    timeout: 300,
    retries: 0,
    makeRequest,
  }).setToken("test");
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

it("Discord ตอบครึ่งเดียวแล้วเงียบ เลิกรอตามเพดานเวลา ไม่ค้างตลอดไป", async () => {
  const result = await Promise.race([
    rest.get("/stalled").catch((e: Error) => e.name),
    new Promise((done) => setTimeout(() => done("ยังค้าง"), 3_000)),
  ]);
  expect(result).toBe("AbortError");
});
it("คำตอบปกติ คำตอบว่าง และข้อผิดพลาดของ Discord ยังอ่านได้เหมือนเดิม", async () => {
  expect(await rest.get("/normal")).toEqual({ id: "5" });
  expect(await rest.delete("/empty")).toHaveProperty("byteLength", 0);
  const error = await rest.get("/rejected").catch((e: unknown) => e);
  expect(error).toBeInstanceOf(DiscordAPIError);
  expect(error).toMatchObject({ status: 400, code: 50035 });
});
