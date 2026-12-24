import { decodeHTML } from 'entities';
import words from './words.json';

export type Cue = {
  s: number;
  e: number;
  en: string;
  fa: string;
  times?: number[];
};

const ranks = new Map(words.map((w, i) => [w, Math.log(i + 2) + 3]));

for (const w of [
  "i'll", "don't", "you're", "i'm", "they're", "it's", "i've",
  "you'll", "can't", "won't", "didn't", "wasn't", "isn't",
  "we're", "that's", "wouldn't", "we'll", "let's", "there's",
  "doesn't", "he's", "she's", "couldn't", "shouldn't", "worry", "mom"
]) {
  ranks.set(w, 6);
}

function split(w: string) {
  const t = w.toLowerCase();

  if (t.length < 6 || t.length > 150 || ranks.has(t)) return w;

  const cost = [0];
  const out = [''];

  for (let i = 1; i <= w.length; i++) {
    cost[i] = Infinity;

    for (let j = Math.max(0, i - 18); j < i; j++) {
      const sub = t.slice(j, i);

      if (sub.length === 1 && !['i', 'a'].includes(sub)) continue;

      const v = cost[j] + (ranks.get(sub) ?? Infinity);

      if (v < cost[i]) {
        cost[i] = v;
        out[i] = (j ? out[j] + ' ' : '') + w.slice(j, i);
      }
    }
  }

  return cost[t.length] < t.length * 2.68 ? out[t.length] : w;
}

const NON_SPEECH = [
  'music', 'background music', 'instrumental music',
  'applause', 'clapping', 'laughter', 'laughing',
  'chuckles', 'sighs', 'sighing', 'gasps', 'gasping',
  'crying', 'sobbing', 'weeping', 'screaming', 'screams',
  'shouting', 'coughing', 'coughs', 'snoring',
  'breathing', 'heavy breathing', 'inaudible',
  'unintelligible', 'silence', 'sound effects',
  'door closes', 'door opens', 'phone ringing',
  'birds chirping', 'crowd cheering', 'cheering',
  'background noise', 'noise', 'static',
  'wind blowing', 'footsteps', 'bell ringing',
  'beeping', 'whistling', 'humming', 'singing',
  'theme music'
];

function decodeText(raw: string) {
  let text = raw;

  for (let i = 0; i < 5; i++) {
    const decoded = decodeHTML(text);

    if (decoded === text) break;

    text = decoded;
  }

  return text;
}

function removeNonSpeech(text: string) {
  for (const label of NON_SPEECH) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    text = text.replace(
      new RegExp(`[\\[(]\\s*${escaped}\\s*[\\])]`, 'gi'),
      ' '
    );
  }

  text = text.replace(
    /[\[(]\s*(?:background\s+)?(?:music|applause|laughter|laughing|sighs|gasps|crying|inaudible|unintelligible|silence)(?:\s*[:\-][^\])]{0,50})?\s*[\])]/gi,
    ' '
  );

  return text;
}

function normalizeEnglishSpacing(text: string) {
  return text
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/([,.!?;:])(?=[a-z])/gi, '$1 ')
    .replace(/\s*\/\s*/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function clean(raw: string) {
  let text = decodeText(raw);

  text = text
    .replace(/<[^>]*>/g, ' ')
    .replace(/\u00a0|\u200b|\u200c|\u200d|\ufeff/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`+/g, '')
    .replace(/\\n/g, ' ');

  text = removeNonSpeech(text);

  text = text
    .replace(/[»«›<>]+/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/’/g, "'")
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

  text = normalizeEnglishSpacing(text);
  text = text.replace(/[a-z']{6,150}/gi, split);

  return normalizeEnglishSpacing(text);
}

function isSentenceEnd(text: string) {
  return /[.!?]["'’”)]*$/.test(text.trim());
}

function isPersianSentenceEnd(text: string) {
  return /[.!؟]["'’”)]*$/.test(text.trim());
}

function wordCount(text: string) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function joinText(a: string, b: string) {
  if (!a) return b;
  if (!b) return a;

  if (/^[,.;:!?؟،؛]/.test(b)) return a + b;

  return `${a} ${b}`;
}

/**
 * متن را در پایان جمله‌ها تقسیم می‌کند.
 * جمله‌هایی که نقطه، سؤال یا تعجب ندارند،
 * به عنوان تکه ناقص باقی می‌مانند تا با قطعه بعدی ادغام شوند.
 */
function splitSentences(text: string): string[] {
  const normalized = text.trim();

  if (!normalized) return [];

  const matches = normalized.match(
    /[^.!?؟]+[.!?؟]+["'’”)]*|[^.!?؟]+$/g
  );

  return (matches || [normalized])
    .map(part => part.trim())
    .filter(Boolean);
}

/**
 * اگر یک قطعه شامل چند جمله باشد، زمان آن
 * متناسب با تعداد کلمات بین جمله‌ها تقسیم می‌شود.
 */
function expandCue(cue: Cue): Cue[] {
  const enParts = splitSentences(cue.en);
  const faParts = splitSentences(cue.fa);

  const parts = enParts.length
    ? enParts
    : faParts;

  if (parts.length <= 1) {
    return [{
      ...cue,
      en: enParts[0] || cue.en,
      fa: faParts[0] || cue.fa
    }];
  }

  const counts = parts.map(wordCount);
  const totalWords = counts.reduce((a, b) => a + b, 0);

  const duration = Math.max(0, cue.e - cue.s);

  let elapsedWords = 0;

  return parts.map((part, index) => {
    const start = cue.s +
      duration * elapsedWords / Math.max(1, totalWords);

    elapsedWords += counts[index];

    const end = index === parts.length - 1
      ? cue.e
      : cue.s +
        duration * elapsedWords / Math.max(1, totalWords);

    const fa = enParts.length
      ? (
          faParts.length === enParts.length
            ? faParts[index]
            : index === 0 && faParts.length === 1
              ? faParts[0]
              : ''
        )
      : part;

    return {
      s: start,
      e: Math.max(start + 0.02, end),
      en: enParts.length ? part : '',
      fa,
      ...(index === 0 && cue.times?.length
        ? { times: cue.times }
        : {})
    };
  });
}

/**
 * قطعه بعدی تا زمانی به جمله فعلی اضافه می‌شود
 * که جمله فعلی هنوز به علامت پایان نرسیده باشد.
 *
 * دیگر فاصله زمانی و تعداد کلمات باعث قطع جمله نمی‌شوند.
 */
function shouldJoin(previous: Cue, next: Cue, currentText: string) {
  if (!currentText.trim() || !next.en.trim()) return true;

  return !isSentenceEnd(currentText);
}

export function finish(rows: Cue[]) {
  const cleaned = rows
    .map(r => ({
      ...r,
      en: clean(r.en),
      fa: clean(r.fa)
    }))
    .filter(r => r.en || r.fa)
    .sort((a, b) => a.s - b.s);

  if (!cleaned.length) return [];

  // ابتدا جمله‌های کامل داخل هر قطعه را جدا می‌کنیم.
  const expanded = cleaned.flatMap(expandCue);

  const merged: Cue[] = [];
  let current: Cue | null = null;

  for (const row of expanded) {
    if (!current) {
      current = { ...row };
      continue;
    }

    let canJoin = false;

    if (current.en && row.en) {
      canJoin = shouldJoin(current, row, current.en);
    } else if (!current.en && !row.en && current.fa && row.fa) {
      canJoin = !isPersianSentenceEnd(current.fa);
    }

    if (canJoin) {
      current.en = joinText(current.en, row.en);
      current.fa = joinText(current.fa, row.fa);
      current.e = Math.max(current.e, row.e);

      if (row.times?.length) {
        current.times = [
          ...(current.times ?? []),
          ...row.times
        ];
      }
    } else {
      merged.push(current);
      current = { ...row };
    }
  }

  if (current) merged.push(current);

  return merged.map((r, i, all) => {
    const next = all[i + 1]?.s ?? Infinity;

    const end = r.e > r.s
      ? r.e
      : Math.min(next, r.s + 6);

    return {
      ...r,
      en: clean(r.en),
      fa: clean(r.fa),
      e: Math.max(
        r.s + 0.02,
        Math.min(next, end)
      )
    };
  });
}

function seconds(t: string) {
  return t.replace(',', '.').split(':').reduce(
    (n, v) => 60 * n + Number(v),
    0
  );
}

export function parse(raw: string) {
  const rows: Cue[] = [];
  let body = '';

  function flush() {
    const row = rows.at(-1);

    if (row) {
      const lines = body.trim().split('\n');

      row.fa = clean(
        lines.filter(l => /[\u0600-\u06ff]/.test(l)).join(' ')
      );

      row.en = clean(
        lines.filter(l => !/[\u0600-\u06ff]/.test(l)).join(' ')
      );
    }

    body = '';
  }

  for (const l of raw.replace(/\r/g, '').split('\n')) {
    const line = l.trim();

    const m = line.match(
      /^\[?((?:\d+:)?\d+:\d\d(?:[.,]\d+)?)\]?(?:\s*-->\s*((?:\d+:)?\d+:\d\d(?:[.,]\d+)?))?\s*(.*)$/
    );

    if (m) {
      flush();

      rows.push({
        s: seconds(m[1]),
        e: m[2] ? seconds(m[2]) : 0,
        en: '',
        fa: ''
      });

      body = m[2] ? '' : m[3];
    } else if (line && !/^\d+$/.test(line)) {
      body += '\n' + line;
    }
  }

  flush();

  return finish(rows);
}