import { and, between, eq, gte, inArray, isNull, like, lt } from "drizzle-orm";
import { dayKey } from "./dates";
import type { Db } from "./db/client";
import {
  bankMails,
  recurring,
  transactions,
  type BankMailRow,
  type Recurring,
  type Transaction,
} from "./db/schema";
import { noTable } from "./errors";
import { hasAmount, nearest, sidesAgree, type MailTx } from "./mail/match";
import { periodRange, shiftPeriod } from "./periods";
import { dueDay, listRecurring, recurringType } from "./recurring";
import { manualKey, saveManual } from "./transactions";

/** จ่ายก่อนวันครบกำหนดได้กี่วันจึงยังนับเป็นของรอบนั้น */
const EARLY_DAYS = 7;
/** บอทปิดไปนาน เตือนย้อนหลังแค่ไม่กี่เดือนล่าสุด */
const CATCH_UP_MONTHS = 3;
const MAX_SIMILAR = 3;

/** หนึ่งรอบของรายการประจำ from ถึง to คือช่วงที่นับว่าจ่ายของรอบนี้ */
type Round = {
  item: Recurring;
  month: string;
  due: string;
  from: Date;
  to: Date;
};
export type DueRound = Round & {
  /** รายการที่นับว่าจ่ายของรอบนี้แล้ว */
  paid?: Transaction;
  /** ยอดใกล้กันแต่คนละหมวดหรือยังไม่ระบุประเภท อาจเป็นรายการนี้ที่ลงไว้ผิด */
  similar: Transaction[];
  /** อีเมลยอดใกล้กันที่เจ้าของยังไม่ได้กดบันทึก */
  mails: MailTx[];
  /** similar และ mails ที่มีอยู่แต่ไม่ได้ใส่มาเพราะเยอะเกิน */
  more: number;
};

/** ช่วงที่นับว่าจ่ายของเดือนนั้น */
function windowOf(month: string, day: number): { from: Date; to: Date } {
  const startOf = (m: string) =>
    periodRange(shiftPeriod(dueDay(m, day), -EARLY_DAYS)).from;
  return { from: startOf(month), to: startOf(shiftPeriod(month, 1)) };
}

const roundOf = (item: Recurring, month: string): Round => ({
  item,
  month,
  due: dueDay(month, item.day),
  ...windowOf(month, item.day),
});

function waitingRounds(item: Recurring, today: string): Round[] {
  const rounds: Round[] = [];
  let month = shiftPeriod(item.handledMonth, 1);
  while (dueDay(month, item.day) < today) {
    rounds.push(roundOf(item, month));
    month = shiftPeriod(month, 1);
  }
  return rounds.slice(-CATCH_UP_MONTHS);
}

type Payment = Pick<MailTx, "amountSatang" | "occurredAt">;
const gap = (round: Round, paid: Payment) =>
  Math.abs(paid.amountSatang - round.item.amountSatang);
const daysOff = (round: Round, tx: Transaction) =>
  Math.abs(tx.occurredAt.getTime() - periodRange(round.due).from.getTime());
const isClose = (amountSatang: number, expected: number) =>
  Math.abs(amountSatang - expected) * 10 <= expected;
const isWithin = (at: Date, { from, to }: { from: Date; to: Date }) =>
  at >= from && at < to;
/** อยู่ในช่วงของรอบ และยอดต่างกันไม่เกิน 10% */
const isNear = (round: Round, paid: Payment) =>
  isWithin(paid.occurredAt, round) &&
  isClose(paid.amountSatang, round.item.amountSatang);

const RECURRING = "recurring:";
const commandOf = ({ item, month }: Pick<Round, "item" | "month">) =>
  `${RECURRING}${item.id}:${month}`;

/**
 * จับคู่รายการที่บันทึกแล้วกับรอบที่ใกล้ที่สุด หนึ่งรายการใช้ได้กับรอบเดียว
 * ไม่อย่างนั้นค่าดูหนัง 159 จะทำให้ค่าฟังเพลง 149 ดูเหมือนจ่ายแล้วด้วย
 */
function match(rounds: Round[], txs: Transaction[]) {
  const pairs = rounds
    .flatMap((round) =>
      txs
        .filter(
          (tx) =>
            tx.type === recurringType(round.item) &&
            tx.category === round.item.category &&
            isNear(round, tx),
        )
        .map((tx) => ({ round, tx })),
    )
    .sort(
      (a, b) =>
        gap(a.round, a.tx) - gap(b.round, b.tx) ||
        daysOff(a.round, a.tx) - daysOff(b.round, b.tx),
    );
  // รายการที่กดจากคำเตือนรู้แน่ว่าเป็นของรอบไหน ไม่ให้รอบอื่นที่ราคาเท่ากันแย่งไป
  const sure = rounds.flatMap((round) => {
    const key = manualKey(commandOf(round));
    const tx = txs.find(({ dedupeKey }) => dedupeKey === key);
    return tx ? { round, tx } : [];
  });
  const paid = new Map<string, Transaction>();
  const used = new Set<string>();
  for (const { round, tx } of [...sure, ...pairs]) {
    const key = commandOf(round);
    if (paid.has(key) || used.has(tx.id)) continue;
    paid.set(key, tx);
    used.add(tx.id);
  }
  return { paid, used };
}

/** อีเมลที่แจ้งไว้แล้วแต่เจ้าของยังไม่ได้กดบันทึก */
async function unrecordedMails(
  db: Db,
  from: Date,
  to: Date,
): Promise<MailTx[]> {
  const rows: BankMailRow[] = await db
    .select()
    .from(bankMails)
    .where(
      and(
        eq(bankMails.outcome, "watched"),
        isNull(bankMails.transactionId),
        gte(bankMails.occurredAt, from),
        lt(bankMails.occurredAt, to),
      ),
    )
    .catch(noTable);
  return rows.filter(hasAmount);
}

/** ดูว่าแต่ละรอบมีรายการหรืออีเมลที่น่าจะเป็นการจ่ายของรอบนั้นหรือยัง */
async function inspect(
  db: Db,
  items: Recurring[],
  rounds: Round[],
): Promise<DueRound[]> {
  // รวมรอบข้างเคียงของทุกรายการ รายการที่จ่ายของรอบอื่นไปแล้วจะได้ไม่ถูกนับซ้ำ
  const months = rounds.map((round) => round.month).sort();
  const all: Round[] = [];
  const last = shiftPeriod(months.at(-1)!, 1);
  for (let m = shiftPeriod(months[0]!, -1); m <= last; m = shiftPeriod(m, 1))
    all.push(...items.map((item) => roundOf(item, m)));
  const times = all.flatMap(({ from, to }) => [from.getTime(), to.getTime()]);
  const first = new Date(Math.min(...times));
  const end = new Date(Math.max(...times));
  const txs = await db
    .select()
    .from(transactions)
    .where(
      and(
        inArray(transactions.type, ["income", "expense", "pending"]),
        gte(transactions.occurredAt, first),
        lt(transactions.occurredAt, end),
      ),
    );
  const { paid, used } = match(all, txs);
  const mails = await unrecordedMails(db, first, end);
  const isFor = (round: Round, mail: MailTx) =>
    isNear(round, mail) &&
    sidesAgree(mail, { type: recurringType(round.item) });
  const closest = <T extends Payment>(round: Round, options: T[]) =>
    options.sort((a, b) => gap(round, a) - gap(round, b)).slice(0, MAX_SIMILAR);
  return rounds.map((round) => {
    const similar = txs.filter(
      (tx) =>
        !used.has(tx.id) &&
        (tx.type === "pending" || tx.type === recurringType(round.item)) &&
        isNear(round, tx),
    );
    const waiting = mails.filter(
      (mail) =>
        isFor(round, mail) &&
        // ยอดใกล้กับรายการประจำอื่นมากกว่า จึงน่าจะเป็นของรายการนั้น
        !all.some(
          (other) => isFor(other, mail) && gap(other, mail) < gap(round, mail),
        ),
    );
    const hidden = (options: unknown[]) =>
      Math.max(0, options.length - MAX_SIMILAR);
    return {
      ...round,
      paid: paid.get(commandOf(round)),
      similar: closest(round, similar),
      mails: closest(round, waiting),
      more: hidden(similar) + hidden(waiting),
    };
  });
}

/** รอบที่ครบกำหนดแล้วและยังไม่ได้ดู เก่าสุดก่อน */
export async function dueRounds(db: Db, now: Date): Promise<DueRound[]> {
  const items = await listRecurring(db).catch(noTable);
  const today = dayKey(now);
  const waiting = items
    .flatMap((item) => waitingRounds(item, today))
    .sort((a, b) => a.due.localeCompare(b.due));
  return waiting.length ? inspect(db, items, waiting) : [];
}

type RoundResult =
  | { kind: "saved"; tx: Transaction }
  /** อาจจ่ายและบันทึกไว้แล้ว ยังไม่ได้บันทึก รอเจ้าของยืนยัน */
  | { kind: "similar"; round: DueRound };

/** บันทึกรายการประจำของเดือนนั้น กดซ้ำได้รายการเดิม apart คือเจ้าของยืนยันแล้วว่าเป็นคนละรายการ */
export async function recordRound(
  db: Db,
  item: Recurring,
  month: string,
  now: Date,
  apart = false,
): Promise<RoundResult> {
  const round = roundOf(item, month);
  const command = commandOf(round);
  if (!apart) {
    const [checked] = await inspect(db, await listRecurring(db), [round]);
    const { paid, similar, mails } = checked!;
    const recorded = paid?.dedupeKey === manualKey(command);
    if (!recorded && (paid || similar.length || mails.length))
      return { kind: "similar", round: checked! };
  }
  // เลื่อนวันครบกำหนดหลังส่งคำเตือนได้ ปุ่มเดิมต้องไม่ลงวันที่ยังมาไม่ถึง
  const today = dayKey(now);
  const tx = await saveManual(db, command, {
    type: recurringType(item),
    category: item.category,
    amountSatang: item.amountSatang,
    occurredAt: periodRange(round.due < today ? round.due : today).from,
    note: item.name,
  });
  return { kind: "saved", tx };
}

/** ห่างจากวันที่ของรายการได้ไม่เกินหนึ่งรอบ */
const ROUND_MS = 40 * 24 * 60 * 60_000;

/**
 * รายการที่บันทึกจากคำเตือนและอาจเป็นรายการเดียวกับเงินก้อนนี้
 * วันที่ของรายการคือวันครบกำหนด ไม่ใช่วันที่จ่ายจริง จึงดูทั้งรอบแทนการดูวันเดียวกัน
 */
export async function recordedRound(
  db: Pick<Db, "select">,
  paid: Payment,
  agrees: (tx: Transaction) => boolean,
): Promise<Transaction | undefined> {
  const at = paid.occurredAt.getTime();
  const txs = await db
    .select()
    .from(transactions)
    .where(
      and(
        like(transactions.dedupeKey, `${manualKey(RECURRING)}%`),
        between(
          transactions.occurredAt,
          new Date(at - ROUND_MS),
          new Date(at + ROUND_MS),
        ),
      ),
    );
  const options = txs.filter((tx) => {
    const day = dayKey(tx.occurredAt);
    return (
      agrees(tx) &&
      isClose(paid.amountSatang, tx.amountSatang) &&
      isWithin(paid.occurredAt, windowOf(day.slice(0, 7), Number(day.slice(8))))
    );
  });
  return nearest(paid, options);
}

export async function markHandled(
  db: Db,
  { item, month }: Pick<Round, "item" | "month">,
): Promise<void> {
  await db
    .update(recurring)
    .set({ handledMonth: month })
    .where(and(eq(recurring.id, item.id), lt(recurring.handledMonth, month)));
}
