// Modo demo: guarda todo en este navegador (localStorage), sin cuentas ni conexión.
// Sirve para probar la app antes de configurar Firebase. Simula una pareja para poder asignar tareas.
const KEY = 'cuaderno-demo:';
const read = (k, fallback) => { try { const v = localStorage.getItem(KEY + k); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; } };
const write = (k, v) => { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch (e) { /* sin espacio */ } };
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function createDemoStore() {
  const listeners = {};
  const emit = k => (listeners[k] || []).forEach(fn => fn());
  const watch = (k, cb) => {
    const fn = () => cb(read(k, []), false);
    (listeners[k] = listeners[k] || []).push(fn);
    setTimeout(fn, 0);
    return () => { listeners[k] = listeners[k].filter(f => f !== fn); };
  };
  const add = (k, data) => { const list = read(k, []); list.push({ id: id(), ...data }); write(k, list); emit(k); return Promise.resolve(); };
  const patch = (k, itemId, p) => { write(k, read(k, []).map(i => i.id === itemId ? { ...i, ...p } : i)); emit(k); return Promise.resolve(); };
  const remove = (k, itemId) => { write(k, read(k, []).filter(i => i.id !== itemId)); emit(k); return Promise.resolve(); };
  const name = () => read('name', 'Vos');

  return {
    mode: 'demo',
    watchSession(cb) { setTimeout(() => cb({ uid: 'demo', email: '', name: name(), hid: 'demo' }), 0); return () => {}; },
    signIn: () => Promise.reject(new Error('El modo demo no tiene cuentas.')),
    signUp: () => Promise.reject(new Error('El modo demo no tiene cuentas.')),
    signOut: () => Promise.resolve(),
    resetPassword: () => Promise.resolve(),
    createHousehold: () => Promise.resolve('demo'),
    joinHousehold: () => Promise.resolve('demo'),
    setName(uid, hid, n) { write('name', n); return Promise.resolve(); },
    watchHousehold(hid, cb) {
      setTimeout(() => cb({ code: 'demo', members: [{ uid: 'demo', name: name() }, { uid: 'demo-pareja', name: 'Mi pareja' }] }), 0);
      return () => {};
    },
    watchList: (hid, kind, cb) => watch(kind, cb),
    addItem: (hid, kind, data) => add(kind, data),
    updateItem: (hid, kind, itemId, p) => patch(kind, itemId, p),
    removeItem: (hid, kind, itemId) => remove(kind, itemId),
    watchEvents: (uid, cb) => watch('events', cb),
    addEvent: (uid, data) => add('events', data),
    updateEvent: (uid, itemId, p) => patch('events', itemId, p),
    removeEvent: (uid, itemId) => remove('events', itemId),
    // Sin cuentas no hay avisos.
    idToken: () => Promise.reject(new Error('El modo demo no tiene avisos.')),
    savePush: () => Promise.resolve(),
    removePush: () => Promise.resolve()
  };
}
