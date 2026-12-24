'use client';

import { useEffect, useState } from 'react';

import type { CSSProperties } from 'react';

import {
  KeyRound,
  Trash2,
  ShieldCheck,
  RefreshCw,
  Mail,
  Eye,
  EyeOff,
  Pencil,
  Check,
  X,
  LockKeyhole
} from 'lucide-react';

type Provider = 'transcriptApi' | 'supadata';

type ApiStatus = {
  transcriptApi: boolean;
  supadata: boolean;
  gemini: boolean;
  encryptionAvailable: boolean;
};

type StoredApiKeys = Record<Provider, string>;

type ProviderHealth = {
  configured: boolean;
  state:
    | 'missing'
    | 'valid'
    | 'invalid'
    | 'limited'
    | 'unavailable'
    | 'unknown';
  httpStatus: number;
  message: string;
};

type ApiCheckResult = {
  transcriptApi: ProviderHealth;
  supadata: ProviderHealth;
  checkedAt: number;
};

declare global {
  interface Window {
    echoLingo?: {
      getApiKeyStatus: () => Promise<ApiStatus>;

      getApiKeys: () => Promise<StoredApiKeys>;

      checkApiKeys: () => Promise<ApiCheckResult>;

      saveApiKeys: (
        values: Partial<Record<Provider, string>>
      ) => Promise<{
        ok: boolean;
        error?: string;
        status?: ApiStatus;
      }>;

      clearApiKey: (
        provider: Provider
      ) => Promise<{
        ok: boolean;
        error?: string;
        status?: ApiStatus;
      }>;
    };
  }
}

const inputStyle: CSSProperties = {
  width: '100%',
  minWidth: 0,
  boxSizing: 'border-box',
  padding: '11px 12px',
  borderRadius: 10,
  border: '1px solid var(--border, rgba(128,128,128,.25))',
  background: 'var(--input-bg, rgba(128,128,128,.045))',
  color: 'inherit',
  fontSize: 13,
  outline: 'none'
};

const iconButtonStyle: CSSProperties = {
  width: 38,
  height: 38,
  flexShrink: 0,
  display: 'grid',
  placeItems: 'center',
  borderRadius: 10,
  border: '1px solid var(--border, rgba(128,128,128,.2))',
  background: 'rgba(128,128,128,.07)',
  color: 'inherit',
  cursor: 'pointer'
};

const initialKeys: StoredApiKeys = {
  transcriptApi: '',
  supadata: ''
};

function healthLabel(state?: ProviderHealth['state']) {
  switch (state) {
    case 'valid':
      return 'کلید پذیرفته شد';

    case 'invalid':
      return 'کلید نامعتبر';

    case 'limited':
      return 'محدودیت سرویس یا سهمیه';

    case 'unavailable':
      return 'اتصال برقرار نشد';

    case 'missing':
      return 'کلید ثبت نشده';

    default:
      return 'هنوز بررسی نشده';
  }
}

function healthColor(state?: ProviderHealth['state']) {
  switch (state) {
    case 'valid':
      return '#279b6c';

    case 'invalid':
      return '#d35b5b';

    case 'limited':
      return '#d18a28';

    case 'unavailable':
      return '#d18a28';

    default:
      return 'var(--second)';
  }
}

export default function ApiKeysSettings() {
  const [status, setStatus] = useState<ApiStatus | null>(null);

  const [keys, setKeys] = useState<StoredApiKeys>(initialKeys);
  const [savedKeys, setSavedKeys] = useState<StoredApiKeys>(initialKeys);

  const [mymemoryEmail, setMymemoryEmail] = useState('');
  const [savedEmail, setSavedEmail] = useState('');

  const [emailEditing, setEmailEditing] = useState(false);
  const [emailVisible, setEmailVisible] = useState(false);

  const [editing, setEditing] = useState<
    Record<Provider, boolean>
  >({
    transcriptApi: false,
    supadata: false
  });

  const [visible, setVisible] = useState<
    Record<Provider, boolean>
  >({
    transcriptApi: false,
    supadata: false
  });

  const [health, setHealth] = useState<
    Partial<Record<Provider, ProviderHealth>>
  >({});

  const [checkedAt, setCheckedAt] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);

  // ----------------------------------------
  // دریافت کلیدهای ذخیره‌شده و وضعیت اولیه
  // ----------------------------------------

  async function loadSavedData() {
    if (!window.echoLingo) {
      setMessage(
        'مدیریت کلیدهای API فقط در پنجره برنامه ویندوز فعال است.'
      );
      return;
    }

    try {
      const [apiStatus, storedKeys] = await Promise.all([
        window.echoLingo.getApiKeyStatus(),
        window.echoLingo.getApiKeys()
      ]);

      const nextKeys: StoredApiKeys = {
        transcriptApi: storedKeys.transcriptApi || '',
        supadata: storedKeys.supadata || ''
      };

      setStatus(apiStatus);
      setKeys(nextKeys);
      setSavedKeys(nextKeys);
    } catch {
      setMessage(
        'خواندن کلیدهای ذخیره‌شده ناموفق بود. اتصال داخلی برنامه را بررسی کن.'
      );
    }
  }

  useEffect(() => {
    try {
      const saved =
        localStorage.getItem('mymemoryEmail') || '';

      setMymemoryEmail(saved);
      setSavedEmail(saved);
    } catch {
      setMessage('خواندن ایمیل ذخیره‌شده ناموفق بود.');
    }

    void loadSavedData();
  }, []);

  // ----------------------------------------
  // مدیریت ویرایش کلید
  // ----------------------------------------

  function startEditingProvider(provider: Provider) {
    setKeys(previous => ({
      ...previous,
      [provider]: savedKeys[provider]
    }));

    setEditing(previous => ({
      ...previous,
      [provider]: true
    }));

    setVisible(previous => ({
      ...previous,
      [provider]: false
    }));

    setMessage('');
  }

  function cancelEditingProvider(provider: Provider) {
    setKeys(previous => ({
      ...previous,
      [provider]: savedKeys[provider]
    }));

    setEditing(previous => ({
      ...previous,
      [provider]: false
    }));

    setVisible(previous => ({
      ...previous,
      [provider]: false
    }));

    setMessage('');
  }

  function toggleProviderVisibility(provider: Provider) {
    setVisible(previous => ({
      ...previous,
      [provider]: !previous[provider]
    }));
  }

  // ----------------------------------------
  // ذخیره کلید API
  // ----------------------------------------

  async function save(provider: Provider) {
    if (!window.echoLingo) {
      setMessage(
        'ذخیره کلیدهای API فقط در نسخه ویندوز فعال است.'
      );
      return;
    }

    const key = keys[provider].trim();

    if (!key) {
      setMessage('ابتدا کلید API را وارد کن.');
      return;
    }

    setBusy(true);
    setMessage('');

    try {
      const result = await window.echoLingo.saveApiKeys({
        [provider]: key
      });

      if (!result.ok) {
        throw new Error(
          result.error || 'ذخیره کلید ناموفق بود.'
        );
      }

      const nextKeys = {
        ...savedKeys,
        [provider]: key
      };

      setKeys(nextKeys);
      setSavedKeys(nextKeys);

      if (result.status) {
        setStatus(result.status);
      }

      setEditing(previous => ({
        ...previous,
        [provider]: false
      }));

      setVisible(previous => ({
        ...previous,
        [provider]: false
      }));

      setHealth(previous => ({
        ...previous,
        [provider]: undefined
      }));

      setMessage(
        `کلید ${provider === 'transcriptApi' ? 'TranscriptAPI' : 'Supadata'} ذخیره شد. برای اطمینان از اتصال، وضعیت سرویس‌ها را بررسی کن.`
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'ذخیره کلید ناموفق بود.'
      );
    } finally {
      setBusy(false);
    }
  }

  // ----------------------------------------
  // حذف کلید API
  // ----------------------------------------

  async function clear(provider: Provider) {
    if (!window.echoLingo) {
      setMessage('این قابلیت فقط در برنامه ویندوز فعال است.');
      return;
    }

    const providerName =
      provider === 'transcriptApi'
        ? 'TranscriptAPI'
        : 'Supadata';

    const confirmed = window.confirm(
      `آیا مطمئن هستی کلید ${providerName} حذف شود؟`
    );

    if (!confirmed) return;

    setBusy(true);
    setMessage('');

    try {
      const result =
        await window.echoLingo.clearApiKey(provider);

      if (!result.ok) {
        throw new Error(
          result.error || 'حذف کلید ناموفق بود.'
        );
      }

      const nextKeys = {
        ...savedKeys,
        [provider]: ''
      };

      setKeys(nextKeys);
      setSavedKeys(nextKeys);

      if (result.status) {
        setStatus(result.status);
      }

      setHealth(previous => ({
        ...previous,
        [provider]: {
          configured: false,
          state: 'missing',
          httpStatus: 0,
          message: 'کلید این سرویس حذف شده است.'
        }
      }));

      setEditing(previous => ({
        ...previous,
        [provider]: false
      }));

      setVisible(previous => ({
        ...previous,
        [provider]: false
      }));

      setMessage(`کلید ${providerName} حذف شد.`);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'حذف کلید ناموفق بود.'
      );
    } finally {
      setBusy(false);
    }
  }

  // ----------------------------------------
  // بررسی واقعی سرویس‌ها
  // ----------------------------------------

  async function checkServices() {
    if (!window.echoLingo) {
      setMessage(
        'بررسی اتصال سرویس‌ها فقط داخل برنامه ویندوز قابل انجام است.'
      );
      return;
    }

    setChecking(true);
    setMessage('');

    try {
      const result =
        await window.echoLingo.checkApiKeys();

      setHealth({
        transcriptApi: result.transcriptApi,
        supadata: result.supadata
      });

      setCheckedAt(result.checkedAt || Date.now());

      const newStatus =
        await window.echoLingo.getApiKeyStatus();

      setStatus(newStatus);

      setMessage(
        'بررسی اتصال سرویس‌ها انجام شد. نتیجه هر سرویس در پایین نمایش داده شده است.'
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'بررسی وضعیت سرویس‌ها ناموفق بود.'
      );
    } finally {
      setChecking(false);
    }
  }

  // ----------------------------------------
  // ایمیل MyMemory
  // ----------------------------------------

  function startEmailEditing() {
    setEmailEditing(true);
    setEmailVisible(false);
    setMessage('');
  }

  function cancelEmailEditing() {
    setMymemoryEmail(savedEmail);
    setEmailEditing(false);
    setEmailVisible(false);
    setMessage('');
  }

  function toggleEmailVisibility() {
    setEmailVisible(value => !value);
  }

  function saveMyMemoryEmail() {
    const email = mymemoryEmail.trim();

    if (!email) {
      setMessage('لطفاً ایمیل MyMemory را وارد کن.');
      return;
    }

    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailPattern.test(email)) {
      setMessage('فرمت ایمیل واردشده معتبر نیست.');
      return;
    }

    if (email.length > 254) {
      setMessage('طول ایمیل بیش از حد مجاز است.');
      return;
    }

    try {
      localStorage.setItem('mymemoryEmail', email);

      setMymemoryEmail(email);
      setSavedEmail(email);

      setEmailEditing(false);
      setEmailVisible(false);

      setMessage('ایمیل MyMemory با موفقیت ذخیره شد.');
    } catch {
      setMessage('ذخیره ایمیل در دستگاه ناموفق بود.');
    }
  }

  function clearMyMemoryEmail() {
    const confirmed = window.confirm(
      'آیا مطمئن هستی ایمیل MyMemory حذف شود؟'
    );

    if (!confirmed) return;

    try {
      localStorage.removeItem('mymemoryEmail');

      setMymemoryEmail('');
      setSavedEmail('');

      setEmailEditing(false);
      setEmailVisible(false);

      setMessage('ایمیل MyMemory حذف شد.');
    } catch {
      setMessage('حذف ایمیل ناموفق بود.');
    }
  }

  // ----------------------------------------
  // نمایش کارت وضعیت یک سرویس
  // ----------------------------------------

  function renderHealth(
    provider: Provider,
    title: string
  ) {
    const result = health[provider];

    return (
      <div
        key={provider}
        style={{
          padding: 12,
          borderRadius: 11,
          background: 'rgba(128,128,128,.045)',
          border: '1px solid var(--border, rgba(128,128,128,.18))',
          display: 'grid',
          gap: 7
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8
          }}
        >
          <strong style={{fontSize: 12}}>
            {title}
          </strong>

          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              color: healthColor(result?.state)
            }}
          >
            {healthLabel(result?.state)}
          </span>
        </div>

        <p
          style={{
            margin: 0,
            fontSize: 11,
            opacity: .75,
            lineHeight: 1.8
          }}
        >
          {result?.message || 'برای بررسی اتصال، دکمه بررسی سرویس‌ها را بزن.'}
        </p>

        {result?.httpStatus ? (
          <small
            style={{
              direction: 'ltr',
              textAlign: 'left',
              opacity: .5,
              fontSize: 10
            }}
          >
            HTTP {result.httpStatus}
          </small>
        ) : null}
      </div>
    );
  }

  // ----------------------------------------
  // نمایش کارت یک کلید API
  // ----------------------------------------

  function renderProvider(
    provider: Provider,
    title: string
  ) {
    const isEditing = editing[provider];
    const isVisible = visible[provider];
    const connected = Boolean(status?.[provider]);

    return (
      <div
        key={provider}
        style={{
          padding: 15,
          borderRadius: 13,
          border: '1px solid var(--border, rgba(128,128,128,.2))',
          background: 'rgba(128,128,128,.035)',
          display: 'grid',
          gap: 12,
          minWidth: 0
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 9,
              minWidth: 0
            }}
          >
            <span
              style={{
                width: 35,
                height: 35,
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 10,
                background: 'rgba(90,145,230,.12)',
                color: '#5991e6'
              }}
            >
              <KeyRound size={17}/>
            </span>

            <strong
              style={{
                fontSize: 14,
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              {title}
            </strong>
          </div>

          <span
            style={{
              flexShrink: 0,
              fontSize: 11,
              fontWeight: 700,
              padding: '5px 9px',
              borderRadius: 20,
              color: connected ? '#279b6c' : 'var(--second)',
              background: connected
                ? 'rgba(39,155,108,.12)'
                : 'rgba(128,128,128,.1)'
            }}
          >
            {connected ? 'کلید ثبت شده' : 'تنظیم نشده'}
          </span>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            minWidth: 0
          }}
        >
          <input
            type={isVisible ? 'text' : 'password'}
            dir="ltr"
            autoComplete="new-password"
            placeholder={
              isEditing
                ? 'کلید API را وارد کن'
                : connected
                  ? 'کلید ذخیره‌شده'
                  : 'برای افزودن کلید، مداد را بزن'
            }
            value={keys[provider]}
            disabled={!isEditing || busy}
            onChange={e =>
              setKeys(previous => ({
                ...previous,
                [provider]: e.target.value
              }))
            }
            style={{
              ...inputStyle,
              flex: 1,
              opacity: isEditing ? 1 : .72
            }}
          />

          <button
            type="button"
            title={isVisible ? 'مخفی کردن کلید' : 'نمایش کلید'}
            aria-label={isVisible ? 'مخفی کردن کلید' : 'نمایش کلید'}
            disabled={!keys[provider]}
            onClick={() =>
              setVisible(previous => ({
                ...previous,
                [provider]: !previous[provider]
              }))
            }
            style={{
              ...iconButtonStyle,
              opacity: keys[provider] ? 1 : .35
            }}
          >
            {isVisible
              ? <EyeOff size={17}/>
              : <Eye size={17}/>
            }
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8
          }}
        >
          {isEditing ? (
            <>
              <button
                type="button"
                title="انصراف"
                aria-label="انصراف از ویرایش"
                disabled={busy}
                onClick={() =>
                  cancelEditingProvider(provider)
                }
                style={iconButtonStyle}
              >
                <X size={17}/>
              </button>

              <button
                type="button"
                title="ذخیره کلید"
                aria-label="ذخیره کلید"
                disabled={busy || !keys[provider].trim()}
                onClick={() => save(provider)}
                style={{
                  ...iconButtonStyle,
                  color: '#279b6c',
                  borderColor: 'rgba(39,155,108,.35)',
                  background: 'rgba(39,155,108,.1)',
                  opacity: busy || !keys[provider].trim() ? .45 : 1
                }}
              >
                <Check size={18}/>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                title="ویرایش کلید"
                aria-label="ویرایش کلید"
                disabled={busy}
                onClick={() =>
                  startEditingProvider(provider)
                }
                style={iconButtonStyle}
              >
                <Pencil size={16}/>
              </button>

              <button
                type="button"
                title="حذف کلید"
                aria-label="حذف کلید"
                disabled={busy || !connected}
                onClick={() => clear(provider)}
                style={{
                  ...iconButtonStyle,
                  color: '#d35b5b',
                  borderColor: 'rgba(211,91,91,.25)',
                  opacity: !connected ? .35 : 1
                }}
              >
                <Trash2 size={16}/>
              </button>
            </>
          )}
        </div>

        {health[provider] && (
          <div
            style={{
              padding: '8px 10px',
              borderRadius: 9,
              background: 'rgba(128,128,128,.07)',
              fontSize: 11,
              lineHeight: 1.8,
              color: healthColor(health[provider]?.state)
            }}
          >
            {health[provider]?.message}
          </div>
        )}
      </div>
    );
  }

  return (
    <section
      style={{
        padding: 18,
        borderRadius: 16,
        border: '1px solid var(--border, rgba(128,128,128,.22))',
        background: 'var(--settings-surface, rgba(128,128,128,.055))',
        display: 'grid',
        gap: 16
      }}
    >
      {/* عنوان */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12
        }}
      >
        <span
          style={{
            width: 42,
            height: 42,
            flexShrink: 0,
            display: 'grid',
            placeItems: 'center',
            borderRadius: 13,
            background: 'rgba(60,170,130,.13)',
            color: '#35a981'
          }}
        >
          <LockKeyhole size={21}/>
        </span>

        <div>
          <h3
            style={{
              margin: 0,
              fontSize: 16,
              fontWeight: 700
            }}
          >
            سرویس‌های زیرنویس و ترجمه
          </h3>

          <p
            style={{
              margin: '5px 0 0',
              fontSize: 12,
              opacity: .7,
              lineHeight: 1.8
            }}
          >
            مدیریت ایمیل و کلیدهای اتصال سرویس‌ها
          </p>
        </div>
      </div>

      {/* ایمیل MyMemory */}
      <div
        style={{
          padding: 15,
          borderRadius: 13,
          border: '1px solid var(--border, rgba(128,128,128,.2))',
          background: 'rgba(128,128,128,.035)',
          display: 'grid',
          gap: 12
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 9
            }}
          >
            <span
              style={{
                width: 35,
                height: 35,
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 10,
                background: 'rgba(255,121,45,.12)',
                color: '#ff792d'
              }}
            >
              <Mail size={17}/>
            </span>

            <strong style={{fontSize: 14}}>
              ایمیل MyMemory
            </strong>
          </div>

          <span
            style={{
              flexShrink: 0,
              fontSize: 11,
              fontWeight: 700,
              padding: '5px 9px',
              borderRadius: 20,
              color: savedEmail ? '#279b6c' : 'var(--second)',
              background: savedEmail
                ? 'rgba(39,155,108,.12)'
                : 'rgba(128,128,128,.1)'
            }}
          >
            {savedEmail ? 'ثبت شده' : 'تنظیم نشده'}
          </span>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            minWidth: 0
          }}
        >
          <input
            type={emailVisible ? 'text' : 'password'}
            dir="ltr"
            autoComplete="email"
            placeholder={
              emailEditing
                ? 'ایمیل MyMemory'
                : savedEmail
                  ? 'ایمیل ذخیره‌شده'
                  : 'برای افزودن ایمیل، مداد را بزن'
            }
            value={mymemoryEmail}
            disabled={!emailEditing}
            onChange={e =>
              setMymemoryEmail(e.target.value)
            }
            style={{
              ...inputStyle,
              flex: 1,
              opacity: emailEditing ? 1 : .72
            }}
          />

          <button
            type="button"
            title={emailVisible ? 'مخفی کردن ایمیل' : 'نمایش ایمیل'}
            aria-label={emailVisible ? 'مخفی کردن ایمیل' : 'نمایش ایمیل'}
            disabled={!mymemoryEmail}
            onClick={e => {
              e.preventDefault();
              setEmailVisible(value => !value);
            }}
            style={{
              ...iconButtonStyle,
              opacity: mymemoryEmail ? 1 : .35
            }}
          >
            {emailVisible
              ? <EyeOff size={17}/>
              : <Eye size={17}/>
            }
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8
          }}
        >
          {emailEditing ? (
            <>
              <button
                type="button"
                title="انصراف"
                aria-label="انصراف از ویرایش ایمیل"
                onClick={cancelEmailEditing}
                style={iconButtonStyle}
              >
                <X size={17}/>
              </button>

              <button
                type="button"
                title="ذخیره ایمیل"
                aria-label="ذخیره ایمیل"
                onClick={saveMyMemoryEmail}
                style={{
                  ...iconButtonStyle,
                  color: '#279b6c',
                  borderColor: 'rgba(39,155,108,.35)',
                  background: 'rgba(39,155,108,.1)'
                }}
              >
                <Check size={18}/>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                title="ویرایش ایمیل"
                aria-label="ویرایش ایمیل"
                onClick={startEmailEditing}
                style={iconButtonStyle}
              >
                <Pencil size={16}/>
              </button>

              <button
                type="button"
                title="حذف ایمیل"
                aria-label="حذف ایمیل"
                disabled={!savedEmail}
                onClick={clearMyMemoryEmail}
                style={{
                  ...iconButtonStyle,
                  color: '#d35b5b',
                  borderColor: 'rgba(211,91,91,.25)',
                  opacity: savedEmail ? 1 : .35
                }}
              >
                <Trash2 size={16}/>
              </button>
            </>
          )}
        </div>

        <p
          style={{
            margin: 0,
            fontSize: 11,
            lineHeight: 1.9,
            opacity: .65
          }}
        >
          ایمیل برای درخواست‌های ترجمه MyMemory استفاده می‌شود و به‌صورت محلی ذخیره می‌شود.
        </p>
      </div>

      {/* کلیدهای ذخیره‌شده */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit,minmax(230px,1fr))',
          gap: 12
        }}
      >
        {renderProvider('transcriptApi', 'TranscriptAPI')}
        {renderProvider('supadata', 'Supadata')}
      </div>

      {/* وضعیت رمزگذاری */}
      <div
        style={{
          padding: 13,
          borderRadius: 12,
          border: '1px solid var(--border, rgba(128,128,128,.18))',
          background: 'rgba(128,128,128,.035)',
          display: 'flex',
          alignItems: 'center',
          gap: 9,
          fontSize: 12
        }}
      >
        <ShieldCheck
          size={17}
          color={status?.encryptionAvailable ? '#279b6c' : 'currentColor'}
        />

        <span>رمزگذاری کلیدهای API:</span>

        <strong
          style={{
            marginInlineStart: 'auto',
            color: status?.encryptionAvailable
              ? '#279b6c'
              : 'var(--second)'
          }}
        >
          {status?.encryptionAvailable
            ? 'فعال'
            : 'در دسترس نیست یا در حال بررسی است'}
        </strong>
      </div>

      {/* نتیجه بررسی سرویس‌ها */}
      <div
        style={{
          padding: 14,
          borderRadius: 13,
          border: '1px solid var(--border, rgba(128,128,128,.2))',
          background: 'rgba(128,128,128,.035)',
          display: 'grid',
          gap: 12
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <strong style={{fontSize: 13}}>
            وضعیت اتصال سرویس‌ها
          </strong>

          <button
            type="button"
            disabled={checking || busy}
            onClick={checkServices}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              padding: '9px 11px',
              borderRadius: 9,
              border: '1px solid var(--border, rgba(128,128,128,.22))',
              background: 'transparent',
              color: 'inherit',
              fontSize: 11,
              cursor: checking || busy ? 'not-allowed' : 'pointer',
              opacity: checking || busy ? .5 : 1
            }}
          >
            <RefreshCw
              size={14}
              style={{
                animation: checking
                  ? 'echolingo-spin 1s linear infinite'
                  : undefined
              }}
            />

            {checking
              ? 'در حال بررسی...'
              : 'بررسی دوباره وضعیت سرویس‌ها'}
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))',
            gap: 10
          }}
        >
          {renderHealth('transcriptApi', 'TranscriptAPI')}
          {renderHealth('supadata', 'Supadata')}
        </div>

        {checkedAt > 0 && (
          <small
            style={{
              fontSize: 10,
              opacity: .55,
              textAlign: 'left',
              direction: 'ltr'
            }}
          >
            Last checked: {new Date(checkedAt).toLocaleString()}
          </small>
        )}

        <p
          style={{
            margin: 0,
            fontSize: 10,
            lineHeight: 1.8,
            opacity: .58
          }}
        >
          بررسی اتصال، پاسخ احراز هویت سرویس‌ها را آزمایش می‌کند و برای این کار زیرنویس هیچ ویدئویی را دریافت نمی‌کند.
        </p>
      </div>

      {message && (
        <div
          role="status"
          style={{
            padding: '10px 12px',
            borderRadius: 10,
            fontSize: 12,
            lineHeight: 1.9,
            color: 'var(--text)',
            background: 'rgba(128,128,128,.09)',
            border: '1px solid var(--border, rgba(128,128,128,.18))'
          }}
        >
          {message}
        </div>
      )}

      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end'
        }}
      >
        <button
          type="button"
          disabled={busy || checking}
          onClick={loadSavedData}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '9px 12px',
            borderRadius: 9,
            border: '1px solid var(--border, rgba(128,128,128,.22))',
            background: 'transparent',
            color: 'inherit',
            fontSize: 12,
            cursor: busy || checking ? 'not-allowed' : 'pointer',
            opacity: busy || checking ? .5 : 1
          }}
        >
          <RefreshCw size={15}/>
          تازه‌سازی کلیدهای ذخیره‌شده
        </button>
      </div>

      <style jsx>{`
        @keyframes echolingo-spin {
          to {
            transform: rotate(360deg);
          }
        }
      `}</style>
    </section>
  );
}