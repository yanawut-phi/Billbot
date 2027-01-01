import { Client, GatewayIntentBits } from "discord.js";
import { connect } from "../lib/db/client";
import { describeError } from "../lib/errors";
import { createMailReader } from "../lib/mail/read";
import { withQr } from "../lib/slips/qr";
import { createSlipReader } from "../lib/slips/read";
import { createBot } from "./app";
import { loadConfig } from "./config";
import { makeRequest } from "./rest";

const config = loadConfig();
const { db, close } = connect(config.databaseUrl);
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  allowedMentions: { parse: [], repliedUser: false },
  rest: { makeRequest },
});

const gemini = { apiKey: config.geminiKey, model: config.model };
const bot = createBot({
  client,
  config,
  db,
  close,
  readSlip: withQr(createSlipReader(gemini), (error) =>
    console.error("หา QR ในรูปไม่ได้ ใช้ผลจาก AI แทน:", describeError(error)),
  ),
  readMail: createMailReader(gemini),
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, bot.interrupt);
void bot.start();
