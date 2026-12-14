import { createFirebaseStore } from './store-firebase.js';
import { createDemoStore } from './store-demo.js';

// Usa Firebase si public/config.js trae la configuración; si no, modo demo local.
// Agregando ?demo a la dirección se fuerza el modo demo.
export function openStore() {
  const cfg = (window.CUADERNO_CONFIG && window.CUADERNO_CONFIG.firebase) || null;
  const forceDemo = /[?&]demo\b/.test(location.search);
  if (cfg && cfg.apiKey && !forceDemo) {
    try { return createFirebaseStore(cfg); } catch (e) { console.error('Firebase no arrancó', e); }
  }
  return createDemoStore();
}
