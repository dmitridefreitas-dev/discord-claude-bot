require("dotenv").config();
const { Client, GatewayIntentBits, Partials } = require("discord.js");
const { spawn } = require("child_process");

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const PROJECT_PATH = process.env.PROJECT_PATH;
const ALLOWED_USER_ID = process.env.ALLOWED_USER_ID || null;

if (!DISCORD_TOKEN || !PROJECT_PATH) {
  console.error("Missing DISCORD_TOKEN or PROJECT_PATH in .env");
  process.exit(1);
}

const discord = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Channel],
});

const activeTasks = new Map();

function runClaude(prompt, channelId) {
  const controller = new AbortController();
  activeTasks.set(channelId, controller);

  return new Promise((resolve, reject) => {
    const child = spawn("claude", [
      "-p", prompt,
      "--output-format", "text",
      "--max-turns", "25",
      "--dangerously-skip-permissions",
    ], {
      cwd: PROJECT_PATH,
      shell: true,
    });

    let output = "";

    child.stdout.on("data", (d) => { output += d.toString(); });
    child.stderr.on("data", (d) => { output += d.toString(); });

    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error("Timed out after 10 minutes"));
    }, 600000);

    controller.signal.addEventListener("abort", () => {
      child.kill();
      clearTimeout(timeout);
      reject(new Error("Cancelled"));
    });

    child.on("close", () => {
      clearTimeout(timeout);
      activeTasks.delete(channelId);
      resolve(output || "(no output)");
    });

    child.on("error", (err) => {
      clearTimeout(timeout);
      activeTasks.delete(channelId);
      reject(err);
    });
  });
}

async function sendLong(channel, text) {
  const MAX = 1950;
  if (text.length <= MAX) {
    await channel.send(text);
    return;
  }
  const lines = text.split("\n");
  let chunk = "";
  for (const line of lines) {
    if (chunk.length + line.length + 1 > MAX) {
      await channel.send(chunk);
      chunk = "";
    }
    chunk += line + "\n";
  }
  if (chunk.trim()) await channel.send(chunk);
}

discord.on("messageCreate", async (msg) => {
  if (msg.author.bot) return;
  if (ALLOWED_USER_ID && msg.author.id !== ALLOWED_USER_ID) return;

  const content = msg.content.trim();
  if (!content.startsWith("!")) return;

  try {
    if (content.startsWith("!build ")) {
      await msg.react("⚡");
      const result = await runClaude(
        `Build this in the project: ${content.slice(7)}\n\nRead the existing code first to understand the structure, then implement.`,
        msg.channel.id,
      );
      await sendLong(msg.channel, `**Done building:**\n\n${result}`);
    }

    else if (content.startsWith("!fix ")) {
      await msg.react("🔧");
      const result = await runClaude(
        `Fix this issue: ${content.slice(5)}\n\nRead the relevant code, find the bug, and fix it.`,
        msg.channel.id,
      );
      await sendLong(msg.channel, `**Fix applied:**\n\n${result}`);
    }

    else if (content.startsWith("!ask ")) {
      await msg.react("💬");
      const result = await runClaude(content.slice(5), msg.channel.id);
      await sendLong(msg.channel, result);
    }

    else if (content.startsWith("!do ")) {
      await msg.react("⚡");
      const result = await runClaude(content.slice(4), msg.channel.id);
      await sendLong(msg.channel, `**Done:**\n\n${result}`);
    }

    else if (content === "!cancel") {
      const controller = activeTasks.get(msg.channel.id);
      if (controller) {
        controller.abort();
        await msg.reply("Cancelled.");
      } else {
        await msg.reply("Nothing running.");
      }
    }

    else if (content === "!help") {
      await msg.reply(`**Commands:**
\`!build <desc>\` — Build a feature (reads your code, edits files)
\`!fix <desc>\` — Fix a bug
\`!ask <question>\` — Ask about your codebase
\`!do <anything>\` — Free-form instruction
\`!cancel\` — Stop the current task
\`!help\` — This message

Claude Code runs in: \`${PROJECT_PATH}\`
Uses your Max subscription — no API costs.`);
    }
  } catch (err) {
    console.error("Error:", err);
    await msg.reply(`Error: ${err.message?.slice(0, 500) || "Unknown"}`);
  }
});

discord.once("ready", () => {
  console.log(`Bot online as ${discord.user.tag}`);
  console.log(`Project: ${PROJECT_PATH}`);
  console.log(`User filter: ${ALLOWED_USER_ID || "anyone"}`);
});

discord.login(DISCORD_TOKEN);
