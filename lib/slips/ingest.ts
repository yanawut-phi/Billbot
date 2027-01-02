import { createHash } from "node:crypto";
import { and, eq, inArray, like } from "drizzle-orm";
import { bangkokDate, isPlausibleDate } from "../dates";
import type { Db } from "../db/client";
import {
  botState,
  processedAttachments,
  transactions,
  type Transaction,
} from "../db/schema";
import { parseBaht } from "../money";
import { cleanText } from "../text";
import { getState, setState } from "../state";
import { findFromMail, findWatched } from "../mail/match";
import { link } from "../mail/record";
import {
  getTransaction,
  isFromMail,
  isManual,
  NOTE_MAX,
} from "../transactions";
import { SAVINGS } from "../categories";
import { recallCategory } from "../category-memory";
import { findSimilar } from "../similar";
import { classify } from "./names";
import type { SlipData, SlipImage, SlipReader } from "./read";

export type IngestInput = {
  attachmentId: string;
  image: SlipImage;
  sentAt: Date;
  messageUrl: string | null;
  note: string | null;
  ownerNames: string[];
  /** เจ้าของสั่งอ่านใหม่ เพราะรอบก่อน AI มองว่าไม่ใช่สลิป */
  reread?: boolean;
  /** เจ้าของบอกว่าเป็นคนละรายการกับที่บันทึกไว้แล้ว */
  apart?: boolean;
};

type MaybeRecorded = { kind: "from_mail" | "from_manual"; tx: Transaction };
export type IngestResult =
  | {
      kind: "saved";
      tx: Transaction;
      dateGuessed: boolean;
      /** ใช้หมวดที่เจ้าของเคยแก้ให้ผู้รับคนนี้ แทนหมวดที่ AI เลือก */
      remembered: boolean;
    }
  | { kind: "duplicate"; tx: Transaction }
  /** อาจเป็นรายการเดียวกับที่บันทึกจากอีเมล หรือที่พิมพ์เองกับกดจากคำเตือน ยังไม่ได้บันทึก รอเจ้าของบอกด้วย apart */
  | MaybeRecorded
  | { kind: "not_slip" }
  /** รูปนี้เคยอ่านแล้ว มี tx ถ้ารอบนั้นบันทึกเป็นรายการและยังไม่ถูกลบ */
  | { kind: "already_processed"; tx?: Transaction };

/** อ่านรูปได้แต่ข้อมูลไม่พอให้บันทึก ข้อความนี้แสดงให้ผู้ใช้เห็นได้ */
export class SlipUnreadableError extends Error {}

/** โยนเพื่อยกเลิกการจองรูปและ QR เพราะยังไม่รู้ว่าต้องบันทึกหรือไม่ */
class MaybeRecordedError extends Error {
  constructor(readonly result: MaybeRecorded) {
    super("อาจเป็นรายการเดียวกับที่บันทึกไว้แล้ว");
  }
}

function slipDate(s: SlipData, near: Date): Date | null {
  if (s.day === null || s.month === null || s.year === null) return null;
  const date = bangkokDate(
    {
      day: s.day,
      month: s.month,
      year: s.year,
      hour: s.hour ?? 0,
      minute: s.minute ?? 0,
    },
    near,
  );
  return date && isPlausibleDate(date, near) ? date : null;
}

/** id ได้จากรูปโดยตรง ถ้าบอทดับหลังบันทึกแต่ก่อนตอบ รอบถัดไปจะหารายการของรูปนั้นเจอ */
function transactionId(attachmentId: string): string {
  const hex = createHash("sha256").update(`slip:${attachmentId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const normalizeRef = (ref: string | null) =>
  ref?.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase() ?? "";

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(
        Math.min(
          row[j]! + 1,
          next[j - 1]! + 1,
          row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
        ),
      );
    }
    row = next;
  }
  return row[b.length]!;
}

/**
 * AI อาจอ่านตัวอักษรในรหัสยาวๆ เพี้ยน เช่น l กับ I จึงยอมให้ต่างได้ 3 ตัว
 * แต่ตัวเลขต้องตรงกันหมด เพราะรหัสบางธนาคารเป็นเลขเรียงกัน ต่างหลักเดียวคือคนละรายการ
 */
function sameReference(a: string | null, b: string | null): boolean {
  const [x, y] = [normalizeRef(a), normalizeRef(b)];
  if (x && x === y) return true;
  const digits = (s: string) => s.replace(/\D/g, "");
  return (
    x.length >= 12 &&
    y.length >= 12 &&
    digits(x) === digits(y) &&
    editDistance(x, y) <= 3
  );
}

/** AI อ่านรหัสไม่ออกในรอบใดรอบหนึ่ง ใช้ได้เฉพาะเมื่อยอดและเวลาที่พิมพ์ตรงกันแล้ว */
const oneLacksReference = (a: string | null, b: string | null) =>
  !normalizeRef(a) !== !normalizeRef(b);

/** รหัสอย่างเดียวไม่พอ เพราะบิลบางแบบพิมพ์รหัสลูกค้าซึ่งซ้ำกันทุกเดือน */
function dedupeKey(
  reference: string | null,
  amount: number,
  occurredAt: Date,
  sender: string | null,
  receiver: string | null,
): string {
  const when = occurredAt.toISOString();
  const ref = normalizeRef(reference);
  return ref
    ? `ref:${ref}:${amount}:${when}`
    : `data:${amount}:${when}:${sender ?? ""}:${receiver ?? ""}`;
}

const QR = "qr:";

/** จอง QR ให้รายการนี้ คืนรายการเดิมถ้า QR เดียวกันเคยบันทึกแล้วและยังไม่ถูกลบ */
async function claimQr(
  db: Db,
  key: string,
  txId: string,
): Promise<Transaction | undefined> {
  // แทรกก่อนอ่าน ถ้าใบเดียวกันเข้ามาพร้อมกัน ใบหลังจะรอจนใบแรกบันทึกเสร็จ
  const claimed = await db
    .insert(botState)
    .values({ key, value: txId })
    .onConflictDoNothing()
    .returning();
  if (claimed.length) return undefined;
  const owner = await getState(db, key);
  const tx = owner ? await getTransaction(db, owner) : undefined;
  if (!tx) await setState(db, key, txId);
  return tx;
}

/** รายการไหนบ้างที่รู้ QR แล้ว */
async function idsWithQr(db: Db, txs: Transaction[]): Promise<Set<string>> {
  if (!txs.length) return new Set();
  const known = await db
    .select({ txId: botState.value })
    .from(botState)
    .where(
      and(
        like(botState.key, `${QR}%`),
        inArray(
          botState.value,
          txs.map((tx) => tx.id),
        ),
      ),
    );
  return new Set(known.map((row) => row.txId));
}

export async function ingestSlip(
  db: Db,
  read: SlipReader,
  input: IngestInput,
): Promise<IngestResult> {
  const { attachmentId } = input;
  const alreadyProcessed = async (
    from: Pick<Db, "select">,
  ): Promise<IngestResult> => {
    const [tx] = await from
      .select()
      .from(transactions)
      .where(eq(transactions.id, transactionId(attachmentId)));
    return { kind: "already_processed", tx };
  };
  const [seen] = await db
    .select()
    .from(processedAttachments)
    .where(eq(processedAttachments.attachmentId, attachmentId));
  if (seen?.outcome === "not_slip") {
    // บอกผลเดิมโดยไม่เรียก AI เผื่อรอบก่อนตอบเจ้าของไม่สำเร็จ
    if (!input.reread) return { kind: "not_slip" };
  } else if (seen) return alreadyProcessed(db);

  const slip = await read(input.image);
  if (!slip.is_slip) {
    await db
      .insert(processedAttachments)
      .values({ attachmentId, outcome: "not_slip" })
      .onConflictDoNothing();
    return { kind: "not_slip" };
  }

  // บางแอปพิมพ์เครื่องหมายหน้ายอด เช่น "-฿50.00" ซึ่งไม่ได้บอกอะไรเพิ่ม เพราะดูทิศทางจากชื่ออยู่แล้ว
  const amountSatang =
    slip.amount === null
      ? null
      : parseBaht(slip.amount.replace(/^[\s฿]*[-+−–]/, ""));
  if (amountSatang === null)
    throw new SlipUnreadableError(
      "อ่านยอดเงินบนสลิปไม่ออก ลองส่งรูปที่ชัดกว่านี้",
    );

  const printedDate = slipDate(slip, input.sentAt);
  const occurredAt = printedDate ?? input.sentAt;
  const qrReference = cleanText(slip.qrReference, 100);
  const qrKey = qrReference && `${QR}${qrReference}`;
  const reference = cleanText(slip.reference, 100);
  const senderName = cleanText(slip.sender.name, 200);
  const receiverName = cleanText(slip.receiver.name, 200);
  const senderBank = cleanText(slip.sender.bank, 100);
  const receiverBank = cleanText(slip.receiver.bank, 100);
  const type = classify(senderName, receiverName, input.ownerNames);
  const keyWith = (ref: string | null) =>
    dedupeKey(ref, amountSatang, occurredAt, senderName, receiverName);
  const printedKey = keyWith(reference);
  // เวลาที่อ่านไม่ออกถูกแทนด้วย 00:00 หรือเวลาที่ส่ง จึงใช้ยืนยันว่าเป็นใบเดียวกันไม่ได้
  const timePrinted =
    printedDate !== null && slip.hour !== null && slip.minute !== null;
  const comparable = {
    type,
    amountSatang,
    occurredAt,
    senderBank,
    receiverBank,
    dedupeKey: printedKey,
  };
  const fromMail = await findFromMail(db, comparable, timePrinted);
  const watched = timePrinted ? await findWatched(db, comparable) : [];

  const save = async (t: Db): Promise<IngestResult> => {
    // จองรูปก่อน ถ้ามีอีกงานอ่านรูปเดียวกันอยู่ จะมีแค่งานเดียวที่ได้บันทึก
    const claimed = await t
      .insert(processedAttachments)
      .values({ attachmentId, outcome: "saved" })
      .onConflictDoUpdate({
        target: processedAttachments.attachmentId,
        set: { outcome: "saved" },
        setWhere: eq(processedAttachments.outcome, "not_slip"),
      })
      .returning();
    if (claimed.length === 0) return alreadyProcessed(t);
    const duplicate = async (tx: Transaction): Promise<IngestResult> => {
      await t
        .update(processedAttachments)
        .set({ outcome: "duplicate" })
        .where(eq(processedAttachments.attachmentId, attachmentId));
      if (qrKey) await setState(t, qrKey, tx.id);
      return { kind: "duplicate", tx };
    };

    const id = transactionId(attachmentId);
    const sameQr = qrKey && (await claimQr(t, qrKey, id));
    if (sameQr) return duplicate(sameQr);

    const similar = await t
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.amountSatang, amountSatang),
          printedDate ? eq(transactions.occurredAt, printedDate) : undefined,
        ),
      );
    // QR ของใบนี้ยังไม่เคยเจอ รายการที่รู้ QR แล้วจึงเป็นคนละใบแน่นอน แม้อย่างอื่นจะตรงกันหมด
    const known = qrKey ? await idsWithQr(t, similar) : new Set<string>();
    const candidates = similar.filter((tx) => !known.has(tx.id));
    const twin =
      candidates.find((tx) => sameReference(tx.reference, reference)) ??
      candidates.find(
        (tx) =>
          timePrinted &&
          !isManual(tx) &&
          !isFromMail(tx) &&
          oneLacksReference(tx.reference, reference),
      );
    if (twin) return duplicate(twin);

    const key = similar.some(
      (tx) => known.has(tx.id) && tx.dedupeKey === printedKey,
    )
      ? keyWith(qrReference)
      : printedKey;
    const remembered =
      type === "expense" || type === "pending"
        ? await recallCategory(t, receiverName)
        : null;
    const category =
      type === "transfer" ? SAVINGS : (remembered ?? slip.category);
    if (!input.apart && !similar.some((tx) => tx.dedupeKey === key)) {
      if (fromMail)
        throw new MaybeRecordedError({ kind: "from_mail", tx: fromMail });
      const manual = await findSimilar(
        t,
        { type, category, amountSatang, occurredAt },
        { manualOnly: true },
      );
      if (manual)
        throw new MaybeRecordedError({ kind: "from_manual", tx: manual });
    }
    const [tx] = await t
      .insert(transactions)
      .values({
        id,
        type,
        amountSatang,
        occurredAt,
        senderName,
        senderBank,
        receiverName,
        receiverBank,
        reference,
        category,
        note: cleanText(input.note, NOTE_MAX) ?? cleanText(slip.memo, NOTE_MAX),
        messageUrl: input.messageUrl,
        dedupeKey: key,
      })
      .onConflictDoNothing({ target: transactions.dedupeKey })
      .returning();
    if (tx) {
      for (const mail of watched) await link(t, mail.mailId, "matched", tx);
      return {
        kind: "saved",
        tx,
        dateGuessed: printedDate === null,
        remembered: remembered !== null,
      };
    }
    const [existing] = await t
      .select()
      .from(transactions)
      .where(eq(transactions.dedupeKey, key));
    return duplicate(existing!);
  };
  try {
    return await db.transaction(save);
  } catch (error) {
    if (error instanceof MaybeRecordedError) return error.result;
    throw error;
  }
}
