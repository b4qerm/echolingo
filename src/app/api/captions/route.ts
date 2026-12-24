import { clean, finish, Cue } from '../../captions';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

type Provider = 'transcriptapi' | 'supadata';

type Segment = {
  text?: unknown;
  start?: unknown;
  offset?: unknown;
  duration?: unknown;
};

type ApiData = {
  title?: string;
  language_code?: string;
  lang?: string;
  length_seconds?: number;
  is_generated?: boolean;
  transcript?: Segment[];
  content?: unknown;
  jobId?: string;
  status?: string;
  result?: ApiData;
  error?: string | { code?: string; message?: string };
  detail?: string;
  details?: string;
  code?: string;
  upgradeUrl?: string;
};

type RotationState = {
  version: 1;
  nextProvider: Provider;
  quotaBlockedUntil: Partial<Record<Provider, number>>;
};

class ProviderError extends Error {
  constructor(
    message: string,
    readonly provider: Provider,
    readonly status: number,
    readonly code: string,
    readonly upgradeUrl = ''
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

const QUOTA_RECHECK_MS = 24 * 60 * 60 * 1000;

const DEFAULT_STATE: RotationState = {
  version: 1,
  nextProvider: 'transcriptapi',
  quotaBlockedUntil: {}
};

function stateFile() {
  const directory =
    process.env.ECHOLINGO_DATA_DIR?.trim() ||
    (
      process.env.VERCEL
        ? join(tmpdir(), 'EchoLingo')
        : process.env.APPDATA
          ? join(process.env.APPDATA, 'EchoLingo')
          : join(tmpdir(), 'EchoLingo')
    );

  return join(directory, 'provider-rotation.json');
}

async function loadState(): Promise<RotationState> {
  const file = stateFile();

  await mkdir(join(file, '..'), { recursive: true });

  try {
    const raw = await readFile(file, 'utf8');
    const data = JSON.parse(raw);

    return {
      version: 1,
      nextProvider:
        data.nextProvider === 'supadata'
          ? 'supadata'
          : 'transcriptapi',
      quotaBlockedUntil:
        data.quotaBlockedUntil &&
        typeof data.quotaBlockedUntil === 'object'
          ? data.quotaBlockedUntil
          : {}
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('ROTATION_STATE_READ_ERROR:', error);
    }

    return { ...DEFAULT_STATE, quotaBlockedUntil: {} };
  }
}

async function saveState(state: RotationState) {
  const file = stateFile();
  const tempFile = file + '.' + randomUUID() + '.tmp';

  await mkdir(join(file, '..'), { recursive: true });

  await writeFile(
    tempFile,
    JSON.stringify(state, null, 2),
    'utf8'
  );

  await rename(tempFile, file);
}

let requestQueue: Promise<void> = Promise.resolve();

function serializeRequest<T>(task: () => Promise<T>): Promise<T> {
  const result = requestQueue.then(task, task);

  requestQueue = result.then(
    () => undefined,
    () => undefined
  );

  return result;
}

function otherProvider(provider: Provider): Provider {
  return provider === 'transcriptapi'
    ? 'supadata'
    : 'transcriptapi';
}

function getCode(data: ApiData): string {
  if (typeof data.error === 'string') return data.error;

  if (data.error && typeof data.error === 'object') {
    return data.error.code || data.code || '';
  }

  return data.code || '';
}

function getErrorText(data: ApiData): string {
  if (typeof data.error === 'string') return data.error;

  if (data.error && typeof data.error === 'object') {
    return (
      data.error.message ||
      data.error.code ||
      data.detail ||
      data.details ||
      'Request failed'
    );
  }

  return data.detail || data.details || data.code || 'Request failed';
}

async function readJson(
  response: Response,
  provider: Provider
): Promise<ApiData> {
  const text = await response.text();

  let data: ApiData = {};

  try {
    data = text ? JSON.parse(text) as ApiData : {};
  } catch {
    throw new ProviderError(
      'Invalid JSON response',
      provider,
      response.status,
      'invalid-json'
    );
  }

  if (!response.ok) {
    throw new ProviderError(
      getErrorText(data),
      provider,
      response.status,
      getCode(data).toLowerCase().replace(/_/g, '-'),
      data.upgradeUrl || ''
    );
  }

  return data;
}

function wordCount(text: string) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * دریافت قطعه‌های زیرنویس و تبدیل آن‌ها به جمله‌های کامل.
 */
function normalizeSegments(
  segments: Segment[],
  divisor: number
): Cue[] {
  const source = segments
    .map(segment => {
      const text =
        typeof segment.text === 'string'
          ? segment.text.trim()
          : '';

      const rawStart = Number(
        segment.start ?? segment.offset
      );

      const rawDuration = Number(segment.duration);

      if (
        !text ||
        !Number.isFinite(rawStart) ||
        rawStart < 0
      ) {
        return null;
      }

      const start = rawStart / divisor;

      const duration =
        Number.isFinite(rawDuration) && rawDuration > 0
          ? rawDuration / divisor
          : 0;

      return {
        text,
        start,
        duration
      };
    })
    .filter(
      (item): item is NonNullable<typeof item> => item !== null
    )
    .sort((a, b) => a.start - b.start);

  if (!source.length) return [];

  const cues: Cue[] = [];

  for (let i = 0; i < source.length; i++) {
    const item = source[i];
    const nextStart = source[i + 1]?.start;

    let end: number;

    if (item.duration > 0) {
      end = item.start + item.duration;
    } else if (
      nextStart !== undefined &&
      nextStart > item.start
    ) {
      end = nextStart;
    } else {
      end =
        item.start +
        Math.max(
          0.5,
          Math.min(3, wordCount(item.text) * 0.35)
        );
    }

    if (
      nextStart !== undefined &&
      nextStart > item.start
    ) {
      end = Math.min(end, nextStart);
    }

    if (!Number.isFinite(end) || end <= item.start) {
      end = item.start + 0.5;
    }

    cues.push({
      s: item.start,
      e: end,
      en: item.text,
      fa: ''
    });
  }

  // پاک‌سازی و گروه‌بندی جمله‌ها
  return finish(
    cues
      .map(cue => ({
        ...cue,
        en: clean(cue.en),
        fa: clean(cue.fa)
      }))
      .filter(cue => cue.en || cue.fa)
  );
}

function wait(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isQuotaError(error: unknown): boolean {
  if (!(error instanceof ProviderError)) return false;

  if (error.provider === 'transcriptapi') {
    return (
      error.status === 402 ||
      error.code === 'free-tier-exhausted' ||
      error.code === 'spend-cap-reached'
    );
  }

  return (
    error.status === 402 ||
    error.code === 'upgrade-required' ||
    (
      error.code === 'limit-exceeded' &&
      Boolean(error.upgradeUrl)
    )
  );
}

async function getTranscriptAPI(id: string, key: string) {
  const url = new URL(
    'https://api.transcriptapi.org/v1/youtube/transcript'
  );

  url.searchParams.set('video', id);
  url.searchParams.set('lang', 'en');
  url.searchParams.set('prefer_generated', 'true');

  let response: Response;

  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        'X-API-Key': key,
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(45000),
      cache: 'no-store'
    });
  } catch (error) {
    throw new ProviderError(
      error instanceof Error ? error.message : String(error),
      'transcriptapi',
      0,
      'network-error'
    );
  }

  const data = await readJson(response, 'transcriptapi');

  if (
    data.language_code &&
    !data.language_code.toLowerCase().startsWith('en')
  ) {
    throw new ProviderError(
      'Non-English transcript',
      'transcriptapi',
      response.status,
      'wrong-language'
    );
  }

  if (!Array.isArray(data.transcript)) {
    throw new ProviderError(
      'Transcript is missing',
      'transcriptapi',
      response.status,
      'no-transcript'
    );
  }

  const rows = normalizeSegments(data.transcript, 1);

  if (!rows.length) {
    throw new ProviderError(
      'Empty transcript',
      'transcriptapi',
      response.status,
      'empty-transcript'
    );
  }

  console.log('TRANSCRIPT_SUCCESS:', {
    provider: 'TranscriptAPI',
    videoId: id,
    segments: rows.length
  });

  return {
    title: data.title || `YouTube · ${id}`,
    rows,
    duration:
      data.length_seconds ||
      Math.max(...rows.map(row => row.e)),
    provider: 'TranscriptAPI'
  };
}

async function getSupadata(id: string, key: string) {
  const base = 'https://api.supadata.ai/v1';
  const url = new URL(`${base}/transcript`);

  url.searchParams.set(
    'url',
    `https://www.youtube.com/watch?v=${id}`
  );

  url.searchParams.set('lang', 'en');
  url.searchParams.set('mode', 'native');

  const headers = {
    'x-api-key': key,
    Accept: 'application/json'
  };

  let response: Response;

  try {
    response = await fetch(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(45000),
      cache: 'no-store'
    });
  } catch (error) {
    throw new ProviderError(
      error instanceof Error ? error.message : String(error),
      'supadata',
      0,
      'network-error'
    );
  }

  let data = await readJson(response, 'supadata');

  if (response.status === 206) {
    throw new ProviderError(
      getErrorText(data) || 'No native transcript',
      'supadata',
      206,
      getCode(data) || 'transcript-unavailable'
    );
  }

  if (response.status === 202) {
    const jobId = data.jobId;

    if (!jobId) {
      throw new ProviderError(
        'Supadata job ID is missing',
        'supadata',
        202,
        'missing-job-id'
      );
    }

    console.log('SUPADATA_JOB_STARTED:', id);

    let completed = false;

    for (let attempt = 0; attempt < 90; attempt++) {
      await wait(1000);

      response = await fetch(
        `${base}/transcript/${encodeURIComponent(jobId)}`,
        {
          headers,
          signal: AbortSignal.timeout(15000),
          cache: 'no-store'
        }
      );

      data = await readJson(response, 'supadata');

      if (data.status === 'completed') {
        data = data.result || data;
        completed = true;
        break;
      }

      if (data.status === 'failed') {
        throw new ProviderError(
          getErrorText(data),
          'supadata',
          response.status,
          getCode(data) || 'job-failed'
        );
      }
    }

    if (!completed) {
      throw new ProviderError(
        'Supadata job timed out',
        'supadata',
        0,
        'job-timeout'
      );
    }
  }

  if (data.lang && !data.lang.toLowerCase().startsWith('en')) {
    throw new ProviderError(
      'Non-English transcript',
      'supadata',
      response.status,
      'wrong-language'
    );
  }

  if (!Array.isArray(data.content)) {
    throw new ProviderError(
      'Timestamped transcript is missing',
      'supadata',
      response.status,
      'no-timestamped-transcript'
    );
  }

  const rows = normalizeSegments(
    data.content as Segment[],
    1000
  );

  if (!rows.length) {
    throw new ProviderError(
      'Supadata returned empty transcript',
      'supadata',
      response.status,
      'empty-transcript'
    );
  }

  console.log('TRANSCRIPT_SUCCESS:', {
    provider: 'Supadata',
    videoId: id,
    segments: rows.length
  });

  return {
    title: `YouTube · ${id}`,
    rows,
    duration: Math.max(...rows.map(row => row.e)),
    provider: 'Supadata'
  };
}

async function handleTranscriptRequest(id: string) {
  const keys: Record<Provider, string> = {
    transcriptapi:
      process.env.TRANSCRIPTAPI_KEY?.trim() || '',
    supadata:
      process.env.SUPADATA_API_KEY?.trim() || ''
  };

  if (!keys.transcriptapi && !keys.supadata) {
    return Response.json(
      { error: 'کلیدهای دریافت زیرنویس تنظیم نشده‌اند.' },
      { status: 503 }
    );
  }

  const state = await loadState();
  const now = Date.now();

  for (const provider of [
    'transcriptapi',
    'supadata'
  ] as Provider[]) {
    const blockedUntil = state.quotaBlockedUntil[provider];

    if (blockedUntil && blockedUntil <= now) {
      delete state.quotaBlockedUntil[provider];
    }
  }

  const configured: Provider[] = (
    ['transcriptapi', 'supadata'] as Provider[]
  ).filter(provider => Boolean(keys[provider]));

  const available = configured.filter(provider =>
    (state.quotaBlockedUntil[provider] || 0) <= now
  );

  if (!available.length) {
    await saveState(state);

    return Response.json(
      {
        error:
          'سهمیه هر دو سرویس موقتاً تمام شده است. بعداً دوباره امتحان کنید.'
      },
      { status: 503 }
    );
  }

  const preferred = available.includes(state.nextProvider)
    ? state.nextProvider
    : available[0];

  const order = [
    preferred,
    ...available.filter(provider => provider !== preferred)
  ];

  state.nextProvider = otherProvider(preferred);
  await saveState(state);

  const errors: string[] = [];

  for (const provider of order) {
    try {
      console.log('TRANSCRIPT_PROVIDER_ATTEMPT:', {
        videoId: id,
        provider
      });

      const result =
        provider === 'transcriptapi'
          ? await getTranscriptAPI(id, keys[provider])
          : await getSupadata(id, keys[provider]);

      state.nextProvider = otherProvider(provider);
      await saveState(state);

      console.log('TRANSCRIPT_PROVIDER_SELECTED:', {
        videoId: id,
        provider,
        nextProvider: state.nextProvider
      });

      return Response.json({
        ...result,
        provider
      });

    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : String(error);

      console.error('TRANSCRIPT_PROVIDER_FAILED:', {
        videoId: id,
        provider,
        message
      });

      errors.push(`${provider}: ${message}`);

      if (isQuotaError(error)) {
        state.quotaBlockedUntil[provider] =
          Date.now() + QUOTA_RECHECK_MS;

        console.warn('PROVIDER_QUOTA_COOLDOWN:', {
          provider,
          retryAfter: new Date(
            state.quotaBlockedUntil[provider]!
          ).toISOString()
        });
      }

      await saveState(state);
    }
  }

  console.error('ALL_PROVIDERS_FAILED:', {
    videoId: id,
    errors
  });

  const joined = errors.join(' ').toLowerCase();

  const message =
    /no transcript|no captions|transcript-unavailable/.test(joined)
      ? 'برای این ویدیو زیرنویس انگلیسی قابل دریافت پیدا نشد.'
      : /401|unauthorized|invalid api key/.test(joined)
        ? 'یکی از کلیدهای API معتبر نیست.'
        : /402|quota|credit|exhausted|limit-exceeded/.test(joined)
          ? 'اعتبار سرویس‌های زیرنویس تمام شده است.'
          : /429|rate limit|too many requests/.test(joined)
            ? 'محدودیت درخواست سرویس‌ها؛ کمی بعد دوباره تلاش کنید.'
            : 'دریافت زیرنویس از هر دو سرویس ناموفق بود.';

  return Response.json(
    { error: message },
    { status: 502 }
  );
}

export async function GET(req: Request) {
  const id =
    new URL(req.url).searchParams.get('id') || '';

  if (!/^[\w-]{11}$/.test(id)) {
    return Response.json(
      { error: 'شناسهٔ ویدیو معتبر نیست' },
      { status: 400 }
    );
  }

  return serializeRequest(() =>
    handleTranscriptRequest(id)
  );
}