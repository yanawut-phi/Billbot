import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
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

/** อีเมลธนาคารที่อ่านแล้ว ไม่เก็บเนื้อหา เก็บแค่ที่ใช้จับคู่กับสลิปและจัดประเภท */
export const bankMails = pgTable(
  "bank_mails",
  {
    /** id จาก Gmail กันอ่านซ้ำ */
    mailId: text("mail_id").primaryKey(),
    /** ข้อความใน Discord ที่มีอีเมลนี้ ใช้กลับไปอ่านใหม่ */
    messageId: text("message_id"),
    /** watched คืออ่านแล้วแต่ไม่ได้บันทึกเป็นรายการ ส่วน waiting คือยังอ่านไม่ได้ เช่น โควตาหมด */
    outcome: text("outcome")
      .$type<
        | "watched"
        | "saved"
        | "matched"
        | "asked"
        | "waiting"
        | "unreadable"
        | "not_transaction"
      >()
      .notNull(),
    /** ไม่ผูก foreign key เพื่อให้จำได้แม้รายการถูกลบ */
    transactionId: uuid("transaction_id"),
    direction: text("direction").$type<"in" | "out">(),
    amountSatang: bigint("amount_satang", { mode: "number" }),
    occurredAt: timestamp("occurred_at", { withTimezone: true }),
    /** อ่านวันหรือเวลาจากอีเมลไม่ได้ จึงใช้ยืนยันว่าเป็นรายการเดียวกับสลิปไม่ได้ */
    timeGuessed: boolean("time_guessed").notNull().default(false),
    /** บัญชีของเจ้าของเป็นบัญชีใช้จ่ายหรือออม ตามค่าตั้งตอนที่อ่าน */
    ownKind: text("own_kind").$type<"spending" | "saving">(),
    bank: text("bank"),
    /** เลขท้ายที่มองเห็นเท่านั้น */
    ownAccount: text("own_account"),
    counterAccount: text("counter_account"),
    counterName: text("counter_name"),
    counterBank: text("counter_bank"),
    processedAt: timestamp("processed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "bank_mails_outcome_valid",
      sql`${t.outcome} in ('watched', 'saved', 'matched', 'asked', 'waiting', 'unreadable', 'not_transaction')`,
    ),
    check("bank_mails_direction_valid", sql`${t.direction} in ('in', 'out')`),
    check(
      "bank_mails_own_kind_valid",
      sql`${t.ownKind} in ('spending', 'saving')`,
    ),
    check("bank_mails_amount_positive", sql`${t.amountSatang} > 0`),
    check(
      "bank_mails_transaction_complete",
      sql`${t.outcome} in ('waiting', 'unreadable', 'not_transaction') or (${t.direction} is not null and ${t.amountSatang} is not null and ${t.occurredAt} is not null)`,
    ),
    check(
      "bank_mails_accounts_masked",
      sql`char_length(${t.ownAccount}) <= 4 and char_length(${t.counterAccount}) <= 4`,
    ),
  ],
);
export type BankMailRow = typeof bankMails.$inferSelect;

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
