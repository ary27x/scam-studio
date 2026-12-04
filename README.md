# Scam Studio · EnfoldAI

**Turn a scam (or a story about one) into a reel, a carousel and a poster that people across India understand and forward, automatically, in Hindi, English, Tamil, Bengali, Telugu and Marathi.**

Built from scratch at the EnfoldAI Hackathon (JIIT Noida), Scam Studio track.

## What it does

```
Input (text · screenshot · call recording / voice note · news or advisory link)
  → read it: text as-is · image read by Gemini vision · audio transcribed locally with open-source Whisper · article extracted
  → remove personal details: phone numbers, UPI IDs/emails, account/card/Aadhaar/PAN/IFSC, people's names → links disabled (hxxp://fake-site[.]in)
  → analyse (Gemini 3.5 Flash, or Claude): scam type, hook, 2–4 warning signs, who it targets, what to do
  → write natively per language × audience (everyone · elderly · students & job-seekers · shopkeepers)
  → render with headless Chromium (correct Devanagari / Tamil / Bengali / Telugu shaping)
  → reel.mp4 + captions, carousel slides, phone poster + A4 print poster (PNG + PDF), alt text, WhatsApp share text
```

## Formats (all three work)

| Format | Output | Spec we enforce |
|---|---|---|
| **A. Reel** | `reel.mp4` (1080×1920, H.264 + AAC, ~0.5–1 MB) + `reel.srt` | 15–45 s, hook on screen from frame 1, voiceover in the chosen language, word-by-word captions that match the voiceover exactly, ends with one action: call 1930. Usually renders in about 30–60 s. |
| **B. Carousel** | `carousel/slide-N.png` (1080×1350) | 5–8 slides, one idea and ≤12 words per slide (checked in code; the model is asked again if a slide breaks the limit), ends on an official-help slide |
| **C. Poster** | `poster-phone.png` (1080×1920), `poster-A4.png` (300 dpi), `poster-A4.pdf` | Lands in 3 seconds: one headline, 3 signs with icons, a big 1930. Black/yellow/white, so it stays readable in black and white (`poster-bw-check.png` is the proof) |

Every output carries the **EnfoldAI** name. Nothing is edited by hand.

## Inputs (4 types)

1. **Text**: SMS/WhatsApp message, fake job offer, victim story, advisory text
2. **Image**: screenshot of SMS/WhatsApp, fake website, QR code, offer poster
3. **Audio**: call recording or voice note (upload or record in the browser), transcribed **locally** with Whisper, so no audio leaves the machine for transcription
4. **URL**: news article or police/RBI advisory

## Safety by design

- **Personal details removed automatically** (regex layer + AI name detection), before and after the AI step. A final audit re-scans every output string (`safetyAudit` in `manifest.json`).
- **Links disabled**: every non-official link is written as `hxxp://example[.]in`.
- **Input images are never reused in outputs.** Faces, scam QR codes and logos can't leak, because we recreate the message as a redacted text bubble instead.
- **No real logos, no real faces, no deepfakes**: visuals are typography and open-source Lucide icons only. Real companies are referred to generically ("your bank").
- **Explains warning signs, never how to run the scam** (enforced in the system prompt).
- **Advice only from official sources.** The help slide and reel end card are **hard-coded** (never AI-written): **1930**, **cybercrime.gov.in**, **Chakshu on sancharsaathi.gov.in**.

## Inclusive by design

- Native-language copywriting (not literal translation), with an audience switch for elderly / youth / shopkeepers / everyone
- Correct script rendering via Chromium + Noto fonts; fit-to-box auto-sizing so long Tamil/Telugu words never overflow
- Voiceover + captions on every reel; alt text for every poster and carousel (`alt-text.txt`)
- High contrast, readable in black and white, never relies on red vs green
- Small files that load on a cheap phone
- Use the WhatsApp and Instagram icons or the three-dot button for more sharing options on each reel, poster and carousel. The platform panels offer posting instructions, media downloads and caption copying. The device share menu hands off the files to an available app.

## How to run

Requirements: Node.js 20+ and a **free Google Gemini API key** (aistudio.google.com/apikey). An Anthropic Claude key works as an alternative.

```bash
npm install
npx playwright install chromium     # headless browser used for rendering
cp .env.example .env                # then put your GEMINI_API_KEY (or ANTHROPIC_API_KEY) in .env
```

> npm 11+ asks you to approve install scripts. Approve these: `npm install-scripts approve ffmpeg-static esbuild onnxruntime-node protobufjs`, then run `npm rebuild`.

**Web studio**

```bash
npm start            # open http://localhost:3000
```

**CLI** (batch / scripts)

```bash
npm run generate -- samples/inputs/01-digital-arrest-whatsapp.txt --lang hi,en
npm run generate -- samples/inputs/02-kyc-sms-screenshot.png --lang hi,en,ta --audience elderly
npm run generate -- samples/inputs/04-qr-scam-voice-note-hindi.mp3 --spoken hi --lang hi,en --audience shopkeepers
npm run generate -- https://example.com/news-article --lang en,bn
```

Options: `--lang en,hi,ta,bn,te,mr` · `--audience general|elderly|youth|shopkeepers` · `--formats reel,carousel,poster` · `--spoken hi` (language of audio input) · `--out dir`

The first audio input downloads the Whisper model (~250 MB) into `.cache/models`.

## Samples

See [`samples/`](samples/). Each folder holds the outputs for one input, with `manifest.json` (analysis, redaction counts, safety audit, file list), per-language `content.json`, `alt-text.txt` and `share.txt`.

## Scam Database (optional, Supabase)

When someone submits a **typed or pasted text report** in the web Studio, the phone numbers, websites, emails, UPI IDs and social handles in it are extracted and counted in a public, searchable **Scam Database** (`/database.html`, linked from the Studio header).

- **Only the scammer's identifiers are stored.** Strict patterns find the candidates. Each is swapped for a token like `[phone-1 hidden]` before the text reaches the AI, and the existing analysis call labels each token as the scammer's, the victim's or reporter's, an official one, or unclear. Only the scammer's are stored, so a victim's own UPI ID or a family member's number never gets published.
- **Normalized before storing:** phone numbers become 10 digits (`+91 98765-43210` → `9876543210`), websites become a lowercase domain (`http://www.Fake-Bank.in/login` → `fake-bank.in`), and emails and UPI IDs are lowercased. Official sites, government domains, big platforms and placeholder numbers are skipped.
- **Atomic counting:** one Postgres function (`record_scam_entities`) uses `INSERT … ON CONFLICT DO UPDATE`, so simultaneous reports never create duplicates or lose counts.
- **Never published:** report text, images, voice notes and articles. Screenshots, audio and links are not used for the database, because reading numbers from them can be wrong.
- **Never blocks the Studio:** if Supabase is down or not configured, the warning content is still produced. The CLI (used for `samples/`) never writes to the database.

Setup:
1. Create a Supabase project, open the SQL editor and run [`supabase/migrations/001_scam_entities.sql`](supabase/migrations/001_scam_entities.sql), then [`002_scam_entities_grants.sql`](supabase/migrations/002_scam_entities_grants.sql) (newer Supabase projects need explicit table permissions).
2. Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to `.env`. The key is used only by the server; the browser reads through `/api/scam-db`. Optionally set `SCAM_DB_MIN_REPORTS` to hide entities until several people have reported them.
3. Restart the server.

## Tech stack

TypeScript on Node · Express · Google Gemini (`gemini-3.5-flash`, falls back to `gemini-3.5-flash-lite`; free tier) or Claude (`claude-sonnet-5-5`) with zod-validated structured JSON output · Playwright/Chromium for all rendering · ffmpeg (`ffmpeg-static`) for video · Microsoft Edge neural voices (`msedge-tts`) for voiceover · open-source Whisper (`@huggingface/transformers`, runs locally) for speech-to-text · Mozilla Readability for articles · Noto fonts · Lucide icons. Build plan: [`docs/PLAN.md`](docs/PLAN.md).

## Project layout

```
src/config.ts    languages, voices, audiences, hard-coded official help
src/safety.ts    redaction, link defanging, output audit
src/llm.ts       AI analysis + localized copy (Gemini or Claude), schemas, word-limit checks
src/ingest.ts    text / image / audio / URL inputs
src/render.ts    poster, carousel, reel (HTML → Chromium → PNG/PDF/MP4)
src/pipeline.ts  end-to-end orchestration + manifest
src/cli.ts       command line
src/server.ts    web API + static UI (public/index.html, public/database.html)
src/indicators.ts  Scam Database: extract + normalize phone/domain/email/UPI/social identifiers
src/scamdb.ts      Scam Database: Supabase writes (atomic RPC) and search/filter/sort reads
supabase/migrations/001_scam_entities.sql  table, indexes, RLS, record_scam_entities()
```

## Data

All sample inputs were written by our team for this hackathon (fictional people, numbers, banks and sites). No real people's messages, recordings or photos are used.
