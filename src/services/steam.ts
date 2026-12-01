/**
 * Game lookup via Steam's public store endpoints (no API key needed).
 * Gives us official background art, screenshots and the transparent game logo.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { config, slugify } from "../config.js";

export interface GameInfo {
  name: string;
  appId: number | null;
  genres: string[];
  shortDescription: string;
  backgrounds: string[]; // URLs, best first
  logoUrl: string | null;
}

const CDN = "https://cdn.akamai.steamstatic.com/steam/apps";

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { headers: { "Accept-Language": "en" }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function urlExists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(10_000) });
    return res.ok;
  } catch {
    return false;
  }
}

const ABBREVIATIONS: Record<string, string> = {
  gta: "Grand Theft Auto",
  cod: "Call of Duty",
  rdr: "Red Dead Redemption",
  rdr2: "Red Dead Redemption 2",
  cs: "Counter-Strike",
  cs2: "Counter-Strike 2",
  ac: "Assassin's Creed",
  botw: "Breath of the Wild",
  re: "Resident Evil",
  ds: "Dark Souls",
};

/** "GTA San Andreas" -> "Grand Theft Auto San Andreas" (Steam search needs full names). */
export function expandAbbreviations(q: string): string {
  return q
    .split(/\s+/)
    .map((w) => ABBREVIATIONS[w.toLowerCase()] ?? w)
    .join(" ");
}

export async function lookupGame(query: string): Promise<GameInfo> {
  const cacheFile = path.join(config.paths.cache, "steam", `${slugify(query)}.json`);
  try {
    return JSON.parse(await fs.readFile(cacheFile, "utf8")) as GameInfo;
  } catch {
    /* not cached */
  }

  const fallback: GameInfo = {
    name: query,
    appId: null,
    genres: [],
    shortDescription: "",
    backgrounds: [],
    logoUrl: null,
  };

  let hit: { id: number; name: string } | undefined;
  for (const term of [...new Set([expandAbbreviations(query), query])]) {
    const search = await getJson<{ items?: { id: number; name: string }[] }>(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=US`,
    );
    hit = search?.items?.[0];
    if (hit) break;
  }
  if (!hit) return fallback;

  type Details = Record<
    string,
    {
      success: boolean;
      data?: {
        name: string;
        short_description?: string;
        genres?: { description: string }[];
        screenshots?: { path_full: string }[];
      };
    }
  >;
  const details = await getJson<Details>(`https://store.steampowered.com/api/appdetails?appids=${hit.id}&l=english`);
  const data = details?.[String(hit.id)]?.data;

  const hero = `${CDN}/${hit.id}/library_hero.jpg`;
  const logo = `${CDN}/${hit.id}/logo.png`;
  const backgrounds = [
    ...((await urlExists(hero)) ? [hero] : []),
    ...(data?.screenshots?.map((s) => s.path_full.split("?")[0]!) ?? []),
  ];

  const info: GameInfo = {
    name: data?.name ?? hit.name,
    appId: hit.id,
    genres: data?.genres?.map((g) => g.description) ?? [],
    shortDescription: data?.short_description ?? "",
    backgrounds,
    logoUrl: (await urlExists(logo)) ? logo : null,
  };

  await fs.mkdir(path.dirname(cacheFile), { recursive: true });
  await fs.writeFile(cacheFile, JSON.stringify(info, null, 2));
  return info;
}

export async function downloadToBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  return Buffer.from(await res.arrayBuffer());
}
