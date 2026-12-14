import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run, parseFeed, parseRecipePage, text, dayNumber, RECIPE_FEEDS, NEWS_FEEDS } from '../scripts/update-content.mjs';

const rss = items => `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>x</title>${items.join('')}</channel></rss>`;
const item = (title, link, desc, extra = '') => `<item><title><![CDATA[${title}]]></title><link>${link}</link><description><![CDATA[${desc}]]></description><pubDate>Sun, 13 Dec 2026 10:00:00 +0000</pubDate>${extra}</item>`;
const recipePage = (name, ings, extra = {}) => `<html><head><script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebSite' }, { '@type': ['Recipe'], name, description: '<p>Rica &amp; fácil</p>', image: [{ url: 'http://img.test/' + name + '.jpg' }], recipeIngredient: ings, totalTime: 'PT1H15M', recipeYield: ['4', '4 porciones'], ...extra }] })}</script></head></html>`;

function makeFetch(routes, calls = []) {
  return async url => {
    calls.push(url);
    const r = routes[url];
    if (r === undefined) return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
    if (r instanceof Error) throw r;
    return { ok: true, status: 200, text: async () => (typeof r === 'string' ? r : JSON.stringify(r)), json: async () => (typeof r === 'string' ? JSON.parse(r) : r) };
  };
}
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'cuaderno-test-'));
const quiet = () => {};

function scenario() {
  const routes = {};
  RECIPE_FEEDS.forEach((f, i) => {
    const items = [];
    for (let k = 1; k <= 4; k++) {
      const url = `https://r${i}.test/receta-${k}/`;
      items.push(item(`Receta ${i}-${k}`, url, `<p>Descripción ${k}</p>`));
      routes[url] = recipePage(`Receta ${i}-${k}`, ['2 huevos', '200 g harina', '1 taza de leche', 'sal']);
    }
    items.push(item('Una nota que no es receta', `https://r${i}.test/nota/`, 'blog'));
    routes[`https://r${i}.test/nota/`] = '<html><body>nada</body></html>';
    routes[f.url] = rss(items);
  });
  NEWS_FEEDS.forEach((f, i) => {
    routes[f.url] = rss([1, 2, 3, 4, 5].map(k => item(`Noticia ${i}-${k} sobre ciencia curiosa`, `https://n${i}.test/${k}`, `Un resumen bastante largo de la noticia número ${k} de la fuente ${i}, con detalles.`)));
  });
  routes['https://es.wikipedia.org/api/rest_v1/feed/onthisday/events/12/14'] = { events: [1, 2, 3, 4, 5, 6].map(k => ({ text: 'Pasó algo importante ' + k, year: 1900 + k, pages: [{ content_urls: { desktop: { page: 'https://es.wikipedia.org/wiki/Cosa_' + k } } }] })) };
  return routes;
}
const NOW = Date.UTC(2026, 11, 14, 15, 0, 0);

test('parseFeed lee RSS y Atom, limpia HTML y mejora enlaces e imágenes', () => {
  const feed = parseFeed(rss([item('Hola &amp; chau', 'http://x.test/a', '<p>Texto <b>con</b> etiquetas&nbsp;y &#233;ntidades</p>', '<media:content url="http://x.test/i.jpg"/>')]));
  assert.equal(feed.length, 1);
  assert.equal(feed[0].link, 'https://x.test/a');
  assert.equal(feed[0].image, 'https://x.test/i.jpg');
  assert.match(feed[0].desc, /^Texto con etiquetas y éntidades$/);
  const atom = parseFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>T</title><link rel="alternate" href="https://a.test/1"/><summary>S</summary><updated>2026-12-13T10:00:00Z</updated></entry></feed>');
  assert.equal(atom[0].link, 'https://a.test/1');
  assert.ok(atom[0].date > 0);
});

test('parseRecipePage extrae lo necesario y descarta páginas sin receta o con pocos ingredientes', () => {
  const r = parseRecipePage(recipePage('Tarta', ['a', 'b', 'c']), { url: 'https://x.test/t', fuente: 'X' });
  assert.equal(r.titulo, 'Tarta');
  assert.equal(r.minutos, 75);
  assert.equal(r.porciones, 4);
  assert.equal(r.imagen, 'https://img.test/Tarta.jpg');
  assert.equal(r.resumen, 'Rica & fácil');
  assert.equal(parseRecipePage(recipePage('Corta', ['a', 'b']), {}), null);
  assert.equal(parseRecipePage('<html></html>', {}), null);
  assert.equal(parseRecipePage('<script type="application/ld+json">{roto</script>', {}), null);
});

test('text corta en palabra y agrega puntos suspensivos', () => {
  const t = text('uno dos tres cuatro cinco seis siete ocho nueve diez', 30);
  assert.ok(t.length <= 30 && t.endsWith('…'));
});

test('run genera 5 recetas y noticias variadas, y mantiene las recetas durante el mismo día', async () => {
  const dir = await tmp();
  const res = await run({ fetchImpl: makeFetch(scenario()), now: NOW, dir, log: quiet });
  assert.deepEqual(res, { recipes: true, news: true });
  const rec = JSON.parse(await fs.readFile(path.join(dir, 'public/data/recipes.json'), 'utf8'));
  assert.equal(rec.items.length, 5);
  assert.equal(rec.period, dayNumber(NOW));
  for (const r of rec.items) {
    assert.ok(r.titulo && r.url.startsWith('https://') && r.ingredientes.length >= 3 && r.fuente);
  }
  const bySource = {};
  rec.items.forEach(r => { bySource[r.fuente] = (bySource[r.fuente] || 0) + 1; });
  assert.ok(Math.max(...Object.values(bySource)) <= 2, 'máximo 2 por fuente');
  const news = JSON.parse(await fs.readFile(path.join(dir, 'public/data/news.json'), 'utf8'));
  assert.equal(news.day, dayNumber(NOW));
  assert.ok(news.items.length >= 20 && news.items.length <= 30);
  assert.equal(new Set(news.items.map(n => n.url)).size, news.items.length);
  assert.ok(news.items.slice(0, 6).every(n => n.titulo && n.url && n.fuente));
  assert.ok(new Set(news.items.slice(0, 6).map(n => n.fuente + n.tema)).size >= 5, 'la primera página mezcla fuentes');
  assert.ok(news.items.some(n => n.fuente === 'Wikipedia'));

  // unas horas después, mismo día: no cambia
  const before = await fs.readFile(path.join(dir, 'public/data/recipes.json'), 'utf8');
  await run({ fetchImpl: makeFetch(scenario()), now: NOW + 3 * 3600e3, dir, log: quiet });
  assert.equal(await fs.readFile(path.join(dir, 'public/data/recipes.json'), 'utf8'), before);
  // al día siguiente: recetas nuevas, sin repetir las anteriores
  await run({ fetchImpl: makeFetch(scenario()), now: NOW + 864e5, dir, log: quiet });
  const next = JSON.parse(await fs.readFile(path.join(dir, 'public/data/recipes.json'), 'utf8'));
  assert.equal(next.period, rec.period + 1);
  const first = new Set(rec.items.map(r => r.url));
  assert.ok(next.items.every(r => !first.has(r.url)), 'no repite recetas del día anterior');
  assert.equal(next.history.length, 10);
});

test('una fuente caída no rompe nada y si cae todo se dejan los archivos como estaban', async () => {
  const dir = await tmp();
  const routes = scenario();
  routes[RECIPE_FEEDS[0].url] = new Error('boom');
  routes[NEWS_FEEDS[0].url] = new Error('timeout');
  const res = await run({ fetchImpl: makeFetch(routes), now: NOW, dir, log: quiet });
  assert.deepEqual(res, { recipes: true, news: true });
  const before = await fs.readFile(path.join(dir, 'public/data/news.json'), 'utf8');
  // al día siguiente con todas las webs caídas: las noticias quedan como estaban y las recetas rotan con lo ya guardado
  const res2 = await run({ fetchImpl: makeFetch({}), now: NOW + 864e5, dir, log: quiet });
  assert.deepEqual(res2, { recipes: true, news: false });
  assert.equal(await fs.readFile(path.join(dir, 'public/data/news.json'), 'utf8'), before);
  // y el mismo día, con todo caído, no se toca nada
  const res3 = await run({ fetchImpl: makeFetch({}), now: NOW + 864e5 + 3600e3, dir, log: quiet });
  assert.deepEqual(res3, { recipes: false, news: false });
});

test('el filtro de BBC Mundo saca política y tragedias', async () => {
  const dir = await tmp();
  const routes = scenario();
  const bbc = NEWS_FEEDS.find(f => f.fuente === 'BBC Mundo');
  routes[bbc.url] = rss([item('El presidente anunció una guerra comercial', 'https://bbc.test/1', 'Texto largo sobre política y conflicto que no queremos mostrar acá.'), item('Cómo duermen los delfines sin ahogarse', 'https://bbc.test/2', 'Un fenómeno curioso de la biología marina explicado con detalle.')]);
  await run({ fetchImpl: makeFetch(routes), now: NOW, dir, log: quiet });
  const news = JSON.parse(await fs.readFile(path.join(dir, 'public/data/news.json'), 'utf8'));
  assert.ok(!news.items.some(n => n.url === 'https://bbc.test/1'));
});
