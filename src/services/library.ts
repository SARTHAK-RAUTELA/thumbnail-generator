/**
 * Per-game image library (assets/library/<game-slug>/) + optional import from YOUR Pinterest boards
 * via the official Pinterest API v5 (needs PINTEREST_ACCESS_TOKEN with boards:read + pins:read).
 *
 * pickLibraryImages() picks random images, avoiding the ones used recently so every upload looks fresh.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { config, slugify } from "../config.js";

const IMG = /\.(jpe?g|png|webp)$/i;
const usageFile = () => path.join(config.paths.cache, "usage.json");

async function readUsage(): Promise<Record<string, string[]>> {
  try {
    return JSON.parse(await fs.readFile(usageFile(), "utf8"));
  } catch {
    return {};
  }
}

async function writeUsage(u: Record<string, string[]>) {
  await fs.mkdir(path.dirname(usageFile()), { recursive: true });
  await fs.writeFile(usageFile(), JSON.stringify(u, null, 2));
}

/** Library folder for a game: exact slug, or a folder whose slug contains / is contained in the game slug. */
export async function libraryDirFor(game: string): Promise<string | null> {
  const slug = slugify(game);
  let dirs: string[] = [];
  try {
    dirs = (await fs.readdir(config.paths.library, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return null;
  }
  const match = dirs.find((d) => d === slug) ?? dirs.find((d) => slug.includes(d) || d.includes(slug));
  return match ? path.join(config.paths.library, match) : null;
}

export async function listLibrary(game: string): Promise<string[]> {
  const dir = await libraryDirFor(game);
  if (!dir) return [];
  return (await fs.readdir(dir)).filter((f) => IMG.test(f)).map((f) => path.join(dir, f));
}

export async function listAllLibraries(): Promise<{ game: string; count: number }[]> {
  try {
    const dirs = (await fs.readdir(config.paths.library, { withFileTypes: true })).filter((d) => d.isDirectory());
    return Promise.all(
      dirs.map(async (d) => ({
        game: d.name,
        count: (await fs.readdir(path.join(config.paths.library, d.name))).filter((f) => IMG.test(f)).length,
      })),
    );
  } catch {
    return [];
  }
}

/** Random pick that avoids recently used images (remembers ~70% of the library). */
export async function pickLibraryImages(game: string, n: number): Promise<string[]> {
  const files = await listLibrary(game);
  if (!files.length) return [];
  const key = slugify(game);
  const usage = await readUsage();
  const recent = new Set(usage[key] ?? []);
  const fresh = files.filter((f) => !recent.has(path.basename(f)));
  const pool = (fresh.length >= n ? fresh : files).sort(() => Math.random() - 0.5);
  const picked = pool.slice(0, n);

  const memory = Math.max(1, Math.floor(files.length * 0.7));
  usage[key] = [...picked.map((p) => path.basename(p)), ...(usage[key] ?? [])].slice(0, memory);
  await writeUsage(usage);
  return picked;
}

export async function pickRandomCharacter(): Promise<string | null> {
  try {
    const files = (await fs.readdir(config.paths.characters)).filter((f) => /\.(png|webp)$/i.test(f));
    if (!files.length) return null;
    return path.join(config.paths.characters, files[Math.floor(Math.random() * files.length)]!);
  } catch {
    return null;
  }
}

// ---------------- Pinterest (official API, your own boards only) ----------------

interface PinterestBoard {
  id: string;
  name: string;
}
interface PinterestPin {
  id: string;
  media?: { images?: Record<string, { url: string }> };
}

async function pinterest<T>(endpoint: string): Promise<T> {
  if (!config.pinterestToken) throw new Error("Set PINTEREST_ACCESS_TOKEN in .env to import from Pinterest.");
  const res = await fetch(`https://api.pinterest.com/v5/${endpoint}`, {
    headers: { Authorization: `Bearer ${config.pinterestToken}` },
  });
  if (!res.ok) throw new Error(`Pinterest API ${endpoint} failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export async function listPinterestBoards(): Promise<PinterestBoard[]> {
  const boards: PinterestBoard[] = [];
  let bookmark: string | null = null;
  do {
    const page: { items: PinterestBoard[]; bookmark: string | null } = await pinterest(
      `boards?page_size=100${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ""}`,
    );
    boards.push(...page.items.map((b) => ({ id: b.id, name: b.name })));
    bookmark = page.bookmark;
  } while (bookmark);
  return boards;
}

/** Download every image pin of one of your boards (by id or name) into assets/library/<game-slug>/. */
export async function importPinterestBoard(board: string, game: string): Promise<{ added: number; skipped: number }> {
  let boardId = board.trim();
  if (!/^\d+$/.test(boardId)) {
    const found = (await listPinterestBoards()).find((b) => b.name.toLowerCase() === boardId.toLowerCase());
    if (!found) throw new Error(`No Pinterest board named "${board}" on your account.`);
    boardId = found.id;
  }

  const dir = (await libraryDirFor(game)) ?? path.join(config.paths.library, slugify(game));
  await fs.mkdir(dir, { recursive: true });
  const existing = new Set(await fs.readdir(dir));

  let added = 0;
  let skipped = 0;
  let bookmark: string | null = null;
  do {
    const page: { items: PinterestPin[]; bookmark: string | null } = await pinterest(
      `boards/${boardId}/pins?page_size=100${bookmark ? `&bookmark=${encodeURIComponent(bookmark)}` : ""}`,
    );
    for (const pin of page.items) {
      const imgs = pin.media?.images;
      const best = imgs?.["originals"] ?? imgs?.["1200x"] ?? imgs?.["600x"];
      const name = `pin-${pin.id}.jpg`;
      if (!best || existing.has(name)) {
        skipped++;
        continue;
      }
      const res = await fetch(best.url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) {
        skipped++;
        continue;
      }
      await fs.writeFile(path.join(dir, name), Buffer.from(await res.arrayBuffer()));
      added++;
    }
    bookmark = page.bookmark;
  } while (bookmark);
  return { added, skipped };
}
