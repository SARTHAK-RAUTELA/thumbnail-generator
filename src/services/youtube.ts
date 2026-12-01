/**
 * YouTube research helpers.
 *  - getAutocomplete: YouTube search-box suggestions (free, no key) = what people are actually typing.
 *  - getTrending:     YouTube Data API v3 - top recent videos for a game, with stats + tags (needs YOUTUBE_API_KEY).
 *  - getVideoDetails: title/description/tags/duration for one video (needs YOUTUBE_API_KEY).
 */
import { config } from "../config.js";

export interface TrendingVideo {
  id: string;
  title: string;
  channel: string;
  publishedAt: string;
  views: number;
  likes: number;
  comments: number;
  viewsPerHour: number;
  tags: string[];
  thumbnail: string;
  url: string;
}

export interface TrendReport {
  game: string;
  source: "youtube-api" | "none";
  windowDays: number;
  videos: TrendingVideo[];
  topTags: { tag: string; count: number }[];
  topTitleWords: { word: string; count: number }[];
  searchSuggestions: string[];
  medianViews: number;
}

export function parseVideoId(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.includes("youtu.be")) return u.pathname.slice(1, 12) || null;
    const v = u.searchParams.get("v");
    if (v) return v;
    const m = u.pathname.match(/\/(?:live|shorts|embed)\/([\w-]{11})/);
    return m?.[1] ?? null;
  } catch {
    return null;
  }
}

export async function getAutocomplete(query: string): Promise<string[]> {
  const seeds = [query, `${query} gameplay`, `${query} live`, `${query} how to`];
  const all = new Set<string>();
  await Promise.all(
    seeds.map(async (q) => {
      try {
        const res = await fetch(
          `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(q)}`,
        );
        const data = (await res.json()) as [string, string[]];
        data[1]?.forEach((s) => all.add(s));
      } catch {
        /* suggestions are best-effort */
      }
    }),
  );
  return [...all].slice(0, 30);
}

async function yt<T>(endpoint: string, params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ ...params, key: config.youtubeApiKey });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${endpoint}?${qs}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`YouTube API ${endpoint} failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

interface ApiVideo {
  id: string;
  snippet: {
    title: string;
    description: string;
    channelTitle: string;
    publishedAt: string;
    tags?: string[];
    thumbnails: Record<string, { url: string }>;
  };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
  contentDetails?: { duration: string };
}

const STOP = new Set(
  "the a an and or of to in on for with is it this my i you me we at by from be are was vs new how all best".split(" "),
);

export async function getTrending(game: string, windowDays = 7): Promise<TrendReport> {
  const searchSuggestions = await getAutocomplete(game);
  const empty: TrendReport = {
    game,
    source: "none",
    windowDays,
    videos: [],
    topTags: [],
    topTitleWords: [],
    searchSuggestions,
    medianViews: 0,
  };
  if (!config.youtubeApiKey) return empty;

  const publishedAfter = new Date(Date.now() - windowDays * 86400_000).toISOString();
  const search = await yt<{ items: { id: { videoId: string } }[] }>("search", {
    part: "id",
    q: game,
    type: "video",
    order: "viewCount",
    publishedAfter,
    maxResults: "25",
  });
  const ids = search.items.map((i) => i.id.videoId).filter(Boolean);
  if (!ids.length) return { ...empty, source: "youtube-api" };

  const vids = await yt<{ items: ApiVideo[] }>("videos", {
    part: "snippet,statistics",
    id: ids.join(","),
  });

  const now = Date.now();
  const videos: TrendingVideo[] = vids.items.map((v) => {
    const views = Number(v.statistics?.viewCount ?? 0);
    const hours = Math.max(1, (now - Date.parse(v.snippet.publishedAt)) / 3600_000);
    return {
      id: v.id,
      title: v.snippet.title,
      channel: v.snippet.channelTitle,
      publishedAt: v.snippet.publishedAt,
      views,
      likes: Number(v.statistics?.likeCount ?? 0),
      comments: Number(v.statistics?.commentCount ?? 0),
      viewsPerHour: Math.round(views / hours),
      tags: v.snippet.tags ?? [],
      thumbnail: v.snippet.thumbnails.high?.url ?? v.snippet.thumbnails.default?.url ?? "",
      url: `https://www.youtube.com/watch?v=${v.id}`,
    };
  });
  videos.sort((a, b) => b.viewsPerHour - a.viewsPerHour);

  const tagCount = new Map<string, number>();
  const wordCount = new Map<string, number>();
  for (const v of videos) {
    for (const t of new Set(v.tags.map((t) => t.toLowerCase()))) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
    for (const w of new Set(v.title.toLowerCase().match(/[a-z0-9']{3,}/g) ?? [])) {
      if (!STOP.has(w)) wordCount.set(w, (wordCount.get(w) ?? 0) + 1);
    }
  }
  const top = (m: Map<string, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

  const sortedViews = videos.map((v) => v.views).sort((a, b) => a - b);
  return {
    game,
    source: "youtube-api",
    windowDays,
    videos,
    topTags: top(tagCount, 30).map(([tag, count]) => ({ tag, count })),
    topTitleWords: top(wordCount, 25).map(([word, count]) => ({ word, count })),
    searchSuggestions,
    medianViews: sortedViews[Math.floor(sortedViews.length / 2)] ?? 0,
  };
}

export interface VideoDetails {
  id: string;
  title: string;
  description: string;
  tags: string[];
  channel: string;
  publishedAt: string;
  durationSeconds: number;
  thumbnail: string;
}

function isoDurationToSeconds(iso: string): number {
  const m = iso.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  const n = (x?: string) => Number(x ?? 0);
  return n(m[1]) * 86400 + n(m[2]) * 3600 + n(m[3]) * 60 + n(m[4]);
}

export async function getVideoDetails(videoId: string): Promise<VideoDetails | null> {
  if (!config.youtubeApiKey) return null;
  const r = await yt<{ items: ApiVideo[] }>("videos", { part: "snippet,contentDetails", id: videoId });
  const v = r.items[0];
  if (!v) return null;
  return {
    id: v.id,
    title: v.snippet.title,
    description: v.snippet.description,
    tags: v.snippet.tags ?? [],
    channel: v.snippet.channelTitle,
    publishedAt: v.snippet.publishedAt,
    durationSeconds: isoDurationToSeconds(v.contentDetails?.duration ?? ""),
    thumbnail: v.snippet.thumbnails.maxres?.url ?? v.snippet.thumbnails.high?.url ?? "",
  };
}
