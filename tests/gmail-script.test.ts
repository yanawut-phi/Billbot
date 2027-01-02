import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { interpretMail } from "../lib/mail/check";
import { parseMailFile } from "../lib/mail/file";
import * as mails from "./mails";

/** รันสคริปต์ของ Google ในตัวจำลอง ไม่แตะ Gmail หรือ Discord จริง */
const CODE = readFileSync("scripts/gmail/Code.gs", "utf8");
const HOOK =
  "https://discord.com/api/webhooks/123456789012345678/sEcReT-token_x";
const SCB = "scbeasynet@scb.co.th";
const T0 = Date.parse("2027-01-10T08:00:00+07:00");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const signed = (bytes: Buffer) => [...new Int8Array(bytes)];
const auth = (domain = "scb.co.th", result = "pass") =>
  `mx.google.com; dkim=pass header.i=@${domain}; spf=pass (google.com: domain of a@${domain} designates 1.2.3.4 as permitted sender) smtp.mailfrom=a@${domain}; dmarc=${result} (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`;

type Part = {
  mimeType: string;
  headers?: { name: string; value: string }[];
  body?: { data?: unknown };
  parts?: Part[];
};
type Mail = {
  id: string;
  at: number;
  /** ผู้ส่งที่ Gmail ใช้ค้น ปกติตรงกับหัว From */
  foundBy: string;
  payload: Part;
};
const part = (mimeType: string, text: string | Buffer, charset = "UTF-8") => ({
  mimeType,
  headers: [{ name: "Content-Type", value: `${mimeType}; charset=${charset}` }],
  body: { data: signed(Buffer.from(text as string)) },
});
const plain = (text: string) => part("text/plain", text);
const html = (text: string) => part("text/html", text);

let nextId = 0;
function mail(
  over: {
    id?: string;
    at?: number;
    from?: string;
    foundBy?: string;
    subject?: string;
    auth?: string[];
    extra?: { name: string; value: string }[];
    body?: Part;
  } = {},
): Mail {
  const body = over.body ?? plain("จำนวน (บาท): 60.00");
  return {
    id: over.id ?? `18f0c2a9b7d3${(++nextId).toString(16).padStart(4, "0")}`,
    at: over.at ?? T0 + 5 * MINUTE,
    foundBy: over.foundBy ?? SCB,
    payload: {
      ...body,
      headers: [
        ...(over.auth ?? [auth()]).map((value) => ({
          name: "Authentication-Results",
          value,
        })),
        { name: "From", value: over.from ?? `SCB Easy <${SCB}>` },
        { name: "Subject", value: over.subject ?? "แจ้งผลการโอนเงิน" },
        ...(over.extra ?? []),
        ...(body.headers ?? []),
      ],
    },
  };
}

type Post = { url: string; content: string; file?: string; name?: string };
function world(
  over: {
    props?: Record<string, string>;
    reply?: (round: number, post: Post) => number | "throw" | "lost";
  } = {},
) {
  const w = {
    now: T0,
    round: 0,
    props: new Map(
      Object.entries({
        WEBHOOK_URL: HOOK,
        SENDERS: `${SCB}, no-reply@kkpfg.com`,
        ...over.props,
      }),
    ),
    inbox: [] as Mail[],
    triggers: [] as { minutes: number; getHandlerFunction: () => string }[],
    posts: [] as Post[],
    tries: [] as (Post & { options: any; at: number })[],
    logs: [] as string[],
    queries: [] as any[],
    reads: 0,
    locked: false,
  };
  class FakeDate extends Date {
    constructor(...args: any[]) {
      super(...((args.length ? args : [w.now]) as [number]));
    }
    static override now = () => w.now;
  }
  const blob = (data: string | number[], type?: string, name?: string) => {
    const bytes =
      typeof data === "string" ? Buffer.from(data) : Buffer.from(data);
    return {
      type,
      name,
      getDataAsString: (charset = "UTF-8") =>
        new TextDecoder(charset, { ignoreBOM: true }).decode(bytes),
    };
  };
  const context = vm.createContext({
    Date: FakeDate,
    console: { log: (line: unknown) => w.logs.push(String(line)) },
    Utilities: {
      sleep: (ms: number) => void (w.now += ms),
      newBlob: blob,
      // ของจริงโยน error เมื่อข้อความผิดรูปแบบ แต่ Buffer ไม่โยน
      base64Decode: (s: string) => {
        if (!/^[\w+/]*={0,2}$/.test(s)) throw new Error("ถอดรหัสไม่ได้");
        return signed(Buffer.from(s, "base64"));
      },
      base64DecodeWebSafe: (s: string) => signed(Buffer.from(s, "base64url")),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key: string) => w.props.get(key) ?? null,
        setProperty: (key: string, value: string) => {
          if (Buffer.byteLength(value) > 9000) throw new Error("ใหญ่เกิน 9 KB");
          w.props.set(key, value);
        },
        setProperties(values: Record<string, string>) {
          for (const entry of Object.entries(values))
            this.setProperty(...entry);
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => !w.locked && (w.locked = true),
        releaseLock: () => void (w.locked = false),
      }),
    },
    ScriptApp: {
      getProjectTriggers: () => [...w.triggers],
      deleteTrigger: (t: any) =>
        void (w.triggers = w.triggers.filter((x) => x !== t)),
      newTrigger: (name: string) => ({
        timeBased: () => ({
          everyMinutes: (minutes: number) => ({
            create: () =>
              w.triggers.push({ minutes, getHandlerFunction: () => name }),
          }),
        }),
      }),
    },
    Gmail: {
      Users: {
        Messages: {
          // ของจริงให้หน้าละ 100 ฉบับ ย่อเหลือ 2 เพื่อให้ต้องเปิดหลายหน้าเสมอ ใหม่ไปเก่า
          list: (user: string, options: any) => {
            w.queries.push(options);
            const since = Number(/after:(\d+)/.exec(options.q)![1]) * 1000;
            const found = w.inbox
              .filter((m) => m.at >= since && m.at <= w.now)
              .filter((m) => options.q.includes(m.foundBy))
              .sort((a, b) => b.at - a.at);
            const start = Number(options.pageToken ?? 0);
            const page = found.slice(start, start + 2);
            const more = start + 2 < found.length;
            return {
              ...(page.length && { messages: page.map(({ id }) => ({ id })) }),
              ...(more && { nextPageToken: String(start + 2) }),
            };
          },
          get: (_: string, id: string) => {
            w.reads++;
            const found = w.inbox.find((m) => m.id === id)!;
            return {
              id,
              internalDate: String(found.at),
              payload: found.payload,
            };
          },
        },
      },
    },
    UrlFetchApp: {
      fetch: (url: string, options: any) => {
        w.now += 300;
        const files = options.payload["files[0]"];
        const post: Post = {
          url,
          content: JSON.parse(options.payload.payload_json).content ?? "",
          file: files?.getDataAsString(),
          name: files?.name,
        };
        w.tries.push({ ...post, options, at: w.now });
        const reply = over.reply?.(w.round, post) ?? 200;
        if (reply === 200 || reply === "lost") w.posts.push(post);
        if (typeof reply === "string")
          throw new Error(`Address unavailable: ${url}`);
        return { getResponseCode: () => reply };
      },
    },
  });
  vm.runInContext(CODE, context);
  const run = (name: string) => vm.runInContext(`${name}()`, context);
  return Object.assign(w, {
    call: (code: string, arg: unknown) =>
      vm.runInContext(code, Object.assign(context, { arg })),
    install: () => run("install"),
    stop: () => run("stop"),
    /** นาฬิกาเดินไปจนถึงรอบถัดไป แล้ว Google เรียกเอง */
    next(rounds = 1) {
      for (let i = 0; i < rounds; i++) {
        w.now = T0 + ++w.round * 10 * MINUTE;
        for (const t of w.triggers) run(t.getHandlerFunction());
      }
    },
    files: () => w.posts.filter((p) => p.file).map((p) => p.name),
    lines: () => w.posts.filter((p) => !p.file).map((p) => p.content),
  });
}
const names = (...list: Mail[]) => list.map((m) => `mail-${m.id}.txt`);
const started = (...args: Parameters<typeof world>) => {
  const w = world(...args);
  w.install();
  w.posts.length = 0;
  return w;
};

describe("ติดตั้ง", () => {
  it("ส่งข้อความแรกเข้าห้องและตั้งเวลาทุก 10 นาที อีเมลก่อนหน้านั้นไม่ส่ง", () => {
    const w = world();
    w.inbox.push(mail({ at: T0 - HOUR }));
    w.install();
    expect(w.lines()).toHaveLength(1);
    expect(w.lines()[0]).toMatch(/^heartbeat/);
    expect(w.triggers.map((t) => t.minutes)).toEqual([10]);
    w.next(3);
    expect(w.files()).toEqual([]);
  });
  it("รัน install ซ้ำ ไม่ตั้งเวลาซ้อน และไม่ลืมอีเมลที่มาระหว่างหยุด", () => {
    const w = started();
    const [before, between] = [mail(), mail({ at: T0 + 15 * MINUTE })];
    w.inbox.push(before, between);
    w.next();
    w.stop();
    expect(w.triggers).toEqual([]);
    w.next(2);
    w.install();
    w.install();
    expect(w.triggers).toHaveLength(1);
    w.next();
    expect(w.files()).toEqual(names(before, between));
  });
  it("ข้อความแรกโดนจำกัดความถี่ก็ยังติดตั้ง และส่งใหม่รอบถัดไป", () => {
    const w = world({ reply: (round) => (round ? 200 : 429) });
    w.install();
    expect(w.triggers).toHaveLength(1);
    expect(w.logs.join()).toContain("429");
    w.next();
    expect(w.lines()[0]).toMatch(/^heartbeat/);
  });
  it.each<[string, Record<string, string>, string]>([
    ["ไม่มีลิงก์", { WEBHOOK_URL: "" }, "WEBHOOK_URL"],
    ["ลิงก์ไม่ครบ", { WEBHOOK_URL: HOOK.slice(0, 50) }, "WEBHOOK_URL"],
    ["ลิงก์เว็บอื่น", { WEBHOOK_URL: "https://evil.test/" }, "WEBHOOK_URL"],
    ["ไม่มีผู้ส่ง", { SENDERS: " , " }, "SENDERS"],
    ["ผู้ส่งไม่ใช่อีเมล", { SENDERS: "scb.co.th" }, "SENDERS"],
    ["ผู้ส่งมีคำค้นปน", { SENDERS: "a@b.co) OR (x" }, "SENDERS"],
  ])("%s บอกชื่อค่าที่ต้องแก้ และไม่เริ่ม", (_, props, name) => {
    const w = world({ props });
    expect(() => w.install()).toThrow(name);
    expect(w.tries).toEqual([]);
    expect(w.triggers).toEqual([]);
  });
  it("รัน install ระหว่างที่รอบก่อนยังไม่จบ บอกให้รันใหม่ ไม่เงียบไปเฉยๆ", () => {
    const w = world();
    w.locked = true;
    expect(() => w.install()).toThrow("รันใหม่");
    expect(w.triggers).toEqual([]);
  });
  it("ขอสิทธิ์แค่อ่าน Gmail ส่งข้อมูลออก และตั้งเวลา", () => {
    const manifest = JSON.parse(
      readFileSync("scripts/gmail/appsscript.json", "utf8"),
    );
    expect(manifest.oauthScopes.sort()).toEqual([
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/script.external_request",
      "https://www.googleapis.com/auth/script.scriptapp",
    ]);
    expect(CODE).not.toMatch(/GmailApp|MailApp/);
  });
});

describe("ส่งอีเมลใหม่", () => {
  it.each(["scbOut", "scbAlert", "scbIn", "kkpIn", "kkpOut"] as const)(
    "บอทอ่านไฟล์ของ %s ได้ครบ ตั้งแต่ใน Gmail จนเป็นรายการ",
    async (name) => {
      const { mail: source, answer } = mails[name];
      const domain = /@([\w.]+)/.exec(source.from)![1]!;
      const w = started();
      w.now = source.receivedAt.getTime();
      w.props.delete("bank-mail");
      w.install();
      const at = source.receivedAt.getTime() + MINUTE;
      w.inbox.push(
        mail({
          id: "18f0c2a9b7d3e415",
          at,
          from: source.from,
          foundBy: /[\w.-]+@[\w.-]+/.exec(source.from)![0],
          subject: source.subject,
          auth: [auth(domain)],
          // ไทยพาณิชย์พิมพ์เลขบัญชีของผู้รับเต็ม
          body: plain(source.text.replace(/(?<=ไปยัง.*)xxxxxx/, "900000")),
        }),
      );
      w.now += 10 * MINUTE;
      w.call("checkMail()", null);
      expect(w.posts.at(-1)!.file).not.toContain("900000");
      const file = parseMailFile(w.posts.at(-1)!.file!)!;
      expect(file).toMatchObject({
        id: "18f0c2a9b7d3e415",
        subject: source.subject,
        receivedAt: new Date(at),
      });
      const read = (m: typeof source) =>
        interpretMail(m, async () => answer, mails.OWNER);
      expect(await read(file)).toEqual(await read(source));
      expect(await read(file)).toMatchObject({ kind: "transaction" });
    },
  );
  it("ส่งเป็นไฟล์ ไม่แจ้งเตือน ไม่ mention และไม่ส่งซ้ำ", () => {
    const w = started();
    const m = mail();
    w.inbox.push(m);
    w.next(5);
    expect(w.files()).toEqual(names(m));
    const { url, options } = w.tries.at(-1)!;
    expect(url).toBe(`${HOOK}?wait=true`);
    expect(options.muteHttpExceptions).toBe(true);
    expect(JSON.parse(options.payload.payload_json)).toMatchObject({
      flags: 4096,
      allowed_mentions: { parse: [] },
    });
  });
  it("ค้นเฉพาะผู้ส่งที่ตั้งไว้ รวมถังขยะ และเรียงจากเก่าไปใหม่แม้มีหลายหน้า", () => {
    const w = started();
    const list = [1, 2, 3, 4, 5].map((n) => mail({ at: T0 + n * MINUTE }));
    w.inbox.push(...list, mail({ foundBy: "friend@example.com" }));
    w.next();
    expect(w.files()).toEqual(names(...list));
    expect(w.queries.at(-1)).toMatchObject({ includeSpamTrash: true });
    expect(w.queries.at(-1).q).toContain(`from:(${SCB} OR no-reply@kkpfg.com)`);
  });
  it("อีเมลที่โผล่ช้ากว่าเวลาของมันหลายชั่วโมงยังถูกส่ง", () => {
    const w = started();
    w.next(60);
    const late = mail({ at: T0 + HOUR });
    w.inbox.push(late);
    w.next();
    expect(w.files()).toEqual(names(late));
  });
  it("ใช้ไปหลายเดือน สิ่งที่จำไว้ไม่โตขึ้นเรื่อยๆ", () => {
    const w = started();
    for (let day = 0; day < 60; day++) {
      for (let n = 0; n < 8; n++)
        w.inbox.push(mail({ at: w.now + n * MINUTE }));
      w.next(144);
    }
    expect(w.files()).toHaveLength(480);
    expect(w.props.get("bank-mail")!.length).toBeLessThan(2000);
  }, 30_000);
});

describe("ส่งไม่สำเร็จ", () => {
  it.each([403, 429, 500, 503, "throw"] as const)(
    "%s หยุดรอบนี้ แล้วส่งต่อจากฉบับเดิมรอบถัดไป",
    (code) => {
      let tries = 0;
      const w = started({
        reply: (round) => (round === 1 && ++tries === 2 ? code : 200),
      });
      const list = [1, 2, 3].map((n) => mail({ at: T0 + n * MINUTE }));
      w.inbox.push(...list);
      w.next();
      expect(w.files()).toEqual(names(list[0]!));
      expect(tries).toBe(2);
      w.next();
      expect(w.files()).toEqual(names(...list));
      w.next(3);
      expect(w.files()).toHaveLength(3);
    },
  );
  it("Discord ล่มสามวัน ค้าง 45 ฉบับ กลับมาแล้วทยอยส่งครบทุกฉบับ", () => {
    const w = started({ reply: (round) => (round < 432 ? 503 : 200) });
    const list = Array.from({ length: 45 }, (_, n) =>
      mail({ at: T0 + n * 1.5 * HOUR }),
    );
    w.inbox.push(...list);
    w.next(440);
    expect(w.files()).toEqual(names(...list));
  });
  it("ของค้างมาก ส่งรอบละไม่เกิน 20 เว้นช่วง และครบในรอบต่อๆ ไป", () => {
    const w = started();
    const list = Array.from({ length: 45 }, (_, n) =>
      mail({ at: T0 + n * 1000 }),
    );
    w.inbox.push(...list);
    w.next();
    expect(w.files()).toHaveLength(20);
    const times = w.tries.slice(-20).map((t) => t.at);
    expect(times.slice(1).every((t, i) => t - times[i]! >= 1000)).toBe(true);
    w.next(2);
    expect(w.files()).toEqual(names(...list));
  });
  it("อีเมลปลอมหลายร้อยฉบับในวันเดียว ไม่ทำให้ฉบับจริงค้าง และไม่เตือนซ้ำ", () => {
    const w = started();
    const fake = { auth: [auth("scb.co.th", "fail")] };
    for (let n = 0; n < 600; n++) w.inbox.push(mail({ ...fake, at: T0 + n }));
    const real = mail({ at: T0 + HOUR });
    w.inbox.push(real);
    w.next(40);
    expect(w.lines()).toHaveLength(600);
    expect(w.files()).toEqual(names(real));
    // สิ่งที่จำไว้หดกลับแล้วยังอ่านต่อได้ ไม่มีเศษของเดิมปน
    const later = mail({ at: T0 + 80 * HOUR });
    w.inbox.push(later);
    w.next(600);
    expect(w.files()).toEqual(names(real, later));
  });
  it("หัวข้อฉบับหนึ่งเข้ารหัสผิดรูปแบบ ไม่ขวางฉบับอื่น", () => {
    const w = started();
    const bad = mail({ subject: "=?UTF-8?B?@@ผิด@@?=" });
    const good = mail({ at: T0 + 6 * MINUTE });
    w.inbox.push(bad, good);
    w.next();
    expect(w.files()).toEqual(names(bad, good));
  });
  it("Discord รับแล้วแต่คำตอบหาย ส่งซ้ำด้วย id เดิมให้บอทข้ามได้", () => {
    const w = started({ reply: (round) => (round === 1 ? "lost" : 200) });
    const m = mail();
    w.inbox.push(m);
    w.next(3);
    expect(w.files()).toEqual(names(m, m));
  });
  it.each([401, 404])("%i แปลว่าลิงก์ใช้ไม่ได้แล้ว หยุดตั้งเวลา", (code) => {
    const w = started({ reply: (round) => (round ? code : 200) });
    const m = mail();
    w.inbox.push(m);
    expect(() => w.next()).toThrow("install");
    expect(w.triggers).toEqual([]);
  });
  it("ลิงก์ผิดตั้งแต่ตอนติดตั้ง ไม่ตั้งเวลา", () => {
    const w = world({ reply: () => 404 });
    expect(() => w.install()).toThrow("404");
    expect(w.triggers).toEqual([]);
  });
  it("400 หยุดพร้อม error ไม่ข้ามฉบับนั้นเงียบๆ และไม่ส่ง heartbeat กลบ", () => {
    const w = started({ reply: (round) => (round ? 400 : 200) });
    w.inbox.push(mail());
    for (let i = 0; i < 150; i++) expect(() => w.next()).toThrow("400");
    expect(w.posts).toEqual([]);
    expect(w.tries.slice(1).every((t) => t.file)).toBe(true);
    expect(w.triggers).toHaveLength(1);
    expect(w.locked).toBe(false);
  });
  it("ลิงก์ไม่หลุดไปใน log หรือ error", () => {
    for (const code of [400, 404, 429, "throw"] as const) {
      const w = world({ reply: () => code });
      const errors: string[] = [];
      for (const run of [w.install, () => w.next(), () => w.next()])
        try {
          run();
        } catch (error) {
          errors.push(String(error), (error as Error).stack ?? "");
        }
      expect([...w.logs, ...errors].join()).not.toContain("sEcReT");
    }
  });
  it("รอบก่อนยังไม่จบ ข้ามรอบนี้", () => {
    const w = started();
    w.inbox.push(mail());
    w.locked = true;
    w.next();
    expect(w.posts).toEqual([]);
  });
});

describe("สัญญาณว่ายังทำงาน", () => {
  it("ไม่มีอีเมลเลย ส่งวันละครั้ง ห่างกันไม่ถึง 26 ชั่วโมงแม้โดนปฏิเสธบางครั้ง", () => {
    const w = world({ reply: (round) => (round % 7 === 4 ? 429 : 200) });
    w.install();
    w.next(144 * 5);
    const beats = w.tries.filter((t) => /^heartbeat/.test(t.content));
    expect(w.lines()).toHaveLength(5);
    const ok = beats.filter((t, i) => beats[i + 1]?.at !== t.at);
    for (const [i, t] of ok.slice(1).entries())
      expect(t.at - ok[i]!.at).toBeLessThan(26 * HOUR);
  });
  it("มีอีเมลทุกวันอยู่แล้ว ไม่ต้องส่งเพิ่ม", () => {
    const w = started();
    for (let d = 0; d < 4; d++) w.inbox.push(mail({ at: T0 + d * 20 * HOUR }));
    w.next(144 * 3);
    expect(w.lines()).toEqual([]);
    expect(w.files()).toHaveLength(4);
  });
});

describe("เนื้อหาที่ไม่ส่ง", () => {
  const SECRET = "ความลับในเนื้อหา";
  const only = (over: Parameters<typeof mail>[0]) => {
    const w = started();
    w.inbox.push(mail({ body: plain(SECRET), ...over }));
    w.next(2);
    expect(JSON.stringify(w.tries.slice(1).map((t) => [t.content, t.file])))
      .not // heartbeat แรกไม่นับ
      .toContain(SECRET);
    expect(w.files()).toEqual([]);
    expect(w.lines()).toHaveLength(1);
    return w.lines()[0]!;
  };
  it.each<[string, Parameters<typeof mail>[0]]>([
    ["DMARC ไม่ผ่าน", { auth: [auth("scb.co.th", "fail")] }],
    ["ไม่มีผลตรวจ", { auth: [] }],
    [
      "ผลตรวจจากเซิร์ฟเวอร์อื่น",
      { auth: [auth().replace("mx.google.com", "mx.evil.test")] },
    ],
    [
      "ผู้ส่งแทรกผลตรวจปลอมมาใต้ของจริง",
      { auth: [auth("scb.co.th", "fail"), auth()] },
    ],
    ["ผ่านแต่เป็นของโดเมนอื่น", { auth: [auth("evil.test")] }],
    [
      "ผ่านโดเมนที่ลงท้ายคล้ายกัน",
      {
        auth: [
          auth("evil.test").replace(
            "header.from=evil.test",
            "header.from=co.th.evil.test",
          ),
        ],
      },
    ],
    // ถ้าโดเมนไม่มี DMARC Gmail จะไม่ใส่ผลนี้ จึงเหลือแต่ข้อความที่ผู้ส่งแทรกมา
    [
      "คำว่าผ่านอยู่ในเครื่องหมายคำพูดของที่อยู่ผู้ส่ง",
      {
        auth: [
          'mx.google.com; spf=pass smtp.mailfrom="x; dmarc=pass header.from=scb.co.th"@evil.test',
        ],
      },
    ],
    [
      "คำว่าผ่านอยู่ในวงเล็บ",
      {
        auth: [
          "mx.google.com; spf=none (a (b) ; dmarc=pass header.from=scb.co.th ; c)",
        ],
      },
    ],
    [
      "มีผลตรวจสองผลในหัวเดียว",
      { auth: [`${auth()}; dmarc=fail header.from=scb.co.th`] },
    ],
    [
      "ที่อยู่ธนาคารเป็นแค่ชื่อที่แสดง",
      { from: `"${SCB}" <a@evil.test>`, auth: [auth("evil.test")] },
    ],
    ["มีผู้ส่งสองหัว", { extra: [{ name: "from", value: "a@evil.test" }] }],
  ])("%s ส่งแค่คำเตือน", (_, over) => {
    const line = only(over);
    expect(line).toMatch(/^unverified/);
    expect(line).not.toContain("evil");
  });
  it.each([
    "รหัส OTP สำหรับทำรายการ",
    "Your OTP code",
    "เปลี่ยนรหัสผ่านสำเร็จ",
    "Password changed",
    `=?UTF-8?B?${Buffer.from("รหัสผ่านใหม่").toString("base64")}?=`,
    "=?utf-8?Q?Your_OT=50?=",
    "รหัสยืนยันการทำรายการ",
    "รหัส\u200bผ่าน ชั่วคราว",
    "OTP123456 คือรหัสของคุณ",
    "Your verification code",
    "One-Time PIN",
    "Passcode for login",
  ])("หัวข้อ %s ส่งแค่ว่าข้าม", (subject) => {
    expect(only({ subject })).toMatch(/^skipped-otp/);
  });
  it("ตัวอักษรไทยถูกแบ่งครึ่งระหว่างสองคำที่เข้ารหัส ยังเห็นว่าเป็นรหัสผ่าน", () => {
    const raw = Buffer.from("แจ้งรหัสผ่านใหม่");
    const word = (bytes: Buffer) => `=?UTF-8?B?${bytes.toString("base64")}?=`;
    for (let cut = 1; cut < raw.length; cut++) {
      const halves = [raw.subarray(0, cut), raw.subarray(cut)].map(word);
      expect(only({ subject: halves.join("\r\n ") })).toMatch(/^skipped-otp/);
    }
  });
  it.each(["แจ้งผลการโอนเงิน", "Footprint shop payment", "รหัสอ้างอิง 1234"])(
    "หัวข้อ %s ไม่เกี่ยวกับรหัสลับ ส่งตามปกติ",
    (subject) => {
      const w = started();
      w.inbox.push(mail({ subject }));
      w.next();
      expect(w.files()).toHaveLength(1);
    },
  );
  it("คำว่า OTP ในเนื้อหาไม่ทำให้ถูกข้าม", () => {
    const w = started();
    w.inbox.push(
      mail({ body: plain("โอนเงิน 60.00 บาท\nอย่าบอก OTP กับใคร") }),
    );
    w.next();
    expect(w.files()).toHaveLength(1);
  });
});

describe("แปลงเป็นข้อความ", () => {
  const textOf = (body: Part, over = {}) => {
    const w = started();
    w.inbox.push(mail({ body, ...over }));
    w.next();
    return parseMailFile(w.posts[0]!.file!)!;
  };
  it("HTML คงการขึ้นบรรทัด ไม่มีแท็ก สไตล์ หรือรหัสอักขระหลงเหลือ", () => {
    const body =
      html(`<html><head><style>p{color:red}</style><title>ไม่เอา</title></head>
      <body><!-- ซ่อน --><p>เรียน คุณสมชาย&nbsp;ใจดี</p><table><tr><td>จำนวน
      (บาท):</td><td><b>1,250.50</b></td></tr><tr><td>จาก:</td><td>A &amp; B &lt;x&gt; &#3585;&#x0E02;</td></tr></table>
      บรรทัดหนึ่ง<br/>บรรทัดสอง<script>alert(1)</script></body></html>`);
    expect(textOf(body).text).toBe(
      "เรียน คุณสมชาย ใจดี\nจำนวน (บาท): 1,250.50\nจาก: A & B <x> กข\nบรรทัดหนึ่ง\nบรรทัดสอง",
    );
  });
  it("อีเมลซ้อนหลายชั้น ใช้ข้อความล้วน ถ้าว่างใช้ HTML และไม่อ่านไฟล์แนบ", () => {
    const nested = (...parts: Part[]): Part => ({
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "application/pdf", body: {} },
        { mimeType: "multipart/alternative", parts },
      ],
    });
    expect(textOf(nested(html("<p>จากเว็บ</p>"), plain("ล้วน"))).text).toBe(
      "ล้วน",
    );
    expect(textOf(nested(plain(" \r\n "), html("<p>จากเว็บ</p>"))).text).toBe(
      "จากเว็บ",
    );
    expect(textOf({ mimeType: "application/pdf", body: {} }).text).toBe("");
  });
  it("รับเนื้อหาที่ยังเข้ารหัส base64 และภาษาไทยแบบเก่า", () => {
    const data = Buffer.from("โอนเงิน ÿ?>").toString("base64url");
    expect(textOf({ ...plain(""), body: { data } }).text).toBe("โอนเงิน ÿ?>");
    const thai = Buffer.from([0xe2, 0xcd, 0xb9]);
    expect(textOf(part("text/plain", thai, "windows-874")).text).toBe("โอน");
  });
  it("ปิดเฉพาะยอดคงเหลือ ไม่ปิดยอดของรายการที่อยู่บรรทัดเดียวกัน", () => {
    const { text } = textOf(
      plain(
        "จำนวนเงิน 300.00 บาท ยอดเงินคงเหลือ 12,345.67 บาท วันที่ 30/12/2026\nAvailable Balance (THB): 9,876.54\nยอดเงินที่ใช้ได้\n5,555.55\nยอดคงเหลือ\nค่าธรรมเนียม 7.00",
      ),
    );
    for (const hidden of ["12,345", "345.67", "9,876", "5,555"])
      expect(text).not.toContain(hidden);
    for (const kept of ["300.00 บาท", "30/12/2026", "ค่าธรรมเนียม 7.00"])
      expect(text).toContain(kept);
  });
  it.each([
    "ยอดคงเหลือ\n\n9,876.54",
    "ยอดคงเหลือ :\n \n9,876.54 บาท",
    "ยอดคงเหลือที่ใช้ได้ (บาท)\n:\n9,876.54",
    "ยอดคงเหลือ\nบาท 9,876.54",
    "Available Balance\nTHB\n9,876.54",
  ])("ป้ายยอดคงเหลืออยู่คนละบรรทัดกับตัวเลขก็ปิด %j", (balance) => {
    const { text } = textOf(plain(`จำนวนเงิน 300.00 บาท\n${balance}`));
    expect(text).toContain("300.00");
    expect(text).not.toContain("9,876.54");
  });
  it.each([
    "ยอดคงเหลือ: -\nจำนวนเงิน 300.00 บาท",
    "ยอดคงเหลือ\n\nจำนวนเงิน\n300.00 บาท",
  ])("ไม่มียอดคงเหลือ ไม่ไปปิดยอดของช่องถัดไป %j", (body) => {
    expect(textOf(plain(body)).text).toContain("300.00");
  });
  it.each([
    ["เบอร์บัญชี 9000005678", "เบอร์บัญชี xxxxxx5678"],
    ["เลขที่บัญชี9000005678จำนวนเงิน", "เลขที่บัญชีxxxxxx5678จำนวนเงิน"],
    ["บัญชี 123-4-59876-0 ชื่อ", "บัญชี xxxxxx8760 ชื่อ"],
    ["พร้อมเพย์ 081-234-5678", "พร้อมเพย์ xxxxxx5678"],
    ["บัตร 1234-5678-9012-3456", "บัตร xxxxxx3456"],
    ["บัญชี ๙๐๐๐๐๐๕๖๗๘", "บัญชี xxxxxx๕๖๗๘"],
    ["เลขอ้างอิง: -\nไปยัง 9000005678", "เลขอ้างอิง: -\nไปยัง xxxxxx5678"],
    ["9000005678 9000004321", "xxxxxx5678 xxxxxx4321"],
    ["9000005678,9000004321.", "xxxxxx5678,xxxxxx4321."],
  ])("เลขบัญชีเต็มเหลือแค่สี่ตัวท้าย %j", (body, expected) => {
    expect(textOf(plain(body)).text).toBe(expected);
    expect(
      textOf(plain("ก"), { subject: body.replace("\n", " ") }).subject,
    ).toBe(expected.replace("\n", " "));
  });
  it.each([
    "จากบัญชี xxxxxx1234 และ X5678 และ xxx-x-x1234-5",
    "จำนวนเงิน 1,234,567.89 บาท",
    "จำนวนเงิน 1234567890.00 บาท",
    "วันที่ 30/12/2026 - 16:39 หรือ 2026-12-30 09:05:42",
    "โทร 02-777-7777",
    "หมายเลขอ้างอิง: 202612300905123456",
    "รหัสอ้างอิง SCB2026123009051234",
    "Ref. No. : 2026123009051234",
  ])("ไม่ปิดเลขที่ไม่ใช่เลขบัญชีเต็ม %j", (body) => {
    expect(textOf(plain(body)).text).toBe(body);
  });
  it("ตัวเลขยาวผิดปกติไม่ทำให้สคริปต์ค้าง", () => {
    const began = performance.now();
    textOf(plain(`${"1".repeat(200_000)}.55`));
    expect(performance.now() - began).toBeLessThan(2_000);
  });
  it("หัวข้อที่มีการขึ้นบรรทัดปลอมหัวไฟล์ไม่ได้ และหัวข้อที่เข้ารหัสอ่านออก", () => {
    const words = ["แจ้งผล", "การโอน"].map(
      (w) => `=?UTF-8?B?${Buffer.from(w).toString("base64")}?=`,
    );
    const fake = textOf(plain("ก"), {
      subject: "โอน\r\nid: ปลอม\n\nเนื้อหาปลอม",
    });
    expect(fake.subject).toBe("โอน id: ปลอม เนื้อหาปลอม");
    expect(fake.text).toBe("ก");
    expect(textOf(plain("ก"), { subject: words.join("\r\n ") }).subject).toBe(
      "แจ้งผลการโอน",
    );
  });
  it("ยาวเกินไปตัดที่ 20,000 ตัว", () => {
    expect(textOf(plain("ก".repeat(30_000))).text).toHaveLength(20_000);
  });
});
