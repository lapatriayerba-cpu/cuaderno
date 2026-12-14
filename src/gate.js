// Pantallas previas a la app: cargando, ingreso/registro y armado del cuaderno compartido.
import { h } from './dom.js';

const field = (label, input) => h('div', { class: 'field' }, h('label', { for: input.id }, label), input);

export function showLoading(root) {
  root.hidden = false;
  root.replaceChildren(h('div', { class: 'gate-card' }, h('h1', null, 'Cuaderno de a dos'), h('p', { class: 'gate-sub' }, 'Cargando…')));
}

export function showAuth(root, store) {
  root.hidden = false;
  let mode = 'in', busy = false;
  const err = h('p', { class: 'err', role: 'alert', hidden: true });
  const info = h('p', { class: 'ok', role: 'status', hidden: true });
  const name = h('input', { id: 'g-name', type: 'text', autocomplete: 'name', maxlength: '40', placeholder: 'Cómo te llamás' });
  const email = h('input', { id: 'g-email', type: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'none', autocorrect: 'off', placeholder: 'tu@correo.com' });
  const pass = h('input', { id: 'g-pass', type: 'password', autocomplete: 'current-password', placeholder: 'Contraseña' });
  const submit = h('button', { class: 'btn primary wide', type: 'submit' });
  const swap = h('button', { class: 'linkbtn', type: 'button' });
  const forgot = h('button', { class: 'linkbtn', type: 'button' }, 'Olvidé mi contraseña');
  const nameField = field('Tu nombre', name);

  const say = (el, msg) => { el.textContent = msg; el.hidden = !msg; };
  function paint() {
    nameField.hidden = mode !== 'up';
    pass.setAttribute('autocomplete', mode === 'up' ? 'new-password' : 'current-password');
    submit.textContent = mode === 'up' ? 'Crear cuenta' : 'Ingresar';
    swap.textContent = mode === 'up' ? 'Ya tengo cuenta' : 'Crear una cuenta';
    forgot.hidden = mode === 'up';
    say(err, ''); say(info, '');
  }
  swap.addEventListener('click', () => { mode = mode === 'in' ? 'up' : 'in'; paint(); });
  forgot.addEventListener('click', async () => {
    if (!email.value.trim()) { say(err, 'Escribí tu correo y tocá de nuevo.'); return; }
    say(err, ''); say(info, '');
    try { await store.resetPassword(email.value); say(info, 'Te mandé un correo para cambiar la contraseña. Revisá también la carpeta de spam.'); }
    catch (e) { say(err, e.message); }
  });
  const form = h('form', { class: 'gate-form', novalidate: true, autocomplete: 'on' },
    nameField, field('Correo', email), field('Contraseña', pass), err, info, submit);
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (busy) return;
    say(err, ''); say(info, '');
    busy = true; submit.disabled = true;
    try {
      if (!email.value.trim() || !pass.value) throw new Error('Completá tu correo y tu contraseña.');
      if (mode === 'up') {
        if (!name.value.trim()) throw new Error('Escribí tu nombre.');
        await store.signUp(email.value, pass.value, name.value.trim());
      } else {
        await store.signIn(email.value, pass.value);
      }
    } catch (e) { say(err, e.message); }
    finally { busy = false; submit.disabled = false; }
  });
  root.replaceChildren(h('div', { class: 'gate-card' },
    h('h1', null, 'Cuaderno de a dos'),
    h('p', { class: 'gate-sub' }, 'Tareas, compras, agenda y recetas para los dos.'),
    form, h('div', { class: 'gate-links' }, swap, forgot)));
  paint();
}

// hooks: { onCreating(flag) } avisa a la app que, al terminar, tiene que mostrar el código de invitación.
export function showSetup(root, store, sess, hooks) {
  root.hidden = false;
  let busy = false;
  const err = h('p', { class: 'err', role: 'alert', hidden: true });
  const say = msg => { err.textContent = msg; err.hidden = !msg; };
  const code = h('input', { id: 'g-code', type: 'text', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', maxlength: '14', placeholder: 'abcde-fghij' });
  const create = h('button', { class: 'btn primary wide', type: 'button' }, 'Crear nuestro cuaderno');
  const join = h('button', { class: 'btn ghost wide', type: 'button' }, 'Unirme');
  const out = h('button', { class: 'linkbtn', type: 'button' }, 'Cerrar sesión');

  create.addEventListener('click', async () => {
    if (busy) return;
    busy = true; create.disabled = true; join.disabled = true; say('');
    hooks.onCreating(true);
    try { await store.createHousehold(sess.uid, sess.name || 'Yo'); }
    catch (e) { hooks.onCreating(false); say(e.message); }
    finally { busy = false; create.disabled = false; join.disabled = false; }
  });
  join.addEventListener('click', async () => {
    if (busy) return;
    if (!code.value.trim()) { say('Pegá el código que te pasó tu pareja.'); return; }
    busy = true; create.disabled = true; join.disabled = true; say('');
    try { await store.joinHousehold(sess.uid, sess.name || 'Yo', code.value); }
    catch (e) { say(e.message); }
    finally { busy = false; create.disabled = false; join.disabled = false; }
  });
  out.addEventListener('click', () => store.signOut());

  root.replaceChildren(h('div', { class: 'gate-card' },
    h('h1', null, 'Hola, ' + (sess.name || 'bienvenido/a')),
    sess.error ? h('p', { class: 'err' }, sess.error) : null,
    h('p', { class: 'gate-sub' }, 'Falta un paso: el cuaderno que comparten los dos.'),
    h('section', { class: 'gate-block' },
      h('h2', null, 'Soy la primera persona'),
      h('p', null, 'Creás el cuaderno y te damos un código para pasarle a tu pareja.'),
      create),
    h('section', { class: 'gate-block' },
      h('h2', null, 'Ya me pasaron un código'),
      field('Código del cuaderno', code), join),
    err, h('div', { class: 'gate-links' }, out)));
}
