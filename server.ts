import "dotenv/config";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import type { Request, Response } from "express";
import { GoogleGenAI, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

interface DialogueTurnInput {
  speaker: "عمر" | "سلمى";
  text: string;
  delivery?: string;
}

const TTS_DISK_CACHE_DIR = "/tmp/athar-tts-cache";
try {
  fs.mkdirSync(TTS_DISK_CACHE_DIR, { recursive: true });
} catch {
  // Ignore if /tmp is unavailable
}

// Bounded in-memory cache for synthesized WAV chapters to speed up replays
const ttsCache = new Map<string, string>();
const inFlightTts = new Map<string, Promise<string>>();
const MAX_TTS_CACHE = 32;
let flashTtsCooldownUntil = 0;

function setTtsCache(key: string, value: string): void {
  if (ttsCache.size >= MAX_TTS_CACHE) {
    const oldestKey = ttsCache.keys().next().value;
    if (oldestKey) {
      ttsCache.delete(oldestKey);
    }
  }
  ttsCache.set(key, value);
  try {
    fs.writeFileSync(path.join(TTS_DISK_CACHE_DIR, `${key}.b64`), value, "utf8");
  } catch {
    // Ignore disk cache write errors
  }
}

function getTtsCache(key: string): string | undefined {
  const mem = ttsCache.get(key);
  if (mem) return mem;
  try {
    const diskPath = path.join(TTS_DISK_CACHE_DIR, `${key}.b64`);
    if (fs.existsSync(diskPath)) {
      const val = fs.readFileSync(diskPath, "utf8");
      if (val) {
        ttsCache.set(key, val);
        return val;
      }
    }
  } catch {
    // Ignore disk cache read errors
  }
  return undefined;
}

function concatWavBuffers(wavBuffers: Buffer[]): Buffer {
  if (wavBuffers.length === 0) {
    throw new Error("No audio buffers to concatenate");
  }
  if (wavBuffers.length === 1) {
    return wavBuffers[0];
  }

  const first = wavBuffers[0];
  if (first.length < 44) {
    return Buffer.concat(wavBuffers);
  }

  const header = Buffer.from(first.subarray(0, 44));
  const pcmChunks = wavBuffers.map((buf) =>
    buf.length > 44 ? buf.subarray(44) : buf
  );
  const totalPcmBytes = pcmChunks.reduce((sum, chunk) => sum + chunk.length, 0);

  // Update RIFF chunk size (offset 4) and data subchunk size (offset 40)
  header.writeUInt32LE(36 + totalPcmBytes, 4);
  header.writeUInt32LE(totalPcmBytes, 40);

  return Buffer.concat([header, ...pcmChunks]);
}

function wavToMp3Buffer(wavBuffer: Buffer): Buffer {
  const id = crypto.randomBytes(6).toString("hex");
  const isWav =
    wavBuffer.length >= 4 && wavBuffer.subarray(0, 4).toString("ascii") === "RIFF";
  const tmpIn = path.join("/tmp", `athar-${id}.${isWav ? "wav" : "pcm"}`);
  const tmpOut = path.join("/tmp", `athar-${id}.mp3`);
  fs.writeFileSync(tmpIn, wavBuffer);
  try {
    const inArgs = isWav
      ? ["-i", tmpIn]
      : ["-f", "s16le", "-ar", "24000", "-ac", "1", "-i", tmpIn];
    execFileSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      ...inArgs,
      "-codec:a",
      "libmp3lame",
      "-ac",
      "1",
      "-ar",
      "24000",
      "-b:a",
      "80k",
      tmpOut,
    ]);
    return fs.readFileSync(tmpOut);
  } finally {
    if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
    if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
  }
}

function sanitizeForSpeech(text: string): string {
  return text
    .replace(/^(?:عمر|سلمى|Omar|Salma)\s*:\s*/i, "")
    .replace(/\{|\}/g, "")
    .replace(/\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return (
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("429") ||
    msg.includes("quota")
  );
}

function formatApiError(err: unknown, language: "ar" | "en" = "ar"): { status: number; message: string } {
  const rawMessage =
    err instanceof Error
      ? err.message
      : language === "en"
      ? "Unexpected error while connecting to the server."
      : "حدث خطأ غير متوقع أثناء الاتصال بالخادم.";

  if (
    rawMessage.includes("API_KEY_INVALID") ||
    rawMessage.includes("PERMISSION_DENIED") ||
    rawMessage.includes("403")
  ) {
    return {
      status: 403,
      message:
        language === "en"
          ? "API key verification failed. Please check GEMINI_API_KEY in Settings > Secrets."
          : "تعذّر التحقق من مفتاح الخدمة. يُرجى التأكد من إعداد مفتاح GEMINI_API_KEY في لوحة Settings > Secrets.",
    };
  }

  if (isQuotaError(err)) {
    return {
      status: 429,
      message:
        language === "en"
          ? "Temporary rate limit reached. Please wait a moment and try again, or select a billing-enabled API key in Settings > Secrets."
          : "تم تجاوز الحد المؤقت لطلبات الحصة المجانية. يُرجى الانتظار قليلاً ثم المحاولة مرة أخرى، أو اختيار مفتاح API مفعّل الفوترة من لوحة Settings > Secrets لزيادة الحصة.",
    };
  }

  return {
    status: 500,
    message: rawMessage,
  };
}

function buildVoiceStyle(
  isOmar: boolean,
  language: "ar" | "en",
  delivery?: string
): string {
  if (language === "en") {
    return isOmar
      ? `Clear, warm, respectful young Muslim male podcast host speaking Easy American English at a calm, unhurried, steady pace. Enunciate every word distinctly with natural pauses between sentences, avoiding fast connected speech.${delivery ? ` Tone: ${delivery}` : ""}`
      : `Clear, modest, warm young Muslim female podcast co-host speaking Easy American English at a calm, unhurried, steady pace. Enunciate every word distinctly with natural pauses between phrases, avoiding fast connected speech.${delivery ? ` Tone: ${delivery}` : ""}`;
  }
  return isOmar
    ? `Calm, respectful, articulate young Arab Muslim male podcast host speaking clear Arabic with warm thoughtful cadence.${delivery ? ` Tone: ${delivery}` : ""}`
    : `Modest, warm, articulate young Arab Muslim female podcast co-host speaking clear Arabic with gentle clarity.${delivery ? ` Tone: ${delivery}` : ""}`;
}

async function synthesizeBatchMultiSpeaker(
  turns: DialogueTurnInput[],
  language: "ar" | "en"
): Promise<Buffer> {
  const parts = turns.map((turn) => {
    const isOmar = turn.speaker === "عمر";
    const speakerId = isOmar ? "Omar" : "Salma";
    return {
      text: sanitizeForSpeech(turn.text),
      speechMetadata: {
        speaker: speakerId,
        style: buildVoiceStyle(isOmar, language, turn.delivery),
      },
    };
  });

  const response = await ttsAi.models.generateContent({
    model: "gemini-3.8-flash-tts",
    contents: [{ role: "user", parts }],
    config: {
      responseModalities: ["AUDIO"],
      speechConfig: {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: [
            {
              speaker: "Omar",
              voiceConfig: { prebuiltVoiceConfig: { voiceName: "Charon" } },
            },
            {
              speaker: "Salma",
              voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
            },
          ],
        },
      },
    },
  });

  const base64Audio =
    response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

  if (!base64Audio) {
    throw new Error(
      language === "en"
        ? "Audio model did not return valid audio data."
        : "لم يُرجِع نموذج الصوت بيانات صوتية صالحة."
    );
  }

  return Buffer.from(base64Audio, "base64");
}

async function synthesizeTurnLiteWithRetry(
  turn: DialogueTurnInput,
  language: "ar" | "en"
): Promise<Buffer> {
  const isOmar = turn.speaker === "عمر";
  const voiceName = isOmar ? "Charon" : "Kore";
  const cleaned = sanitizeForSpeech(turn.text);
  const style = buildVoiceStyle(isOmar, language, turn.delivery);

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ttsAi.models.generateContent({
        model: "gemini-3.8-flash-lite-tts",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: cleaned,
                speechMetadata: { style },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        throw new Error("Empty audio payload from lite TTS");
      }
      return Buffer.from(base64Audio, "base64");
    } catch (err) {
      lastErr = err;
      if (isQuotaError(err) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function synthesizeDialogueAudio(
  turns: DialogueTurnInput[],
  language: "ar" | "en"
): Promise<Buffer> {
  // Try flagship multi-speaker TTS first unless recently rate-limited
  if (Date.now() >= flashTtsCooldownUntil) {
    try {
      const batchSize = 8;
      const wavBuffers: Buffer[] = [];
      for (let i = 0; i < turns.length; i += batchSize) {
        const batch = turns.slice(i, i + batchSize);
        wavBuffers.push(await synthesizeBatchMultiSpeaker(batch, language));
      }
      return concatWavBuffers(wavBuffers);
    } catch (err) {
      if (!isQuotaError(err)) {
        throw err;
      }
      // Enter cooldown for flagship TTS and fall back seamlessly to high-throughput lite TTS
      flashTtsCooldownUntil = Date.now() + 90_000;
    }
  }

  // Fallback: synthesize per turn with gemini-3.8-flash-lite-tts using Charon (Omar) & Kore (Salma)
  const turnBuffers: Buffer[] = [];
  for (const turn of turns) {
    turnBuffers.push(await synthesizeTurnLiteWithRetry(turn, language));
  }
  return concatWavBuffers(turnBuffers);
}

async function createServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post("/api/podcast/tts", async (req: Request, res: Response) => {
    let lang: "ar" | "en" = "ar";
    try {
      const { turns, language } = req.body as {
        turns?: DialogueTurnInput[];
        language?: "ar" | "en";
      };
      lang = language === "en" ? "en" : "ar";

      if (!Array.isArray(turns) || turns.length === 0) {
        res.status(400).json({
          message:
            lang === "en"
              ? "Dialogue turns list is empty."
              : "قائمة الحوار المطلوب تحويلها للصوت فارغة.",
        });
        return;
      }

      if (turns.length > 14) {
        res.status(400).json({
          message:
            lang === "en"
              ? "Maximum 14 turns per chapter for optimal voice quality."
              : "الحد الأقصى للفقرة الواحدة ١٤ مداخلة لضمان جودة الصوت.",
        });
        return;
      }

      const normalized: DialogueTurnInput[] = turns.map((t) => ({
        speaker: t.speaker === "سلمى" ? "سلمى" : "عمر",
        text: String(t.text ?? "").slice(0, 1400),
        delivery: t.delivery ? String(t.delivery).slice(0, 120) : undefined,
      }));

      const cacheKey = crypto
        .createHash("sha256")
        .update(JSON.stringify({ format: "mp3", lang, normalized }))
        .digest("hex");

      const cached = getTtsCache(cacheKey);
      if (cached) {
        res.json({ audioBase64: cached, mimeType: "audio/mpeg", cached: true });
        return;
      }

      let pending = inFlightTts.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          const combinedWav = await synthesizeDialogueAudio(normalized, lang);
          const mp3Buf = wavToMp3Buffer(combinedWav);
          const audioBase64 = mp3Buf.toString("base64");
          setTtsCache(cacheKey, audioBase64);
          return audioBase64;
        })();
        inFlightTts.set(cacheKey, pending);
      }

      try {
        const audioBase64 = await pending;
        res.json({ audioBase64, mimeType: "audio/mpeg", cached: false });
      } finally {
        inFlightTts.delete(cacheKey);
      }
    } catch (err) {
      const { status, message } = formatApiError(err, lang);
      res.status(status).json({ message });
    }
  });

  app.post("/api/podcast/generate-segment", async (req: Request, res: Response) => {
    let lang: "ar" | "en" = "ar";
    try {
      const { topic, tafsirFocus, styleMode, surahName, language } = req.body as {
        topic?: string;
        tafsirFocus?: string;
        styleMode?: string;
        surahName?: string;
        language?: "ar" | "en";
      };
      lang = language === "en" ? "en" : "ar";

      const cleanTopic = String(topic ?? "").trim().slice(0, 300);
      if (!cleanTopic) {
        res.status(400).json({
          message:
            lang === "en"
              ? "Please write a topic or reflection question first."
              : "يُرجى كتابة الفكرة أو السؤال الشبابي المطلوب توليد حوار حوله.",
        });
        return;
      }

      const selectedSurah = String(surahName || "سورة النازعات (١٥–٢٦)").slice(0, 120);
      const selectedTafsir = String(
        tafsirFocus || (lang === "en" ? "Ibn Kathir and Al-Sa'di" : "ابن كثير والسعدي")
      ).slice(0, 120);
      const selectedStyle = String(
        styleMode || (lang === "en" ? "Calm, relatable Easy American English" : "شبابي قريب من الواقع")
      ).slice(0, 120);

      const prompt =
        lang === "en"
          ? `You are producing an Islamic youth podcast called "Athar & Tadabbur" hosted by two respectful young Muslims: Omar and Salma.
Write a new dialogue chapter about ${selectedSurah}, focusing on this topic/question: "${cleanTopic}".
Trusted Tafsir references to cite accurately: ${selectedTafsir}.
Tone/Style: ${selectedStyle}.

Strict Guidelines:
1. Maintain full Islamic dialogue etiquette (adab): respectful, calm, dignified mutual respect, no flirting or slanginess, starting respectfully.
2. Language: Clear, simple, Easy American English suitable for learners and everyday listeners. Use short, clear sentences and simple vocabulary so it sounds natural and easy to understand when spoken aloud.
3. Never start any turn's text with "Omar:" or "Salma:" (only put the spoken words in "text", and use "عمر" or "سلمى" in the "speaker" field).
4. Ground the reflections accurately in trusted Tafsir (Ibn Kathir, Al-Sa'di, Al-Tabari, Al-Qurtubi).
5. Include 6 balanced turns (3 for Omar "عمر", 3 for Salma "سلمى") and end with a reflection question for listeners.`
          : `أنت معدّ برنامج بودكاست إسلامي شبابي راقٍ بعنوان "أثر وتدبّر".
اكتب محوراً حوارياً جديداً بين الشاب "عمر" والفتاة "سلمى" حول ${selectedSurah}.
موضوع المحور أو التساؤل المطلوب معالجته: "${cleanTopic}"
كتب التفسير المعتمدة التي يجب الاستناد إليها وذكر نص معناها بدقة: ${selectedTafsir}
الأسلوب: ${selectedStyle}

الضوابط الشرعية والأسلوبية الصارمة:
1. الالتزام التام بالآداب الإسلامية في الحوار بين شاب وفتاة: جدية هادئة، احترام متبادل، ألقاب مهذبة، خلو تام من المزاح المبتذل أو الخروج عن وقار الحديث القرآني.
2. لغة عربية شبابية واضحة وسلسة ومشجعة (فصحى ميسّرة معاصرة).
3. لا تبدأ نص المداخلة باسم المتحدث (لا تكتب "عمر:" أو "سلمى:" داخل نص "text").
4. الاستشهاد الصريح والدقيق من كتب التفسير المعتمدة (ابن كثير، السعدي، الطبري، القرطبي).
5. أن يتضمن الحوار 6 مداخلات متوازنة (3 لعمر و3 لسلمى)، وتُختتم الفقرة بسؤال تدبري يوجّهانه للمستمعين.
6. استخدم في حقل speaker القيمة "عمر" أو "سلمى" فقط.`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              versesRange: { type: Type.STRING },
              summary: { type: Type.STRING },
              turns: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    speaker: { type: Type.STRING, description: "عمر or سلمى" },
                    text: { type: Type.STRING },
                    tafsirSource: { type: Type.STRING },
                  },
                  required: ["speaker", "text"],
                },
              },
              tafsirQuote: {
                type: Type.OBJECT,
                properties: {
                  book: { type: Type.STRING },
                  excerpt: { type: Type.STRING },
                },
                required: ["book", "excerpt"],
              },
              listenerPrompt: { type: Type.STRING },
            },
            required: ["title", "versesRange", "summary", "turns", "tafsirQuote", "listenerPrompt"],
          },
        },
      });

      const raw = (response.text ?? "{}").trim();
      res.json(JSON.parse(raw));
    } catch (err) {
      const { status, message } = formatApiError(err, lang);
      res.status(status).json({ message });
    }
  });

  app.post("/api/podcast/reflect", async (req: Request, res: Response) => {
    let lang: "ar" | "en" = "ar";
    try {
      const { authorName, lessonTag, commentText, language, surahName } = req.body as {
        authorName?: string;
        lessonTag?: string;
        commentText?: string;
        language?: "ar" | "en";
        surahName?: string;
      };
      lang = language === "en" ? "en" : "ar";

      const cleanComment = String(commentText ?? "").trim().slice(0, 600);
      if (!cleanComment) {
        res.status(400).json({
          message:
            lang === "en"
              ? "Please write your reflection or experience first."
              : "يُرجى كتابة تأملك أو تجربتك أولاً.",
        });
        return;
      }

      const speakerName = String(
        authorName || (lang === "en" ? "a listener" : "أحد المستمعين")
      ).slice(0, 60);
      const tag = String(lessonTag || "Tadabbur").slice(0, 80);
      const surahLabel = String(surahName || "Surah An-Nazi'at").slice(0, 100);

      const prompt =
        lang === "en"
          ? `At the end of the "Athar & Tadabbur" podcast episode on ${surahLabel}, a listener shared a reflection:
Listener Name: ${speakerName}
Lesson Chosen: ${tag}
Comment: "${cleanComment}"

Write a short, warm, respectful dual-host reply from Omar and Salma in Easy American English (simple, clear sentences), adhering strictly to Islamic etiquette. Connect their reflection to a verse from ${surahLabel} and a brief insight from a trusted Tafsir book (Ibn Kathir, Al-Sa'di, Al-Tabari, or Al-Qurtubi), and end with a kind dua.`
          : `في ختام حلقة بودكاست "أثر وتدبّر" حول ${surahLabel}، شارك المستمع بتعليق:
الاسم: ${speakerName}
المحور المختار: ${tag}
التعليق والتجربة: "${cleanComment}"

اكتب تعقيباً مشتركاً ومقتضباً (مداخلة من عمر ثم مداخلة من سلمى) بأسلوب شبابي ملتزم بالآداب الإسلامية، يثنيان فيه على مشاركة المستمع بأدب ولطف، ويربطان تجربته بآية من السورة وبمعنى من كتب التفسير المعتمدة (ابن كثير أو السعدي أو الطبري أو القرطبي)، مع دعوة طيبة بالتوفيق والثبات.`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              omarReply: { type: Type.STRING },
              salmaReply: { type: Type.STRING },
              referencedVerse: { type: Type.STRING },
            },
            required: ["omarReply", "salmaReply", "referencedVerse"],
          },
        },
      });

      const raw = (response.text ?? "{}").trim();
      res.json(JSON.parse(raw));
    } catch (err) {
      const { status, message } = formatApiError(err, lang);
      res.status(status).json({ message });
    }
  });

  const publicAudioPath = path.resolve(__dirname, "public", "audio");
  app.use("/audio", express.static(publicAudioPath));
  app.use("/audio", (_req: Request, res: Response) => {
    res.status(404).json({ message: "Audio file not found." });
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
