// localStorage persistence: settings + speed-test history (capped 100).
const KEYS = {
  lang: 'wd_lang', theme: 'wd_theme', onboarded: 'wd_onboarded', history: 'wd_history',
};
const memory = new Map();

function storage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch { /* blocked */ }
  return null;
}
function get(key) {
  const s = storage();
  if (s) { try { return s.getItem(key); } catch { return memory.get(key) ?? null; } }
  return memory.get(key) ?? null;
}
function set(key, value) {
  memory.set(key, value);
  const s = storage();
  if (s) { try { s.setItem(key, value); } catch { /* quota/blocked: memory only */ } }
}

export function getLang() { return get(KEYS.lang); }
export function setLang(v) { set(KEYS.lang, v); }
export function getTheme() { return get(KEYS.theme) || 'system'; }
export function setTheme(v) { set(KEYS.theme, v); }
export function isOnboarded() { return get(KEYS.onboarded) === '1'; }
export function setOnboarded() { set(KEYS.onboarded, '1'); }

export function getHistory() {
  try {
    const parsed = JSON.parse(get(KEYS.history) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}
export function addHistory(record) {
  const list = [record, ...getHistory()].slice(0, 100);
  set(KEYS.history, JSON.stringify(list));
  return list;
}
export function deleteHistory(id) {
  const list = getHistory().filter((r) => String(r.id) !== String(id));
  set(KEYS.history, JSON.stringify(list));
  return list;
}
export function clearHistory() {
  set(KEYS.history, '[]');
  return [];
}
