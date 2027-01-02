import { eq } from "drizzle-orm";
import type { Category } from "../categories";
import type { Db } from "../db/client";
import {
  bankMails,
  transactions,
  type BankMailRow,
  type Transaction,
} from "../db/schema";
import { mailKey } from "../transactions";
import { ownAccountKind, type OwnAccount } from "./accounts";
import { hasAmount } from "./match";
import { isAtSavings, partiesOf, planMail, type MailPlan } from "./plan";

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

/** อาจเป็นรายการเดียวกับ tx ยังไม่ได้บันทึก รอเจ้าของยืนยัน */
type Similar = { how: "similar"; tx: Transaction };

/**
 * เจ้าของกดบันทึก คืน null ถ้าไม่มีอีเมลนี้หรืออีเมลไม่มียอด กดซ้ำได้โดยไม่บันทึกซ้ำ
 * askFirst คือเจ้าของยังไม่เคยเห็นคำเตือนว่าอาจซ้ำ
 */
export const recordMail = (
  db: Db,
  mailId: string,
  category: Category | null,
  accounts: OwnAccount[],
  { askFirst = false } = {},
): Promise<Recorded | Similar | null> =>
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
    const { kind, leg, merge, recorded, remembered, similar } = plan;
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
    if (similar && askFirst) return { how: "similar", tx: similar };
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
