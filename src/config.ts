import "dotenv/config";
import path from "node:path";

const root = process.cwd();

export const config = {
  port: Number(process.env.PORT ?? 5173),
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
