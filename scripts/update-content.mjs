// Trae recetas y noticias de fuentes públicas y deja dos archivos que la app lee:
//   public/data/recipes.json  -> 5 recetas que cambian todos los días
//   public/data/news.json     -> noticias curiosas del día
// Lo corre el flujo de GitHub Actions todos los días (los navegadores no pueden pedir esas webs
// directamente por restricciones CORS, por eso se hace acá, del lado del servidor).
// Si una fuente falla se la saltea; si fallan todas, deja los archivos como estaban.
import { XMLParser } from 'fast-xml-parser';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UA = 'Mozilla/5.0 (compatible; CuadernoDeADos/1.0; lector personal de RSS)';
const TZ_OFFSET_MS = -3 * 3600 * 1000; // Argentina, UTC-3
const PERIOD_DAYS = 1; // las recetas se renuevan todos los días
const POOL_CAP = 400;
const HISTORY_CAP = 200; // para no repetir recetas durante varias semanas
const NEWS_MAX = 30;

export const RECIPE_FEEDS = [
  { fuente: 'Paulina Cocina', url: 'https://paulinacocina.net/feed/', pages: 3 },
  { fuente: 'Recetas de Rechupete', url: 'https://www.recetasderechupete.com/feed/', pages: 3 },
  { fuente: 'Pequerecetas', url: 'https://www.pequerecetas.com/feed/', pages: 3 },
  { fuente: 'Javi Recetas', url: 'https://www.javirecetas.com/feed/', pages: 3 },
  { fuente: 'Directo al Paladar', url: 'https://www.directoalpaladar.com/feedburner.xml', pages: 1 }
];

const BAD_TOPICS = /guerra|ataque|muert|asesin|trump|elecci|president|gobierno|migrant|terror|bomba|crimen|narco|violen|conflicto|sanci|ej[eé]rcito|tirote|masacre|detenid|juicio|protest|crisis|hamás|hamas|ucrania|rusia|israel|gaza|policía|polic[ií]a|accidente|tragedia|v[ií]ctima/i;
export const NEWS_FEEDS = [
  { fuente: 'El País', tema: 'Ciencia', url: 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/ciencia/portada' },
  { fuente: 'El País', tema: 'Tecnología', url: 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/tecnologia/portada' },
  { fuente: 'Xataka', tema: 'Tecnología', url: 'https://www.xataka.com/feedburner.xml' },
  { fuente: 'Genbeta', tema: 'Internet', url: 'https://www.genbeta.com/feedburner.xml' },
  { fuente: 'Hipertextual', tema: 'Ciencia y tecnología', url: 'https://hipertextual.com/feed' },
  { fuente: 'CONICET', tema: 'Ciencia argentina', url: 'https://www.conicet.gov.ar/feed/' },
  { fuente: 'Muy Interesante', tema: 'Curiosidades', url: 'https://www.muyinteresante.com/feed' },
  { fuente: 'BBC Mundo', tema: 'Mundo', url: 'https://feeds.bbci.co.uk/mundo/rss.xml', filtro: BAD_TOPICS }
];

/* ---------- utilidades ---------- */
export const dayNumber = (now = Date.now()) => Math.floor((now + TZ_OFFSET_MS) / 864e5);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffled(list, seed) {
  const rnd = mulberry32(seed), a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', uuml: 'ü', iexcl: '¡', iquest: '¿', deg: '°' };
export function decode(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return ''; }
    }
    return Object.prototype.hasOwnProperty.call(NAMED, e) ? NAMED[e] : m;
  });
}
export function text(html, max) {
  let s = decode(String(html == null ? '' : html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' '));
  s = decode(s).replace(/\s+/g, ' ').trim();
  if (max && s.length > max) {
    const cut = s.slice(0, max - 1);
    s = cut.slice(0, Math.max(cut.lastIndexOf(' '), Math.floor(max * 0.6))).replace(/[\s,;:.\-–—]+$/, '') + '…';
  }
  return s;
}
const https = u => {
  if (typeof u !== 'string') return '';
  const s = u.trim().replace(/^http:\/\//i, 'https://');
  try { return /^https:$/.test(new URL(s).protocol) ? s : ''; } catch { return ''; }
};
const str = v => (v && typeof v === 'object' ? (v['#text'] ?? '') : v == null ? '' : v);
const arr = v => (v == null ? [] : Array.isArray(v) ? v : [v]);

/* ---------- lectura de RSS / Atom ---------- */
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', trimValues: true });

export function parseFeed(xml) {
  const doc = parser.parse(xml);
  const ch = doc && doc.rss && doc.rss.channel;
  const entries = ch ? arr(ch.item) : doc && doc.feed ? arr(doc.feed.entry) : doc && doc['rdf:RDF'] ? arr(doc['rdf:RDF'].item) : [];
  return entries.map(it => {
    let link = '';
    if (typeof it.link === 'string') link = it.link;
    else if (it.link) {
      const ls = arr(it.link);
      const alt = ls.find(l => l && (l['@_rel'] === 'alternate' || !l['@_rel'])) || ls[0];
      link = (alt && (alt['@_href'] || alt['#text'])) || '';
    }
    const body = str(it['content:encoded']) || str(it.content) || '';
    const desc = str(it.description) || str(it.summary) || body;
    const media = arr(it['media:content'])[0], thumb = arr(it['media:thumbnail'])[0], enc = arr(it.enclosure)[0];
    let image = (media && media['@_url']) || (thumb && thumb['@_url']) || (enc && /image/i.test(enc['@_type'] || 'image') && enc['@_url']) || '';
    if (!image) { const m = /<img[^>]+src=["']([^"']+)["']/i.exec(String(body || desc)); if (m) image = m[1]; }
    const when = Date.parse(str(it.pubDate) || str(it.published) || str(it.updated) || str(it['dc:date']) || '');
    return { title: text(str(it.title)), link: https(String(link)), desc: text(desc), image: https(image), date: Number.isFinite(when) ? when : null };
  }).filter(e => e.title && e.link);
}

/* ---------- recetas: datos estructurados (JSON-LD) de cada página ---------- */
function isoMinutes(v) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i.exec(String(v || ''));
  if (!m) return 0;
  return (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0);
}
function findRecipe(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const n of node) { const r = findRecipe(n); if (r) return r; } return null; }
  const t = arr(node['@type']);
  if (t.some(x => String(x).toLowerCase() === 'recipe')) return node;
  return findRecipe(node['@graph']) || findRecipe(node.mainEntity) || findRecipe(node.itemListElement);
}
export function parseRecipePage(html, base = {}) {
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m, rec = null;
  while (!rec && (m = re.exec(html))) {
    try { rec = findRecipe(JSON.parse(m[1].trim())); } catch { /* bloque inválido: se sigue con el próximo */ }
  }
  if (!rec) return null;
  const ings = [...new Set(arr(rec.recipeIngredient).map(i => text(i, 120)).filter(Boolean))].slice(0, 40);
  if (ings.length < 3) return null;
  let img = rec.image;
  if (Array.isArray(img)) img = img[0];
  if (img && typeof img === 'object') img = img.url || img.contentUrl;
  const total = isoMinutes(rec.totalTime) || isoMinutes(rec.prepTime) + isoMinutes(rec.cookTime);
  const y = Array.isArray(rec.recipeYield) ? rec.recipeYield.join(' ') : String(rec.recipeYield == null ? '' : rec.recipeYield);
  const yn = parseInt((/\d+/.exec(y) || [])[0], 10);
  return {
    titulo: text(rec.name || base.titulo || '', 140),
    resumen: text(rec.description || base.resumen || '', 190),
    ingredientes: ings,
    minutos: total > 0 && total < 1500 ? total : null,
    porciones: yn > 0 && yn <= 40 ? yn : null,
    imagen: https(img) || base.imagen || '',
    url: base.url,
    fuente: base.fuente
  };
}

/* ---------- pedidos de red ---------- */
function makeGetter(fetchImpl) {
  return async (url, kind = 'text', timeout = 20000) => {
    const res = await fetchImpl(url, { headers: { 'User-Agent': UA, 'Accept': kind === 'json' ? 'application/json' : 'text/html,application/xhtml+xml,application/xml,*/*', 'Accept-Language': 'es-AR,es;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return kind === 'json' ? res.json() : res.text();
  };
}
async function pool(items, size, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = await fn(items[k], k); } catch (e) { out[k] = null; } }
  }));
  return out;
}
const readJson = async (file, fallback) => { try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return fallback; } };
const writeJson = async (file, data, indent) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(data, null, indent) + '\n'); };

/* ---------- recetas ---------- */
export async function updateRecipes({ get, dir, now, log }) {
  const poolFile = path.join(dir, 'content/recipe-pool.json');
  const outFile = path.join(dir, 'public/data/recipes.json');
  const stored = await readJson(poolFile, { items: [] });
  const poolItems = Array.isArray(stored.items) ? stored.items : [];
  const known = new Set(poolItems.map(r => r.url));

  // 1. Entradas nuevas de cada feed
  const candidates = [];
  for (const feed of RECIPE_FEEDS) {
    let got = 0;
    for (let p = 1; p <= (feed.pages || 1); p++) {
      try {
        const xml = await get(p === 1 ? feed.url : feed.url + (feed.url.includes('?') ? '&' : '?') + 'paged=' + p);
        const entries = parseFeed(xml);
        got += entries.length;
        for (const e of entries) if (!known.has(e.link) && !candidates.some(c => c.url === e.link)) candidates.push({ url: e.link, titulo: e.title, resumen: e.desc, imagen: e.image, fuente: feed.fuente });
        if (!entries.length) break;
      } catch (err) {
        if (p === 1) log(`  ✗ ${feed.fuente}: ${err.message}`);
        break;
      }
    }
    if (got) log(`  ✓ ${feed.fuente}: ${got} entradas`);
  }

  // 2. De cada una, la página con la receta completa
  const fresh = (await pool(candidates.slice(0, 120), 4, async c => parseRecipePage(await get(c.url, 'text', 25000), c))).filter(Boolean);
  log(`  recetas completas nuevas: ${fresh.length} de ${candidates.length} páginas`);
  const merged = poolItems.concat(fresh.map(r => ({ ...r, addedAt: now }))).slice(-POOL_CAP);
  if (fresh.length) await writeJson(poolFile, { items: merged });
  if (!merged.length) { log('  sin recetas disponibles: se deja todo como estaba'); return false; }

  // 3. Selección: se cambia solo cuando empieza un período nuevo
  const period = Math.floor(dayNumber(now) / PERIOD_DAYS);
  const current = await readJson(outFile, null);
  if (current && current.period === period && Array.isArray(current.items) && current.items.length >= Math.min(5, merged.length)) {
    log(`  período ${period}: se mantienen las 5 recetas actuales`);
    return false;
  }
  const history = current && Array.isArray(current.history) ? current.history : [];
  let options = merged.filter(r => !history.includes(r.url));
  if (options.length < 5) options = merged.slice();
  const order = shuffled(options, period * 7919 + 17);
  const perSource = {}, picked = [];
  for (const r of order) {
    if (picked.length === 5) break;
    if ((perSource[r.fuente] || 0) >= 2) continue;
    perSource[r.fuente] = (perSource[r.fuente] || 0) + 1;
    picked.push(r);
  }
  for (const r of order) { if (picked.length === 5) break; if (!picked.includes(r)) picked.push(r); }
  const items = picked.map(({ addedAt, ...r }) => r);
  await writeJson(outFile, { period, items, history: history.concat(items.map(r => r.url)).slice(-HISTORY_CAP), generatedAt: new Date(now).toISOString() }, 1);
  log(`  período ${period}: ${items.length} recetas nuevas elegidas`);
  return true;
}

/* ---------- noticias ---------- */
export async function updateNews({ get, dir, now, log }) {
  const outFile = path.join(dir, 'public/data/news.json');
  const day = dayNumber(now);
  const maxAge = 14 * 864e5;
  const bySource = [];
  await pool(NEWS_FEEDS, 4, async feed => {
    try {
      const entries = parseFeed(await get(feed.url));
      const items = entries
        .filter(e => !e.date || now - e.date < maxAge)
        .filter(e => !(feed.filtro && feed.filtro.test(e.title + ' ' + e.desc)))
        .filter(e => e.desc.length > 40 || e.title.length > 40)
        .slice(0, 12)
        .map(e => ({ titulo: text(e.title, 150), resumen: e.desc && e.desc !== e.title ? text(e.desc, 190) : '', url: e.link, fuente: feed.fuente, tema: feed.tema, fecha: e.date ? new Date(e.date).toISOString().slice(0, 10) : '' }));
      log(`  ✓ ${feed.fuente} (${feed.tema}): ${items.length} noticias`);
      if (items.length) bySource.push({ key: feed.fuente + feed.tema, items });
    } catch (err) { log(`  ✗ ${feed.fuente} (${feed.tema}): ${err.message}`); }
  });

  // Efemérides de Wikipedia: "un día como hoy"
  try {
    const d = new Date(now + TZ_OFFSET_MS);
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0'), dd = String(d.getUTCDate()).padStart(2, '0');
    const data = await get(`https://es.wikipedia.org/api/rest_v1/feed/onthisday/events/${mm}/${dd}`, 'json');
    const events = shuffled((data.events || []).filter(e => e.text && e.year && e.pages && e.pages[0] && e.pages[0].content_urls), day).slice(0, 4);
    const items = events.map(e => ({ titulo: `Un día como hoy, en ${e.year}`, resumen: text(e.text, 190), url: https(e.pages[0].content_urls.desktop.page), fuente: 'Wikipedia', tema: 'Un día como hoy', fecha: '' })).filter(i => i.url);
    log(`  ✓ Wikipedia (efemérides): ${items.length} datos`);
    if (items.length) bySource.push({ key: 'wiki', items });
  } catch (err) { log(`  ✗ Wikipedia: ${err.message}`); }

  if (!bySource.length) { log('  sin noticias disponibles: se deja todo como estaba'); return false; }

  // Se intercalan las fuentes para que cada página muestre variedad; máximo 4 por fuente.
  const lanes = shuffled(bySource, day * 31 + 5).map(s => ({ ...s, items: shuffled(s.items, day * 13 + s.key.length).slice(0, 4) }));
  const out = [], seen = new Set();
  for (let round = 0; round < 4 && out.length < NEWS_MAX; round++) {
    for (const lane of lanes) {
      const it = lane.items[round];
      if (it && !seen.has(it.url) && out.length < NEWS_MAX) { seen.add(it.url); out.push(it); }
    }
  }
  await writeJson(outFile, { day, items: out, generatedAt: new Date(now).toISOString() }, 1);
  log(`  ${out.length} noticias publicadas`);
  return true;
}

export async function run({ fetchImpl = fetch, now = Date.now(), dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), log = console.log } = {}) {
  const get = makeGetter(fetchImpl);
  const result = { recipes: false, news: false };
  log('Recetas');
  try { result.recipes = await updateRecipes({ get, dir, now, log }); } catch (e) { log('  error en recetas: ' + e.message); }
  log('Noticias');
  try { result.news = await updateNews({ get, dir, now, log }); } catch (e) { log('  error en noticias: ' + e.message); }
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  run().catch(e => console.error(e)).finally(() => { process.exitCode = 0; });
}
