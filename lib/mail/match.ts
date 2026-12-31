import { and, asc, between, eq, gte, lt } from "drizzle-orm";
import type { TxType } from "../categories";
import type { Db } from "../db/client";
import {
  bankMails,
  transactions,
  type BankMailRow,
  type Transaction,
} from "../db/schema";
import { isTableMissing } from "../errors";
import { isManual } from "../transactions";
import { knownBank } from "./banks";

/** อีเมลที่มียอด ฐานข้อมูลบังคับแล้วว่าสามช่องนี้ต้องไม่ว่าง */
export type MailTx = BankMailRow & {
  direction: "in" | "out";
  amountSatang: number;
  occurredAt: Date;
};

/** นาฬิกาของธนาคารสองแห่งและเวลาบนสลิปต่างกันได้เล็กน้อย */
const TOLERANCE_MS = 2 * 60_000;

/** สลิปประเภทนี้มีอีเมลขาไหนได้บ้าง โอนให้ตัวเองมีทั้งสองขา */
const SIDES: Record<TxType, readonly MailTx["direction"][]> = {
  income: ["in"],
  expense: ["out"],
  transfer: ["in", "out"],
  pending: ["in", "out"],
};

const gap = (mail: MailTx, slip: Transaction) =>
  Math.abs(mail.occurredAt.getTime() - slip.occurredAt.getTime());

/** ชื่อที่อ่านไม่ออกหรือไม่รู้จักไม่ถือว่าขัดกัน */
function sameBank(mail: MailTx, slip: Transaction): boolean {
  const own = knownBank(mail.bank);
  const onSlip = knownBank(
    mail.direction === "out" ? slip.senderBank : slip.receiverBank,
  );
  return !own || !onSlip || own === onSlip;
}

/** ไม่มีอะไรขัดกัน จึงอาจเป็นรายการเดียวกัน ยังไม่ได้แปลว่าใช่แน่นอน */
export const couldBeSame = (mail: MailTx, slip: Transaction): boolean =>
  mail.amountSatang === slip.amountSatang &&
  !mail.timeGuessed &&
  gap(mail, slip) <= TOLERANCE_MS &&
  SIDES[slip.type].includes(mail.direction) &&
  !isManual(slip) &&
  sameBank(mail, slip);

/**
 * จับคู่ให้ได้มากที่สุด สลิปหนึ่งใบคู่กับอีเมลขาออกและขาเข้าได้อย่างละฉบับ
 * ฉบับที่อยู่ก่อนใน mails ไม่เสียคู่ให้ฉบับหลัง แต่อาจสลับไปใบอื่นเพื่อให้ฉบับหลังมีคู่ด้วย
 */
export function pairUp(
  mails: MailTx[],
  slips: Transaction[],
): Map<MailTx, Transaction> {
  const taken = new Map<string, { mail: MailTx; slip: Transaction }>();
  const claim = (mail: MailTx, tried: Set<string>): boolean => {
    const options = slips
      .filter((slip) => couldBeSame(mail, slip))
      .sort((a, b) => gap(mail, a) - gap(mail, b));
    for (const slip of options) {
      const place = `${slip.id}:${mail.direction}`;
      if (tried.has(place)) continue;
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

const hasAmount = (mail: BankMailRow): mail is MailTx =>
  mail.outcome === "watched";

/** ห่างกว่านี้แย่งสลิปใบเดียวกันไม่ได้แล้ว */
const NEARBY_MS = 60 * 60_000;

type Comparison = {
  matched: MailTx[];
  /** เรียงตามเวลาทำรายการ */
  missing: MailTx[];
  /** ฉบับที่ไม่มียอด เช่น อ่านไม่ออก */
  others: BankMailRow[];
};

/** เทียบอีเมลที่อ่านตั้งแต่ from จนก่อน to กับสลิปที่บันทึกไว้ อ่านอย่างเดียว */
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
    .catch((error: unknown) => {
      // บอทอาจขึ้นรุ่นใหม่ก่อนรัน db:migrate
      if (isTableMissing(error)) return [];
      throw error;
    });
  const current = rows.filter(hasAmount);
  const others = rows.filter((mail) => !hasAmount(mail));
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
  const paired = new Set(
    [...pairUp(nearby.filter(hasAmount), slips).keys()].map((m) => m.mailId),
  );
  return {
    matched: current.filter((mail) => paired.has(mail.mailId)),
    missing: current
      .filter((mail) => !paired.has(mail.mailId))
      .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()),
    others,
  };
}
