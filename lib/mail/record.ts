import { and, between, eq, ne, or } from "drizzle-orm";
import type { Category, TxType } from "../categories";
import { recallCategory } from "../category-memory";
import { dayKey } from "../dates";
import type { Db } from "../db/client";
import {
  bankMails,
  transactions,
  type BankMailRow,
  type Transaction,
} from "../db/schema";
import { periodRange } from "../periods";
import { mailKey } from "../transactions";
import {
  accountLabel,
  classifyMail,
  findOwnAccounts,
  ownAccountKind,
  type OwnAccount,
} from "./accounts";
import { knownBank } from "./banks";
import {
  couldBeSame,
  gap,
  hasAmount,
  linkedSides,
  sideOf,
  sidesAgree,
  TOLERANCE_MS,
  type MailTx,
} from "./match";

type Reader = Pick<Db, "select">;

/** รายการหนึ่งจากอีเมล category คือหมวดที่ AI เลือก ว่างถ้าไม่รู้แล้ว เพราะฐานข้อมูลไม่เก็บ */
export type MailItem = { mail: MailTx; category: Category | null };

/** สิ่งที่จะเกิดขึ้นถ้ากดบันทึก */
export type MailPlan = MailItem & {
  kind: { type: TxType; category: Category };
  /** ใช้หมวดที่เจ้าของเคยแก้ให้ผู้รับนี้ */
  remembered: boolean;
  /** บันทึกไว้แล้ว ไม่ว่าจากสลิป อีเมลฉบับนี้ หรืออีเมลของอีกบัญชี */
  recorded?: Transaction;
  /** รายการจากอีเมลของอีกบัญชีในการโอนเดียวกัน ให้เปลี่ยนรายการนี้แทนการเพิ่มใหม่ */
  merge?: Transaction;
  /** อีเมลของอีกบัญชีในการโอนเดียวกัน */
  leg?: MailTx;
  /** ยอดเท่ากันในวันเดียวกัน แต่ยืนยันไม่ได้ว่าเป็นรายการเดียวกัน */
  similar?: Transaction;
};

const classifyRow = (
  { mail, category }: MailItem,
  accounts: OwnAccount[],
): MailPlan["kind"] =>
  classifyMail(
    {
      direction: mail.direction,
      bank: mail.bank ?? "",
      ownAccount: mail.ownAccount,
      counterparty: {
        account: mail.counterAccount,
        name: mail.counterName,
        bank: mail.counterBank,
      },
      category: category ?? "อื่นๆ",
    },
    accounts,
  );

/** ชื่อและธนาคารของแต่ละฝั่ง ใช้เลขท้ายบัญชีแทนเมื่อไม่มีชื่อ leg บอกฝั่งตรงข้ามได้แม่นกว่า */
function partiesOf(mail: MailTx, leg?: MailTx) {
  const own = { name: accountLabel(mail.ownAccount), bank: mail.bank };
  const other = leg
    ? { name: accountLabel(leg.ownAccount), bank: leg.bank }
    : {
        name: mail.counterName ?? accountLabel(mail.counterAccount),
        bank: mail.counterBank,
      };
  const [sender, receiver] =
    mail.direction === "out" ? [own, other] : [other, own];
  return {
    senderName: sender.name,
    senderBank: sender.bank,
    receiverName: receiver.name,
    receiverBank: receiver.bank,
  };
}

/** อีเมลสองฉบับเป็นสองฝั่งของการโอนเดียวกัน ต้องมีอย่างน้อยฉบับหนึ่งที่บอกว่าอีกฝ่ายคือบัญชีของเจ้าของ */
function isOtherLeg(a: MailTx, b: MailTx, accounts: OwnAccount[]): boolean {
  const names = (from: MailTx, to: MailTx) =>
    findOwnAccounts(accounts, from.counterBank, from.counterAccount).some(
      (own) => own.bank === knownBank(to.bank),
    );
  const banksAgree = (from: MailTx, to: MailTx) => {
    const counter = knownBank(from.counterBank);
    return !counter || counter === knownBank(to.bank);
  };
  return banksAgree(a, b) && banksAgree(b, a) && (names(a, b) || names(b, a));
}

const nearest = <T extends { occurredAt: Date }>(
  mail: MailTx,
  options: T[],
): T | undefined => options.sort((a, b) => gap(mail, a) - gap(mail, b))[0];

async function findLeg(
  db: Reader,
  mail: MailTx,
  accounts: OwnAccount[],
): Promise<{ leg?: MailTx; tx?: Transaction }> {
  if (mail.timeGuessed) return {};
  const rows = await db
    .select({ mail: bankMails, tx: transactions })
    .from(bankMails)
    .leftJoin(transactions, eq(transactions.id, bankMails.transactionId))
    .where(
      and(
        eq(bankMails.amountSatang, mail.amountSatang),
        ne(bankMails.direction, mail.direction),
        eq(bankMails.timeGuessed, false),
        between(
          bankMails.occurredAt,
          new Date(mail.occurredAt.getTime() - TOLERANCE_MS),
          new Date(mail.occurredAt.getTime() + TOLERANCE_MS),
        ),
      ),
    );
  const taken = await linkedSides(
    db,
    rows.flatMap(({ tx }) => tx ?? []),
    mail.mailId,
  );
  const options = rows.flatMap(({ mail: leg, tx }) =>
    hasAmount(leg) &&
    isOtherLeg(mail, leg, accounts) &&
    !(tx && taken.has(sideOf(tx, mail)))
      ? { leg, tx: tx ?? undefined, occurredAt: leg.occurredAt }
      : [],
  );
  return nearest(mail, options) ?? {};
}

/** taken คือรายการที่เป็นคู่ของรายการก่อนหน้าในอีเมลฉบับเดียวกันแล้ว */
async function planMail(
  db: Reader,
  item: MailItem,
  accounts: OwnAccount[],
  taken = new Set<string>(),
): Promise<MailPlan> {
  const { mail } = item;
  const { leg, tx: legTx } = await findLeg(db, mail, accounts);
  const kinds = [mail, ...(leg ? [leg] : [])].map((m) =>
    classifyRow({ mail: m, category: item.category }, accounts),
  );
  const kind = kinds.find((k) => k.type === "transfer") ?? kinds[0]!;
  const learned =
    kind.type === "expense"
      ? await recallCategory(db, partiesOf(mail).receiverName)
      : null;
  const plan: MailPlan = {
    ...item,
    kind: learned ? { ...kind, category: learned } : kind,
    remembered: learned !== null,
    leg,
  };

  const [saved] = await db
    .select()
    .from(transactions)
    .where(
      or(
        mail.transactionId
          ? eq(transactions.id, mail.transactionId)
          : undefined,
        eq(transactions.dedupeKey, mailKey(mail.mailId)),
      ),
    );
  if (saved) return { ...plan, recorded: saved };

  const day = dayKey(mail.occurredAt);
  const { from, to } = periodRange(day);
  const sameAmount = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.amountSatang, mail.amountSatang),
        between(
          transactions.occurredAt,
          new Date(from.getTime() - TOLERANCE_MS),
          new Date(to.getTime() + TOLERANCE_MS),
        ),
      ),
    );
  const linked = await linkedSides(db, sameAmount, mail.mailId);
  const free = sameAmount.filter((tx) => {
    const side = sideOf(tx, mail);
    return !linked.has(side) && !taken.has(side);
  });
  const recorded = nearest(
    mail,
    free.filter((tx) => couldBeSame(mail, tx)),
  );
  if (recorded) return { ...plan, recorded };
  // เจ้าของแก้ยอดหรือเวลาของรายการนั้นไปแล้ว จึงเทียบกันตรงๆ ไม่เจอ
  if (legTx?.type === "transfer") return { ...plan, recorded: legTx };
  return {
    ...plan,
    merge: legTx,
    similar: free.find(
      (tx) =>
        tx.id !== legTx?.id &&
        sidesAgree(mail, tx) &&
        dayKey(tx.occurredAt) === day,
    ),
  };
}

/** ดูว่าแต่ละรายการในอีเมลฉบับเดียวกันบันทึกไว้แล้วหรือยัง อ่านอย่างเดียว */
export async function planMails(
  db: Reader,
  items: MailItem[],
  accounts: OwnAccount[],
): Promise<MailPlan[]> {
  const plans: MailPlan[] = [];
  const taken = new Set<string>();
  for (const item of items) {
    const plan = await planMail(db, item, accounts, taken);
    if (plan.recorded) taken.add(sideOf(plan.recorded, item.mail));
    plans.push(plan);
  }
  return plans;
}

/** เงินเข้าหรือออกตรงที่บัญชีออม กฎเดียวกับที่ใช้คิดยอดใน lib/overview.ts */
export const isAtSavings = (mail: MailTx, type: TxType): boolean =>
  mail.ownKind === "saving" &&
  (type === "income" || type === "expense") &&
  sidesAgree(mail, { type });

/** ผูกอีเมลกับรายการที่บันทึกแล้ว */
export const link = (
  db: Pick<Db, "update">,
  mailId: string,
  outcome: BankMailRow["outcome"],
  tx: Transaction,
) =>
  db
    .update(bankMails)
    .set({ outcome, transactionId: tx.id })
    .where(eq(bankMails.mailId, mailId));

/** จำว่ารายการไหนมีอยู่แล้ว รายการเดียวกันจะได้ไม่เป็นคู่ของอีเมลฉบับถัดไปอีก */
export async function linkRecorded(db: Db, plans: MailPlan[]): Promise<void> {
  for (const { mail, recorded } of plans)
    if (recorded && mail.transactionId !== recorded.id)
      await link(
        db,
        mail.mailId,
        recorded.dedupeKey === mailKey(mail.mailId) ? "saved" : "matched",
        recorded,
      );
}

export type Recorded = Pick<MailPlan, "remembered"> & {
  atSavings: boolean;
  /** merged คือเปลี่ยนรายการจากอีเมลของอีกบัญชีเป็นการโอนให้ตัวเอง */
  how: "saved" | "recorded" | "merged";
  tx: Transaction;
};

/** เจ้าของกดบันทึก คืน null ถ้าไม่มีอีเมลนี้หรืออีเมลไม่มียอด กดซ้ำได้โดยไม่บันทึกซ้ำ */
export const recordMail = (
  db: Db,
  mailId: string,
  category: Category | null,
  accounts: OwnAccount[],
): Promise<Recorded | null> =>
  db.transaction(async (t) => {
    const [row] = await t
      .select()
      .from(bankMails)
      .where(eq(bankMails.mailId, mailId))
      .for("update");
    if (!row || !hasAmount(row)) return null;
    // เจ้าของอาจเพิ่มบัญชีใน OWN_ACCOUNTS หลังอีเมลมาถึง
    const ownKind =
      ownAccountKind(accounts, row.bank, row.ownAccount) ?? row.ownKind;
    if (ownKind !== row.ownKind)
      await t
        .update(bankMails)
        .set({ ownKind })
        .where(eq(bankMails.mailId, mailId));
    const mail = { ...row, ownKind };
    const plan = await planMail(t, { mail, category }, accounts);
    const { kind, leg, merge, recorded, remembered } = plan;
    const done = (how: Recorded["how"], tx: Transaction): Recorded => ({
      how,
      tx,
      remembered,
      atSavings: isAtSavings(mail, tx.type),
    });
    if (recorded) {
      await linkRecorded(t, [plan]);
      return done("recorded", recorded);
    }
    const parties = partiesOf(mail, leg);
    if (merge) {
      const [tx] = await t
        .update(transactions)
        .set({
          ...kind,
          senderName: merge.senderName ?? parties.senderName,
          senderBank: merge.senderBank ?? parties.senderBank,
          receiverName: merge.receiverName ?? parties.receiverName,
          receiverBank: merge.receiverBank ?? parties.receiverBank,
        })
        .where(eq(transactions.id, merge.id))
        .returning();
      await link(t, mailId, "matched", tx!);
      return done("merged", tx!);
    }
    const [tx] = await t
      .insert(transactions)
      .values({
        ...kind,
        ...parties,
        amountSatang: mail.amountSatang,
        occurredAt: mail.occurredAt,
        dedupeKey: mailKey(mailId),
      })
      .returning();
    await link(t, mailId, "saved", tx!);
    if (leg) await link(t, leg.mailId, "matched", tx!);
    return done("saved", tx!);
  });
