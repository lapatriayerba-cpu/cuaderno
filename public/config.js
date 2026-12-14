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
window.CUADERNO_CONFIG = { firebase: null };
