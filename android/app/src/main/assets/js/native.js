// Native bridge wrapper.
// Kotlin: window.WifiDoctorNative.call(action, paramsJsonString, callbackId)
// Replies: window.__wdCallback(callbackId, jsonString)
// Events:  window.__wdEvent(jsonString)  (also tolerates an object)

const pending = new Map();
const listeners = new Set();
let seq = 0;

export function isNative() {
  return typeof window !== 'undefined'
    && !!window.WifiDoctorNative
    && typeof window.WifiDoctorNative.call === 'function';
}

function parseMaybe(value) {
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return { raw: value }; }
  }
  return value;
}

if (typeof window !== 'undefined') {
  window.__wdCallback = (callbackId, jsonString) => {
    const entry = pending.get(String(callbackId));
    if (!entry) return;
    pending.delete(String(callbackId));
    clearTimeout(entry.timer);
    const data = parseMaybe(jsonString);
    if (data && data.error) {
      const err = new Error(data.error.message || data.error.code || 'Native error');
      err.code = data.error.code || 'native_error';
      entry.reject(err);
    } else if (data && data.ok === false && data.code) {
      const err = new Error(data.message || data.code);
      err.code = data.code;
      entry.reject(err);
    } else {
      entry.resolve(data ?? {});
    }
  };
  window.__wdEvent = (payload) => {
    const event = parseMaybe(payload);
    if (!event || typeof event !== 'object') return;
    listeners.forEach((fn) => { try { fn(event); } catch { /* listener error */ } });
  };
}

/** Subscribe to native progress/permission events. Returns unsubscribe fn. */
export function onNativeEvent(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * callNative(action, params, timeoutMs) -> Promise
 * Rejects with {code:'unavailable'} when bridge absent (never fakes data),
 * {code:'timeout'} after timeoutMs (default 30s; pass 0 to disable).
 */
export function callNative(action, params = {}, timeoutMs = 30000) {
  if (!isNative()) {
    const err = new Error('Native bridge unavailable');
    err.code = 'unavailable';
    return Promise.reject(err);
  }
  const callbackId = `wd-${Date.now()}-${++seq}`;
  return new Promise((resolve, reject) => {
    let timer = null;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        pending.delete(callbackId);
        const err = new Error(`Native call timed out: ${action}`);
        err.code = 'timeout';
        reject(err);
      }, timeoutMs);
    }
    pending.set(callbackId, { resolve, reject, timer });
    try {
      window.WifiDoctorNative.call(action, JSON.stringify(params ?? {}), callbackId);
    } catch (e) {
      pending.delete(callbackId);
      if (timer) clearTimeout(timer);
      const err = new Error(e?.message || 'Native call failed');
      err.code = 'native_error';
      reject(err);
    }
  });
}
