import { inArray } from "drizzle-orm";
import type { Db } from "../lib/db/client";
import { botState } from "../lib/db/schema";

const CURSOR = "last_message_id";
const INSTANCE = "active_instance";
export const PAGE_SIZE = 100;

export type InboxOptions<T extends { id: string }> = {
  db: Db;
  instance: string;
  /** id ข้อความล่าสุดในห้อง ใช้เป็นจุดเริ่มตอนเปิดบอทครั้งแรก */
  latestId(): Promise<string>;
  fetchAfter(cursor: string): Promise<T[]>;
  handle(message: T): Promise<void>;
  /** มีบอทอีกตัวเปิดขึ้นมาแทน */
  onReplaced(): void;
};

/**
 * อ่านข้อความในห้องตามลำดับโดยจำตำแหน่งล่าสุดไว้ในฐานข้อมูล
 * ทั้งข้อความใหม่และข้อความค้างผ่านทางนี้ทางเดียว ตำแหน่งจึงไม่มีทางข้ามข้อความที่ยังไม่ได้อ่าน
 */
export class Inbox<T extends { id: string }> {
  private stopped = false;
  constructor(private readonly o: InboxOptions<T>) {}

  /** ประกาศว่าตัวนี้คือบอทที่ใช้งาน ตัวเก่าที่เปิดค้างไว้จะหยุดเอง */
  claim = () => this.set(INSTANCE, this.o.instance);

  stop(): void {
    this.stopped = true;
  }

  /** seen คือข้อความที่ Discord เพิ่งแจ้งมา เผื่อรายการที่ดึงยังตามไม่ทัน */
  async sync(seen?: T): Promise<number> {
    if (this.stopped) return 0;
    const rows = await this.o.db
      .select()
      .from(botState)
      .where(inArray(botState.key, [CURSOR, INSTANCE]));
    const state = new Map(rows.map((r) => [r.key, r.value]));
    if (state.get(INSTANCE) !== this.o.instance) {
      this.stop();
      this.o.onReplaced();
      return 0;
    }

    let cursor = state.get(CURSOR);
    if (!cursor) {
      // ครั้งแรก: เริ่มนับจากตอนนี้ ไม่ย้อนอ่านประวัติเก่าทั้งห้อง
      cursor = seen ? String(BigInt(seen.id) - 1n) : await this.o.latestId();
      await this.set(CURSOR, cursor);
    }

    let count = 0;
    for (;;) {
      const page = await this.o.fetchAfter(cursor);
      const complete = page.length < PAGE_SIZE;
      if (
        complete &&
        seen &&
        BigInt(seen.id) > BigInt(cursor) &&
        !page.some((m) => m.id === seen.id)
      )
        page.push(seen);
      page.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
      for (const message of page) {
        if (this.stopped) return count;
        await this.o.handle(message);
        await this.set(CURSOR, message.id);
        cursor = message.id;
        count++;
      }
      if (complete) return count;
    }
  }

  private async set(key: string, value: string): Promise<void> {
    await this.o.db
      .insert(botState)
      .values({ key, value })
      .onConflictDoUpdate({ target: botState.key, set: { value } });
  }
}

/** เรียกงานซ้ำเมื่อพลาด โดยรอนานขึ้นเรื่อยๆ จาก 30 วินาทีถึง 30 นาที */
export class Retrier {
  private failures = 0;
  private timer: NodeJS.Timeout | undefined;
  constructor(
    private readonly job: () => Promise<unknown>,
    private readonly onError: (error: unknown, retryInMs: number) => void,
  ) {}

  async run(job = this.job): Promise<void> {
    try {
      await job();
      this.failures = 0;
      this.cancel();
    } catch (error) {
      const delay = Math.min(30_000 * 2 ** this.failures++, 30 * 60_000);
      this.cancel();
      this.timer = setTimeout(() => void this.run(), delay);
      this.onError(error, delay);
    }
  }

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
