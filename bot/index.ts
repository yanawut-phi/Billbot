import { Client, GatewayIntentBits } from "discord.js";
import { connect } from "../lib/db/client";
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

const bot = createBot({
  client,
  config,
  db,
  close,
  readSlip: createSlipReader({ apiKey: config.geminiKey, model: config.model }),
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, bot.interrupt);
void bot.start();
