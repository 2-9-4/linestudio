#!/usr/bin/env node

const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

function usage() {
  console.log(
    "Usage: node scripts/render_frames_parallel.js --jobs <n> --out <dir> [render_frames args...]"
  );
}

function parseArgs(argv) {
  const args = {
    jobs: Math.max(1, Math.floor(os.cpus().length || 1)),
    passthrough: []
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--jobs") {
      args.jobs = Number(next);
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    } else {
      args.passthrough.push(arg);
    }
  }

  if (!(args.jobs > 0)) {
    throw new Error("--jobs must be > 0");
  }

  const hasOut = args.passthrough.includes("--out");
  if (!hasOut) {
    throw new Error("--out must be passed through to render_frames.js");
  }

  return args;
}

function prefixStream(stream, prefix, target) {
  let buffered = "";
  stream.setEncoding("utf8");
  stream.on("data", function (chunk) {
    buffered += chunk;
    const lines = buffered.split(/\r?\n/);
    buffered = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      target.write(prefix + " " + line + "\n");
    }
  });
  stream.on("end", function () {
    if (buffered) {
      target.write(prefix + " " + buffered + "\n");
      buffered = "";
    }
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const rendererPath = path.join(__dirname, "render_frames.js");
  const children = [];
  let failed = false;

  function stopAll(signal) {
    for (const child of children) {
      if (child.exitCode == null && !child.killed) {
        try {
          child.kill(signal || "SIGTERM");
        } catch (err) {
          // Ignore child kill errors during shutdown.
        }
      }
    }
  }

  process.on("SIGINT", function () {
    stopAll("SIGINT");
  });
  process.on("SIGTERM", function () {
    stopAll("SIGTERM");
  });

  const promises = [];
  for (let i = 0; i < args.jobs; i += 1) {
    const childArgs = [
      rendererPath,
      ...args.passthrough,
      "--shard-index", String(i),
      "--shard-count", String(args.jobs)
    ];
    const child = spawn(process.execPath, childArgs, {
      cwd: path.resolve(__dirname, ".."),
      stdio: ["ignore", "pipe", "pipe"]
    });
    children.push(child);

    prefixStream(child.stdout, "[shard " + i + "]", process.stdout);
    prefixStream(child.stderr, "[shard " + i + "]", process.stderr);

    promises.push(new Promise(function (resolve, reject) {
      child.on("error", reject);
      child.on("exit", function (code, signal) {
        if (code === 0) {
          resolve();
          return;
        }
        failed = true;
        stopAll("SIGTERM");
        reject(new Error("Shard " + i + " failed with " + (signal || ("exit code " + code))));
      });
    }));
  }

  await Promise.all(promises);
  if (!failed) {
    console.log("All " + args.jobs + " renderers completed.");
  }
}

main().catch(function (err) {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
