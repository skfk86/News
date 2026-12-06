'use strict';
/* مرصاد — تطبيق أخبار */
const BASE = 'https://raw.githubusercontent.com/skfk86/mirsad-cache/main/';
const LOCAL_DATA = 'data/'; // summaries.json يولّده سير عمل GitHub Actions (اختياري)
const COUNTRIES = [
  { id: 'sd', name: 'السودان', flag: '🇸🇩', cur: 'SDG', curName: 'جنيه سوداني', city: 'الخرطوم', lat: 15.5, lon: 32.53 },
  { id: 'eg', name: 'مصر', flag: '🇪🇬', cur: 'EGP', curName: 'جنيه مصري', city: 'القاهرة', lat: 30.04, lon: 31.24 },
  { id: 'sa', name: 'السعودية', flag: '🇸🇦', cur: 'SAR', curName: 'ريال', city: 'الرياض', lat: 24.71, lon: 46.68 },
];
const CATS = [['general', 'الأبرز'], ['business', 'اقتصاد'], ['sports', 'رياضة'], ['technology', 'تقنية'], ['health', 'صحة'], ['science', 'علوم'], ['entertainment', 'فن ومنوعات']];
const PAGE = 12;

const $ = s => document.querySelector(s);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const state = {
  country: store.get('country', 'sd'), cat: 'general', view: 'home', q: '',
  items: [], saved: store.get('saved', []), topics: store.get('topics', []),
  prefs: store.get('prefs', { cat: {}, src: {}, word: {} }), font: store.get('font', 1),
  summaries: {}, reqId: 0, shown: [], rendered: 0, seenTopic: store.get('seenTopic', []),
};

/* ---------- أدوات ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
const rtf = new Intl.RelativeTimeFormat('ar', { numeric: 'auto' });
function ago(iso) {
  const t = Date.parse(iso); if (!t) return '';
  const s = (t - Date.now()) / 1000;
  for (const [u, n] of [['year', 31536e3], ['month', 2592e3], ['day', 864e2], ['hour', 3600], ['minute', 60]]) if (Math.abs(s) >= n) return rtf.format(Math.round(s / n), u);
  return 'الآن';
}
const nf = new Intl.NumberFormat('ar', { maximumFractionDigits: 2 });
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2200); }
function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
const country = () => COUNTRIES.find(c => c.id === state.country) || COUNTRIES[0];

/* ---------- معالجة النص العربي ودمج الأخبار المتشابهة ---------- */
const STOP = new Set('في من على إلى الى عن مع أن ان هذا هذه التي الذي بعد قبل خلال حول بين كما وقد قد لا ما هو هي كان تم عام اليوم يوم أو او ثم حتى عند منذ لدى ضد عبر أي كل'.split(' '));
function norm(s) {
  return String(s || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').toLowerCase();
}
function tokens(s) { return norm(s).split(/\s+/).map(w => w.replace(/^(وال|بال|فال|كال|لل|ال)/, '')).filter(w => w.length > 2 && !STOP.has(w)); }
function similar(a, b) {
  const A = new Set(a), B = new Set(b); if (!A.size || !B.size) return 0;
  let i = 0; for (const x of A) if (B.has(x)) i++;
  return i / Math.min(A.size, B.size);
}
/** يدمج الأخبار التي تتناول الحدث نفسه من مصادر مختلفة */
function cluster(list) {
  const out = [];
  for (const a of list) {
    a._tok = a._tok || tokens(a.title);
    const host = out.find(c => similar(c._tok, a._tok) >= 0.6);
    if (host) { if (!host.related.some(r => r.source?.name === a.source?.name) && host.source?.name !== a.source?.name) host.related.push(a); if (!host.urlToImage && a.urlToImage) host.urlToImage = a.urlToImage; }
    else out.push(Object.assign(a, { related: [] }));
  }
  return out;
}
function clean(arr) {
  const seen = new Set();
  return (arr || []).filter(a => a && a.title && safeUrl(a.url) && !seen.has(a.url) && seen.add(a.url))
    .map(a => ({ title: a.title, description: a.description || '', url: a.url, urlToImage: a.urlToImage || '', publishedAt: a.publishedAt, source: { name: a.source?.name || '' }, content: a.content || '' }));
}
const byDate = (a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0);

/* ---------- البيانات ---------- */
const memo = new Map();
async function getFeed(c, cat) {
  const key = `${c}-${cat}`, hit = memo.get(key);
  if (hit && Date.now() - hit.t < 3e5) return hit.d;
  const r = await fetch(`${BASE}news-${key}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(r.status);
  const d = clean((await r.json()).articles).map(a => Object.assign(a, { _cat: cat }));
  memo.set(key, { t: Date.now(), d }); return d;
}
async function loadSummaries() {
  try { const r = await fetch(LOCAL_DATA + 'summaries.json', { cache: 'no-cache' }); if (r.ok) state.summaries = await r.json(); } catch {}
}

/* ---------- التخصيص (لك) ---------- */
function learn(a) {
  const p = state.prefs, bump = (o, k, n = 1) => { if (k) o[k] = Math.min(50, (o[k] || 0) + n); };
  bump(p.cat, a._cat, 2); bump(p.src, a.source?.name);
  for (const w of (a._tok || tokens(a.title)).slice(0, 6)) bump(p.word, w);
  // حد أقصى لحجم قاموس الكلمات
  const words = Object.entries(p.word).sort((x, y) => y[1] - x[1]).slice(0, 200); p.word = Object.fromEntries(words);
  store.set('prefs', p);
}
function score(a) {
  const p = state.prefs, hrs = (Date.now() - (Date.parse(a.publishedAt) || 0)) / 36e5;
  let s = 10 / (1 + hrs / 6) + (p.cat[a._cat] || 0) * 0.6 + (p.src[a.source?.name] || 0) * 0.4 + a.related.length * 1.5;
  for (const w of a._tok || []) s += (p.word[w] || 0) * 0.3;
  return s;
}
function topCats(n) {
  return Object.entries(state.prefs.cat).sort((a, b) => b[1] - a[1]).map(x => x[0]).filter(c => c !== 'general').slice(0, n);
}

/* ---------- المظهر ---------- */
function applyTheme(t) { document.documentElement.dataset.theme = t; document.querySelector('meta[name=theme-color]').content = t === 'light' ? '#f5f6f8' : '#0b0d12'; }
applyTheme(store.get('theme', matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
$('#themeBtn').onclick = () => { const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'; applyTheme(t); store.set('theme', t); };
document.documentElement.style.setProperty('--fs', state.font);

/* ---------- شريط المعلومات الحية ---------- */
const WMO = c => c === 0 ? '☀️' : c <= 3 ? '⛅' : c <= 48 ? '🌫️' : c <= 67 ? '🌧️' : c <= 77 ? '❄️' : c <= 82 ? '🌦️' : '⛈️';
let rates = null;
async function ticker() {
  const c = country(), el = $('#ticker');
  try {
    const [rr, ww] = await Promise.allSettled([
      rates ? Promise.resolve(rates) : fetch('https://open.er-api.com/v6/latest/USD').then(r => r.json()).then(j => (rates = j.rates)),
      fetch(`https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&current=temperature_2m,weather_code&timezone=auto`).then(r => r.json()),
    ]);
    const parts = [];
    if (ww.status === 'fulfilled' && ww.value.current) parts.push(`<span>${WMO(ww.value.current.weather_code)} ${c.city} <b>${nf.format(Math.round(ww.value.current.temperature_2m))}°</b></span>`);
    if (rr.status === 'fulfilled' && rr.value) {
      const R = rr.value, pairs = [['USD', 'الدولار', 1], ['EUR', 'اليورو', R.EUR], ['GBP', 'الإسترليني', R.GBP], ['SAR', 'الريال السعودي', R.SAR], ['AED', 'الدرهم', R.AED]].filter(p => p[0] !== c.cur);
      for (const [code, name, v] of pairs) if (v && R[c.cur]) parts.push(`<span>${name} <b>${nf.format(R[c.cur] / v)}</b> ${c.curName}</span>`);
    }
    if (!parts.length) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = `<div class="track">${parts.join('')}${parts.join('')}</div>`;
    el.title = 'أسعار صرف تقريبية (سعر رسمي) وحالة الطقس';
  } catch { el.hidden = true; }
}

/* ---------- التنقل ---------- */
function renderNav() {
  $('#countries').innerHTML = COUNTRIES.map(c => `<button class="chip" role="tab" data-c="${c.id}" aria-selected="${c.id === state.country}">${c.flag} ${c.name}</button>`).join('');
  $('#cats').innerHTML = CATS.map(([c, n]) => `<button class="chip" data-cat="${c}" aria-pressed="${c === state.cat}">${n}</button>`).join('');
  $('#countries').hidden = state.view === 'saved';
  $('#cats').hidden = state.view !== 'home';
  document.querySelectorAll('.tab[data-view]').forEach(t => { const a = t.dataset.view === state.view; t.classList.toggle('active', a); a ? t.setAttribute('aria-current', 'page') : t.removeAttribute('aria-current'); });
}
function setCat(c) { if (c === state.cat) return; state.cat = c; renderNav(); $(`[data-cat=${c}]`)?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); load(); }
$('#countries').onclick = e => { const b = e.target.closest('[data-c]'); if (!b || b.dataset.c === state.country) return; state.country = b.dataset.c; store.set('country', state.country); window.MirsadNative?.resubscribe?.(); renderNav(); ticker(); load(); };
$('#cats').onclick = e => { const b = e.target.closest('[data-cat]'); if (b) setCat(b.dataset.cat); };
document.querySelector('.bottom').onclick = e => {
  const b = e.target.closest('.tab'); if (!b) return;
  if (b.dataset.act === 'stories') return openStories();
  if (b.dataset.view === state.view) { scrollTo({ top: 0, behavior: 'smooth' }); return; }
  state.view = b.dataset.view; renderNav(); load(); scrollTo({ top: 0 });
};
$('#searchBtn').onclick = () => { const s = $('#searchBar'); s.hidden = !s.hidden; if (!s.hidden) $('#q').focus(); else { $('#q').value = ''; state.q = ''; render(); } };
let qt; $('#q').oninput = e => { clearTimeout(qt); qt = setTimeout(() => { state.q = e.target.value.trim(); render(); }, 180); };

/* ---------- التحميل حسب الصفحة ---------- */
function skeleton() { $('#feed').innerHTML = Array.from({ length: 6 }, () => '<div class="skel"></div>').join(''); }
async function load() {
  const id = ++state.reqId, feed = $('#feed'); feed.setAttribute('aria-busy', 'true');
  if (state.view !== 'saved') skeleton();
  try {
    const c = state.country;
    if (state.view === 'home') state.items = cluster((await getFeed(c, state.cat)).sort(byDate));
    else if (state.view === 'foryou') {
      const cats = ['general', ...topCats(3)]; if (cats.length < 3) cats.push('technology', 'sports');
      const all = (await Promise.allSettled([...new Set(cats)].map(k => getFeed(c, k)))).flatMap(r => r.status === 'fulfilled' ? r.value : []);
      state.items = cluster(all.sort(byDate)).sort((a, b) => score(b) - score(a));
    } else if (state.view === 'topics') {
      const all = (await Promise.allSettled(CATS.map(([k]) => getFeed(c, k)))).flatMap(r => r.status === 'fulfilled' ? r.value : []);
      state.items = cluster(all.sort(byDate)).filter(a => matchTopic(a));
      notifyTopics(); $('#topicBadge').hidden = true;
    } else state.items = state.saved.map(a => Object.assign({ related: [] }, a));
    if (id !== state.reqId) return;
    render(); updated();
  } catch {
    if (id !== state.reqId) return; state.items = [];
    feed.innerHTML = `<div class="empty"><b>تعذّر تحميل الأخبار</b>تحقق من اتصالك بالإنترنت ثم أعد المحاولة.<br><button id="retry">إعادة المحاولة</button></div>`;
    $('#retry').onclick = load; $('#updated').textContent = 'غير متصل';
  } finally { if (id === state.reqId) feed.setAttribute('aria-busy', 'false'); }
}
async function updated() { try { const d = await (await fetch(BASE + 'index.json', { cache: 'no-cache' })).json(); $('#updated').textContent = 'آخر تحديث ' + ago(d.updated); } catch { $('#updated').textContent = ''; } }

/* ---------- متابعة المواضيع ---------- */
function matchTopic(a) { const t = norm(a.title + ' ' + a.description); return state.topics.some(k => t.includes(norm(k))); }
function topicsBar() {
  return `<div class="topics card-flat"><form id="topicForm"><input id="topicIn" maxlength="30" placeholder="تابع موضوعًا: الهلال، الدولار، الذهب…" aria-label="موضوع جديد"><button>متابعة</button></form>
  <div class="tags">${state.topics.map((t, i) => `<span class="tag">${esc(t)}<button data-rm="${i}" aria-label="إلغاء متابعة ${esc(t)}">×</button></span>`).join('') || '<small>لم تتابع أي موضوع بعد.</small>'}</div>
  ${'Notification' in window && Notification.permission === 'default' && state.topics.length ? '<button class="link" id="notifBtn">🔔 نبّهني عند ظهور أخبار جديدة في مواضيعي</button>' : ''}</div>`;
}
function notifyTopics() {
  const fresh = state.items.filter(a => !state.seenTopic.includes(a.url));
  if (fresh.length && state.seenTopic.length && 'Notification' in window && Notification.permission === 'granted' && document.hidden)
    try { new Notification('مرصاد — جديد في مواضيعك', { body: fresh[0].title, icon: 'icon.svg', tag: 'mirsad-topic' }); } catch {}
  state.seenTopic = state.items.map(a => a.url).slice(0, 300); store.set('seenTopic', state.seenTopic);
}

/* ---------- الموجز اليومي ---------- */
function briefHtml() {
  const s = state.summaries?.briefs?.[state.country];
  const items = s?.points?.length ? s.points : state.items.slice(0, 5).map(a => a.title);
  if (!items.length) return '';
  return `<section class="brief" aria-label="موجز مرصاد"><div class="brief-h"><div><b>موجز مرصاد</b><small>${s ? 'ملخص بالذكاء الاصطناعي' : 'أهم ٥ أخبار الآن'}</small></div>
  <button class="pill" id="briefListen" aria-label="استمع إلى الموجز">▶ استمع</button></div><ol>${items.map(t => `<li>${esc(t)}</li>`).join('')}</ol></section>`;
}

/* ---------- العرض ---------- */
const isSaved = u => state.saved.some(a => a.url === u);
const IC = {
  save: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
  share: '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>',
  img: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>',
};
function imgTag(a, eager) {
  const img = safeUrl(a.urlToImage);
  return img ? `<img src="${esc(img)}" alt="" loading="${eager ? 'eager' : 'lazy'}" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
}
function card(a, i, hero) {
  const t = esc(a.title), meta = `<div class="meta"><span class="src">${esc(a.source.name)}</span><span>${esc(ago(a.publishedAt))}</span>${a.related.length ? `<span class="multi">+${nf.format(a.related.length)} مصادر</span>` : ''}</div>`;
  const actions = `<div class="row"><button data-act="listen" data-i="${i}" aria-label="استمع">${IC.play}</button><button data-act="card" data-i="${i}" aria-label="مشاركة كصورة">${IC.img}</button><button data-act="share" data-i="${i}" aria-label="مشاركة">${IC.share}</button><button data-act="save" data-i="${i}" aria-pressed="${isSaved(a.url)}" aria-label="حفظ">${IC.save}</button></div>`;
  const open = `<button class="hit" data-act="open" data-i="${i}" aria-label="اقرأ: ${t}"></button>`;
  if (hero) return `<article class="card hero"><div class="img"><div class="ph"></div>${imgTag(a, true)}<div class="overlay"><span class="badge">الأبرز الآن</span><h2>${t}</h2>${meta}</div></div>${open}<div class="body">${actions}</div></article>`;
  return `<article class="card"><div class="img"><div class="ph">مرصاد</div>${imgTag(a, i < 3)}</div><div class="body">${meta}<h2>${t}</h2><p>${esc(a.description)}</p>${actions}</div>${open}</article>`;
}
let io;
function render() {
  const feed = $('#feed');
  let list = state.items;
  if (state.q) { const q = norm(state.q); list = list.filter(a => norm(a.title + ' ' + a.description + ' ' + a.source.name).includes(q)); }
  state.shown = list; state.rendered = 0;
  let head = '';
  if (state.view === 'home' && state.cat === 'general' && !state.q) head = briefHtml();
  if (state.view === 'foryou') head = `<div class="view-h"><b>لك</b><small>${Object.keys(state.prefs.cat).length ? 'مرتبة حسب اهتماماتك' : 'اقرأ بعض الأخبار ليتعلّم مرصاد ما يهمّك'}</small></div>`;
  if (state.view === 'topics') head = topicsBar();
  if (!list.length) {
    const msg = state.view === 'saved' && !state.q ? '<b>لا توجد محفوظات بعد</b>اضغط على أيقونة الحفظ في أي خبر للرجوع إليه لاحقًا.'
      : state.view === 'topics' && !state.topics.length ? '<b>تابع ما يهمّك</b>أضف كلمة مثل اسم فريقك أو عملة أو مدينة، وسنجمع لك أخبارها من كل التصنيفات.'
      : '<b>لا توجد نتائج</b>جرّب كلمة بحث أو تصنيفًا آخر.';
    feed.innerHTML = head + `<div class="empty">${msg}</div>`; bindHead(); return;
  }
  feed.innerHTML = head; bindHead(); more();
}
function more() {
  const feed = $('#feed'), from = state.rendered, to = Math.min(state.shown.length, from + PAGE);
  $('#sentinel')?.remove();
  const heroOk = state.view === 'home' && !state.q;
  feed.insertAdjacentHTML('beforeend', state.shown.slice(from, to).map((a, k) => card(a, from + k, heroOk && from + k === 0)).join(''));
  state.rendered = to;
  if (to < state.shown.length) {
    feed.insertAdjacentHTML('beforeend', '<div id="sentinel" class="sentinel" aria-hidden="true"></div>');
    io?.disconnect(); io = new IntersectionObserver(e => { if (e[0].isIntersecting) more(); }, { rootMargin: '600px' }); io.observe($('#sentinel'));
  }
}
function bindHead() {
  $('#briefListen')?.addEventListener('click', e => { const t = [...document.querySelectorAll('.brief li')].map(l => l.textContent).join('. '); speak('موجز مرصاد. ' + t, e.currentTarget); });
  $('#topicForm')?.addEventListener('submit', e => { e.preventDefault(); const v = $('#topicIn').value.trim(); if (v && !state.topics.includes(v)) { state.topics.push(v); store.set('topics', state.topics); load(); } });
  $('#notifBtn')?.addEventListener('click', async () => { const p = await Notification.requestPermission(); toast(p === 'granted' ? 'سننبّهك بالجديد' : 'لم يُسمح بالتنبيهات'); render(); });
  document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { state.topics.splice(+b.dataset.rm, 1); store.set('topics', state.topics); load(); });
}
$('#feed').onclick = e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = state.shown[+b.dataset.i]; if (a) act(b.dataset.act, a, b);
};
function act(kind, a, btn) {
  if (kind === 'open') return openReader(a);
  if (kind === 'save') {
    if (isSaved(a.url)) { state.saved = state.saved.filter(x => x.url !== a.url); toast('أُزيل من المحفوظات'); }
    else { const { related, _tok, ...plain } = a; state.saved.unshift(plain); toast('تم الحفظ'); }
    store.set('saved', state.saved);
    document.querySelectorAll(`[data-act=save]`).forEach(x => { const it = state.shown[+x.dataset.i]; if (it) x.setAttribute('aria-pressed', isSaved(it.url)); });
    if (btn?.closest('.reader')) btn.setAttribute('aria-pressed', isSaved(a.url));
    if (state.view === 'saved') load();
  }
  if (kind === 'share') shareLink(a);
  if (kind === 'card') shareCard(a);
  if (kind === 'listen') speak(`${a.title}. ${summaryOf(a)}`, btn);
}
async function shareLink(a) {
  try { if (navigator.share) await navigator.share({ title: a.title, text: a.title + ' — عبر مرصاد', url: a.url }); else { await navigator.clipboard.writeText(a.url); toast('تم نسخ الرابط'); } } catch {}
}
const summaryOf = a => state.summaries?.items?.[hash(a.url)] || a.description;

/* ---------- القارئ داخل التطبيق ---------- */
function openReader(a) {
  learn(a); window.MirsadNative?.onRead?.();
  const sum = state.summaries?.items?.[hash(a.url)];
  const img = safeUrl(a.urlToImage);
  const dlg = $('#reader');
  dlg.innerHTML = `<div class="reader"><header class="r-top"><button class="icon-btn" data-close aria-label="إغلاق">✕</button>
    <div class="r-tools"><button class="icon-btn" data-font="-1" aria-label="تصغير الخط">أ-</button><button class="icon-btn" data-font="1" aria-label="تكبير الخط">أ+</button></div></header>
    <article class="r-body">${img ? `<img class="r-img" src="${esc(img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
    <div class="meta"><span class="src">${esc(a.source.name)}</span><span>${esc(ago(a.publishedAt))}</span></div>
    <h1>${esc(a.title)}</h1>
    ${sum ? `<div class="ai"><b>✦ الخلاصة في ٣٠ ثانية</b><p>${esc(sum)}</p></div>` : ''}
    <p class="r-text">${esc(a.description)}</p>
    ${a.related.length ? `<div class="rel"><b>تناقلته أيضًا</b>${a.related.map(r => `<a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.source.name)} — ${esc(r.title)}</a>`).join('')}</div>` : ''}
    <div class="r-actions"><button class="pill" data-ract="listen">▶ استمع</button><button class="pill" data-ract="card">صورة للمشاركة</button><button class="pill" data-ract="share">مشاركة</button><button class="pill" data-ract="save" aria-pressed="${isSaved(a.url)}">حفظ</button></div>
    <a class="cta" href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener noreferrer">اقرأ الخبر كاملًا في ${esc(a.source.name) || 'المصدر'} ↗</a></article></div>`;
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  dlg.querySelectorAll('[data-font]').forEach(b => b.onclick = () => { state.font = Math.min(1.5, Math.max(0.85, +(state.font + b.dataset.font * 0.1).toFixed(2))); store.set('font', state.font); document.documentElement.style.setProperty('--fs', state.font); });
  dlg.querySelectorAll('[data-ract]').forEach(b => b.onclick = () => act(b.dataset.ract, a, b));
  dlg.showModal(); dlg.scrollTop = 0;
}
$('#reader').addEventListener('close', () => speechSynthesis?.cancel());
$('#reader').addEventListener('click', e => { if (e.target.id === 'reader') e.target.close(); });

/* ---------- الاستماع (تحويل النص إلى كلام) ---------- */
let speakingBtn = null;
function speak(text, btn) {
  if (!('speechSynthesis' in window)) return toast('القراءة الصوتية غير مدعومة في هذا الجهاز');
  const was = speakingBtn === btn && speechSynthesis.speaking;
  speechSynthesis.cancel(); speakingBtn?.classList.remove('playing'); speakingBtn = null;
  if (was) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = 'ar-SA'; u.rate = 1;
  const v = speechSynthesis.getVoices().find(x => x.lang?.startsWith('ar')); if (v) u.voice = v;
  u.onend = u.onerror = () => { btn?.classList.remove('playing'); if (speakingBtn === btn) speakingBtn = null; };
  speakingBtn = btn; btn?.classList.add('playing'); speechSynthesis.speak(u);
}

/* ---------- بطاقة صورة للمشاركة ---------- */
function loadImg(src) {
  return new Promise(res => { if (!src) return res(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.referrerPolicy = 'no-referrer'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; setTimeout(() => res(null), 4000); });
}
function wrap(ctx, text, max) {
  const words = text.split(/\s+/), lines = []; let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > max && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line); return lines;
}
async function makeCard(a) {
  await document.fonts?.ready;
  const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d'); x.direction = 'rtl';
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#1b1f2c'); g.addColorStop(1, '#2b0f1c'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  const img = await loadImg(safeUrl(a.urlToImage));
  if (img) {
    try { const r = Math.max(W / img.width, 700 / img.height); x.drawImage(img, (W - img.width * r) / 2, 0, img.width * r, img.height * r); x.getImageData(0, 0, 1, 1); }
    catch { x.fillStyle = g; x.fillRect(0, 0, W, H); } // صورة بلا CORS: نتجاهلها
    const f = x.createLinearGradient(0, 300, 0, 760); f.addColorStop(0, 'rgba(27,31,44,0)'); f.addColorStop(1, '#1d1a28'); x.fillStyle = f; x.fillRect(0, 0, W, 760);
  } else { const r = x.createRadialGradient(300, 260, 0, 300, 260, 700); r.addColorStop(0, 'rgba(255,77,58,.55)'); r.addColorStop(1, 'rgba(255,77,58,0)'); x.fillStyle = r; x.fillRect(0, 0, W, H); x.globalAlpha = .9; x.drawImage(await loadImg('icon.svg') || cv, 80, 80, 140, 140); x.globalAlpha = 1; }
  x.textAlign = 'right'; x.fillStyle = '#ff4d3a'; x.font = '700 38px "IBM Plex Sans Arabic", sans-serif'; x.fillText(a.source.name || 'مرصاد', W - 80, 820);
  x.fillStyle = '#fff'; x.font = '900 64px "Noto Kufi Arabic", sans-serif';
  const lines = wrap(x, a.title, W - 160).slice(0, 5); lines.forEach((l, i) => x.fillText(l, W - 80, 920 + i * 96));
  x.fillStyle = 'rgba(255,255,255,.12)'; x.fillRect(80, H - 150, W - 160, 2);
  x.fillStyle = '#fff'; x.font = '900 48px "Noto Kufi Arabic", sans-serif'; x.fillText('مرصاد', W - 80, H - 72);
  x.fillStyle = '#aab'; x.font = '400 30px "IBM Plex Sans Arabic", sans-serif'; x.textAlign = 'left'; x.fillText('أخبار لحظة بلحظة', 80, H - 76);
  return new Promise(r => cv.toBlob(r, 'image/png'));
}
async function shareCard(a) {
  toast('جارٍ تجهيز الصورة…');
  const blob = await makeCard(a); if (!blob) return toast('تعذّر إنشاء الصورة');
  const file = new File([blob], 'mirsad.png', { type: 'image/png' });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], text: a.title + '\n' + a.url }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  const u = URL.createObjectURL(blob), l = Object.assign(document.createElement('a'), { href: u, download: 'mirsad.png' }); l.click(); setTimeout(() => URL.revokeObjectURL(u), 3000); toast('تم حفظ الصورة');
}

/* ---------- القصص ---------- */
let story = { i: 0, list: [], timer: 0, start: 0, paused: false, left: 0 };
const STORY_MS = 6000;
async function openStories() {
  let list = state.view === 'home' && state.items.length ? state.items : [];
  if (!list.length) { try { list = cluster((await getFeed(state.country, 'general')).sort(byDate)); } catch { return toast('تعذّر تحميل القصص'); } }
  story.list = list.slice(0, 10); if (!story.list.length) return;
  const d = $('#stories');
  d.innerHTML = `<div class="st"><div class="bars">${story.list.map(() => '<i><b></b></i>').join('')}</div><button class="st-x" aria-label="إغلاق">✕</button><div class="st-slide"></div>
  <button class="st-nav prev" aria-label="السابق"></button><button class="st-nav next" aria-label="التالي"></button></div>`;
  d.querySelector('.st-x').onclick = closeStories;
  d.querySelector('.prev').onclick = () => go(story.i + 1); // RTL: اليسار = التالي
  d.querySelector('.next').onclick = () => go(story.i - 1);
  const st = d.querySelector('.st');
  st.addEventListener('pointerdown', () => { story.paused = true; });
  st.addEventListener('pointerup', () => { story.paused = false; });
  let y0 = 0; st.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; }, { passive: true });
  st.addEventListener('touchend', e => { if (e.changedTouches[0].clientY - y0 > 90) closeStories(); });
  d.showModal(); go(0);
}
function go(i) {
  if (i < 0) i = 0; if (i >= story.list.length) return closeStories();
  story.i = i; story.left = STORY_MS; const a = story.list[i], d = $('#stories');
  d.querySelectorAll('.bars i').forEach((b, k) => b.firstChild.style.width = k < i ? '100%' : '0');
  const img = safeUrl(a.urlToImage);
  d.querySelector('.st-slide').innerHTML = `<div class="st-bg">${img ? `<img src="${esc(img)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</div>
   <div class="st-txt"><span class="src">${esc(a.source.name)} · ${esc(ago(a.publishedAt))}</span><h2>${esc(a.title)}</h2><p>${esc(summaryOf(a))}</p>
   <button class="pill" id="stRead">اقرأ المزيد</button></div>`;
  $('#stRead').onclick = () => { closeStories(); openReader(a); };
  cancelAnimationFrame(story.timer); let last = performance.now();
  const tick = t => {
    if (!story.paused) story.left -= t - last; last = t;
    const bar = d.querySelectorAll('.bars i')[story.i]?.firstChild; if (bar) bar.style.width = `${100 - (story.left / STORY_MS) * 100}%`;
    if (story.left <= 0) return go(story.i + 1);
    story.timer = requestAnimationFrame(tick);
  };
  story.timer = requestAnimationFrame(tick);
}
function closeStories() { cancelAnimationFrame(story.timer); const d = $('#stories'); if (d.open) d.close(); }
$('#stories').addEventListener('close', () => cancelAnimationFrame(story.timer));
document.addEventListener('keydown', e => { if (!$('#stories').open) return; if (e.key === 'ArrowLeft') go(story.i + 1); if (e.key === 'ArrowRight') go(story.i - 1); });

/* ---------- السحب للتحديث والسحب بين التصنيفات ---------- */
(() => {
  let x0 = 0, y0 = 0, pulling = false, dy = 0; const ptr = $('#ptr');
  addEventListener('touchstart', e => { if (document.querySelector('dialog[open]')) return; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; pulling = scrollY <= 0; dy = 0; }, { passive: true });
  addEventListener('touchmove', e => { if (!pulling) return; dy = e.touches[0].clientY - y0; if (dy > 0) { ptr.style.transform = `translate(-50%, ${Math.min(dy, 110) - 50}px) rotate(${dy * 3}deg)`; ptr.style.opacity = Math.min(1, dy / 80); } }, { passive: true });
  addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - x0, ddy = e.changedTouches[0].clientY - y0;
    if (pulling && dy > 80) { memo.clear(); load(); ticker(); toast('تم التحديث'); }
    ptr.style.transform = ''; ptr.style.opacity = 0; pulling = false;
    if (state.view === 'home' && Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(ddy) * 2 && e.target.closest('#feed')) {
      const i = CATS.findIndex(c => c[0] === state.cat), n = i + (dx < 0 ? 1 : -1); // RTL: السحب لليسار = التالي
      if (CATS[n]) setCat(CATS[n][0]);
    }
  });
})();

/* ---------- التشغيل ---------- */
addEventListener('online', () => { toast('عاد الاتصال'); load(); });
let lastLoad = Date.now();
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastLoad > 6e5) { lastLoad = Date.now(); memo.clear(); load(); } });
// فتح خبر من رابط مشاركة أو إشعار: ?view=topics أو #stories
const params = new URLSearchParams(location.search);
if (['home', 'foryou', 'topics', 'saved'].includes(params.get('view'))) state.view = params.get('view');
renderNav(); ticker(); loadSummaries().then(() => { if (state.items.length) render(); }); load();
if (location.hash === '#stories') openStories();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
// فحص دوري للمواضيع المتابَعة حتى خارج صفحة المتابعة
async function checkTopics() {
  if (!state.topics.length) return;
  memo.clear();
  const all = (await Promise.allSettled(CATS.map(([k]) => getFeed(state.country, k)))).flatMap(r => r.status === 'fulfilled' ? r.value : []);
  const hits = cluster(all.sort(byDate)).filter(matchTopic);
  const fresh = hits.filter(a => !state.seenTopic.includes(a.url));
  const badge = $('#topicBadge'); badge.hidden = !fresh.length || state.view === 'topics'; badge.textContent = nf.format(fresh.length);
  if (state.view === 'topics') { state.items = hits; render(); notifyTopics(); }
  else if (fresh.length && state.seenTopic.length && document.hidden && 'Notification' in window && Notification.permission === 'granted')
    try { new Notification('مرصاد — جديد في مواضيعك', { body: fresh[0].title, icon: 'icon.svg', tag: 'mirsad-topic' }); } catch {}
}
setInterval(checkTopics, 10 * 6e4); setTimeout(checkTopics, 4000);
