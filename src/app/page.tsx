'use client';

import {
  useEffect,
  useRef,
  useState,
  Fragment
} from 'react';

import type {
  CSSProperties,
  ReactNode
} from 'react';

import {get,set,del,entries} from 'idb-keyval';

import {
  AudioLines,History,Settings,Sun,Moon,Upload,ArrowLeft,
  ChevronDown,ChevronRight,ChevronLeft,Search,Bookmark,
  FileText,Repeat2,Volume2,X,Mic,Subtitles,Gauge,
  RotateCcw,Trash2,Play,Languages,LoaderCircle,
  SlidersHorizontal,Check,RefreshCw,ClipboardPaste
} from 'lucide-react';

import Player,{stamp} from './Player';
import type {Media} from './Player';

import {parse} from './captions';
import type {Cue} from './captions';

import ApiKeysSettings from './ApiKeysSettings';

type Lesson={
  id:string;
  title:string;
  rows:Cue[];
  duration:number;
  marks:number[];
  start:number;
  updated:number;
};

// برنامه بدون ویدئو و زیرنویس نمونه شروع می‌شود.
const initialLesson:Lesson={
  id:'',
  title:'',
  rows:[],
  duration:0,
  marks:[],
  start:0,
  updated:0
};

const defaults={
  light:false,
  extra:3,
  offset:0,
  shadowLead:0.35,
  mode:'both',
  english:'Arial',
  persian:'Vazirmatn Variable',
  enSize:24,
  faSize:18,
  enColor:'',
  faColor:'',
  circle:'#ff792d',
  rate:1
};

const toFa=(v:number)=>v.toLocaleString('fa');

function directVideoUrl(input:string){
  try{
    const u=new URL(input.trim());

    if(!['http:','https:'].includes(u.protocol))return '';

    if(/\.(mp4|webm|ogv|ogg)$/i.test(u.pathname)){
      return u.href;
    }

    return '';
  }catch{
    return '';
  }
}

function idOf(input:string){
  const t=input.trim();

  if(/^[\w-]{11}$/.test(t))return t;

  try{
    const u=new URL(/^https?:/.test(t)?t:'https://'+t);

    if(!/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(u.hostname))return '';

    const id=
      u.searchParams.get('v')||
      u.pathname.split('/').filter(Boolean).at(-1)||
      '';

    return /^[\w-]{11}$/.test(id)?id:'';
  }catch{
    return '';
  }
}

const lookup=new Map<string,Promise<string>>();

function translate(text:string){
  if(!lookup.has(text)){
    let email='';

    try{
      email=localStorage.getItem('mymemoryEmail')?.trim()||'';
    }catch{
      email='';
    }

    lookup.set(
      text,
      fetch('/api/translate',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({text,email})
      })
      .then(async r=>{
        const data=await r.json();

        if(!r.ok||!data.fa){
          throw Error(data.error||'ترجمه انجام نشد.');
        }

        return data.fa as string;
      })
      .catch(e=>{
        lookup.delete(text);
        throw e;
      })
    );
  }

  return lookup.get(text)!;
}

function Switch({on}:{on:boolean}){
  return <span className={'switch '+(on?'on':'')}><b/></span>;
}

function Select({
  label,
  value,
  options,
  change,
  children
}:{
  label:string;
  value:string|number;
  options:[string|number,string][];
  change:(v:string)=>void;
  children?:ReactNode
}){
  return (
    <label className="select">
      {children}
      <span>{options.find(([k])=>k===value)?.[1]}</span>
      <ChevronDown size={15}/>
      <select aria-label={label} value={value} onChange={e=>change(e.target.value)}>
        {options.map(([k,v])=><option value={k} key={k}>{v}</option>)}
      </select>
    </label>
  );
}

const modes:[string,string][]=[
  ['both','دو زبانه'],
  ['en','انگلیسی'],
  ['fa','فارسی'],
  ['off','خاموش']
];

export default function Home(){

  const [lesson,update]=useState(initialLesson),
  [time,clock]=useState(0),
  [pref,config]=useState(defaults),
  [loaded,ready]=useState(false),
  [url,input]=useState(''),
  [status,notice]=useState(''),
  [busy,loading]=useState(false),
  [modal,open]=useState(''),
  [raw,paste]=useState(''),
  [error,warn]=useState(''),
  [history,list]=useState<Lesson[]>([]),
  [search,find]=useState(false),
  [filter,query]=useState(''),
  [only,starred]=useState(false),
  [auto,follow]=useState(true),
  [shadow,practice]=useState(false),
  [turn,count]=useState(0),
  [repeat,loops]=useState(1),
  [word,meaning]=useState(''),
  [fa,define]=useState(''),
  [translationErrors,setTranslationErrors]=useState<Record<number,string>>({}),
  [retry,retryNow]=useState(0),
  [storageErr,storeErr]=useState(false),
  [version,bump]=useState(0);

  const media=useRef<Media>(null),
  active=useRef<HTMLDivElement>(null),
  scroll=useRef<HTMLDivElement>(null),
  last=useRef(0),
  remaining=useRef(0),
  until=useRef(0),
  token=useRef(0),
  latest=useRef(lesson),
  focusedWord=useRef(''),
  shadowCueIndex=useRef(-1),
  repeatCueIndex=useRef(-1),
  repeatCompletedCueIndex=useRef(-1),

  // قفل همگام‌سازی پس از seek؛ برای تکرار و شدوئینگ
  shadowTransition=useRef(false),
  shadowFromTime=useRef<number|null>(null),
  shadowTarget=useRef<number|null>(null);

  latest.current=lesson;

  // ----------------------------------------
  // ذخیره آخرین نسخه درس در IndexedDB
  // ----------------------------------------

  function save(){
    const current=latest.current;

    // در شروع برنامه درس خالی ذخیره نمی‌شود.
    if(!current?.id)return;

    const snapshot:Lesson={
      ...current,
      updated:Date.now()
    };

    set(current.id,snapshot).catch(()=>{
      storeErr(true);
    });
  }

  const {rows,id,marks}=lesson,
  now=time-pref.offset;

  const index=rows.findLastIndex(r=>r.s<=now+.001),
  idx=Math.max(0,index),
  current=rows[idx];

  const english=pref.mode==='both'||pref.mode==='en';
  const persian=pref.mode==='both'||pref.mode==='fa';

  const failed=Object.keys(translationErrors).length>0;

  function settings(p:Partial<typeof defaults>){
    config(d=>({...d,...p}));
  }

  function clearTransition(){
    shadowTransition.current=false;
    shadowFromTime.current=null;
    shadowTarget.current=null;
  }

  function pasteVideoLink(){
    try{
      if(!navigator.clipboard?.readText){
        throw new Error('clipboard unavailable');
      }

      navigator.clipboard.readText().then(text=>{
        if(!text.trim()){
          notice('حافظهٔ کپی خالی است.');
          return;
        }

        input(text.trim());
        notice('لینک وارد شد. برای بارگذاری روی دکمه بارگذاری ویدیو بزنید.');
      }).catch(()=>{
        notice('دسترسی به حافظه کپی ممکن نیست. از کلیدهای Ctrl+V استفاده کنید.');
      });
    }catch{
      notice('دسترسی به حافظه کپی ممکن نیست. از کلیدهای Ctrl+V استفاده کنید.');
    }
  }

  function clearVideoLink(){
    input('');
    notice('');
  }

  // ----------------------------------------
  // بارگذاری تنظیمات و آماده‌سازی صفحه
  // ----------------------------------------

  useEffect(()=>{
    try{
      config({
        ...defaults,
        ...JSON.parse(localStorage.getItem('prefs')||'{}')
      });
    }catch{}

    // دیگر درس demo یا فایل demo.json بارگذاری نمی‌شود.
    ready(true);

    const t=setInterval(save,4000);

    window.addEventListener('pagehide',save);

    return ()=>{
      clearInterval(t);
      window.removeEventListener('pagehide',save);
    };
  },[]);

  useEffect(()=>{
    if(loaded){
      try{
        localStorage.setItem('prefs',JSON.stringify(pref));
      }catch{
        storeErr(true);
      }
    }
  },[pref,loaded]);

  useEffect(()=>{
    if(loaded)save();
  },[lesson,loaded]);

  // ----------------------------------------
  // دنبال کردن خودکار زیرنویس
  // ----------------------------------------

  useEffect(()=>{
    if(!auto||!active.current||!scroll.current)return;

    const el=active.current,
    area=scroll.current;

    area.scrollTo({
      top:el.offsetTop-(area.clientHeight-el.clientHeight)*.44,
      behavior:'smooth'
    });
  },[idx,id,auto,filter,only,pref.mode,rows.length]);

  // ----------------------------------------
  // ترجمه جمله‌ها
  // ----------------------------------------

  useEffect(()=>{
    let stop=false;

    if(!rows.length)return;

    const missing=[...rows.keys()]
      .filter(i=>rows[i].en?.trim()&&!rows[i].fa?.trim())
      .sort((a,b)=>Math.abs(a-idx)-Math.abs(b-idx));

    if(!missing.length)return;

    (async()=>{
      for(const i of missing){
        if(stop)break;

        const text=rows[i]?.en?.trim();

        if(!text)continue;

        try{
          const translated=await translate(text);

          if(stop)break;

          update(l=>{
            if(l.id!==id)return l;

            return {
              ...l,
              rows:l.rows.map((r,j)=>
                j===i
                  ?{...r,fa:translated}
                  :r
              )
            };
          });

          setTranslationErrors(previous=>{
            if(!(i in previous))return previous;

            const next={...previous};
            delete next[i];
            return next;
          });

        }catch(e){
          if(stop)break;

          setTranslationErrors(previous=>({
            ...previous,
            [i]:e instanceof Error
              ?e.message
              :'ترجمه این جمله انجام نشد.'
          }));
        }
      }
    })();

    return ()=>{
      stop=true;
    };
  },[id,rows.length,retry,version]);

  function retryTranslations(){
    setTranslationErrors({});
    retryNow(n=>n+1);
    notice('تلاش دوباره برای ترجمه جمله‌های ناموفق آغاز شد.');
  }

  // ----------------------------------------
  // لغو شدوئینگ و جابه‌جایی زمان‌بندی‌شده
  // ----------------------------------------

  function cancel(){
    until.current=0;
    shadowCueIndex.current=-1;
    remaining.current=0;
    repeatCueIndex.current=-1;
    repeatCompletedCueIndex.current=-1;
    clearTransition();
    count(0);
  }

  // ----------------------------------------
  // جابه‌جایی دستی بین جمله‌ها
  // ----------------------------------------

  function seek(i:number){
    if(!rows[i])return;

    cancel();
    remaining.current=0;
    repeatCueIndex.current=-1;
    repeatCompletedCueIndex.current=-1;

    const t=Math.max(0,rows[i].s+pref.offset);

    last.current=t;
    clock(t);

    media.current?.seek(t);
  }

  // ----------------------------------------
  // همگام‌سازی پخش و شدوئینگ
  // ----------------------------------------

  function tick(t:number,playing:boolean){

    // هنگام جابه‌جایی به جمله بعدی، زمان قبلی پلیر
    // نباید زمان جدید را بازنویسی کند.
    if(shadowTransition.current){
      const target=shadowTarget.current;

      if(target===null){
        clearTransition();
        return;
      }

      // فقط وقتی زمان پلیر واقعاً به مقصد نزدیک شده قفل را باز می‌کنیم.
      // این شرط مانع می‌شود زمان قدیمی پلیر، مخصوصاً در جمله‌های کوتاه،
      // به‌اشتباه به‌عنوان پایان seek شناخته شود.
      const previousTime=shadowFromTime.current;
      const distance=Math.abs(t-target);
      const previousDistance=previousTime===null
        ?Infinity
        :Math.abs(previousTime-target);
      const movedTowardTarget=
        previousTime===null||
        previousDistance<.08||
        distance<previousDistance-.08;

      if(distance>.45||!movedTowardTarget){
        return;
      }

      // پلیر به ابتدای جمله بعدی رسیده است.
      clearTransition();

      last.current=target;
      clock(target);

      // ادامه پخش خودکار پس از اولین کلیک کاربر
      media.current?.play();

      return;
    }

    const before=last.current-pref.offset;
    const after=t-pref.offset;

    // شمارش معکوس فعال است.
    if(until.current){
      const seconds=(until.current-Date.now())/1000;

      if(seconds>0){
        count(seconds);
        return;
      }

      // شمارش معکوس تمام شده است.
      until.current=0;
      count(0);

      const finishedIndex=shadowCueIndex.current;
      shadowCueIndex.current=-1;
      remaining.current=0;

      const next=rows[finishedIndex+1];

      // اگر جمله بعدی وجود ندارد، پخش متوقف می‌ماند.
      if(!next){
        last.current=t;
        clock(t);
        return;
      }

      const nextStart=Math.max(
        0,
        next.s+pref.offset
      );

      // شروع مرحله جابه‌جایی خودکار
      shadowTransition.current=true;
      shadowFromTime.current=t;
      shadowTarget.current=nextStart;

      last.current=nextStart;
      clock(nextStart);

      // جست‌وجوی داخلی نباید شمارش و شماره جمله را پاک کند.
      media.current?.seek(nextStart,false,true);

      // پخش پس از رسیدن واقعی به زمان مقصد انجام می‌شود.
      return;
    }

    last.current=t;
    clock(t);

    if(!playing||after<=before||(!shadow&&repeat===1))return;

    const cueIndex=rows.findLastIndex(c=>c.s<=before+.001);
    const r=rows[cueIndex];

    if(!r||before>=r.e)return;

    // شمارنده هر جمله مستقل است؛ با ورود به جمله تازه از صفر شروع می‌شود.
    if(repeatCueIndex.current!==cueIndex){
      repeatCueIndex.current=cueIndex;
      repeatCompletedCueIndex.current=-1;
      remaining.current=0;
    }

    // تکرار جمله قبل از شروع شمارش شدوئینگ
    // پس از آخرین دور، همان جمله دوباره وارد چرخه تکرار نمی‌شود.
    if(
      repeatCompletedCueIndex.current!==cueIndex&&
      remaining.current<repeat-1
    ){
      if(after<r.e)return;

      remaining.current++;

      const start=Math.max(0,r.s+pref.offset);

      // بعد از seek، زمان قدیمی پلیر نباید تکرار دیگری را فعال کند.
      shadowTransition.current=true;
      shadowFromTime.current=t;
      shadowTarget.current=start;
      last.current=start;
      clock(start);

      // ادامه پخش پس از رسیدن واقعی پلیر به ابتدای همین جمله
      media.current?.seek(start,true,true);
      return;
    }

    if(repeatCompletedCueIndex.current!==cueIndex){
      remaining.current=0;
      repeatCompletedCueIndex.current=cueIndex;
    }

    if(shadow){

      if(cueIndex<0||cueIndex>=rows.length-1){
        return;
      }

      // توقف کمی زودتر از انتهای جمله
      const cueDuration=Math.max(.05,r.e-r.s);

      const stopLead=Math.min(
        cueDuration*.25,
        pref.shadowLead*pref.rate
      );

      const stopAt=Math.max(
        r.s,
        r.e-stopLead
      );

      if(after<stopAt){
        return;
      }

      // ثبت شماره جمله برای رفتن به جمله بعدی
      shadowCueIndex.current=cueIndex;

      const pauseAt=stopAt+pref.offset;

      media.current?.pause();
      media.current?.seek(pauseAt,false,true);

      last.current=pauseAt;
      clock(pauseAt);

      const duration=Math.max(
        .5,
        (r.e-r.s)/pref.rate+pref.extra
      );

      until.current=Date.now()+duration*1000;
      count(duration);
    }
  }

  // ----------------------------------------
  // مدیریت پنجره‌ها
  // ----------------------------------------

  function close(){
    open('');
    warn('');
    focusedWord.current='';
  }

  function dialog(name:string){
    open(name);
    warn('');

    if(name==='تاریخچه'){
      save();

      entries<string,Lesson>()
        .then(v=>
          list(
            v
              .map(e=>e[1])
              .filter(l=>Boolean(l.id))
              .sort((a,b)=>b.updated-a.updated)
          )
        )
        .catch(()=>storeErr(true));
    }
  }

  // ----------------------------------------
  // میانبرهای صفحه‌کلید
  // ----------------------------------------

  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.key==='Escape')close();

      if(
        modal||
        /INPUT|SELECT|TEXTAREA|BUTTON/.test(
          (e.target as HTMLElement).tagName
        )
      )return;

      if(e.code==='Space'){
        e.preventDefault();
        media.current?.toggle();
      }

      if(e.key==='ArrowRight')seek(idx+1);
      if(e.key==='ArrowLeft')seek(idx-1);
    }

    document.addEventListener('keydown',key);

    return ()=>document.removeEventListener('keydown',key);
  });

  // ----------------------------------------
  // تغییر ویدئو
  // ----------------------------------------

  function switchTo(l:Lesson){
    token.current++;

    save();
    loading(false);
    cancel();

    remaining.current=0;
    repeatCueIndex.current=-1;
    repeatCompletedCueIndex.current=-1;
    last.current=l.start;
    clock(l.start);

    update(l);
    bump(n=>n+1);

    notice('');
    setTranslationErrors({});
    query('');
    find(false);
    starred(false);
    follow(true);

    input(
      l.id.startsWith('http://')||l.id.startsWith('https://')
        ?l.id
        :'https://youtu.be/'+l.id
    );

    close();
  }

  // ----------------------------------------
  // بارگذاری ویدئو
  // ----------------------------------------

  async function load(force=false){

    const direct=directVideoUrl(url);

    if(direct){
      const cached=await get<Lesson>(direct).catch(()=>null);

      const filename=
        direct.split('/').pop()?.split('?')[0]||'Video';

      const item:Lesson=cached||{
        id:direct,
        title:filename,
        duration:0,
        start:0,
        marks:[],
        rows:[],
        updated:Date.now()
      };

      if(!force||direct!==id){
        switchTo(item);
      }

      if(!item.rows.length){
        notice('ویدئوی مستقیم آماده است. برای پخش، ابتدا زیرنویس زمان‌دار را از بخش افزودن زیرنویس وارد کن.');
      }else{
        notice('');
      }

      return;
    }

    const key=idOf(url);

    if(!key){
      notice('لینک معتبر YouTube یا آدرس مستقیم فایل MP4 و WebM وارد کن.');
      return;
    }

    const cached=await get<Lesson>(key).catch(()=>null);

    const item:Lesson=cached||{
      id:key,
      title:'YouTube · '+key,
      duration:0,
      start:0,
      marks:[],
      rows:[],
      updated:Date.now()
    };

    if(!force||key!==id){
      switchTo(item);
    }

    if(item.rows.length&&!force)return;

    const n=++token.current;

    loading(true);
    notice('در حال دریافت زیرنویس از یوتیوب…');

    try{
      const response=await fetch('/api/captions?id='+key);
      const data=await response.json();

      if(token.current!==n)return;

      if(!response.ok||!data.rows){
        throw Error(
          data.error||'دریافت زیرنویس ناموفق بود.'
        );
      }

      setTranslationErrors({});

      update(l=>({
        ...l,
        ...data,
        marks:[]
      }));

      retryNow(n=>n+1);
      notice('');
    }catch(e){
      if(token.current===n){
        notice(
          e instanceof Error
            ?e.message
            :'ارتباط با سرور برقرار نشد.'
        );
      }
    }finally{
      if(token.current===n)loading(false);
    }
  }

  // ----------------------------------------
  // افزودن زیرنویس
  // ----------------------------------------

  function add(){
    let parsed=parse(raw);

    if(!parsed.length){
      warn('زمان شروع هر جمله لازم است؛ مثل 0:05 Hello');
      return;
    }

    if(rows.length&&parsed.every(r=>!r.en)){
      const faRows=parsed;

      parsed=rows.map(r=>({
        ...r,
        fa:faRows.find(f=>f.s<=r.s+.4&&f.e>r.s)?.fa||r.fa
      }));
    }

    token.current++;
    loading(false);
    setTranslationErrors({});
    cancel();
    remaining.current=0;
    repeatCueIndex.current=-1;
    repeatCompletedCueIndex.current=-1;

    update(l=>({
      ...l,
      rows:parsed,
      marks:[]
    }));

    notice('');
    retryNow(n=>n+1);
    paste('');
    close();
  }

  // ----------------------------------------
  // نمایش معنی کلمه
  // ----------------------------------------

  async function show(text:string){
    text=text.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi,'');

    if(!text)return;

    media.current?.pause();
    cancel();

    meaning(text);
    define('');
    focusedWord.current=text;
    dialog('معنی کلمه');

    try{
      const res=await translate(text);

      if(focusedWord.current===text)define(res);
    }catch{
      define('دریافت معنی ممکن نشد. دوباره تلاش کن.');
    }
  }

  function mark(i:number){
    update(l=>({
      ...l,
      marks:l.marks.includes(i)
        ?l.marks.filter(m=>m!==i)
        :[...l.marks,i]
    }));
  }

  // ----------------------------------------
  // محاسبه کلمه فعال
  // ----------------------------------------

  const parts=current?.en.split(' ')||[],
  weights=parts.map(w=>w.length**.65+1),
  elapsed=current?Math.max(0,now-current.s)/(current.e-current.s):0;

  let rest=elapsed*weights.reduce((a,b)=>a+b,0);

  const wi=current?.times?.length===parts.length
    ?current.times.findLastIndex(n=>n<=now)
    :weights.findIndex(w=>(rest-=w)<0);

  // ----------------------------------------
  // فیلتر زیرنویس‌ها
  // ----------------------------------------

  const selected=rows
    .map((r,i)=>({...r,i}))
    .filter(r=>
      (!only||marks.includes(r.i))&&
      (!search||`${r.en} ${r.fa}`.toLowerCase().includes(filter.toLowerCase()))
    );

  const failedCount=Object.keys(translationErrors).length;

  // ----------------------------------------
  // رابط کاربری
  // ----------------------------------------

  return (
    <main
      className={pref.light?'light':''}
      style={{
        '--en':pref.english,
        '--fa':pref.persian,
        '--es':pref.enSize+'px',
        '--fs':pref.faSize+'px',
        '--ec':pref.enColor||'var(--text)',
        '--fc':pref.faColor||'var(--second)'
      } as CSSProperties}
    >

      <header>
        <div className="wrap nav">
          <div className="brand">
            <span className="logo">
              <AudioLines size={29} strokeWidth={2.7}/>
            </span>

            <strong dir="ltr">
              Echo<span>Lingo</span>
            </strong>
          </div>

          <div className="navs">
            <button onClick={()=>dialog('تاریخچه')}>
              <History/>تاریخچه
            </button>

            <b/>

            <button
              title="تنظیمات"
              onClick={()=>dialog('تنظیمات')}
            >
              <Settings/>
            </button>

            <button
              title={pref.light?'حالت شب':'حالت روز'}
              onClick={()=>settings({light:!pref.light})}
            >
              {pref.light?<Moon/>:<Sun/>}
            </button>
          </div>
        </div>
      </header>

      <div className="wrap content">

        <form
          className="source"
          onSubmit={e=>{
            e.preventDefault();
            load();
          }}
        >
          <div className="field">

            <svg width="27" height="22" viewBox="0 0 28 20">
              <rect width="28" height="20" rx="5.5" fill="#ff3038"/>
              <path fill="white" d="M11 5.4v9.2l8-4.6Z"/>
            </svg>

            <input
              value={url}
              onChange={e=>input(e.target.value)}
              dir="auto"
              placeholder="لینک YouTube یا آدرس مستقیم فایل MP4 / WebM..."
            />

            <button
              type="button"
              title="چسباندن لینک"
              aria-label="چسباندن لینک"
              onClick={pasteVideoLink}
              disabled={busy}
            >
              <ClipboardPaste size={19}/>
            </button>

            {url.trim()!==''&&(
              <button
                type="button"
                title="پاک کردن لینک"
                aria-label="پاک کردن لینک"
                onClick={clearVideoLink}
              >
                <X size={19}/>
              </button>
            )}

            <button className="primary" disabled={busy}>
              {busy
                ?<LoaderCircle className="spin"/>
                :<>بارگذاری ویدیو <ArrowLeft size={18}/></>
              }
            </button>

          </div>

          <button
            type="button"
            className="import"
            onClick={()=>dialog('افزودن زیرنویس')}
          >
            <Upload/>افزودن زیرنویس
          </button>
        </form>

        {(status||failed||storageErr)&&(
          <div className="notice">
            {status}

            {failed&&<>
              <span>
                {' '}ترجمه {toFa(failedCount)} جمله ناموفق بوده است.
              </span>

              <button onClick={retryTranslations}>
                تلاش دوباره برای ترجمه
              </button>
            </>}

            {storageErr&&' ذخیره‌سازی مرورگر در دسترس نیست.'}
          </div>
        )}

        <div className="workspace">

          <section className="lesson">

            <Player
              key={version}
              ref={media}
              id={id}
              start={lesson.start}
              duration={lesson.duration}
              time={time}
              rate={pref.rate}
              tick={tick}
              turn={turn}
              cancel={cancel}
              skip={n=>seek(idx+n)}
              color={pref.circle}
              shadowing={shadow}
            />

            <div className="bar card">

              <button
                className={'shadow '+(shadow?'enabled':'')}
                onClick={()=>{
                  if(shadow){
                    if(
                      until.current||
                      shadowTransition.current
                    ){
                      cancel();
                      media.current?.play();
                    }

                    remaining.current=0;
                    repeatCueIndex.current=-1;
                    repeatCompletedCueIndex.current=-1;
                    practice(false);
                  }else{
                    practice(true);
                  }
                }}
              >
                <Mic/>شدوئینگ<Switch on={shadow}/>
              </button>

              <b/>

              <Select
                label="تکرار جمله"
                value={repeat}
                change={v=>{
                  remaining.current=0;
                  repeatCueIndex.current=-1;
                  repeatCompletedCueIndex.current=-1;
                  loops(+v);
                }}
                options={[[1,'تکرار'],[2,'۲ بار'],[3,'۳ بار'],[5,'۵ بار']]}
              >
                <Repeat2/>
              </Select>

              <b/>

              <Select
                label="سرعت پخش"
                value={pref.rate}
                change={v=>settings({rate:+v})}
                options={[.5,.75,1,1.25,1.5,1.75,2].map(v=>[v,v+'x'])}
              >
                <Gauge/>
              </Select>

              <b/>

              <Select
                label="حالت زیرنویس"
                value={pref.mode}
                change={mode=>settings({mode})}
                options={modes}
              >
                <Subtitles/>
              </Select>

            </div>

            <div className="current card">

              <div className="headline">
                <h3><AudioLines/>جملهٔ جاری</h3>

                <i/>

                <div className="arrows" dir="ltr">
                  <button
                    disabled={idx===0||!rows.length}
                    title="جملهٔ قبل"
                    onClick={()=>seek(idx-1)}
                  >
                    <ChevronLeft/>
                  </button>

                  <button
                    title="تکرار جمله"
                    disabled={!current}
                    onClick={()=>seek(idx)}
                  >
                    <RotateCcw/>
                  </button>

                  <button
                    disabled={!rows.length||idx>=rows.length-1}
                    title="جملهٔ بعد"
                    onClick={()=>seek(idx+1)}
                  >
                    <ChevronRight/>
                  </button>
                </div>
              </div>

              {pref.mode==='off'
                ?<button
                  className="empty"
                  onClick={()=>settings({mode:'both'})}
                >
                  نمایش زیرنویس
                </button>
                :current
                  ?<div className="spoken">
                    {english&&(
                      <div dir="ltr" className="en">
                        {parts.map((w,i)=>(
                          <Fragment key={i}>
                            {i>0?' ':''}

                            <button
                              onClick={()=>show(w)}
                              className={
                                i===wi&&index>=0
                                  ?'saying'
                                  :''
                              }
                            >
                              {w}
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    )}

                    {persian&&(
                      <div className="fa">
                        {current.fa||(
                          translationErrors[idx]
                            ?'ترجمه این جمله ناموفق بود'
                            :'در حال ترجمه…'
                        )}
                      </div>
                    )}
                  </div>
                  :<button
                    className="empty"
                    onClick={()=>dialog('افزودن زیرنویس')}
                  >
                    {id
                      ?'افزودن متن زمان‌دار'
                      :'برای نمایش جمله، ابتدا ویدئو و زیرنویس را وارد کن'}
                  </button>
              }

            </div>
          </section>

          <aside className="transcript card">

            <div className="headline">
              <h2><FileText/>متن کامل</h2>

              <small>{toFa(rows.length)} جمله</small>

              <i/>

              <button
                title="جستجو"
                className={search?'accent':''}
                onClick={()=>{
                  find(!search);
                  query('');
                }}
              >
                <Search/>
              </button>

              <button
                title="نشان‌شده‌ها"
                className={only?'accent':''}
                onClick={()=>starred(!only)}
              >
                <Bookmark fill={only?'currentColor':'none'}/>
              </button>
            </div>

            {search&&(
              <input
                className="search"
                autoFocus
                placeholder="جستجو در متن و ترجمه…"
                value={filter}
                onChange={e=>query(e.target.value)}
              />
            )}

            <div className="lines" ref={scroll} dir="ltr">

              {pref.mode==='off'
                ?<button
                  className="empty"
                  onClick={()=>settings({mode:'both'})}
                >
                  نمایش زیرنویس
                </button>
                :!selected.length
                  ?<div className="empty" dir="rtl">
                    {!id
                      ?'بعد از انتخاب ویدئو، زیرنویس آن را وارد یا دریافت کن.'
                      :only
                        ?'جملهٔ نشان‌شده‌ای پیدا نشد'
                        :search
                          ?'جمله‌ای پیدا نشد'
                          :busy
                            ?'در حال دریافت متن…'
                            :<>
                              <button onClick={()=>load(true)}>
                                <RefreshCw/> دریافت دوباره
                              </button>

                              <button onClick={()=>dialog('افزودن زیرنویس')}>
                                <Upload/>افزودن زیرنویس
                              </button>
                            </>
                    }
                  </div>
                  :selected.map(({i,s,en,fa})=>(
                    <div
                      key={i}
                      ref={i===idx?active:null}
                      className={'row '+(i===idx?'active':'')}
                      onClick={()=>seek(i)}
                    >
                      <div className="tag">
                        <time>{stamp(s)}</time>
                        {i===idx&&<AudioLines size={20}/>}
                      </div>

                      <div className="copy">
                        {english&&(
                          <div className="en">
                            {en.split(' ').map((w,j)=>(
                              <span key={j}>
                                <button
                                  onClick={e=>{
                                    e.stopPropagation();
                                    show(w);
                                  }}
                                >
                                  {w}
                                </button>

                                {' '}
                              </span>
                            ))}
                          </div>
                        )}

                        {persian&&(
                          <div className="fa" dir="rtl">
                            {fa||(
                              translationErrors[i]
                                ?'ترجمه ناموفق بود؛ از دکمه تلاش دوباره استفاده کن.'
                                :'در حال ترجمه…'
                            )}
                          </div>
                        )}
                      </div>

                      <button
                        className={'save '+(marks.includes(i)?'saved':'')}
                        title="نشان کردن"
                        onClick={e=>{
                          e.stopPropagation();
                          mark(i);
                        }}
                      >
                        <Bookmark
                          size={16}
                          fill={
                            marks.includes(i)
                              ?'currentColor'
                              :'none'
                          }
                        />
                      </button>
                    </div>
                  ))
              }

            </div>

            <footer>
              <button onClick={()=>follow(!auto)}>
                <Switch on={auto}/>دنبال کردن خودکار
              </button>

              <i/>

              <span>
                جملهٔ {toFa(current?idx+1:0)} از {toFa(rows.length)}
              </span>
            </footer>

          </aside>
        </div>
      </div>

      {modal&&(
        <div
          className="back"
          onMouseDown={e=>{
            if(e.currentTarget===e.target)close();
          }}
        >
          <section
            className="modal card"
            role="dialog"
            aria-label={modal}
          >

            <div className="headline">
              <h2>{modal}</h2>

              <i/>

              <button title="بستن" onClick={close}>
                <X/>
              </button>
            </div>

            <div className="inside">

              {modal==='تنظیمات'&&(
                <div
                  style={{
                    display:'grid',
                    gap:16,
                    paddingBottom:8
                  }}
                >

                  {/* تنظیمات پخش و شدوئینگ */}
                  <section
                    style={{
                      padding:18,
                      borderRadius:16,
                      border:'1px solid var(--border, rgba(128,128,128,.22))',
                      background:'var(--settings-surface, rgba(128,128,128,.055))',
                      display:'grid',
                      gap:15
                    }}
                  >
                    <div
                      style={{
                        display:'flex',
                        alignItems:'center',
                        gap:12
                      }}
                    >
                      <span
                        style={{
                          width:42,
                          height:42,
                          flexShrink:0,
                          display:'grid',
                          placeItems:'center',
                          borderRadius:13,
                          background:'rgba(255,121,45,.13)',
                          color:'#ff792d'
                        }}
                      >
                        <Mic size={21}/>
                      </span>

                      <div>
                        <h3
                          style={{
                            margin:0,
                            fontSize:16,
                            fontWeight:700
                          }}
                        >
                          پخش و شدوئینگ
                        </h3>

                        <p
                          style={{
                            margin:'5px 0 0',
                            fontSize:12,
                            opacity:.7,
                            lineHeight:1.8
                          }}
                        >
                          تنظیم مکث، زمان‌بندی و هماهنگی پخش با زیرنویس
                        </p>
                      </div>
                    </div>

                    <label
                      style={{
                        display:'grid',
                        gap:9
                      }}
                    >
                      <span style={{fontWeight:600,fontSize:13}}>
                        مکث بیشتر از طول جمله
                      </span>

                      <div
                        style={{
                          display:'flex',
                          alignItems:'center',
                          gap:12
                        }}
                      >
                        <input
                          type="range"
                          min={0}
                          max={15}
                          step={1}
                          value={pref.extra}
                          onChange={e=>settings({extra:+e.target.value})}
                          style={{
                            flex:1,
                            minWidth:0,
                            accentColor:'#ff792d'
                          }}
                        />

                        <strong
                          style={{
                            minWidth:76,
                            textAlign:'center',
                            padding:'7px 9px',
                            borderRadius:9,
                            background:'rgba(128,128,128,.12)',
                            fontSize:12
                          }}
                        >
                          {toFa(pref.extra)} ثانیه
                        </strong>
                      </div>
                    </label>

                    <label
                      style={{
                        display:'grid',
                        gap:9
                      }}
                    >
                      <span style={{fontWeight:600,fontSize:13}}>
                        توقف زودتر پیش از پایان جمله
                      </span>

                      <div
                        style={{
                          display:'flex',
                          alignItems:'center',
                          gap:12
                        }}
                      >
                        <input
                          type="range"
                          min={0.1}
                          max={0.8}
                          step={0.05}
                          value={pref.shadowLead}
                          onChange={e=>settings({shadowLead:+e.target.value})}
                          style={{
                            flex:1,
                            minWidth:0,
                            accentColor:'#ff792d'
                          }}
                        />

                        <strong
                          style={{
                            minWidth:76,
                            textAlign:'center',
                            padding:'7px 9px',
                            borderRadius:9,
                            background:'rgba(128,128,128,.12)',
                            fontSize:12
                          }}
                        >
                          {toFa(pref.shadowLead)} ثانیه
                        </strong>
                      </div>

                      <small
                        style={{
                          opacity:.65,
                          lineHeight:1.8
                        }}
                      >
                        مقدار بیشتر، پخش را زودتر متوقف می‌کند تا کلمه‌ای از جمله بعدی شنیده نشود.
                      </small>
                    </label>

                    <label
                      style={{
                        display:'grid',
                        gap:8
                      }}
                    >
                      <span style={{fontWeight:600,fontSize:13}}>
                        تأخیر زیرنویس (ثانیه)
                      </span>

                      <input
                        type="number"
                        dir="ltr"
                        step="0.1"
                        value={pref.offset}
                        onChange={e=>settings({offset:+e.target.value})}
                        style={{
                          width:'100%',
                          boxSizing:'border-box',
                          padding:'10px 12px',
                          borderRadius:9,
                          border:'1px solid var(--border, rgba(128,128,128,.25))',
                          background:'var(--input-bg, transparent)',
                          color:'inherit',
                          fontSize:14
                        }}
                      />
                    </label>
                  </section>

                  {/* ظاهر زیرنویس */}
                  <section
                    style={{
                      padding:18,
                      borderRadius:16,
                      border:'1px solid var(--border, rgba(128,128,128,.22))',
                      background:'var(--settings-surface, rgba(128,128,128,.055))',
                      display:'grid',
                      gap:15
                    }}
                  >
                    <div
                      style={{
                        display:'flex',
                        alignItems:'center',
                        gap:12
                      }}
                    >
                      <span
                        style={{
                          width:42,
                          height:42,
                          flexShrink:0,
                          display:'grid',
                          placeItems:'center',
                          borderRadius:13,
                          background:'rgba(90,145,230,.13)',
                          color:'#5991e6'
                        }}
                      >
                        <Languages size={21}/>
                      </span>

                      <div>
                        <h3
                          style={{
                            margin:0,
                            fontSize:16,
                            fontWeight:700
                          }}
                        >
                          ظاهر زیرنویس
                        </h3>

                        <p
                          style={{
                            margin:'5px 0 0',
                            fontSize:12,
                            opacity:.7,
                            lineHeight:1.8
                          }}
                        >
                          فونت، اندازه و رنگ متن انگلیسی و فارسی
                        </p>
                      </div>
                    </div>

                    <div
                      style={{
                        display:'grid',
                        gridTemplateColumns:'repeat(auto-fit,minmax(210px,1fr))',
                        gap:12
                      }}
                    >
                      {(['en','fa'] as const).map(k=>{
                        const en=k==='en';

                        return (
                          <div
                            key={k}
                            style={{
                              padding:14,
                              borderRadius:12,
                              border:'1px solid var(--border, rgba(128,128,128,.18))',
                              background:'rgba(128,128,128,.035)',
                              display:'grid',
                              gap:13
                            }}
                          >
                            <h4
                              style={{
                                margin:0,
                                fontSize:14,
                                fontWeight:700
                              }}
                            >
                              {en?'زیرنویس انگلیسی':'زیرنویس فارسی'}
                            </h4>

                            <label
                              style={{
                                display:'grid',
                                gap:7
                              }}
                            >
                              <span style={{fontSize:12,opacity:.75}}>
                                فونت
                              </span>

                              <select
                                value={en?pref.english:pref.persian}
                                onChange={e=>settings({
                                  [en?'english':'persian']:e.target.value
                                })}
                                style={{
                                  width:'100%',
                                  padding:'9px 10px',
                                  borderRadius:9,
                                  border:'1px solid var(--border, rgba(128,128,128,.25))',
                                  background:'var(--input-bg, transparent)',
                                  color:'inherit'
                                }}
                              >
                                {(en
                                  ?['Arial','Georgia','Verdana','monospace']
                                  :['Vazirmatn Variable','Tahoma','Arial','serif']
                                ).map(v=>(
                                  <option key={v} value={v}>
                                    {v.startsWith('Vazir')?'وزیرمتن':v}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label
                              style={{
                                display:'grid',
                                gap:7
                              }}
                            >
                              <span
                                style={{
                                  display:'flex',
                                  justifyContent:'space-between',
                                  fontSize:12
                                }}
                              >
                                <span>اندازه متن</span>
                                <strong>{toFa(pref[`${k}Size`])}</strong>
                              </span>

                              <input
                                type="range"
                                min={14}
                                max={34}
                                value={pref[`${k}Size`]}
                                onChange={e=>settings({[k+'Size']:+e.target.value})}
                                style={{
                                  width:'100%',
                                  accentColor:'#ff792d'
                                }}
                              />
                            </label>

                            <label
                              style={{
                                display:'flex',
                                alignItems:'center',
                                justifyContent:'space-between',
                                gap:10,
                                fontSize:12
                              }}
                            >
                              <span>رنگ متن</span>

                              <input
                                type="color"
                                value={pref[`${k}Color`]||(pref.light?'#191919':'#eeeeee')}
                                onChange={e=>settings({[k+'Color']:e.target.value})}
                                style={{
                                  width:42,
                                  height:32,
                                  padding:2,
                                  borderRadius:8,
                                  border:'1px solid var(--border, rgba(128,128,128,.25))',
                                  background:'transparent',
                                  cursor:'pointer'
                                }}
                              />
                            </label>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* سرویس‌های زیرنویس و ترجمه */}
                  <ApiKeysSettings/>

                  {/* دکمه‌های پایانی */}
                  <div
                    style={{
                      display:'flex',
                      flexWrap:'wrap',
                      gap:10,
                      justifyContent:'space-between',
                      alignItems:'center',
                      paddingTop:2
                    }}
                  >
                    <button
                      className="sub"
                      onClick={()=>config(defaults)}
                      style={{
                        borderRadius:10,
                        padding:'10px 15px'
                      }}
                    >
                      <RotateCcw size={16}/>
                      بازنشانی تنظیمات
                    </button>

                    <button
                      className="primary"
                      onClick={close}
                      style={{
                        borderRadius:10,
                        padding:'10px 18px',
                        display:'flex',
                        alignItems:'center',
                        gap:8
                      }}
                    >
                      <Check size={17}/>
                      ذخیره و انجام شد
                    </button>
                  </div>

                </div>
              )}

              {modal==='افزودن زیرنویس'&&<>
                <p>
                  برای ویدیوی جاری، فایل SRT یا VTT انتخاب کن یا متن زمان‌دار قسمت Show transcript یوتیوب را اینجا بچسبان.
                </p>

                <input
                  type="file"
                  accept=".srt,.vtt,.txt"
                  onChange={async e=>{
                    const f=e.target.files?.[0];
                    if(f)paste(await f.text());
                  }}
                />

                <textarea
                  dir="ltr"
                  placeholder={'0:00\nHello, everyone!\n0:04\nHow are you?'}
                  value={raw}
                  onChange={e=>paste(e.target.value)}
                />

                <p>
                  متن انگلیسی ابتدا برای ترجمه به MyMemory فرستاده می‌شود و در صورت ناموفق‌بودن، از Gemini به‌عنوان روش جایگزین استفاده می‌شود. برای افزودن ترجمهٔ خودت، فایل فارسی هم‌زمان را بعد از متن انگلیسی وارد کن.
                </p>

                {error&&<p className="accent">{error}</p>}

                <button className="primary" onClick={add}>
                  اعمال زیرنویس
                </button>
              </>}

              {modal==='معنی کلمه'&&(
                <div className="meaning">
                  <button onClick={()=>{
                    const v=new SpeechSynthesisUtterance(word);
                    v.lang='en-US';
                    speechSynthesis.speak(v);
                  }}>
                    <Volume2/>{word}
                  </button>

                  <p>{fa||'در حال ترجمه…'}</p>
                </div>
              )}

              {modal==='تاریخچه'&&<>
                <p>
                  ویدیوها و زیرنویس‌ها در همین مرورگر ذخیره می‌شوند.
                </p>

                {history.length===0
                  ?<p className="empty">هنوز ویدئویی در تاریخچه ذخیره نشده است.</p>
                  :history.map(h=>(
                    <div className="history" key={h.id}>
                      <button onClick={()=>switchTo(h)}>
                        <Play size={16}/>

                        <span dir="auto">
                          {h.title}

                          <small>
                            {stamp(h.start)} / {stamp(h.duration)}
                          </small>
                        </span>
                      </button>

                      {h.id!==id&&(
                        <button
                          title="حذف"
                          onClick={()=>{
                            del(h.id);
                            list(history.filter(l=>l.id!==h.id));
                          }}
                        >
                          <Trash2/>
                        </button>
                      )}
                    </div>
                  ))
                }
              </>}

            </div>
          </section>
        </div>
      )}

    </main>
  );
}