import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { TxType } from "../categories";

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").$type<TxType>().notNull(),
    /** เก็บเป็นสตางค์ เพื่อไม่ให้ทศนิยมคลาดเคลื่อน */
    amountSatang: bigint("amount_satang", { mode: "number" }).notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    senderName: text("sender_name"),
    senderBank: text("sender_bank"),
    receiverName: text("receiver_name"),
    receiverBank: text("receiver_bank"),
    reference: text("reference"),
    category: text("category").notNull(),
    note: text("note"),
    messageUrl: text("message_url"),
    /** ใช้กันบันทึกสลิปใบเดิมซ้ำ */
    dedupeKey: text("dedupe_key").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("transactions_occurred_at_idx").on(t.occurredAt),
    check("transactions_amount_positive", sql`${t.amountSatang} > 0`),
    check(
      "transactions_type_valid",
      sql`${t.type} in ('income', 'expense', 'transfer', 'pending')`,
    ),
  ],
);
export type Transaction = typeof transactions.$inferSelect;

/** รูปที่อ่านไปแล้ว: กันไม่ให้อ่านซ้ำ แม้รายการจะถูกลบไปแล้ว */
export const processedAttachments = pgTable("processed_attachments", {
  attachmentId: text("attachment_id").primaryKey(),
  outcome: text("outcome")
    .$type<"saved" | "duplicate" | "not_slip">()
    .notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const botState = pgTable("bot_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/** งบต่อเดือนของแต่ละหมวด */
export const budgets = pgTable(
  "budgets",
  {
    category: text("category").primaryKey(),
    limitSatang: bigint("limit_satang", { mode: "number" }).notNull(),
    /** เตือนไปถึงระดับไหนแล้วในเดือนไหน ("2026-12") กันเตือนซ้ำ */
    alertedMonth: text("alerted_month"),
    alertedLevel: integer("alerted_level").notNull().default(0),
  },
  (t) => [check("budgets_limit_positive", sql`${t.limitSatang} > 0`)],
);

/** รายการที่มีทุกเดือน เช่น ค่าเน็ตหรือเงินเดือน ใช้เตือนเมื่อยังไม่เห็นในระบบ */
export const recurring = pgTable(
  "recurring",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull().unique(),
    category: text("category").notNull(),
    amountSatang: bigint("amount_satang", { mode: "number" }).notNull(),
    /** เดือนที่ไม่มีวันนี้ใช้วันสุดท้ายของเดือน */
    day: integer("day_of_month").notNull(),
    /** เดือนล่าสุด ("2026-12") ที่ดูแล้วว่ามีหรือเตือนไปแล้ว */
    handledMonth: text("handled_month").notNull(),
  },
  (t) => [
    check("recurring_amount_positive", sql`${t.amountSatang} > 0`),
    check("recurring_day_valid", sql`${t.day} between 1 and 31`),
  ],
);
export type Recurring = typeof recurring.$inferSelect;

export const loginFailures = pgTable(
  "login_failures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ipHash: text("ip_hash").notNull(),
    failedAt: timestamp("failed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("login_failures_ip_idx").on(t.ipHash, t.failedAt)],
);
