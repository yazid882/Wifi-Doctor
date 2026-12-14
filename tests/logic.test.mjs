import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  signalQuality, formatMbps, formatMs, formatBytes, bandLabel,
  historyStats, compareLatest, recommendations, diagnosisVerdict, gaugeFraction,
} from '../web/js/logic.js';
import { translations, detectLang, dirForLang } from '../web/js/i18n.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---- signal mapping boundaries ----
test('signalQuality boundaries', () => {
  assert.equal(signalQuality(-30).key, 'qualityExcellent');
  assert.equal(signalQuality(-50).key, 'qualityExcellent');
  assert.equal(signalQuality(-51).key, 'qualityGood');
  assert.equal(signalQuality(-60).key, 'qualityGood');
  assert.equal(signalQuality(-61).key, 'qualityFair');
  assert.equal(signalQuality(-70).key, 'qualityFair');
  assert.equal(signalQuality(-71).key, 'qualityWeak');
  assert.equal(signalQuality(-80).key, 'qualityWeak');
  assert.equal(signalQuality(-81).key, 'qualityVeryWeak');
  assert.equal(signalQuality(null).key, 'qualityUnknown');
  assert.equal(signalQuality(undefined).bars, 0);
  assert.equal(signalQuality(-45).bars, 4);
});

// ---- formatting ----
test('formatting', () => {
  assert.equal(formatMbps(123.45), '123');
  assert.equal(formatMbps(45.67), '45.7');
  assert.equal(formatMbps(3.456), '3.46');
  assert.equal(formatMbps(null), '—');
  assert.equal(formatMs(12.6), '13');
  assert.equal(formatMs(null), '—');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(bandLabel('5', 5180), '5 GHz');
  assert.equal(bandLabel(null, 2437), '2.4 GHz');
  assert.equal(bandLabel(null, 6100), '6 GHz');
  assert.equal(bandLabel(null, null), '—');
  assert.equal(gaugeFraction(0), 0);
  assert.ok(gaugeFraction(500) <= 1 && gaugeFraction(500) > 0.99);
  assert.ok(gaugeFraction(10) < gaugeFraction(100));
});

// ---- history stats / compare ----
const recs = [
  { id: 'c', timestamp: 3000, downloadMbps: 60, uploadMbps: 20, pingMs: 15 },
  { id: 'b', timestamp: 2000, downloadMbps: 40, uploadMbps: 10, pingMs: 25 },
  { id: 'a', timestamp: 1000, downloadMbps: 50, uploadMbps: 15, pingMs: 20 },
];
test('historyStats', () => {
  const s = historyStats(recs);
  assert.equal(s.count, 3);
  assert.equal(s.avgDownload, 50);
  assert.equal(s.bestDownload, 60);
  assert.equal(s.worstDownload, 40);
  assert.equal(s.avgPing, 20);
  assert.deepEqual(historyStats([]), {
    count: 0, avgDownload: null, avgUpload: null, avgPing: null, bestDownload: null, worstDownload: null,
  });
});
test('compareLatest', () => {
  const c = compareLatest(recs);
  assert.equal(c.latest.id, 'c');
  assert.equal(c.download.diff, 20);
  assert.equal(c.download.percent, 50);
  assert.equal(c.ping.diff, -10);
  assert.equal(compareLatest([recs[0]]), null);
  assert.equal(compareLatest([]), null);
});

// ---- recommendations rules ----
const keys = (input) => recommendations(input).map((r) => r.key);
test('recommendations: weak signal', () => {
  const k = keys({ connected: true, validatedInternet: true, wifi: { rssiDbm: -78, band: '2.4' } });
  assert.ok(k.includes('recWeakSignal') && k.includes('recMoveCloser'));
});
test('recommendations: high ping + loss + jitter', () => {
  const k = keys({ connected: true, validatedInternet: true, latency: { avgMs: 220, lossPercent: 8, jitterMs: 45 } });
  assert.ok(k.includes('recHighPing') && k.includes('recPacketLoss') && k.includes('recUnstable'));
});
test('recommendations: dns fail + captive + gateway', () => {
  assert.ok(keys({ connected: true, dns: { ok: false } }).includes('recDnsFail'));
  assert.ok(keys({ connected: true, captivePortal: true }).includes('recCaptive'));
  assert.ok(keys({ connected: true, gateway: { reachable: false } }).includes('recGatewayUnreachable'));
});
test('recommendations: offline and slow download', () => {
  assert.deepEqual(keys({ connected: false }), ['recNoInternet', 'recRestartRouter']);
  assert.ok(keys({ connected: true, validatedInternet: true, downloadMbps: 2 }).includes('recSlowDownload'));
});
test('recommendations: all good', () => {
  const k = keys({
    connected: true, validatedInternet: true, captivePortal: false,
    dns: { ok: true }, latency: { avgMs: 18, lossPercent: 0, jitterMs: 2 },
    gateway: { reachable: true }, wifi: { rssiDbm: -45, band: '5' }, downloadMbps: 90,
  });
  assert.deepEqual(k, ['recAllGood']);
});

// ---- verdict ----
test('diagnosisVerdict', () => {
  assert.equal(diagnosisVerdict({ connected: false }), 'verdictOffline');
  assert.equal(diagnosisVerdict({ connected: true, captivePortal: true }), 'verdictPoor');
  assert.equal(diagnosisVerdict({
    connected: true, validatedInternet: true, dns: { ok: true },
    latency: { avgMs: 15, lossPercent: 0 }, wifi: { rssiDbm: -42 },
  }), 'verdictExcellent');
  assert.equal(diagnosisVerdict({
    connected: true, validatedInternet: true, latency: { avgMs: 200, lossPercent: 9 },
    wifi: { rssiDbm: -85 },
  }), 'verdictPoor');
});

// ---- i18n parity ----
test('i18n parity: exact key sets, no empty values', () => {
  const langs = Object.keys(translations).sort();
  assert.deepEqual(langs, ['ar', 'ary', 'en', 'fr']);
  const reference = Object.keys(translations.en).sort();
  assert.ok(reference.length >= 150, `expected >=150 keys, got ${reference.length}`);
  for (const lang of langs) {
    assert.deepEqual(Object.keys(translations[lang]).sort(), reference, `key set mismatch: ${lang}`);
    for (const [k, v] of Object.entries(translations[lang])) {
      assert.equal(typeof v, 'string', `${lang}.${k} not a string`);
      assert.ok(v.trim().length > 0, `${lang}.${k} is empty`);
    }
  }
});
test('i18n: required Darija phrases present', () => {
  const aryText = Object.values(translations.ary).join(' ');
  for (const phrase of ['بدا الفحص', 'الإنترنت خدام', 'إشارة الويفي ضعيفة', 'الإنترنت تقيل',
    'ما كاينش الإنترنت', 'عاود شعل الروتر', 'الاتصال ممتاز', 'عاود الفحص', 'إعدادات الشبكة',
    'سجل الاتصالات', 'سرعة الإنترنت', 'الاتصال ديالك مستقر']) {
    assert.ok(aryText.includes(phrase), `missing Darija phrase: ${phrase}`);
  }
});
test('i18n: language detection + direction', () => {
  assert.equal(detectLang('fr-FR'), 'fr');
  assert.equal(detectLang('ar-EG'), 'ar');
  assert.equal(detectLang('ar-MA'), 'ary');
  assert.equal(detectLang('en-US'), 'en');
  assert.equal(detectLang(''), 'en');
  assert.equal(dirForLang('ary'), 'rtl');
  assert.equal(dirForLang('fr'), 'ltr');
});

// ---- static DOM checks: every id referenced in JS exists in index.html ----
test('static: JS id references exist in index.html', () => {
  const html = readFileSync(join(root, 'web/index.html'), 'utf8');
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const jsFiles = readdirSync(join(root, 'web/js')).filter((f) => f.endsWith('.js'));
  const missing = [];
  for (const file of jsFiles) {
    const src = readFileSync(join(root, 'web/js', file), 'utf8');
    const refs = [
      ...src.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g),
      ...src.matchAll(/\bel\(\s*['"]([^'"]+)['"]\s*\)/g),
      ...src.matchAll(/querySelector(?:All)?\(\s*['"]#([A-Za-z0-9_-]+)['"]\s*\)/g),
    ].map((m) => m[1]);
    for (const id of refs) if (!htmlIds.has(id)) missing.push(`${file}: #${id}`);
  }
  assert.deepEqual(missing, []);
});
test('static: dynamic screen/obStep ids exist; data-i18n keys valid', () => {
  const html = readFileSync(join(root, 'web/index.html'), 'utf8');
  for (const s of ['dashboard', 'speed', 'analyzer', 'diagnose', 'more',
    'troubleshooting', 'history', 'settings', 'premium', 'privacy']) {
    assert.ok(html.includes(`id="screen-${s}"`), `missing screen-${s}`);
    if (['dashboard', 'speed', 'analyzer', 'diagnose', 'more'].includes(s)) {
      assert.ok(html.includes(`id="tab-${s}"`), `missing tab-${s}`);
    }
  }
  for (const i of [1, 2, 3]) assert.ok(html.includes(`id="obStep${i}"`));
  const usedKeys = [...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(usedKeys.length > 50);
  for (const k of usedKeys) assert.ok(k in translations.en, `data-i18n key missing in dictionaries: ${k}`);
});
