import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import net from 'net';
import crypto from 'crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const app = express();

const UPLOADS_DIR = path.resolve(__dirname, '.huglies-uploads');
const UPLOAD_ID_REGEX = /^upl_[a-zA-Z0-9_-]{8,80}$/;
const PUBLISHED_DIR = path.resolve(__dirname, '.huglies-published');
const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;

let FIREBASE_WEB_API_KEY = '';
try {
  const fbCfgRaw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
  const fbCfg = JSON.parse(fbCfgRaw) as { apiKey?: string };
  FIREBASE_WEB_API_KEY = String(fbCfg.apiKey || '');
} catch {
  FIREBASE_WEB_API_KEY = '';
}

async function verifyFirebaseBearer(authHeader: string | undefined): Promise<{ uid: string; email: string } | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !FIREBASE_WEB_API_KEY) {
    return null;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) return null;

  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );
  if (!lookupRes.ok) return null;
  const data = (await lookupRes.json()) as {
    users?: Array<{ localId?: string; email?: string }>;
  };
  const user = data.users?.[0];
  if (!user?.localId) return null;
  return { uid: user.localId, email: user.email || '' };
}

function resolvePublishedPaths(slug: string): { htmlPath: string; metaPath: string; dataPath: string } | null {
  if (!SLUG_REGEX.test(slug)) return null;
  const htmlPath = path.resolve(PUBLISHED_DIR, `${slug}.html`);
  const metaPath = path.resolve(PUBLISHED_DIR, `${slug}.json`);
  const dataPath = path.resolve(PUBLISHED_DIR, `${slug}.data.json`);
  if (
    !htmlPath.startsWith(PUBLISHED_DIR + path.sep) ||
    !metaPath.startsWith(PUBLISHED_DIR + path.sep) ||
    !dataPath.startsWith(PUBLISHED_DIR + path.sep)
  ) {
    return null;
  }
  return { htmlPath, metaPath, dataPath };
}

type UploadKind = 'image' | 'video' | 'zip' | 'file';

interface StoredUploadMeta {
  id: string;
  ownerId: string;
  projectId: string;
  name: string;
  mimeType: string;
  kind: UploadKind;
  sizeBytes: number;
  url: string;
  createdAt: string;
}

const SAFE_INLINE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

const SAFE_INLINE_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-m4v',
]);

const BLOCKED_EXTENSIONS = new Set(['.exe', '.dll', '.msi', '.bat', '.cmd', '.scr', '.vbs', '.com']);

function resolveUploadPaths(fileId: string): { binPath: string; metaPath: string } | null {
  if (!UPLOAD_ID_REGEX.test(fileId)) return null;
  const binPath = path.resolve(UPLOADS_DIR, `${fileId}.bin`);
  const metaPath = path.resolve(UPLOADS_DIR, `${fileId}.meta.json`);
  if (
    !binPath.startsWith(UPLOADS_DIR + path.sep) ||
    !metaPath.startsWith(UPLOADS_DIR + path.sep)
  ) {
    return null;
  }
  return { binPath, metaPath };
}

function classifyUpload(fileName: string, rawMime: string): { kind: UploadKind; mimeType: string } {
  const mime = rawMime.split(';')[0].trim().toLowerCase() || 'application/octet-stream';
  const ext = path.extname(fileName).toLowerCase();
  if (SAFE_INLINE_IMAGE_MIMES.has(mime) || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif'].includes(ext)) {
    const normalized =
      mime.startsWith('image/') && SAFE_INLINE_IMAGE_MIMES.has(mime)
        ? mime === 'image/jpg'
          ? 'image/jpeg'
          : mime
        : ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.gif'
              ? 'image/gif'
              : ext === '.avif'
                ? 'image/avif'
                : 'image/jpeg';
    return { kind: 'image', mimeType: normalized };
  }
  if (SAFE_INLINE_VIDEO_MIMES.has(mime) || ['.mp4', '.webm', '.mov', '.m4v', '.ogv'].includes(ext)) {
    const normalized =
      mime.startsWith('video/') && SAFE_INLINE_VIDEO_MIMES.has(mime)
        ? mime
        : ext === '.webm'
          ? 'video/webm'
          : ext === '.mov'
            ? 'video/quicktime'
            : ext === '.ogv'
              ? 'video/ogg'
              : 'video/mp4';
    return { kind: 'video', mimeType: normalized };
  }
  if (mime === 'application/zip' || mime === 'application/x-zip-compressed' || ext === '.zip') {
    return { kind: 'zip', mimeType: 'application/zip' };
  }
  return { kind: 'file', mimeType: mime };
}

app.post(
  '/api/uploads',
  express.raw({ type: '*/*', limit: '50mb' }),
  async (req, res) => {
    try {
      const authUser = await verifyFirebaseBearer(req.headers.authorization);
      if (!authUser) {
        res.status(401).json({ error: 'Sign in required to upload files.' });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Empty upload payload.' });
        return;
      }

      let rawName = String(req.headers['x-upload-name'] || 'upload.bin');
      try {
        rawName = decodeURIComponent(rawName);
      } catch {
        // use rawName as-is
      }
      const cleanName = path.basename(rawName).replace(/[^\w.\- ()]/g, '_').slice(0, 140) || 'upload.bin';
      const ext = path.extname(cleanName).toLowerCase();
      if (BLOCKED_EXTENSIONS.has(ext)) {
        res.status(400).json({ error: `Executable file type (${ext}) is not permitted.` });
        return;
      }

      const projectId = String(req.headers['x-upload-project-id'] || '')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 128);
      const rawMime = String(req.headers['x-upload-mime'] || req.headers['content-type'] || 'application/octet-stream');
      const { kind, mimeType } = classifyUpload(cleanName, rawMime);

      const fileId = `upl_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
      const paths = resolveUploadPaths(fileId);
      if (!paths) {
        res.status(500).json({ error: 'Failed to allocate upload path.' });
        return;
      }

      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      fs.writeFileSync(paths.binPath, req.body);

      const meta: StoredUploadMeta = {
        id: fileId,
        ownerId: authUser.uid,
        projectId,
        name: cleanName,
        mimeType,
        kind,
        sizeBytes: req.body.length,
        url: `/api/uploads/${fileId}`,
        createdAt: new Date().toISOString(),
      };
      fs.writeFileSync(paths.metaPath, JSON.stringify(meta, null, 2), 'utf8');

      res.status(201).json({ upload: meta });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Upload failed.' });
    }
  }
);

app.use(express.json({ limit: '12mb' }));

app.get('/api/uploads/mine', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearer(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const projectFilter = String(req.query.projectId || '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 128);

    if (!fs.existsSync(UPLOADS_DIR)) {
      res.json({ uploads: [] });
      return;
    }

    const metaFiles = fs.readdirSync(UPLOADS_DIR).filter((f) => f.endsWith('.meta.json'));
    const uploads: StoredUploadMeta[] = [];
    for (const mf of metaFiles) {
      const fullPath = path.resolve(UPLOADS_DIR, mf);
      if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as StoredUploadMeta;
        if (meta.ownerId !== authUser.uid) continue;
        if (projectFilter && meta.projectId && meta.projectId !== projectFilter) continue;
        uploads.push(meta);
      } catch {
        // skip invalid metadata
      }
    }

    uploads.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    res.json({ uploads: uploads.slice(0, 200) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list uploads.' });
  }
});

app.get('/api/uploads/:fileId', (req, res) => {
  const fileId = String(req.params.fileId || '');
  const paths = resolveUploadPaths(fileId);
  if (!paths || !fs.existsSync(paths.binPath) || !fs.existsSync(paths.metaPath)) {
    res.status(404).json({ error: 'Uploaded file not found.' });
    return;
  }

  try {
    const meta = JSON.parse(fs.readFileSync(paths.metaPath, 'utf8')) as StoredUploadMeta;
    const stat = fs.statSync(paths.binPath);
    const total = stat.size;
    const isSafeInlineMedia =
      (meta.kind === 'image' && SAFE_INLINE_IMAGE_MIMES.has(meta.mimeType)) ||
      (meta.kind === 'video' && SAFE_INLINE_VIDEO_MIMES.has(meta.mimeType));

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=86400');

    if (isSafeInlineMedia) {
      res.setHeader('Content-Type', meta.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${meta.name.replace(/"/g, '')}"`);
    } else {
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
      res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${meta.name.replace(/"/g, '')}"`);
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && isSafeInlineMedia) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(parseInt(match[2], 10), total - 1) : total - 1;
        if (start >= 0 && end >= start && start < total) {
          res.status(206);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(end - start + 1));
          fs.createReadStream(paths.binPath, { start, end }).pipe(res);
          return;
        }
      }
    }

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(total));
    fs.createReadStream(paths.binPath).pipe(res);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to serve upload.' });
  }
});

app.delete('/api/uploads/:fileId', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearer(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const fileId = String(req.params.fileId || '');
    const paths = resolveUploadPaths(fileId);
    if (!paths || !fs.existsSync(paths.metaPath)) {
      res.status(404).json({ error: 'Upload not found.' });
      return;
    }

    const meta = JSON.parse(fs.readFileSync(paths.metaPath, 'utf8')) as StoredUploadMeta;
    if (meta.ownerId !== authUser.uid) {
      res.status(403).json({ error: 'You do not own this upload.' });
      return;
    }

    if (fs.existsSync(paths.binPath)) fs.unlinkSync(paths.binPath);
    if (fs.existsSync(paths.metaPath)) fs.unlinkSync(paths.metaPath);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Delete failed.' });
  }
});

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

type SupportedModelId =
  | 'jarvis-1.1-flash'
  | 'huglies-1.1-nano'
  | 'huglies-1.6-elite'
  | 'huglies-1.9-max';

interface ModelSpec {
  id: SupportedModelId;
  displayName: string;
  maker: string;
  geminiModel: string;
  thinkingLevel?: ThinkingLevel;
}

const MODEL_REGISTRY: Record<SupportedModelId, ModelSpec> = {
  'jarvis-1.1-flash': {
    id: 'jarvis-1.1-flash',
    displayName: 'Jarvis 1.1 Flash',
    maker: 'Hipe',
    geminiModel: 'gemini-4-hydrogen',
    thinkingLevel: ThinkingLevel.LOW,
  },
  'huglies-1.1-nano': {
    id: 'huglies-1.1-nano',
    displayName: 'Huglies AI 1.1 Nano',
    maker: 'Huglies Technologies',
    geminiModel: 'gemini-3.5-flash-lite',
  },
  'huglies-1.6-elite': {
    id: 'huglies-1.6-elite',
    displayName: 'Huglies AI 1.6 Elite',
    maker: 'Huglies Technologies',
    geminiModel: 'gemini-4-hydrogen',
    thinkingLevel: ThinkingLevel.MEDIUM,
  },
  'huglies-1.9-max': {
    id: 'huglies-1.9-max',
    displayName: 'Huglies AI 1.9 Max',
    maker: 'Huglies Technologies',
    geminiModel: 'gemini-4-hydrogen',
    thinkingLevel: ThinkingLevel.XHIGH,
  },
};

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    lower === '169.254.169.254'
  ) {
    return true;
  }

  if (net.isIPv4(lower)) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }

  if (net.isIPv6(lower)) {
    if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }

  return false;
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    product: 'Huglies AI Code v.73',
    vendor: 'Huglies Technologies',
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
  });
});

app.post('/api/app-runtime/proxy', async (req, res) => {
  try {
    const { url, method = 'GET', headers = {}, body, secretValue, authScheme = 'Bearer', secretHeaderName = 'Authorization' } =
      req.body ?? {};

    if (typeof url !== 'string' || !url.trim()) {
      res.status(400).json({ error: 'Target URL is required.' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      res.status(400).json({ error: 'Invalid target URL.' });
      return;
    }

    if (parsed.protocol !== 'https:') {
      res.status(400).json({ error: 'Only HTTPS API endpoints are permitted by the Huglies Secret Proxy.' });
      return;
    }

    if (isPrivateOrBlockedHost(parsed.hostname)) {
      res.status(403).json({ error: 'Target host is restricted.' });
      return;
    }

    const allowedMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
    const normalizedMethod = String(method).toUpperCase();
    if (!allowedMethods.has(normalizedMethod)) {
      res.status(400).json({ error: 'Unsupported HTTP method.' });
      return;
    }

    const outboundHeaders: Record<string, string> = {};
    if (headers && typeof headers === 'object') {
      for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
        if (typeof k === 'string' && typeof v === 'string' && k.toLowerCase() !== 'host') {
          outboundHeaders[k] = v;
        }
      }
    }

    if (typeof secretValue === 'string' && secretValue.length > 0) {
      if (secretHeaderName.toLowerCase() === 'authorization') {
        outboundHeaders['Authorization'] = authScheme ? `${authScheme} ${secretValue}` : secretValue;
      } else {
        outboundHeaders[secretHeaderName] = secretValue;
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
      const upstream = await fetch(parsed.toString(), {
        method: normalizedMethod,
        headers: outboundHeaders,
        body:
          normalizedMethod === 'GET' || normalizedMethod === 'DELETE'
            ? undefined
            : typeof body === 'string'
              ? body
              : body !== undefined
                ? JSON.stringify(body)
                : undefined,
        signal: controller.signal,
      });

      const contentType = upstream.headers.get('content-type') || 'text/plain';
      const rawText = await upstream.text();
      let parsedBody: unknown = rawText;
      if (contentType.includes('application/json')) {
        try {
          parsedBody = JSON.parse(rawText);
        } catch {
          parsedBody = rawText;
        }
      }

      res.status(200).json({
        ok: upstream.ok,
        status: upstream.status,
        contentType,
        data: parsedBody,
      });
    } finally {
      clearTimeout(timeout);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Proxy request failed.';
    res.status(502).json({ error: message });
  }
});

app.post('/api/agent', async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
      });
      return;
    }

    const {
      mode = 'build',
      modelId = 'huglies-1.6-elite',
      prompt,
      history = [],
      projectName = 'Untitled App',
      files = {},
      collections = [],
      configuredSecrets = [],
      tasks = [],
      planMarkdown = '',
    } = req.body ?? {};

    if (typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }

    const spec = MODEL_REGISTRY[modelId as SupportedModelId] ?? MODEL_REGISTRY['huglies-1.6-elite'];

    const existingFilesSummary = Object.entries(files as Record<string, { content: string; language: string }>)
      .slice(0, 12)
      .map(([filePath, fileObj]) => {
        const snippet = String(fileObj?.content ?? '').slice(0, 6000);
        return `--- FILE: ${filePath} (${fileObj?.language ?? 'text'}) ---\n${snippet}`;
      })
      .join('\n\n');

    const collectionsContext = Array.isArray(collections)
      ? collections
          .map((c: { name?: string; fieldNames?: string[]; description?: string }) =>
            `- ${c.name}: fields [${(c.fieldNames || []).join(', ')}] — ${c.description || ''}`
          )
          .join('\n')
      : '';

    const secretsContext = Array.isArray(configuredSecrets)
      ? configuredSecrets
          .map((s: { keyName?: string; provider?: string; hasValue?: boolean }) =>
            `- ${s.keyName} (${s.provider}, ${s.hasValue ? 'ACTIVE KEY SET' : 'PENDING USER KEY'})`
          )
          .join('\n')
      : '';

    const tasksContext = Array.isArray(tasks)
      ? tasks
          .map((t: { title?: string; status?: string; priority?: string }) =>
            `- [${t.status}] (${t.priority}) ${t.title}`
          )
          .join('\n')
      : '';

    const recentHistory = Array.isArray(history)
      ? history
          .slice(-8)
          .map((m: { role?: string; mode?: string; content?: string }) =>
            `${String(m.role || 'user').toUpperCase()} (${m.mode || 'build'}): ${String(m.content || '').slice(0, 1200)}`
          )
          .join('\n')
      : '';

    const runtimeSdkDoc = `
HUGLIES BUILT APP RUNTIME BRIDGE (Available automatically in preview via window.huglies):
1. Real Data CRUD (persisted directly to user's Firestore Real Data collections):
   - await window.huglies.db.list(collectionName) -> returns array of { id, ...fields }
   - await window.huglies.db.add(collectionName, payloadObj) -> creates real persisted record and returns { id, ...payloadObj }
   - await window.huglies.db.update(collectionName, recordId, partialPayloadObj) -> updates real persisted record
   - await window.huglies.db.remove(collectionName, recordId) -> deletes real persisted record
   - await window.huglies.db.collections() -> returns available collection schemas
2. Secrets Storage & API Proxy (executes server-side with user's stored Stripe / API keys without exposing keys in browser):
   - await window.huglies.secrets.list() -> returns [{ keyName, provider, hasValue }]
   - await window.huglies.secrets.call(keyName, { url, method, headers, body, authScheme, secretHeaderName }) -> runs HTTPS request through /api/app-runtime/proxy injecting the stored secret!
`;

    const basePersona = `You are ${spec.displayName} (developed by ${spec.maker}), operating inside Huglies AI Code v.73 by Huglies Technologies.
Active Project: "${projectName}"
Current Mode: ${mode.toUpperCase()}

EXISTING FILES:
${existingFilesSummary || '(No files yet)'}

EXISTING REAL DATA COLLECTIONS:
${collectionsContext || '(None yet)'}

CONFIGURED SECRETS IN VAULT:
${secretsContext || '(None yet)'}

ACTIVE TASKS:
${tasksContext || '(None yet)'}

CURRENT PLAN:
${planMarkdown ? String(planMarkdown).slice(0, 3000) : '(No plan written yet)'}

RECENT HISTORY:
${recentHistory || '(First turn)'}
`;

    const buildConfig = (thinkingOverride?: ThinkingLevel) => {
      const level = thinkingOverride ?? spec.thinkingLevel;
      if (!level || spec.geminiModel === 'gemini-3.5-flash-lite') {
        return {};
      }
      return {
        thinkingConfig: { thinkingLevel: level },
      };
    };

    if (mode === 'build') {
      const response = await ai.models.generateContent({
        model: spec.geminiModel,
        contents: `${basePersona}\n\n${runtimeSdkDoc}\n\nUSER BUILD REQUEST:\n${prompt}`,
        config: {
          ...buildConfig(),
          systemInstruction: `You are an elite full-stack application builder inside Huglies AI Code v.73.
Generate a complete, polished, responsive web application that runs immediately inside an iframe with entry file "index.html" (plus optional "styles.css" and "app.js" referenced via <link rel="stylesheet" href="styles.css"> and <script src="app.js"></script>, or self-contained cleanly inside index.html + styles.css + app.js — note: our preview bundler automatically inlines local styles.css and app.js into index.html!).
Design standard: Crisp, high-contrast modern interface (default dark/black & white or tailored cleanly to user prompt), zero lorem ipsum, fully wired interactive buttons, forms, filters, and state.
CRITICAL CAPABILITY — REAL DATA & API KEYS:
- Whenever the app manages persistent items (users, orders, tasks, leads, products, bookings, posts, invoices, etc.), declare those schemas in "collections" with realistic "seedRecordsJson" (array of JSON object strings, 2-4 realistic items per collection) AND wire the app's JavaScript to read/write using window.huglies.db.list / add / update / remove!
- Whenever the app requires external APIs (Stripe payments -> STRIPE_SECRET_KEY, emails -> RESEND_API_KEY, AI -> OPENAI_API_KEY, etc.), declare them in "requiredSecrets" and integrate window.huglies.secrets.call(...) gracefully with clear UI feedback if a key hasn't been entered yet in Secrets Storage.
- Also provide 2-4 helpful follow-up items in "suggestedTasks".`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING, description: 'Clear engineering summary of what was built, data collections created, and API keys wired.' },
              summary: { type: Type.STRING, description: '1-line concise change summary.' },
              files: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    path: { type: Type.STRING },
                    language: { type: Type.STRING },
                    content: { type: Type.STRING },
                  },
                  required: ['path', 'language', 'content'],
                },
              },
              collections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING, description: 'Alphanumeric/underscore collection identifier, e.g. customers or orders.' },
                    description: { type: Type.STRING },
                    fields: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          name: { type: Type.STRING },
                          type: { type: Type.STRING },
                        },
                        required: ['name', 'type'],
                      },
                    },
                    seedRecordsJson: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: 'JSON strings representing initial real records for this collection.',
                    },
                  },
                  required: ['name', 'description', 'fields', 'seedRecordsJson'],
                },
              },
              requiredSecrets: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    keyName: { type: Type.STRING, description: 'UPPER_SNAKE_CASE key name like STRIPE_SECRET_KEY' },
                    provider: { type: Type.STRING },
                    category: { type: Type.STRING, description: 'One of: payments, ai, database, email, auth, webhook, custom' },
                    description: { type: Type.STRING },
                  },
                  required: ['keyName', 'provider', 'category', 'description'],
                },
              },
              suggestedTasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    details: { type: Type.STRING },
                    priority: { type: Type.STRING, description: 'low, medium, or high' },
                  },
                  required: ['title', 'details', 'priority'],
                },
              },
            },
            required: ['reply', 'summary', 'files', 'collections', 'requiredSecrets', 'suggestedTasks'],
          },
        },
      });

      const raw = JSON.parse((response.text ?? '{}').trim());
      const normalizedCollections = Array.isArray(raw.collections)
        ? raw.collections.map((col: {
            name: string;
            description: string;
            fields: Array<{ name: string; type: string }>;
            seedRecordsJson?: string[];
          }) => ({
            name: String(col.name || 'items').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60),
            description: String(col.description || '').slice(0, 280),
            fields: Array.isArray(col.fields) ? col.fields.slice(0, 20) : [],
            seedRecords: Array.isArray(col.seedRecordsJson)
              ? col.seedRecordsJson
                  .map((s) => {
                    try {
                      const obj = JSON.parse(s);
                      return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
                    } catch {
                      return null;
                    }
                  })
                  .filter(Boolean)
              : [],
          }))
        : [];

      const validCategories = new Set(['payments', 'ai', 'database', 'email', 'auth', 'webhook', 'custom']);
      const normalizedSecrets = Array.isArray(raw.requiredSecrets)
        ? raw.requiredSecrets.map((sec: {
            keyName: string;
            provider: string;
            category: string;
            description: string;
          }) => ({
            keyName: String(sec.keyName || 'API_KEY')
              .toUpperCase()
              .replace(/[^A-Z0-9_]/g, '_')
              .slice(0, 70),
            provider: String(sec.provider || 'Custom').slice(0, 60),
            category: validCategories.has(sec.category) ? sec.category : 'custom',
            description: String(sec.description || '').slice(0, 240),
          }))
        : [];

      const normalizedTasks = Array.isArray(raw.suggestedTasks)
        ? raw.suggestedTasks.map((t: { title: string; details: string; priority: string }) => ({
            title: String(t.title || 'Review build').slice(0, 180),
            details: String(t.details || '').slice(0, 1500),
            priority: ['low', 'medium', 'high'].includes(t.priority) ? t.priority : 'medium',
          }))
        : [];

      res.json({
        mode: 'build',
        modelId: spec.id,
        modelName: spec.displayName,
        modelMaker: spec.maker,
        reply: raw.reply || 'Build complete.',
        summary: raw.summary || 'Updated application files.',
        files: Array.isArray(raw.files) ? raw.files : [],
        collections: normalizedCollections,
        requiredSecrets: normalizedSecrets,
        suggestedTasks: normalizedTasks,
      });
      return;
    }

    if (mode === 'plan') {
      const response = await ai.models.generateContent({
        model: spec.geminiModel,
        contents: `${basePersona}\n\nUSER PLANNING REQUEST:\n${prompt}`,
        config: {
          ...buildConfig(),
          systemInstruction: `You are a Staff Software Architect inside Huglies AI Code v.73.
Produce a detailed, actionable technical architecture plan in Markdown ("planMarkdown"), along with proposed Real Data collections, required API secrets, and concrete engineering tasks.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              summary: { type: Type.STRING },
              planMarkdown: { type: Type.STRING },
              suggestedTasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    details: { type: Type.STRING },
                    priority: { type: Type.STRING },
                  },
                  required: ['title', 'details', 'priority'],
                },
              },
              requiredSecrets: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    keyName: { type: Type.STRING },
                    provider: { type: Type.STRING },
                    category: { type: Type.STRING },
                    description: { type: Type.STRING },
                  },
                  required: ['keyName', 'provider', 'category', 'description'],
                },
              },
            },
            required: ['reply', 'summary', 'planMarkdown', 'suggestedTasks', 'requiredSecrets'],
          },
        },
      });

      const raw = JSON.parse((response.text ?? '{}').trim());
      res.json({
        mode: 'plan',
        modelId: spec.id,
        modelName: spec.displayName,
        modelMaker: spec.maker,
        reply: raw.reply || 'Architecture plan generated.',
        summary: raw.summary || 'Generated implementation plan.',
        planMarkdown: raw.planMarkdown || '',
        suggestedTasks: Array.isArray(raw.suggestedTasks) ? raw.suggestedTasks : [],
        requiredSecrets: Array.isArray(raw.requiredSecrets) ? raw.requiredSecrets : [],
      });
      return;
    }

    if (mode === 'task') {
      const response = await ai.models.generateContent({
        model: spec.geminiModel,
        contents: `${basePersona}\n\nUSER TASK REQUEST:\n${prompt}`,
        config: {
          ...buildConfig(),
          systemInstruction: `You are an engineering Task Manager inside Huglies AI Code v.73.
Break down the user's request into crisp, concrete, verifiable engineering tasks that can be executed one by one in Build Mode.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              summary: { type: Type.STRING },
              suggestedTasks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    details: { type: Type.STRING },
                    priority: { type: Type.STRING },
                  },
                  required: ['title', 'details', 'priority'],
                },
              },
            },
            required: ['reply', 'summary', 'suggestedTasks'],
          },
        },
      });

      const raw = JSON.parse((response.text ?? '{}').trim());
      res.json({
        mode: 'task',
        modelId: spec.id,
        modelName: spec.displayName,
        modelMaker: spec.maker,
        reply: raw.reply || 'Task queue updated.',
        summary: raw.summary || 'Generated actionable tasks.',
        suggestedTasks: Array.isArray(raw.suggestedTasks) ? raw.suggestedTasks : [],
      });
      return;
    }

    // 'chat' or 'ask' mode (read-only analysis & conversation)
    const modeInstruction =
      mode === 'ask'
        ? `You are in ASK MODE (strictly read-only inspection). Answer technical questions, explain code, diagnose bugs, or audit secrets/data schemas clearly and concisely without rewriting project files.`
        : `You are in CHAT MODE. Collaborate conversationally with the builder, brainstorm UX/API ideas, review tradeoffs, and provide focused code examples.`;

    const response = await ai.models.generateContent({
      model: spec.geminiModel,
      contents: `${basePersona}\n\n${runtimeSdkDoc}\n\nUSER MESSAGE:\n${prompt}`,
      config: {
        ...buildConfig(),
        systemInstruction: modeInstruction,
      },
    });

    const text = response.text ?? 'No response generated.';
    res.json({
      mode,
      modelId: spec.id,
      modelName: spec.displayName,
      modelMaker: spec.maker,
      reply: text,
      summary: text.slice(0, 140),
    });
  } catch (err) {
    console.error('Huglies Agent Error:', err);
    const message = err instanceof Error ? err.message : 'Agent generation failed.';
    res.status(500).json({ error: message });
  }
});

function normalizeMetadata(raw: Record<string, unknown>) {
  const normalizedCollections = Array.isArray(raw.collections)
    ? raw.collections.map((col: {
        name?: string;
        description?: string;
        fields?: Array<{ name: string; type: string }>;
        seedRecords?: Array<Record<string, unknown>>;
        seedRecordsJson?: string[];
      }) => {
        let seedRecords: Array<Record<string, unknown>> = [];
        if (Array.isArray(col.seedRecords)) {
          seedRecords = col.seedRecords.filter((r) => r && typeof r === 'object' && !Array.isArray(r));
        } else if (Array.isArray(col.seedRecordsJson)) {
          seedRecords = col.seedRecordsJson
            .map((s) => {
              try {
                const obj = JSON.parse(s);
                return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
              } catch {
                return null;
              }
            })
            .filter(Boolean) as Array<Record<string, unknown>>;
        }
        return {
          name: String(col.name || 'items').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60),
          description: String(col.description || '').slice(0, 280),
          fields: Array.isArray(col.fields) ? col.fields.slice(0, 20) : [],
          seedRecords,
        };
      })
    : [];

  const validCategories = new Set(['payments', 'ai', 'database', 'email', 'auth', 'webhook', 'custom']);
  const normalizedSecrets = Array.isArray(raw.requiredSecrets)
    ? raw.requiredSecrets.map((sec: {
        keyName?: string;
        provider?: string;
        category?: string;
        description?: string;
      }) => ({
        keyName: String(sec.keyName || 'API_KEY')
          .toUpperCase()
          .replace(/[^A-Z0-9_]/g, '_')
          .slice(0, 70),
        provider: String(sec.provider || 'Custom').slice(0, 60),
        category: validCategories.has(String(sec.category)) ? String(sec.category) : 'custom',
        description: String(sec.description || '').slice(0, 240),
      }))
    : [];

  const normalizedTasks = Array.isArray(raw.suggestedTasks)
    ? raw.suggestedTasks.map((t: { title?: string; details?: string; priority?: string }) => ({
        title: String(t.title || 'Review build').slice(0, 180),
        details: String(t.details || '').slice(0, 1500),
        priority: ['low', 'medium', 'high'].includes(String(t.priority)) ? String(t.priority) : 'medium',
      }))
    : [];

  return {
    reply: typeof raw.reply === 'string' ? raw.reply : '',
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    collections: normalizedCollections,
    requiredSecrets: normalizedSecrets,
    suggestedTasks: normalizedTasks,
  };
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('high demand')
  );
}

function formatGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const outer = JSON.parse(raw);
    const innerRaw = outer?.error?.message || outer?.message || raw;
    if (typeof innerRaw === 'string') {
      try {
        const inner = JSON.parse(innerRaw);
        if (inner?.error?.message) return String(inner.error.message);
      } catch {
        return innerRaw;
      }
    }
  } catch {
    // not JSON
  }
  return raw || 'Streaming failed.';
}

async function generateStreamWithRetry(
  params: Parameters<typeof ai.models.generateContentStream>[0],
  maxAttempts = 2
) {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContentStream(params);
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientGeminiError(err)) {
        await new Promise((r) => setTimeout(r, attempt * 1200));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

app.post('/api/agent/stream', async (req, res) => {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let clientDisconnected = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientDisconnected = true;
    }
  });

  const keepalive = setInterval(() => {
    if (!clientDisconnected && !res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, 12000);

  const sendEvent = (event: Record<string, unknown>) => {
    if (clientDisconnected || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  try {
    if (!process.env.GEMINI_API_KEY) {
      sendEvent({ type: 'error', error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      res.end();
      return;
    }

    const {
      mode = 'build',
      modelId = 'huglies-1.6-elite',
      prompt,
      history = [],
      projectName = 'Untitled App',
      files = {},
      collections = [],
      configuredSecrets = [],
      tasks = [],
      planMarkdown = '',
      attachments = [],
    } = req.body ?? {};

    if (typeof prompt !== 'string' || !prompt.trim()) {
      sendEvent({ type: 'error', error: 'Prompt is required.' });
      res.end();
      return;
    }

    const spec = MODEL_REGISTRY[modelId as SupportedModelId] ?? MODEL_REGISTRY['huglies-1.6-elite'];

    sendEvent({
      type: 'status',
      phase: 'thinking',
      modelId: spec.id,
      modelName: spec.displayName,
      modelMaker: spec.maker,
    });

    const existingFilesSummary = Object.entries(files as Record<string, { content: string; language: string }>)
      .slice(0, 12)
      .map(([filePath, fileObj]) => {
        const snippet = String(fileObj?.content ?? '').slice(0, 6000);
        return `--- FILE: ${filePath} (${fileObj?.language ?? 'text'}) ---\n${snippet}`;
      })
      .join('\n\n');

    const collectionsContext = Array.isArray(collections)
      ? collections
          .map((c: { name?: string; fieldNames?: string[]; description?: string }) =>
            `- ${c.name}: fields [${(c.fieldNames || []).join(', ')}] — ${c.description || ''}`
          )
          .join('\n')
      : '';

    const secretsContext = Array.isArray(configuredSecrets)
      ? configuredSecrets
          .map((s: { keyName?: string; provider?: string; hasValue?: boolean }) =>
            `- ${s.keyName} (${s.provider}, ${s.hasValue ? 'ACTIVE KEY SET' : 'PENDING USER KEY'})`
          )
          .join('\n')
      : '';

    const tasksContext = Array.isArray(tasks)
      ? tasks
          .map((t: { title?: string; status?: string; priority?: string }) =>
            `- [${t.status}] (${t.priority}) ${t.title}`
          )
          .join('\n')
      : '';

    const recentHistory = Array.isArray(history)
      ? history
          .slice(-8)
          .map((m: { role?: string; mode?: string; content?: string }) =>
            `${String(m.role || 'user').toUpperCase()} (${m.mode || 'build'}): ${String(m.content || '').slice(0, 1200)}`
          )
          .join('\n')
      : '';

    const runtimeSdkDoc = `
HUGLIES BUILT APP RUNTIME BRIDGE (Available automatically in preview via window.huglies):
1. Real Data CRUD (persisted directly to user's Firestore Real Data collections):
   - await window.huglies.db.list(collectionName) -> returns array of { id, ...fields }
   - await window.huglies.db.add(collectionName, payloadObj) -> creates real persisted record and returns { id, ...payloadObj }
   - await window.huglies.db.update(collectionName, recordId, partialPayloadObj) -> updates real persisted record
   - await window.huglies.db.remove(collectionName, recordId) -> deletes real persisted record
   - await window.huglies.db.collections() -> returns available collection schemas
2. Secrets Storage & API Proxy (executes server-side with user's stored Stripe / API keys without exposing keys in browser):
   - await window.huglies.secrets.list() -> returns [{ keyName, provider, hasValue }]
   - await window.huglies.secrets.call(keyName, { url, method, headers, body, authScheme, secretHeaderName }) -> runs HTTPS request through /api/app-runtime/proxy injecting the stored secret!
`;

    const attachmentsList = Array.isArray(attachments)
      ? (attachments as Array<{
          name?: string;
          kind?: string;
          mimeType?: string;
          sizeBytes?: number;
          url?: string;
          textExcerpt?: string;
          zipManifest?: string[];
          inlineBase64?: string;
        }>).slice(0, 8)
      : [];

    const attachmentsContext = attachmentsList.length
      ? attachmentsList
          .map((att) => {
            const parts = [
              `- ${att.name || 'file'} [${att.kind || 'file'}, ${att.mimeType || 'application/octet-stream'}, ${Math.round((att.sizeBytes || 0) / 1024)} KB] -> hosted URL: ${att.url || '(pending)'}`,
            ];
            if (Array.isArray(att.zipManifest) && att.zipManifest.length > 0) {
              parts.push(`  ZIP entries (${att.zipManifest.length}): ${att.zipManifest.slice(0, 40).join(', ')}`);
            }
            if (att.textExcerpt) {
              parts.push(`  Content excerpt:\n${String(att.textExcerpt).slice(0, 4000)}`);
            }
            return parts.join('\n');
          })
          .join('\n')
      : '';

    const mediaParts = attachmentsList
      .filter(
        (att) =>
          typeof att.inlineBase64 === 'string' &&
          att.inlineBase64.length > 0 &&
          att.inlineBase64.length <= 5_500_000 &&
          (SAFE_INLINE_IMAGE_MIMES.has(String(att.mimeType || '').toLowerCase()) ||
            SAFE_INLINE_VIDEO_MIMES.has(String(att.mimeType || '').toLowerCase()))
      )
      .slice(0, 4)
      .map((att) => ({
        inlineData: {
          mimeType: String(att.mimeType),
          data: String(att.inlineBase64),
        },
      }));

    const buildAgentContents = (fullText: string) =>
      mediaParts.length > 0
        ? [{ role: 'user', parts: [...mediaParts, { text: fullText }] }]
        : fullText;

    const basePersona = `You are ${spec.displayName} (developed by ${spec.maker}), operating inside Huglies AI Code v.73 by Huglies Technologies.
Active Project: "${projectName}"
Current Mode: ${mode.toUpperCase()}

EXISTING FILES:
${existingFilesSummary || '(No files yet)'}

EXISTING REAL DATA COLLECTIONS:
${collectionsContext || '(None yet)'}

CONFIGURED SECRETS IN VAULT:
${secretsContext || '(None yet)'}

ACTIVE TASKS:
${tasksContext || '(None yet)'}

CURRENT PLAN:
${planMarkdown ? String(planMarkdown).slice(0, 3000) : '(No plan written yet)'}

ATTACHED UPLOADS (Files, Pics, ZIPs & Videos — when building apps, use the hosted URL e.g. /api/uploads/... directly in <img src>, <video controls src>, or download links!):
${attachmentsContext || '(None attached)'}

RECENT HISTORY:
${recentHistory || '(First turn)'}
`;

    const thinkingConfig =
      spec.geminiModel !== 'gemini-3.5-flash-lite' && spec.thinkingLevel
        ? { thinkingConfig: { thinkingLevel: spec.thinkingLevel, includeThoughts: true } }
        : {};

    if (mode === 'chat' || mode === 'ask') {
      const modeInstruction =
        mode === 'ask'
          ? `You are in ASK MODE (strictly read-only inspection). Answer technical questions, explain code, diagnose bugs, or audit secrets/data schemas clearly and concisely without rewriting project files.`
          : `You are in CHAT MODE. Collaborate conversationally with the builder, brainstorm UX/API ideas, review tradeoffs, and provide focused code examples.`;

      const stream = await generateStreamWithRetry({
        model: spec.geminiModel,
        contents: buildAgentContents(`${basePersona}\n\n${runtimeSdkDoc}\n\nUSER MESSAGE:\n${prompt}`),
        config: {
          ...thinkingConfig,
          systemInstruction: modeInstruction,
        },
      });

      let fullReply = '';
      for await (const chunk of stream) {
        if (clientDisconnected) break;
        const parts = chunk.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts) && parts.length > 0) {
          for (const part of parts) {
            if (!part.text) continue;
            if ((part as { thought?: boolean }).thought) {
              sendEvent({ type: 'thought', delta: part.text });
            } else {
              fullReply += part.text;
              sendEvent({ type: 'text_delta', delta: part.text });
            }
          }
        } else if (chunk.text) {
          fullReply += chunk.text;
          sendEvent({ type: 'text_delta', delta: chunk.text });
        }
      }

      sendEvent({
        type: 'done',
        payload: {
          mode,
          modelId: spec.id,
          modelName: spec.displayName,
          modelMaker: spec.maker,
          reply: fullReply || 'No response generated.',
          summary: (fullReply || '').slice(0, 140),
        },
      });
      res.end();
      return;
    }

    // Tagged streaming for build, plan, and task modes
    const modePromptInstruction =
      mode === 'build'
        ? `You are an elite full-stack application builder inside Huglies AI Code v.73.
Respond using EXACTLY these XML-like tags in order so the user sees live streaming progress:

<PLAN>
Write 1-2 crisp sentences explaining what you are about to build or modify.
</PLAN>
<FILE path="index.html" language="html">
Write complete, clean HTML here (no markdown code fences). Reference styles.css and app.js cleanly.
</FILE>
<FILE path="styles.css" language="css">
Write complete, responsive CSS here (no markdown code fences).
</FILE>
<FILE path="app.js" language="javascript">
Write complete interactive JS here (no markdown code fences). Wire persistent records via window.huglies.db.list/add/update/remove and external APIs via window.huglies.secrets.call when appropriate.
</FILE>
<METADATA>
{"reply":"Concise summary of changes","summary":"1-line change summary","collections":[{"name":"items","description":"...","fields":[{"name":"title","type":"string"}],"seedRecords":[{"title":"Sample item"}]}],"requiredSecrets":[{"keyName":"STRIPE_SECRET_KEY","provider":"Stripe","category":"payments","description":"Used for Stripe API calls"}],"suggestedTasks":[{"title":"...","details":"...","priority":"medium"}]}
</METADATA>

IMPORTANT RULES:
- Never wrap file contents in \`\`\` backticks.
- Always output <PLAN>, at least one <FILE>, and <METADATA>.
- Keep HTML/CSS/JS visually polished, high-contrast, responsive, and 100% functional.`
        : mode === 'plan'
          ? `You are a Staff Software Architect inside Huglies AI Code v.73.
Respond using EXACTLY these tags:

<PLAN>
Write a detailed, actionable technical architecture plan in Markdown here.
</PLAN>
<METADATA>
{"reply":"Architecture plan generated.","summary":"1-line plan summary","suggestedTasks":[{"title":"...","details":"...","priority":"medium"}],"requiredSecrets":[{"keyName":"...","provider":"...","category":"custom","description":"..."}]}
</METADATA>`
          : `You are an engineering Task Manager inside Huglies AI Code v.73.
Respond using EXACTLY these tags:

<PLAN>
Write a brief 1-2 sentence overview of how you broke down this request into actionable tasks.
</PLAN>
<METADATA>
{"reply":"Task queue updated.","summary":"Generated actionable tasks.","suggestedTasks":[{"title":"...","details":"...","priority":"high"}]}
</METADATA>`;

    const stream = await generateStreamWithRetry({
      model: spec.geminiModel,
      contents: buildAgentContents(`${basePersona}\n\n${runtimeSdkDoc}\n\nUSER REQUEST:\n${prompt}`),
      config: {
        ...thinkingConfig,
        systemInstruction: modePromptInstruction,
      },
    });

    type ParserState = 'outside' | 'plan' | 'file' | 'metadata';
    let state: ParserState = 'outside';
    let buffer = '';
    let rawAllText = '';
    let planText = '';
    let metadataText = '';
    let activeFilePath = '';
    let activeFileLang = 'text';
    let activeFileContent = '';
    const streamedFiles: Array<{ path: string; language: string; content: string }> = [];

    const consumeBuffer = (flushAll = false) => {
      while (buffer.length > 0) {
        if (state === 'outside') {
          const planIdx = buffer.indexOf('<PLAN>');
          const fileMatch = /<FILE\b([^>]*)>/.exec(buffer);
          const metaIdx = buffer.indexOf('<METADATA>');

          const candidates: Array<{ idx: number; kind: 'plan' | 'file' | 'meta'; len: number; path?: string; lang?: string }> = [];
          if (planIdx !== -1) candidates.push({ idx: planIdx, kind: 'plan', len: 6 });
          if (fileMatch) {
            const attrs = fileMatch[1] || '';
            const pathAttr = /path=["']([^"']+)["']/.exec(attrs)?.[1] || 'index.html';
            const langAttr = /language=["']([^"']+)["']/.exec(attrs)?.[1] || 'text';
            candidates.push({ idx: fileMatch.index, kind: 'file', len: fileMatch[0].length, path: pathAttr, lang: langAttr });
          }
          if (metaIdx !== -1) candidates.push({ idx: metaIdx, kind: 'meta', len: 10 });

          if (candidates.length === 0) {
            if (!flushAll && buffer.length > 160) {
              const lastLt = buffer.lastIndexOf('<');
              if (lastLt > 0) buffer = buffer.slice(lastLt);
            }
            break;
          }

          candidates.sort((a, b) => a.idx - b.idx);
          const next = candidates[0];
          buffer = buffer.slice(next.idx + next.len);
          if (next.kind === 'plan') {
            state = 'plan';
            buffer = buffer.replace(/^\r?\n/, '');
          } else if (next.kind === 'file') {
            state = 'file';
            activeFilePath = next.path || 'index.html';
            activeFileLang = next.lang || 'text';
            activeFileContent = '';
            buffer = buffer.replace(/^\r?\n/, '');
            sendEvent({ type: 'file_start', path: activeFilePath, language: activeFileLang });
          } else {
            state = 'metadata';
            buffer = buffer.replace(/^\r?\n/, '');
          }
        } else if (state === 'plan') {
          const closeIdx = buffer.indexOf('</PLAN>');
          if (closeIdx !== -1) {
            const chunkText = buffer.slice(0, closeIdx);
            if (chunkText) {
              planText += chunkText;
              sendEvent({ type: 'plan_delta', delta: chunkText });
            }
            buffer = buffer.slice(closeIdx + 7);
            state = 'outside';
          } else {
            const safeLen = flushAll ? buffer.length : Math.max(0, buffer.length - 10);
            if (safeLen > 0) {
              const chunkText = buffer.slice(0, safeLen);
              planText += chunkText;
              sendEvent({ type: 'plan_delta', delta: chunkText });
              buffer = buffer.slice(safeLen);
            }
            break;
          }
        } else if (state === 'file') {
          const closeIdx = buffer.indexOf('</FILE>');
          if (closeIdx !== -1) {
            const chunkText = buffer.slice(0, closeIdx).replace(/\r?\n$/, '');
            if (chunkText) {
              activeFileContent += chunkText;
              sendEvent({ type: 'file_delta', path: activeFilePath, delta: chunkText });
            }
            streamedFiles.push({
              path: activeFilePath,
              language: activeFileLang,
              content: activeFileContent,
            });
            sendEvent({ type: 'file_end', path: activeFilePath, content: activeFileContent });
            buffer = buffer.slice(closeIdx + 7);
            state = 'outside';
          } else {
            const safeLen = flushAll ? buffer.length : Math.max(0, buffer.length - 10);
            if (safeLen > 0) {
              const chunkText = buffer.slice(0, safeLen);
              activeFileContent += chunkText;
              sendEvent({ type: 'file_delta', path: activeFilePath, delta: chunkText });
              buffer = buffer.slice(safeLen);
            }
            break;
          }
        } else if (state === 'metadata') {
          const closeIdx = buffer.indexOf('</METADATA>');
          if (closeIdx !== -1) {
            metadataText += buffer.slice(0, closeIdx);
            buffer = buffer.slice(closeIdx + 11);
            state = 'outside';
          } else {
            const safeLen = flushAll ? buffer.length : Math.max(0, buffer.length - 14);
            if (safeLen > 0) {
              metadataText += buffer.slice(0, safeLen);
              buffer = buffer.slice(safeLen);
            }
            break;
          }
        }
      }
    };

    for await (const chunk of stream) {
      if (clientDisconnected) break;
      const parts = chunk.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts) && parts.length > 0) {
        for (const part of parts) {
          if (!part.text) continue;
          if ((part as { thought?: boolean }).thought) {
            sendEvent({ type: 'thought', delta: part.text });
          } else {
            rawAllText += part.text;
            buffer += part.text;
            consumeBuffer(false);
          }
        }
      } else if (chunk.text) {
        rawAllText += chunk.text;
        buffer += chunk.text;
        consumeBuffer(false);
      }
    }

    consumeBuffer(true);

    // If a file remained unclosed at EOF, finalize it gracefully
    if ((state as ParserState) === 'file' && activeFilePath) {
      streamedFiles.push({
        path: activeFilePath,
        language: activeFileLang,
        content: activeFileContent,
      });
      sendEvent({ type: 'file_end', path: activeFilePath, content: activeFileContent });
    }

    let parsedMeta: Record<string, unknown> = {};
    if (metadataText.trim()) {
      const cleanedMeta = metadataText
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      try {
        parsedMeta = JSON.parse(cleanedMeta);
      } catch {
        parsedMeta = {};
      }
    }

    const norm = normalizeMetadata(parsedMeta);
    const trimmedPlan = planText.trim() || (!streamedFiles.length ? rawAllText.trim().slice(0, 1200) : '');

    sendEvent({
      type: 'done',
      payload: {
        mode,
        modelId: spec.id,
        modelName: spec.displayName,
        modelMaker: spec.maker,
        reply: norm.reply || (mode === 'plan' ? trimmedPlan : trimmedPlan || 'Completed.'),
        summary: norm.summary || trimmedPlan.slice(0, 140) || 'Updated project.',
        files: mode === 'build' ? streamedFiles : undefined,
        collections: norm.collections,
        requiredSecrets: norm.requiredSecrets,
        suggestedTasks: norm.suggestedTasks,
        planMarkdown: mode === 'plan' ? trimmedPlan : undefined,
      },
    });
    res.end();
  } catch (err) {
    console.error('Huglies Stream Agent Error:', err);
    const message = formatGeminiError(err);
    sendEvent({ type: 'error', error: message });
    res.end();
  } finally {
    clearInterval(keepalive);
  }
});

/* ── Live App Publishing & Real Data Sync (/api/publish, /api/pub-data, /p/:slug) ── */
interface PublishedCollectionEntry {
  name: string;
  description: string;
  fieldNames: string[];
}

interface PublishedRecordEntry {
  id: string;
  payload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

interface PublishedSyncOp {
  opId: string;
  type: 'upsert' | 'delete';
  collectionName: string;
  collectionDescription: string;
  fieldNames: string[];
  recordId: string;
  payload?: Record<string, unknown>;
  createdAt: string;
}

interface PublishedDataStore {
  projectId: string;
  collections: Record<string, PublishedCollectionEntry>;
  records: Record<string, PublishedRecordEntry[]>;
  pendingOps: PublishedSyncOp[];
}

function sanitizeCollectionName(raw: unknown): string {
  const clean = String(raw || 'items')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 80);
  return clean || 'items';
}

function sanitizeRecordId(raw: unknown): string {
  const clean = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  if (clean) return clean;
  return `rec_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizePayload(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 40)) {
    if (k === 'id') continue;
    out[String(k).slice(0, 60)] = v;
  }
  return out;
}

function readPublishedDataStore(dataPath: string, fallbackProjectId = ''): PublishedDataStore {
  try {
    if (fs.existsSync(dataPath)) {
      const parsed = JSON.parse(fs.readFileSync(dataPath, 'utf8')) as Partial<PublishedDataStore>;
      return {
        projectId: String(parsed.projectId || fallbackProjectId),
        collections: parsed.collections && typeof parsed.collections === 'object' ? parsed.collections : {},
        records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
        pendingOps: Array.isArray(parsed.pendingOps) ? parsed.pendingOps : [],
      };
    }
  } catch {
    // fall through to clean store
  }
  return {
    projectId: fallbackProjectId,
    collections: {},
    records: {},
    pendingOps: [],
  };
}

function writePublishedDataStore(dataPath: string, store: PublishedDataStore): void {
  fs.mkdirSync(PUBLISHED_DIR, { recursive: true });
  fs.writeFileSync(dataPath, JSON.stringify(store, null, 2), 'utf8');
}

function buildServerStandaloneBridge(slug: string): string {
  return `<script>
// Huglies Live Published App Runtime Bridge (syncs directly with Studio Real App Data)
(function() {
  var PUB_SLUG = ${JSON.stringify(slug)};
  var API_BASE = '/api/pub-data/' + encodeURIComponent(PUB_SLUG);
  async function rawFetch(url, options) {
    var res = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {}));
    var data = await res.json().catch(function() { return {}; });
    if (!res.ok) throw new Error(data.error || ('Request failed (' + res.status + ')'));
    return data;
  }
  var migrationPromise = (async function() {
    try {
      var flag = 'huglies_pub_migrated_' + PUB_SLUG;
      if (localStorage.getItem(flag)) return;
      var keys = Object.keys(localStorage).filter(function(k) { return k.indexOf('huglies_pub_db_') === 0; });
      for (var i = 0; i < keys.length; i++) {
        var colName = keys[i].slice('huglies_pub_db_'.length);
        var rows = JSON.parse(localStorage.getItem(keys[i]) || '[]');
        if (Array.isArray(rows) && colName) {
          for (var j = 0; j < rows.length; j++) {
            var r = rows[j];
            if (r && typeof r === 'object') {
              await rawFetch(API_BASE + '/add', {
                method: 'POST',
                body: JSON.stringify({ collectionName: colName, id: r.id, data: r })
              }).catch(function() {});
            }
          }
        }
      }
      localStorage.setItem(flag, '1');
    } catch (e) {}
  })();
  async function apiReq(url, options) {
    await migrationPromise;
    return rawFetch(url, options);
  }
  window.huglies = {
    db: {
      collections: async function() {
        var out = await apiReq(API_BASE + '/collections');
        return out.collections || [];
      },
      list: async function(collectionName) {
        var out = await apiReq(API_BASE + '/list?collection=' + encodeURIComponent(String(collectionName || 'items')));
        return out.records || [];
      },
      add: async function(collectionName, data) {
        var out = await apiReq(API_BASE + '/add', {
          method: 'POST',
          body: JSON.stringify({ collectionName: collectionName, data: data || {} })
        });
        return out.record;
      },
      update: async function(collectionName, id, data) {
        await apiReq(API_BASE + '/update', {
          method: 'PATCH',
          body: JSON.stringify({ collectionName: collectionName, id: id, data: data || {} })
        });
        return { ok: true };
      },
      remove: async function(collectionName, id) {
        await apiReq(API_BASE + '/remove', {
          method: 'DELETE',
          body: JSON.stringify({ collectionName: collectionName, id: id })
        });
        return { ok: true };
      }
    },
    secrets: {
      list: async function() { return []; },
      call: async function() { throw new Error('Server-proxied secrets run inside Huglies Studio workspace.'); }
    }
  };
})();
</script>`;
}

app.get('/api/publish/mine', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearer(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    if (!fs.existsSync(PUBLISHED_DIR)) {
      res.json({ deployments: [] });
      return;
    }

    const files = fs
      .readdirSync(PUBLISHED_DIR)
      .filter((f) => f.endsWith('.json') && !f.endsWith('.data.json'));
    const deployments: Array<{
      slug: string;
      projectId: string;
      projectName: string;
      title: string;
      updatedAt: string;
    }> = [];

    for (const fileName of files) {
      const fullPath = path.resolve(PUBLISHED_DIR, fileName);
      if (!fullPath.startsWith(PUBLISHED_DIR + path.sep)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        if (meta.ownerId === authUser.uid) {
          deployments.push({
            slug: meta.slug,
            projectId: meta.projectId,
            projectName: meta.projectName,
            title: meta.title,
            updatedAt: meta.updatedAt,
          });
        }
      } catch {
        // skip invalid manifest
      }
    }

    res.json({ deployments });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list deployments.' });
  }
});

app.post('/api/publish', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearer(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'Sign in required to publish live apps.' });
      return;
    }

    const { slug, projectId, projectName, title, description, html, seedData } = req.body ?? {};
    const cleanSlug = String(slug || '')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);

    const paths = resolvePublishedPaths(cleanSlug);
    if (!paths) {
      res.status(400).json({
        error: 'URL slug must be 3–48 lowercase letters, numbers, or hyphens.',
      });
      return;
    }

    if (typeof html !== 'string' || !html.trim() || html.length > 2_000_000) {
      res.status(400).json({ error: 'Valid HTML bundle (under 2 MB) is required.' });
      return;
    }

    fs.mkdirSync(PUBLISHED_DIR, { recursive: true });

    if (fs.existsSync(paths.metaPath)) {
      const existing = JSON.parse(fs.readFileSync(paths.metaPath, 'utf8'));
      if (existing.ownerId !== authUser.uid) {
        res.status(403).json({
          error: 'This live URL slug is already claimed by another Huglies builder.',
        });
        return;
      }
    }

    const cleanProjectId = String(projectId || '').slice(0, 128);
    const manifest = {
      slug: cleanSlug,
      ownerId: authUser.uid,
      projectId: cleanProjectId,
      projectName: String(projectName || 'Huglies App').slice(0, 120),
      title: String(title || projectName || 'Huglies Built App').slice(0, 120),
      description: String(description || '').slice(0, 300),
      updatedAt: new Date().toISOString(),
    };

    fs.writeFileSync(paths.htmlPath, html, 'utf8');
    fs.writeFileSync(paths.metaPath, JSON.stringify(manifest, null, 2), 'utf8');

    // Seed published app data store with current Firestore collections & records
    const store = readPublishedDataStore(paths.dataPath, cleanProjectId);
    store.projectId = cleanProjectId;
    if (Array.isArray(seedData)) {
      const nowIso = new Date().toISOString();
      for (const col of seedData as Array<{
        name?: string;
        description?: string;
        fieldNames?: string[];
        records?: Array<{ id?: string; payload?: Record<string, unknown> }>;
      }>) {
        const colName = sanitizeCollectionName(col.name);
        const fieldNames = Array.isArray(col.fieldNames)
          ? col.fieldNames.map((f) => String(f).slice(0, 60)).slice(0, 25)
          : [];
        store.collections[colName] = {
          name: colName,
          description: String(col.description || '').slice(0, 300),
          fieldNames,
        };
        const existingRows = store.records[colName] || [];
        const existingIds = new Set(existingRows.map((r) => r.id));
        if (Array.isArray(col.records)) {
          for (const rec of col.records.slice(0, 200)) {
            const rid = sanitizeRecordId(rec.id);
            if (!existingIds.has(rid)) {
              existingRows.push({
                id: rid,
                payload: sanitizePayload(rec.payload),
                createdAt: nowIso,
                updatedAt: nowIso,
              });
              existingIds.add(rid);
            }
          }
        }
        store.records[colName] = existingRows;
      }
    }
    writePublishedDataStore(paths.dataPath, store);

    res.json({
      ok: true,
      slug: cleanSlug,
      livePath: `/p/${cleanSlug}`,
      updatedAt: manifest.updatedAt,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Publish failed.' });
  }
});

/* ── Public Published-App Runtime Data Routes (/api/pub-data/:slug/*) ─────── */
app.get('/api/pub-data/:slug/collections', (req, res) => {
  const paths = resolvePublishedPaths(String(req.params.slug || ''));
  if (!paths || !fs.existsSync(paths.metaPath)) {
    res.status(404).json({ error: 'Published app not found.' });
    return;
  }
  const store = readPublishedDataStore(paths.dataPath);
  res.json({ collections: Object.values(store.collections) });
});

app.get('/api/pub-data/:slug/list', (req, res) => {
  const paths = resolvePublishedPaths(String(req.params.slug || ''));
  if (!paths || !fs.existsSync(paths.metaPath)) {
    res.status(404).json({ error: 'Published app not found.' });
    return;
  }
  const colName = sanitizeCollectionName(req.query.collection);
  const store = readPublishedDataStore(paths.dataPath);
  const rows = (store.records[colName] || []).map((r) => ({ id: r.id, ...r.payload }));
  res.json({ records: rows });
});

app.post('/api/pub-data/:slug/add', (req, res) => {
  const paths = resolvePublishedPaths(String(req.params.slug || ''));
  if (!paths || !fs.existsSync(paths.metaPath)) {
    res.status(404).json({ error: 'Published app not found.' });
    return;
  }
  const bodySize = JSON.stringify(req.body || {}).length;
  if (bodySize > 32768) {
    res.status(400).json({ error: 'Record payload exceeds 32 KB limit.' });
    return;
  }

  const colName = sanitizeCollectionName(req.body?.collectionName);
  const payload = sanitizePayload(req.body?.data);
  const recordId = sanitizeRecordId(req.body?.id);
  const nowIso = new Date().toISOString();

  const store = readPublishedDataStore(paths.dataPath);
  const rows = store.records[colName] || [];
  if (rows.length >= 500) {
    res.status(400).json({ error: 'Collection record limit reached.' });
    return;
  }

  // Avoid duplicate inserts when migrating legacy localStorage items
  const already = rows.find((r) => r.id === recordId);
  if (already) {
    res.json({ record: { id: already.id, ...already.payload } });
    return;
  }

  const fieldNames = Object.keys(payload).slice(0, 25);
  const existingCol = store.collections[colName];
  const mergedFields = Array.from(
    new Set([...(existingCol?.fieldNames || []), ...fieldNames])
  ).slice(0, 25);

  store.collections[colName] = {
    name: colName,
    description: existingCol?.description || 'Synced from live published app.',
    fieldNames: mergedFields,
  };

  const entry: PublishedRecordEntry = {
    id: recordId,
    payload,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  rows.unshift(entry);
  store.records[colName] = rows;

  store.pendingOps.push({
    opId: `op_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type: 'upsert',
    collectionName: colName,
    collectionDescription: store.collections[colName].description,
    fieldNames: mergedFields,
    recordId,
    payload,
    createdAt: nowIso,
  });
  store.pendingOps = store.pendingOps.slice(-500);

  writePublishedDataStore(paths.dataPath, store);
  res.json({ record: { id: entry.id, ...entry.payload } });
});

app.patch('/api/pub-data/:slug/update', (req, res) => {
  const paths = resolvePublishedPaths(String(req.params.slug || ''));
  if (!paths || !fs.existsSync(paths.metaPath)) {
    res.status(404).json({ error: 'Published app not found.' });
    return;
  }
  const colName = sanitizeCollectionName(req.body?.collectionName);
  const recordId = sanitizeRecordId(req.body?.id);
  const patch = sanitizePayload(req.body?.data);
  const nowIso = new Date().toISOString();

  const store = readPublishedDataStore(paths.dataPath);
  const rows = store.records[colName] || [];
  let updatedPayload = patch;
  store.records[colName] = rows.map((r) => {
    if (r.id === recordId) {
      updatedPayload = { ...r.payload, ...patch };
      return { ...r, payload: updatedPayload, updatedAt: nowIso };
    }
    return r;
  });

  const mergedFields = Array.from(
    new Set([...(store.collections[colName]?.fieldNames || []), ...Object.keys(updatedPayload)])
  ).slice(0, 25);
  store.collections[colName] = {
    name: colName,
    description: store.collections[colName]?.description || 'Synced from live published app.',
    fieldNames: mergedFields,
  };

  store.pendingOps.push({
    opId: `op_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type: 'upsert',
    collectionName: colName,
    collectionDescription: store.collections[colName].description,
    fieldNames: mergedFields,
    recordId,
    payload: updatedPayload,
    createdAt: nowIso,
  });
  store.pendingOps = store.pendingOps.slice(-500);

  writePublishedDataStore(paths.dataPath, store);
  res.json({ ok: true });
});

app.delete('/api/pub-data/:slug/remove', (req, res) => {
  const paths = resolvePublishedPaths(String(req.params.slug || ''));
  if (!paths || !fs.existsSync(paths.metaPath)) {
    res.status(404).json({ error: 'Published app not found.' });
    return;
  }
  const colName = sanitizeCollectionName(req.body?.collectionName);
  const recordId = sanitizeRecordId(req.body?.id);
  const nowIso = new Date().toISOString();

  const store = readPublishedDataStore(paths.dataPath);
  store.records[colName] = (store.records[colName] || []).filter((r) => r.id !== recordId);
  store.pendingOps.push({
    opId: `op_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type: 'delete',
    collectionName: colName,
    collectionDescription: store.collections[colName]?.description || '',
    fieldNames: store.collections[colName]?.fieldNames || [],
    recordId,
    createdAt: nowIso,
  });
  store.pendingOps = store.pendingOps.slice(-500);

  writePublishedDataStore(paths.dataPath, store);
  res.json({ ok: true });
});

/* ── Owner-Authenticated Studio Sync Routes ────────────────────────────────── */
app.get('/api/pub-data/sync/:projectId', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearer(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const projectId = String(req.params.projectId || '').slice(0, 128);
    if (!fs.existsSync(PUBLISHED_DIR)) {
      res.json({ ops: [], slugs: [] });
      return;
    }

    const metaFiles = fs
      .readdirSync(PUBLISHED_DIR)
      .filter((f) => f.endsWith('.json') && !f.endsWith('.data.json'));
    const ops: Array<PublishedSyncOp & { slug: string }> = [];
    const slugs: string[] = [];

    for (const mf of metaFiles) {
      try {
        const meta = JSON.parse(fs.readFileSync(path.resolve(PUBLISHED_DIR, mf), 'utf8')) as {
          slug?: string;
          ownerId?: string;
          projectId?: string;
        };
        if (meta.ownerId === authUser.uid && meta.projectId === projectId && meta.slug) {
          slugs.push(meta.slug);
          const p = resolvePublishedPaths(meta.slug);
          if (p) {
            const store = readPublishedDataStore(p.dataPath, projectId);
            for (const op of store.pendingOps) {
              ops.push({ ...op, slug: meta.slug });
            }
          }
        }
      } catch {
        // ignore invalid manifest
      }
    }

    res.json({ ops, slugs });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Sync read failed.' });
  }
});

app.post('/api/pub-data/sync/:projectId/ack', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearer(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const projectId = String(req.params.projectId || '').slice(0, 128);
    const acked = Array.isArray(req.body?.acked)
      ? (req.body.acked as Array<{ slug?: string; opId?: string }>)
      : [];

    const bySlug = new Map<string, Set<string>>();
    for (const item of acked) {
      if (!item.slug || !item.opId) continue;
      if (!bySlug.has(item.slug)) bySlug.set(item.slug, new Set());
      bySlug.get(item.slug)!.add(item.opId);
    }

    for (const [slug, opIds] of bySlug.entries()) {
      const p = resolvePublishedPaths(slug);
      if (!p || !fs.existsSync(p.metaPath)) continue;
      const meta = JSON.parse(fs.readFileSync(p.metaPath, 'utf8'));
      if (meta.ownerId !== authUser.uid || meta.projectId !== projectId) continue;
      const store = readPublishedDataStore(p.dataPath, projectId);
      store.pendingOps = store.pendingOps.filter((op) => !opIds.has(op.opId));
      writePublishedDataStore(p.dataPath, store);
    }

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Sync ack failed.' });
  }
});

app.post('/api/pub-data/push/:projectId', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearer(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const projectId = String(req.params.projectId || '').slice(0, 128);
    if (!fs.existsSync(PUBLISHED_DIR)) {
      res.json({ ok: true, updatedSlugs: 0 });
      return;
    }

    const seedData = Array.isArray(req.body?.seedData) ? req.body.seedData : [];
    const metaFiles = fs
      .readdirSync(PUBLISHED_DIR)
      .filter((f) => f.endsWith('.json') && !f.endsWith('.data.json'));
    let updatedSlugs = 0;
    const nowIso = new Date().toISOString();

    for (const mf of metaFiles) {
      try {
        const meta = JSON.parse(fs.readFileSync(path.resolve(PUBLISHED_DIR, mf), 'utf8')) as {
          slug?: string;
          ownerId?: string;
          projectId?: string;
        };
        if (meta.ownerId !== authUser.uid || meta.projectId !== projectId || !meta.slug) continue;
        const p = resolvePublishedPaths(meta.slug);
        if (!p) continue;

        const store = readPublishedDataStore(p.dataPath, projectId);
        // Only overwrite collections that have no un-acked pending ops from live visitors
        const pendingCols = new Set(store.pendingOps.map((o) => o.collectionName));
        for (const col of seedData as Array<{
          name?: string;
          description?: string;
          fieldNames?: string[];
          records?: Array<{ id?: string; payload?: Record<string, unknown> }>;
        }>) {
          const colName = sanitizeCollectionName(col.name);
          if (pendingCols.has(colName)) continue;
          const fieldNames = Array.isArray(col.fieldNames)
            ? col.fieldNames.map((f) => String(f).slice(0, 60)).slice(0, 25)
            : [];
          store.collections[colName] = {
            name: colName,
            description: String(col.description || '').slice(0, 300),
            fieldNames,
          };
          store.records[colName] = Array.isArray(col.records)
            ? col.records.slice(0, 200).map((rec) => ({
                id: sanitizeRecordId(rec.id),
                payload: sanitizePayload(rec.payload),
                createdAt: nowIso,
                updatedAt: nowIso,
              }))
            : [];
        }
        writePublishedDataStore(p.dataPath, store);
        updatedSlugs += 1;
      } catch {
        // skip invalid manifest
      }
    }

    res.json({ ok: true, updatedSlugs });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Push failed.' });
  }
});

app.delete('/api/publish/:slug', async (req, res) => {
  try {
    const authUser = await verifyFirebaseBearer(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const paths = resolvePublishedPaths(String(req.params.slug || ''));
    if (!paths) {
      res.status(400).json({ error: 'Invalid deployment slug.' });
      return;
    }

    if (!fs.existsSync(paths.metaPath)) {
      res.status(404).json({ error: 'Deployment not found.' });
      return;
    }

    const existing = JSON.parse(fs.readFileSync(paths.metaPath, 'utf8'));
    if (existing.ownerId !== authUser.uid) {
      res.status(403).json({ error: 'You do not own this deployment.' });
      return;
    }

    if (fs.existsSync(paths.htmlPath)) fs.unlinkSync(paths.htmlPath);
    if (fs.existsSync(paths.metaPath)) fs.unlinkSync(paths.metaPath);
    if (fs.existsSync(paths.dataPath)) fs.unlinkSync(paths.dataPath);

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to unpublish.' });
  }
});

app.get('/p/:slug', (req, res) => {
  const slug = String(req.params.slug || '');
  const paths = resolvePublishedPaths(slug);
  if (!paths || !fs.existsSync(paths.htmlPath)) {
    res
      .status(404)
      .type('text/html')
      .send('<!doctype html><html><body style="background:#000;color:#fff;font-family:sans-serif;padding:48px"><h1>Deployment not found</h1><p>This Huglies AI Code app has not been published yet.</p></body></html>');
    return;
  }

  let html = fs.readFileSync(paths.htmlPath, 'utf8');
  // Dynamically upgrade any legacy localStorage-only published bundle to the live server-synced bridge
  const legacyRegex = /<script>\s*\/\/\s*Production standalone fallback storage when hosted outside Huglies Studio[\s\S]*?<\/script>/i;
  if (legacyRegex.test(html)) {
    html = html.replace(legacyRegex, buildServerStandaloneBridge(slug));
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(html);
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Huglies AI Code v.73 listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
