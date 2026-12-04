# Scam Studio: Build Plan (EnfoldAI Hackathon, JIIT Noida)

## Context
The brief (https://enfold.ai/hackathon/scam-studio) asks for a studio that turns a scam, or a story about one, into shareable warning content for India: a **reel**, a **carousel** and a **poster**. The studio has to take at least 3 input types, at least one of them image or audio, and output in **Hindi and English** with correct script rendering. Teams build it on the day between **8:30 am and 2:30 pm**, and they may not reuse code written earlier. Judges score the repo, README and `samples/` folder as submitted. There is no demo.

The repo (`C:\Users\acer\Desktop\scam-studio`) is empty apart from `.git`. **Write no application code before the event:** the rules say "Strictly no existing projects" and "Everything must be built today". Before the day you can only prepare accounts, keys, knowledge and this plan.

### Scoring we design for
| Criterion | Pts | What earns it |
|---|---|---|
| Accurate | 25 | Correct scam type, 2–4 real warning signs, advice only from 1930 / cybercrime.gov.in / Sanchar Saathi Chakshu |
| Inclusive | 25 | Correct Devanagari/Tamil rendering, natural language, captions, contrast, alt text, B/W-readable |
| Shareable | 20 | Hook in the first 2 seconds, strong design, would-forward-to-family quality |
| Automated | 15 | Input to finished file with no manual edits |
| Safe | 15 | PII redacted, links defanged, QR codes blurred, no real logos or faces |
| Bonus | +40 | Third format, more languages, audience variants, voice-note input, one-tap share |

**Strategy:** ship all 3 formats and support text, image, audio and URL inputs. Hindi, English and Tamil each add bonus points, and audience variants come almost free from the LLM.

---

## Tech stack decisions (with reasons)

> **Updated on the day (12:10, about 2h20m left).** These changes replace the rows below where they conflict:
> - **Runtime:** TypeScript on Node (v26 installed), run with `tsx`. A plain **Express 5** server serves a static HTML UI (`public/index.html`), replacing Next.js. It has fewer moving parts and no bundler.
> - **Reel:** **Playwright frame capture + ffmpeg (`ffmpeg-static`)**, replacing Remotion. One HTML reel page exposes `seek(t)`; each frame is screenshotted and piped to ffmpeg. It uses the same Chromium text shaping as the poster and carousel, so there is no second browser download and no React bundle.
> - **Speech-to-text:** **open-source Whisper running locally** (`onnx-community/whisper-small`, q8) via `@huggingface/transformers`. There is no OpenAI/Sarvam key or account; the model downloads once to `.cache/models`. Audio is converted to 16 kHz mono WAV with ffmpeg and decoded with `wavefile`.
> - **Text-to-speech:** **Microsoft Edge neural voices via `msedge-tts`** (no key). Voices: en-IN-NeerjaNeural, hi-IN-SwaraNeural, ta-IN-PallaviNeural, bn-IN-TanishaaNeural, te-IN-ShrutiNeural, mr-IN-AarohiNeural. Tested with Hindi; it works.
> - **LLM:** Claude (`claude-sonnet-5-5`, override with `CLAUDE_MODEL`) through `@anthropic-ai/sdk`, with forced tool use. The tool schema is generated from **zod v4** (`z.toJSONSchema`), and an invalid result is retried up to 3 times with the validation errors (e.g. >12 words per slide). This is the **only key needed: `ANTHROPIC_API_KEY`**, and the user creates it themselves.
> - **Languages:** en, hi, ta, bn, te, mr (Hindi and Marathi share Devanagari), with fonts from `@fontsource/noto-sans*` packages. Icons come from `lucide-static` SVGs.
> - **Inputs:** text, image (Claude vision), audio/voice note (local Whisper), URL (`@mozilla/readability` + `jsdom`).
> - **Hosting:** none; local only.
> - **npm install-scripts:** approved for ffmpeg-static, esbuild, onnxruntime-node and protobufjs. Left unapproved for msedge-tts, whose script only enforces pnpm.

| Layer | Choice | Why |
|---|---|---|
| Language/runtime | **TypeScript + Node 20, one Next.js app** | Remotion (the reel renderer) is React/Node, so one runtime covers the UI, the API and all rendering. Teams lose time in 6-hour builds running two runtimes side by side. |
| Text rendering (all formats) | **HTML/CSS rendered by headless Chromium** | **This is the biggest risk-killer.** Chromium uses HarfBuzz shaping, so Devanagari conjuncts and Tamil render correctly. PIL/MoviePy/Satori/canvas text often break conjuncts, and broken letters fail the output outright. |
| Fonts | **Noto Sans + Noto Sans Devanagari + Noto Sans Tamil** (bundled locally as files, not from a CDN) | They are free (OFL), have full script coverage and render the same at render time with no network. |
| Reel | **Remotion** (`@remotion/renderer`, 1080×1920, 30fps) | Builds the video as React components: animated text, captions, scene timing. It bundles ffmpeg, renders MP4 locally, and finishes in under 3 minutes for 30 seconds of video. Free licence for individuals and small teams. |
| Poster + carousel | **Playwright (Chromium)** screenshots HTML templates to PNG; `page.pdf()` for the A4 print | Uses the same templates and fonts as the reel. Gives exact phone (1080×1920 / 1080×1350) and A4 sizes. A grayscale CSS filter pass lets us check B/W readability. |
| LLM (analysis + copywriting) | **Claude** (`claude-sonnet-5-5` by default, `claude-opus-5-5` for hard inputs) via tool use / structured JSON output, validated with **zod** | Strong vision handles screenshot inputs (OCR plus understanding in one call). It writes native Hindi/Tamil well, and structured output makes "2–4 warning signs, ≤12 words/slide" checkable in code. |
| Speech-to-text (audio/voice-note input) | **Sarvam AI (Saarika)** or **OpenAI Whisper**; pick whichever key you have | Claude does not take audio input. Sarvam handles Hinglish and Indian accents best. Whisper is the safe fallback. |
| Text-to-speech (voiceover) | **Azure Speech** (hi-IN-SwaraNeural, en-IN-NeerjaNeural, ta-IN-PallaviNeural) or **Sarvam Bulbul**; `edge-tts` as a no-key fallback | Natural Indian voices in all three languages. We generate **one audio clip per scene**, so captions sync to scene durations without word-level alignment. |
| Article/URL input | `fetch` + `@mozilla/readability` + `jsdom` | Extracts the article text from news and advisory pages. |
| Redaction | Regex layer (phones, UPI `x@bank`, account/card/Aadhaar numbers, URLs → `hxxp://fake-sbi[.]in`, emails) **plus** an LLM pass for names | Deterministic rules catch the patterns we can describe, and the LLM catches names. We run both before analysis, so PII never reaches the generated copy. |
| Visuals | Typographic layouts + open-source SVG icons (Lucide/Tabler) + recreated mock message bubbles drawn in HTML | We **never place the user's screenshot in an output**. Faces, QR codes and logos are then never shown. No AI image generation, because it risks faces, logos and deepfake penalties. Icons also render the same in every format. |
| UI | Next.js page with input tabs, language/audience/format selectors, result gallery, **Web Share API + WhatsApp share link** | Gives one-tap sharing for the bonus. |
| CLI | `npm run generate -- --input <file> --lang hi,en` | Batch-builds `samples/` and backs up the README's "how to run" if the UI breaks. |
| Hosting | **Local only** (optional: Docker on Railway/Render if time is left) | Hosting is optional and there is no demo. Serverless platforms (Vercel) cannot run Remotion and Chromium easily. |

---

## Architecture (pipeline)

```
Input (text | image | audio | URL)
  → normalize: text as-is · image→Claude vision OCR+describe · audio→STT · URL→Readability
  → redact: regex + LLM name scrub → defang links
  → analyze (Claude, zod schema):
       { scamType, hook, warningSigns[2..4], targets, whatToDo, severity }
  → official-help block (HARD-CODED, never LLM-written): 1930 · cybercrime.gov.in · Chakshu @ sancharsaathi.gov.in
  → localize per language × audience (Claude writes natively, not word-for-word translation)
       reelScript{scenes[]}, carousel{slides[5..8], ≤12 words each}, poster{headline, 3 signs, action}
  → validators: word counts, slide count, PII regex re-scan, help block present, "EnfoldAI" present
  → render: poster PNG (phone) + PDF (A4) · carousel PNGs + PDF · reel = TTS per scene → Remotion MP4 (+ .srt)
  → output/<runId>/<lang>/... + manifest.json (with alt text for every image)
```

### Actual repo layout (as built)
```
src/config.ts      languages, voices, audiences, hard-coded official help, icon map, brand
src/safety.ts      regex redaction, link defanging, output audit
src/llm.ts         Claude analyze() + localize(), zod schemas, word-limit validation + retries
src/ingest.ts      text / image / audio (local Whisper) / URL normalization
src/ffmpeg.ts      ffmpeg runner + duration probe
src/render.ts      HTML templates + Playwright PNG/PDF + reel frame capture → MP4/SRT
src/pipeline.ts    orchestrates input → outputs + manifest.json
src/cli.ts         npm run generate -- <input> --lang hi,en --audience general
src/server.ts      Express API (/api/generate, /api/jobs/:id) + static UI
public/index.html  upload/record/paste UI, results gallery, one-tap share
samples/           inputs + generated outputs
```

### Originally proposed repo layout (superseded)
```
app/                 Next.js UI + API routes (/api/generate, /api/status)
lib/ingest/          text.ts, image.ts, audio.ts, url.ts
lib/safety/          redact.ts, defang.ts, validators.ts
lib/llm/             analyze.ts, localize.ts, schemas.ts (zod)
lib/content/         officialHelp.ts (hard-coded per language), brand.ts
render/templates/    poster.tsx, slide.tsx (HTML+CSS, shared design tokens)
render/reel/         Remotion compositions (Hook, Sign, Action, Outro scenes)
render/run.ts        Playwright + Remotion orchestration
scripts/generate.ts  CLI batch runner
public/fonts/        Noto fonts
samples/             inputs/ + outputs per input (≥3 inputs, required)
README.md
```

---

## Build order on the day (8:30 am → 2:30 pm)

Commit and push **at least every 30 min**. Only the last commit before 2:30 counts.

| Time | Phase | Done when |
|---|---|---|
| 8:30–8:50 | **0. Scaffold**: create public GitHub repo, give `developer@enfold.ai` write access, Next.js + TS, fonts, `.env.example`, README skeleton, first push | The app runs and the repo is shared |
| 8:50–9:50 | **1. Brain**: zod schemas, redact/defang, `analyze()` + `localize()` for **text input**, hard-coded official-help block, CLI prints JSON | 3 hand-written text inputs give correct JSON in hi + en |
| 9:50–10:50 | **2. Poster + Carousel** (two formats = minimum met): HTML templates, Playwright to PNG/PDF, grayscale check, EnfoldAI wordmark, alt text | Hindi poster and carousel render with perfect Devanagari. **Commit the first samples now (insurance)** |
| 10:50–12:10 | **3. Reel**: per-scene TTS, Remotion composition (hook ≤2s, captions, end card with 1930), MP4 render | 15–45s 9:16 MP4 in under 3 min, in hi and en |
| 12:10–12:50 | **4. More inputs**: image (Claude vision), audio/voice note (STT), URL/article | 4 input types work through the CLI |
| 12:50–1:40 | **5. UI + bonuses**: upload/record UI, format/language/audience selectors, result gallery, one-tap share; add **Tamil**; audience variants (elderly / students / shopkeepers) | End-to-end in the browser |
| 1:40–2:15 | **6. Samples + README + safety audit**: run the CLI on ≥3 inputs (e.g. digital arrest SMS screenshot, KYC-update voice note, RBI advisory article), check no PII/live links in outputs, write README (what, formats, how to run, safety design) | `samples/` complete, README final |
| 2:15–2:25 | **7. Freeze**: final commit + push, submit Google Form | Submitted before 2:30 |

**Compressed schedule (we started building at 12:10):**

| Time | Work |
|---|---|
| 12:10–12:40 | Config, safety, LLM, ingest |
| 12:40–1:15 | Poster, carousel and reel renderer |
| 1:15–1:35 | Pipeline, CLI, first samples, first push |
| 1:35–2:00 | Server and UI |
| 2:00–2:20 | Samples, README, audit |
| 2:20 | Final push and submit form |

**Cut line if behind:** drop Tamil, then audience variants, then the UI (the CLI plus samples still meets all must-haves). Never cut the reel's captions or the Hindi rendering.

**If you are a team of 3–4:** A builds Phase 1 + 4 (brain and inputs), B builds Phase 2 (templates/design), C builds Phase 3 (reel/TTS), D builds Phase 5 + 6 (UI, samples, README). Agree on the zod schema in the first 20 minutes. That schema is the contract between everyone.

## Before the day (allowed: no project code)
- Get API keys and confirm credit: Anthropic, TTS (Azure/Sarvam), STT (Sarvam/OpenAI).
- Install Node 20, Git and VS Code. Run a throwaway Remotion "hello world" **outside this repo** to learn it, then delete it.
- Download the Noto fonts.
- Read the official advisories (1930, cybercrime.gov.in, Sanchar Saathi Chakshu) so you know the accurate advice text.
- Pick 3–4 scam topics for samples (digital arrest, KYC update, fake job/task, e-challan).

## Verification
- `npm run generate -- --input samples/inputs/<x> --lang hi,en,ta` for each sample: all files are produced with no errors.
- Open every PNG/MP4 and visually check Devanagari/Tamil conjuncts (e.g. "क्ष", "त्र", "श्री", "ஸ்ரீ").
- Validators pass: slide word counts ≤12, 5–8 slides, reel 15–45s, PII regex finds nothing in output text, help block and "EnfoldAI" present.
- Check the grayscale render of the poster. Print-preview the A4 PDF.
- Time one full reel from input to MP4: under 3 minutes.
- Fresh clone + README steps → app runs.

---

## Open questions
1. **Hackathon date:** is it a future date? All code must be written on that day, so we only prepare now.
2. **Team size and skills:** solo, or 2–4 people? Is everyone comfortable with TypeScript/React, or is Python stronger? (Python would push us to Playwright-Python + an ffmpeg frame pipeline instead of Remotion.)
3. **API access and budget:** which keys do you have (Anthropic, Azure/Google/Sarvam TTS, Whisper/Sarvam STT)? This decides the TTS/STT choice.
4. **Venue internet:** if it is unreliable, `edge-tts` and API calls are a risk. Do we need an offline fallback (e.g. local Whisper)?
5. **Sample inputs:** can they be written before the day (they are data, not code), or must they be made on the day too? Ask the organizers.
6. **Branding:** is "EnfoldAI" a text wordmark only, or will they give a logo file? We plan text only.
7. **EnfoldAI app sign-in:** the page mentions signing in with your registered mobile number. Is that needed to get the Google Form link?
8. **Hosted link:** worth the time, or skip? We plan to skip unless there is spare time.
