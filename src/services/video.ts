/**
 * Pull "the ending" out of a previous video/stream so Claude can plan the next episode.
 *  - YouTube URL: yt-dlp grabs metadata, the subtitles (auto-captions OK) and ONLY the last few minutes of video.
 *  - Local file:  ffmpeg samples frames from the last few minutes.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "../config.js";

const run = promisify(execFile);

export interface EndingMaterial {
  source: "youtube" | "local";
  title: string;
  description: string;
  tags: string[];
  durationSeconds: number;
  transcriptTail: string;
  frames: Buffer[];
  warnings: string[];
}

const TAIL_SECONDS = 180;
const FRAME_COUNT = 8;
const ffprobePath = () => config.ffmpegPath.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");

async function probeDuration(file: string): Promise<number> {
  const { stdout } = await run(ffprobePath(), [
    "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file,
  ]);
  return Number(stdout.trim()) || 0;
}

async function sampleFrames(file: string, workDir: string, fromSec: number, toSec: number): Promise<Buffer[]> {
  const frames: Buffer[] = [];
  const span = Math.max(1, toSec - fromSec);
  for (let i = 0; i < FRAME_COUNT; i++) {
    const t = fromSec + (span * (i + 0.5)) / FRAME_COUNT;
    const out = path.join(workDir, `frame-${i}.jpg`);
    try {
      await run(config.ffmpegPath, [
        "-y", "-loglevel", "error", "-ss", t.toFixed(2), "-i", file,
        "-frames:v", "1", "-vf", "scale=768:-2", "-q:v", "4", out,
      ]);
      frames.push(await fs.readFile(out));
    } catch {
      /* skip unreadable frame */
    }
  }
  return frames;
}

/** WebVTT -> plain text of the cues after `fromSec`, de-duplicating YouTube's rolling caption lines. */
function vttTail(vtt: string, fromSec: number): string {
  const toSec = (ts: string) => {
    const p = ts.split(":").map(Number);
    return p.length === 3 ? p[0]! * 3600 + p[1]! * 60 + p[2]! : p[0]! * 60 + p[1]!;
  };
  const lines: string[] = [];
  let keep = false;
  for (const raw of vtt.split(/\r?\n/)) {
    const cue = raw.match(/^([\d:.]+)\s+-->\s+([\d:.]+)/);
    if (cue) {
      keep = toSec(cue[1]!) >= fromSec;
      continue;
    }
    if (!keep) continue;
    const text = raw.replace(/<[^>]+>/g, "").trim();
    if (text && text !== lines[lines.length - 1]) lines.push(text);
  }
  return lines.join(" ").replace(/\s+/g, " ").trim();
}

export async function extractFromYouTube(url: string): Promise<EndingMaterial> {
  const workDir = path.join(config.paths.cache, "video", randomUUID());
  await fs.mkdir(workDir, { recursive: true });
  const warnings: string[] = [];
  try {
    const { stdout } = await run(config.ytDlpPath, ["-J", "--no-warnings", "--no-playlist", url], {
      maxBuffer: 64 * 1024 * 1024,
    });
    const meta = JSON.parse(stdout) as { title: string; description?: string; tags?: string[]; duration?: number };
    const duration = meta.duration ?? 0;
    const tailStart = Math.max(0, duration - TAIL_SECONDS);

    // Exact language codes only: "en.*" would also match dozens of auto-translated tracks and trigger HTTP 429.
    let transcriptTail = "";
    let subError = "";
    try {
      await run(
        config.ytDlpPath,
        [
          "--skip-download", "--write-subs", "--write-auto-subs", "--sub-langs", "en,en-orig,en-US,en-GB,hi,hi-orig",
          "--sub-format", "vtt", "--no-warnings", "--no-playlist", "-o", path.join(workDir, "subs"), url,
        ],
        { maxBuffer: 16 * 1024 * 1024 },
      );
    } catch (e) {
      subError = (e as Error).message.split("\n")[0] ?? ""; // some tracks may still have been saved
    }
    const vtts = (await fs.readdir(workDir)).filter((f) => f.endsWith(".vtt")).sort((a, b) => a.length - b.length);
    if (vtts[0]) transcriptTail = vttTail(await fs.readFile(path.join(workDir, vtts[0]), "utf8"), tailStart);
    else warnings.push(subError ? `Could not fetch captions: ${subError}` : "No captions available - using frames only.");

    let frames: Buffer[] = [];
    try {
      await run(
        config.ytDlpPath,
        [
          "-f", "bv*[height<=480]/b[height<=480]/wv*/w",
          "--download-sections", `*${Math.floor(tailStart)}-inf`,
          "--no-warnings", "--no-playlist", "-o", path.join(workDir, "tail.%(ext)s"), url,
        ],
        { maxBuffer: 16 * 1024 * 1024, timeout: 10 * 60_000 },
      );
      const tailFile = (await fs.readdir(workDir)).find((f) => f.startsWith("tail.") && !f.endsWith(".part"));
      if (tailFile) {
        const tailPath = path.join(workDir, tailFile);
        frames = await sampleFrames(tailPath, workDir, 0, await probeDuration(tailPath));
      }
    } catch (e) {
      warnings.push(`Could not download the video ending: ${(e as Error).message.split("\n")[0]}`);
    }

    return {
      source: "youtube",
      title: meta.title,
      description: meta.description ?? "",
      tags: meta.tags ?? [],
      durationSeconds: duration,
      transcriptTail,
      frames,
      warnings,
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

export async function extractFromLocalFile(filePath: string): Promise<EndingMaterial> {
  const workDir = path.join(config.paths.cache, "video", randomUUID());
  await fs.mkdir(workDir, { recursive: true });
  try {
    await fs.access(filePath);
    const duration = await probeDuration(filePath);
    const frames = await sampleFrames(filePath, workDir, Math.max(0, duration - TAIL_SECONDS), duration);
    return {
      source: "local",
      title: path.basename(filePath, path.extname(filePath)),
      description: "",
      tags: [],
      durationSeconds: duration,
      transcriptTail: "",
      frames,
      warnings: ["Local files are analysed from frames only (no speech transcript)."],
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

/** Accepts a YouTube URL or a local video path (quotes and PowerShell's leading `& ` are stripped). */
export async function extractEnding(input: string): Promise<EndingMaterial> {
  const cleaned = input.trim().replace(/^&\s*/, "").replace(/^["']|["']$/g, "");
  return /^https?:\/\//i.test(cleaned) ? extractFromYouTube(cleaned) : extractFromLocalFile(cleaned);
}
