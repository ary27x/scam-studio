import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";

export const FFMPEG = (ffmpegPath as unknown as string) || "ffmpeg";

export function runFfmpeg(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, args, { stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d.toString()));
    p.on("close", (code) => (code === 0 ? resolve(err) : reject(new Error(`ffmpeg failed (${code}): ${err.slice(-800)}`))));
  });
}

// Duration in seconds, parsed from ffmpeg's stderr.
export async function mediaDuration(file: string): Promise<number> {
  const err: string = await new Promise((resolve) => {
    const p = spawn(FFMPEG, ["-i", file], { stdio: ["ignore", "ignore", "pipe"] });
    let e = "";
    p.stderr.on("data", (d) => (e += d.toString()));
    p.on("close", () => resolve(e));
  });
  const m = err.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  if (!m) throw new Error("Could not read duration of " + file);
  return +m[1] * 3600 + +m[2] * 60 + +m[3];
}
