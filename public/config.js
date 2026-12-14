// Configuración de Firebase.
// Mientras diga "firebase: null" la app funciona en modo demo (datos solo en este celular).
// Para conectarla: en la consola de Firebase, Configuración del proyecto > Tus apps > App web,
// copiá el objeto "firebaseConfig" y pegalo en lugar de null. Queda así:
//
//   window.CUADERNO_CONFIG = {
//     firebase: {
//       apiKey: "...",
//       authDomain: "...",
//       projectId: "...",
//       storageBucket: "...",
//       messagingSenderId: "...",
//       appId: "..."
//     }
//   };
//
// Estos datos no son secretos: lo que protege tus datos son las reglas de Firestore (firestore.rules).
window.CUADERNO_CONFIG = {
  firebase: {
    apiKey: "AIzaSyA4PxO1jkXPQjv0Bjr9m95Im9jzLuamq8I",
    authDomain: "cuaderno-de-a-dos.firebaseapp.com",
    projectId: "cuaderno-de-a-dos",
    storageBucket: "cuaderno-de-a-dos.firebasestorage.app",
    messagingSenderId: "1070073378717",
    appId: "1:1070073378717:web:be08e4200dbbc0b3dde174"
  }
};
