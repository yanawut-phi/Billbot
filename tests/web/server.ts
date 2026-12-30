import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

export const PASSWORD = "web-test-password";
export const SECRET = "web-test-secret-0123456789-0123456789";

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  return port;
}

/** เปิดเว็บที่ build แล้วคู่กับฐานข้อมูลในหน่วยความจำ ไม่แตะฐานข้อมูลใน .env */
export async function startWeb() {
  const pg = new PGlite();
  const db = drizzle(pg);
  await migrate(db, { migrationsFolder: "drizzle" });
  const [dbPort, webPort] = [await freePort(), await freePort()];

  let socket: PGLiteSocketServer | undefined;
  const dbUp = async () => {
    socket = new PGLiteSocketServer({
      db: pg,
      port: dbPort,
      host: "127.0.0.1",
      maxConnections: 10,
    });
    await socket.start();
  };
  const dbDown = async () => {
    await socket?.stop();
    socket = undefined;
  };
  await dbUp();

  const web: ChildProcess = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-p",
      String(webPort),
      "-H",
      "127.0.0.1",
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        // ค่าที่ส่งตรงนี้ชนะค่าใน .env เสมอ จึงต้องใส่ให้ครบทุกตัวที่เว็บใช้
        NODE_ENV: "production",
        DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${dbPort}/postgres?sslmode=disable`,
        DB_MAX_CONNECTIONS: "1",
        WEB_PASSWORD: PASSWORD,
        SESSION_SECRET: SECRET,
      },
    },
  );
  let log = "";
  web.stdout?.on("data", (chunk) => (log += chunk));
  web.stderr?.on("data", (chunk) => (log += chunk));

  const url = `http://127.0.0.1:${webPort}`;
  const get = (path: string, init: RequestInit = {}) =>
    fetch(url + path, { redirect: "manual", ...init });
  for (let i = 0; ; i++) {
    if (web.exitCode !== null || i > 100)
      throw new Error(`เปิดเว็บไม่สำเร็จ ต้อง build ก่อน\n${log}`);
    if (
      await get("/login").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((done) => setTimeout(done, 200));
  }

  return {
    db,
    get,
    dbUp,
    dbDown,
    stop: async () => {
      const exited = new Promise((done) => web.once("exit", done));
      web.kill();
      await exited;
      await dbDown();
      await pg.close();
    },
  };
}
