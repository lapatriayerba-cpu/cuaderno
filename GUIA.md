# Cuaderno de a dos — guía de puesta en marcha

Es una app instalable (se agrega a la pantalla de inicio del iPhone como cualquier otra) que funciona sola, sin Claude: tareas, compras, agenda privada, Cusi (saludos con fotos que se borran a las 8 horas), recetas y noticias. Se arma una vez, en unos 30 minutos, y después no hay que tocar nada.

**Qué usa, todo gratis:**
- **GitHub** guarda el código y publica la app en internet (GitHub Pages). Todos los días a la madrugada trae recetas y noticias nuevas.
- **Firebase** (de Google) guarda las tareas, las compras, las agendas y las fotos de Cusi, y maneja las cuentas de los dos.

**Qué necesitás:** una cuenta de GitHub, una cuenta de Google, y esta carpeta descomprimida.

---

## Paso 1 · Subir el código a GitHub

1. Entrá a <https://github.com> y creá una cuenta gratis (si no tenés). Anotá tu **nombre de usuario**.
2. Arriba a la derecha tocá **+** → **New repository**.
   - Nombre: `cuaderno` (o el que quieras, sin espacios).
   - Tiene que ser **Public**. Es lo que permite publicar la app sin pagar. Tus datos no quedan ahí: van a Firebase.
   - Tocá **Create repository**.
3. En la página que aparece tocá el enlace **uploading an existing file**. Abrí la carpeta descomprimida y arrastrá **todo lo que hay adentro** (las carpetas `public`, `src`, `scripts`, `tests`, `content` y los archivos sueltos como `package.json`, `package-lock.json`, `build.mjs`, `firestore.rules`). Esperá a que termine de subir y tocá **Commit changes**.
4. **El flujo automático hay que crearlo a mano**, porque el Finder esconde las carpetas que empiezan con punto y no se suben con arrastrar:
   - En tu repositorio: **Add file** → **Create new file**.
   - En el nombre escribí exactamente `.github/workflows/publicar.yml` (al escribir cada `/` se crea una carpeta).
   - Abrí el archivo `publicar-workflow.txt` de esta carpeta, copiá todo y pegalo en el cuadro grande.
   - Tocá **Commit changes**.
5. Activá la publicación: **Settings** → **Pages** (menú de la izquierda) → en **Source** elegí **GitHub Actions**.

## Paso 2 · Crear el proyecto en Firebase

1. Entrá a <https://console.firebase.google.com> con tu cuenta de Google → **Crear un proyecto** (o *Add project*). Ponele un nombre, por ejemplo `cuaderno`. Google Analytics podés dejarlo apagado.
2. En la pantalla del proyecto tocá el ícono **`</>`** (*Web*) para agregar una app web. Poné un apodo (`cuaderno`). **No** marques Firebase Hosting. Tocá **Registrar app**.
3. Te muestra un bloque de código con `const firebaseConfig = { ... }`. Copiá **solo lo de adentro de las llaves**, desde `apiKey` hasta `appId`. Lo vas a usar en el paso 3.
4. **Autenticación:** menú **Compilación** → **Authentication** → **Comenzar** → pestaña **Método de acceso** → **Correo electrónico/contraseña** → activalo → **Guardar**.
5. **Base de datos:** **Compilación** → **Firestore Database** → **Crear base de datos**.
   - Ubicación: `southamerica-east1` (São Paulo), que es la más cercana. **No se puede cambiar después.**
   - Modo: **producción**.
6. **Reglas de seguridad (importante):** en Firestore, pestaña **Reglas**. Borrá todo lo que hay, abrí el archivo `firestore.rules` de esta carpeta, copiá todo, pegalo y tocá **Publicar**. Estas reglas son las que hacen que:
   - cada uno vea solo **su propia agenda**;
   - solo ustedes dos puedan leer o escribir las tareas, las compras y Cusi;
   - nadie pueda recorrer los cuadernos de otras personas.
7. **Borrado automático de respaldo (recomendado):** en Firestore buscá **TTL** (*Time-to-live*, según la versión de la consola está en las pestañas o en el menú) → **Crear política** → colección `cusi` → campo de marca de tiempo `expiresAt` → **Crear**. Las fotos de Cusi ya se esconden solas a las 8 horas y se borran cuando cualquiera de los dos abre la app; esta política hace que Google también las borre si nadie abre la app (puede tardar algunas horas más). Si la consola no te deja crearla, la app funciona igual.

## Paso 3 · Conectar la app con Firebase

1. En tu repositorio de GitHub entrá a `public` → `config.js` y tocá el lápiz (**Edit**).
2. Reemplazá la línea `window.CUADERNO_CONFIG = { firebase: null };` por esto, pegando tus datos del paso 2.3:

   ```js
   window.CUADERNO_CONFIG = {
     firebase: {
       apiKey: "…",
       authDomain: "…",
       projectId: "…",
       storageBucket: "…",
       messagingSenderId: "…",
       appId: "…"
     }
   };
   ```
3. **Commit changes**. En 2 o 3 minutos GitHub publica la app. Podés mirar el avance en la pestaña **Actions** del repositorio (círculo amarillo = trabajando, tilde verde = listo).
4. Tu dirección queda así: `https://TU-USUARIO.github.io/cuaderno/`

> La `apiKey` de Firebase no es una contraseña: la ve cualquiera que abra la app. Lo que protege tus datos son las reglas del paso 2.6.

## Paso 4 · Instalarla en los dos iPhone

Hacé esto **primero**, antes de crear la cuenta, porque la app instalada guarda su propia sesión, separada de Safari.

1. Abrí la dirección en **Safari** (tiene que ser Safari).
2. Tocá **Compartir** (el cuadrado con la flecha) → **Agregar a inicio** → **Agregar**.
3. Abrí la app desde el ícono nuevo.

## Paso 5 · Primer uso

1. **Primera persona:** tocá **Crear una cuenta** (nombre, correo, contraseña) → **Crear nuestro cuaderno**. Te muestra un **código** de 10 letras y números. Tocá **Compartir** y mandáselo a tu pareja por WhatsApp.
2. **Segunda persona:** instalá la app, **Crear una cuenta** → **Unirme** → pegá el código. Listo.
3. Desde ahí las tareas y las compras se ven en los dos celulares al instante. La **agenda** es privada de cada uno. Las **recetas** (5, cambian todos los días) y las **noticias** (cambian todos los días) se actualizan solas.
4. **Cusi:** es el rincón de saludos. Cada uno puede dejar una foto (sacada en el momento o de la galería), un saludo escrito o las dos cosas. Cada publicación desaparece sola **8 horas después de dejarla** (muestra cuánto falta). Aparece un puntito rojo en la pestaña cuando el otro dejó algo nuevo. Cada uno puede borrar lo suyo antes de tiempo.

El código sirve **mientras el cuaderno tiene una sola persona**; cuando se une la segunda queda cerrado. Pasalo solo por un canal privado.

## Paso 6 · Avisos al celular (opcional)

Cuando uno deja algo en **Cusi** o agrega una **tarea** o una **compra**, al otro le llega una notificación. La agenda es privada y nunca avisa. Funciona con un mini servidor gratis en Cloudflare (`worker/avisos.js`), sin tarjeta.

1. Cuenta gratis en [cloudflare.com](https://dash.cloudflare.com/sign-up) y, en **Workers & Pages**, **Create** → **Hello World** → nombre `avisos` → **Deploy** → **Edit code**.
2. Borrá todo el código de ejemplo, pegá el contenido de `worker/avisos.js` y tocá **Deploy**.
3. En **Settings** → **Variables and Secrets** → **Add**: tipo **Secret**, nombre `VAPID_PRIVATE_KEY`, y como valor la clave privada de los avisos (no está en el repositorio: se guarda aparte). **Deploy**.
4. Abrí `https://avisos.TU-SUBDOMINIO.workers.dev/selftest`: tiene que decir `"ok": true`.
5. En `public/config.js`, agregá dentro de `window.CUADERNO_CONFIG` la línea `push: { workerUrl: "https://avisos.TU-SUBDOMINIO.workers.dev", vapidPublicKey: "..." }` (la clave pública es la que aparece en `worker/avisos.js`).
6. En Firebase, publicá las reglas de `firestore.rules` (se agregó la parte de `push`).
7. **En cada iPhone:** abrí la app desde el ícono del inicio (no desde Safari) → tu inicial arriba → **Activar avisos** → **Permitir**. Después **Probar aviso**.

Requisitos: iPhone con iOS 16.4 o más nuevo y la app agregada al inicio. Si un celular no activó los avisos, a ese celular no le llega nada. Si estás sin internet cuando dejás algo, el aviso sale cuando vuelve la conexión.

---

## Si algo no anda

- **Dice "Modo demo" arriba:** `config.js` todavía tiene `firebase: null` o los datos pegados están incompletos.
- **"Firebase no dejó guardar" o "Missing or insufficient permissions":** las reglas del paso 2.6 no están publicadas o se pegaron cortadas.
- **Las recetas o noticias dicen "Todavía no hay":** en el repositorio, pestaña **Actions** → **Publicar** → **Run workflow**. Mirá el registro del paso *Traer recetas y noticias*: ahí figura qué fuente falló y por qué. Si una web cambió su dirección de feed, se corrige en `scripts/update-content.mjs` (listas `RECIPE_FEEDS` y `NEWS_FEEDS`).
- **"Activar avisos" no aparece en la cuenta:** falta el paso 6 (`push` en `config.js`) o la app no se abrió desde el ícono del inicio.
- **Los avisos no llegan:** en la cuenta tocá **Probar aviso**. Si no llega, revisá `.../selftest` del servidor y que los dos hayan tocado **Activar avisos**. En el iPhone, Ajustes → Notificaciones → Cuaderno de a dos tiene que estar permitido (y sin Modo Concentración).
- **Cambió algo en la app y no lo ves:** cerrá la app desde el selector de apps del iPhone y abrila de nuevo. Se actualiza sola en el siguiente arranque.
- **Si un nombre de menú de GitHub o Firebase cambió,** buscá el equivalente: ambos mueven botones de vez en cuando.

## Probarla en la computadora (opcional)

Requiere [Node.js](https://nodejs.org) 22 o más nuevo.

```bash
npm install
npm run build
npm run servir     # abre http://localhost:4173/  (agregá ?demo al final para el modo demo)
npm test           # prueba el script de recetas y noticias, el servidor de avisos y la parte de avisos de la app
```

## Qué es y qué no es

- Con la app instalada y sin internet se puede abrir y escribir: los cambios se sincronizan cuando vuelve la conexión.
- Las recetas y noticias vienen de fuentes públicas fijas (Paulina Cocina, Recetas de Rechupete, Pequerecetas, Javi Recetas, Directo al Paladar; El País, Xataka, Genbeta, Hipertextual, CONICET, Muy Interesante, BBC Mundo y efemérides de Wikipedia). No hay inteligencia artificial eligiendo: es una selección al azar sin repetir, con un filtro para evitar noticias de política y tragedias.
- Los enlaces llevan a la web original de cada receta y noticia.
- Las fotos de Cusi se achican en el celular (máximo 1024 px) y se guardan dentro de la base de datos, así no hace falta Firebase Storage (que pide plan de pago). Pasadas las 8 horas dejan de verse en los dos celulares y se borran de la base cuando alguno abre la app (o por la política TTL del paso 2.7). Son para saludos, no un álbum: no hay forma de recuperarlas.
