import express from "express";
import multer from "multer";
import fs from "node:fs/promises";
import path from "node:path";
import { config, slugify } from "./config.js";
import { lookupGame } from "./services/steam.js";
import { getTrending, type TrendReport } from "./services/youtube.js";
import { extractEnding } from "./services/video.js";
import { analyzeEnding, generateMetadata, researchTrendsWeb, type EndingAnalysis, type Metadata } from "./services/claude.js";
import { renderThumbnails, type TextPosition } from "./services/thumbnail.js";
import { importPinterestBoard, listAllLibraries, listPinterestBoards } from "./services/library.js";

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const files = upload.fields([
  { name: "background", maxCount: 1 },
  { name: "character", maxCount: 1 },
]);

app.use(express.json({ limit: "2mb" }));
app.use(express.static(config.paths.public));
app.use("/output", express.static(config.paths.output));

type Uploaded = { [field: string]: Express.Multer.File[] } | undefined;
const fileOf = (req: express.Request, name: string) => (req.files as Uploaded)?.[name]?.[0]?.buffer;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const pad = (n: number) => String(n).padStart(2, "0");

function outDirFor(game: string): string {
  const d = new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return path.join(config.paths.output, `${stamp}-${slugify(game) || "video"}`);
}

const toUrl = (file: string) => "/output/" + path.relative(config.paths.output, file).split(path.sep).join("/");

function metadataText(m: Metadata, ending?: EndingAnalysis): string {
  return [
    "=== TITLE OPTIONS ===",
    ...m.titles.map((t, i) => `${i + 1}. ${t.title}`),
    "",
    "=== DESCRIPTION ===",
    m.description,
    "",
    "=== HASHTAGS ===",
    m.hashtags.join(" "),
    "",
    "=== TAGS (paste into the Tags box) ===",
    m.tags.join(", "),
    "",
    "=== THUMBNAIL TEXT IDEAS ===",
    m.thumbnailTexts.join(" | "),
    "",
    "=== PINNED COMMENT ===",
    m.pinnedComment,
    "",
    "=== SEO NOTES ===",
    ...m.seoNotes.map((n) => `- ${n}`),
    ...(ending ? ["", "=== PREVIOUS VIDEO ENDING ===", ending.whatHappened, `Cliffhanger: ${ending.cliffhanger}`] : []),
  ].join("\n");
}

const wrapAsync =
  (fn: (req: express.Request, res: express.Response) => Promise<unknown>) =>
  (req: express.Request, res: express.Response) =>
    fn(req, res).catch((e: Error) => {
      console.error(e);
      res.status(500).json({ error: e.message });
    });

type Mode = "auto" | "art" | "composite";
const asMode = (v?: string): Mode => (v === "art" || v === "composite" ? v : "auto");
const asPos = (v?: string): TextPosition => (v === "top" || v === "left" || v === "right" ? v : "bottom");
const asCount = (v?: string) => Math.min(6, Math.max(1, Number(v) || 3));

app.get("/api/status", wrapAsync(async (_req, res) => {
  res.json({
    claudeBackend: config.claudeBackend,
    youtubeApi: Boolean(config.youtubeApiKey),
    pinterest: Boolean(config.pinterestToken),
    libraries: await listAllLibraries(),
  });
}));

app.get("/api/trending", wrapAsync(async (req, res) => {
  const game = str(req.query.game);
  if (!game) return res.status(400).json({ error: "game is required" });
  const report = await getTrending(game, Number(req.query.days) || 7);
  let webTrends: string | undefined;
  let warning: string | undefined;
  if (report.source === "none" || req.query.web === "1") {
    try {
      webTrends = await researchTrendsWeb(game);
    } catch (e) {
      warning = `Web trend research skipped: ${(e as Error).message}`;
    }
  }
  res.json({ ...report, webTrends, warning });
}));

app.post("/api/analyze-video", wrapAsync(async (req, res) => {
  const input = str(req.body?.input);
  if (!input) return res.status(400).json({ error: "input (YouTube URL or local file path) is required" });
  const material = await extractEnding(input);
  const analysis = await analyzeEnding(material, str(req.body?.game) || undefined);
  res.json({ previousTitle: material.title, frames: material.frames.length, warnings: material.warnings, analysis });
}));

/** Main endpoint: game (and/or previous video) -> titles, description, hashtags, tags, thumbnails. */
app.post("/api/generate", files, wrapAsync(async (req, res) => {
  const b = req.body as Record<string, string>;
  const previous = str(b.previousVideo);
  let game = str(b.game);
  const warnings: string[] = [];

  let ending: EndingAnalysis | undefined;
  if (previous) {
    const material = await extractEnding(previous);
    warnings.push(...material.warnings);
    ending = await analyzeEnding(material, game || undefined);
    if (!game) game = ending.gameDetected;
  }
  if (!game) return res.status(400).json({ error: "Enter a game name (or a previous video the game can be detected from)." });

  const gameInfo = await lookupGame(game);
  let trend: TrendReport | undefined;
  let webTrends: string | undefined;
  if (b.useTrends !== "false") {
    try {
      trend = await getTrending(gameInfo.name);
      if (trend.source === "none") webTrends = await researchTrendsWeb(gameInfo.name);
    } catch (e) {
      warnings.push(`Trend lookup failed: ${(e as Error).message}`);
    }
  }

  const contentType = b.contentType === "stream" || b.contentType === "short" ? b.contentType : "video";
  const part = str(b.part) || ending?.partNumberGuess || "";
  const metadata = await generateMetadata({
    game,
    gameInfo,
    contentType,
    notes: str(b.notes),
    partNumber: part,
    language: str(b.language),
    trend,
    webTrends,
    ending,
  });

  const outDir = outDirFor(gameInfo.name);
  const badge = str(b.badge) || (contentType === "stream" ? "LIVE" : part ? (/^\d+$/.test(part) ? `PART ${part}` : part) : "");
  let thumbs: string[] = [];
  try {
    thumbs = await renderThumbnails({
      game,
      gameInfo,
      texts: str(b.thumbnailText) ? [str(b.thumbnailText)] : metadata.thumbnailTexts,
      part: badge || undefined,
      mode: asMode(b.mode),
      count: asCount(b.count),
      textPosition: asPos(b.textPosition),
      addLogo: b.addLogo === "true",
      customBackground: fileOf(req, "background"),
      customCharacter: fileOf(req, "character"),
      outDir,
    });
  } catch (e) {
    warnings.push(`Thumbnail: ${(e as Error).message}`);
  }

  await fs.mkdir(outDir, { recursive: true });
  const record = {
    game: gameInfo.name,
    contentType,
    createdAt: new Date().toISOString(),
    metadata,
    ending,
    thumbnails: thumbs.map((t) => path.basename(t)),
  };
  await fs.writeFile(path.join(outDir, "metadata.json"), JSON.stringify(record, null, 2));
  await fs.writeFile(path.join(outDir, "metadata.txt"), metadataText(metadata, ending));

  res.json({
    ...record,
    badge,
    trend: trend && { source: trend.source, top: trend.videos.slice(0, 8), suggestions: trend.searchSuggestions },
    webTrends,
    thumbnails: thumbs.map(toUrl),
    textFile: toUrl(path.join(outDir, "metadata.txt")),
    warnings,
  });
}));

/** Re-roll thumbnails only (new random images / custom text) without calling Claude again. */
app.post("/api/thumbnail", files, wrapAsync(async (req, res) => {
  const b = req.body as Record<string, string>;
  const game = str(b.game);
  if (!game) return res.status(400).json({ error: "game is required" });
  const gameInfo = await lookupGame(game);
  const thumbs = await renderThumbnails({
    game,
    gameInfo,
    texts: str(b.texts).split("|").map((s) => s.trim()).filter(Boolean),
    part: str(b.badge) || undefined,
    mode: asMode(b.mode),
    count: asCount(b.count),
    textPosition: asPos(b.textPosition),
    addLogo: b.addLogo === "true",
    customBackground: fileOf(req, "background"),
    customCharacter: fileOf(req, "character"),
    outDir: outDirFor(gameInfo.name),
  });
  res.json({ thumbnails: thumbs.map(toUrl) });
}));

app.get("/api/pinterest/boards", wrapAsync(async (_req, res) => res.json(await listPinterestBoards())));

app.post("/api/pinterest/import", wrapAsync(async (req, res) => {
  const board = str(req.body?.board);
  const game = str(req.body?.game);
  if (!board || !game) return res.status(400).json({ error: "board and game are required" });
  res.json(await importPinterestBoard(board, game));
}));

app.listen(config.port, () => {
  console.log(`\n  Gaming Thumbnail Studio →  http://localhost:${config.port}\n`);
});
