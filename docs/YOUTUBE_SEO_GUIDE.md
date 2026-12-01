# YouTube SEO & CTR guide for gaming channels

These are the rules the generator follows (see `SEO_SYSTEM` in `src/services/claude.ts`), plus what you do yourself in YouTube Studio.

## How YouTube decides who sees your video
1. **Click-through rate (CTR):** how often people who see the thumbnail + title click. The thumbnail does most of this work.
2. **Watch time / retention:** whether they stay. A misleading title or thumbnail gets clicks, but viewers leave quickly and the video gets pushed less.
3. **Satisfaction signals:** likes, comments, "Not interested", and whether viewers keep watching more videos afterwards.
4. **Relevance:** title, description, captions and tags tell YouTube *what* the video is, so it can match it to searches and to related videos.

Search traffic matters most for evergreen videos ("how to…", missions, guides). Browse and Suggested traffic matter most for series and streams, and those depend mainly on CTR and retention.

## Titles
- 40–70 characters. Mobile cuts off around 50–60, so put the **hook and the game name first**.
- Use the game name **the way people search it** (e.g. "GTA San Andreas", not "Grand Theft Auto: San Andreas – The Definitive Edition").
- One emotional trigger: stakes, a challenge, a number, a surprise, "I tried…", "finally", a time limit.
- 1–2 CAPS words at most, one emoji at most.
- Series: **"… (Part 6)"** at the end. Viewers looking for the next part find it, and the start of the title stays on the hook.
- Streams: say it's live and what happens, and keep the title searchable for the VOD afterwards. Rename the VOD after the stream if needed.

## Thumbnails
- **1280×720**, 16:9, JPG/PNG, under **2 MB** (the generator enforces this).
- **1–4 words** of huge text. It should *add* to the title, not repeat it (title = what happens, thumbnail = the emotion).
- A **face with a clear emotion** + strong contrast + 2–3 saturated colours. It must still read at phone size (~160 px wide).
- Leave the **bottom-right corner** clear of key elements, because the video duration covers it.
- Use **Test & Compare** in YouTube Studio: upload up to 3 thumbnails and YouTube picks the one with the most watch time. Generate 3 variants here and test them.
- Policy: YouTube **age-restricts or removes** thumbnails that are sexually suggestive or misleading. Age-restricted videos lose most of their reach. Keep character art attractive, not explicit.

## Description
- The first ~150 characters show in search and above "…more". Restate the hook with the main keyword.
- Then 2–3 short paragraphs that naturally include the main keyword and 2–4 related phrases. Don't stuff keywords.
- Add a "previous part / next part / playlist" link. This is huge for series watch time.
- **Chapters:** add timestamps starting at `00:00`, at least 3 chapters, each ≥ 10 s. They show in search and as "key moments". The generator leaves a placeholder because only you know the timestamps.

## Hashtags
- 3–8 is ideal. **The first 3 appear above the title.**
- **More than 15 hashtags makes YouTube ignore all of them.**
- Put the game first: `#GTASanAndreas #GTA #Gaming`.

## Tags
- Minor ranking factor, but useful for misspellings and abbreviations ("gta sa", "san andreas", "gta san andres").
- 500-character limit (multi-word tags count their quotes). The generator trims to fit.
- Order: exact keyword → game name variants → long-tail search phrases (taken from YouTube autocomplete) → broad genre.

## Upload habits that help
- Upload series parts **on a consistent schedule**. Returning viewers are the strongest signal.
- Put every part in a **playlist** (playlist titles are searchable too) and add **end screens** pointing to the next part.
- Pin the generated comment: a question gets replies, and replies are engagement.
- Check **Analytics → Reach** after 24–48 h. If CTR is below ~4% with lots of impressions, swap the thumbnail (re-roll here).
- Shorts cut from a stream's best moment, with a link to the full video, are the cheapest way to get new viewers.

## Images & rights
- Art saved from Pinterest or wallpaper sites belongs to its artists. Game logos and characters belong to the publishers.
  Gaming thumbnails use them all the time, but a copyright claim can still remove a thumbnail. Your own, commissioned or AI-generated art is safest.
- Only import from **your own** Pinterest boards (official API). Scraping Pinterest search breaks its terms and can get your account banned.
