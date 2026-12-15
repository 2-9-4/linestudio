#!/usr/bin/env node

const fs = require("fs");
const http = require("http");
const net = require("net");
const crypto = require("crypto");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");

const ROOT_DIR = path.resolve(__dirname, "..");
const DEFAULT_CHROME = process.env.CHROME_BIN || "google-chrome";

function printUsage() {
  console.log(
    "Usage: node scripts/render_frames.js --out <dir> [--flow <json>] [--fps <n>] [--duration <seconds>] [--width <px> --height <px>] [--frame-start <n>] [--frame-end <n>] [--shard-index <n> --shard-count <n>]"
  );
}

function parseArgs(argv) {
  const args = {
    flow: null,
    out: null,
    fps: 30,
    duration: 1,
    width: null,
    height: null,
    frameStart: null,
    frameEnd: null,
    shardIndex: null,
    shardCount: null
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === "--flow") {
      args.flow = next;
      i += 1;
    } else if (arg === "--out") {
      args.out = next;
      i += 1;
    } else if (arg === "--fps") {
      args.fps = Number(next);
      i += 1;
    } else if (arg === "--duration") {
      args.duration = Number(next);
      i += 1;
    } else if (arg === "--width") {
      args.width = Number(next);
      i += 1;
    } else if (arg === "--height") {
      args.height = Number(next);
      i += 1;
    } else if (arg === "--frame-start") {
      args.frameStart = Number(next);
      i += 1;
    } else if (arg === "--frame-end") {
      args.frameEnd = Number(next);
      i += 1;
    } else if (arg === "--shard-index") {
      args.shardIndex = Number(next);
      i += 1;
    } else if (arg === "--shard-count") {
      args.shardCount = Number(next);
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    } else {
      throw new Error("Unknown argument: " + arg);
    }
  }

  if (!args.out) {
    throw new Error("--out is required");
  }
  if (!(args.fps > 0)) {
    throw new Error("--fps must be > 0");
  }
  if (!(args.duration > 0)) {
    throw new Error("--duration must be > 0");
  }
  if ((args.width == null) !== (args.height == null)) {
    throw new Error("--width and --height must be provided together");
  }
  if (args.width != null && (!(args.width > 0) || !(args.height > 0))) {
    throw new Error("--width and --height must be > 0");
  }
  if ((args.shardIndex == null) !== (args.shardCount == null)) {
    throw new Error("--shard-index and --shard-count must be provided together");
  }
  if (args.shardCount != null && (!(args.shardCount > 0) || args.shardIndex < 0 || args.shardIndex >= args.shardCount)) {
    throw new Error("Shard arguments are invalid");
  }

  return args;
}

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".html") return "text/html; charset=utf-8";
  if (ext === ".js") return "application/javascript; charset=utf-8";
  if (ext === ".css") return "text/css; charset=utf-8";
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".svg") return "image/svg+xml; charset=utf-8";
  if (ext === ".png") return "image/png";
  return "application/octet-stream";
}

function startStaticServer(rootDir) {
  const server = http.createServer(function (req, res) {
    const reqPath = decodeURIComponent((req.url || "/").split("?")[0]);
    const resolvedPath = path.resolve(rootDir, "." + (reqPath === "/" ? "/index.html" : reqPath));

    if (!resolvedPath.startsWith(rootDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    fs.readFile(resolvedPath, function (err, data) {
      if (err) {
        res.writeHead(err.code === "ENOENT" ? 404 : 500);
        res.end(err.code === "ENOENT" ? "Not found" : String(err));
        return;
      }
      res.writeHead(200, { "Content-Type": getMimeType(resolvedPath) });
      res.end(data);
    });
  });

  return new Promise(function (resolve, reject) {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", function () {
      resolve({
        server: server,
        port: server.address().port
      });
    });
  });
}

function getFreePort() {
  return new Promise(function (resolve, reject) {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", function () {
      const port = srv.address().port;
      srv.close(function () {
        resolve(port);
      });
    });
  });
}

function delay(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

function waitForChildExit(child, timeoutMs) {
  return new Promise(function (resolve) {
    let settled = false;

    function finish() {
      if (settled) return;
      settled = true;
      resolve();
    }

    child.once("exit", finish);
    child.once("close", finish);
    setTimeout(finish, timeoutMs);
  });
}

async function removeDirectoryRetry(dirPath, attempts, waitMs) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch (err) {
      if (i === attempts - 1) throw err;
      await delay(waitMs);
    }
  }
}

async function waitForJson(url, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return response.json();
      }
    } catch (err) {
      // Chrome may not be ready yet.
    }
    await delay(100);
  }
  throw new Error("Timed out waiting for " + url);
}

class SimpleWebSocket {
  constructor(wsUrl) {
    const parsed = new URL(wsUrl);
    if (parsed.protocol !== "ws:") {
      throw new Error("Only ws:// URLs are supported: " + wsUrl);
    }
    this.host = parsed.hostname;
    this.port = Number(parsed.port || 80);
    this.path = parsed.pathname + parsed.search;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.handshakeDone = false;
    this.onMessage = null;
    this.onClose = null;
  }

  connect() {
    const self = this;
    return new Promise(function (resolve, reject) {
      const socket = net.createConnection({ host: self.host, port: self.port });
      self.socket = socket;

      socket.on("connect", function () {
        const key = crypto.randomBytes(16).toString("base64");
        const request =
          "GET " + self.path + " HTTP/1.1\r\n" +
          "Host: " + self.host + ":" + self.port + "\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n" +
          "Sec-WebSocket-Key: " + key + "\r\n" +
          "Sec-WebSocket-Version: 13\r\n\r\n";
        socket.write(request);
      });

      socket.on("data", function (chunk) {
        self.buffer = Buffer.concat([self.buffer, chunk]);
        if (!self.handshakeDone) {
          const headerEnd = self.buffer.indexOf("\r\n\r\n");
          if (headerEnd === -1) return;
          const headerText = self.buffer.slice(0, headerEnd).toString("utf8");
          if (!/^HTTP\/1\.1 101\b/.test(headerText)) {
            reject(new Error("WebSocket handshake failed: " + headerText.split("\r\n")[0]));
            socket.destroy();
            return;
          }
          self.handshakeDone = true;
          self.buffer = self.buffer.slice(headerEnd + 4);
          resolve();
        }
        if (self.handshakeDone) {
          self._processFrames();
        }
      });

      socket.on("error", reject);
      socket.on("close", function () {
        if (self.onClose) self.onClose();
      });
    });
  }

  _processFrames() {
    while (this.buffer.length >= 2) {
      const first = this.buffer[0];
      const second = this.buffer[1];
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let payloadLen = second & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < offset + 2) return;
        payloadLen = this.buffer.readUInt16BE(offset);
        offset += 2;
      } else if (payloadLen === 127) {
        if (this.buffer.length < offset + 8) return;
        const big = this.buffer.readBigUInt64BE(offset);
        payloadLen = Number(big);
        offset += 8;
      }

      const maskBytes = masked ? 4 : 0;
      if (this.buffer.length < offset + maskBytes + payloadLen) return;

      let payload = this.buffer.slice(offset + maskBytes, offset + maskBytes + payloadLen);
      if (masked) {
        const mask = this.buffer.slice(offset, offset + 4);
        const unmasked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i += 1) {
          unmasked[i] = payload[i] ^ mask[i % 4];
        }
        payload = unmasked;
      }

      this.buffer = this.buffer.slice(offset + maskBytes + payloadLen);

      if (opcode === 0x1 && this.onMessage) {
        this.onMessage(payload.toString("utf8"));
      } else if (opcode === 0x8) {
        this.close();
        return;
      } else if (opcode === 0x9) {
        this._sendFrame(0xA, payload);
      }
    }
  }

  _sendFrame(opcode, payload) {
    const mask = crypto.randomBytes(4);
    const payloadBuffer = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8");
    let header;

    if (payloadBuffer.length < 126) {
      header = Buffer.alloc(2);
      header[1] = payloadBuffer.length | 0x80;
    } else if (payloadBuffer.length < 65536) {
      header = Buffer.alloc(4);
      header[1] = 126 | 0x80;
      header.writeUInt16BE(payloadBuffer.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 127 | 0x80;
      header.writeBigUInt64BE(BigInt(payloadBuffer.length), 2);
    }

    header[0] = 0x80 | opcode;
    const maskedPayload = Buffer.alloc(payloadBuffer.length);
    for (let i = 0; i < payloadBuffer.length; i += 1) {
      maskedPayload[i] = payloadBuffer[i] ^ mask[i % 4];
    }
    this.socket.write(Buffer.concat([header, mask, maskedPayload]));
  }

  sendText(text) {
    this._sendFrame(0x1, text);
  }

  close() {
    if (this.socket) {
      try {
        this._sendFrame(0x8, Buffer.alloc(0));
      } catch (err) {
        // Ignore send-on-closed-socket errors.
      }
      this.socket.destroy();
      this.socket = null;
    }
  }
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new SimpleWebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    const self = this;
    this.ws.onMessage = function (messageText) {
      const message = JSON.parse(messageText);
      if (message.id) {
        const pending = self.pending.get(message.id);
        if (!pending) return;
        self.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message || "CDP error"));
        else pending.resolve(message.result);
      }
    };
    await this.ws.connect();
  }

  send(method, params) {
    const id = this.nextId++;
    const payload = { id: id, method: method, params: params || {} };
    const self = this;
    return new Promise(function (resolve, reject) {
      self.pending.set(id, { resolve: resolve, reject: reject });
      self.ws.sendText(JSON.stringify(payload));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression: expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || "Runtime evaluation failed");
    }
    return result.result ? result.result.value : undefined;
  }

  close() {
    this.ws.close();
  }
}

function launchChrome(debugPort) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "shade-renderer-profile-"));
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--no-sandbox",
    "--user-data-dir=" + userDataDir,
    "--remote-debugging-port=" + debugPort,
    "about:blank"
  ];

  const child = spawn(DEFAULT_CHROME, args, {
    stdio: ["ignore", "pipe", "pipe"]
  });

  child.stderr.on("data", function () {
    // Keep stderr flowing to avoid backpressure; output is intentionally suppressed.
  });
  child.stdout.on("data", function () {});

  return {
    process: child,
    userDataDir: userDataDir
  };
}

async function connectToPage(debugPort) {
  const start = Date.now();
  while (Date.now() - start < 15000) {
    const pages = await waitForJson("http://127.0.0.1:" + debugPort + "/json/list", 1000);
    const pageTarget = pages.find(function (entry) { return entry.type === "page"; });
    if (pageTarget && pageTarget.webSocketDebuggerUrl) {
      const client = new CDPClient(pageTarget.webSocketDebuggerUrl);
      await client.connect();
      await client.send("Page.enable");
      await client.send("Runtime.enable");
      return client;
    }
    await delay(100);
  }
  throw new Error("No page target available from Chrome");
}

function toBrowserLiteral(value) {
  return JSON.stringify(value == null ? null : value);
}

async function waitForShadeReady(client, pageUrl) {
  await client.send("Page.navigate", { url: pageUrl });
  await client.evaluate(
    "(async function () {" +
      "var started = Date.now();" +
      "while (Date.now() - started < 60000) {" +
        "if (window.ShadeApp && window.__shadeReady) {" +
          "await window.__shadeReady;" +
          "return true;" +
        "}" +
        "await new Promise(function (resolve) { setTimeout(resolve, 50); });" +
      "}" +
      "throw new Error('Timed out waiting for Shade to initialize');" +
    "})()"
  );
}

function addFrameSuffix(name, frameNumber, width) {
  const ext = path.extname(name);
  const base = ext ? name.slice(0, -ext.length) : name;
  return base + "-f" + String(frameNumber).padStart(width, "0") + (ext || ".svg");
}

function computeFrameRange(totalFrames, args) {
  let start = args.frameStart != null ? Math.max(0, Math.floor(args.frameStart)) : 0;
  let end = args.frameEnd != null ? Math.min(totalFrames, Math.floor(args.frameEnd)) : totalFrames;

  if (args.shardCount != null) {
    const selectedCount = Math.max(0, end - start);
    const shardSize = Math.ceil(selectedCount / args.shardCount);
    const shardStart = start + args.shardIndex * shardSize;
    const shardEnd = Math.min(end, shardStart + shardSize);
    start = shardStart;
    end = shardEnd;
  }

  if (end < start) end = start;
  return { start: start, end: end };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const totalFrames = Math.max(1, Math.round(args.duration * args.fps));
  const frameRange = computeFrameRange(totalFrames, args);
  const outDir = path.resolve(args.out);
  const flowPath = args.flow ? path.resolve(args.flow) : null;
  const frameDigits = String(Math.max(1, totalFrames)).length;

  fs.mkdirSync(outDir, { recursive: true });

  const serverInfo = await startStaticServer(ROOT_DIR);
  const debugPort = await getFreePort();
  const chrome = launchChrome(debugPort);

  let client = null;
  try {
    client = await connectToPage(debugPort);
    const pageUrl = "http://127.0.0.1:" + serverInfo.port + "/index.html";
    await waitForShadeReady(client, pageUrl);

    if (flowPath) {
      const flowData = JSON.parse(fs.readFileSync(flowPath, "utf8"));
      await client.evaluate("window.ShadeApp.loadGraphData(" + toBrowserLiteral(flowData) + ")");
    }

    const manifest = {
      flow: flowPath,
      output: outDir,
      fps: args.fps,
      duration: args.duration,
      totalFrames: totalFrames,
      frameStart: frameRange.start,
      frameEnd: frameRange.end,
      width: args.width,
      height: args.height
    };
    if (args.shardCount != null) {
      manifest.shardIndex = args.shardIndex;
      manifest.shardCount = args.shardCount;
      fs.writeFileSync(
        path.join(outDir, "render-manifest-shard-" + args.shardIndex + ".json"),
        JSON.stringify(manifest, null, 2)
      );
      if (args.shardIndex === 0) {
        fs.writeFileSync(path.join(outDir, "render-manifest.json"), JSON.stringify(manifest, null, 2));
      }
    } else {
      fs.writeFileSync(path.join(outDir, "render-manifest.json"), JSON.stringify(manifest, null, 2));
    }

    for (let frame = frameRange.start; frame < frameRange.end; frame += 1) {
      const renderContext = {
        active: true,
        frame: frame,
        frameCount: totalFrames,
        timeSeconds: frame / args.fps,
        progress: totalFrames > 1 ? frame / (totalFrames - 1) : 0,
        fps: args.fps,
        durationSeconds: args.duration,
        outputWidth: args.width,
        outputHeight: args.height
      };

      const exportsList = await client.evaluate(
        "window.ShadeApp.renderSVGExports(" + toBrowserLiteral(renderContext) + ")"
      );

      if (!Array.isArray(exportsList) || exportsList.length === 0) {
        throw new Error("No SVG output nodes produced data for frame " + frame);
      }

      for (let i = 0; i < exportsList.length; i += 1) {
        const entry = exportsList[i];
        const fileName = addFrameSuffix(entry.name || ("output-" + i + ".svg"), frame + 1, frameDigits);
        fs.writeFileSync(path.join(outDir, fileName), entry.svg, "utf8");
      }

      console.log("Rendered frame " + (frame + 1) + " / " + totalFrames);
    }
  } finally {
    if (client) client.close();
    if (chrome && chrome.process) {
      chrome.process.kill("SIGTERM");
      await waitForChildExit(chrome.process, 3000);
    }
    if (chrome && chrome.userDataDir) {
      await removeDirectoryRetry(chrome.userDataDir, 5, 250);
    }
    if (serverInfo && serverInfo.server) {
      await new Promise(function (resolve) {
        serverInfo.server.close(function () { resolve(); });
      });
    }
  }
}

main().catch(function (err) {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
