/**
 * Thumbnail renderer (1280x720 JPG, < 2 MB - YouTube's spec).
 *
 * ART mode       - a full illustration from assets/library/<game>/ (like your GTA examples): smart-crop to 16:9,
 *                  punch up colours, add hook text + optional part badge + optional game logo.
 * COMPOSITE mode - official game background (Steam) + a transparent character PNG with a glow outline + text + logo.
 */
import fs from "node:fs/promises";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { config, slugify } from "../config.js";
import { downloadToBuffer, type GameInfo } from "./steam.js";
import { pickLibraryImages, pickRandomCharacter } from "./library.js";

const W = 1280;
const H = 720;

export type TextPosition = "bottom" | "top" | "left" | "right";

export interface ThumbnailOptions {
  game: string;
  gameInfo: GameInfo;
  texts: string[]; // one hook per variant (cycled)
  part?: string; // e.g. "PART 5", "DAY 3", "LIVE"
  mode: "auto" | "art" | "composite";
  count: number;
  textPosition: TextPosition;
  addLogo: boolean;
  customBackground?: Buffer;
  customCharacter?: Buffer;
  outDir: string;
}

type Palette = { fill: string; stroke: string; badge: string; badgeText: string; glow: string };
const PALETTES: Palette[] = [
  { fill: "#FFE600", stroke: "#000000", badge: "#FF1E1E", badgeText: "#FFFFFF", glow: "#FFE600" },
  { fill: "#FFFFFF", stroke: "#000000", badge: "#FFE600", badgeText: "#000000", glow: "#FF2BD6" },
  { fill: "#3DF5FF", stroke: "#001018", badge: "#FF2BD6", badgeText: "#FFFFFF", glow: "#3DF5FF" },
  { fill: "#FF3B3B", stroke: "#FFFFFF", badge: "#000000", badgeText: "#FFE600", glow: "#FF3B3B" },
];

const FONT = "Impact, 'Arial Black', sans-serif";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Split text into at most 2 balanced lines. */
function wrap(text: string): string[] {
  const words = text.toUpperCase().trim().split(/\s+/).filter(Boolean);
  if (words.length < 2 || text.length <= 12) return [words.join(" ")];
  let best: string[] = [words.join(" ")];
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    const diff = Math.abs(a.length - b.length);
    if (diff < bestDiff) [bestDiff, best] = [diff, [a, b]];
  }
  return best;
}

type Corner = "tl" | "tr" | "bl" | "br";

/** Logo and badge go in different corners, never on top of the text block. */
function corners(pos: TextPosition): { logo: Corner; badge: Corner } {
  const blocked: Record<TextPosition, Corner[]> = {
    left: ["tl", "bl"],
    right: ["tr", "br"],
    top: ["tl", "tr"],
    bottom: ["bl", "br"],
  };
  const free = (["tl", "tr", "bl", "br"] as Corner[]).filter((c) => !blocked[pos].includes(c));
  return { logo: free[0]!, badge: free[1]! };
}

function textSvg(text: string, pos: TextPosition, pal: Palette, part?: string): Buffer {
  const lines = wrap(text);
  const side = pos === "left" || pos === "right";
  const boxW = side ? W * 0.5 : W * 0.92;
  const longest = Math.max(...lines.map((l) => l.length), 1);
  const size = Math.min(lines.length === 1 ? 180 : 150, Math.floor(boxW / (longest * 0.52))); // Impact ≈ 0.5em/glyph
  const lineH = size * 0.98;
  const blockH = lineH * lines.length;

  const [x, anchor, yTop] =
    pos === "left" ? [48, "start", (H - blockH) / 2]
    : pos === "right" ? [W - 48, "end", (H - blockH) / 2]
    : pos === "top" ? [W / 2, "middle", 36]
    : [W / 2, "middle", H - blockH - 36];

  const grad =
    pos === "bottom" ? `x1="0" y1="0" x2="0" y2="1"`
    : pos === "top" ? `x1="0" y1="1" x2="0" y2="0"`
    : pos === "left" ? `x1="1" y1="0" x2="0" y2="0"`
    : `x1="0" y1="0" x2="1" y2="0"`;

  const tspans = lines
    .map((l, i) => `<tspan x="${x}" y="${(yTop as number) + lineH * (i + 1) - size * 0.12}">${esc(l)}</tspan>`)
    .join("");

  let badge = "";
  if (part) {
    const label = esc(part.toUpperCase());
    const bw = label.length * 30 + 48;
    const c = corners(pos).badge;
    const bx = c.endsWith("l") ? 36 : W - bw - 36;
    const by = c.startsWith("t") ? 32 : H - 110;
    badge = `<g transform="rotate(-4 ${bx + bw / 2} ${by + 37})">
      <rect x="${bx}" y="${by}" width="${bw}" height="74" rx="14" fill="${pal.badge}" stroke="#000" stroke-width="5"/>
      <text x="${bx + bw / 2}" y="${by + 56}" text-anchor="middle" font-family="${FONT}" font-size="54" fill="${pal.badgeText}">${label}</text>
    </g>`;
  }

  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>
      <linearGradient id="g" ${grad}><stop offset="0.4" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.85"/></linearGradient>
      <filter id="s" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="8" stdDeviation="6" flood-color="#000" flood-opacity="0.7"/></filter>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#g)"/>
    <text text-anchor="${anchor}" font-family="${FONT}" font-size="${size}" fill="${pal.fill}" stroke="${pal.stroke}"
      stroke-width="${Math.round(size / 11)}" paint-order="stroke" stroke-linejoin="round" filter="url(#s)">${tspans}</text>
    ${badge}
  </svg>`);
}

async function logoBuffer(game: string, info: GameInfo): Promise<Buffer | null> {
  try {
    return await fs.readFile(path.join(config.paths.logos, `${slugify(game)}.png`));
  } catch {
    /* no custom logo */
  }
  if (!info.logoUrl) return null;
  try {
    return await downloadToBuffer(info.logoUrl);
  } catch {
    return null;
  }
}

async function placeLogo(logo: Buffer, pos: TextPosition): Promise<OverlayOptions> {
  const img = await sharp(logo).resize({ width: 300, height: 170, fit: "inside" }).png().toBuffer();
  const m = await sharp(img).metadata();
  const c = corners(pos).logo;
  const top = c.startsWith("t") ? 28 : H - (m.height ?? 0) - 30;
  const left = c.endsWith("l") ? 32 : W - (m.width ?? 0) - 32;
  return { input: img, top, left };
}

/**
 * Art that is far from 16:9 (portrait / square Pinterest images) would lose the face with a cover-crop.
 * Instead: blurred, darkened copy as the backdrop + the full image at full height on the side opposite the text.
 */
async function fitArt(base: Buffer, textPos: TextPosition): Promise<Buffer> {
  const meta = await sharp(base).metadata();
  const ratio = (meta.width ?? 16) / (meta.height ?? 9);
  if (ratio >= 1.45) {
    return sharp(base).resize(W, H, { fit: "cover", position: sharp.strategy.attention }).toBuffer();
  }
  const backdrop = await sharp(base).resize(W, H, { fit: "cover" }).blur(28).modulate({ brightness: 0.6 }).toBuffer();
  const fg = await sharp(base).resize({ height: H, width: Math.round(W * 0.62), fit: "inside" }).toBuffer();
  const fgW = (await sharp(fg).metadata()).width ?? 0;
  const left = textPos === "right" ? 0 : textPos === "left" ? W - fgW : Math.round((W - fgW) / 2);
  return sharp(backdrop).composite([{ input: fg, top: 0, left }]).toBuffer();
}

/** Coloured glow outline behind a transparent cut-out. */
async function characterWithGlow(char: Buffer, glow: string): Promise<{ img: Buffer; w: number; h: number }> {
  const resized = await sharp(char)
    .ensureAlpha()
    .resize({ height: H - 40, width: Math.round(W * 0.55), fit: "inside" })
    .png()
    .toBuffer();
  const meta = await sharp(resized).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  const pad = 20;
  const alpha = await sharp(resized)
    .extractChannel(3)
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: 0 })
    .blur(9)
    .linear(4, 0)
    .toBuffer();
  const glowLayer = await sharp({ create: { width: w + pad * 2, height: h + pad * 2, channels: 3, background: glow } })
    .joinChannel(alpha)
    .png()
    .toBuffer();
  const img = await sharp(glowLayer).composite([{ input: resized, top: pad, left: pad }]).png().toBuffer();
  return { img, w: w + pad * 2, h: h + pad * 2 };
}

async function renderOne(
  base: Buffer,
  kind: "art" | "composite",
  text: string,
  opts: ThumbnailOptions,
  pal: Palette,
  logo: Buffer | null,
  character: Buffer | null,
): Promise<Buffer> {
  const resized =
    kind === "art" ? sharp(await fitArt(base, opts.textPosition)) : sharp(base).resize(W, H, { fit: "cover" });
  const bg =
    kind === "art"
      ? resized.modulate({ saturation: 1.15 }).linear(1.06, -6)
      : resized.modulate({ saturation: 1.25, brightness: 0.85 }).linear(1.1, -10);
  const bgBuf = await bg.jpeg({ quality: 95 }).toBuffer();

  const layers: OverlayOptions[] = [];
  let textPos = opts.textPosition;
  if (kind === "composite" && character) {
    const c = await characterWithGlow(character, pal.glow);
    layers.push({ input: c.img, top: Math.max(0, H - c.h + 20), left: Math.max(0, W - c.w) });
    if (textPos === "right" || textPos === "bottom") textPos = "left"; // keep text off the character
  }
  layers.push({ input: textSvg(text, textPos, pal, opts.part), top: 0, left: 0 });
  if (logo) layers.push(await placeLogo(logo, textPos));

  let quality = 90;
  let out = await sharp(bgBuf).composite(layers).jpeg({ quality, mozjpeg: true }).toBuffer();
  while (out.length > 1.9 * 1024 * 1024 && quality > 60) {
    quality -= 10;
    out = await sharp(out).jpeg({ quality, mozjpeg: true }).toBuffer();
  }
  return out;
}

export async function renderThumbnails(opts: ThumbnailOptions): Promise<string[]> {
  await fs.mkdir(opts.outDir, { recursive: true });
  const texts = opts.texts.length ? opts.texts : [opts.gameInfo.name];
  const logo = opts.addLogo ? await logoBuffer(opts.game, opts.gameInfo) : null;

  const sources: { base: Buffer; kind: "art" | "composite" }[] = [];
  if (opts.customBackground) {
    sources.push({ base: opts.customBackground, kind: opts.customCharacter ? "composite" : "art" });
  } else {
    if (opts.mode !== "composite") {
      for (const f of await pickLibraryImages(opts.game, opts.count)) sources.push({ base: await fs.readFile(f), kind: "art" });
    }
    if (opts.mode !== "art") {
      const bgs = [...opts.gameInfo.backgrounds].sort(() => Math.random() - 0.5);
      for (const url of bgs) {
        if (sources.length >= opts.count) break;
        try {
          sources.push({ base: await downloadToBuffer(url), kind: "composite" });
        } catch {
          /* try next */
        }
      }
    }
  }
  if (!sources.length) {
    throw new Error(`No images found for "${opts.game}". Add art to assets/library/${slugify(opts.game)}/ or upload a background.`);
  }

  const files: string[] = [];
  for (let i = 0; i < opts.count; i++) {
    const src = sources[i % sources.length]!;
    let character: Buffer | null = null;
    if (src.kind === "composite") {
      character = opts.customCharacter ?? null;
      if (!character) {
        const p = await pickRandomCharacter();
        if (p) character = await fs.readFile(p);
      }
    }
    const buf = await renderOne(src.base, src.kind, texts[i % texts.length]!, opts, PALETTES[i % PALETTES.length]!, logo, character);
    const file = path.join(opts.outDir, `thumb-${i + 1}.jpg`);
    await fs.writeFile(file, buf);
    files.push(file);
  }
  return files;
}
