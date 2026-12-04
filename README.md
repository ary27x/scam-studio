# Scam Studio · EnfoldAI

Turn a suspicious SMS, screenshot, recording, or scam story into a warning someone can forward. Scam Studio generates captioned reels, swipeable carousels, and phone and print posters in **Hindi, English, Tamil, Bengali, Telugu, and Marathi**.

Built from scratch for the **EnfoldAI Hackathon at JIIT Noida**, Scam Studio track.

[Quick start](#quick-start) · [Sample outputs](#sample-outputs) · [How it works](#how-it-works) · [Tests and deployment](#tests-and-deployment)

## Sample outputs

<img src="samples/02-kyc-sms-screenshot/en/poster-phone.png" alt="Sample EnfoldAI poster about a fake KYC message, with three warning signs and official reporting guidance." width="240">

The checked-in samples use fictional scenarios. Open an export directly to see what the Studio generates.

| Scenario | Input | Example exports |
| --- | --- | --- |
| Digital arrest | WhatsApp text | [Hindi reel](samples/01-digital-arrest-whatsapp/hi/reel.mp4) · [English carousel](samples/01-digital-arrest-whatsapp/en/carousel/) |
| Fake bank KYC | SMS screenshot | [English phone poster](samples/02-kyc-sms-screenshot/en/poster-phone.png) · [Hindi A4 poster](samples/02-kyc-sms-screenshot/hi/poster-A4.pdf) |
| Part-time job and task scam | Written incident story | [English reel](samples/03-job-task-scam-story/en/reel.mp4) · [Bengali carousel](samples/03-job-task-scam-story/bn/carousel/) |
| UPI QR scam | Hindi voice note | [Hindi reel](samples/04-qr-scam-voice-note-hindi/hi/reel.mp4) · [Marathi phone poster](samples/04-qr-scam-voice-note-hindi/mr/poster-phone.png) |

Each [sample folder](samples/) includes a manifest with the analysis and file list. Language folders include generated copy, alt text, and a sharing caption.

## Quick start

Use **Node.js 26+**, **npm 11+**, and a Gemini or Anthropic API key. Gemini is required for the website assistant.

1. Clone the repo and install the locked dependencies and Chromium.

   ```bash
   git clone https://github.com/ary27x/scam-studio.git
   cd scam-studio
   npm ci
   npm run setup
   ```

2. Copy [`.env.example`](.env.example) to `.env`. On Windows PowerShell, use `Copy-Item .env.example .env`. On macOS or Linux, use `cp .env.example .env`. Set `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` in the copy. Gemini takes precedence if both are present. Keep provider keys in this Git-ignored file.
3. Run `npm start` and open [the local Studio](http://localhost:3000). Choose one input, an audience, and the languages and formats you want. Use `npm run dev` to watch for server-side changes during development.

On Linux, run `npx playwright install --with-deps chromium` if Chromium needs system packages. The first audio job downloads the Whisper model to `.cache/models`. Reel narration uses an online speech service.

| Setting | When it matters |
| --- | --- |
| `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` | Required for generation. The assistant uses Gemini and needs `GEMINI_API_KEY`. |
| `GEMINI_MODEL`, `CLAUDE_MODEL`, `WHISPER_MODEL` | Optional model overrides. Defaults are listed in [`.env.example`](.env.example). |
| `PORT` | Optional server port. Defaults to `3000`. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SCAM_DB_MIN_REPORTS` | Optional [Scam Database](#optional-scam-database) settings. |

If the page loads but a new feature still returns a 404, restart the Express server from the updated checkout. Run `npm ci` again if the lockfile changed. Restart the server after editing `.env` so the process loads the new settings.

## In the Studio

- **Input.** Paste an SMS, chat, or written story. Upload a screenshot or recording, record a voice note in the browser, or provide a public news article or advisory URL. Select the spoken language for audio input.
- **Audience.** Generate warnings for everyone, seniors, students and jobseekers, or shopkeepers. Each language gets its own copy, captions, and exports.
- **Progress.** Follow reading, analysis, writing, and rendering. The progress panel tracks completed stages and rendered reel frames. Technical details are available in an expandable log.
- **Sharing.** Use the WhatsApp, Instagram, or three-dot buttons on each output. The panels offer media downloads, caption copying, and file sharing through the device share menu when supported. You choose the destination and complete the post.
- **Reports.** Open **Prepare a cybercrime report** below the results. Review and edit the draft, confirm the reported caller ID, copy the text, and open the official reporting channel. Suspicious calls, SMS, and WhatsApp messages route to Chakshu. Confirmed financial loss highlights **Call 1930** and the National Cyber Crime Reporting Portal. The draft stays in the browser until you copy it, and you complete the submission yourself.
- **Assistant.** The chat widget answers questions about using the Studio and finding its features. It uses Gemini through the server, and its conversation resets on page reload.

| Format | Generated files |
| --- | --- |
| **Reel** | Vertical 1080 × 1920 MP4 with narration and on-screen captions, plus an SRT caption file |
| **Carousel** | 1080 × 1350 PNG slides with short warnings and an official-help end slide |
| **Poster** | 1080 × 1920 phone PNG, A4 PNG and PDF, and a grayscale preview |

## How it works

1. **Read the input.** The server reads pasted text, extracts article text with Mozilla Readability, or transcribes recordings locally with Whisper. Screenshot inputs are sent to the configured AI provider for image analysis.
2. **Analyze and localize.** The server redacts recognized identifiers from text and defangs recognized non-official links. Gemini or Claude returns Zod-validated analysis and format-specific copy for each selected language. Unclear reports get general safety advice instead of a definitive scam label. Carousel body copy is checked for length.
3. **Render and export.** Playwright runs Chromium to turn HTML and CSS templates into PNGs, PDFs, and reel frames. Noto fonts support Indic text shaping, Lucide supplies icons, Microsoft Edge TTS reads the reel script, and FFmpeg combines the frames and audio. The renderer uses its own visuals, so source screenshots stay out of the exports.

Outputs use fixed official-help details from the app configuration. `manifest.json` records redaction counts and per-language safety audit findings, including checks performed after rendering. Use fictional inputs or public advisories for demos and review the generated content before sharing.

## Optional Scam Database

The **Scam Database** is a public, searchable list of unverified community reports. When Supabase is configured, the web Studio can extract identifiers such as phone numbers, domains, email addresses, UPI IDs, and social handles from typed or pasted reports. It replaces candidates with tokens before AI analysis and records candidates the model attributes to a **suspected** scammer. A displayed caller ID can be spoofed, so an entry does not establish who was behind the scam.

The public list contains selected identifiers and report counts. The report draft, source messages and media stay out of that list. Screenshot, audio and URL inputs are excluded from database collection, and the CLI does not record reports. A database outage does not block warning generation.

1. Apply [the schema migration](supabase/migrations/001_scam_entities.sql), then [the service-role grants](supabase/migrations/002_scam_entities_grants.sql), to your Supabase project.
2. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the server’s environment. Set `SCAM_DB_MIN_REPORTS` if you want a minimum count for public visibility. The default is one report.
3. Restart the server and open [the local database page](http://localhost:3000/database.html). If the page opens but its API returns 404, confirm that the running process is using the latest checkout.

## CLI and API

Generate from the same pipeline without the browser.

```bash
npm run generate -- samples/inputs/02-kyc-sms-screenshot.png --lang hi,en --formats carousel,poster --audience elderly
npm run generate -- samples/inputs/04-qr-scam-voice-note-hindi.mp3 --spoken hi --lang hi --out output/upi-warning
```

| CLI option | Values |
| --- | --- |
| `--lang` | Comma-separated `en,hi,ta,bn,te,mr` |
| `--audience` | `general`, `elderly`, `youth`, `shopkeepers` |
| `--formats` | Comma-separated `reel,carousel,poster` |
| `--spoken` | Language code for audio transcription |
| `--out` | Output directory. Defaults to `output/<input-name>/`. |

The Express server exposes `GET /api/options`, `POST /api/generate`, `GET /api/jobs/:id`, `GET /api/scam-db`, and `POST /api/chat`. The web app polls the job endpoint for structured progress and the finished manifest.

## Tests and deployment

Run `npm run verify` for Biome lint and format checks, TypeScript, frontend validation, unit and API integration tests, Chromium rendering tests, and browser end-to-end tests. The automated suite uses fixtures and needs no provider keys. It does not run a full live AI and narration job.

[GitHub Actions](.github/workflows/ci-cd.yml) runs the checks, tests the browser flow, and builds and smoke-tests the [Docker image](Dockerfile). Pushes to `main` also publish the tested image to GHCR and trigger deployment when a `DEPLOY_HOOK_URL` secret is configured. Keep deploy-hook URLs and provider credentials in server or GitHub secret settings.

The web server runs generation jobs one at a time, keeps job status in memory, and serves generated files from `output/`. For a Docker deployment, use one app instance and mount `/app/output` if files should survive container replacement. The web output routes have no per-user access controls, so use demo inputs and restrict access before handling private reports on a hosted instance.

To build and run the image locally from the repository root:

```bash
docker build -t scam-studio .
docker run --rm --env-file .env -e PORT=3000 -p 127.0.0.1:3000:3000 -v scam-studio-output:/app/output scam-studio
```

## Project map

| Location | Responsibility |
| --- | --- |
| [`src/server.ts`](src/server.ts) · [`public/`](public/) | Express routes, Studio UI, assistant widget, sharing, and private report drafts |
| [`src/ingest.ts`](src/ingest.ts) · [`src/safety.ts`](src/safety.ts) · [`src/llm.ts`](src/llm.ts) | Input normalization, redaction, structured AI analysis, and localized copy |
| [`src/pipeline.ts`](src/pipeline.ts) · [`src/progress.ts`](src/progress.ts) · [`src/render.ts`](src/render.ts) | Generation orchestration, progress, and media rendering |
| [`src/assistant.ts`](src/assistant.ts) · [`src/config.ts`](src/config.ts) | Chat instructions, models, languages, and official reporting destinations |
| [`src/indicators.ts`](src/indicators.ts) · [`src/scamdb.ts`](src/scamdb.ts) | Indicator handling and the optional Supabase-backed database |
| [`test/`](test/) · [`docs/PLAN.md`](docs/PLAN.md) | Verification suite and the original build plan |
