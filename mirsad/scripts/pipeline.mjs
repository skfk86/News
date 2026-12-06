// خط معالجة مرصاد — يعمل في GitHub Actions
// 1) ملخصات بالذكاء الاصطناعي (إن وُجد ANTHROPIC_API_KEY)
// 2) إشعارات عاجلة عبر Firebase (إن وُجد FIREBASE_SERVICE_ACCOUNT)
// 3) صفحات SEO لكل خبر + sitemap.xml
import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { createSign } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://raw.githubusercontent.com/skfk86/mirsad-cache/main/';
const SITE = (process.env.SITE_URL || 'https://skfk86.github.io/News/mirsad/').replace(/\/?$/, '/');
const COUNTRIES = { sd: 'السودان', eg: 'مصر', sa: 'السعودية' };
const CATS = ['general', 'business', 'sports', 'technology', 'health', 'science', 'entertainment'];
const MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';
const MAX_NEW = +(process.env.MAX_SUMMARIES || 60);

// يجب أن تطابق دالة hash في app.js
export function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const readJson = async (p, d) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return d; } };

async function fetchAll() {
  const out = {};
  await Promise.all(Object.keys(COUNTRIES).flatMap(c => CATS.map(async cat => {
    try { const r = await fetch(`${BASE}news-${c}-${cat}.json`); out[`${c}-${cat}`] = r.ok ? ((await r.json()).articles || []).filter(a => a?.title && /^https?:/.test(a.url)) : []; }
    catch { out[`${c}-${cat}`] = []; }
  })));
  return out;
}

async function claude(prompt, max = 400) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: max, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!r.ok) throw new Error(`Claude ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()).content.map(b => b.text || '').join('').trim();
}

async function summaries(feeds, prev) {
  const items = { ...(prev.items || {}) }, briefs = { ...(prev.briefs || {}) };
  if (!process.env.ANTHROPIC_API_KEY) { console.log('• لا يوجد ANTHROPIC_API_KEY — تخطي الملخصات'); return { items, briefs }; }
  const all = Object.values(feeds).flat(), todo = all.filter(a => !items[hash(a.url)] && (a.description || '').length > 60).slice(0, MAX_NEW);
  for (const a of todo) {
    try { items[hash(a.url)] = await claude(`لخّص هذا الخبر بالعربية الفصحى في جملتين واضحتين ومحايدتين (أقل من 45 كلمة)، دون مقدمات ودون إضافة معلومات غير موجودة في النص.\n\nالعنوان: ${a.title}\nالنص: ${a.description}\n${a.content || ''}`, 200); }
    catch (e) { console.warn(e.message); break; }
  }
  for (const [c, name] of Object.entries(COUNTRIES)) {
    const top = (feeds[`${c}-general`] || []).slice(0, 10).map((a, i) => `${i + 1}. ${a.title}`).join('\n');
    if (!top) continue;
    try {
      const txt = await claude(`هذه عناوين أخبار ${name} الآن:\n${top}\n\nاكتب "موجز الصباح": خمس نقاط بالعربية، كل نقطة جملة واحدة قصيرة ومحايدة تلخّص أهم الأحداث (ادمج المكرر). أعد النقاط فقط، كل نقطة في سطر، بلا ترقيم.`, 500);
      const points = txt.split('\n').map(l => l.replace(/^[\s\-•*\d.]+/, '').trim()).filter(Boolean).slice(0, 5);
      if (points.length) briefs[c] = { points, at: new Date().toISOString() };
    } catch (e) { console.warn(e.message); }
  }
  // تنظيف الملخصات القديمة
  const live = new Set(all.map(a => hash(a.url)));
  for (const k of Object.keys(items)) if (!live.has(k)) delete items[k];
  return { items, briefs };
}

// ---- Firebase Cloud Messaging (HTTP v1) ----
async function fcmToken(sa) {
  const now = Math.floor(Date.now() / 1000), b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${unsigned}.${sig}` });
  return (await r.json()).access_token;
}
async function push(feeds, st) {
  st.pushed = st.pushed || {};
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) { console.log('• لا يوجد FIREBASE_SERVICE_ACCOUNT — تخطي الإشعارات'); return; }
  const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT), token = await fcmToken(sa);
  for (const c of Object.keys(COUNTRIES)) {
    const a = (feeds[`${c}-general`] || []).sort((x, y) => Date.parse(y.publishedAt) - Date.parse(x.publishedAt))[0];
    if (!a || st.pushed[c] === a.url || Date.now() - Date.parse(a.publishedAt) > 3 * 36e5) continue;
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { topic: `breaking-${c}`, notification: { title: `عاجل | ${a.source?.name || 'مرصاد'}`, body: a.title }, data: { url: `${SITE}a/${hash(a.url)}.html` }, android: { priority: 'high', notification: { channel_id: 'breaking' } } } }),
    });
    console.log(`• إشعار ${c}: ${r.status}`); if (r.ok) st.pushed[c] = a.url;
  }
}

// ---- صفحات SEO ----
function page(a, sum) {
  const url = `${SITE}a/${hash(a.url)}.html`, desc = esc(sum || a.description || a.title);
  const ld = JSON.stringify({ '@context': 'https://schema.org', '@type': 'NewsArticle', headline: a.title, description: sum || a.description, datePublished: a.publishedAt, image: a.urlToImage ? [a.urlToImage] : undefined, isBasedOn: a.url, publisher: { '@type': 'Organization', name: 'مرصاد' } }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(a.title)} | مرصاد</title><meta name="description" content="${desc}"><link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="article"><meta property="og:title" content="${esc(a.title)}"><meta property="og:description" content="${desc}">${a.urlToImage ? `<meta property="og:image" content="${esc(a.urlToImage)}">` : ''}<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${ld}</script>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:auto;padding:24px;line-height:1.9;background:#0b0d12;color:#eef1f6}a{color:#ff6a5a}img{width:100%;border-radius:16px}.src{color:#ff6a5a;font-weight:700}.btn{display:block;text-align:center;padding:14px;border-radius:14px;background:#ff4d3a;color:#fff;text-decoration:none;margin-top:16px}</style></head>
<body><p><a href="../">← مرصاد</a></p>${a.urlToImage ? `<img src="${esc(a.urlToImage)}" alt="" referrerpolicy="no-referrer">` : ''}
<p class="src">${esc(a.source?.name)} · <time datetime="${esc(a.publishedAt)}">${esc(new Date(a.publishedAt).toLocaleString('ar'))}</time></p>
<h1>${esc(a.title)}</h1>${sum ? `<p><b>الخلاصة:</b> ${esc(sum)}</p>` : ''}<p>${esc(a.description)}</p>
<a class="btn" href="${esc(a.url)}" rel="noopener nofollow">اقرأ الخبر كاملًا في المصدر</a><a class="btn" style="background:#222" href="../">تصفّح كل الأخبار في مرصاد</a></body></html>`;
}
async function seo(feeds, sums) {
  const dir = join(ROOT, 'a'); await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true });
  const seen = new Map(); for (const a of Object.values(feeds).flat()) seen.set(hash(a.url), a);
  for (const [h, a] of seen) await writeFile(join(dir, `${h}.html`), page(a, sums.items[h]));
  const urls = [SITE, ...[...seen.keys()].map(h => `${SITE}a/${h}.html`)];
  await writeFile(join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `<url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`);
  await writeFile(join(ROOT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
  console.log(`• ${seen.size} صفحة SEO`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const feeds = await fetchAll();
  const prev = await readJson(join(ROOT, 'data/summaries.json'), {}), st = await readJson(join(ROOT, 'data/state.json'), {});
  const sums = await summaries(feeds, prev);
  await writeFile(join(ROOT, 'data/summaries.json'), JSON.stringify(sums));
  await push(feeds, st).catch(e => console.warn('FCM', e.message));
  await writeFile(join(ROOT, 'data/state.json'), JSON.stringify(st));
  await seo(feeds, sums);
}
