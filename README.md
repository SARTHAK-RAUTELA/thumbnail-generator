# thumbnail-generator — Gaming Thumbnail Studio

A local web app for gaming YouTubers. Give it a **game name** (or the **link to your last video / stream**) and it gives you:

- 5 SEO-optimised **titles** (with why each one works)
- a ready-to-paste **description**, **#hashtags** and **tags** (kept under YouTube's 500-char limit)
- a **pinned comment** and upload tips
- **1–6 downloadable thumbnails** (1280×720 JPG, < 2 MB) in your style: character art + game world + big text + PART/LIVE badge
- what's **trending** for that game right now

Everything is also saved to `output/<date>-<game>/` (`thumb-*.jpg`, `metadata.txt`, `metadata.json`).

## Setup

Requires Node 20+, plus `ffmpeg` and `yt-dlp` on PATH.

```bash
npm install
cp .env.example .env      # then fill in the keys
npm run dev               # → http://localhost:5173
```

| Key | Needed for | Where to get it |
|---|---|---|
| *(none)* | titles, descriptions, video analysis — by default the app runs the **Claude Code CLI** with your Claude Code login, so there is no API billing. Just be signed in to `claude`. | — |
| `ANTHROPIC_API_KEY` | optional: use the pay-per-use API instead of your Claude Code login (`CLAUDE_BACKEND=api`, or automatic when the key is set) | console.anthropic.com → API keys |
| `YOUTUBE_API_KEY` | real trending data: top videos of the last 7 days, views/hour, their tags (recommended, free) | Google Cloud Console → enable *YouTube Data API v3* → Credentials → API key |
| `PINTEREST_ACCESS_TOKEN` | importing art from **your own** Pinterest boards (optional) | developers.pinterest.com → create app → token with `boards:read`, `pins:read` |

Without a YouTube key, trends come from YouTube search-box suggestions plus Claude web search.

## How to use

### 1. Build your art library (where the character + game images come from)
Put full illustrations in `assets/library/<game-slug>/`, e.g. `assets/library/gta-san-andreas/*.jpg`.
Every generation picks **random images it hasn't used recently**, so uploads don't repeat.
The folder is matched loosely: "GTA San Andreas", "gta san andreas" → `gta-san-andreas`.

To fill it from Pinterest: save pins to a board, then use **Import art from your Pinterest board** at the bottom of the page
(board name or ID + game). It uses the official API, so only your own boards, not Pinterest search.

### 2. Generate
- **By game:** type the game, optional notes ("Big Smoke train mission, failed 3 times"), part number → *Generate everything*.
- **Continue from last video:** paste your last video's YouTube link (or a local file path like `D:\Videos\stream.mp4`).
  The app downloads only the **last ~3 minutes** + captions, Claude looks at how it ended, and the new titles/description
  pick up from the cliffhanger. The part number is guessed from the old title when possible.
- Don't like the thumbnails? Edit the text and press **🎲 New thumbnails** (no AI cost; picks new random art).

### Thumbnail styles
| Style | What it does |
|---|---|
| **Library art** | Your illustration, smart-cropped to 16:9 (portrait images get a blurred fill so faces are never cut), colour-boosted, + text + badge (+ logo) |
| **Game background + character** | Official game screenshot from Steam + a transparent PNG from `assets/characters/` with a glow outline |
| **Auto** | Library art if the game has any, otherwise Steam screenshots |

Custom logos: drop `assets/logos/<game-slug>.png` (otherwise the official Steam logo is used when "Add game logo" is ticked).

## API (if you want to script it)
| Endpoint | Body |
|---|---|
| `POST /api/generate` | multipart: `game`, `previousVideo`, `contentType` (video/stream/short), `part`, `notes`, `language`, `mode`, `textPosition`, `count`, `thumbnailText`, `badge`, `addLogo`, `useTrends`, files `background`, `character` |
| `POST /api/thumbnail` | same thumbnail fields + `texts` (`\|`-separated) |
| `GET /api/trending?game=…&days=7` | — |
| `POST /api/analyze-video` | JSON `{ input, game? }` |
| `POST /api/pinterest/import` | JSON `{ board, game }` |

## Project layout
```
src/server.ts             Express server + routes
src/services/claude.ts    Claude: SEO metadata, video-ending analysis (vision), web trend research
src/services/youtube.ts   Trending (YouTube Data API), search suggestions, video details
src/services/video.ts     yt-dlp / ffmpeg: grab the ending (frames + captions) of a video
src/services/steam.ts     Game info, screenshots, logo from Steam
src/services/library.ts   Art library, random no-repeat picking, Pinterest board import
src/services/thumbnail.ts sharp-based thumbnail renderer
public/                   The web UI
docs/YOUTUBE_SEO_GUIDE.md What the generator follows, and why
```

## A note on images
Art you download (Pinterest, wallpapers) belongs to its artists, and game logos/characters belong to the publishers.
Using them in thumbnails is common, but a copyright claim can still hit a thumbnail. Your own or AI-generated art is safest.
YouTube also age-restricts or removes thumbnails it considers sexually suggestive, which kills reach, so keep it attractive, not explicit.
More in [docs/YOUTUBE_SEO_GUIDE.md](docs/YOUTUBE_SEO_GUIDE.md).
