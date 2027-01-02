import {
  and,
  asc,
  between,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNull,
  lt,
  ne,
} from "drizzle-orm";
import type { TxType } from "../categories";
import { dayKey } from "../dates";
import type { Db } from "../db/client";
import {
  bankMails,
  transactions,
  type BankMailRow,
  type Transaction,
} from "../db/schema";
import { noTable } from "../errors";
import { periodRange } from "../periods";
import { isFromMail, isManual } from "../transactions";
import { knownBank } from "./banks";

/** อีเมลที่มียอด ฐานข้อมูลบังคับแล้วว่าสามช่องนี้ต้องไม่ว่าง */
export type MailTx = BankMailRow & {
  direction: "in" | "out";
  amountSatang: number;
  occurredAt: Date;
};

/** สิ่งที่ใช้เทียบกับอีเมล สลิปที่ยังไม่บันทึกก็มีครบ */
type Comparable = Pick<
  Transaction,
  "type" | "amountSatang" | "senderBank" | "receiverBank" | "dedupeKey"
>;

/** นาฬิกาของธนาคารสองแห่งและเวลาบนสลิปต่างกันได้เล็กน้อย */
export const TOLERANCE_MS = 2 * 60_000;

/** สลิปประเภทนี้มีอีเมลขาไหนได้บ้าง โอนให้ตัวเองมีทั้งสองขา */
const SIDES: Record<TxType, readonly MailTx["direction"][]> = {
  income: ["in"],
  expense: ["out"],
  transfer: ["in", "out"],
  pending: ["in", "out"],
};

type Timed = { occurredAt: Date };
export const gap = (a: Timed, b: Timed) =>
  Math.abs(a.occurredAt.getTime() - b.occurredAt.getTime());
export const nearest = <T extends Timed>(
  to: Timed,
  options: T[],
): T | undefined => options.toSorted((a, b) => gap(to, a) - gap(to, b))[0];

/** รายการหนึ่งเป็นคู่ของอีเมลขาออกและขาเข้าได้อย่างละฉบับ */
export const sideOf = (
  tx: Pick<Transaction, "id">,
  mail: Pick<MailTx, "direction">,
) => `${tx.id}:${mail.direction}`;

/** ฝั่งของรายการเหล่านี้ที่มีอีเมลเป็นคู่แล้ว ไม่นับฉบับ except */
export async function linkedSides(
  db: Pick<Db, "select">,
  txs: Pick<Transaction, "id">[],
  except = "",
): Promise<Set<string>> {
  if (txs.length === 0) return new Set();
  const rows = await db
    .select({ id: bankMails.transactionId, direction: bankMails.direction })
    .from(bankMails)
    .where(
      and(
        inArray(
          bankMails.transactionId,
          txs.map((tx) => tx.id),
        ),
        ne(bankMails.mailId, except),
      ),
    );
  return new Set(rows.map(({ id, direction }) => `${id}:${direction}`));
}

/** ชื่อที่อ่านไม่ออกหรือไม่รู้จักไม่ถือว่าขัดกัน */
function banksAgree(a: string | null, b: string | null): boolean {
  const [x, y] = [knownBank(a), knownBank(b)];
  return !x || !y || x === y;
}

/** ธนาคารของอีกฝ่ายเทียบเฉพาะรายการจากอีเมล เพราะบนสลิป AI อ่านจากโลโก้ซึ่งพลาดได้ */
function sameBanks(mail: MailTx, tx: Comparable): boolean {
  const [own, other] =
    mail.direction === "out"
      ? [tx.senderBank, tx.receiverBank]
      : [tx.receiverBank, tx.senderBank];
  return (
    banksAgree(mail.bank, own) &&
    (!isFromMail(tx) || banksAgree(mail.counterBank, other))
  );
}

export const sidesAgree = (mail: MailTx, tx: Pick<Transaction, "type">) =>
  SIDES[tx.type].includes(mail.direction);

const sameExceptTime = (mail: MailTx, tx: Comparable): boolean =>
  mail.amountSatang === tx.amountSatang &&
  sidesAgree(mail, tx) &&
  sameBanks(mail, tx);

/** ไม่มีอะไรขัดกัน จึงอาจเป็นรายการเดียวกัน ยังไม่ได้แปลว่าใช่แน่นอน */
export const couldBeSame = (mail: MailTx, slip: Transaction): boolean =>
  !mail.timeGuessed &&
  gap(mail, slip) <= TOLERANCE_MS &&
  !isManual(slip) &&
  sameExceptTime(mail, slip);

/**
 * รายการที่บันทึกจากอีเมลและอาจเป็นรายการเดียวกับสลิปใบนี้
 * ถ้าฝั่งใดอ่านเวลาไม่ออก (timed เป็น false) ดูแค่ว่าเป็นวันเดียวกัน เพราะการถามเกินดีกว่าการนับซ้ำ
 */
export async function findFromMail(
  db: Db,
  slip: Comparable & Timed,
  timed: boolean,
): Promise<Transaction | undefined> {
  const day = dayKey(slip.occurredAt);
  const { from, to } = periodRange(day);
  const rows = await db
    .select({ mail: bankMails, tx: transactions })
    .from(bankMails)
    .innerJoin(transactions, eq(transactions.id, bankMails.transactionId))
    .where(
      and(
        eq(bankMails.amountSatang, slip.amountSatang),
        between(
          bankMails.occurredAt,
          new Date(from.getTime() - TOLERANCE_MS),
          new Date(to.getTime() + TOLERANCE_MS),
        ),
      ),
    )
    .catch(noTable);
  const options = rows.flatMap(({ mail, tx }) =>
    hasAmount(mail) &&
    isFromMail(tx) &&
    sameExceptTime(mail, slip) &&
    (timed && !mail.timeGuessed
      ? gap(mail, slip) <= TOLERANCE_MS
      : dayKey(mail.occurredAt) === day)
      ? { tx, occurredAt: mail.occurredAt }
      : [],
  );
  return nearest(slip, options)?.tx;
}

/**
 * อีเมลของสลิปใบนี้ที่ยังไม่มีรายการ ขาออกและขาเข้าได้อย่างละฉบับ
 * รวมฉบับที่รายการถูกลบไปแล้ว ไม่อย่างนั้นส่งสลิปใหม่แล้วจะไม่รู้ว่าเงินออกจากบัญชีไหน
 */
export async function findWatched(
  db: Db,
  slip: Comparable & Timed,
): Promise<MailTx[]> {
  const at = slip.occurredAt.getTime();
  const rows: BankMailRow[] = await db
    .select(getTableColumns(bankMails))
    .from(bankMails)
    .leftJoin(transactions, eq(transactions.id, bankMails.transactionId))
    .where(
      and(
        isNull(transactions.id),
        eq(bankMails.amountSatang, slip.amountSatang),
        eq(bankMails.timeGuessed, false),
        between(
          bankMails.occurredAt,
          new Date(at - TOLERANCE_MS),
          new Date(at + TOLERANCE_MS),
        ),
      ),
    )
    .catch(noTable);
  const options = rows
    .filter(hasAmount)
    .filter((mail) => sameExceptTime(mail, slip))
    .sort((a, b) => gap(slip, a) - gap(slip, b));
  return (["out", "in"] as const).flatMap(
    (direction) => options.find((mail) => mail.direction === direction) ?? [],
  );
}

/**
 * จับคู่ให้ได้มากที่สุด สลิปหนึ่งใบคู่กับอีเมลขาออกและขาเข้าได้อย่างละฉบับ
 * ฉบับที่อยู่ก่อนใน mails ไม่เสียคู่ให้ฉบับหลัง แต่อาจสลับไปใบอื่นเพื่อให้ฉบับหลังมีคู่ด้วย
 */
export function pairUp(
  mails: MailTx[],
  slips: Transaction[],
  /** ฝั่งที่มีคู่แน่นอนแล้ว ดู linkedSides */
  linked: ReadonlySet<string> = new Set(),
): Map<MailTx, Transaction> {
  const taken = new Map<string, { mail: MailTx; slip: Transaction }>();
  const claim = (mail: MailTx, tried: Set<string>): boolean => {
    const options = slips
      .filter((slip) => couldBeSame(mail, slip))
      .sort((a, b) => gap(mail, a) - gap(mail, b));
    for (const slip of options) {
      const place = sideOf(slip, mail);
      if (linked.has(place) || tried.has(place)) continue;
      tried.add(place);
      const holder = taken.get(place);
      if (holder && !claim(holder.mail, tried)) continue;
      taken.set(place, { mail, slip });
      return true;
    }
    return false;
  };
  for (const mail of mails) claim(mail, new Set());
  return new Map([...taken.values()].map(({ mail, slip }) => [mail, slip]));
}

export const hasAmount = (mail: BankMailRow): mail is MailTx =>
  mail.amountSatang !== null;

async function existingIds(db: Db, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(inArray(transactions.id, ids));
  return new Set(rows.map(({ id }) => id));
}

/** ห่างกว่านี้แย่งสลิปใบเดียวกันไม่ได้แล้ว */
const NEARBY_MS = 60 * 60_000;

type Comparison = {
  /** กดบันทึกแล้ว หรือมีสลิปของรายการนี้ */
  matched: MailTx[];
  /** เรียงตามเวลาทำรายการ */
  missing: MailTx[];
  /** ไม่ต้องบันทึก เช่น อ่านไม่ออก หรือเจ้าของลบรายการนั้นไปแล้ว */
  others: BankMailRow[];
};

/** เทียบอีเมลที่อ่านตั้งแต่ from จนก่อน to กับรายการที่บันทึกไว้ อ่านอย่างเดียว */
export async function compareWithSlips(
  db: Db,
  { from, to }: { from: Date | null; to: Date },
): Promise<Comparison> {
  const rows: BankMailRow[] = await db
    .select()
    .from(bankMails)
    .where(
      and(
        from ? gte(bankMails.processedAt, from) : undefined,
        lt(bankMails.processedAt, to),
      ),
    )
    .catch(noTable);
  const alive = await existingIds(
    db,
    rows.flatMap((mail) => mail.transactionId ?? []),
  );
  const isDeleted = (mail: BankMailRow) =>
    mail.transactionId !== null && !alive.has(mail.transactionId);
  const current = rows.filter(hasAmount).filter((mail) => !isDeleted(mail));
  const others = rows.filter((mail) => !hasAmount(mail) || isDeleted(mail));
  if (current.length === 0) return { matched: [], missing: [], others };

  const times = current.map((mail) => mail.occurredAt.getTime());
  const first = new Date(Math.min(...times) - NEARBY_MS);
  const last = new Date(Math.max(...times) + NEARBY_MS);
  // รวมฉบับที่รายงานไปแล้วด้วย ไม่อย่างนั้นสลิปใบเดียวจะถูกนับให้สองฉบับในคนละรายงาน
  const nearby = await db
    .select()
    .from(bankMails)
    .where(
      and(
        eq(bankMails.outcome, "watched"),
        between(bankMails.occurredAt, first, last),
        lt(bankMails.processedAt, to),
      ),
    )
    .orderBy(asc(bankMails.processedAt), asc(bankMails.mailId));
  const slips = await db
    .select()
    .from(transactions)
    .where(between(transactions.occurredAt, first, last));
  const pairs = pairUp(
    nearby.filter(hasAmount),
    slips,
    await linkedSides(db, slips),
  );
  const paired = new Set([...pairs.keys()].map((mail) => mail.mailId));
  const isRecorded = (mail: MailTx) =>
    mail.transactionId !== null || paired.has(mail.mailId);
  return {
    matched: current.filter(isRecorded),
    missing: current
      .filter((mail) => !isRecorded(mail))
      .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()),
    others,
  };
}
