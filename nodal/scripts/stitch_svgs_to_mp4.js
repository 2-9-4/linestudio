#!/usr/bin/env node

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

function usage() {
  console.log(
    "Usage: node scripts/stitch_svgs_to_mp4.js --in <frames_dir> [--base <name> | --all] [--out <file.mp4> | --out-dir <dir>] [--fps <n>] [--crf <n> | --bitrate <value>] [--preset <name>] [--width <px> --height <px>]"
  );
}

function parseArgs(argv) {
  const args = {
    inDir: null,
    base: null,
    all: false,
    out: null,
    outDir: null,
    fps: null,
    crf: null,
    bitrate: null,
    preset: "slow",
    width: null,
    height: null
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--in") {
      args.inDir = next;
      i += 1;
    } else if (arg === "--base") {
      args.base = next;
      i += 1;
    } else if (arg === "--all") {
      args.all = true;
    } else if (arg === "--out") {
      args.out = next;
      i += 1;
    } else if (arg === "--out-dir") {
      args.outDir = next;
      i += 1;
    } else if (arg === "--fps") {
      args.fps = Number(next);
      i += 1;
    } else if (arg === "--crf") {
      args.crf = Number(next);
      i += 1;
    } else if (arg === "--bitrate") {
      args.bitrate = next;
      i += 1;
    } else if (arg === "--preset") {
      args.preset = next;
      i += 1;
    } else if (arg === "--width") {
      args.width = Number(next);
      i += 1;
    } else if (arg === "--height") {
      args.height = Number(next);
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    } else {
      throw new Error("Unknown argument: " + arg);
    }
  }

  if (!args.inDir) {
    throw new Error("--in is required");
  }
  if (args.base && args.all) {
    throw new Error("Use either --base or --all, not both");
  }
  if ((args.width == null) !== (args.height == null)) {
    throw new Error("--width and --height must be provided together");
  }
  if (args.width != null && (!(args.width > 0) || !(args.height > 0))) {
    throw new Error("--width and --height must be > 0");
  }
  if (args.crf != null && !(args.crf >= 0)) {
    throw new Error("--crf must be >= 0");
  }
  if (args.crf != null && args.bitrate != null) {
    throw new Error("Use either --crf or --bitrate, not both");
  }
  if (args.bitrate != null && !String(args.bitrate).trim()) {
    throw new Error("--bitrate must be a non-empty ffmpeg bitrate value");
  }
  if (args.crf == null && args.bitrate == null) {
    args.crf = 18;
  }

  return args;
}

function discoverSequences(inDir) {
  const entries = fs.readdirSync(inDir, { withFileTypes: true });
  const groups = new Map();
  const pattern = /^(.*)-f(\d+)\.svg$/i;

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = pattern.exec(entry.name);
    if (!match) continue;

    const base = match[1];
    const frame = Number(match[2]);
    const digits = match[2].length;
    if (!groups.has(base)) {
      groups.set(base, []);
    }
    groups.get(base).push({
      fileName: entry.name,
      frame: frame,
      digits: digits
    });
  }

  for (const items of groups.values()) {
    items.sort(function (a, b) { return a.frame - b.frame; });
  }

  return groups;
}

function loadManifestFps(inDir) {
  const manifestPath = path.join(inDir, "render-manifest.json");
  if (!fs.existsSync(manifestPath)) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    return manifest && manifest.fps ? Number(manifest.fps) : null;
  } catch (err) {
    return null;
  }
}

function ensureContiguous(sequence, base) {
  if (!sequence.length) {
    throw new Error("No frames found for sequence: " + base);
  }

  const digits = sequence[0].digits;
  for (let i = 0; i < sequence.length; i += 1) {
    if (sequence[i].digits !== digits) {
      throw new Error("Inconsistent frame padding for sequence: " + base);
    }
    if (i > 0 && sequence[i].frame !== sequence[i - 1].frame + 1) {
      throw new Error("Non-contiguous frames for sequence: " + base);
    }
  }

  return {
    start: sequence[0].frame,
    count: sequence.length,
    digits: digits
  };
}

function buildVideoFilter(args) {
  const filters = [];
  if (args.width != null) {
    filters.push("scale=" + args.width + ":" + args.height + ":flags=lanczos");
  } else {
    filters.push("scale=trunc(iw/2)*2:trunc(ih/2)*2");
  }
  filters.push("format=yuv420p");
  return filters.join(",");
}

function runFfmpeg(inDir, base, sequence, outPath, args, fps) {
  const info = ensureContiguous(sequence, base);
  const inputPattern = path.join(inDir, base + "-f%0" + info.digits + "d.svg");
  const ffmpegArgs = [
    "-y",
    "-framerate", String(fps),
    "-start_number", String(info.start),
    "-i", inputPattern,
    "-frames:v", String(info.count),
    "-vf", buildVideoFilter(args),
    "-c:v", "libx264",
    "-preset", String(args.preset)
  ];

  if (args.bitrate != null) {
    ffmpegArgs.push("-b:v", String(args.bitrate));
  } else {
    ffmpegArgs.push("-crf", String(args.crf));
  }

  ffmpegArgs.push(
    "-movflags", "+faststart",
    outPath
  );

  const result = spawnSync("ffmpeg", ffmpegArgs, {
    stdio: "inherit"
  });

  if (result.status !== 0) {
    throw new Error("ffmpeg failed for sequence: " + base);
  }
}

function chooseSequences(groups, args) {
  if (args.all) {
    return Array.from(groups.entries());
  }

  if (args.base) {
    if (!groups.has(args.base)) {
      throw new Error("No sequence found for --base " + args.base);
    }
    return [[args.base, groups.get(args.base)]];
  }

  const entries = Array.from(groups.entries());
  if (entries.length === 0) {
    throw new Error("No SVG frame sequences found in " + args.inDir);
  }
  if (entries.length > 1) {
    throw new Error("Multiple sequences found. Use --base <name> or --all.");
  }
  return entries;
}

function resolveOutputPath(args, base, sequenceCount) {
  if (args.out) {
    if (sequenceCount > 1) {
      throw new Error("--out can only be used when stitching one sequence");
    }
    return path.resolve(args.out);
  }

  const outDir = path.resolve(args.outDir || args.inDir);
  fs.mkdirSync(outDir, { recursive: true });
  return path.join(outDir, base + ".mp4");
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  args.inDir = path.resolve(args.inDir);

  const groups = discoverSequences(args.inDir);
  const sequences = chooseSequences(groups, args);
  const manifestFps = loadManifestFps(args.inDir);
  const fps = args.fps != null ? args.fps : (manifestFps || 30);

  if (!(fps > 0)) {
    throw new Error("Resolved fps must be > 0");
  }

  for (const [base, sequence] of sequences) {
    const outPath = resolveOutputPath(args, base, sequences.length);
    runFfmpeg(args.inDir, base, sequence, outPath, args, fps);
    console.log("Wrote " + outPath);
  }
}

try {
  main();
} catch (err) {
  console.error(err && err.message ? err.message : String(err));
  process.exit(1);
}
