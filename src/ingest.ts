// Turn any input (text, image, audio/voice note, URL) into something the analyzer can read.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { JSDOM } from "jsdom";
import { Readability } from "@mozilla/readability";
import wavefile from "wavefile";
import { runFfmpeg } from "./ffmpeg.js";

export type InputKind = "text" | "image" | "audio" | "url";
export interface RawInput {
  kind: InputKind;
  text?: string;
  url?: string;
  file?: { buffer: Buffer; name: string; mime?: string };
  spokenLang?: string; // for audio: hi, en, ta, bn, te, mr
}
const WHISPER_LANG: Record<string, string> = { hi: "hindi", en: "english", ta: "tamil", bn: "bengali", te: "telugu", mr: "marathi" };
export interface Normalized {
  kind: InputKind;
  sourceNote: string;
  text?: string;
  image?: { mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; base64: string };
}

const IMG_EXT: Record<string, "image/png" | "image/jpeg" | "image/webp" | "image/gif"> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
};
const AUDIO_EXT = [".mp3", ".wav", ".m4a", ".ogg", ".opus", ".webm", ".aac", ".flac", ".mp4"];

export function detectKind(fileName: string): InputKind {
  const ext = path.extname(fileName).toLowerCase();
  if (IMG_EXT[ext]) return "image";
  if (AUDIO_EXT.includes(ext)) return "audio";
  return "text";
}

export async function fromFile(p: string): Promise<RawInput> {
  const buffer = await readFile(p);
  const kind = detectKind(p);
  if (kind === "text") {
    const text = buffer.toString("utf8").trim();
    if (/^https?:\/\/\S+$/.test(text)) return { kind: "url", url: text };
    return { kind, text };
  }
  return { kind, file: { buffer, name: path.basename(p) } };
}

export async function normalize(inp: RawInput, log: (m: string) => void = () => {}): Promise<Normalized> {
  switch (inp.kind) {
    case "text":
      return { kind: "text", sourceNote: "text (SMS/WhatsApp message, offer, story, or advisory)", text: inp.text ?? "" };
    case "image": {
      const ext = path.extname(inp.file!.name).toLowerCase();
      const mediaType = IMG_EXT[ext] ?? "image/png";
      return { kind: "image", sourceNote: "image (screenshot of SMS/WhatsApp, fake website, QR code, or offer)", image: { mediaType, base64: inp.file!.buffer.toString("base64") } };
    }
    case "audio": {
      log("Transcribing audio locally with Whisper (first run downloads the model)...");
      const text = await transcribe(inp.file!.buffer, inp.file!.name, WHISPER_LANG[inp.spokenLang ?? "hi"] ?? "hindi");
      log(`Transcript: ${text.slice(0, 120)}...`);
      return { kind: "audio", sourceNote: "transcript of a phone call recording or voice note (may be Hindi/English/Hinglish)", text };
    }
    case "url": {
      log(`Fetching article ${inp.url}`);
      const text = await fetchArticle(inp.url!);
      return { kind: "url", sourceNote: "news article or official advisory", text };
    }
  }
}

async function fetchArticle(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (ScamStudio awareness bot)" } });
  if (!res.ok) throw new Error(`Could not fetch ${url}: HTTP ${res.status}`);
  const html = await res.text();
  const dom = new JSDOM(html, { url });
  const art = new Readability(dom.window.document).parse();
  const text = `${art?.title ?? ""}\n\n${art?.textContent ?? dom.window.document.body.textContent ?? ""}`.replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  return text.slice(0, 15000);
}

// Local open-source Whisper (no API key) via transformers.js.
let asr: any = null;
async function transcribe(buf: Buffer, name: string, language: string): Promise<string> {
  const dir = path.join(tmpdir(), "scam-studio-" + randomUUID());
  await mkdir(dir, { recursive: true });
  const src = path.join(dir, "in" + (path.extname(name) || ".bin"));
  const wav = path.join(dir, "in.wav");
  await writeFile(src, buf);
  await runFfmpeg(["-y", "-i", src, "-ac", "1", "-ar", "16000", "-f", "wav", wav]);
  const wf = new wavefile.WaveFile(await readFile(wav));
  wf.toBitDepth("32f");
  let samples = wf.getSamples() as unknown as Float64Array | Float64Array[];
  if (Array.isArray(samples)) samples = samples[0];
  const audio = Float32Array.from(samples as Float64Array);
  if (!asr) {
    const { pipeline, env } = await import("@huggingface/transformers");
    env.cacheDir = path.resolve(".cache/models");
    asr = await pipeline("automatic-speech-recognition", process.env.WHISPER_MODEL || "onnx-community/whisper-small", { dtype: "q8" } as any);
  }
  const out = await asr(audio, { chunk_length_s: 20, stride_length_s: 4, task: "transcribe", language, no_repeat_ngram_size: 4, repetition_penalty: 1.15, num_beams: 1 });
  return (Array.isArray(out) ? out.map((o: any) => o.text).join(" ") : out.text).trim();
}
