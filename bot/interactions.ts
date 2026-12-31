import {
  AttachmentBuilder,
  DiscordAPIError,
  MessageFlags,
  RESTJSONErrorCodes,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildTextBasedChannel,
  type Interaction,
  type ModalSubmitInteraction,
} from "discord.js";
import {
  isCategory,
  isTxType,
  reconcile,
  SAVINGS,
  WITHDRAWAL,
} from "../lib/categories";
import { rememberCategory } from "../lib/category-memory";
import { parseDateInput } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { isDatabaseSilent, isTableMissing } from "../lib/errors";
import { parseBaht } from "../lib/money";
import { cleanText } from "../lib/text";
import {
  deleteTransaction,
  getTransaction,
  NOTE_MAX,
  reviseTransaction,
  updateTransaction,
} from "../lib/transactions";
import { createBudgetCommand } from "./budget";
import type { Config } from "./config";
import { parseCustomId } from "./custom-id";
import { createManualCommands } from "./manual";
import type { SerialQueue } from "./queue";
import { createRecurringCommand, recordRecurring } from "./recurring";
import type { Reply, SlipFlow } from "./slip-flow";
import { confirmDelete, editModal, plain, txMessage } from "./ui";

export type InteractionDeps = {
  db: Db;
  config: Pick<Config, "ownerId" | "channelId"> &
    Partial<Pick<Config, "summaryChannelId">>;
  queue: SerialQueue;
  slipChannel: () => Promise<Pick<GuildTextBasedChannel, "send" | "messages">>;
  logError: (error: unknown) => void;
};

const GONE = { content: "รายการนี้ถูกลบไปแล้ว", embeds: [], components: [] };

function explain(error: unknown): string {
  if (isDatabaseSilent(error))
    return "ฐานข้อมูลไม่ตอบ จึงไม่แน่ใจว่าบันทึกไปแล้วหรือยัง เช็กบนเว็บก่อนลองใหม่";
  if (isTableMissing(error))
    return "ฐานข้อมูลยังเป็นรุ่นเก่า รัน `npm run db:migrate` แล้วลองใหม่";
  return "ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง";
}

/** คำสั่ง / ปุ่ม และหน้าต่างแก้ไข */
export function createInteractions(deps: InteractionDeps, flow: SlipFlow) {
  const { db, config, queue, logError } = deps;
  const retrying = new Set<string>();

  /** คำสั่งหมดอายุใน 15 นาที ถ้าคิวยาวเกินนั้นให้ส่งเป็นข้อความธรรมดาแทน */
  const deliver = (
    interaction: ChatInputCommandInteraction,
    body: Reply & { files?: AttachmentBuilder[] },
  ) =>
    interaction.editReply(body).catch(async (error: unknown) => {
      logError(error);
      return (await deps.slipChannel()).send(body);
    });
  const manualCommand = createManualCommands(db, deliver, logError);
  const budgetCommand = createBudgetCommand(db);
  const recurringCommand = createRecurringCommand(
    db,
    !!config.summaryChannelId,
  );

  async function onCommand(
    interaction: ChatInputCommandInteraction,
  ): Promise<void> {
    if (interaction.channelId !== config.channelId) {
      await interaction.reply({
        content: `ใช้คำสั่งนี้ในห้อง <#${config.channelId}>`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (interaction.commandName === "slip") await slipCommand(interaction);
    else if (interaction.commandName === "budget")
      await budgetCommand(interaction);
    else if (interaction.commandName === "recurring")
      await recurringCommand(interaction);
    else await manualCommand(interaction);
  }

  async function slipCommand(
    interaction: ChatInputCommandInteraction,
  ): Promise<void> {
    const attachment = interaction.options.getAttachment("image", true);
    const note = interaction.options.getString("note");
    await interaction.deferReply();
    await queue.add(async () => {
      let body: Reply & { files?: AttachmentBuilder[] };
      let savedId: string | undefined;
      try {
        const image = await flow.load(attachment);
        const result = await flow.ingest(
          attachment,
          image,
          interaction.createdAt,
          null,
          note,
        );
        body = flow.resultMessage(result);
        if (result.kind === "saved") {
          savedId = result.tx.id;
          // รูปจากคำสั่ง / ไม่แสดงในห้อง จึงแนบกลับไปเพื่อให้เปิดดูจากเว็บได้
          body.files = [
            new AttachmentBuilder(image.data, {
              name: `slip.${image.mediaType.split("/")[1]}`,
            }),
          ];
        }
      } catch (error) {
        body = {
          content: `${flow.explain(error)}\nส่งคำสั่ง /slip ใหม่เพื่อลองอีกครั้ง`,
        };
      }
      try {
        const reply = await deliver(interaction, body);
        if (savedId)
          await updateTransaction(db, savedId, { messageUrl: reply.url });
      } catch (error) {
        // บันทึกแล้ว ถ้าตอบหรือใส่ลิงก์สลิปไม่ได้ ห้ามบอกว่าไม่สำเร็จ เพราะจะทำให้ส่งซ้ำ
        if (!savedId) throw error;
        logError(error);
      }
    });
  }

  async function onRetry(
    interaction: ButtonInteraction,
    messageId: string,
    attachmentId?: string,
  ): Promise<void> {
    if (retrying.has(interaction.customId)) {
      await interaction.deferUpdate();
      return;
    }
    retrying.add(interaction.customId);
    try {
      // คงปุ่มไว้ ถ้าบอทดับกลางทางจะได้กดใหม่ได้
      await interaction.update({ content: "กำลังลองอ่านใหม่…" });
      const found = await queue.add(async () => {
        const original = await (
          await deps.slipChannel()
        ).messages.fetch(messageId);
        return flow.processMessage(original, { attachmentId });
      });
      if (found) await interaction.message.delete().catch(logError);
      else
        await interaction.message.edit({
          content: "ไม่มีรูปนี้ในข้อความแล้ว ส่งรูปมาใหม่ได้เลย",
          components: [],
        });
    } catch (error) {
      const deleted =
        error instanceof DiscordAPIError &&
        error.code === RESTJSONErrorCodes.UnknownMessage;
      if (!deleted) logError(error);
      await interaction.message.edit(
        deleted
          ? {
              content: "ข้อความที่มีรูปถูกลบไปแล้ว ส่งรูปมาใหม่ได้เลย",
              components: [],
            }
          : { content: "ลองใหม่ไม่สำเร็จ รอสักครู่แล้วกดอีกครั้ง" },
      );
    } finally {
      retrying.delete(interaction.customId);
    }
  }

  async function onButton(interaction: ButtonInteraction): Promise<void> {
    const action = parseCustomId(interaction.customId);
    switch (action?.kind) {
      case "retry":
        return onRetry(interaction, action.messageId, action.attachmentId);
      case "recurring":
        return recordRecurring(db, interaction, action);
      case "edit": {
        // หน้าต่างแก้ไขต้องเปิดภายใน 3 วินาที จึง defer ก่อนไม่ได้
        const tx = await getTransaction(db, action.txId);
        if (tx) await interaction.showModal(editModal(tx));
        else await interaction.update(GONE);
        return;
      }
      case "delete": {
        await interaction.deferUpdate();
        const tx = await getTransaction(db, action.txId);
        await interaction.editReply(
          tx ? { components: confirmDelete(tx.id) } : GONE,
        );
        return;
      }
      case "confirmDelete":
        await interaction.deferUpdate();
        await deleteTransaction(db, action.txId);
        await interaction.editReply({ ...GONE, content: "ลบรายการแล้ว" });
        return;
      case "cancelDelete": {
        await interaction.deferUpdate();
        const tx = await getTransaction(db, action.txId);
        await interaction.editReply(tx ? txMessage(tx) : GONE);
        return;
      }
      case "setType": {
        await interaction.deferUpdate();
        const { type, txId } = action;
        // ข้อความเก่าของใบเดียวกันยังมีปุ่มนี้ รายการจึงอาจอยู่ในหมวดของเงินตัวเองแล้ว
        const tx = await reviseTransaction(db, txId, (current) =>
          type === "transfer"
            ? { type, category: SAVINGS }
            : reconcile({ type, category: current.category }, current),
        );
        await interaction.editReply(tx ? txMessage(tx) : GONE);
        return;
      }
      case "deposit":
      case "withdraw": {
        await interaction.deferUpdate();
        const tx = await updateTransaction(db, action.txId, {
          type: "transfer",
          category: action.kind === "deposit" ? SAVINGS : WITHDRAWAL,
        });
        await interaction.editReply(tx ? txMessage(tx) : GONE);
        return;
      }
      default:
        throw new Error(`ไม่รู้จักปุ่ม ${interaction.customId}`);
    }
  }

  async function onModal(interaction: ModalSubmitInteraction): Promise<void> {
    const action = parseCustomId(interaction.customId);
    if (action?.kind !== "save")
      throw new Error(`ไม่รู้จักหน้าต่าง ${interaction.customId}`);
    const fields = interaction.fields;
    const reject = (problem: string) =>
      interaction.reply({
        content: `${problem} (ยังไม่ได้แก้ไข)`,
        flags: MessageFlags.Ephemeral,
      });

    const type = fields.getStringSelectValues("type")[0] ?? "";
    const category = fields.getStringSelectValues("category")[0] ?? "";
    if (!isTxType(type) || !isCategory(category))
      return void (await reject("ประเภทหรือหมวดหมู่ไม่ถูกต้อง"));
    const amountSatang = parseBaht(fields.getTextInputValue("amount"));
    if (amountSatang === null)
      return void (await reject(
        "จำนวนเงินไม่ถูกต้อง ใส่เป็นตัวเลข เช่น 1,250.50",
      ));
    const occurredAt = parseDateInput(fields.getTextInputValue("date"));
    if (!occurredAt)
      return void (await reject(
        "วันเวลาไม่ถูกต้องหรือเป็นวันในอนาคต ใส่แบบ 30/12/2569 14:05",
      ));

    await interaction.deferUpdate();
    const note = cleanText(fields.getTextInputValue("note"), NOTE_MAX);
    // แก้และจำใน transaction เดียวกัน ถ้าจำไม่สำเร็จ กดบันทึกซ้ำจะยังเห็นว่าหมวดเปลี่ยน
    const { tx, learned } = await db.transaction(async (t) => {
      let picked = false;
      const tx = await reviseTransaction(t, action.txId, (current) => {
        picked = category !== current.category;
        return {
          ...reconcile({ type, category }, current),
          amountSatang,
          occurredAt,
          note,
        };
      });
      return { tx, learned: !!tx && picked && (await rememberCategory(t, tx)) };
    });
    if (!tx) return void (await interaction.editReply(GONE));
    await interaction.editReply(
      txMessage(
        tx,
        learned
          ? `จำแล้ว ครั้งหน้าที่จ่ายให้ ${plain(tx.receiverName!)} จะใช้หมวด${tx.category}`
          : undefined,
      ),
    );
  }

  async function route(interaction: Interaction): Promise<void> {
    if (!interaction.isRepliable()) return;
    if (interaction.user.id !== config.ownerId) {
      await interaction.reply({
        content: "บอทนี้ใช้ได้เฉพาะเจ้าของ",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (interaction.isChatInputCommand()) await onCommand(interaction);
    else if (interaction.isButton()) await onButton(interaction);
    else if (interaction.isModalSubmit()) await onModal(interaction);
  }

  /** ไม่โยน error ออกไป และบอกเจ้าของเสมอเมื่อทำไม่สำเร็จ ไม่ให้กดแล้วเงียบ */
  async function onInteraction(interaction: Interaction): Promise<void> {
    try {
      await route(interaction);
    } catch (error) {
      logError(error);
      if (!interaction.isRepliable()) return;
      const notice = {
        content: explain(error),
        flags: MessageFlags.Ephemeral as const,
      };
      await (
        interaction.deferred || interaction.replied
          ? interaction.followUp(notice)
          : interaction.reply(notice)
      ).catch(logError);
    }
  }

  return onInteraction;
}
