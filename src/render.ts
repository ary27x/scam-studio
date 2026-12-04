// Renders poster, carousel and reel from HTML using headless Chromium (correct Indic text shaping).
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { writeFile, mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { chromium, type Browser } from "playwright";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { BRAND, ICONS, LANGS, OFFICIAL, type IconKey, type LangCode } from "./config.js";
import { FFMPEG, mediaDuration } from "./ffmpeg.js";
import type { Analysis, Content } from "./llm.js";

// ---------- fonts & icons ----------
const NM = path.resolve("node_modules");
const FONT_PKGS: [string, string][] = [
  ["noto-sans", "Noto Sans"],
  ["noto-sans-devanagari", "Noto Sans Devanagari"],
  ["noto-sans-tamil", "Noto Sans Tamil"],
  ["noto-sans-bengali", "Noto Sans Bengali"],
  ["noto-sans-telugu", "Noto Sans Telugu"],
];
const SUBSETS = /-(latin|latin-ext|devanagari|tamil|bengali|telugu)-(400|700|800)-normal\.woff2$/;
let fontCss = "";
function fonts(): string {
  if (fontCss) return fontCss;
  for (const [pkg, fam] of FONT_PKGS) {
    const dir = path.join(NM, "@fontsource", pkg, "files");
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      const m = f.match(SUBSETS);
      if (!m) continue;
      fontCss += `@font-face{font-family:"${fam}";font-weight:${m[2]};font-style:normal;src:url("${pathToFileURL(path.join(dir, f)).href}") format("woff2");}\n`;
    }
  }
  return fontCss;
}
const FAMILY = `"Noto Sans","Noto Sans Devanagari","Noto Sans Tamil","Noto Sans Bengali","Noto Sans Telugu",sans-serif`;

const iconCache = new Map<string, string>();
export function icon(key: string | undefined, cls = "ic"): string {
  const name = ICONS[(key as IconKey) ?? "alert"] ?? ICONS.alert;
  if (!iconCache.has(name)) {
    const p = path.join(NM, "lucide-static", "icons", `${name}.svg`);
    iconCache.set(name, existsSync(p) ? readFileSync(p, "utf8") : readFileSync(path.join(NM, "lucide-static", "icons", "triangle-alert.svg"), "utf8"));
  }
  return `<span class="${cls}">${iconCache.get(name)!.replace(/<!--.*?-->/gs, "")}</span>`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Base CSS: 1rem = 1/1080 of page width, times a fit factor --k that shrinks text until nothing overflows.
function baseCss(): string {
  return `${fonts()}
:root{--k:1;--y:#FFD60A;--ink:#111111;--paper:#FFFFFF}
*{box-sizing:border-box;margin:0;padding:0}
html{font-size:calc(100vw / 1080 * var(--k))}
body{font-family:${FAMILY};color:var(--ink);width:100vw;height:100vh;overflow:hidden;-webkit-font-smoothing:antialiased}
.page{width:100vw;height:100vh;display:flex;flex-direction:column;overflow:hidden}
.fit{min-height:0}
.ic{display:inline-flex}.ic svg{width:1em;height:1em;stroke-width:2.4}
.bar{background:var(--ink);color:var(--y);display:flex;align-items:center;gap:20rem;padding:34rem 56rem;font-weight:800;font-size:56rem;letter-spacing:1rem}
.bar .brand{margin-left:auto;color:#fff;font-size:36rem;letter-spacing:0;font-weight:700}
.brandmark{font-weight:800;letter-spacing:.5rem}.brandmark b{color:var(--y)}
.pill{display:inline-block;background:var(--ink);color:#fff;border-radius:999rem;padding:12rem 30rem;font-size:36rem;font-weight:700}
.bubble{background:#fff;border:4rem solid var(--ink);border-radius:36rem 36rem 36rem 6rem;padding:28rem 36rem;font-size:42rem;line-height:1.45;display:flex;gap:20rem;align-items:flex-start}
.bubble .ic{font-size:52rem;flex:none;margin-top:4rem}
`;
}
const FIT_JS = `<script>
async function fit(){await document.fonts.ready;let k=1;const r=document.documentElement;
const over=()=>[...document.querySelectorAll('.fit')].some(e=>e.scrollHeight>e.clientHeight+2||e.scrollWidth>e.clientWidth+2)||document.body.scrollHeight>innerHeight+2;
while(over()&&k>0.55){k-=0.03;r.style.setProperty('--k',k);}window.__fitted=true;}
fit();</script>`;

function doc(css: string, body: string, lang: string): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>${baseCss()}${css}</style></head><body>${body}${FIT_JS}</body></html>`;
}

// ---------- templates ----------
function posterHtml(c: Content, a: Analysis, lang: LangCode): string {
  const L = LANGS[lang].labels;
  const css = `
body{background:var(--y)}
.main{flex:1;display:flex;flex-direction:column;gap:34rem;padding:44rem 56rem 30rem}
h1{font-size:112rem;line-height:1.22;font-weight:800}
.sub{font-size:46rem;line-height:1.4;font-weight:700}
.signs{display:flex;flex-direction:column;gap:22rem}
.signs h2{font-size:40rem;font-weight:800;text-transform:uppercase;letter-spacing:1rem}
.sign{display:flex;align-items:center;gap:26rem;font-size:48rem;font-weight:700;line-height:1.3}
.sign .ic{flex:none;background:var(--ink);color:var(--y);border-radius:50%;padding:20rem;font-size:56rem}
.act{background:var(--ink);color:#fff;padding:40rem 56rem;display:flex;flex-direction:column;gap:14rem}
.act .do{font-size:50rem;font-weight:800;line-height:1.35}
.act .call{display:flex;align-items:center;gap:24rem;color:var(--y);font-weight:800}
.act .call .n{font-size:150rem;line-height:1}
.act .call .ic{font-size:110rem}
.act .call small{font-size:36rem;color:#fff;font-weight:700;max-width:420rem;line-height:1.3}
.act .lines{font-size:32rem;line-height:1.5;color:#eee}
.foot{display:flex;justify-content:space-between;align-items:center;padding:22rem 56rem;font-size:30rem;font-weight:700;background:var(--y);border-top:4rem solid var(--ink)}
.spacer{flex:1}`;
  const body = `<div class="page">
<div class="bar">${icon("alert")} <span>${esc(L.alert)}</span><span class="brand brandmark">Enfold<b>AI</b></span></div>
<div class="main fit">
  <div><span class="pill">${esc(c.scamType || a.scamType)}</span></div>
  <h1>${esc(c.poster.headline)}</h1>
  <div class="sub">${esc(c.poster.subhead)}</div>
  ${(c.snippet || a.messageSnippet) && a.inputKind === "scam_itself" ? `<div class="bubble">${icon("message")}<span>“${esc(c.snippet || a.messageSnippet || "")}”</span></div>` : ""}
  <div class="signs"><h2>${esc(L.signs)}</h2>
  ${c.poster.signs.map((s, i) => `<div class="sign">${icon(a.warningSigns[i]?.icon ?? "alert")}<span>${esc(s)}</span></div>`).join("")}
  </div>
  <div class="spacer"></div>
</div>
<div class="act">
  <div class="do">${esc(c.poster.action)}</div>
  <div class="call">${icon("phone")}<span class="n">${OFFICIAL.helpline}</span><small>${esc(L.callNow)}</small></div>
  <div class="lines">${esc(L.report)}: ${OFFICIAL.portal} · ${esc(L.chakshu)}: ${OFFICIAL.chakshu}</div>
</div>
<div class="foot"><span>${esc(L.share)}</span><span class="brandmark">${BRAND}</span></div>
</div>`;
  return doc(css, body, lang);
}

interface Slide {
  kind: "hook" | "snippet" | "content" | "help";
  title?: string;
  body?: string;
  icon?: string;
}

function slideHtml(s: Slide, idx: number, total: number, a: Analysis, lang: LangCode, c: Content): string {
  const L = LANGS[lang].labels;
  const dark = s.kind === "snippet" || s.kind === "help" || (s.kind === "content" && idx % 2 === 0);
  const css = `
body{background:${dark ? "var(--ink)" : "var(--y)"};color:${dark ? "#fff" : "var(--ink)"}}
.main{flex:1;display:flex;flex-direction:column;justify-content:center;gap:40rem;padding:60rem 80rem}
.big{font-size:120rem;font-weight:800;line-height:1.2}
.t{font-size:96rem;font-weight:800;line-height:1.25}
.b{font-size:58rem;font-weight:700;line-height:1.4;opacity:.92}
.hero{font-size:230rem;color:${dark ? "var(--y)" : "var(--ink)"}}
.hero .ic svg{stroke-width:1.8}
.foot{display:flex;justify-content:space-between;align-items:center;padding:34rem 80rem;font-size:34rem;font-weight:700;border-top:4rem solid ${dark ? "var(--y)" : "var(--ink)"}}
.n1930{display:flex;align-items:center;gap:30rem;color:var(--y);font-weight:800}
.n1930 .n{font-size:230rem;line-height:1}.n1930 .ic{font-size:160rem}
.row{display:flex;align-items:center;gap:24rem;font-size:48rem;font-weight:700;line-height:1.35}
.row .ic{font-size:56rem;color:var(--y);flex:none}
.bubble{color:var(--ink);font-size:58rem}
.swipe{display:flex;align-items:center;gap:14rem}`;
  let main = "";
  if (s.kind === "hook") {
    main = `<div><span class="pill">${esc(c.scamType || a.scamType)}</span></div><div class="big">${esc(s.title!)}</div>`;
  } else if (s.kind === "snippet") {
    main = `<div class="t" style="color:var(--y)">${esc(L.looksLike)}</div><div class="bubble">${icon("message")}<span>“${esc(s.body!)}”</span></div>`;
  } else if (s.kind === "content") {
    main = `<div class="hero">${icon(s.icon)}</div><div class="t">${esc(s.title!)}</div><div class="b">${esc(s.body!)}</div>`;
  } else {
    main = `<div class="t" style="color:var(--y)">${esc(L.help)}</div>
<div class="n1930">${icon("phone")}<span class="n">${OFFICIAL.helpline}</span></div>
<div class="row">${icon("shield")}<span>${OFFICIAL.portal}</span></div>
<div class="row">${icon("message")}<span>Chakshu · ${OFFICIAL.chakshu}</span></div>`;
  }
  const body = `<div class="page">
${s.kind === "hook" ? `<div class="bar">${icon("alert")} <span>${esc(L.alert)}</span><span class="brand brandmark">Enfold<b>AI</b></span></div>` : ""}
<div class="main fit">${main}</div>
<div class="foot"><span class="brandmark">${BRAND}</span><span class="swipe">${idx + 1}/${total}${idx < total - 1 ? ` · ${esc(L.swipe)} ${icon("hand")}` : ""}</span></div>
</div>`;
  return doc(css, body, lang);
}

export function buildSlides(c: Content, a: Analysis, lang: LangCode): Slide[] {
  const slides: Slide[] = [{ kind: "hook", title: c.reel.hook || c.poster.headline }];
  const snip = c.snippet || a.messageSnippet;
  if (snip && a.inputKind === "scam_itself" && snip.split(/\s+/).length <= 9) slides.push({ kind: "snippet", body: snip });
  for (const s of c.carousel) if (slides.length < 7) slides.push({ kind: "content", ...s });
  slides.push({ kind: "help" });
  return slides;
}

// ---------- reel ----------
export interface Scene {
  kind: "hook" | "content" | "end";
  title: string;
  say: string;
  icon?: string;
  start: number;
  dur: number;
  audio: string;
}

function reelHtml(scenes: Scene[], a: Analysis, lang: LangCode, scamType: string): string {
  const L = LANGS[lang].labels;
  const css = `
body{background:var(--ink)}
.scene{position:absolute;inset:0;display:none;flex-direction:column}
.scene.on{display:flex}
.s-hook{background:var(--y)}
.s-content{background:var(--ink);color:#fff}
.s-end{background:var(--y)}
.mid{flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:50rem;padding:80rem 70rem 0}
.hook{font-size:128rem;font-weight:800;line-height:1.22}
.ttl{font-size:104rem;font-weight:800;line-height:1.25}
.hero{font-size:300rem;color:var(--y)}.hero .ic svg{stroke-width:1.8}
.cap{margin:0 60rem 230rem;background:rgba(0,0,0,.88);color:#fff;border-radius:24rem;padding:30rem 40rem;font-size:54rem;font-weight:700;line-height:1.45;text-align:center;min-height:150rem}
.s-content .cap{background:#fff;color:var(--ink)}
.cap .w{opacity:.45}.cap .w.on{opacity:1}
.s-content .cap .w.on{color:var(--ink)}
.n1930{display:flex;align-items:center;gap:30rem;font-weight:800}
.n1930 .n{font-size:260rem;line-height:1}.n1930 .ic{font-size:180rem}
.line{font-size:46rem;font-weight:700;line-height:1.4}
.prog{position:absolute;left:0;top:0;height:12rem;background:var(--y);z-index:5}
.s-hook~.prog,.s-end~.prog{background:var(--ink)}
.wm{position:absolute;top:40rem;right:50rem;z-index:6;font-size:40rem;font-weight:800;padding:10rem 22rem;border-radius:12rem;background:var(--ink);color:#fff}
.wm b{color:var(--y)}`;
  const capHtml = (say: string) =>
    `<div class="cap">${say
      .split(/\s+/)
      .map((w) => `<span class="w">${esc(w)}</span>`)
      .join(" ")}</div>`;
  const sceneHtml = scenes
    .map((s, i) => {
      if (s.kind === "hook")
        return `<div class="scene s-hook" id="s${i}"><div class="bar">${icon("alert")} <span>${esc(L.alert)}</span></div><div class="mid"><div class="pill">${esc(scamType)}</div><div class="hook anim">${esc(s.title)}</div></div>${capHtml(s.say)}</div>`;
      if (s.kind === "content")
        return `<div class="scene s-content" id="s${i}"><div class="mid"><div class="hero anim">${icon(s.icon)}</div><div class="ttl anim">${esc(s.title)}</div></div>${capHtml(s.say)}</div>`;
      return `<div class="scene s-end" id="s${i}"><div class="mid"><div class="line">${esc(L.callNow)}</div><div class="n1930 anim">${icon("phone")}<span class="n">${OFFICIAL.helpline}</span></div><div class="line">${OFFICIAL.portal}<br>Chakshu · ${OFFICIAL.chakshu}</div><div class="line">${esc(L.share)}</div><div class="hook" style="font-size:90rem">${BRAND}</div></div>${capHtml(s.say)}</div>`;
    })
    .join("");
  const total = scenes.reduce((m, s) => Math.max(m, s.start + s.dur), 0);
  const js = `<script>
const S=${JSON.stringify(scenes.map((s) => ({ start: s.start, dur: s.dur })))};const T=${total};
window.seek=function(t){let cur=S.length-1;for(let i=0;i<S.length;i++){if(t<S[i].start+S[i].dur){cur=i;break;}}
S.forEach((_,i)=>document.getElementById('s'+i).classList.toggle('on',i===cur));
const sc=S[cur],lt=t-sc.start,el=document.getElementById('s'+cur);
const p=Math.min(1,lt/0.3),e=1-Math.pow(1-p,3);
el.querySelectorAll('.anim').forEach((a,j)=>{const q=Math.max(0,Math.min(1,(lt-j*0.12)/0.3)),f=1-Math.pow(1-q,3);a.style.transform='scale('+(0.85+0.15*f)+') translateY('+((1-f)*40)+'px)';a.style.opacity=(0.35+0.65*f);});
const ws=el.querySelectorAll('.cap .w');const k=Math.ceil(ws.length*Math.min(1,(lt+0.15)/Math.max(0.5,sc.dur-0.5)));ws.forEach((w,j)=>w.classList.toggle('on',j<k));
document.querySelector('.prog').style.width=(100*t/T)+'%';};
</script>`;
  const body = `${sceneHtml}<div class="prog"></div><div class="wm">Enfold<b>AI</b></div>${js}`;
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>${baseCss()}${css}</style></head><body>${body}</body></html>`;
}

async function tts(text: string, voice: string, dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const t = new MsEdgeTTS();
      await t.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioFilePath } = await t.toFile(dir, text, { rate: "+8%" });
      t.close?.();
      return audioFilePath;
    } catch (e) {
      if (attempt === 2) throw e;
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw new Error("unreachable");
}

// ---------- browser helpers ----------
let browser: Browser | null = null;
export async function getBrowser(): Promise<Browser> {
  browser ??= await chromium.launch();
  return browser;
}
export async function closeBrowser() {
  await browser?.close();
  browser = null;
}

async function shoot(html: string, htmlPath: string, w: number, h: number, outs: { png?: string; pdf?: string; scale?: number; gray?: boolean }) {
  await writeFile(htmlPath, html, "utf8");
  const ctx = await (await getBrowser()).newContext({ viewport: { width: w, height: h }, deviceScaleFactor: outs.scale ?? 1 });
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(htmlPath).href);
  await page.waitForFunction(() => (window as any).__fitted === true, null, { timeout: 15000 });
  if (outs.gray) await page.addStyleTag({ content: "html{filter:grayscale(1)}" });
  if (outs.png) await page.screenshot({ path: outs.png, type: "png" });
  if (outs.pdf) {
    await page.emulateMedia({ media: "screen" });
    await page.pdf({ path: outs.pdf, width: `${w}px`, height: `${h}px`, printBackground: true, pageRanges: "1" });
  }
  await ctx.close();
}

export interface RenderResult {
  files: string[];
  reel?: { duration: number };
}

export async function renderPoster(c: Content, a: Analysis, lang: LangCode, dir: string): Promise<string[]> {
  const html = posterHtml(c, a, lang);
  const work = path.join(dir, "_html");
  await mkdir(work, { recursive: true });
  const phone = path.join(dir, "poster-phone.png");
  const bw = path.join(dir, "poster-bw-check.png");
  const a4png = path.join(dir, "poster-A4.png");
  const a4pdf = path.join(dir, "poster-A4.pdf");
  await shoot(html, path.join(work, "poster.html"), 1080, 1920, { png: phone });
  await shoot(html, path.join(work, "poster-bw.html"), 1080, 1920, { png: bw, gray: true });
  // A4 = 210x297mm. 1240x1754 CSS px at 2x = 2480x3508 (300 dpi). PDF at 794x1123 px = exactly A4.
  await shoot(html, path.join(work, "poster-a4.html"), 1240, 1754, { png: a4png, scale: 2 });
  await shoot(html, path.join(work, "poster-a4-pdf.html"), 794, 1123, { pdf: a4pdf });
  return [phone, a4png, a4pdf, bw];
}

export async function renderCarousel(c: Content, a: Analysis, lang: LangCode, dir: string): Promise<string[]> {
  const slides = buildSlides(c, a, lang);
  const work = path.join(dir, "_html");
  const cdir = path.join(dir, "carousel");
  await mkdir(work, { recursive: true });
  await mkdir(cdir, { recursive: true });
  const files: string[] = [];
  for (let i = 0; i < slides.length; i++) {
    const out = path.join(cdir, `slide-${i + 1}.png`);
    await shoot(slideHtml(slides[i], i, slides.length, a, lang, c), path.join(work, `slide-${i + 1}.html`), 1080, 1350, { png: out });
    files.push(out);
  }
  return files;
}

export interface ReelHooks {
  onVoiceDone?: (scenes: number) => void;
  onFrames?: (done: number, total: number, seconds: number) => void;
}

export async function renderReel(c: Content, a: Analysis, lang: LangCode, dir: string, log: (m: string) => void = () => {}, hooks: ReelHooks = {}): Promise<{ files: string[]; duration: number }> {
  const L = LANGS[lang];
  const work = path.join(dir, "_reel");
  await mkdir(work, { recursive: true });
  const plan: Omit<Scene, "start" | "dur" | "audio">[] = [
    { kind: "hook", title: c.reel.hook, say: c.reel.hook },
    ...c.reel.scenes.map((s) => ({ kind: "content" as const, title: s.title, say: s.say, icon: s.icon })),
    { kind: "end", title: OFFICIAL.helpline, say: L.endSay },
  ];
  log(`[${lang}] voiceover: ${plan.length} scenes`);
  const audios = await Promise.all(plan.map((s, i) => tts(s.say, L.voice, path.join(work, `a${i}`))));
  const scenes: Scene[] = [];
  let t = 0;
  for (let i = 0; i < plan.length; i++) {
    const d = await mediaDuration(audios[i]);
    const pad = plan[i].kind === "end" ? 1.2 : 0.35;
    const dur = Math.max(d + pad, plan[i].kind === "hook" ? 1.6 : 2.2);
    scenes.push({ ...plan[i], start: t, dur, audio: audios[i] });
    t += dur;
  }
  if (t < 15) {
    scenes[scenes.length - 1].dur += 15 - t;
    t = 15;
  }
  const total = t;

  const htmlPath = path.join(work, "reel.html");
  await writeFile(htmlPath, reelHtml(scenes, a, lang, c.scamType || a.scamType), "utf8");
  const ctx = await (await getBrowser()).newContext({ viewport: { width: 1080, height: 1920 } });
  const page = await ctx.newPage();
  await page.goto(pathToFileURL(htmlPath).href);
  await page.evaluate(() => document.fonts.ready);

  const fps = 24;
  const frames = Math.ceil(total * fps);
  const mp4 = path.join(dir, "reel.mp4");
  const args = ["-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(fps), "-i", "-"];
  audios.forEach((au) => args.push("-i", au));
  const delays = scenes.map((s, i) => `[${i + 1}:a]adelay=${Math.round(s.start * 1000)}:all=1[a${i}]`).join(";");
  const mix = `${delays};${scenes.map((_, i) => `[a${i}]`).join("")}amix=inputs=${scenes.length}:normalize=0,apad[aout]`;
  args.push(
    "-filter_complex",
    mix,
    "-map",
    "0:v",
    "-map",
    "[aout]",
    "-t",
    total.toFixed(2),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "27",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-movflags",
    "+faststart",
    mp4 + ".tmp.mp4",
  );
  const ff = spawn(FFMPEG, args, { stdio: ["pipe", "ignore", "pipe"] });
  let ffErr = "";
  ff.stderr.on("data", (d) => (ffErr += d.toString()));
  const done = new Promise<void>((res, rej) => ff.on("close", (code) => (code === 0 ? res() : rej(new Error("ffmpeg reel failed: " + ffErr.slice(-800))))));
  log(`[${lang}] rendering ${frames} frames (${total.toFixed(1)}s)`);
  hooks.onVoiceDone?.(plan.length);
  hooks.onFrames?.(0, frames, +total.toFixed(1));
  for (let f = 0; f < frames; f++) {
    await page.evaluate((tt) => (window as any).seek(tt), f / fps);
    const buf = await page.screenshot({ type: "jpeg", quality: 82 });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
    if ((f + 1) % 12 === 0 || f + 1 === frames) hooks.onFrames?.(f + 1, frames, +total.toFixed(1));
  }
  ff.stdin.end();
  await done;
  await ctx.close();
  await rename(mp4 + ".tmp.mp4", mp4);

  const srt = scenes.map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(s.start + s.dur - 0.05)}\n${s.say}\n`).join("\n");
  const srtPath = path.join(dir, "reel.srt");
  await writeFile(srtPath, srt, "utf8");
  return { files: [mp4, srtPath], duration: total };
}

function ts(s: number): string {
  const ms = Math.round(s * 1000);
  const h = Math.floor(ms / 3600000),
    m = Math.floor((ms % 3600000) / 60000),
    sec = Math.floor((ms % 60000) / 1000),
    r = ms % 1000;
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${p(h)}:${p(m)}:${p(sec)},${p(r, 3)}`;
}
