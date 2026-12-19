import type { VercelRequest, VercelResponse } from '@vercel/node';
import { isCurrentAISource } from '../src/shared/lib/aiConsentVersion.js';
import { aiResponseLines } from '../src/shared/lib/aiResponseLines.js';
import { createGroupAction, type CreateGroupArgs } from './lib/aiActions.js';
import { getAuth, getDb } from './lib/firebaseAdmin.js';
import { checkRateLimit } from './lib/rateLimit.js';
import { LIMITS } from './lib/firestoreContract.js';

// gemini-2.0-flash was shut down (404) and moonshotai/kimi-k2-instruct was retired (410).
// gemini-3.8-flash is the replacement the Gemini API itself points to, but it often answers
// 503 "high demand", so keep fallbacks on other capacity: gemini-2.5-flash until its shutdown
// (then a fast 404), and the -lite / -latest aliases that follow Google's current models.
// GEMINI_MODELS / NVIDIA_MODEL are tried first; these defaults stay as the safety net.
const DEFAULT_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-2.5-flash',
  'gemini-flash-lite-latest',
  'gemini-flash-latest',
] as const;
const DEFAULT_NVIDIA_MODEL = 'meta/llama-3.3-70b-instruct';
const DEFAULT_OPENAI_MODEL = 'gpt-6.1-terra';
const OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const MAX_BODY_BYTES = 3 * 1024 * 1024;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_GENERATED_IMAGE_BASE64_CHARS = 3_500_000;
const MAX_HISTORY_MESSAGES = LIMITS.aiChat.historyMaxMessages;
const MAX_MESSAGE_CHARS = LIMITS.aiChat.messageMaxLength;
const MAX_PART_TEXT_CHARS = 2000;
const MAX_PARTS_PER_MESSAGE = 2;
const MAX_TOTAL_HISTORY_CHARS = LIMITS.aiChat.historyMaxTotalLength;
const EMAIL_PII_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_PII_REGEX = /(?:\+?\d[\d().\s-]{7,}\d)/g;

interface GeminiMessage {
  role: 'user' | 'model';
  parts: { text: string }[];
}

interface GeminiFunctionCall {
  name: string;
  args?: Record<string, unknown>;
}

interface ChatRequest {
  history?: GeminiMessage[];
  message: string;
  useOpenAI?: boolean;
  image?: string;
  generateImage?: boolean;
}

interface GeminiApiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        functionCall?: GeminiFunctionCall;
        text?: string;
      }>;
    };
  }>;
}

interface OpenAIChatCompletionsResponse {
  choices?: Array<{
    message?: {
      content?: unknown;
      tool_calls?: Array<{
        function?: {
          arguments?: string;
          name?: string;
        };
      }>;
    };
  }>;
}

interface FirebaseAccountsLookupResponse {
  users?: Array<{
    localId?: string;
  }>;
}

interface UserDocAISettings {
  consentGranted?: unknown;
  consentSource?: unknown;
}

interface UserDocShape {
  settings?: {
    ai?: UserDocAISettings;
  };
}

interface FirestoreRestValue {
  booleanValue?: boolean;
  stringValue?: string;
  mapValue?: {
    fields?: Record<string, FirestoreRestValue>;
  };
}

interface FirestoreRestDocument {
  fields?: Record<string, FirestoreRestValue>;
}

type AIProvider = 'gemini' | 'nvidia' | 'openai';
type AICallErrorCode = 'invalid_response' | 'network' | 'rate_limit' | 'timeout' | 'upstream';

type AICallResult =
  | {
      data: {
        functionCall?: GeminiFunctionCall;
        responseText: string | null;
        image?: string;
      };
      ok: true;
    }
  | {
      code: AICallErrorCode;
      message: string;
      ok: false;
      status: number;
    };

type ValidationResult =
  | { ok: true; value: ChatRequest }
  | { error: string; ok: false; status: number };

class PayloadTooLargeError extends Error {
  constructor() {
    super('Payload too large');
    this.name = 'PayloadTooLargeError';
  }
}

const CREATE_GROUP_FUNCTION_DECLARATION = {
  description: 'Crea un grupo en Vinctus para el usuario autenticado.',
  name: 'createGroup',
  parameters: {
    properties: {
      description: { description: 'Descripcion del grupo', type: 'string' },
      name: { description: 'Nombre del grupo', type: 'string' },
      visibility: { enum: ['public', 'private'], type: 'string' },
    },
    required: ['name'],
    type: 'object',
  },
};

const GEMINI_TOOLS = [
  {
    functionDeclarations: [CREATE_GROUP_FUNCTION_DECLARATION],
  },
];

const OPENAI_TOOLS = [
  {
    function: CREATE_GROUP_FUNCTION_DECLARATION,
    type: 'function',
  },
];

function parseNumberEnv(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

// Configured models go first; the defaults are appended so a stale env value (e.g. a retired
// model) can't leave a provider without a working candidate.
function parseModelList(value: string | undefined, fallback: readonly string[]): string[] {
  const parsed = (value ?? '')
    .split(/[,\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
  return Array.from(new Set([...parsed, ...fallback]));
}

function normalizeSecret(value: string | undefined): string {
  return value ? value.trim().replace(/^['"]|['"]$/g, '') : '';
}

function normalizeBaseUrl(value: string | undefined, fallback: string): string {
  const normalized = (value ?? fallback).trim().replace(/\/+$/, '');
  return normalized || fallback;
}

function getRateLimitConfig() {
  return {
    ip: {
      day: parseNumberEnv(process.env.CHAT_IP_DAY_LIMIT, 2000, 50, 50_000),
      minute: parseNumberEnv(process.env.CHAT_IP_MINUTE_LIMIT, 60, 5, 2000),
    },
    user: {
      day: parseNumberEnv(process.env.CHAT_USER_DAY_LIMIT, 300, 20, 10_000),
      minute: parseNumberEnv(process.env.CHAT_USER_MINUTE_LIMIT, 20, 2, 500),
    },
  };
}

function getUpstreamTimeoutMs(): number {
  return parseNumberEnv(
    process.env.AI_TIMEOUT_MS ?? process.env.GEMINI_TIMEOUT_MS,
    12_000,
    2_000,
    30_000,
  );
}

function truncateForLog(value: string, maxChars = 180): string {
  if (value.length <= maxChars) {
    return value;
  }
  return `${value.slice(0, maxChars)}...`;
}

function getHeaderValue(value: string | string[] | undefined): string | null {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && value.length > 0) {
    return value[0] ?? null;
  }
  return null;
}

function getClientIp(req: VercelRequest): string {
  const forwarded = getHeaderValue(req.headers['x-forwarded-for']);
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) {
      return first;
    }
  }
  const remote = req.socket?.remoteAddress?.trim();
  return remote || 'unknown';
}

function extractBearerToken(req: VercelRequest): string | null {
  const authHeader = getHeaderValue(req.headers.authorization);
  if (!authHeader) {
    return null;
  }
  if (!authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  return token || null;
}

function getFirebaseWebApiKey(): string {
  return normalizeSecret(process.env.FIREBASE_WEB_API_KEY || process.env.VITE_FIREBASE_API_KEY);
}

function getFirebaseProjectId(): string {
  return normalizeSecret(process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID);
}

async function verifyIdTokenWithIdentityToolkit(token: string): Promise<string | null> {
  const webApiKey = getFirebaseWebApiKey();
  if (!webApiKey) {
    return null;
  }

  try {
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${webApiKey}`,
      {
        body: JSON.stringify({ idToken: token }),
        headers: {
          'Content-Type': 'application/json',
        },
        method: 'POST',
      },
    );

    if (!response.ok) {
      return null;
    }

    const payload = (await response
      .json()
      .catch(() => null)) as FirebaseAccountsLookupResponse | null;
    const uid = payload?.users?.[0]?.localId;
    return typeof uid === 'string' && uid.trim().length > 0 ? uid : null;
  } catch {
    return null;
  }
}

async function verifyAuthUid(token: string): Promise<string | null> {
  try {
    const decoded = await getAuth().verifyIdToken(token);
    return decoded.uid;
  } catch (error) {
    const fallbackUid = await verifyIdTokenWithIdentityToolkit(token);
    if (fallbackUid) {
      console.warn('[chat-api] verifyIdToken failed, recovered with Identity Toolkit');
      return fallbackUid;
    }

    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[chat-api] auth token verification failed: ${truncateForLog(message, 220)}`);
    return null;
  }
}

// Previous clients may still ask for Gemini. Only an explicit renewed opt-in permits OpenAI.
type Consent = boolean | 'legacy';
function readConsent(granted: unknown, source: unknown): Consent {
  if (granted !== true) return false;
  return isCurrentAISource(source) ? true : 'legacy';
}

// Reads the consent flag as the user through the Firestore REST API (security rules apply), for
// deployments where the Admin SDK credentials (FIREBASE_SERVICE_ACCOUNT) are missing or broken.
async function readAIConsentWithFirestoreRest(uid: string, token: string): Promise<Consent | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) {
    return null;
  }

  try {
    const response = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}` +
        `/databases/(default)/documents/users/${encodeURIComponent(uid)}` +
        '?mask.fieldPaths=settings.ai.consentGranted&mask.fieldPaths=settings.ai.consentSource',
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );

    if (response.status === 404) {
      return false;
    }
    if (!response.ok) {
      return null;
    }

    const doc = (await response.json().catch(() => null)) as FirestoreRestDocument | null;
    if (!doc) {
      return null;
    }
    const ai = doc.fields?.settings?.mapValue?.fields?.ai?.mapValue?.fields;
    return readConsent(ai?.consentGranted?.booleanValue, ai?.consentSource?.stringValue);
  } catch {
    return null;
  }
}

async function hasServerAIConsent(uid: string, token: string): Promise<Consent> {
  try {
    const snap = await getDb().doc(`users/${uid}`).get();
    if (!snap.exists) {
      return false;
    }

    const data = snap.data() as UserDocShape | undefined;
    const ai = data?.settings?.ai;
    return readConsent(ai?.consentGranted, ai?.consentSource);
  } catch (error) {
    const fallbackConsent = await readAIConsentWithFirestoreRest(uid, token);
    if (fallbackConsent !== null) {
      console.warn('[chat-api] consent lookup via Admin SDK failed, recovered with Firestore REST');
      return fallbackConsent;
    }
    throw error;
  }
}

function isLikelyPhoneCandidate(input: string): boolean {
  const digits = input.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) {
    return false;
  }
  return !/^(\d)\1+$/.test(digits);
}

function redactPIIText(input: string): string {
  let redacted = input.replace(EMAIL_PII_REGEX, '[email_redacted]');
  redacted = redacted.replace(PHONE_PII_REGEX, (match) =>
    isLikelyPhoneCandidate(match) ? '[phone_redacted]' : match,
  );
  return redacted;
}

function sanitizePIIFromChatRequest(input: ChatRequest): ChatRequest {
  const safeHistory = (input.history ?? []).map((entry) => ({
    ...entry,
    parts: entry.parts.map((part) => ({
      text: redactPIIText(part.text),
    })),
  }));

  return {
    history: safeHistory,
    message: redactPIIText(input.message),
    useOpenAI: input.useOpenAI,
    image: input.image,
    generateImage: input.generateImage,
  };
}

async function readRawBody(req: VercelRequest, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];

    req.on('data', (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > maxBytes) {
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(buffer);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

async function parseRequestBody(req: VercelRequest): Promise<unknown> {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body);
  }
  const raw = await readRawBody(req, MAX_BODY_BYTES);
  if (!raw.trim()) {
    return {};
  }
  return JSON.parse(raw);
}

function validateChatRequest(input: unknown): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Invalid JSON body', ok: false, status: 400 };
  }
  const data = input as Record<string, unknown>;
  const keys = Object.keys(data);
  if (
    keys.some((key) => !['message', 'history', 'useOpenAI', 'image', 'generateImage'].includes(key))
  ) {
    return { error: 'Body contains unsupported fields', ok: false, status: 400 };
  }
  if (data.useOpenAI !== undefined && typeof data.useOpenAI !== 'boolean') {
    return { error: 'useOpenAI must be a boolean', ok: false, status: 400 };
  }
  if (data.generateImage !== undefined && typeof data.generateImage !== 'boolean') {
    return { error: 'generateImage must be a boolean', ok: false, status: 400 };
  }
  if (data.image !== undefined) {
    if (
      typeof data.image !== 'string' ||
      !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(data.image)
    ) {
      return { error: 'Imagen inválida. Usa PNG, JPEG o WebP.', ok: false, status: 400 };
    }
    const encoded = data.image.slice(data.image.indexOf(',') + 1);
    if (encoded.length % 4 !== 0 || Buffer.byteLength(encoded, 'base64') > MAX_IMAGE_BYTES) {
      return { error: 'La imagen debe pesar como máximo 2 MB.', ok: false, status: 400 };
    }
  }
  if ((data.image || data.generateImage) && data.useOpenAI !== true) {
    return { error: 'Selecciona OpenAI para usar imágenes.', ok: false, status: 400 };
  }
  if (typeof data.message !== 'string') {
    return { error: 'Message is required', ok: false, status: 400 };
  }
  const message = data.message.trim();
  if (!message) {
    return { error: 'Message is required', ok: false, status: 400 };
  }
  if (message.length > MAX_MESSAGE_CHARS) {
    return {
      error: `Message exceeds ${MAX_MESSAGE_CHARS} characters`,
      ok: false,
      status: 400,
    };
  }

  const historyRaw = data.history ?? [];
  if (!Array.isArray(historyRaw)) {
    return { error: 'History must be an array', ok: false, status: 400 };
  }
  if (historyRaw.length > MAX_HISTORY_MESSAGES) {
    return {
      error: `History exceeds ${MAX_HISTORY_MESSAGES} messages`,
      ok: false,
      status: 400,
    };
  }

  let totalChars = 0;
  const history: GeminiMessage[] = [];

  for (const item of historyRaw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { error: 'History contains invalid entries', ok: false, status: 400 };
    }
    const entry = item as Record<string, unknown>;
    const entryKeys = Object.keys(entry);
    if (entryKeys.some((key) => key !== 'role' && key !== 'parts')) {
      return { error: 'History entry contains unsupported fields', ok: false, status: 400 };
    }
    if (entry.role !== 'user' && entry.role !== 'model') {
      return { error: 'History role is invalid', ok: false, status: 400 };
    }
    if (
      !Array.isArray(entry.parts) ||
      entry.parts.length < 1 ||
      entry.parts.length > MAX_PARTS_PER_MESSAGE
    ) {
      return { error: 'History parts are invalid', ok: false, status: 400 };
    }

    const parts: { text: string }[] = [];
    for (const part of entry.parts) {
      if (!part || typeof part !== 'object' || Array.isArray(part)) {
        return { error: 'History part is invalid', ok: false, status: 400 };
      }
      const parsedPart = part as Record<string, unknown>;
      if (Object.keys(parsedPart).some((key) => key !== 'text')) {
        return { error: 'History part contains unsupported fields', ok: false, status: 400 };
      }
      if (typeof parsedPart.text !== 'string') {
        return { error: 'History text must be a string', ok: false, status: 400 };
      }
      const text = parsedPart.text.trim();
      if (!text) {
        return { error: 'History text cannot be empty', ok: false, status: 400 };
      }
      if (text.length > MAX_PART_TEXT_CHARS) {
        return {
          error: `History text exceeds ${MAX_PART_TEXT_CHARS} characters`,
          ok: false,
          status: 400,
        };
      }
      totalChars += text.length;
      if (totalChars > MAX_TOTAL_HISTORY_CHARS) {
        return {
          error: `History exceeds ${MAX_TOTAL_HISTORY_CHARS} total characters`,
          ok: false,
          status: 400,
        };
      }
      parts.push({ text });
    }

    history.push({
      parts,
      role: entry.role,
    });
  }

  return {
    ok: true,
    value: {
      history,
      message,
      useOpenAI: data.useOpenAI === true,
      image: typeof data.image === 'string' ? data.image : undefined,
      generateImage: data.generateImage === true,
    },
  };
}

function detectRateLimit(status: number, bodyText: string): boolean {
  const normalized = bodyText.toLowerCase();
  return (
    status === 429 ||
    normalized.includes('resource_exhausted') ||
    normalized.includes('rate limit') ||
    normalized.includes('quota')
  );
}

function extractTextFromOpenAIContent(content: unknown): string | null {
  if (typeof content === 'string') {
    const trimmed = content.trim();
    return trimmed ? trimmed : null;
  }
  if (Array.isArray(content)) {
    const parts = content
      .map((item) => {
        if (!item || typeof item !== 'object') {
          return '';
        }
        const record = item as Record<string, unknown>;
        return typeof record.text === 'string' ? record.text : '';
      })
      .filter((value) => value.trim().length > 0);
    if (parts.length > 0) {
      return parts.join('\n');
    }
  }
  return null;
}

function parseToolCallArgs(raw: string | undefined): Record<string, unknown> | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function buildOpenAIMessages(
  contents: GeminiMessage[],
  systemInstruction: { parts: { text: string }[] },
): Array<{ content: string; role: 'assistant' | 'system' | 'user' }> {
  const systemText = systemInstruction.parts
    .map((part) => part.text)
    .join('\n')
    .trim();
  const messages: Array<{ content: string; role: 'assistant' | 'system' | 'user' }> = [];
  if (systemText) {
    messages.push({ content: systemText, role: 'system' });
  }
  for (const message of contents) {
    const text = message.parts
      .map((part) => part.text.trim())
      .filter(Boolean)
      .join('\n');
    if (!text) {
      continue;
    }
    messages.push({
      content: text,
      role: message.role === 'model' ? 'assistant' : 'user',
    });
  }
  return messages;
}

async function callGeminiAPI(
  model: string,
  apiKey: string,
  contents: GeminiMessage[],
  systemInstruction: { parts: { text: string }[] },
): Promise<AICallResult> {
  const url = `${GEMINI_API_BASE}/${model}:generateContent?key=${apiKey}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), getUpstreamTimeoutMs());

  try {
    const response = await fetch(url, {
      body: JSON.stringify({
        contents,
        generationConfig: {
          maxOutputTokens: 1024,
          temperature: 0.7,
          topK: 40,
          topP: 0.95,
        },
        systemInstruction,
        tools: GEMINI_TOOLS,
      }),
      headers: {
        'Content-Type': 'application/json',
      },
      method: 'POST',
      signal: controller.signal,
    });

    if (!response.ok) {
      const responseText = truncateForLog(
        (await response.text().catch(() => 'upstream error')) || 'upstream error',
      );
      if (detectRateLimit(response.status, responseText)) {
        return { code: 'rate_limit', message: responseText, ok: false, status: 429 };
      }
      return {
        code: 'upstream',
        message: `upstream_${response.status}:${responseText}`,
        ok: false,
        status: 502,
      };
    }

    const data = (await response.json().catch(() => null)) as GeminiApiResponse | null;
    if (!data || typeof data !== 'object') {
      return { code: 'invalid_response', message: 'invalid_json', ok: false, status: 502 };
    }

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const functionCall = parts.find((part) => part.functionCall)?.functionCall;
    const responseText =
      parts.find((part) => typeof part.text === 'string' && part.text.trim().length > 0)?.text ??
      null;

    return {
      data: {
        functionCall,
        responseText,
      },
      ok: true,
    };
  } catch (error) {
    const maybeError = error as { name?: string; message?: string };
    if (maybeError?.name === 'AbortError') {
      return { code: 'timeout', message: 'request_timeout', ok: false, status: 504 };
    }
    return {
      code: 'network',
      message: truncateForLog(maybeError?.message ?? 'network_error'),
      ok: false,
      status: 502,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function callOpenAICompatibleAPI(
  model: string,
  apiKey: string,
  baseUrl: string,
  contents: GeminiMessage[],
  systemInstruction: { parts: { text: string }[] },
): Promise<AICallResult> {
  const url = `${baseUrl}/chat/completions`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), getUpstreamTimeoutMs());

  try {
    const response = await fetch(url, {
      body: JSON.stringify({
        max_tokens: 1024,
        temperature: 0.7,
        messages: buildOpenAIMessages(contents, systemInstruction),
        model,
        tool_choice: 'auto',
        tools: OPENAI_TOOLS,
      }),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      method: 'POST',
      signal: controller.signal,
    });

    if (!response.ok) {
      const responseText = truncateForLog(
        (await response.text().catch(() => 'upstream error')) || 'upstream error',
      );
      if (detectRateLimit(response.status, responseText)) {
        return { code: 'rate_limit', message: responseText, ok: false, status: 429 };
      }
      return {
        code: 'upstream',
        message: `upstream_${response.status}:${responseText}`,
        ok: false,
        status: 502,
      };
    }

    const data = (await response.json().catch(() => null)) as OpenAIChatCompletionsResponse | null;
    if (!data || typeof data !== 'object') {
      return { code: 'invalid_response', message: 'invalid_json', ok: false, status: 502 };
    }

    const message = data.choices?.[0]?.message;
    if (!message || typeof message !== 'object') {
      return { code: 'invalid_response', message: 'missing_message', ok: false, status: 502 };
    }

    const toolCall = message.tool_calls?.find(
      (entry) => entry?.function?.name && typeof entry.function.name === 'string',
    );
    const functionCall = toolCall?.function?.name
      ? {
          args: parseToolCallArgs(toolCall.function.arguments),
          name: toolCall.function.name,
        }
      : undefined;
    const responseText = extractTextFromOpenAIContent(message.content);

    if (!responseText && !functionCall) {
      return { code: 'invalid_response', message: 'empty_message', ok: false, status: 502 };
    }

    return {
      data: {
        functionCall,
        responseText,
      },
      ok: true,
    };
  } catch (error) {
    const maybeError = error as { name?: string; message?: string };
    if (maybeError?.name === 'AbortError') {
      return { code: 'timeout', message: 'request_timeout', ok: false, status: 504 };
    }
    return {
      code: 'network',
      message: truncateForLog(maybeError?.message ?? 'network_error'),
      ok: false,
      status: 502,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

interface OpenAIResponse {
  status?: string;
  output?: Array<{
    type?: string;
    name?: string;
    arguments?: string;
    result?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>;
}

async function readOpenAIStream(
  response: Response,
  onDelta: (text: string) => void,
): Promise<OpenAIResponse | null> {
  for await (const line of aiResponseLines(response)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    const event = JSON.parse(data);
    if (
      event.type === 'response.output_text.delta' &&
      typeof event.delta === 'string' &&
      event.delta
    )
      onDelta(event.delta);
    if (event.type === 'response.completed') return event.response ?? null;
    if (['error', 'response.failed', 'response.incomplete'].includes(event.type)) break;
  }
  return null;
}

async function callOpenAIResponses(
  model: string,
  apiKey: string,
  contents: GeminiMessage[],
  systemInstruction: { parts: { text: string }[] },
  image?: string,
  generateImage = false,
  onDelta?: (text: string) => void,
): Promise<AICallResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 90_000);
  const messages = buildOpenAIMessages(contents, systemInstruction);
  const input = messages.map((message, index) => {
    if (image && index === messages.length - 1) {
      return {
        role: message.role,
        content: [
          { type: 'input_text', text: message.content },
          { type: 'input_image', image_url: image },
        ],
      };
    }
    return message;
  });

  try {
    const response = await fetch(`${OPENAI_BASE_URL}/responses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input,
        reasoning: { effort: 'medium' },
        ...(onDelta ? { stream: true } : {}),
        max_output_tokens: 4096,
        store: false,
        parallel_tool_calls: false,
        tools: generateImage
          ? [{ type: 'image_generation', quality: 'low', size: '1024x1024', output_format: 'png' }]
          : [{ type: 'function', ...CREATE_GROUP_FUNCTION_DECLARATION, strict: false }],
        ...(generateImage ? { tool_choice: { type: 'image_generation' } } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = truncateForLog(
        (await response.text().catch(() => 'upstream error')) || 'upstream error',
      );
      if (detectRateLimit(response.status, body)) {
        return { code: 'rate_limit', message: body, ok: false, status: 429 };
      }
      return {
        code: 'upstream',
        message: `upstream_${response.status}:${body}`,
        ok: false,
        status: 502,
      };
    }
    const data = onDelta
      ? await readOpenAIStream(response, onDelta)
      : ((await response.json().catch(() => null)) as OpenAIResponse | null);
    if (!data || data.status !== 'completed' || !Array.isArray(data.output)) {
      return { code: 'invalid_response', message: 'incomplete_response', ok: false, status: 502 };
    }
    const call = data.output.find(
      (item) => item.type === 'function_call' && item.name === 'createGroup',
    );
    const imageResult = data.output.find((item) => item.type === 'image_generation_call')?.result;
    const responseText = data.output
      .flatMap((item) => item.content ?? [])
      .filter((item) => item.type === 'output_text' && typeof item.text === 'string')
      .map((item) => item.text?.trim())
      .filter(Boolean)
      .join('\n');
    if (
      generateImage &&
      (!imageResult ||
        imageResult.length > MAX_GENERATED_IMAGE_BASE64_CHARS ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(imageResult))
    ) {
      return { code: 'invalid_response', message: 'missing_image', ok: false, status: 502 };
    }
    if (!responseText && !call && !imageResult) {
      return { code: 'invalid_response', message: 'empty_message', ok: false, status: 502 };
    }
    return {
      ok: true,
      data: {
        responseText: responseText || (imageResult ? 'Aquí tienes la imagen.' : null),
        functionCall: call?.name
          ? { name: call.name, args: parseToolCallArgs(call.arguments) }
          : undefined,
        image: imageResult ? `data:image/png;base64,${imageResult}` : undefined,
      },
    };
  } catch (error) {
    const maybeError = error as { name?: string; message?: string };
    if (maybeError?.name === 'AbortError') {
      return { code: 'timeout', message: 'request_timeout', ok: false, status: 504 };
    }
    return {
      code: 'network',
      message: truncateForLog(maybeError?.message ?? 'network_error'),
      ok: false,
      status: 502,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function reserveImageGeneration(uid: string): Promise<{ reserved: boolean; day: string }> {
  const db = getDb();
  const day = new Date().toISOString().slice(0, 10);
  const dailyRef = db.collection('aiImageUsage').doc(day);
  const userRef = dailyRef.collection('users').doc(uid);
  const reserved = await db.runTransaction(async (transaction) => {
    const [daily, user] = await Promise.all([transaction.get(dailyRef), transaction.get(userRef)]);
    const total = Number(daily.data()?.count ?? 0);
    const userCount = Number(user.data()?.count ?? 0);
    if (
      !Number.isSafeInteger(total) ||
      !Number.isSafeInteger(userCount) ||
      total < 0 ||
      userCount < 0 ||
      total >= 50 ||
      userCount >= 5
    )
      return false;
    transaction.set(dailyRef, { count: total + 1 }, { merge: true });
    transaction.set(userRef, { count: userCount + 1 }, { merge: true });
    return true;
  });
  return { reserved, day };
}

function trimChatHistory(entries: GeminiMessage[]): GeminiMessage[] {
  const normalized: GeminiMessage[] = [];
  for (const entry of entries) {
    const parts = entry.parts
      .map((part) => ({ text: part.text.trim().slice(0, MAX_PART_TEXT_CHARS) }))
      .filter((part) => part.text.length > 0)
      .slice(0, MAX_PARTS_PER_MESSAGE);
    if (parts.length > 0) {
      normalized.push({ role: entry.role, parts });
    }
  }

  const trimmed = normalized.slice(-MAX_HISTORY_MESSAGES);
  const entryChars = (entry: GeminiMessage) =>
    entry.parts.reduce((sum, part) => sum + part.text.length, 0);
  let totalChars = trimmed.reduce((sum, entry) => sum + entryChars(entry), 0);

  while (trimmed.length > 0 && totalChars > MAX_TOTAL_HISTORY_CHARS) {
    const removed = trimmed.shift();
    if (removed) {
      totalChars -= entryChars(removed);
    }
  }

  while (trimmed.length > 0 && trimmed[0]?.role !== 'user') {
    trimmed.shift();
  }

  return trimmed;
}

async function releaseImageGeneration(uid: string, day: string): Promise<void> {
  try {
    const db = getDb();
    const dailyRef = db.collection('aiImageUsage').doc(day);
    const userRef = dailyRef.collection('users').doc(uid);
    await db.runTransaction(async (transaction) => {
      const [daily, user] = await Promise.all([
        transaction.get(dailyRef),
        transaction.get(userRef),
      ]);
      const total = Number(daily.data()?.count ?? 0);
      const userCount = Number(user.data()?.count ?? 0);
      if (Number.isSafeInteger(total) && total > 0) {
        transaction.set(dailyRef, { count: total - 1 }, { merge: true });
      }
      if (Number.isSafeInteger(userCount) && userCount > 0) {
        transaction.set(userRef, { count: userCount - 1 }, { merge: true });
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[chat-api] failed to refund image quota: ${truncateForLog(message, 160)}`);
  }
}

function buildSystemInstruction(): { parts: { text: string }[] } {
  return {
    parts: [
      {
        text:
          'Eres un asistente integrado en Vinctus. Responde de forma clara, breve y util. ' +
          'Si te piden crear un grupo, usa la herramienta createGroup. ' +
          'Responde en espanol, salvo que el usuario use otro idioma.',
      },
    ],
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const geminiApiKey = normalizeSecret(
    process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY,
  );
  const nvidiaApiKey = normalizeSecret(process.env.NVIDIA_API_KEY);
  const openaiApiKey = normalizeSecret(process.env.OPENAI_API_KEY);
  const nvidiaBaseUrl = normalizeBaseUrl(process.env.NVIDIA_BASE_URL, DEFAULT_NVIDIA_BASE_URL);
  if (!geminiApiKey && !nvidiaApiKey && !openaiApiKey) {
    console.error('[chat-api] missing AI provider API keys');
    return res.status(500).json({ error: 'AI service not configured' });
  }

  const clientIp = getClientIp(req);
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const authUid = await verifyAuthUid(token);
  if (!authUid) {
    return res.status(401).json({ error: 'Invalid authentication token' });
  }

  let aiConsentGranted: Consent = false;
  try {
    aiConsentGranted = await hasServerAIConsent(authUid, token);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[chat-api] consent lookup failed: ${truncateForLog(message, 220)}`);
    return res.status(503).json({ error: 'Unable to verify AI consent' });
  }

  if (!aiConsentGranted) {
    return res.status(403).json({
      error: 'Debes aceptar el consentimiento de IA en Configuracion antes de usar AI Chat.',
    });
  }

  const rateLimits = getRateLimitConfig();
  const userLimit = checkRateLimit(authUid, {
    dayLimit: rateLimits.user.day,
    keyPrefix: 'chat-user',
    minuteLimit: rateLimits.user.minute,
  });
  const ipLimit = checkRateLimit(clientIp, {
    dayLimit: rateLimits.ip.day,
    keyPrefix: 'chat-ip',
    minuteLimit: rateLimits.ip.minute,
  });
  if (!userLimit.allowed || !ipLimit.allowed) {
    const retryAfterSeconds = Math.max(userLimit.retryAfterSeconds, ipLimit.retryAfterSeconds);
    res.setHeader('Retry-After', String(retryAfterSeconds));
    return res.status(429).json({
      error: 'Rate limit exceeded',
      retryAfterSeconds,
    });
  }

  let payload: unknown;
  try {
    payload = await parseRequestBody(req);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return res.status(413).json({ error: 'Request payload too large' });
    }
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  const validation = validateChatRequest(payload);
  if (!validation.ok) {
    return res.status(validation.status).json({ error: validation.error });
  }

  const sanitizedRequest = sanitizePIIFromChatRequest(validation.value);

  if (sanitizedRequest.useOpenAI && aiConsentGranted !== true) {
    return res
      .status(403)
      .json({ error: 'Actualiza el consentimiento de IA en Ajustes para usar OpenAI.' });
  }
  if (sanitizedRequest.useOpenAI && !openaiApiKey) {
    return res.status(503).json({ error: 'OpenAI no está configurado para este chat.' });
  }
  if (!sanitizedRequest.useOpenAI && !geminiApiKey && !nvidiaApiKey) {
    return res.status(503).json({ error: 'Selecciona OpenAI para usar el chat.' });
  }
  let reservedImageDay: string | null = null;
  if (sanitizedRequest.generateImage) {
    try {
      const reservation = await reserveImageGeneration(authUid);
      if (!reservation.reserved) {
        return res
          .status(429)
          .json({ error: 'Límite diario de imágenes alcanzado. Intenta mañana.' });
      }
      reservedImageDay = reservation.day;
    } catch {
      return res.status(503).json({ error: 'No se pudo verificar el límite de imágenes.' });
    }
  }

  const contents: GeminiMessage[] = [
    ...(sanitizedRequest.history ?? []),
    { parts: [{ text: sanitizedRequest.message }], role: 'user' },
  ];

  const geminiModels = parseModelList(process.env.GEMINI_MODELS, DEFAULT_GEMINI_MODELS);
  const nvidiaModels = parseModelList(process.env.NVIDIA_MODEL, [DEFAULT_NVIDIA_MODEL]);
  const systemInstruction = buildSystemInstruction();

  const wantsStream =
    sanitizedRequest.useOpenAI &&
    !sanitizedRequest.generateImage &&
    req.headers.accept?.includes('application/x-ndjson');
  let started = false;
  const writeDelta = (delta: string) => {
    if (!started) {
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'private, no-store, no-transform');
      started = true;
    }
    res.write(JSON.stringify({ delta }) + '\n');
  };
  const finish = (status: number, payload: object) => {
    if (!started) return res.status(status).json(payload);
    return res.end(
      JSON.stringify(
        status < 400 ? payload : { error: 'Se interrumpió la respuesta. Intenta de nuevo.' },
      ) + '\n',
    );
  };
  const attempts: Array<{
    model: string;
    provider: AIProvider;
    run: () => Promise<AICallResult>;
  }> = [];

  if (sanitizedRequest.useOpenAI && openaiApiKey) {
    const model = process.env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
    attempts.push({
      model,
      provider: 'openai',
      run: () =>
        callOpenAIResponses(
          model,
          openaiApiKey,
          contents,
          systemInstruction,
          sanitizedRequest.image,
          sanitizedRequest.generateImage,
          wantsStream ? writeDelta : undefined,
        ),
    });
  }

  if (!wantsStream && geminiApiKey && !sanitizedRequest.image && !sanitizedRequest.generateImage) {
    for (const model of geminiModels) {
      attempts.push({
        model,
        provider: 'gemini',
        run: () => callGeminiAPI(model, geminiApiKey, contents, systemInstruction),
      });
    }
  }

  if (!wantsStream && nvidiaApiKey && !sanitizedRequest.image && !sanitizedRequest.generateImage) {
    for (const model of nvidiaModels) {
      attempts.push({
        model,
        provider: 'nvidia',
        run: () =>
          callOpenAICompatibleAPI(model, nvidiaApiKey, nvidiaBaseUrl, contents, systemInstruction),
      });
    }
  }

  let usedModel = '';
  let usedProvider: AIProvider = attempts[0]?.provider ?? 'openai';
  let latestFailure: Extract<AICallResult, { ok: false }> | null = null;
  let successData: Extract<AICallResult, { ok: true }>['data'] | null = null;

  for (const attempt of attempts) {
    const result = await attempt.run();
    usedModel = attempt.model;
    usedProvider = attempt.provider;
    if (result.ok) {
      successData = result.data;
      break;
    }
    latestFailure = result;
    console.warn(
      `[chat-api] provider=${attempt.provider} model=${attempt.model} code=${result.code} status=${result.status}`,
    );
  }

  if (!successData) {
    if (reservedImageDay) {
      await releaseImageGeneration(authUid, reservedImageDay);
    }
    const errorCode = latestFailure?.code ?? 'upstream';
    if (errorCode === 'rate_limit') {
      return finish(429, { error: 'AI provider rate limit reached' });
    }
    if (errorCode === 'timeout') {
      return finish(504, { error: 'AI provider timeout' });
    }
    return finish(502, { error: 'Error communicating with AI service' });
  }

  const functionCall = successData.functionCall;
  if (functionCall?.name === 'createGroup') {
    const rawArgs = (functionCall.args ?? {}) as Record<string, unknown>;
    const args: CreateGroupArgs = {
      description: typeof rawArgs.description === 'string' ? rawArgs.description : null,
      name: typeof rawArgs.name === 'string' ? rawArgs.name : '',
      visibility: rawArgs.visibility === 'private' ? 'private' : 'public',
    };

    try {
      const result = await createGroupAction(authUid, args);
      const confirmation = `Listo. Cree el grupo "${result.name}" (${result.visibility}). Puedes verlo en /group/${result.groupId}.`;
      return finish(200, {
        action: { groupId: result.groupId, type: 'createGroup' },
        history: trimChatHistory([...contents, { parts: [{ text: confirmation }], role: 'model' }]),
        model: usedModel,
        provider: usedProvider,
        response: confirmation,
      });
    } catch {
      return finish(500, {
        history: trimChatHistory([
          ...contents,
          { parts: [{ text: 'No pude crear el grupo. Intenta nuevamente.' }], role: 'model' },
        ]),
        model: usedModel,
        provider: usedProvider,
        response: 'No pude crear el grupo. Intenta nuevamente.',
      });
    }
  }

  const responseText = successData.responseText ?? 'Lo siento, no pude generar una respuesta.';

  return finish(200, {
    history: trimChatHistory([...contents, { parts: [{ text: responseText }], role: 'model' }]),
    model: usedModel,
    provider: usedProvider,
    response: responseText,
    ...(successData.image ? { image: successData.image } : {}),
  });
}

export const config = {
  api: {
    bodyParser: false,
  },
  runtime: 'nodejs',
};
