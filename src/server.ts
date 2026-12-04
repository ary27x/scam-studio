// Web studio: upload/paste/record an input, pick languages, audience and formats, get shareable outputs.
import "dotenv/config";
import express from "express";
import multer from "multer";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { detectKind, type RawInput } from "./ingest.js";
import { run, type Format } from "./pipeline.js";
import { LANGS, AUDIENCES, type LangCode, type Audience } from "./config.js";

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const OUT = path.resolve("output");

interface Job { id: string; status: "running" | "done" | "error"; log: string[]; manifest?: any; error?: string; base: string }
const jobs = new Map<string, Job>();
let queue: Promise<unknown> = Promise.resolve(); // render one job at a time (CPU-heavy)

app.use(express.static(path.resolve("public")));
app.use("/output", express.static(OUT));

app.get("/api/options", (_req, res) => {
  res.json({
    langs: Object.values(LANGS).map((l) => ({ code: l.code, name: l.name, native: l.native })),
    audiences: Object.keys(AUDIENCES),
  });
});

app.post("/api/generate", upload.single("file"), (req, res) => {
  try {
    const body = req.body as Record<string, string>;
    let input: RawInput;
    if (req.file) {
      const kind = body.kind === "audio" || detectKind(req.file.originalname) === "audio" || req.file.mimetype.startsWith("audio") ? "audio" : detectKind(req.file.originalname);
      input = kind === "text" ? { kind: "text", text: req.file.buffer.toString("utf8") } : { kind, file: { buffer: req.file.buffer, name: req.file.originalname || "voice.webm", mime: req.file.mimetype } };
    } else if (body.url?.trim()) {
      input = { kind: "url", url: body.url.trim() };
    } else if (body.text?.trim()) {
      input = { kind: "text", text: body.text.trim() };
    } else {
      return res.status(400).json({ error: "Give a text, a URL, an image or an audio file." });
    }
    input.spokenLang = body.spoken || "hi";
    const langs = String(body.langs || "hi,en").split(",").filter((l) => l in LANGS) as LangCode[];
    const audience = (body.audience in AUDIENCES ? body.audience : "general") as Audience;
    const formats = String(body.formats || "poster,carousel,reel").split(",").filter((f) => ["poster", "carousel", "reel"].includes(f)) as Format[];
    if (!langs.length || !formats.length) return res.status(400).json({ error: "Pick at least one language and one format." });

    const id = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + "-" + randomUUID().slice(0, 6);
    const job: Job = { id, status: "running", log: ["Queued..."], base: `/output/web/${id}` };
    jobs.set(id, job);
    queue = queue.then(() =>
      run({ input, langs, audience, formats, outDir: path.join(OUT, "web", id), log: (m) => job.log.push(m) })
        .then((m) => { job.manifest = m; job.status = "done"; })
        .catch((e) => { job.error = String(e?.message || e); job.status = "error"; job.log.push("Error: " + job.error); }),
    );
    res.json({ id });
  } catch (e: any) {
    res.status(500).json({ error: String(e?.message || e) });
  }
});

app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "not found" });
  res.json(job);
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Scam Studio running at http://localhost:${port}`));
