import { Telegraf } from "telegraf";
import { getAllChatConfigs, getChatConfig } from "../db";

const OWNERS = new Set((process.env.OWNER_IDS ?? "").split(",").map((s) => Number(s.trim())).filter(Boolean));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let running = false;

async function trySend(send: () => Promise<unknown>): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    try {
      await send();
      return true;
    } catch (err: any) {
      const wait = err?.response?.parameters?.retry_after;
      if (!wait) return false;
      await sleep((wait + 1) * 1000);
    }
  }
  return false;
}

export function registerBroadcast(bot: Telegraf): void {
  // save every private user, including /start
  bot.use((ctx, next) => {
    if (ctx.chat?.type === "private") getChatConfig(ctx.chat.id);
    return next();
  });

  bot.command("broadcast", async (ctx) => {
    if (ctx.chat.type !== "private" || !OWNERS.has(ctx.from.id)) return;
    const message = ctx.message as any;
    const replyId: number | undefined = message.reply_to_message?.message_id;
    const text = message.text.replace(/^\/broadcast(@\w+)?\s*/, "").trim();
    if (!replyId && !text) {
      await ctx.reply("Use /broadcast your message, or reply to a message with /broadcast");
      return;
    }
    if (running) {
      await ctx.reply("A broadcast is already running.");
      return;
    }
    running = true;
    const targets = Object.keys(getAllChatConfigs()).map(Number).filter((id) => id !== ctx.chat.id);
    await ctx.reply(`📤 Sending to ${targets.length} chats...`).catch(() => {});

    // runs in the background so the bot doesn't freeze
    void (async () => {
      let users = 0, groups = 0, failed = 0;
      try {
        for (const id of targets) {
          const ok = await trySend(() =>
            replyId ? ctx.telegram.copyMessage(id, ctx.chat.id, replyId) : ctx.telegram.sendMessage(id, text)
          );
          if (!ok) failed++;
          else if (id > 0) users++;
          else groups++;
          await sleep(60);
        }
        await ctx.reply(
          `✅ Done\nSent: ${users + groups} of ${targets.length}\n👤 Users: ${users}\n👥 Groups: ${groups}\n❌ Failed: ${failed}`
        );
      } catch (err) {
        console.error("Broadcast error:", err);
      } finally {
        running = false;
      }
    })();
  });
}
