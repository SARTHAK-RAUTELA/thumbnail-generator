/**
 * All Claude calls: video-ending analysis (vision), trend research (web search), and SEO metadata generation.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { config } from "../config.js";
import type { GameInfo } from "./steam.js";
import type { TrendReport } from "./youtube.js";
import type { EndingMaterial } from "./video.js";
import { runClaudeCli } from "./claudeCli.js";

// Only used when config.claudeBackend === "api"; created lazily so CLI mode never needs a key.
let apiClient: Anthropic | undefined;
const api = () => (apiClient ??= new Anthropic());
const useCli = () => config.claudeBackend === "cli";

// Server-side refusal fallback: if the model declines, the API retries on a fallback model in the same call.
const FALLBACK = {
  betas: ["server-side-fallback-2026-07-01"] as Anthropic.Beta.AnthropicBeta[],
  fallbacks: "default" as const,
};

const SEO_SYSTEM = `You are a YouTube growth strategist for a GAMING channel (gameplay videos and live streams).
You write titles, descriptions, hashtags and tags that maximise click-through rate (CTR) AND search discovery,
while staying honest to the video content (misleading metadata hurts retention and gets penalised).

YouTube SEO rules you always follow:
TITLES
- 40-70 characters ideal (hard max 100). Mobile truncates around 50-60, so the hook + game name go FIRST.
- Put the exact game name (as people search it, e.g. "GTA San Andreas") near the start.
- Use one curiosity/emotion trigger: stakes, challenge, number, surprise, "I tried", "finally", "never", vs, time limit.
- Max 1-2 words in CAPS for emphasis; no all-caps titles; at most one emoji; no clickbait the video doesn't deliver.
- For series: put "Part N"/"#N" or "Day N" at the END, never the start.
- For live streams: say it's LIVE / the stream topic; keep it searchable after the stream ends (VOD).
DESCRIPTION
- First 1-2 lines (~150 chars) show in search & above "...more": restate the hook with the main keyword naturally.
- Then 2-3 short paragraphs naturally using the primary keyword + 2-4 secondary keywords (no keyword stuffing).
- Then an "In this video:" bullet list of what happens, a call-to-action (subscribe / comment question), and
  placeholders for links like [SOCIALS] or [PREVIOUS PART LINK] the creator fills in.
- Do NOT invent timestamps. If chapters would help, add a "CHAPTERS:" placeholder line telling the creator to add them
  (first chapter must be 00:00, at least 3 chapters, each at least 10 s).
- End with 3-5 hashtags on the last line. YouTube shows the first 3 hashtags above the title.
HASHTAGS
- 3-8 total, most important first (#GameName first). Never more than 15 (YouTube then ignores ALL of them).
- No spaces; CamelCase is fine (#GTASanAndreas).
TAGS
- Tags are a minor ranking factor but help with misspellings & variations. Total must stay under 500 characters.
- Order: exact primary keyword, game name variants/abbreviations/common misspellings, long-tail phrases people search
  (use the search-suggestion data when provided), then broader genre tags. 15-30 tags, no '#', no duplicates.
THUMBNAIL TEXT
- 1-4 words, BIG and punchy, complements (not repeats) the title. Title says what; thumbnail says the emotion/stakes.
PINNED COMMENT
- A question that drives replies, or a teaser for the next part.

Use the trend data you are given (what currently-popular videos use) to choose wording, but never copy a title verbatim.
Write in the requested language. When unsure about something factual about the game, stay generic rather than inventing.`;

// ---------- Schemas ----------

export const MetadataSchema = z.object({
  primaryKeyword: z.string().describe("The main search phrase this video should rank for"),
  titles: z
    .array(z.object({ title: z.string(), angle: z.string().describe("Why this title works, 1 short sentence") }))
    .describe("5 title options, best first"),
  description: z.string().describe("Full YouTube description, ready to paste, with line breaks"),
  hashtags: z.array(z.string()).describe("3-8 hashtags, each starting with #, most important first"),
  tags: z.array(z.string()).describe("15-30 tags, no # symbol, total under 500 characters"),
  thumbnailTexts: z.array(z.string()).describe("4 short thumbnail text options, 1-4 words each"),
  pinnedComment: z.string(),
  seoNotes: z.array(z.string()).describe("2-4 short tips specific to this upload (series idea, upload timing, etc.)"),
});
export type Metadata = z.infer<typeof MetadataSchema>;

export const EndingSchema = z.object({
  gameDetected: z.string().describe("Game name as people search for it, or empty if unknown"),
  whatHappened: z.string().describe("2-4 sentence summary of what happens in the ending"),
  cliffhanger: z.string().describe("The unresolved hook / where the next video picks up"),
  nextEpisodeIdeas: z.array(z.string()).describe("3 concrete ideas for the next video based on the ending"),
  partNumberGuess: z.string().describe("Next part/day/episode number if inferable from the title, else empty"),
});
export type EndingAnalysis = z.infer<typeof EndingSchema>;

function ensureNotRefused(stop: string | null, what: string) {
  if (stop === "refusal") throw new Error(`Claude declined to ${what}. Try rephrasing your notes.`);
}

// ---------- Video ending analysis ----------

export async function analyzeEnding(material: EndingMaterial, gameHint?: string): Promise<EndingAnalysis> {
  const text = [
      `These ${material.frames.length} frames are sampled in order from the LAST ~3 minutes of my previous gaming ${
        material.durationSeconds > 2 * 3600 ? "live stream" : "video"
      }.`,
      gameHint ? `Game (from me): ${gameHint}` : "",
      `Previous title: ${material.title}`,
      material.description ? `Previous description (truncated): ${material.description.slice(0, 1500)}` : "",
      material.tags.length ? `Previous tags: ${material.tags.join(", ")}` : "",
      material.transcriptTail
        ? `Transcript of the ending (auto captions, may be messy):\n${material.transcriptTail.slice(-6000)}`
        : "No transcript available.",
      "Work out where the video ended and what the NEXT video should be about so viewers want to continue.",
    ]
      .filter(Boolean)
      .join("\n\n");

  if (useCli()) {
    return runClaudeCli({ prompt: text, images: material.frames, schema: EndingSchema, effort: "medium" });
  }

  const content: Anthropic.Beta.BetaContentBlockParam[] = material.frames.map((f) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: "image/jpeg" as const, data: f.toString("base64") },
  }));
  content.push({ type: "text", text });

  const res = await api().beta.messages.parse({
    model: config.claudeModel,
    max_tokens: 16000,
    ...FALLBACK,
    output_config: { effort: "medium", format: betaZodOutputFormat(EndingSchema) },
    messages: [{ role: "user", content }],
  });
  ensureNotRefused(res.stop_reason, "analyse the video");
  if (!res.parsed_output) throw new Error("Could not parse the video analysis.");
  return res.parsed_output;
}

// ---------- Trend research via web search (used when there is no YouTube API key) ----------

export async function researchTrendsWeb(game: string): Promise<string> {
  const prompt = `Research what is trending right now (last 2-4 weeks) on YouTube for the game "${game}":
popular video topics/challenges, recent updates/mods/events, title styles big creators use, and keywords people search.
Reply with a concise bullet summary (max 15 bullets). No preamble.`;

  if (useCli()) return runClaudeCli({ prompt, tools: ["WebSearch"], effort: "low" });

  const res = await api().beta.messages.create({
    model: config.claudeModel,
    max_tokens: 16000,
    ...FALLBACK,
    output_config: { effort: "low" },
    tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 5 }],
    messages: [{ role: "user", content: prompt }],
  });
  ensureNotRefused(res.stop_reason, "research trends");
  return res.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

// ---------- Metadata generation ----------

export interface MetadataRequest {
  game: string;
  contentType: "video" | "stream" | "short";
  notes?: string;
  partNumber?: string;
  gameInfo?: GameInfo;
  trend?: TrendReport;
  webTrends?: string;
  ending?: EndingAnalysis;
  language?: string;
}

function trendDigest(t?: TrendReport): string {
  if (!t) return "";
  const parts: string[] = [];
  if (t.videos.length) {
    parts.push(
      `Top recent videos for "${t.game}" (last ${t.windowDays} days, sorted by views/hour, median views ${t.medianViews}):\n` +
        t.videos
          .slice(0, 12)
          .map((v) => `- "${v.title}" — ${v.views.toLocaleString()} views (${v.viewsPerHour}/h)`)
          .join("\n"),
    );
    parts.push(`Most-used tags among them: ${t.topTags.map((x) => x.tag).join(", ")}`);
    parts.push(`Most-used title words: ${t.topTitleWords.map((x) => x.word).join(", ")}`);
  }
  if (t.searchSuggestions.length) parts.push(`YouTube search suggestions (what people type): ${t.searchSuggestions.join(" | ")}`);
  return parts.join("\n\n");
}

export async function generateMetadata(req: MetadataRequest): Promise<Metadata> {
  const ct =
    req.contentType === "stream" ? "LIVE STREAM" : req.contentType === "short" ? "YouTube Short" : "regular gameplay video";
  const blocks = [
    `Game: ${req.gameInfo?.name ?? req.game}`,
    req.gameInfo?.genres.length ? `Genres: ${req.gameInfo.genres.join(", ")}` : "",
    req.gameInfo?.shortDescription ? `About the game: ${req.gameInfo.shortDescription}` : "",
    `Content type: ${ct}`,
    req.partNumber ? `Series part/day/episode: ${req.partNumber}` : "",
    config.channelName ? `Channel name: ${config.channelName}` : "",
    `Language: ${req.language || config.language}`,
    req.ending
      ? `This upload CONTINUES from my previous video. Previous ending: ${req.ending.whatHappened}\nCliffhanger: ${req.ending.cliffhanger}\nIdeas for this video: ${req.ending.nextEpisodeIdeas.join(" / ")}`
      : "",
    req.notes ? `Creator notes about this video (most important, follow these): ${req.notes}` : "",
    trendDigest(req.trend),
    req.webTrends ? `Web research on current trends:\n${req.webTrends}` : "",
    "Generate the full YouTube metadata package.",
  ].filter(Boolean);

  if (useCli()) {
    const meta = await runClaudeCli({
      prompt: blocks.join("\n\n"),
      system: SEO_SYSTEM,
      schema: MetadataSchema,
      effort: "medium",
    });
    return sanitize(meta);
  }

  const res = await api().beta.messages.parse({
    model: config.claudeModel,
    max_tokens: 16000,
    ...FALLBACK,
    system: [{ type: "text", text: SEO_SYSTEM, cache_control: { type: "ephemeral" } }],
    output_config: { effort: "medium", format: betaZodOutputFormat(MetadataSchema) },
    messages: [{ role: "user", content: blocks.join("\n\n") }],
  });
  ensureNotRefused(res.stop_reason, "write the metadata");
  if (!res.parsed_output) throw new Error("Could not parse the metadata.");
  return sanitize(res.parsed_output);
}

/** Enforce YouTube's hard limits regardless of what the model returned. */
function sanitize(m: Metadata): Metadata {
  const hashtags = [...new Set(m.hashtags.map((h) => "#" + h.replace(/^#+/, "").replace(/\s+/g, "")))].slice(0, 15);
  const tags: string[] = [];
  let total = 0;
  for (const t of m.tags.map((t) => t.replace(/^#/, "").trim()).filter(Boolean)) {
    if (tags.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
    const cost = t.length + (t.includes(" ") ? 2 : 0) + (tags.length ? 1 : 0); // multi-word tags count their quotes, plus commas
    if (total + cost > 500) break;
    tags.push(t);
    total += cost;
  }
  return {
    ...m,
    titles: m.titles.map((t) => ({ ...t, title: t.title.slice(0, 100) })),
    description: m.description.slice(0, 5000),
    hashtags,
    tags,
  };
}
