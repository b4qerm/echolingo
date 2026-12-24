import { decodeHTML } from 'entities';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';

export const runtime = 'nodejs';
export const maxDuration = 60;

type Provider = 'mymemory' | 'gemini';

type CacheEntry = {
  text: string;
  fa: string;
  provider?: Provider;
  updatedAt: number;
};

type CacheFile = Record<string, CacheEntry>;

type TranslationResult = {
  fa: string;
  provider: Provider;
};

class GeminiRequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'GeminiRequestError';
    this.status = status;
  }
}

const memoryCache = new Map<string, TranslationResult>();

// جلوگیری از ارسال چند درخواست هم‌زمان برای یک جمله
const pendingTranslations = new Map<
  string,
  Promise<TranslationResult>
>();

const MAX_CACHE_ENTRIES = 10000;

const CACHE_FOLDER = process.env.VERCEL
  ? path.join(os.tmpdir(), 'EchoLingo')
  : path.join(
      process.env.APPDATA || os.tmpdir(),
      'EchoLingo'
    );

const CACHE_FILE = path.join(
  CACHE_FOLDER,
  'translation-cache.json'
);

// مدل‌های Gemini
const GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite'
];

let diskCache: CacheFile | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function cacheKey(text: string) {
  return createHash('sha256')
    .update(text)
    .digest('hex');
}

function delay(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function loadCache(): Promise<CacheFile> {
  if (diskCache) return diskCache;

  try {
    const raw = await fs.readFile(
      CACHE_FILE,
      'utf8'
    );

    const parsed: unknown = JSON.parse(raw);

    diskCache =
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
        ? parsed as CacheFile
        : {};
  } catch {
    diskCache = {};
  }

  return diskCache;
}

async function saveCache() {
  const task = writeQueue.then(async () => {
    if (!diskCache) return;

    await fs.mkdir(CACHE_FOLDER, {
      recursive: true
    });

    const entries = Object.entries(diskCache);

    if (entries.length > MAX_CACHE_ENTRIES) {
      entries.sort(
        (a, b) =>
          (a[1]?.updatedAt || 0) -
          (b[1]?.updatedAt || 0)
      );

      diskCache = Object.fromEntries(
        entries.slice(
          entries.length - MAX_CACHE_ENTRIES
        )
      );
    }

    await fs.writeFile(
      CACHE_FILE,
      JSON.stringify(diskCache),
      'utf8'
    );
  });

  writeQueue = task.catch(() => {});
  await task;
}

function splitText(
  text: string,
  maxLength = 220
): string[] {
  const chunks: string[] = [];
  const words = text.match(/\S+\s*/g) || [];

  let current = '';

  for (const word of words) {
    if (word.length > maxLength) {
      if (current.trim()) {
        chunks.push(current.trim());
        current = '';
      }

      for (
        let i = 0;
        i < word.length;
        i += maxLength
      ) {
        chunks.push(
          word.slice(i, i + maxLength)
        );
      }

      continue;
    }

    if (
      current.length + word.length > maxLength &&
      current.trim()
    ) {
      chunks.push(current.trim());
      current = '';
    }

    current += word;
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks;
}

function cleanTranslation(value: unknown): string {
  if (typeof value !== 'string') return '';

  return decodeHTML(
    decodeHTML(value)
  ).trim();
}

// ----------------------------------------
// اعتبارسنجی ایمیل MyMemory
// ----------------------------------------

function validateMyMemoryEmail(
  value: unknown
): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  if (typeof value !== 'string') {
    throw new Error('ایمیل MyMemory معتبر نیست.');
  }

  const email = value.trim();

  if (!email) {
    return undefined;
  }

  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new Error('ایمیل MyMemory معتبر نیست.');
  }

  return email;
}

// ----------------------------------------
// MyMemory
// ----------------------------------------

async function translatePartWithMyMemory(
  part: string,
  email?: string
): Promise<string> {
  const url = new URL(
    'https://api.mymemory.translated.net/get'
  );

  url.searchParams.set('q', part);
  url.searchParams.set('langpair', 'en|fa');

  if (email) {
    url.searchParams.set('de', email);
  }

  let lastError: unknown;

  // تلاش مجدد محدود برای خطاهای موقت
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url.toString(), {
        signal: AbortSignal.timeout(15000),
        headers: {
          Accept: 'application/json'
        },
        cache: 'no-store'
      });

      if (!response.ok) {
        const error = new Error(
          `MyMemory HTTP ${response.status}`
        );

        lastError = error;

        if (
          attempt === 0 &&
          [429, 500, 502, 503, 504].includes(
            response.status
          )
        ) {
          await delay(1200);
          continue;
        }

        throw error;
      }

      const data = await response.json();

      const responseStatus = Number(
        data.responseStatus
      );

      if (
        responseStatus !== 200 ||
        data.quotaFinished ||
        !data.responseData?.translatedText
      ) {
        throw new Error(
          data.responseDetails ||
          'MyMemory quota or response error'
        );
      }

      const translated = cleanTranslation(
        data.responseData.translatedText
      );

      if (
        !translated ||
        /MYMEMORY WARNING/i.test(translated)
      ) {
        throw new Error(
          'MyMemory returned an invalid translation'
        );
      }

      return translated;

    } catch (error) {
      lastError = error;

      if (attempt === 0) {
        const message =
          error instanceof Error
            ? error.message
            : '';

        const temporary =
          message.includes('timeout') ||
          message.includes('fetch failed') ||
          message.includes('HTTP 429') ||
          message.includes('HTTP 500') ||
          message.includes('HTTP 502') ||
          message.includes('HTTP 503') ||
          message.includes('HTTP 504');

        if (temporary) {
          await delay(1200);
          continue;
        }
      }

      throw error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('MyMemory translation failed');
}

async function translateWithMyMemory(
  text: string,
  email?: string
): Promise<string> {
  const chunks = splitText(text);

  const translated: string[] = [];

  for (const part of chunks) {
    translated.push(
      await translatePartWithMyMemory(
        part,
        email
      )
    );

    // کمی فاصله برای کاهش احتمال محدودیت درخواست
    if (chunks.length > 1) {
      await delay(250);
    }
  }

  const result = translated.join(' ').trim();

  if (!result) {
    throw new Error(
      'MyMemory returned an empty result'
    );
  }

  return result;
}

// ----------------------------------------
// Gemini
// ----------------------------------------

async function translateWithGeminiModel(
  text: string,
  model: string,
  apiKey: string
): Promise<string> {
  const endpoint =
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const response = await fetch(endpoint, {
    method: 'POST',

    signal: AbortSignal.timeout(45000),

    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },

    body: JSON.stringify({
      systemInstruction: {
        parts: [
          {
            text:
              'You are a professional English to Persian subtitle translator. ' +
              'Translate the provided text into natural, fluent Persian. ' +
              'Preserve the original meaning, tone, names, numbers, ' +
              'and context. Do not summarize, explain, add notes, ' +
              'or repeat the English text. Return only the Persian translation.'
          }
        ]
      },

      contents: [
        {
          role: 'user',
          parts: [
            {
              text
            }
          ]
        }
      ],

      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 4096
      }
    }),

    cache: 'no-store'
  });

  if (!response.ok) {
    const errorBody = await response.text()
      .catch(() => '');

    console.error(
      `Gemini ${model} HTTP ${response.status}:`,
      errorBody.slice(0, 1000)
    );

    throw new GeminiRequestError(
      response.status,
      `Gemini HTTP ${response.status}`
    );
  }

  const data = await response.json();

  const candidate = data.candidates?.[0];

  const translatedText = candidate?.content?.parts
    ?.map((part: { text?: string }) =>
      typeof part.text === 'string'
        ? part.text
        : ''
    )
    .join('')
    .trim();

  if (!translatedText) {
    throw new Error(
      'Gemini returned an empty translation'
    );
  }

  const result = cleanTranslation(translatedText);

  if (!result) {
    throw new Error(
      'Gemini returned an invalid translation'
    );
  }

  return result;
}

async function translateWithGemini(
  text: string
): Promise<string> {
  const apiKey =
    process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    throw new Error(
      'Gemini API key is not configured on the server'
    );
  }

  let lastError: unknown;

  for (const model of GEMINI_MODELS) {
    try {
      console.log(
        `Trying Gemini translation model: ${model}`
      );

      const result =
        await translateWithGeminiModel(
          text,
          model,
          apiKey
        );

      console.log(
        `Gemini translation succeeded: ${model}`
      );

      return result;

    } catch (error) {
      lastError = error;

      console.error(
        `Gemini model ${model} failed:`,
        error
      );

      if (
        error instanceof GeminiRequestError &&
        [404, 429, 500, 502, 503, 504].includes(
          error.status
        )
      ) {
        // مدل بعدی را امتحان می‌کنیم
        continue;
      }

      throw error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('All Gemini models failed');
}

// ----------------------------------------
// موتور اصلی ترجمه
// ----------------------------------------

async function translateText(
  text: string,
  email?: string
): Promise<TranslationResult> {
  try {
    const fa = await translateWithMyMemory(
      text,
      email
    );

    return {
      fa,
      provider: 'mymemory'
    };

  } catch (error) {
    console.warn(
      'MyMemory failed. Switching to Gemini:',
      error
    );
  }

  const fa = await translateWithGemini(text);

  return {
    fa,
    provider: 'gemini'
  };
}

// ----------------------------------------
// ذخیره کش
// ----------------------------------------

async function storeTranslation(
  key: string,
  text: string,
  result: TranslationResult
) {
  memoryCache.set(key, result);

  const savedCache = await loadCache();

  savedCache[key] = {
    text,
    fa: result.fa,
    provider: result.provider,
    updatedAt: Date.now()
  };

  diskCache = savedCache;

  try {
    await saveCache();
  } catch (error) {
    console.error(
      'Translation cache save error:',
      error
    );
  }
}

// ----------------------------------------
// ترجمه با جلوگیری از درخواست تکراری
// ----------------------------------------

async function getTranslation(
  text: string,
  key: string,
  email?: string
): Promise<TranslationResult> {
  const existing = memoryCache.get(key);

  if (existing?.fa) {
    return existing;
  }

  const pending = pendingTranslations.get(key);

  if (pending) {
    return pending;
  }

  const task = (async () => {
    const savedCache = await loadCache();
    const savedResult = savedCache[key];

    if (
      savedResult &&
      typeof savedResult.fa === 'string' &&
      savedResult.fa.trim()
    ) {
      const result: TranslationResult = {
        fa: savedResult.fa,
        provider:
          savedResult.provider === 'gemini'
            ? 'gemini'
            : 'mymemory'
      };

      memoryCache.set(key, result);

      return result;
    }

    const result = await translateText(
      text,
      email
    );

    await storeTranslation(
      key,
      text,
      result
    );

    return result;
  })();

  pendingTranslations.set(key, task);

  try {
    return await task;
  } finally {
    pendingTranslations.delete(key);
  }
}

// ----------------------------------------
// API
// ----------------------------------------

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const text =
      typeof body?.text === 'string'
        ? body.text.trim()
        : '';

    if (!text || text.length > 3000) {
      return Response.json(
        {
          error: 'متن ترجمه معتبر نیست.'
        },
        {
          status: 400
        }
      );
    }

    let email: string | undefined;

    try {
      email = validateMyMemoryEmail(body?.email);
    } catch {
      return Response.json(
        {
          error: 'ایمیل MyMemory معتبر نیست. لطفاً ایمیل را بررسی کنید.'
        },
        {
          status: 400
        }
      );
    }

    const key = cacheKey(text);

    const result = await getTranslation(
      text,
      key,
      email
    );

    return Response.json({
      fa: result.fa,
      provider: result.provider,
      cached: memoryCache.has(key)
    });

  } catch (error) {
    console.error(
      'Translation API error:',
      error
    );

    const message =
      error instanceof Error
        ? error.message
        : '';

    let userMessage =
      'ترجمه انجام نشد. لطفاً اتصال اینترنت و تنظیمات سرویس ترجمه را بررسی کنید.';

    if (
      message.includes(
        'Gemini API key is not configured'
      )
    ) {
      userMessage =
        'MyMemory در دسترس نیست و کلید Gemini در سرور تنظیم نشده است.';

    } else if (
      message.includes('Gemini HTTP 429')
    ) {
      userMessage =
        'محدودیت درخواست Gemini فعال شده است. کمی صبر کنید و دوباره تلاش کنید.';

    } else if (
      message.includes('Gemini HTTP 401') ||
      message.includes('Gemini HTTP 403')
    ) {
      userMessage =
        'کلید Gemini معتبر نیست یا اجازه استفاده از API را ندارد.';

    } else if (
      message.includes('Gemini HTTP 404')
    ) {
      userMessage =
        'مدل Gemini برای این حساب در دسترس نیست. دسترسی مدل‌ها و نام مدل را بررسی کنید.';

    } else if (
      message.includes('Gemini HTTP 503') ||
      message.includes('Gemini HTTP 504')
    ) {
      userMessage =
        'سرویس Gemini موقتاً شلوغ یا در دسترس نیست. لطفاً کمی بعد دوباره تلاش کنید.';

    } else if (
      message.includes('Gemini HTTP 500') ||
      message.includes('Gemini HTTP 502')
    ) {
      userMessage =
        'خطای موقت در سرویس Gemini رخ داده است. لطفاً دوباره تلاش کنید.';

    } else if (
      message.includes('Gemini HTTP 400')
    ) {
      userMessage =
        'درخواست ترجمه توسط Gemini پذیرفته نشد. جزئیات خطا در گزارش سرور ثبت شده است.';

    } else if (
      message.includes('MyMemory')
    ) {
      userMessage =
        'MyMemory پاسخ معتبر نداد و ترجمه جایگزین نیز موفق نشد.';
    }

    return Response.json(
      {
        error: userMessage
      },
      {
        status: 503
      }
    );
  }
}