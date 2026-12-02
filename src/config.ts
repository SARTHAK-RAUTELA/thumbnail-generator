import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

/**
 * "cli" = use your Claude Code login (subscription, no API billing).
 * "api" = use ANTHROPIC_API_KEY (pay per use).
 * "auto" (default) = "api" only if an API key is set, otherwise "cli".
 */
function resolveClaudeBackend(): "cli" | "api" {
  const v = (process.env.CLAUDE_BACKEND ?? "auto").toLowerCase();
  if (v === "cli" || v === "api") return v;
  return process.env.ANTHROPIC_API_KEY ? "api" : "cli";
}

function defaultClaudeCliPath(): string {
  if (process.platform === "win32" && process.env.APPDATA) {
    // npm installs a .cmd shim; spawn the real exe so arguments need no shell quoting.
    const exe = path.join(process.env.APPDATA, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
    if (fs.existsSync(exe)) return exe;
  }
  return "claude";
}

export const config = {
  port: Number(process.env.PORT ?? 5173),
  claudeBackend: resolveClaudeBackend(),
  claudeCliPath: process.env.CLAUDE_CLI_PATH ?? defaultClaudeCliPath(),
  youtubeApiKey: process.env.YOUTUBE_API_KEY ?? "",
  pinterestToken: process.env.PINTEREST_ACCESS_TOKEN ?? "",
  claudeModel: process.env.CLAUDE_MODEL ?? "claude-opus-5-5",
  channelName: process.env.CHANNEL_NAME ?? "",
  language: process.env.CONTENT_LANGUAGE ?? "English",
  ytDlpPath: process.env.YT_DLP_PATH ?? "yt-dlp",
  ffmpegPath: process.env.FFMPEG_PATH ?? "ffmpeg",
  paths: {
    root,
    library: path.join(root, "assets", "library"), // assets/library/<game-slug>/*.jpg  (full art, like your GTA examples)
    characters: path.join(root, "assets", "characters"), // transparent PNG cut-outs for composite mode
    logos: path.join(root, "assets", "logos"), // optional custom logos: <game-slug>.png
    cache: path.join(root, ".cache"),
    output: path.join(root, "output"),
    public: path.join(root, "public"),
  },
};

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-");
}
