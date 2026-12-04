// Web studio: upload/paste/record an input, pick languages, audience and formats, get shareable outputs.
import "dotenv/config";
import express, { type ErrorRequestHandler } from "express";
import multer from "multer";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { detectKind, type RawInput } from "./ingest.js";
import { InputAssessmentError, run, type Format } from "./pipeline.js";
import { LANGS, AUDIENCES, OFFICIAL_REPORTING, type LangCode, type Audience } from "./config.js";
import { listIndicators, scamDbEnabled } from "./scamdb.js";
import { ProgressTracker } from "./progress.js";
import { assistantReply, parseHistory } from "./assistant.js";

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const OUT = path.resolve("output");

interface Job {
  id: string;
  status: "running" | "done" | "error";
  log: string[];
  manifest?: any;
  error?: string;
  errorCode?: InputAssessmentError["code"];
  base: string;
  tracker: ProgressTracker;
}
const jobs = new Map<string, Job>();
let queue: Promise<unknown> = Promise.resolve(); // render one job at a time (CPU-heavy)

app.use(express.static(path.resolve("public")));
app.use("/output", express.static(OUT));

app.get("/api/options", (_req, res) => {
  res.json({
    langs: Object.values(LANGS).map((l) => ({ code: l.code, name: l.name, native: l.native })),
    audiences: Object.keys(AUDIENCES),
    reporting: OFFICIAL_REPORTING,
  });
});

app.post("/api/generate", upload.single("file"), (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, string>;
    let input: RawInput;
    if (req.file) {
      const kind = body.kind === "audio" || detectKind(req.file.originalname) === "audio" || req.file.mimetype.startsWith("audio") ? "audio" : detectKind(req.file.originalname);
      input =
        kind === "text" ? { kind: "text", text: req.file.buffer.toString("utf8") } : { kind, file: { buffer: req.file.buffer, name: req.file.originalname || "voice.webm", mime: req.file.mimetype } };
    } else if (body.url?.trim()) {
      input = { kind: "url", url: body.url.trim() };
    } else if (body.text?.trim()) {
      input = { kind: "text", text: body.text.trim() };
    } else {
      return res.status(400).json({ error: "Give a text, a URL, an image or an audio file." });
    }
    input.spokenLang = body.spoken || "hi";
    const langs = String(body.langs ?? "hi,en")
      .split(",")
      .filter((l) => Object.hasOwn(LANGS, l)) as LangCode[];
    const audience = (Object.hasOwn(AUDIENCES, body.audience) ? body.audience : "general") as Audience;
    const formats = String(body.formats ?? "poster,carousel,reel")
      .split(",")
      .filter((f) => ["poster", "carousel", "reel"].includes(f)) as Format[];
    if (!langs.length || !formats.length) return res.status(400).json({ error: "Pick at least one language and one format." });

    const id = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + "-" + randomUUID().slice(0, 6);
    const job: Job = { id, status: "running", log: ["Queued..."], base: `/output/web/${id}`, tracker: new ProgressTracker(langs, formats) };
    jobs.set(id, job);
    queue = queue.then(() =>
      run({ input, langs, audience, formats, outDir: path.join(OUT, "web", id), log: (m) => job.log.push(m), progress: (e) => job.tracker.apply(e), recordIndicators: true })
        .then((m) => {
          job.manifest = m;
          job.tracker.finish();
          job.status = "done";
        })
        .catch((error: unknown) => {
          if (error instanceof InputAssessmentError) {
            job.errorCode = error.code;
            job.error = error.message;
          } else {
            console.error(`Scam Studio job ${id} failed during generation.`);
            job.error = "The studio couldn't create your content. Try again in a moment.";
          }
          job.tracker.fail();
          job.status = "error";
        }),
    );
    res.json({ id });
  } catch {
    res.status(400).json({ error: "The studio couldn't read those details. Check your input and try again." });
  }
});

// Public Scam Database: only extracted identifiers and counts, never the reports' text.
app.get("/api/scam-db", async (req, res) => {
  if (!scamDbEnabled()) return res.status(503).json({ error: "The Scam Database isn't set up on this server yet." });
  try {
    const one = (v: unknown) => (typeof v === "string" ? v : undefined);
    res.json(await listIndicators({ q: one(req.query.q), type: one(req.query.type), sort: one(req.query.sort), page: Number(one(req.query.page)) || 0 }));
  } catch (error) {
    console.error(String((error as Error)?.message || error));
    res.status(502).json({ error: "The Scam Database couldn't be loaded. Try again in a moment." });
  }
});

// Website assistant (Gemini). The API key stays on the server; the browser only sends the visible conversation.
const chatHits = new Map<string, number[]>();
app.post("/api/chat", express.json({ limit: "64kb" }), async (req, res) => {
  const ip = req.ip || "local",
    now = Date.now();
  const hits = (chatHits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (hits.length >= 15) return res.status(429).json({ error: "You're sending messages quickly. Wait a few seconds and try again." });
  hits.push(now);
  chatHits.set(ip, hits);
  if (chatHits.size > 5000) chatHits.clear();
  if (!process.env.GEMINI_API_KEY) return res.status(503).json({ error: "The assistant isn't set up on this server yet." });
  const turns = parseHistory(req.body);
  if (!turns) return res.status(400).json({ error: "Type a question and try again." });
  try {
    res.json({ reply: await assistantReply(turns) });
  } catch (error) {
    console.error(`Assistant: ${String((error as Error)?.message || error).slice(0, 300)}`);
    res.status(502).json({ error: "The assistant couldn't answer right now. Try again in a moment." });
  }
});

app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "This generation is no longer available. Submit your input again." });
  const { tracker, ...rest } = job;
  res.json({ ...rest, progress: tracker.snapshot() });
});

const handleUploadError: ErrorRequestHandler = (error, _req, res, next) => {
  if (!(error instanceof multer.MulterError)) return next(error);
  const tooLarge = error.code === "LIMIT_FILE_SIZE";
  res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? "Choose a file no larger than 25 MB." : "The studio couldn't accept that upload. Choose one file and try again." });
};
app.use(handleUploadError);

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Scam Studio running at http://localhost:${port}`));
