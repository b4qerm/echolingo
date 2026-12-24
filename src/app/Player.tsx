'use client';

import {
  useEffect,
  useRef,
  useState,
  useImperativeHandle
} from 'react';

import type {
  Ref,
  CSSProperties
} from 'react';

import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward
} from 'lucide-react';

export const stamp = (v: number) =>
  [
    ...(v >= 3600 ? [Math.floor(v / 3600)] : []),
    Math.floor(v / 60) % 60,
    Math.floor(v % 60)
  ]
    .map(n => String(n).padStart(2, '0'))
    .join(':');

export type Media = {
  seek: (
    n: number,
    play?: boolean,
    preserveSchedule?: boolean
  ) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
};

function youtubeErrorMessage(code: number) {
  switch (code) {
    case 2:
      return 'شناسه ویدئو معتبر نیست. لینک YouTube را بررسی کنید.';
    case 5:
      return 'خطای ۵ YouTube: پلیر HTML5 نتوانست این محتوا را پخش کند.';
    case 100:
      return 'این ویدئو حذف شده یا خصوصی است.';
    case 101:
    case 150:
      return 'صاحب ویدئو اجازهٔ پخش آن در برنامه‌های دیگر را نداده است. ویدئو را در سایت YouTube باز کنید.';
    case 153:
      return 'خطای ۱۵۳ YouTube: درخواست پلیر بدون HTTP Referer معتبر ارسال شده است.';
    default:
      return `پخش YouTube با خطای ${code} متوقف شد. اتصال اینترنت و اجازهٔ پخش ویدئو را بررسی کنید.`;
  }
}

const qualityLabels: Record<string, string> = {
  highres: 'بالاترین کیفیت',
  hd2160: '2160p (4K)',
  hd1440: '1440p',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p'
};

export default function Player({
  id,
  start,
  duration,
  time,
  rate,
  ref,
  tick,
  turn,
  cancel,
  skip,
  color,
  shadowing
}: {
  id: string;
  start: number;
  duration: number;
  time: number;
  rate: number;
  ref: Ref<Media>;
  tick: (n: number, playing: boolean) => void;
  turn: number;
  cancel: () => void;
  skip: (n: number) => void;
  color: string;
  shadowing: boolean;
}) {
  const empty = !id.trim();

  const directMedia =
    /^https?:\/\/\S+$/i.test(id) && !empty;

  const video = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const yt = useRef<YT.Player | null>(null);
  const screen = useRef<HTMLDivElement>(null);

  const [attempt, reconnect] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, mute] = useState(false);
  const [len, setLen] = useState(duration);
  const [err, error] = useState('');
  const [full, expand] = useState(false);
  const [ready, ok] = useState(false);
  const [quality, setQuality] = useState('default');
  const [availableQualities, setAvailableQualities] = useState<string[]>([]);

  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const scrubTargetRef = useRef<number | null>(null);
  const pointerScrubbingRef = useRef(false);
  const windowScrubCleanupRef = useRef<(() => void) | null>(null);

  const pendingSeekRef = useRef<{
    target: number;
    until: number;
  } | null>(null);

  const live = useRef({ tick, rate, cancel, len });
  live.current = { tick, rate, cancel, len };

  const playingRef = useRef(false);
  const userStartedRef = useRef(false);
  const playIntentRef = useRef(false);
  const playAttemptRef = useRef(0);

  void shadowing;

  const updatePlaying = (value: boolean) => {
    playingRef.current = value;
    setPlaying(previous => (previous === value ? previous : value));
  };

  const getMedia = () => video.current;

  function removeWindowScrubListeners() {
    if (windowScrubCleanupRef.current) {
      windowScrubCleanupRef.current();
      windowScrubCleanupRef.current = null;
    }
  }

  function refreshQualities(player?: YT.Player) {
    const target = player || yt.current;
    if (!target) return;

    try {
      const levels = target.getAvailableQualityLevels?.() || [];
      if (Array.isArray(levels) && levels.length > 0) {
        const nextLevels = Array.from(new Set(levels));
        setAvailableQualities(previous => {
          if (
            previous.length === nextLevels.length &&
            previous.every((item, index) => item === nextLevels[index])
          ) {
            return previous;
          }
          return nextLevels;
        });
      }
    } catch {
      // کیفیت‌ها هنوز آماده نیستند.
    }
  }

  function changeQuality(value: string) {
    setQuality(value);
    try {
      const requestedQuality = value as YT.SuggestedVideoQuality;
      yt.current?.setPlaybackQuality?.(requestedQuality);
    } catch {
      // YouTube ممکن است درخواست کیفیت را نپذیرد.
    }
  }

  useEffect(() => {
    let timer: number | undefined;
    let poll: number | undefined;
    let loaded = false;
    let disposed = false;
    let lastQualityRefresh = 0;

    playAttemptRef.current++;
    userStartedRef.current = false;
    playIntentRef.current = false;
    pendingSeekRef.current = null;
    removeWindowScrubListeners();

    setLen(duration);
    updatePlaying(false);
    mute(false);
    ok(false);
    error('');
    expand(false);
    setQuality('default');
    setAvailableQualities([]);
    scrubTargetRef.current = null;
    pointerScrubbingRef.current = false;
    setScrubTime(null);

    function stopTimer() {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    }

    if (empty) {
      loaded = true;
    } else if (directMedia) {
      loaded = false;
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>('#youtube-js');

      if (!existingScript) {
        const script = document.createElement('script');
        script.src = 'https://www.youtube.com/iframe_api';
        script.id = 'youtube-js';
        script.async = true;

        script.onerror = () => {
          if (disposed) return;
          error('بارگذاری پلیر YouTube ناموفق بود. اتصال اینترنت یا دسترسی به YouTube را بررسی کنید.');
          ok(false);
          stopTimer();
        };

        document.head.append(script);
      }

      timer = window.setInterval(() => {
        if (disposed || loaded) return;
        if (!window.YT?.Player || yt.current || !box.current) return;

        const mount = document.createElement('div');
        box.current.replaceChildren(mount);

        try {
          yt.current = new window.YT.Player(mount, {
            width: '100%',
            height: '100%',
            videoId: id,
            playerVars: {
              autoplay: 0,
              controls: 0,
              disablekb: 1,
              enablejsapi: 1,
              fs: 1,
              playsinline: 1,
              rel: 0,
              start: Math.max(0, Math.floor(start)),
              origin: window.location.origin
            },
            events: {
              onReady: ({ target }) => {
                if (disposed) return;
                loaded = true;
                stopTimer();
                try {
                  target.pauseVideo();
                  target.setPlaybackRate(live.current.rate);
                  target.pauseVideo();
                } catch {
                  // پلیر هنوز کاملاً آماده نیست.
                }
                updatePlaying(false);
                ok(true);
                error('');
                lastQualityRefresh = Date.now();
                refreshQualities(target);
              },
              onStateChange: ({ data, target }) => {
                if (disposed) return;
                if (data === 1) {
                  if (!userStartedRef.current || !playIntentRef.current) {
                    try {
                      target.pauseVideo();
                    } catch {
                      // نادیده گرفتن خطای توقف
                    }
                    updatePlaying(false);
                    return;
                  }
                  updatePlaying(true);
                }
                if (data === 0) {
                  playIntentRef.current = false;
                  updatePlaying(false);
                } else if (data === 2) {
                  updatePlaying(false);
                }
                lastQualityRefresh = Date.now();
                refreshQualities(target);
              },
              onError: ({ data }) => {
                if (disposed) return;
                console.error('[EchoLingo] YouTube IFrame error:', {
                  videoId: id,
                  code: Number(data)
                });
                loaded = true;
                stopTimer();
                playIntentRef.current = false;
                pendingSeekRef.current = null;
                updatePlaying(false);
                ok(false);
                error(youtubeErrorMessage(Number(data)));
              }
            }
          });
        } catch {
          loaded = true;
          stopTimer();
          ok(false);
          error('ساخت پلیر YouTube ناموفق بود. دوباره تلاش کنید.');
        }
      }, 200);
    }

    poll = window.setInterval(() => {
      if (disposed || empty) return;

      const media = getMedia();
      const player = yt.current;

      if (!media && !loaded) return;

      let state: number | undefined;
      let currentTime: number | undefined;
      let videoDuration: number | undefined;

      try {
        state = player?.getPlayerState?.();
        currentTime = media ? media.currentTime : player?.getCurrentTime?.();
        videoDuration = media ? media.duration : player?.getDuration?.();
      } catch {
        // ممکن است پلیر در حال بسته شدن باشد.
      }

      const actuallyPlaying = media ? !media.paused : state === 1;
      const isPlaying = media
        ? !media.paused
        : state === 1 || (state === 3 && playIntentRef.current);

      if (actuallyPlaying && (!userStartedRef.current || !playIntentRef.current)) {
        if (media) {
          media.pause();
        } else {
          try {
            player?.pauseVideo?.();
          } catch {
            // نادیده گرفتن خطای توقف
          }
        }
        updatePlaying(false);
        return;
      }

      if (videoDuration && Number.isFinite(videoDuration)) {
        setLen(previous =>
          Math.abs(previous - videoDuration) > 0.1 ? videoDuration : previous
        );
      }

      if (playingRef.current !== isPlaying) {
        updatePlaying(isPlaying);
      }

      if (player && loaded && Date.now() - lastQualityRefresh >= 2500) {
        lastQualityRefresh = Date.now();
        refreshQualities(player);
      }

      if (pointerScrubbingRef.current) return;

      if (
        typeof currentTime === 'number' &&
        Number.isFinite(currentTime) &&
        (media || (state !== -1 && state !== 5))
      ) {
        const pending = pendingSeekRef.current;

        if (pending) {
          const arrived = Math.abs(currentTime - pending.target) <= 1.5;
          if (arrived || Date.now() >= pending.until) {
            pendingSeekRef.current = null;
          } else {
            return;
          }
        }

        live.current.tick(currentTime, isPlaying);
      }
    }, 100);

    function handleFullscreenChange() {
      expand(document.fullscreenElement === screen.current);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.fullscreenElement) {
        expand(false);
      }
    }

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      disposed = true;
      playAttemptRef.current++;
      playIntentRef.current = false;
      pendingSeekRef.current = null;
      removeWindowScrubListeners();
      stopTimer();

      if (poll !== undefined) {
        window.clearInterval(poll);
      }

      try {
        yt.current?.destroy();
      } catch {
        // نادیده گرفتن خطای پاک‌سازی
      }
      yt.current = null;

      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [id, attempt]);

  useEffect(() => {
    const media = getMedia();
    if (media) media.playbackRate = rate;

    try {
      yt.current?.setPlaybackRate?.(rate);
    } catch {
      // پلیر هنوز آماده نیست.
    }
  }, [rate]);

  function play() {
    if (!userStartedRef.current || !ready || err) {
      pause();
      return;
    }

    playIntentRef.current = true;
    const media = getMedia();

    if (media) {
      const currentAttempt = ++playAttemptRef.current;
      const result = media.play();

      if (result) {
        result
          .then(() => {
            if (currentAttempt !== playAttemptRef.current) return;
            if (!userStartedRef.current || !playIntentRef.current || media.paused) {
              media.pause();
              updatePlaying(false);
              return;
            }
            updatePlaying(true);
          })
          .catch(() => {
            if (currentAttempt !== playAttemptRef.current) return;
            playIntentRef.current = false;
            updatePlaying(false);
            error('پخش فایل رسانه‌ای انجام نشد. آدرس فایل و دسترسی به آن را بررسی کنید.');
          });
      }
    } else {
      try {
        yt.current?.playVideo?.();
      } catch {
        playIntentRef.current = false;
        error('شروع پخش YouTube ناموفق بود.');
      }
    }
  }

  function pause() {
    playAttemptRef.current++;
    playIntentRef.current = false;

    const media = getMedia();
    if (media) {
      media.pause();
      updatePlaying(false);
      return;
    }

    try {
      yt.current?.pauseVideo?.();
      updatePlaying(false);
    } catch {
      // پلیر ممکن است آماده نباشد.
    }
  }

  function toggle() {
    live.current.cancel();

    const media = getMedia();
    const actuallyPlaying = media
      ? !media.paused
      : yt.current?.getPlayerState?.() === 1 ||
        (yt.current?.getPlayerState?.() === 3 && playIntentRef.current);

    if (actuallyPlaying) {
      pause();
      return;
    }

    if (!ready || err) return;

    userStartedRef.current = true;
    play();
  }

  function seek(t: number, go = true, preserveSchedule = false) {
    if (!preserveSchedule) {
      live.current.cancel();
    }

    const maxLen = live.current.len;
    t = Math.max(0, Math.min(maxLen || Infinity, t));

    const shouldPlay = Boolean(go && playIntentRef.current && userStartedRef.current);
    const media = getMedia();

    if (media) {
      pendingSeekRef.current = {
        target: t,
        until: Date.now() + 800
      };
      media.currentTime = t;
      if (!shouldPlay) pause();
      live.current.tick(t, shouldPlay);
    } else {
      pendingSeekRef.current = {
        target: t,
        until: Date.now() + 1800
      };

      if (!shouldPlay) {
        playAttemptRef.current++;
        playIntentRef.current = false;
        updatePlaying(false);
      }

      try {
        yt.current?.seekTo?.(t, true);
      } catch {
        // پلیر آماده نیست.
      }

      live.current.tick(t, shouldPlay);
    }
  }

  function updateScrub(t: number) {
    const maxLen = live.current.len;
    const target = Math.max(0, Math.min(maxLen || Infinity, t));
    scrubTargetRef.current = target;
    setScrubTime(target);
  }

  function finishScrub() {
    removeWindowScrubListeners();
    const target = scrubTargetRef.current;

    pointerScrubbingRef.current = false;
    scrubTargetRef.current = null;
    setScrubTime(null);

    if (target === null) return;

    seek(target, playIntentRef.current);
  }

  function handleProgressChange(t: number) {
    if (pointerScrubbingRef.current) {
      updateScrub(t);
    } else {
      seek(t, playIntentRef.current);
    }
  }

  function isSeekKey(key: string) {
    return ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(key);
  }

  useImperativeHandle(ref, () => ({
    play,
    pause,
    seek,
    toggle
  }));

  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        expand(false);
      }
      return;
    }

    if (full) {
      expand(false);
      return;
    }

    const element = screen.current;
    if (!element) return;

    if (element.requestFullscreen) {
      try {
        await element.requestFullscreen();
      } catch {
        expand(true);
      }
    } else {
      expand(true);
    }
  }

  const mediaElement = directMedia ? (
    <video
      ref={video}
      src={id}
      preload="metadata"
      playsInline
      onLoadedMetadata={event => {
        const element = event.currentTarget;
        element.pause();
        element.currentTime = start;
        element.playbackRate = rate;

        if (Number.isFinite(element.duration)) {
          setLen(element.duration);
        }

        updatePlaying(false);
        ok(true);
        error('');
      }}
      onPlay={event => {
        const element = event.currentTarget;
        if (!userStartedRef.current || !playIntentRef.current) {
          element.pause();
          updatePlaying(false);
          return;
        }
        updatePlaying(true);
      }}
      onPause={() => updatePlaying(false)}
      onError={() => {
        playIntentRef.current = false;
        pendingSeekRef.current = null;
        updatePlaying(false);
        ok(false);
        error('فایل ویدئو قابل پخش نیست. آدرس مستقیم فایل یا دسترسی به آن را بررسی کنید.');
      }}
    />
  ) : null;

  const displayedTime = scrubTime ?? time;

  return (
    <div
      className={'player ' + (full ? 'full' : '')}
      ref={screen}
      dir="ltr"
    >
      {empty ? (
        <div
          className="frame"
          dir="rtl"
          style={{
            display: 'grid',
            placeItems: 'center',
            minHeight: 240,
            padding: 24,
            boxSizing: 'border-box',
            background: 'rgba(128,128,128,.055)',
            color: 'var(--second)',
            textAlign: 'center'
          }}
        >
          <div>
            <Play
              size={36}
              style={{
                opacity: 0.45,
                margin: '0 auto 12px'
              }}
            />

            <strong
              style={{
                display: 'block',
                fontSize: 15,
                marginBottom: 8
              }}
            >
              هنوز ویدئویی انتخاب نشده است
            </strong>

            <span
              style={{
                fontSize: 12,
                lineHeight: 1.9,
                opacity: 0.7
              }}
            >
              لینک YouTube یا آدرس مستقیم فایل MP4 و WebM را وارد کن.
            </span>
          </div>
        </div>
      ) : directMedia ? (
        <div className="frame directFrame">{mediaElement}</div>
      ) : (
        <div ref={box} className="frame" />
      )}

      {!empty && err ? (
        <div className="playerError" dir="rtl">
          {err}

          <button
            onClick={() => {
              error('');
              ok(false);
              userStartedRef.current = false;
              pendingSeekRef.current = null;
              pause();

              if (!directMedia) {
                try {
                  yt.current?.destroy();
                } catch {
                  // نادیده گرفتن خطای پاک‌سازی
                }
                yt.current = null;
                reconnect(n => n + 1);
              } else {
                const media = getMedia();
                if (media) {
                  media.pause();
                  media.load();
                }
              }
            }}
          >
            تلاش دوباره
          </button>

          {!directMedia && (
            <a
              href={'https://www.youtube.com/watch?v=' + id}
              target="_blank"
              rel="noreferrer"
            >
              باز کردن در یوتیوب
            </a>
          )}
        </div>
      ) : !empty && !ready ? (
        <div className="playerError" dir="rtl">
          {directMedia
            ? 'در حال بارگذاری ویدئو…'
            : 'در حال اتصال به یوتیوب…'}
        </div>
      ) : !empty && !userStartedRef.current ? (
        <div className="playerError" dir="rtl">
          برای شروع ویدئو، دکمهٔ پخش را بزنید.
        </div>
      ) : null}

      {!empty && turn > 0 && (
        <div
          className="count"
          style={{ '--circle': color } as CSSProperties}
        >
          <strong>{Math.ceil(turn).toLocaleString('fa')}</strong>
          نوبت شماست
        </div>
      )}

      {!empty && (
        <div className="videoControls">
          <input
            type="range"
            dir="ltr"
            aria-label="زمان پخش"
            min={0}
            step="0.01"
            max={len || 1}
            value={Math.min(displayedTime, len || displayedTime)}
            style={
              {
                '--pct': (100 * displayedTime) / (len || 1) + '%'
              } as CSSProperties
            }
            onPointerDown={() => {
              removeWindowScrubListeners();
              pointerScrubbingRef.current = true;
              scrubTargetRef.current = null;

              const onEnd = () => finishScrub();
              window.addEventListener('pointerup', onEnd);
              window.addEventListener('pointercancel', onEnd);
              windowScrubCleanupRef.current = () => {
                window.removeEventListener('pointerup', onEnd);
                window.removeEventListener('pointercancel', onEnd);
              };
            }}
            onPointerUp={finishScrub}
            onPointerCancel={finishScrub}
            onBlur={finishScrub}
            onKeyDown={event => {
              if (isSeekKey(event.key)) {
                pointerScrubbingRef.current = true;
              }
            }}
            onKeyUp={event => {
              if (isSeekKey(event.key)) {
                finishScrub();
              }
            }}
            onChange={event => {
              handleProgressChange(+event.target.value);
            }}
          />

          <div className="flexline">
            <button title="جمله قبل" onClick={() => skip(-1)}>
              <SkipBack fill="currentColor" />
            </button>

            <button
              onClick={toggle}
              title={playing ? 'مکث' : 'پخش'}
              disabled={!ready}
            >
              {playing ? (
                <Pause fill="currentColor" />
              ) : (
                <Play fill="currentColor" />
              )}
            </button>

            <button title="جمله بعد" onClick={() => skip(1)}>
              <SkipForward fill="currentColor" />
            </button>

            <button
              title="صدا"
              onClick={() => {
                const media = getMedia();
                const nextMuted = !muted;

                if (media) {
                  media.muted = nextMuted;
                } else if (nextMuted) {
                  yt.current?.mute?.();
                } else {
                  yt.current?.unMute?.();
                }

                mute(nextMuted);
              }}
            >
              {muted ? <VolumeX /> : <Volume2 />}
            </button>

            <span>
              {stamp(displayedTime)} <em>/ {stamp(len)}</em>
            </span>

            <i />

            {!directMedia && (
              <select
                aria-label="کیفیت ویدئو"
                title="انتخاب کیفیت ویدئو"
                value={quality}
                onChange={event => changeQuality(event.target.value)}
                disabled={!ready || availableQualities.length === 0}
                style={{
                  background: 'transparent',
                  color: 'inherit',
                  border: '1px solid currentColor',
                  borderRadius: '5px',
                  padding: '4px 5px',
                  maxWidth: '115px',
                  fontSize: '12px',
                  cursor: 'pointer'
                }}
              >
                <option value="default" style={{ color: '#111' }}>
                  Auto
                </option>

                {availableQualities.map(level => (
                  <option key={level} value={level} style={{ color: '#111' }}>
                    {qualityLabels[level] || level}
                  </option>
                ))}
              </select>
            )}

            <button
              className="jump"
              title="۱۰ ثانیه عقب"
              onClick={() => {
                const base =
                  scrubTargetRef.current ??
                  pendingSeekRef.current?.target ??
                  time;
                seek(base - 10);
              }}
            >
              <RotateCcw />
              <small>10</small>
            </button>

            <button
              className="jump"
              title="۱۰ ثانیه جلو"
              onClick={() => {
                const base =
                  scrubTargetRef.current ??
                  pendingSeekRef.current?.target ??
                  time;
                seek(base + 10);
              }}
            >
              <RotateCw />
              <small>10</small>
            </button>

            <button
              title="تمام صفحه"
              aria-label={full ? 'خروج از تمام صفحه' : 'تمام صفحه'}
              onClick={toggleFullscreen}
            >
              {full ? <Minimize /> : <Maximize />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}