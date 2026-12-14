// Fechas en la hora local de quien mira la app.
export const pad = n => String(n).padStart(2, '0');
export const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export const todayStr = () => ymd(new Date());
export const addDaysStr = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
export const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
export const longDay = d => cap(new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }).format(d).replace(',', ''));
// Número de día local desde 1970 (cambia a medianoche local).
export const dayNumber = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 864e5);
