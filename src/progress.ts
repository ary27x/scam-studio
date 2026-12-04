// Structured generation progress for the Studio UI.
// The plan (which stages will run) is known up front from the chosen languages and formats, so pending stages can be shown.
// Percent is stage-based: each stage has a weight; only the reel stage reports partial progress, from real frame counts.
import { LANGS, type LangCode } from "./config.js";

export type StageStatus = "pending" | "active" | "done" | "error" | "skipped";
export interface Stage {
  id: string;
  group: string;
  label: string;
  status: StageStatus;
  detail?: string;
  weight: number;
  fraction?: number;
}
export interface LiveInfo {
  lang: string;
  language: string;
  framesDone: number;
  framesTotal: number;
  reelSeconds: number;
}
export interface ProgressSnapshot {
  percent: number;
  stages: Stage[];
  live: LiveInfo | null;
  startedAt: number;
  endedAt?: number;
}

/** Events the pipeline emits. `stage` ids: read, analyze, scamdb, write, <lang>:poster|carousel|voice|reel|done */
export type ProgressEvent = { stage: string; status: StageStatus; detail?: string; label?: string } | { frames: { lang: string; done: number; total: number; seconds: number } };

type Format = "reel" | "carousel" | "poster";

export class ProgressTracker {
  private stages: Stage[] = [];
  private live: LiveInfo | null = null;
  private startedAt = Date.now();
  private endedAt?: number;

  constructor(langs: LangCode[], formats: Format[]) {
    const add = (id: string, group: string, label: string, weight: number) => this.stages.push({ id, group, label, status: "pending", weight });
    add("queued", "general", "Queued", 0);
    add("read", "general", "Reading input", 4);
    add("analyze", "general", "Analyzing the scam", 10);
    add("write", "general", `Writing content in ${langs.map((l) => LANGS[l].name).join(", ")}`, 10);
    for (const l of langs) {
      const name = LANGS[l].name;
      if (formats.includes("poster")) add(`${l}:poster`, l, "Generating poster", 4);
      if (formats.includes("carousel")) add(`${l}:carousel`, l, "Creating carousel", 5);
      if (formats.includes("reel")) {
        add(`${l}:voice`, l, "Generating voiceover", 3);
        add(`${l}:reel`, l, "Rendering reel", 16);
      }
      add(`${l}:done`, l, `${name} content completed`, 0);
    }
    this.set("queued", "active");
  }

  apply(e: ProgressEvent) {
    if ("frames" in e) {
      const f = e.frames;
      this.live = { lang: f.lang, language: LANGS[f.lang as LangCode]?.name ?? f.lang, framesDone: f.done, framesTotal: f.total, reelSeconds: f.seconds };
      const s = this.find(`${f.lang}:reel`);
      if (s) s.fraction = f.total ? f.done / f.total : 0;
      return;
    }
    if (e.stage === "read") this.set("queued", "done");
    if (e.stage === "scamdb" && !this.find("scamdb")) {
      // Only shown when identifiers were found; inserted right after the analysis stage.
      const at = this.stages.findIndex((s) => s.id === "analyze") + 1;
      this.stages.splice(at, 0, { id: "scamdb", group: "general", label: "Updating the Scam Database", status: "pending", weight: 0 });
    }
    this.set(e.stage, e.status, e.detail, e.label);
    if (e.stage.endsWith(":reel") && e.status !== "active") this.live = null;
  }

  /** Mark the stage that was running as failed. */
  fail() {
    const active = this.stages.filter((s) => s.status === "active");
    (active.length ? active : this.stages.filter((s) => s.status === "pending").slice(0, 1)).forEach((s) => (s.status = "error"));
    this.live = null;
    this.endedAt = Date.now();
  }

  finish() {
    for (const s of this.stages) if (s.status === "pending" || s.status === "active") s.status = "done";
    this.live = null;
    this.endedAt = Date.now();
  }

  snapshot(): ProgressSnapshot {
    const total = this.stages.reduce((a, s) => a + s.weight, 0) || 1;
    const got = this.stages.reduce((a, s) => a + s.weight * (s.status === "done" || s.status === "skipped" ? 1 : s.status === "active" ? (s.fraction ?? 0) : 0), 0);
    const finished = this.endedAt !== undefined && this.stages.every((s) => s.status === "done" || s.status === "skipped");
    // Never show 100% until the job has really finished.
    const percent = finished ? 100 : Math.min(99, Math.floor((got / total) * 100));
    return { percent, stages: this.stages.map(({ weight, fraction, ...s }) => s as Stage), live: this.live, startedAt: this.startedAt, endedAt: this.endedAt };
  }

  private find(id: string) {
    return this.stages.find((s) => s.id === id);
  }
  private set(id: string, status: StageStatus, detail?: string, label?: string) {
    const s = this.find(id);
    if (!s) return;
    s.status = status;
    if (detail !== undefined) s.detail = detail;
    if (label !== undefined) s.label = label;
    if (status !== "active") s.fraction = undefined;
  }
}
