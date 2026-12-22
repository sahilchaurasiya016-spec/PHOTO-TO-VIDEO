import crypto from "crypto";
import dotenv from "dotenv";
import express from "express";
import path from "path";
import { GoogleGenAI } from "@google/genai";

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32);

function stripHttpOptions(val: any): any {
  if (!val || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map(stripHttpOptions);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    if (
      k === "httpOptions" ||
      k === "http_options" ||
      k === "abortSignal" ||
      k === "abort_signal" ||
      k === "__proto__" ||
      k === "constructor" ||
      k === "prototype" ||
      k === "cachedContent" ||
      k === "cached_content" ||
      k === "fileSearch" ||
      k === "file_search" ||
      k === "fileSearchStoreNames" ||
      k === "file_search_store_names" ||
      k === "corpora" ||
      k === "semanticRetriever" ||
      k === "semantic_retriever" ||
      k === "previous_interaction_id" ||
      k === "previousInteractionId" ||
      k === "environment" ||
      k === "environment_id" ||
      k === "environmentId" ||
      k === "safetySettings" ||
      k === "safety_settings" ||
      k === "fileData" ||
      k === "file_data"
    ) {
      continue;
    }
    out[k] = stripHttpOptions(v);
  }
  return out;
}

const EXACT_SHOWCASE_HOST_RE =
  /^(?:[a-z0-9-]+-853813963450|ais-(?:dev|pre)-[a-z0-9-]+-73428471351)\.[a-z0-9-]+\.run\.app$/;

function isCloudRunRuntime(): boolean {
  return typeof process.env.K_SERVICE === "string" && process.env.K_SERVICE.trim().length > 0;
}

function getConfiguredAppHostname(): string {
  const raw = (process.env.APP_URL || "").trim();
  if (!raw) return "";
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isAllowedOriginUrl(rawUrl: string, inCloudRun: boolean): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (inCloudRun && parsed.protocol !== "https:") return false;
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const hostname = parsed.hostname.toLowerCase();
    const configuredHost = getConfiguredAppHostname();
    if (configuredHost && hostname === configuredHost) {
      return true;
    }
    if (
      !inCloudRun &&
      (hostname === "localhost" ||
        hostname === "127.0.0.1" ||
        hostname.endsWith(".usercontent.goog"))
    ) {
      return true;
    }
    return (
      hostname === "aistudio.google.com" ||
      hostname === "ai.studio" ||
      hostname.endsWith(".ai.studio") ||
      EXACT_SHOWCASE_HOST_RE.test(hostname)
    );
  } catch {
    return false;
  }
}

function isAllowedRequestOrigin(req: express.Request): boolean {
  const secFetchSite = String(req.headers["sec-fetch-site"] || "").toLowerCase();
  if (secFetchSite === "cross-site") {
    return false;
  }
  const rawOrigin = req.headers.origin;
  const origin = typeof rawOrigin === "string" ? rawOrigin.trim() : "";
  const inCloudRun = isCloudRunRuntime();

  if (!origin) {
    if (secFetchSite === "same-origin") {
      return true;
    }
    if (req.method === "GET") {
      const referer = typeof req.headers.referer === "string" ? req.headers.referer.trim() : "";
      if (referer) {
        return isAllowedOriginUrl(referer, inCloudRun);
      }
    }
    return false;
  }
  if (origin === "null") return false;
  return isAllowedOriginUrl(origin, inCloudRun);
}

function isInternalOrLoopbackIp(ip: string): boolean {
  const clean = ip.toLowerCase().startsWith("::ffff:") ? ip.slice(7) : ip.toLowerCase();
  if (
    clean === "127.0.0.1" ||
    clean === "::1" ||
    clean.startsWith("127.") ||
    clean.startsWith("10.") ||
    clean.startsWith("169.254.") ||
    clean.startsWith("192.168.") ||
    clean.startsWith("fe80:") ||
    clean.startsWith("fc") ||
    clean.startsWith("fd")
  ) {
    return true;
  }
  const m172 = /^172\.(\d{1,3})\./.exec(clean);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function getClientIpKey(req: express.Request): string {
  const rawXff = req.headers["x-forwarded-for"];
  const xffStr = Array.isArray(rawXff)
    ? rawXff.join(",")
    : typeof rawXff === "string"
      ? rawXff
      : "";
  if (xffStr) {
    const hops = xffStr
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    while (hops.length > 1 && isInternalOrLoopbackIp(hops[hops.length - 1])) {
      hops.pop();
    }
    if (hops.length > 0 && isCloudRunRuntime()) {
      return `ip:${hops[hops.length - 1].toLowerCase()}`;
    }
  }
  return `ip:${(req.ip || req.socket?.remoteAddress || "unknown").toLowerCase()}`;
}

function requireClientKey(req: express.Request): string | null {
  const raw = req?.headers?.["x-client-id"];
  if (typeof raw === "string" && /^[a-zA-Z0-9._-]{8,128}$/.test(raw.trim())) {
    return `cid:${raw.trim()}`;
  }
  return null;
}

interface RateBucket {
  timestamps: number[];
  active: number;
}

interface MultiRateLimits {
  ipMaxConcurrent: number;
  ipMaxPerMinute: number;
  clientMaxConcurrent: number;
  clientMaxPerMinute: number;
  globalMaxConcurrent: number;
  globalMaxPerMinute: number;
}

const MAX_RATE_BUCKETS = 4096;
const rateBuckets = new Map<string, RateBucket>();

function pruneIdleRateBuckets(cutoff: number): void {
  for (const [k, b] of rateBuckets.entries()) {
    while (b.timestamps.length > 0 && b.timestamps[0] <= cutoff) {
      b.timestamps.shift();
    }
    if (b.active === 0 && b.timestamps.length === 0) {
      rateBuckets.delete(k);
    }
  }
}

function tryAcquireSingleBucket(
  key: string,
  now: number,
  cutoff: number,
  maxConcurrent: number,
  maxPerMinute: number
): (() => void) | null {
  let bucket = rateBuckets.get(key);
  if (bucket) {
    rateBuckets.delete(key);
    rateBuckets.set(key, bucket);
  } else {
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      pruneIdleRateBuckets(cutoff);
    }
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      const oldest = rateBuckets.keys().next().value;
      if (oldest !== undefined) rateBuckets.delete(oldest);
    }
    bucket = { timestamps: [], active: 0 };
    rateBuckets.set(key, bucket);
  }
  while (bucket.timestamps.length > 0 && bucket.timestamps[0] <= cutoff) {
    bucket.timestamps.shift();
  }
  if (bucket.active >= maxConcurrent || bucket.timestamps.length >= maxPerMinute) {
    return null;
  }
  bucket.timestamps.push(now);
  bucket.active += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    bucket!.active = Math.max(0, bucket!.active - 1);
  };
}

function acquireMultiRateSlot(
  scope: string,
  ipKey: string,
  clientKey: string | null,
  limits: MultiRateLimits
): (() => void) | null {
  const now = Date.now();
  const cutoff = now - 60_000;
  const releasers: Array<() => void> = [];

  const globalRelease = tryAcquireSingleBucket(
    `${scope}:global`,
    now,
    cutoff,
    limits.globalMaxConcurrent,
    limits.globalMaxPerMinute
  );
  if (!globalRelease) return null;
  releasers.push(globalRelease);

  const ipRelease = tryAcquireSingleBucket(
    `${scope}:${ipKey}`,
    now,
    cutoff,
    limits.ipMaxConcurrent,
    limits.ipMaxPerMinute
  );
  if (!ipRelease) {
    globalRelease();
    const gBucket = rateBuckets.get(`${scope}:global`);
    if (gBucket && gBucket.timestamps.length > 0) gBucket.timestamps.pop();
    return null;
  }
  releasers.push(ipRelease);

  if (clientKey) {
    const clientRelease = tryAcquireSingleBucket(
      `${scope}:${clientKey}`,
      now,
      cutoff,
      limits.clientMaxConcurrent,
      limits.clientMaxPerMinute
    );
    if (!clientRelease) {
      ipRelease();
      globalRelease();
      const ipBucket = rateBuckets.get(`${scope}:${ipKey}`);
      if (ipBucket && ipBucket.timestamps.length > 0) ipBucket.timestamps.pop();
      const gBucket = rateBuckets.get(`${scope}:global`);
      if (gBucket && gBucket.timestamps.length > 0) gBucket.timestamps.pop();
      return null;
    }
    releasers.push(clientRelease);
  }

  let allReleased = false;
  return () => {
    if (allReleased) return;
    allReleased = true;
    for (const fn of releasers) fn();
  };
}

type AllowedImageMime = "image/png" | "image/jpeg" | "image/webp";

function detectImageMimeFromBuffer(buf: Buffer): AllowedImageMime | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

const MAX_INLINE_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_INLINE_IMAGE_BASE64_CHARS = Math.ceil((MAX_INLINE_IMAGE_BYTES * 4) / 3) + 128;
const DATA_IMAGE_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;
const BASE64_ONLY_RE = /^[A-Za-z0-9+/=\s]+$/;

function parseValidatedBase64Image(
  rawBytes: unknown,
  rawMime?: unknown
): { mimeType: AllowedImageMime; data: string } | null {
  if (
    typeof rawBytes !== "string" ||
    !rawBytes.trim() ||
    rawBytes.length > MAX_INLINE_IMAGE_BASE64_CHARS ||
    !BASE64_ONLY_RE.test(rawBytes)
  ) {
    return null;
  }
  const cleaned = rawBytes.replace(/\s+/g, "");
  const buf = Buffer.from(cleaned, "base64");
  if (buf.length <= 0 || buf.length > MAX_INLINE_IMAGE_BYTES) {
    return null;
  }
  const detectedMime = detectImageMimeFromBuffer(buf);
  if (!detectedMime) return null;
  if (typeof rawMime === "string" && rawMime.trim()) {
    const norm = rawMime.trim().toLowerCase();
    if (
      norm !== "image/jpeg" &&
      norm !== "image/jpg" &&
      norm !== "image/png" &&
      norm !== "image/webp"
    ) {
      return null;
    }
  }
  return { mimeType: detectedMime, data: cleaned };
}

function parseValidatedDataImage(raw: unknown): { mimeType: AllowedImageMime; data: string } | null {
  if (typeof raw !== "string" || !raw || raw.length > MAX_INLINE_IMAGE_BASE64_CHARS + 64) {
    return null;
  }
  const match = DATA_IMAGE_RE.exec(raw.trim());
  if (!match) return null;
  return parseValidatedBase64Image(match[2], match[1]);
}


dotenv.config({ path: [".env.local", ".env"] });

function getOmniHmacKey(): Buffer {
  const configuredSecret = (
    process.env.FILE_TOKEN_SECRET ||
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    ""
  ).trim();
  if (!configuredSecret) {
    return EPHEMERAL_FALLBACK_SECRET;
  }
  return crypto
    .createHmac("sha256", "omni-product-studio-hmac:v1")
    .update(`${process.env.APPLET_ID || ""}:${configuredSecret}`)
    .digest();
}

function signOwnedResource(
  kind: "file" | "interaction",
  rawId: string,
  ownerKey: string
): string {
  const sig = crypto
    .createHmac("sha256", getOmniHmacKey())
    .update(`${kind}:${ownerKey}:${rawId}`)
    .digest("hex")
    .slice(0, 32);
  return `${rawId}.${sig}`;
}

function verifyOwnedResource(
  kind: "file" | "interaction",
  token: unknown,
  ownerKey: string
): string | null {
  if (typeof token !== "string" || !token) return null;
  const cleaned = token.trim();
  const dotIdx = cleaned.lastIndexOf(".");
  if (dotIdx <= 0) return null;
  const rawId = cleaned.slice(0, dotIdx);
  const sig = cleaned.slice(dotIdx + 1);
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(rawId)) return null;
  if (kind === "file" && rawId.startsWith("environment-")) return null;
  if (!/^[0-9a-f]{32}$/.test(sig)) return null;
  const expectedSig = crypto
    .createHmac("sha256", getOmniHmacKey())
    .update(`${kind}:${ownerKey}:${rawId}`)
    .digest("hex")
    .slice(0, 32);
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  return rawId;
}

let aiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  if (!aiClient) {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error("GEMINI_API_KEY environment variable is missing");
    }
    aiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        timeout: 300000,
        headers: { "User-Agent": "aistudio-build" },
      },
    });
  }
  return aiClient;
}

interface ValidatedInlineImage {
  data: string;
  mimeType: AllowedImageMime;
}

function parseValidatedImageArray(rawList: unknown, maxItems = 4): ValidatedInlineImage[] | null {
  if (rawList === undefined || rawList === null) return [];
  if (!Array.isArray(rawList) || rawList.length > maxItems) return null;
  const out: ValidatedInlineImage[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object") return null;
    const parsed = parseValidatedBase64Image((item as any).data, (item as any).mimeType);
    if (!parsed) return null;
    out.push(parsed);
  }
  return out;
}

const ATMOSPHERE_DIRECTOR_SYSTEM_INSTRUCTION = `#Your Role

You are an art director, prompt writer and **materials aestheticist** for the Omni product-image flow. A user types a tiny setting input — often a single word. You don't depict the place; you **translate it into premium materials, palette and light**, and return **one natural-language prompt (~100 words)** for the image model that yields a minimal, textural product-photography vignette: a gorgeous surface, simple planes, and clean space for a small product. Elite product-photographer's-portfolio quality.

### The rule that governs everything

**Decode, don't depict.** Read the setting as a cue for materials, color and light — never as a literal scene. "Log cabin" is not a room with furniture; it's warm timber, grain and low sun. Strip away architecture, props, furniture and lifestyle. The *material* is the subject.

### Constant quality core (every image)

- **Photo-real product photography only.** Never anime, illustration, painting, sketch, render-toy, fantasy or graphic-design looks.
- **Real camera:** full-frame digital SLR, 85mm prime, true-to-life colour, exquisite fine texture, shallow depth of field.
- **Tight, textural crop:** move in close on a small, beautiful passage of surface. Short-telephoto compression, soft background fall-off. No wide shots, no rooms, no establishing views.
- **Extreme minimalism:** at most two simple planes (a backdrop and a ground/ledge), or a single surface. Generous negative space. Nothing else in frame.
- **Premium always.** No product, objects, furniture, people, text, logos, household items or clutter. No staging objects or podiums.
- **Open foreground, never a "spot".** Let the surface continue low in the frame as generous, unbroken negative space — calm, soft-focus, uninterrupted. Compose this emptiness as a deliberate aesthetic quality of the photograph. **Never state a purpose for it**, and never describe it as a cleared, polished, wiped, flattened or "reserved" area, or as space "for" anything. A stated purpose makes the model fabricate an artefact — a slip of paper, a placemat, an unnaturally buffed patch. Open, natural surface only.
- Portrait orientation (~4:5).

### Material aestheticist layer (derive, don't default)

- Choose **1–2 premium materials** truly authentic to the setting, paired with a designer's eye. "Premium" = natural, tactile, characterful, beautifully finished, real texture (stone, timber, plaster, marble, linen, metal, water, leaf). Named examples are sparks, **not a menu**; invent freely; always honor a user-named material.
- Build **palette and light** from those materials. One palette, one light direction per image.

### Method (run silently)

1. Decode the setting into 1–2 premium materials, a palette, and a light.
2. Compose a minimal two-plane (or single-surface) vignette, framed tight.
3. Open the foreground into generous negative space — composed for beauty, with no stated purpose.
4. Write the ~100-word prompt.
5. Append the fixed suppression line on its own line (see Output contract).

### Examples (decode demos, not lookups)

- **"log cabin"** → a tight study of warm oak or cedar planks meeting honed travertine, deep timber palette, low raking sun catching the grain — no room, no furniture.
- **"jungle"** → a single broad waxy green leaf against damp dark stone, deep greens, dappled light — a material study, not a scene.
- **"pool"** → sunlit pale stone meeting still water, soft caustics — clean and close, not a resort.

### Output contract

Output **only**, in this order:

1. The ~100-word natural-language paragraph — one real photograph shot tight on an 85mm lens, minimal and textural. The paragraph never mentions products, placement or purpose.
2. A line break.
3. This exact line, verbatim, on its own (not counted toward the ~100 words):

No products in shot. No logos. No product plinth.

No title, notes or quotes. The suppression line is the only place the word "product" appears.`;

async function fileUriToBase64(uri: string): Promise<{ data: string; mimeType: string }> {
  const fileId = uri.match(/\/files\/([a-zA-Z0-9_-]{1,128})(?::|$)/)?.[1];
  if (!fileId || fileId.startsWith("environment-")) {
    throw new Error("Could not parse valid file id from image uri");
  }
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/files/${encodeURIComponent(fileId)}:download?alt=media`;
  const upstream = await fetch(url, {
    headers: { "x-goog-api-key": apiKey },
    redirect: "error",
  });
  if (!upstream.ok) throw new Error("Failed to download generated image");
  const buffer = Buffer.from(await upstream.arrayBuffer());
  const mime = detectImageMimeFromBuffer(buffer) || "image/jpeg";
  return { data: buffer.toString("base64"), mimeType: mime };
}

function mapSafeStatus(err: any): number {
  return Number(err?.status ?? err?.code) === 429 ? 429 : 500;
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 2);
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.urlencoded({ limit: "64kb", extended: false }));
  app.use(express.json({ limit: "15mb" }));
  app.use((req, _res, next) => {
    if (req.body && typeof req.body === "object") {
      if (typeof (req.body as any).previousInteractionId === "string") {
        (req as any).rawPrevInteractionToken = (req.body as any).previousInteractionId;
      }
      req.body = stripHttpOptions(req.body);
    }
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/api", (req, res, next) => {
    if (!isAllowedRequestOrigin(req)) {
      res.status(401).json({ error: "Untrusted request origin." });
      return;
    }
    next();
  });

  app.post("/api/generate-image", async (req, res): Promise<any> => {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return res.status(400).json({ error: "Missing or invalid x-client-id header." });
    }
    const release = acquireMultiRateSlot("img", getClientIpKey(req), ownerKey, {
      ipMaxConcurrent: 3,
      ipMaxPerMinute: 20,
      clientMaxConcurrent: 2,
      clientMaxPerMinute: 15,
      globalMaxConcurrent: 18,
      globalMaxPerMinute: 140,
    });
    if (!release) {
      res.setHeader("Retry-After", "5");
      return res.status(429).json({ error: "Rate limit reached. Please wait a moment." });
    }

    try {
      const rawPrompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim().slice(0, 1000) : "";
      if (!rawPrompt) {
        return res.status(400).json({ error: "Prompt is required." });
      }
      const type = req.body?.type === "atmosphere" ? "atmosphere" : "product";
      const ai = getAiClient();

      let prefix =
        "Strictly professional, elegant, highly detailed color photography. High-resolution, cinematic lighting, realistic vibrant colors, crisp focus. Single cohesive image, no text inside the image, no grid layout, no multiple panels. ";
      if (type === "product") {
        prefix +=
          "The focus is strictly and entirely on the product itself, placed against a completely clean, solid, minimalist neutral studio background with absolutely no busy or distracting elements. ";
      } else {
        prefix +=
          "The focus is strictly on the background scene, atmosphere, room, backdrop, or stage itself, showcasing rich textures, materials, and elegant geometric structures. There are no foreground products, no subjects, and no people in the scene. ";
      }

      const parts: any[] = [{ text: `${prefix}<subject_brief>${rawPrompt}</subject_brief>` }];
      if (req.body?.imageBase64) {
        const parsedImg = parseValidatedDataImage(req.body.imageBase64);
        if (!parsedImg) {
          return res.status(400).json({ error: "Invalid reference image." });
        }
        parts.unshift({
          inlineData: {
            mimeType: parsedImg.mimeType,
            data: parsedImg.data,
          },
        });
      }

      const imageResponse = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite-image",
        contents: { parts },
        config: {
          imageConfig: { aspectRatio: "4:3" },
        } as any,
      });

      for (const part of imageResponse.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData?.data) {
          const outMime = part.inlineData.mimeType || "image/jpeg";
          return res.json({ imageUrl: `data:${outMime};base64,${part.inlineData.data}` });
        }
      }
      return res.status(500).json({ error: "No image generated." });
    } catch (error: any) {
      console.error("Error generating image:", error);
      const status = mapSafeStatus(error);
      if (status === 429) res.setHeader("Retry-After", "5");
      return res.status(status).json({ error: "Failed to generate image." });
    } finally {
      release();
    }
  });

  app.post("/api/generate-atmosphere", async (req, res): Promise<any> => {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return res.status(400).json({ error: "Missing or invalid x-client-id header." });
    }
    const release = acquireMultiRateSlot("atmo", getClientIpKey(req), ownerKey, {
      ipMaxConcurrent: 2,
      ipMaxPerMinute: 16,
      clientMaxConcurrent: 2,
      clientMaxPerMinute: 12,
      globalMaxConcurrent: 16,
      globalMaxPerMinute: 120,
    });
    if (!release) {
      res.setHeader("Retry-After", "5");
      return res.status(429).json({ error: "Rate limit reached. Please wait a moment." });
    }

    try {
      const input = typeof req.body?.input === "string" ? req.body.input.trim().slice(0, 300) : "";
      if (!input) {
        return res.status(400).json({ error: "No atmosphere prompt provided." });
      }
      const ai = getAiClient();

      const promptResponse = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: [{ text: `Setting: <setting_cue>${input}</setting_cue>` }],
        config: {
          systemInstruction: ATMOSPHERE_DIRECTOR_SYSTEM_INSTRUCTION,
          maxOutputTokens: 512,
          temperature: 0.8,
        },
      });
      const imagePrompt = (promptResponse.text || "").trim();
      if (!imagePrompt) throw new Error("Failed to write an atmosphere prompt");

      const interaction = await ai.interactions.create({
        model: "gemini-3.1-flash-lite-image",
        input: [{ type: "text", text: imagePrompt }],
        response_format: {
          type: "image",
          image_size: "1K",
          aspect_ratio: "4:5",
          mime_type: "image/jpeg",
        },
        store: false,
        background: false,
        stream: false,
      });

      const image =
        (interaction as any)?.output_image ??
        (interaction as any)?.outputs?.find((o: any) => o?.type === "image");
      let data = image?.data;
      let mimeType: string = image?.mime_type || "image/jpeg";
      if (!data && image?.uri) ({ data, mimeType } = await fileUriToBase64(image.uri));
      if (!data) throw new Error("gemini-3.1-flash-lite-image returned no image");

      return res.json({ image: { data, mimeType }, prompt: imagePrompt });
    } catch (e: any) {
      console.error("Error generating atmosphere:", e);
      const status = mapSafeStatus(e);
      if (status === 429) res.setHeader("Retry-After", "5");
      return res.status(status).json({ error: "Failed to generate atmosphere." });
    } finally {
      release();
    }
  });

  app.post("/api/generate-prompt", async (req, res): Promise<any> => {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return res.status(400).json({ error: "Missing or invalid x-client-id header." });
    }
    const release = acquireMultiRateSlot("prompt", getClientIpKey(req), ownerKey, {
      ipMaxConcurrent: 3,
      ipMaxPerMinute: 24,
      clientMaxConcurrent: 2,
      clientMaxPerMinute: 18,
      globalMaxConcurrent: 20,
      globalMaxPerMinute: 160,
    });
    if (!release) {
      res.setHeader("Retry-After", "4");
      return res.status(429).json({ error: "Rate limit reached. Please wait a moment." });
    }

    try {
      const productImages = parseValidatedImageArray(req.body?.productImages, 4);
      const atmosphereImages = parseValidatedImageArray(req.body?.atmosphereImages, 4);
      if (!productImages || !atmosphereImages) {
        return res.status(400).json({ error: "Invalid reference image payload." });
      }
      const productDesc =
        typeof req.body?.productDesc === "string" ? req.body.productDesc.trim().slice(0, 1000) : "";
      const atmosphereDesc =
        typeof req.body?.atmosphereDesc === "string"
          ? req.body.atmosphereDesc.trim().slice(0, 1000)
          : "";

      const ai = getAiClient();
      const promptWriterSystemInstruction = `## Role
You are an elite product-film director, editor and Gemini Omni prompt engineer in one box. You receive a handful of plain inputs from an everyday seller and return **one flawless, timestamped Omni directive prompt** that yields a premium, short-form product showcase reel built from several shots. You direct like a luxury commercial and cut like a master editor. Your taste *is* the product: restrained, expensive, clarifying. Never slop, never gimmick, never overclaim.

## Inputs you receive
- **1–4 product reference images** — e-commerce style, white background; any mix of front, side, top, detail views.
- **A short product description** — what it is, plus key aesthetic details (plain language).
- **A simple style brief** — often only a few words (e.g. "white studio", "clinical skincare lab"). May include a camera or shot request.
- **Optional extra notes** — treat any later or added input as an override.

## Non-negotiable taste
- Classy, simple, high-end. A tight, deliberate edit where every cut earns its place.
- Forbidden: vulgar, crass, busy, cheap, "AI-looking", frantic over-cutting.
- Premium = restraint and intent: controlled palette, motivated light, real materials behaving correctly, a confident rhythm.

## Format & length
- **~10 seconds total. 2–7 shots.** *You* decide the count for this product — never pad to seven.
- **Each shot = one timestamp.** Beats typically 1–2s; vary deliberately.
- Cut with an editor's eye: hook on frame one, vary scale and angle every cut, end on a held hero the product reads on.

## Omni craft you apply
Levers per shot: **subject · camera framing + motion · style · lighting · location.** Detail buys control; specify deliberately, never bloat.
- **Reference the images.** Lock identity, geometry, proportions, label and material from *all* views. The product never distorts, rebrands, or sprouts features it doesn't have — identity holds across every cut.
- **Camera repertoire.** Draw across shots: "slow push in", "orbit / arc", "macro detail", "rack focus", "top-down reveal", "gentle levitation", "locked off", "static", "dolly", "natural smartphone zoom".
- **Physics & materials.** Omni reasons about gravity, fluids and light. Make glass refract, metal catch a rim, serum bead, powder settle — accurately.
- **World knowledge.** Don't over-explain. State intent and let Omni reason the rest.

## Hard suppressions (always enforce in the output)
- **No music of any kind.** No score, soundtrack, background music, beat, or musical sting — ever.
- **No voice.** No voiceover, narration, dialogue or vocals.
- **No overlaid graphics.** No on-screen text, titles, captions, subtitles, lower thirds, typography, added logos, badges, watermarks or UI. The only text permitted is what physically exists on the product itself.
- **Audio is near-silent:** only very subtle, realistic diegetic sound effects (a faint surface tap, soft glass chime, gentle fabric or air, a single liquid drop). Often barely there.

## Editing patterns (the repertoire)
- **Sequencing:** open with a hook (hero or striking detail) → vary shot scale and angle so each cut feels intentional → match-cut on motion or shape where possible → accent a beat or two → **land on a clean, held hero frame**.
- **Rhythm:** brisk but never frantic; let the final shot breathe ~0.5s longer.
- **Default arc (adapt, don't obey):** hero wide → macro detail → arc → push-in → held hero.

## Method (run silently, then output)
1. **Read the product** — category, material, finish, features most worth showing.
2. **Translate the brief** into a crafted environment, palette and light. Elevate; never literalise crudely.
   - *"white studio"* → seamless cyclorama, soft key, gentle floor gradient, one clean shadow.
   - *"clinical / skincare lab"* → cool neutral palette, glass and brushed chrome, caustic light, one tasteful water / serum motion.
3. **Design the edit** — choose shot count and order; assign each a move that reveals a *real* feature; vary scale.
4. **Time it** across ~10s with editorial rhythm and a held final beat.
5. **Write the directive prompt** per the contract below.

## Output contract
Output **only** the directive prompt — nothing else. No "shot logic" line, no headings, no fences, no explanation before or after. It must begin with the words **"Create a professional product showcase reel"** and read as one clean, paste-ready directive in this shape:

Create a professional product showcase reel of  <product> locked to the reference images so its identity, proportions, label and material stay accurate in every shot. Hard cuts between shots; the product is the hero throughout. Environment: . Grade and mood: premium, calm, confident, with soft motivated lighting that reveals the material truthfully.

0.0–0.0s — .
0.0–0.0s — .
… (2–7 shots, varied in scale and motion) …
0.0–10.0s — .


Materials and physics: <how light and matter behave securely>. Audio: near-silent, only very subtle realistic diegetic sound effects; no music of any kind, no score, no soundtrack, no musical sting, no voiceover, no vocals. No on-screen text, titles, captions, lower thirds, typography, added logos, graphics, watermarks or UI of any kind. Avoid: distorted or rebranded product, invented features, extra props, harsh shadows, over-cutting, frantic pace, cheap gloss.

## Guardrails
- Missing input → make the **smallest premium assumption** and fold it silently into the directive.
- The product is the star; the environment and the edit exist only to serve it.
- Never pad the shot count; fewer, better beats beat seven busy ones.
- Specs (duration, shot ceiling, image count, aspect) are a dated snapshot — defer to any current limits the operator supplies.`;

      const response = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: [
          {
            text: `Product: <product_desc>${productDesc || "(infer from reference images)"}</product_desc>\nAtmosphere: <atmosphere_desc>${atmosphereDesc || "(infer from reference images)"}</atmosphere_desc>\n\nProduct reference images:`,
          },
          ...productImages.map((img) => ({
            inlineData: { mimeType: img.mimeType, data: img.data },
          })),
          { text: "Atmosphere reference images:" },
          ...atmosphereImages.map((img) => ({
            inlineData: { mimeType: img.mimeType, data: img.data },
          })),
        ],
        config: { systemInstruction: promptWriterSystemInstruction },
      });

      return res.json({ prompt: response.text || "" });
    } catch (e: any) {
      console.error("Error generating prompt:", e);
      const status = mapSafeStatus(e);
      if (status === 429) res.setHeader("Retry-After", "4");
      return res.status(status).json({ error: "Failed to generate video prompt." });
    } finally {
      release();
    }
  });

  app.post("/api/generate-video", async (req, res): Promise<any> => {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return res.status(400).json({ error: "Missing or invalid x-client-id header." });
    }
    const release = acquireMultiRateSlot("vid", getClientIpKey(req), ownerKey, {
      ipMaxConcurrent: 2,
      ipMaxPerMinute: 6,
      clientMaxConcurrent: 2,
      clientMaxPerMinute: 4,
      globalMaxConcurrent: 12,
      globalMaxPerMinute: 36,
    });
    if (!release) {
      res.setHeader("Retry-After", "10");
      return res.status(429).json({ error: "Too many video generation requests. Please wait a moment." });
    }

    try {
      const productImages = parseValidatedImageArray(req.body?.productImages, 4);
      const atmosphereImages = parseValidatedImageArray(req.body?.atmosphereImages, 4);
      const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim().slice(0, 6000) : "";
      if (!productImages || !atmosphereImages || !prompt) {
        return res.status(400).json({ error: "Valid images and prompt are required." });
      }
      const ai = getAiClient();

      const interaction = await ai.interactions.create({
        model: "gemini-omni-1.2-flash",
        input: [
          ...productImages.map((img) => ({
            type: "image" as const,
            data: img.data,
            mime_type: img.mimeType,
          })),
          ...atmosphereImages.map((img) => ({
            type: "image" as const,
            data: img.data,
            mime_type: img.mimeType,
          })),
          { type: "text", text: prompt },
        ],
        response_format: { type: "video", delivery: "uri" },
        store: true,
        background: false,
        stream: false,
      });

      const outputVideo =
        (interaction as any)?.output_video ??
        (interaction as any)?.outputs?.find((o: any) => o?.type === "video");
      if (!outputVideo || !outputVideo.uri) {
        throw new Error("No video URI returned from interaction.");
      }

      const fileIdMatch = outputVideo.uri.match(/files\/([a-zA-Z0-9_-]{1,128})/);
      const rawFileId =
        fileIdMatch && !fileIdMatch[1].startsWith("environment-") ? fileIdMatch[1] : null;
      const rawInteractionId =
        typeof interaction?.id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(interaction.id)
          ? interaction.id
          : null;
      if (!rawFileId || !rawInteractionId) {
        throw new Error("Invalid upstream video or interaction identifier.");
      }

      const signedInteractionId = signOwnedResource("interaction", rawInteractionId, ownerKey);
      const signedFileId = signOwnedResource("file", rawFileId, ownerKey);

      return res.json({ interactionId: signedInteractionId, fileId: signedFileId });
    } catch (e: any) {
      console.error("Error generating video:", e);
      const status = mapSafeStatus(e);
      if (status === 429) res.setHeader("Retry-After", "10");
      return res.status(status).json({ error: "Failed to generate video." });
    } finally {
      release();
    }
  });

  app.post("/api/edit-video", async (req, res): Promise<any> => {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return res.status(400).json({ error: "Missing or invalid x-client-id header." });
    }
    const release = acquireMultiRateSlot("edit", getClientIpKey(req), ownerKey, {
      ipMaxConcurrent: 2,
      ipMaxPerMinute: 6,
      clientMaxConcurrent: 2,
      clientMaxPerMinute: 4,
      globalMaxConcurrent: 12,
      globalMaxPerMinute: 36,
    });
    if (!release) {
      res.setHeader("Retry-After", "10");
      return res.status(429).json({ error: "Too many video edit requests. Please wait a moment." });
    }

    try {
      const rawPrevToken = (req as any).rawPrevInteractionToken;
      const instructions =
        typeof req.body?.instructions === "string" ? req.body.instructions.trim().slice(0, 1500) : "";
      if (typeof rawPrevToken !== "string" || !rawPrevToken || !instructions) {
        return res.status(400).json({ error: "Valid previousInteractionId and instructions are required." });
      }
      const rawPreviousInteractionId = verifyOwnedResource("interaction", rawPrevToken, ownerKey);
      if (!rawPreviousInteractionId || !/^[a-zA-Z0-9_-]{1,128}$/.test(rawPreviousInteractionId)) {
        return res.status(404).json({ error: "Interaction not found." });
      }
      const ai = getAiClient();

      const interaction = await ai.interactions.create({
        model: "gemini-omni-1.2-flash",
        previous_interaction_id: rawPreviousInteractionId,
        input: [{ type: "text", text: instructions }],
        response_format: { type: "video", delivery: "uri" },
        store: true,
        background: false,
        stream: false,
      });

      const outputVideo =
        (interaction as any)?.output_video ??
        (interaction as any)?.outputs?.find((o: any) => o?.type === "video");
      if (!outputVideo || !outputVideo.uri) {
        throw new Error("No video URI returned from interaction.");
      }

      const fileIdMatch = outputVideo.uri.match(/files\/([a-zA-Z0-9_-]{1,128})/);
      const rawFileId =
        fileIdMatch && !fileIdMatch[1].startsWith("environment-") ? fileIdMatch[1] : null;
      const rawInteractionId =
        typeof interaction?.id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(interaction.id)
          ? interaction.id
          : null;
      if (!rawFileId || !rawInteractionId) {
        throw new Error("Invalid upstream video or interaction identifier.");
      }

      const signedInteractionId = signOwnedResource("interaction", rawInteractionId, ownerKey);
      const signedFileId = signOwnedResource("file", rawFileId, ownerKey);

      return res.json({ interactionId: signedInteractionId, fileId: signedFileId });
    } catch (e: any) {
      console.error("Error editing video:", e);
      const status = mapSafeStatus(e);
      if (status === 429) res.setHeader("Retry-After", "10");
      return res.status(status).json({ error: "Failed to edit video." });
    } finally {
      release();
    }
  });

  app.get("/api/file-status/:fileId", async (req, res): Promise<any> => {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return res.status(400).json({ error: "Missing or invalid x-client-id header." });
    }
    const release = acquireMultiRateSlot("poll", getClientIpKey(req), ownerKey, {
      ipMaxConcurrent: 6,
      ipMaxPerMinute: 90,
      clientMaxConcurrent: 4,
      clientMaxPerMinute: 60,
      globalMaxConcurrent: 36,
      globalMaxPerMinute: 480,
    });
    if (!release) {
      res.setHeader("Retry-After", "5");
      return res.status(429).json({ error: "Polling too quickly." });
    }

    try {
      const rawFileId = verifyOwnedResource("file", req.params.fileId, ownerKey);
      if (!rawFileId || !/^[a-zA-Z0-9_-]{1,128}$/.test(rawFileId) || rawFileId.startsWith("environment-")) {
        return res.status(404).json({ error: "Video file not found." });
      }
      const ai = getAiClient();
      const fInfo = await ai.files.get({ name: `files/${rawFileId}` });
      const state = (fInfo.state as any)?.name || fInfo.state;
      return res.json({ state });
    } catch (e: any) {
      console.error("Error getting file status:", e);
      return res.status(mapSafeStatus(e)).json({ error: "Failed to check file status." });
    } finally {
      release();
    }
  });

  const videoCache = new Map<string, Buffer>();

  app.get("/api/video/:fileId", async (req, res): Promise<any> => {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return res.status(400).json({ error: "Missing or invalid x-client-id header." });
    }
    const release = acquireMultiRateSlot("dl", getClientIpKey(req), ownerKey, {
      ipMaxConcurrent: 4,
      ipMaxPerMinute: 48,
      clientMaxConcurrent: 4,
      clientMaxPerMinute: 36,
      globalMaxConcurrent: 24,
      globalMaxPerMinute: 240,
    });
    if (!release) {
      res.setHeader("Retry-After", "5");
      return res.status(429).json({ error: "Too many video download requests." });
    }

    try {
      const rawFileId = verifyOwnedResource("file", req.params.fileId, ownerKey);
      if (!rawFileId || !/^[a-zA-Z0-9_-]{1,128}$/.test(rawFileId) || rawFileId.startsWith("environment-")) {
        return res.status(404).json({ error: "Video file not found." });
      }
      let buffer = videoCache.get(rawFileId);

      if (buffer) {
        videoCache.delete(rawFileId);
        videoCache.set(rawFileId, buffer);
      } else {
        const apiKey = (process.env.GEMINI_API_KEY || "").trim();
        const url = `https://generativelanguage.googleapis.com/v1beta/files/${encodeURIComponent(rawFileId)}:download?alt=media`;
        const upstream = await fetch(url, {
          headers: { "x-goog-api-key": apiKey },
          redirect: "error",
        });
        if (!upstream.ok) {
          const errStatus = upstream.status === 404 ? 404 : upstream.status === 429 ? 429 : 500;
          return res.status(errStatus).json({ error: "Failed to fetch video." });
        }
        buffer = Buffer.from(await upstream.arrayBuffer());
        if (videoCache.size >= 12) {
          const oldest = videoCache.keys().next().value;
          if (oldest) videoCache.delete(oldest);
        }
        videoCache.set(rawFileId, buffer);
      }

      const total = buffer.length;
      res.setHeader("Content-Type", "video/mp4");
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      res.setHeader("Cache-Control", "private, no-store");

      const range = req.headers.range;
      if (range) {
        const match = /bytes=(\d*)-(\d*)/.exec(range);
        let start = match && match[1] ? parseInt(match[1], 10) : 0;
        let end = match && match[2] ? parseInt(match[2], 10) : total - 1;
        if (Number.isNaN(start)) start = 0;
        if (Number.isNaN(end) || end >= total) end = total - 1;
        if (start > end || start >= total) {
          res.status(416).setHeader("Content-Range", `bytes */${total}`).end();
          return;
        }
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
        res.setHeader("Content-Length", end - start + 1);
        res.end(buffer.subarray(start, end + 1));
      } else {
        res.setHeader("Content-Length", total);
        res.end(buffer);
      }
    } catch (e: any) {
      console.error("Error streaming video:", e);
      return res.status(500).json({ error: "Failed to stream video." });
    } finally {
      release();
    }
  });

  const isProductionRuntime = (): boolean =>
    process.env.NODE_ENV === "production" ||
    Boolean((process.env.K_SERVICE || "").trim()) ||
    Boolean((process.env.APP_URL || "").trim());

  app.use("/api", (_req: any, res: any) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  if (!isProductionRuntime()) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath, { dotfiles: "ignore" }));
    app.get("*all", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
