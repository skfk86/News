'use strict';
const BASE='https://raw.githubusercontent.com/skfk86/mirsad-cache/main/';
const COUNTRIES=[['sd','السودان','🇸🇩'],['eg','مصر','🇪🇬'],['sa','السعودية','🇸🇦']];
const CATS=[['general','الأبرز'],['business','اقتصاد'],['sports','رياضة'],['technology','تقنية'],['health','صحة'],['science','علوم'],['entertainment','فن ومنوعات']];
const $=s=>document.querySelector(s);
const store={get:(k,d)=>{try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},set:(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
const state={country:store.get('country','sd'),cat:'general',view:'home',q:'',articles:[],saved:store.get('saved',[]),reqId:0};

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl=u=>{try{const x=new URL(u);return /^https?:$/.test(x.protocol)?x.href:''}catch{return ''}};
const rtf=new Intl.RelativeTimeFormat('ar',{numeric:'auto'});
function ago(iso){const t=Date.parse(iso);if(!t)return '';const s=(t-Date.now())/1000;
  for(const [u,n] of [['year',31536e3],['month',2592e3],['day',864e2],['hour',3600],['minute',60]])if(Math.abs(s)>=n)return rtf.format(Math.round(s/n),u);return 'الآن'}
function toast(m){const t=$('#toast');t.textContent=m;t.classList.add('show');clearTimeout(t._h);t._h=setTimeout(()=>t.classList.remove('show'),2200)}

// theme
function applyTheme(t){document.documentElement.dataset.theme=t;document.querySelector('meta[name=theme-color]').content=t==='light'?'#f5f6f8':'#0b0d12'}
applyTheme(store.get('theme',matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'));
$('#themeBtn').onclick=()=>{const t=document.documentElement.dataset.theme==='light'?'dark':'light';applyTheme(t);store.set('theme',t)};

// nav
function renderNav(){
  $('#countries').innerHTML=COUNTRIES.map(([c,n,f])=>`<button class="chip" role="tab" data-c="${c}" aria-selected="${c===state.country}">${f} ${n}</button>`).join('');
  $('#cats').innerHTML=CATS.map(([c,n])=>`<button class="chip" data-cat="${c}" aria-pressed="${c===state.cat}">${n}</button>`).join('');
  const hide=state.view!=='home';$('#countries').hidden=hide;$('#cats').hidden=hide;
}
$('#countries').onclick=e=>{const b=e.target.closest('[data-c]');if(!b||b.dataset.c===state.country)return;state.country=b.dataset.c;store.set('country',state.country);renderNav();load()};
$('#cats').onclick=e=>{const b=e.target.closest('[data-cat]');if(!b||b.dataset.cat===state.cat)return;state.cat=b.dataset.cat;renderNav();b.scrollIntoView({inline:'center',block:'nearest',behavior:'smooth'});load()};
document.querySelector('.bottom').onclick=e=>{const b=e.target.closest('.tab');if(!b)return;state.view=b.dataset.view;
  document.querySelectorAll('.tab').forEach(t=>{const a=t===b;t.classList.toggle('active',a);a?t.setAttribute('aria-current','page'):t.removeAttribute('aria-current')});
  renderNav();render();scrollTo({top:0})};
$('#searchBtn').onclick=()=>{const s=$('#searchBar');s.hidden=!s.hidden;if(!s.hidden)$('#q').focus();else{$('#q').value='';state.q='';render()}};
let qt;$('#q').oninput=e=>{clearTimeout(qt);qt=setTimeout(()=>{state.q=e.target.value.trim();render()},180)};

// data
async function load(){
  const id=++state.reqId,feed=$('#feed');feed.setAttribute('aria-busy','true');
  feed.innerHTML=Array.from({length:6},()=>'<div class="skel"></div>').join('');
  try{
    const r=await fetch(`${BASE}news-${state.country}-${state.cat}.json`,{cache:'no-cache'});
    if(!r.ok)throw new Error(r.status);const d=await r.json();if(id!==state.reqId)return;
    const seen=new Set();
    state.articles=(d.articles||[]).filter(a=>a&&a.title&&safeUrl(a.url)&&!seen.has(a.url)&&seen.add(a.url))
      .sort((a,b)=>(Date.parse(b.publishedAt)||0)-(Date.parse(a.publishedAt)||0));
    render();updated();
  }catch(err){if(id!==state.reqId)return;state.articles=[];
    feed.innerHTML=`<div class="empty"><b>تعذّر تحميل الأخبار</b>تحقق من اتصالك بالإنترنت ثم أعد المحاولة.<br><button id="retry">إعادة المحاولة</button></div>`;
    $('#retry').onclick=load;$('#updated').textContent='غير متصل';}
  finally{if(id===state.reqId)feed.setAttribute('aria-busy','false')}
}
async function updated(){try{const r=await fetch(BASE+'index.json',{cache:'no-cache'});const d=await r.json();$('#updated').textContent='آخر تحديث '+ago(d.updated)}catch{$('#updated').textContent=''}}

// render
const isSaved=u=>state.saved.some(a=>a.url===u);
function card(a,i,hero){
  const url=safeUrl(a.url),img=safeUrl(a.urlToImage),src=esc(a.source?.name||''),t=esc(a.title);
  const imgHtml=img?`<img src="${esc(img)}" alt="" loading="${i<2?'eager':'lazy'}" decoding="async" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'ph',textContent:'مرصاد'}))">`:'<div class="ph">مرصاد</div>';
  const actions=`<div class="row"><button data-act="save" data-i="${i}" aria-pressed="${isSaved(url)}" aria-label="حفظ"><svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg></button><button data-act="share" data-i="${i}" aria-label="مشاركة"><svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg></button></div>`;
  const meta=`<div class="meta"><span class="src">${src}</span><span>${esc(ago(a.publishedAt))}</span></div>`;
  if(hero)return `<article class="card hero"><div class="img">${imgHtml}<div class="overlay"><span class="badge">الأبرز الآن</span><h2><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${t}</a></h2>${meta}</div></div><div class="body">${actions}</div></article>`;
  return `<article class="card"><div class="img">${imgHtml}</div><div class="body">${meta}<h2><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${t}</a></h2><p>${esc(a.description||'')}</p>${actions}</div></article>`;
}
let shown=[];
function render(){
  const feed=$('#feed');let list=state.view==='saved'?state.saved:state.articles;
  if(state.q){const q=state.q.toLowerCase();list=list.filter(a=>(a.title+' '+(a.description||'')+' '+(a.source?.name||'')).toLowerCase().includes(q))}
  shown=list;
  if(!list.length){feed.innerHTML=state.view==='saved'&&!state.q?'<div class="empty"><b>لا توجد محفوظات بعد</b>اضغط على أيقونة الحفظ في أي خبر للرجوع إليه لاحقًا.</div>':'<div class="empty"><b>لا توجد نتائج</b>جرّب كلمة بحث أو تصنيفًا آخر.</div>';return}
  feed.innerHTML=list.map((a,i)=>card(a,i,i===0&&state.view==='home'&&!state.q)).join('');
}
$('#feed').onclick=async e=>{const b=e.target.closest('[data-act]');if(!b)return;const a=shown[+b.dataset.i];if(!a)return;
  if(b.dataset.act==='save'){if(isSaved(a.url)){state.saved=state.saved.filter(x=>x.url!==a.url);toast('أُزيل من المحفوظات')}else{state.saved.unshift(a);toast('تم الحفظ')}
    store.set('saved',state.saved);state.view==='saved'?render():b.setAttribute('aria-pressed',isSaved(a.url))}
  else{const data={title:a.title,url:a.url};try{if(navigator.share)await navigator.share(data);else{await navigator.clipboard.writeText(a.url);toast('تم نسخ الرابط')}}catch{}}};

addEventListener('online',()=>{toast('عاد الاتصال');load()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()-(window._last||0)>6e5){window._last=Date.now();load()}});
renderNav();load();window._last=Date.now();
if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('sw.js').catch(()=>{});
