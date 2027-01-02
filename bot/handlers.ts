import type { Message } from "discord.js";
import { createInteractions, type InteractionDeps } from "./interactions";
import { createMailFlow, type MailFlowDeps } from "./mail-flow";
import { createSlipFlow, type SlipFlowDeps } from "./slip-flow";

export function createHandlers(
  deps: SlipFlowDeps & InteractionDeps & MailFlowDeps,
) {
  const slips = createSlipFlow(deps);
  const mails = createMailFlow(deps);
  /** ข้อความจากสคริปต์เป็นอีเมล ที่เหลือเป็นสลิป */
  function processMessage(
    message: Message,
    manual?: { attachmentId?: string; apart?: boolean },
  ): Promise<boolean> {
    if (mails.accepts(message)) return mails.processMessage(message, !!manual);
    mails.checkWebhook(message);
    return slips.processMessage(message, manual);
  }
  return {
    processMessage,
    isBankMail: mails.accepts,
    checkWebhook: mails.checkWebhook,
    prepareMails: mails.prepare,
    readWaitingMails: mails.readWaitingMails,
    onInteraction: createInteractions(deps, { ...slips, processMessage }),
  };
}
