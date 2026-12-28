 *  Author     : Jeselynn
 *  WA Channel : https://whatsapp.com/channel/0029VbCGZBo2UPBAypTlCh2L
 *  Telegram   : t.me/jeselynn
 *  PHONE      : 62 89696382666
 *  GitHub     : https://github.com/Bludpahri
 *  WA Group   : https://chat.whatsapp.com/CI1uGjhBEelBMFqkOxbmzT?s=cl&p=a&iam=2
 */`

const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const INSTANCES = [
  "https://yt.chocolatemoo53.com",
  "https://eu.yt.chocolatemoo53.com",
  "https://inv.nadeko.net",
  "https://invidious.nerdvpn.de",
  "https://invidious.tiekoetter.com"
];
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36";
const MAX_BYTES = 200 * 1024 * 1024;
const INFO_CACHE = new Map();
const CACHE_TTL = 5 * 60 * 1000;

function videoId(input) {
  const text = String(input || "").trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
  const url = new URL(text);
  const id =
    url.searchParams.get("v") ||
    url.pathname.match(/\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{11})/)?.[1] ||
    (url.hostname.includes("youtu.be")
      ? url.pathname.split("/").filter(Boolean)[0]
      : null);
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("link youtube tidak valid");
  return id;
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA },
      signal: controller.signal
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function normalize(raw, progressive, api) {
  const type = raw.type || "";
  const qualityLabel = String(raw.qualityLabel || "");
  const resolution = String(raw.resolution || "").split("x").map(Number);
  const height =
    Number(qualityLabel.match(/(\d{3,4})p/)?.[1]) ||
    (resolution.length === 2 ? Math.min(resolution[0], resolution[1]) : 0) ||
    Number(raw.height) ||
    0;
  const fps =
    Number(qualityLabel.match(/p(\d{2,3})/)?.[1]) ||
    Number(raw.fps) ||
    30;
  const streamUrl = new URL(raw.url, api);
  const xtags = streamUrl.searchParams.get("xtags") || "";
  const track = raw.audioTrack || {};
  const trackName = String(track.displayName || track.id || "");
  const isOriginal =
    xtags.includes("acont=original") ||
    track.audioIsDefault === true ||
    /original/i.test(trackName);
  const isDubbed =
    xtags.includes("acont=dubbed") ||
    raw.isAutoDubbed === true ||
    /dubbed/i.test(trackName);
  return {
    url: streamUrl.href,
    isOriginal,
    isDubbed,
    isDrc: xtags.includes("drc=1"),
    trackName,
    type,
    container: raw.container || (type.includes("mp4") ? "mp4" : ""),
    height,
    fps,
    qualityLabel,
    bitrate: Number(raw.bitrate) || 0,
    audioBitrate: type.startsWith("audio/")
      ? Math.round((Number(raw.bitrate) || 0) / 1000)
      : 0,
    hasVideo: type.startsWith("video/"),
    hasAudio: progressive || type.startsWith("audio/"),
    audioOnly: type.startsWith("audio/")
  };
}

async function getInfo(id, api, local) {
  const data = await fetchJson(
    api + "/api/v1/videos/" + id + (local ? "?local=true" : "")
  );
  const formats = [
    ...(data.formatStreams || []).map((f) => normalize(f, true, api)),
    ...(data.adaptiveFormats || []).map((f) => normalize(f, false, api))
  ].filter((f) => f.url);
  if (!formats.length) throw new Error("format kosong");
  return {
    api,
    local,
    title: data.title || id,
    author: data.author || "-",
    thumbnail: data.videoThumbnails?.slice(-1)[0]?.url,
    duration: Number(data.lengthSeconds) || 0,
    formats
  };
}

async function fetchRange(url, start, end, timeoutMs = 30000) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res;
      try {
        res = await fetch(url, {
          headers: {
            "User-Agent": UA,
            Accept: "*/*",
            Range: "bytes=" + start + "-" + end
          },
          signal: controller.signal
        });
      } finally {
        clearTimeout(timer);
      }
      if (res.ok) return res;
      lastError = new Error("download gagal HTTP " + res.status);
      if (res.status === 403 || res.status === 404) break;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("download gagal");
}

async function downloadStream(url) {
  const controller = new AbortController();
  let stallTimer = setTimeout(() => controller.abort(), 60000);
  const resetStall = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => controller.abort(), 60000);
  };
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "*/*" },
      signal: controller.signal
    });
    if (!res.ok) throw new Error("download gagal HTTP " + res.status);
    const total = Number(res.headers.get("content-length")) || 0;
    if (total > MAX_BYTES) throw new Error("file lebih dari 200 MB");
    if (!res.body) {
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length > MAX_BYTES) throw new Error("file lebih dari 200 MB");
      return buffer;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      resetStall();
      received += value.length;
      if (received > MAX_BYTES) {
        controller.abort();
        throw new Error("file lebih dari 200 MB");
      }
      chunks.push(Buffer.from(value));
    }
    if (!received) throw new Error("download kosong");
    return Buffer.concat(chunks, received);
  } finally {
    clearTimeout(stallTimer);
  }
}

async function downloadRanges(url) {
  const chunkSize = 512 * 1024;
  const parts = [];
  let start = 0;
  let total = Infinity;
  while (start < total) {
    const end = Math.min(start + chunkSize - 1, total - 1);
    const res = await fetchRange(url, start, end, 60000);
    const range = res.headers.get("content-range") || "";
    const parsedTotal = Number(range.split("/")[1]);
    if (Number.isFinite(parsedTotal) && parsedTotal > 0) total = parsedTotal;
    if (total > MAX_BYTES) throw new Error("file lebih dari 200 MB");
    const buffer = Buffer.from(await res.arrayBuffer());
    if (!buffer.length) break;
    parts.push(buffer);
    start += buffer.length;
    if (res.status === 200) break;
    if (!Number.isFinite(total) && buffer.length < chunkSize) break;
  }
  if (!parts.length) throw new Error("download kosong");
  return Buffer.concat(parts);
}

async function downloadBuffer(url) {
  try {
    return await downloadStream(url);
  } catch (streamError) {
    if (/HTTP 403|HTTP 404|200 MB/.test(streamError.message)) throw streamError;
    return await downloadRanges(url);
  }
}

function ffmpeg(args, stdinBuffer) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.env.FFMPEG_PATH || "ffmpeg", args, {
      stdio: [stdinBuffer ? "pipe" : "ignore", "pipe", "pipe"]
    });
    if (stdinBuffer) {
      proc.stdin.on("error", () => {});
      proc.stdin.end(stdinBuffer);
    }
    const chunks = [];
    let total = 0;
    let stderr = "";
    proc.on("error", (err) =>
      reject(
        err.code === "ENOENT"
          ? new Error("ffmpeg tidak ketemu, install ffmpeg dulu")
          : err
      )
    );
    proc.stdout.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BYTES) {
        proc.kill("SIGKILL");
        reject(new Error("file lebih dari 200 MB"));
        return;
      }
      chunks.push(chunk);
    });
    proc.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-1000);
    });
    proc.on("close", (code) =>
      code === 0 && chunks.length
        ? resolve(Buffer.concat(chunks))
        : reject(new Error("ffmpeg gagal: " + stderr.trim().slice(-300)))
    );
  });
}

const cleanName = (name) =>
  String(name || "youtube").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);

function audioCandidates(formats, target, mp4Only) {
  const rank = (f) => (f.isOriginal ? 0 : f.isDubbed ? 2 : 1);
  return formats
    .filter((f) => f.audioOnly && (!mp4Only || f.container === "mp4" || f.type.includes("mp4")))
    .sort((a, b) =>
      rank(a) - rank(b) ||
      Number(a.isDrc) - Number(b.isDrc) ||
      Math.abs(a.audioBitrate - target) - Math.abs(b.audioBitrate - target)
    );
}

function formatLabel(format) {
  if (!format.height) return format.qualityLabel || "unknown";
  return format.height + "p" + (format.fps > 30 ? format.fps : "");
}

function availableLabels(formats) {
  const labels = formats
    .filter((f) => f.hasVideo && f.height)
    .sort((a, b) => b.height - a.height || b.fps - a.fps)
    .map(formatLabel);
  return [...new Set(labels)].join(", ") || "-";
}

function videoScore(format, target) {
  if (!format.height) return 999999;
  const diff = format.height - target;
  let score;
  if (diff === 0) score = 0;
  else if (diff < 0) score = Math.abs(diff);
  else score = diff * 1.5 + 60;
  if (format.container !== "mp4") score += 25;
  if (format.fps > 60) score += 10;
  return score;
}

function codecRank(format) {
  if (format.type.includes("avc1")) return 0;
  if (format.type.includes("vp9") || format.type.includes("vp09")) return 1;
  if (format.type.includes("av01")) return 2;
  return 3;
}

function videoCandidates(formats, target, progressive, duration) {
  const seen = new Set();
  return formats
    .filter((f) =>
      f.hasVideo &&
      f.height > 0 &&
      (progressive ? f.hasAudio : !f.hasAudio)
    )
    .map((f) => ({
      ...f,
      estimatedBytes: duration && f.bitrate ? (f.bitrate / 8) * duration : 0
    }))
    .sort((a, b) =>
      Number(a.estimatedBytes > MAX_BYTES) - Number(b.estimatedBytes > MAX_BYTES) ||
      videoScore(a, target) - videoScore(b, target) ||
      codecRank(a) - codecRank(b) ||
      b.bitrate - a.bitrate
    )
    .filter((f) => {
      const key = f.height + "p" + f.fps;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
}

async function notify(onProgress, text) {
  if (!onProgress) return;
  try {
    await onProgress(text);
  } catch {}
}

async function downloadFromInfo(info, type, quality, onProgress) {
  const name = cleanName(info.title);
  const errors = [];

  if (type === "mp3" || type === "m4a") {
    const bitrate = [64, 96, 128, 192, 256, 320].includes(quality) ? quality : 128;
    const candidates = audioCandidates(info.formats, bitrate, type === "m4a");
    if (!candidates.length) throw new Error("audio tidak tersedia");
    for (const audio of candidates) {
      try {
        const source = await downloadBuffer(audio.url);
        if (type === "m4a") {
          return {
            info,
            buffer: source,
            filename: name + ".m4a",
            mimetype: "audio/mp4",
            label: audio.audioBitrate + "kbps"
          };
        }
        const buffer = await ffmpeg([
          "-hide_banner", "-loglevel", "error",
          "-i", "pipe:0",
          "-vn", "-threads", "0", "-codec:a", "libmp3lame", "-b:a", bitrate + "k",
          "-f", "mp3", "pipe:1"
        ], source);
        return {
          info,
          buffer,
          filename: name + ".mp3",
          mimetype: "audio/mpeg",
          label: bitrate + "kbps"
        };
      } catch (err) {
        errors.push(err.message);
      }
    }
    throw new Error(errors.join(" | "));
  }

  const targetHeight = quality || 720;
  const progressive = videoCandidates(info.formats, targetHeight, true, info.duration);
  const videoOnly = videoCandidates(info.formats, targetHeight, false, info.duration);
  const audios = audioCandidates(info.formats, 96, false).slice(0, 2);
  const candidates = [
    ...progressive.map((format) => ({ format, progressive: true })),
    ...videoOnly.map((format) => ({ format, progressive: false }))
  ].sort((a, b) =>
    videoScore(a.format, targetHeight) - videoScore(b.format, targetHeight) ||
    Number(b.progressive) - Number(a.progressive) ||
    b.format.bitrate - a.format.bitrate
  ).slice(0, 3);

  if (!candidates.length) {
    throw new Error(
      "no video format found, available: " + availableLabels(info.formats)
    );
  }

  const best = candidates[0].format;
  const tooBig = info.formats.some((f) =>
    f.hasVideo && f.height === targetHeight &&
    info.duration && f.bitrate && (f.bitrate / 8) * info.duration > MAX_BYTES
  );
  if (tooBig && best.height < targetHeight) {
    await notify(
      onProgress,
      "> `" + targetHeight + "p is over 200 MB for this video, using " +
        formatLabel(best) + " instead`"
    );
  } else if (best.height !== targetHeight || best.fps > 30) {
    await notify(
      onProgress,
      "> `" + targetHeight + "p exact not available, using closest " +
        formatLabel(best) + ". Available: " + availableLabels(info.formats) + "`"
    );
  } else {
    await notify(onProgress, "> `found " + formatLabel(best) + ", downloading...`");
  }

  for (let index = 0; index < candidates.length; index++) {
    const { format: vid, progressive: isProgressive } = candidates[index];
    if (index > 0) {
      await notify(
        onProgress,
        "> `previous format failed (" +
          String(errors[errors.length - 1] || "").slice(0, 80) +
          "), trying " + formatLabel(vid) + "...`"
      );
    }
    if (isProgressive) {
      try {
        return {
          info,
          buffer: await downloadBuffer(vid.url),
          filename: name + "-" + formatLabel(vid) + ".mp4",
          mimetype: "video/mp4",
          label: formatLabel(vid)
        };
      } catch (err) {
        errors.push(formatLabel(vid) + ": " + err.message);
        continue;
      }
    }
    if (!audios.length) {
      errors.push(formatLabel(vid) + ": audio not available");
      continue;
    }
    let cachedVideo = null;
    for (const audio of audios) {
      const stamp = Date.now() + "-" + Math.random().toString(36).slice(2);
      const videoFile = path.join(os.tmpdir(), "yt-" + stamp + "-video.bin");
      const audioFile = path.join(os.tmpdir(), "yt-" + stamp + "-audio.bin");
      try {
        if (!cachedVideo) {
          cachedVideo = await downloadBuffer(vid.url);
          await fs.writeFile(audioFile, await downloadBuffer(audio.url));
        } else {
          await fs.writeFile(audioFile, await downloadBuffer(audio.url));
        }
        const videoBuffer = cachedVideo;
        await fs.writeFile(videoFile, videoBuffer);
        const copyCodecs = vid.container === "mp4";
        const buffer = await ffmpeg([
          "-hide_banner", "-loglevel", "error",
          "-i", videoFile,
          "-i", audioFile,
          "-map", "0:v:0", "-map", "1:a:0",
          ...(copyCodecs
            ? ["-c", "copy"]
            : ["-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac"]),
          "-movflags", "frag_keyframe+empty_moov+faststart",
          "-f", "mp4", "pipe:1"
        ]);
        return {
          info,
          buffer,
          filename: name + "-" + formatLabel(vid) + ".mp4",
          mimetype: "video/mp4",
          label: formatLabel(vid)
        };
      } catch (err) {
        errors.push(formatLabel(vid) + ": " + err.message);
      } finally {
        await fs.unlink(videoFile).catch(() => {});
        await fs.unlink(audioFile).catch(() => {});
      }
    }
  }
  throw new Error(
    "all video formats failed (" + availableLabels(info.formats) + "): " +
      errors.slice(0, 4).join(" | ")
  );
}

async function getInfoFast(id) {
  const cached = INFO_CACHE.get(id);
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.info;

  const attempts = [
    ...INSTANCES.slice(0, 2).map((api) => ({ api, local: true })),
    ...INSTANCES.slice(2).map((api) => ({ api, local: true })),
    ...INSTANCES.map((api) => ({ api, local: false }))
  ];
  const errors = [];

  for (let index = 0; index < attempts.length; index += 2) {
    const batch = attempts.slice(index, index + 2);
    try {
      const info = await Promise.any(
        batch.map(({ api, local }) => getInfo(id, api, local))
      );
      INFO_CACHE.set(id, { at: Date.now(), info });
      if (INFO_CACHE.size > 50) INFO_CACHE.delete(INFO_CACHE.keys().next().value);
      return info;
    } catch (err) {
      errors.push(...(err.errors || [err]).map((item) => item.message));
    }
  }
  throw new Error("all sources failed: " + errors.slice(0, 4).join(" | "));
}

async function download(input, type, quality, onProgress) {
  const id = videoId(input);
  const info = await getInfoFast(id);
  try {
    return await downloadFromInfo(info, type, quality, onProgress);
  } catch (firstError) {
    if (!/403|404|all sources|format kosong/.test(firstError.message)) throw firstError;
    INFO_CACHE.delete(id);
    await notify(onProgress, "> `source failed, trying another source...`");
    const freshInfo = await getInfoFast(id);
    if (freshInfo === info) throw firstError;
    return await downloadFromInfo(freshInfo, type, quality, onProgress);
  }
}

function getText(m) {
  return (
    m.message?.conversation ||
    m.message?.extendedTextMessage?.text ||
    m.message?.imageMessage?.caption ||
    m.message?.videoMessage?.caption ||
    ""
  );
}

module.exports = {
  command: ["yt"],
  handler: async (sock, m, { from }) => {
    const rest = getText(m).trim().replace(/^\S+\s*/, "");
    const [left = "", right = ""] = rest.split("|").map((part) => part.trim());
    const url = left.split(/\s+/).find((part) => part.includes("youtu"));
    const option = right.toLowerCase();
    const number = Number(option.match(/\d{2,4}/)?.[0]) || null;
    const lowest = /rendah|low|terendah/.test(option);
    const type = option.includes("mp4")
      ? "mp4"
      : option.includes("m4a")
        ? "m4a"
        : "mp3";
    const quality =
      type === "mp4" ? (lowest ? 144 : number || 720) : lowest ? 64 : number || 128;

    if (!url) {
      return await sock.sendMessage(from, {
        text: "> `usage: .yt <youtube link> | mp3`"
      }, { quoted: m });
    }

    try {
      await sock.sendMessage(from, {
        text: `> \`downloading ${type} ${quality}${type === "mp4" ? "p" : "kbps"}, wait...\``
      }, { quoted: m });

      const result = await download(url, type, quality, async (text) => {
        await sock.sendMessage(from, { text }, { quoted: m });
      });
      const caption = `> *${result.info.title}*\n> \`${type} ${result.label}\``;

      if (type === "mp4" && result.buffer.length <= 60 * 1024 * 1024) {
        try {
          return await sock.sendMessage(from, {
            video: result.buffer,
            mimetype: result.mimetype,
            fileName: result.filename,
            caption
          }, { quoted: m });
        } catch {
          await sock.sendMessage(from, {
            text: "> `video send failed, sending as document...`"
          }, { quoted: m });
        }
      }
      if (type !== "mp4") {
        return await sock.sendMessage(from, {
          audio: result.buffer,
          mimetype: result.mimetype,
          fileName: result.filename,
          ptt: false
        }, { quoted: m });
      }
      return await sock.sendMessage(from, {
        document: result.buffer,
        mimetype: result.mimetype,
        fileName: result.filename,
        caption
      }, { quoted: m });
    } catch (err) {
      return await sock.sendMessage(from, {
        text: `> \`failed: ${String(err.message || err).slice(0, 500)}\``
      }, { quoted: m });
    }
  }
};