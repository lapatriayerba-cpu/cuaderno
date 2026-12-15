// Capa de datos con Firebase (login con correo y contraseña + Firestore).
// Modelo:
//   users/{uid}                          { name, hid }        (solo lo ve cada persona)
//   users/{uid}/events/{id}              agenda privada       (solo la ve cada persona)
//   households/{hid}                     { members, names }   (hid = código de invitación)
//   households/{hid}/tasks|shopping/{id} listas compartidas
//   households/{hid}/push/{uid_huella}   celulares que reciben avisos (los lee quien integra el cuaderno)
import { initializeApp } from 'firebase/app';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut as fbSignOut, sendPasswordResetEmail, updateProfile
} from 'firebase/auth';
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentSingleTabManager,
  collection, doc, onSnapshot, addDoc, setDoc, getDoc, updateDoc, deleteDoc, arrayUnion, Timestamp
} from 'firebase/firestore';

const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const newCode = () => {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, n => CODE_CHARS[n % CODE_CHARS.length]).join('');
};
export const cleanCode = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

const MESSAGES = {
  'auth/invalid-email': 'Ese correo no parece válido.',
  'auth/missing-password': 'Escribí tu contraseña.',
  'auth/invalid-credential': 'Correo o contraseña incorrectos.',
  'auth/wrong-password': 'Correo o contraseña incorrectos.',
  'auth/user-not-found': 'Correo o contraseña incorrectos.',
  'auth/email-already-in-use': 'Ya hay una cuenta con ese correo. Probá ingresar.',
  'auth/weak-password': 'La contraseña tiene que tener al menos 6 caracteres.',
  'auth/too-many-requests': 'Demasiados intentos. Esperá unos minutos y probá de nuevo.',
  'auth/network-request-failed': 'No hay conexión. Revisá internet y probá de nuevo.',
  'auth/operation-not-allowed': 'Falta activar el ingreso con correo y contraseña en Firebase.',
  'auth/unauthorized-domain': 'Falta autorizar este sitio en Firebase (Authentication, Configuración, Dominios autorizados).',
  'permission-denied': 'Firebase no dejó guardar. Revisá que las reglas de Firestore estén publicadas.',
  'unavailable': 'No hay conexión con Firebase. Probá de nuevo en un rato.',
  'failed-precondition': 'Falta crear la base de datos Firestore en Firebase.'
};
export function friendly(err) {
  const code = err && err.code ? String(err.code) : '';
  const key = code.startsWith('firestore/') ? code.slice(10) : code;
  const e = new Error(MESSAGES[key] || MESSAGES[code] || (err && err.message) || 'Algo salió mal. Probá de nuevo.');
  e.code = code;
  return e;
}
const wrap = async fn => { try { return await fn(); } catch (e) { throw friendly(e); } };

export function createFirebaseStore(config) {
  const app = initializeApp(config);
  const auth = getAuth(app);
  let db;
  try {
    db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentSingleTabManager() }) });
  } catch (e) {
    console.warn('Sin caché persistente de Firestore', e);
    db = getFirestore(app);
  }
  const listCol = (hid, kind) => collection(db, 'households', hid, kind);
  const eventsCol = uid => collection(db, 'users', uid, 'events');
  // Las fechas de Firestore (Timestamp) llegan a la app como milisegundos.
  const plain = d => { const x = d.data(); for (const k of Object.keys(x)) if (x[k] && typeof x[k].toMillis === 'function') x[k] = x[k].toMillis(); return { id: d.id, ...x }; };
  // expiresAt se guarda como Timestamp para poder activar el borrado automático (TTL) de Firestore.
  const forDb = data => (typeof data.expiresAt === 'number' ? { ...data, expiresAt: Timestamp.fromMillis(data.expiresAt) } : data);

  return {
    mode: 'firebase',

    // Llama a cb(null) sin sesión, o cb({uid,email,name,hid}) con sesión. hid es null si todavía no tiene cuaderno.
    watchSession(cb) {
      let unsubUser = null;
      const unsubAuth = onAuthStateChanged(auth, user => {
        if (unsubUser) { unsubUser(); unsubUser = null; }
        if (!user) { cb(null); return; }
        unsubUser = onSnapshot(doc(db, 'users', user.uid), snap => {
          const d = snap.exists() ? snap.data() : {};
          cb({ uid: user.uid, email: user.email || '', name: d.name || user.displayName || '', hid: d.hid || null });
        }, err => {
          console.warn(err);
          cb({ uid: user.uid, email: user.email || '', name: user.displayName || '', hid: null, error: friendly(err).message });
        });
      });
      return () => { if (unsubUser) unsubUser(); unsubAuth(); };
    },

    signIn: (email, password) => wrap(() => signInWithEmailAndPassword(auth, email.trim(), password)),
    signUp: (email, password, name) => wrap(async () => {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      try { await updateProfile(cred.user, { displayName: name }); } catch (e) { /* el nombre también va a la base */ }
      await setDoc(doc(db, 'users', cred.user.uid), { name }, { merge: true });
    }),
    signOut: () => wrap(() => fbSignOut(auth)),
    resetPassword: email => wrap(() => sendPasswordResetEmail(auth, email.trim())),

    // Crea el cuaderno compartido y devuelve el código para invitar a la pareja.
    createHousehold: (uid, name) => wrap(async () => {
      const hid = newCode();
      await setDoc(doc(db, 'households', hid), { members: [uid], names: { [uid]: name }, createdAt: Date.now() });
      await setDoc(doc(db, 'users', uid), { name, hid }, { merge: true });
      return hid;
    }),
    joinHousehold: (uid, name, code) => wrap(async () => {
      const hid = cleanCode(code);
      if (hid.length < 6) throw new Error('El código es más largo. Revisalo y probá de nuevo.');
      const ref = doc(db, 'households', hid);
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new Error('No existe un cuaderno con ese código. Revisalo y probá de nuevo.');
      const members = snap.data().members || [];
      if (!members.includes(uid)) {
        if (members.length >= 2) throw new Error('Ese cuaderno ya tiene dos personas.');
        await updateDoc(ref, { members: arrayUnion(uid), ['names.' + uid]: name });
      }
      await setDoc(doc(db, 'users', uid), { name, hid }, { merge: true });
      return hid;
    }),
    setName: (uid, hid, name) => wrap(async () => {
      await setDoc(doc(db, 'users', uid), { name }, { merge: true });
      if (hid) await updateDoc(doc(db, 'households', hid), { ['names.' + uid]: name });
    }),

    watchHousehold(hid, cb) {
      return onSnapshot(doc(db, 'households', hid), snap => {
        if (!snap.exists()) { cb(null); return; }
        const d = snap.data();
        cb({ code: hid, members: (d.members || []).map(uid => ({ uid, name: (d.names && d.names[uid]) || '' })) });
      }, err => console.warn(err));
    },

    watchList(hid, kind, cb, onError) {
      return onSnapshot(listCol(hid, kind), snap => cb(snap.docs.map(plain), snap.metadata.fromCache),
        err => { console.warn(err); if (onError) onError(friendly(err)); });
    },
    addItem: (hid, kind, data) => wrap(() => addDoc(listCol(hid, kind), forDb(data))),
    updateItem: (hid, kind, id, patch) => wrap(() => updateDoc(doc(db, 'households', hid, kind, id), patch)),
    removeItem: (hid, kind, id) => wrap(() => deleteDoc(doc(db, 'households', hid, kind, id))),

    watchEvents(uid, cb, onError) {
      return onSnapshot(eventsCol(uid), snap => cb(snap.docs.map(d => ({ id: d.id, ...d.data() })), snap.metadata.fromCache),
        err => { console.warn(err); if (onError) onError(friendly(err)); });
    },
    addEvent: (uid, data) => wrap(() => addDoc(eventsCol(uid), data)),
    updateEvent: (uid, id, patch) => wrap(() => updateDoc(doc(db, 'users', uid, 'events', id), patch)),
    removeEvent: (uid, id) => wrap(() => deleteDoc(doc(db, 'users', uid, 'events', id))),

    // Avisos al celular: el ingreso (para identificarse ante el servidor de avisos) y el registro de cada celular.
    idToken: () => (auth.currentUser ? auth.currentUser.getIdToken() : Promise.reject(new Error('Falta ingresar.'))),
    savePush: (hid, id, data) => wrap(() => setDoc(doc(db, 'households', hid, 'push', id), data)),
    removePush: (hid, id) => wrap(() => deleteDoc(doc(db, 'households', hid, 'push', id)))
  };
}
