// Arma la carpeta dist/ lista para publicar: código y estilos con nombre único,
// tipografías propias, íconos, manifiesto y el service worker con su lista de archivos.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
const pub = path.join(root, 'public');

await fs.rm(dist, { recursive: true, force: true });
await fs.mkdir(dist, { recursive: true });

// 1. Código y estilos. Todo queda en la raíz de dist para que las rutas relativas funcionen
//    tanto en la raíz de un dominio como en un subdirectorio (usuario.github.io/cuaderno/).
const result = await build({
  entryPoints: { app: path.join(root, 'src/main.js'), 'app-css': path.join(root, 'src/styles.css') },
  entryNames: '[name].[hash]',
  outdir: dist,
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['safari15', 'chrome100', 'firefox100'],
  legalComments: 'none',
  external: ['*.woff2', '*.woff'],
  metafile: true,
  logLevel: 'warning'
});
const outputs = Object.keys(result.metafile.outputs).map(f => path.basename(f));
const jsFile = outputs.find(f => f.endsWith('.js'));
const cssFile = outputs.find(f => f.endsWith('.css'));
if (!jsFile || !cssFile) throw new Error('No se generaron el JS y el CSS');

// 2. Tipografías propias (sin pedirle nada a Google).
const fontsDir = path.join(dist, 'fonts');
await fs.mkdir(fontsDir, { recursive: true });
const fontSrc = (pkg, file) => path.join(root, 'node_modules/@fontsource', pkg, 'files', file);
const fonts = {
  'young-serif-400.woff2': fontSrc('young-serif', 'young-serif-latin-400-normal.woff2'),
  'albert-sans-400.woff2': fontSrc('albert-sans', 'albert-sans-latin-400-normal.woff2'),
  'albert-sans-500.woff2': fontSrc('albert-sans', 'albert-sans-latin-500-normal.woff2'),
  'albert-sans-600.woff2': fontSrc('albert-sans', 'albert-sans-latin-600-normal.woff2'),
  'albert-sans-700.woff2': fontSrc('albert-sans', 'albert-sans-latin-700-normal.woff2')
};
for (const [name, src] of Object.entries(fonts)) await fs.copyFile(src, path.join(fontsDir, name));

// 3. Lo estático de public/ (íconos, manifiesto, config, datos de ejemplo).
async function copyDir(from, to) {
  await fs.mkdir(to, { recursive: true });
  for (const e of await fs.readdir(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) await copyDir(a, b);
    else if (!['index.html', 'sw.js'].includes(e.name) || from !== pub) await fs.copyFile(a, b);
  }
}
await copyDir(pub, dist);

// 4. index.html con los nombres de archivo definitivos.
let html = await fs.readFile(path.join(pub, 'index.html'), 'utf8');
html = html.replace('%CSS%', cssFile).replace('%JS%', jsFile);
await fs.writeFile(path.join(dist, 'index.html'), html);

// 5. Service worker: lista de archivos a guardar y una versión que cambia con cualquier cambio de la app.
const precache = ['./', jsFile, cssFile, 'manifest.webmanifest', 'config.js',
  ...Object.keys(fonts).map(f => 'fonts/' + f),
  'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const hash = createHash('sha256');
hash.update(html);
for (const f of precache.slice(1)) {
  try { hash.update(await fs.readFile(path.join(dist, f))); } catch { throw new Error('Falta un archivo del precache: ' + f); }
}
const version = hash.digest('hex').slice(0, 10);
let sw = await fs.readFile(path.join(pub, 'sw.js'), 'utf8');
sw = sw.replace('%VERSION%', version).replace('%PRECACHE%', JSON.stringify(precache));
await fs.writeFile(path.join(dist, 'sw.js'), sw);

// 6. GitHub Pages no debe procesar nada con Jekyll.
await fs.writeFile(path.join(dist, '.nojekyll'), '');

const size = async f => ((await fs.stat(path.join(dist, f))).size / 1024).toFixed(0) + ' KB';
console.log(`dist listo · versión ${version} · ${jsFile} ${await size(jsFile)} · ${cssFile} ${await size(cssFile)}`);
