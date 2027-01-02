import { sql } from "drizzle-orm";
import { z } from "zod";
import { TX_TYPES } from "./categories";
import type { Db } from "./db/client";
import {
  bankMails,
  botState,
  budgets,
  processedAttachments,
  recurring,
  transactions,
} from "./db/schema";
import { isTableMissing } from "./errors";

/** ทุกตารางยกเว้น login_failures ซึ่งใช้แค่จำกัดการเดารหัสผ่านใน 15 นาที */
export const BACKUP_TABLES = {
  transactions,
  processedAttachments,
  botState,
  budgets,
  recurring,
  bankMails,
};
type Rows = {
  [
    K in keyof typeof BACKUP_TABLES
  ]: (typeof BACKUP_TABLES)[K]["$inferSelect"][];
};
export type Backup = { version: 1 } & Rows;

const text = z.string();
const optional = z.string().nullable();
const satang = z.int().positive();
const date = z.iso.datetime().transform((value) => new Date(value));
/** ถ้าเพิ่มช่องในตารางแล้วลืมเพิ่มที่นี่ typecheck จะไม่ผ่าน */
const backupSchema = z.strictObject({
  version: z.literal(1),
  transactions: z.array(
    z.strictObject({
      id: z.guid(),
      type: z.enum(TX_TYPES),
      amountSatang: satang,
      occurredAt: date,
      senderName: optional,
      senderBank: optional,
      receiverName: optional,
      receiverBank: optional,
      reference: optional,
      category: text,
      note: optional,
      messageUrl: optional,
      dedupeKey: text,
      createdAt: date,
    }),
  ),
  processedAttachments: z.array(
    z.strictObject({
      attachmentId: text,
      outcome: z.enum(["saved", "duplicate", "not_slip"]),
      processedAt: date,
    }),
  ),
  botState: z.array(z.strictObject({ key: text, value: text })),
  budgets: z.array(
    z.strictObject({
      category: text,
      limitSatang: satang,
      alertedMonth: optional,
      alertedLevel: z.int(),
    }),
  ),
  // ไฟล์จากรุ่นก่อนไม่มีสองตารางนี้
  recurring: z
    .array(
      z.strictObject({
        id: z.guid(),
        name: text,
        category: text,
        amountSatang: satang,
        day: z.int().min(1).max(31),
        handledMonth: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
      }),
    )
    .default([]),
  bankMails: z
    .array(
      z.strictObject({
        mailId: text,
        messageId: optional,
        outcome: z.enum([
          "watched",
          "saved",
          "matched",
          "asked",
          "waiting",
          "unreadable",
          "not_transaction",
        ]),
        transactionId: z.guid().nullable(),
        direction: z.enum(["in", "out"]).nullable(),
        amountSatang: satang.nullable(),
        occurredAt: date.nullable(),
        timeGuessed: z.boolean(),
        ownKind: z.enum(["spending", "saving"]).nullable(),
        bank: optional,
        ownAccount: optional,
        counterAccount: optional,
        counterName: optional,
        counterBank: optional,
        processedAt: date,
      }),
    )
    .default([]),
}) satisfies z.ZodType<Backup>;

/**
 * ต้องสำรองได้ก่อนรัน db:migrate ซึ่งเป็นตอนที่ควรสำรองที่สุด
 * transaction ย่อยกันไม่ให้ตารางอื่นอ่านไม่ได้ไปด้วย
 */
const ifExists = <T>(tx: Db, read: (tx: Db) => Promise<T[]>): Promise<T[]> =>
  tx.transaction(read).catch((error: unknown) => {
    if (isTableMissing(error)) return [];
    throw error;
  });

/** อ่านทุกตารางจากจังหวะเดียวกัน แม้บอทกำลังบันทึกอยู่ */
export const readBackup = (db: Db): Promise<Backup> =>
  db.transaction(
    async (tx) => ({
      version: 1,
      transactions: await tx.select().from(transactions),
      processedAttachments: await tx.select().from(processedAttachments),
      botState: await tx.select().from(botState),
      budgets: await tx.select().from(budgets),
      recurring: await ifExists(tx, (t) => t.select().from(recurring)),
      bankMails: await ifExists(tx, (t) => t.select().from(bankMails)),
    }),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );

/** คืน null ถ้าไฟล์เสีย ไม่ครบ หรือไม่ใช่ไฟล์สำรอง */
export function parseBackup(file: string): Backup | null {
  try {
    return backupSchema.parse(JSON.parse(file));
  } catch {
    return null;
  }
}

/** ตารางที่ข้อมูลสองชุดต่างกัน ไม่สนลำดับแถวและลำดับช่อง */
export function changedTables(a: Backup, b: Backup): (keyof Rows)[] {
  const contentOf = (rows: object[]) =>
    JSON.stringify(
      rows.map((row) => JSON.stringify(Object.entries(row).sort())).sort(),
    );
  return (Object.keys(BACKUP_TABLES) as (keyof Rows)[]).filter(
    (name) => contentOf(a[name]) !== contentOf(b[name]),
  );
}

/** Postgres รับค่าได้ไม่เกิน 65,535 ค่าต่อคำสั่ง */
const ROWS_PER_INSERT = 1000;

/** กู้ลงฐานข้อมูลว่างเท่านั้น คืน false โดยไม่แตะอะไรถ้ามีข้อมูลอยู่แล้ว */
export const restoreBackup = (db: Db, backup: Backup): Promise<boolean> =>
  db.transaction(async (tx) => {
    // กันบอทที่เพิ่งเปิดเขียนแทรกระหว่างตรวจกับเขียน
    await tx.execute(
      sql`lock table ${transactions}, ${processedAttachments}, ${botState}, ${budgets}, ${recurring}, ${bankMails} in exclusive mode`,
    );
    for (const table of Object.values(BACKUP_TABLES))
      if (await tx.$count(table)) return false;
    for (const [name, table] of Object.entries(BACKUP_TABLES)) {
      const rows = backup[name as keyof Rows];
      for (let i = 0; i < rows.length; i += ROWS_PER_INSERT)
        await tx.insert(table).values(rows.slice(i, i + ROWS_PER_INSERT));
    }
    return true;
  });
