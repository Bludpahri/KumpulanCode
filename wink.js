*  Author     : Jeselynn
 *  WA Channel : https://whatsapp.com/channel/0029VbCGZBo2UPBAypTlCh2L
 *  Telegram   : t.me/jeselynn
 *  PHONE      : 62 89696382666
 *  GitHub     : https://github.com/Bludpahri
 *  WA Group   : https://chat.whatsapp.com/CI1uGjhBEelBMFqkOxbmzT?s=cl&p=a&iam=2
 */

"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

let render = null;
try {
  ({ render } = require("wink-ai"));
} catch {}

function findMedia(message) {
  if (!message || typeof message !== "object") return null;
  if (message.imageMessage) return { kind: "image", node: message.imageMessage, message };
  if (message.videoMessage) return { kind: "video", node: message.videoMessage, message };
  const doc = message.documentMessage;
  if (doc?.mimetype?.startsWith("image/")) return { kind: "image", node: doc, message };
  if (doc?.mimetype?.startsWith("video/")) return { kind: "video", node: doc, message };
  const wrappers = [
    message.ephemeralMessage?.message,
    message.viewOnceMessage?.message,
    message.viewOnceMessageV2?.message,
    message.viewOnceMessageV2Extension?.message,
    message.documentWithCaptionMessage?.message,
  ];
  for (const inner of wrappers) {
    const found = findMedia(inner);
    if (found) return found;
  }
  return null;
}

function getQuotedMessage(m) {
  const msg = m?.message || {};
  const containers = [
    msg.extendedTextMessage,
    msg.imageMessage,
    msg.videoMessage,
    msg.documentMessage,
    msg.audioMessage,
    msg.stickerMessage,
    msg.ephemeralMessage?.message?.extendedTextMessage,
    msg.viewOnceMessage?.message?.imageMessage,
    msg.viewOnceMessage?.message?.videoMessage,
  ];
  for (const container of containers) {
    const quoted = container?.contextInfo?.quotedMessage;
    if (quoted) return quoted;
  }
  return m?.quoted?.message || m?.quotedMessage || null;
}

async function downloadMedia(media, m) {
  const quoted = m?.quoted;
  if (typeof quoted?.download === "function") return quoted.download();
  if (typeof m?.download === "function" && findMedia(m.message)) return m.download();

  const baileys = require("@whiskeysockets/baileys");
  if (typeof baileys.downloadContentFromMessage === "function") {
    const stream = await baileys.downloadContentFromMessage(media.node, media.kind);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
  }
  if (typeof baileys.downloadMediaMessage === "function") {
    return baileys.downloadMediaMessage(
      { key: m.key, message: media.message }, "buffer", {});
  }
  throw new Error("Baileys download function not found");
}

function run(cmd, args, timeoutMs = 600000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => { proc.kill("SIGKILL"); reject(new Error(cmd + " timeout")); }, timeoutMs);
    proc.stdout.on("data", (d) => { out += d; });
    proc.stderr.on("data", (d) => { err += d; });
    proc.on("error", (e) => { clearTimeout(timer); reject(e); });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(cmd + " gagal: " + err.slice(-300)));
    });
  });
}

async function probeVideo(file) {
  const out = await run("ffprobe", [
    "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=codec_name,width,height,pix_fmt",
    "-show_entries", "format=duration",
    "-of", "json", file,
  ], 30000);
  const data = JSON.parse(out);
  const stream = data.streams?.[0];
  const duration = Number(data.format?.duration || 0);
  if (!stream || !(duration > 0)) throw new Error("Hasil Wink bukan video valid");
  return { ...stream, duration };
}

async function normalizeVideo(input, output) {
  const info = await probeVideo(input);
  const waSafe = info.codec_name === "h264" && info.pix_fmt === "yuv420p";
  if (waSafe) {
    try {
      await run("ffmpeg", ["-y", "-i", input, "-c", "copy",
        "-movflags", "+faststart", output]);
      await probeVideo(output);
      return output;
    } catch {}
  }
  await run("ffmpeg", [
    "-y", "-i", input,
    "-map", "0:v:0", "-map", "0:a?",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-pix_fmt", "yuv420p", "-profile:v", "high",
    "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
    "-movflags", "+faststart", "-threads", "2", output,
  ]);
  await probeVideo(output);
  return output;
}

module.exports = {
  command: ["hdv2"],
  help: ["hdv2 (reply foto/video)"],
  tags: ["ai", "tools"],
  handler: async (sock, m, { from }) => {
    if (!render) {
      return sock.sendMessage(from, {
        text: "Package belum terinstall. Jalankan di folder bot:\nnpm i wink-ai",
      }, { quoted: m });
    }
    const media = findMedia(getQuotedMessage(m)) || findMedia(m.message);
    if (!media) {
      return sock.sendMessage(from, {
        text: "Reply foto atau video-nya, lalu ketik .hdv2",
      }, { quoted: m });
    }
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wink-"));
    try {
      await sock.sendMessage(from, { react: { text: "⏳", key: m.key } }).catch(() => {});
      await sock.sendMessage(from, {
        text: "⏳ Lagi di-HD-in pakai Wink AI, tunggu ya. Foto biasanya 30-60 detik, video bisa beberapa menit.",
      }, { quoted: m });

      const buffer = await downloadMedia(media, m);
      if (!buffer || buffer.length < 1024) throw new Error("File media kosong atau rusak");
      if (buffer.length > 50 * 1024 * 1024) throw new Error("File terlalu besar, maksimal 50 MB");

      const ext = media.kind === "image" ? ".jpg" : ".mp4";
      const input = path.join(dir, "input" + ext);
      const output = path.join(dir, "output" + ext);
      await fs.writeFile(input, buffer);

      const options = media.kind === "image"
        ? { feature: "ai-uhd", output: { file: output } }
        : { level: 2, output: { file: output } };

      const started = Date.now();
      const result = await render(input, options);
      let finalFile = output;
      if (media.kind === "video") {
        finalFile = path.join(dir, "final.mp4");
        await normalizeVideo(output, finalFile);
      }
      const outBuffer = await fs.readFile(finalFile);
      const seconds = Math.round((Date.now() - started) / 1000);
      const profiles = result?.result?.media_profiles || {};
      const size = profiles.media_data_width
        ? profiles.media_data_width + "x" + profiles.media_data_height
        : "";
      const caption = "✅ *Wink HD*" + (size ? "\n📐 " + size : "") +
        "\n📦 " + (outBuffer.length / 1024 / 1024).toFixed(2) + " MB" +
        "\n⏱️ " + seconds + " detik";

      if (media.kind === "image") {
        await sock.sendMessage(from, { image: outBuffer, caption }, { quoted: m });
      } else if (outBuffer.length <= 60 * 1024 * 1024) {
        await sock.sendMessage(from, { video: outBuffer, caption, mimetype: "video/mp4" }, { quoted: m });
      } else {
        await sock.sendMessage(from, {
          document: outBuffer, caption, mimetype: "video/mp4", fileName: "wink-hd.mp4",
        }, { quoted: m });
      }
      await sock.sendMessage(from, { react: { text: "✅", key: m.key } }).catch(() => {});
    } catch (err) {
      await sock.sendMessage(from, { react: { text: "❌", key: m.key } }).catch(() => {});
      await sock.sendMessage(from, {
        text: "❌ HD gagal: " + String(err.message || err).slice(0, 400),
      }, { quoted: m });
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  },
};
