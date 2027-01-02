import {
  messageLink,
  MessageFlags,
  type AttachmentBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildTextBasedChannel,
  type Interaction,
  type ModalSubmitInteraction,
} from "discord.js";
import { reconcile, SAVINGS, WITHDRAWAL } from "../lib/categories";
import type { Db } from "../lib/db/client";
import { isDatabaseSilent, isTableMissing } from "../lib/errors";
import {
  deleteTransaction,
  getTransaction,
  reviseTransaction,
  updateTransaction,
} from "../lib/transactions";
import { createBudgetCommand } from "./budget";
import type { Config } from "./config";
import { parseCustomId } from "./custom-id";
import { saveEdit } from "./edit";
import { saveFromMail } from "./mail-save";
import { createManualCommands } from "./manual";
import type { SerialQueue } from "./queue";
import { createRecurringCommand } from "./recurring";
import { recordRecurring } from "./recurring-reminder";
import { createRetry } from "./retry";
import { createSlipCommand } from "./slip-command";
import type { Reply } from "./messages";
import type { SlipFlow } from "./slip-flow";
import { keepQuestion } from "./slip-question";
import { confirmDelete, editModal, GONE, txMessage } from "./ui";

export type InteractionDeps = {
  db: Db;
  config: Pick<Config, "ownerId" | "channelId" | "ownAccounts"> &
    Partial<Pick<Config, "summaryChannelId">>;
  queue: SerialQueue;
  slipChannel: () => Promise<Pick<GuildTextBasedChannel, "send" | "messages">>;
  logError: (error: unknown) => void;
};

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

  /** คำสั่งหมดอายุใน 15 นาที ถ้าคิวยาวเกินนั้นให้ส่งเป็นข้อความธรรมดาแทน */
  const deliver = (
    interaction: ChatInputCommandInteraction,
    body: Reply & { files?: AttachmentBuilder[] },
  ) =>
    interaction.editReply(body).catch(async (error: unknown) => {
      logError(error);
      return (await deps.slipChannel()).send(body);
    });
  const slipCommand = createSlipCommand({
    db,
    queue,
    flow,
    deliver,
    logError,
  });
  const retry = createRetry(deps, flow);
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

  /** ปุ่มของรายการอาจอยู่ใต้คำถามว่าสลิปซ้ำไหม */
  const show = (interaction: ButtonInteraction, body: Reply) =>
    interaction.editReply(keepQuestion(interaction.message, body));

  async function onButton(interaction: ButtonInteraction): Promise<void> {
    const action = parseCustomId(interaction.customId);
    switch (action?.kind) {
      case "retry":
        return retry(interaction, action);
      case "saveMail":
        return saveFromMail(
          { db, queue, accounts: config.ownAccounts },
          interaction,
          action,
        );
      case "recurring":
        return recordRecurring(
          {
            db,
            queue,
            mailUrl: (id) =>
              messageLink(config.channelId, id, interaction.guildId!),
          },
          interaction,
          action,
        );
      case "edit": {
        // หน้าต่างแก้ไขต้องเปิดภายใน 3 วินาที จึง defer ก่อนไม่ได้
        const tx = await getTransaction(db, action.txId);
        if (tx) await interaction.showModal(editModal(tx));
        else await interaction.update(keepQuestion(interaction.message, GONE));
        return;
      }
      case "delete": {
        await interaction.deferUpdate();
        const tx = await getTransaction(db, action.txId);
        await show(
          interaction,
          tx ? { components: confirmDelete(tx.id) } : GONE,
        );
        return;
      }
      case "confirmDelete":
        await interaction.deferUpdate();
        await deleteTransaction(db, action.txId);
        await show(interaction, { ...GONE, content: "ลบรายการแล้ว" });
        return;
      case "cancelDelete": {
        await interaction.deferUpdate();
        const tx = await getTransaction(db, action.txId);
        await show(interaction, tx ? txMessage(tx) : GONE);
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
        await show(interaction, tx ? txMessage(tx) : GONE);
        return;
      }
      case "deposit":
      case "withdraw": {
        await interaction.deferUpdate();
        const tx = await updateTransaction(db, action.txId, {
          type: "transfer",
          category: action.kind === "deposit" ? SAVINGS : WITHDRAWAL,
        });
        // ข้อความเก่าของรายการจากอีเมลยังมีปุ่มนี้ กดพลาดแล้วต้องกดกลับได้
        await show(interaction, tx ? txMessage(tx, undefined, false) : GONE);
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
    await saveEdit(db, interaction, action.txId);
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
