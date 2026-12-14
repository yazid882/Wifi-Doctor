import { LANGUAGES, makeT, detectLang, dirForLang, isSupportedLang } from './i18n.js';
import { callNative, isNative, onNativeEvent } from './native.js';
import {
  signalQuality, formatMbps, formatMs, formatBytes, bandLabel,
  historyStats, compareLatest, recommendations, diagnosisVerdict, gaugeFraction,
} from './logic.js';
import * as store from './store.js';

const el = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let lang = store.getLang();
if (!isSupportedLang(lang)) lang = detectLang(navigator.language);
let t = makeT(lang);
let theme = store.getTheme();
let currentScreen = 'dashboard';
let wifi = null;              // last wifiInfo result (null = unknown/unavailable)
let premium = false;
let speedRunning = false;
let speedCancelling = false;
let pendingInterstitial = false;
let lastInterstitialAt = 0;
let confirmResolve = null;

const TAB_OF = {
  dashboard: 'dashboard', speed: 'speed', analyzer: 'analyzer', diagnose: 'diagnose',
  more: 'more', troubleshooting: 'more', history: 'more', settings: 'more', premium: 'more', privacy: 'more',
};
const LOCALES = { en: 'en-GB', fr: 'fr-FR', ar: 'ar', ary: 'ar-MA' };
const fmtDate = (ts) => new Intl.DateTimeFormat(LOCALES[lang] || 'en-GB',
  { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));

// ---------- toast / confirm ----------
let toastTimer = null;
function toast(msg) {
  const box = el('toast');
  box.textContent = msg;
  box.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.add('hidden'), 2800);
}
function confirmDialog(msg) {
  el('confirmText').textContent = msg;
  el('confirmModal').classList.remove('hidden');
  return new Promise((resolve) => { confirmResolve = resolve; });
}
function closeConfirm(value) {
  el('confirmModal').classList.add('hidden');
  if (confirmResolve) { confirmResolve(value); confirmResolve = null; }
}

// ---------- language / theme ----------
function applyI18n() {
  document.documentElement.lang = lang === 'ary' ? 'ar-MA' : lang;
  document.documentElement.dir = dirForLang(lang);
  document.querySelectorAll('[data-i18n]').forEach((node) => {
    node.textContent = t(node.getAttribute('data-i18n'));
  });
  renderLangOptions(); renderThemeOptions(); renderTips(); renderTrouble();
  renderPrivacy(); renderPremiumBenefits(); renderDashboard(); renderAnalyzer();
  renderHistory(); updateSpeedIdleLabel();
}
function setLang(code) {
  if (!isSupportedLang(code)) return;
  lang = code; t = makeT(lang); store.setLang(lang); applyI18n();
}
function applyTheme() {
  const dark = theme === 'dark'
    || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
function setTheme(value) { theme = value; store.setTheme(value); applyTheme(); renderThemeOptions(); }

function langChips(containerId) {
  const box = el(containerId);
  box.innerHTML = LANGUAGES.map((l) =>
    `<button type="button" class="chip${l.code === lang ? ' on' : ''}" data-lang="${l.code}">${esc(t(l.labelKey))}</button>`).join('');
  box.querySelectorAll('[data-lang]').forEach((b) =>
    b.addEventListener('click', () => setLang(b.getAttribute('data-lang'))));
}
function renderLangOptions() { langChips('langOptions'); langChips('obLangOptions'); }
function renderThemeOptions() {
  const opts = [['light', 'themeLight'], ['dark', 'themeDark'], ['system', 'themeSystem']];
  el('themeOptions').innerHTML = opts.map(([v, k]) =>
    `<button type="button" class="chip${v === theme ? ' on' : ''}" data-theme-opt="${v}">${esc(t(k))}</button>`).join('');
  el('themeOptions').querySelectorAll('[data-theme-opt]').forEach((b) =>
    b.addEventListener('click', () => setTheme(b.getAttribute('data-theme-opt'))));
}

// ---------- navigation + interstitial ----------
function navigate(screen) {
  if (!TAB_OF[screen]) return;
  const changed = screen !== currentScreen;
  currentScreen = screen;
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  el(`screen-${screen}`).classList.add('active');
  document.querySelectorAll('.tab').forEach((tab) =>
    tab.classList.toggle('active', tab.getAttribute('data-tab') === TAB_OF[screen]));
  window.scrollTo(0, 0);
  if (screen === 'history') renderHistory();
  if (screen === 'analyzer' || screen === 'dashboard') refreshWifi();
  // Interstitial: only after a completed diagnosis/speed test, on tab change,
  // at most once per 3 minutes, never during a test.
  if (changed && pendingInterstitial && !speedRunning && isNative()
      && Date.now() - lastInterstitialAt >= 3 * 60 * 1000) {
    pendingInterstitial = false;
    lastInterstitialAt = Date.now();
    callNative('showInterstitial', {}, 10000).catch(() => {});
  }
}

// ---------- wifi info / dashboard / analyzer ----------
function transportLabel(transport) {
  const map = { wifi: 'transportWifi', cellular: 'transportCellular', ethernet: 'transportEthernet', none: 'transportNone', other: 'transportOther' };
  return t(map[transport] || 'statusUnknown');
}
function setBars(containerId, bars) {
  el(containerId).querySelectorAll('i').forEach((bar, i) => bar.classList.toggle('on', i < bars));
}
async function refreshWifi() {
  const native = isNative();
  ['dashLimitation', 'speedLimitation', 'analyzerLimitation', 'diagLimitation']
    .forEach((id) => el(id).classList.toggle('hidden', native));
  if (!native) { wifi = null; renderDashboard(); renderAnalyzer(); return; }
  try {
    wifi = await callNative('wifiInfo', {}, 15000);
  } catch { wifi = null; }
  renderDashboard(); renderAnalyzer();
}
function renderDashboard() {
  const history = store.getHistory();
  const last = history[0] || null;
  if (!isNative()) {
    el('dashStatusTitle').textContent = t('openInApp');
    el('dashStatusSub').textContent = t('statusUnknown');
  } else if (!wifi) {
    el('dashStatusTitle').textContent = t('statusUnknown');
    el('dashStatusSub').textContent = t('loading');
  } else if (!wifi.connected) {
    el('dashStatusTitle').textContent = t('statusDisconnected');
    el('dashStatusSub').textContent = transportLabel(wifi.transport);
  } else {
    el('dashStatusTitle').textContent = t('statusConnected');
    el('dashStatusSub').textContent = wifi.validatedInternet ? t('internetValidated') : t('internetNotValidated');
  }
  el('dashCaptive').classList.toggle('hidden', !(wifi && wifi.isCaptivePortal));
  el('dashTransport').textContent = wifi ? transportLabel(wifi.transport) : '—';
  el('dashSsid').textContent = wifi?.ssid || '';
  const q = signalQuality(wifi?.rssiDbm ?? null);
  setBars('dashSignalBars', wifi?.signalLevel ?? q.bars);
  el('dashSignalLabel').textContent = wifi ? t(q.key) : '—';
  el('dashRssi').textContent = wifi?.rssiDbm != null ? `${wifi.rssiDbm} dBm` : '';
  el('dashLastDl').textContent = last ? formatMbps(last.downloadMbps) : '—';
  el('dashLastUl').textContent = last ? formatMbps(last.uploadMbps) : '—';
  el('dashLastPing').textContent = last ? formatMs(last.pingMs) : '—';
  el('dashLastDate').textContent = last ? fmtDate(last.timestamp) : t('neverTested');
  el('dashNoHistory').classList.toggle('hidden', !!last);
  el('dashRecentList').innerHTML = history.slice(0, 3).map((r) => `
    <div class="list-item"><svg class="ic blue"><use href="#i-gauge"/></svg>
      <div class="history-main"><strong>${formatMbps(r.downloadMbps)} ${esc(t('mbps'))} ↓ · ${formatMbps(r.uploadMbps)} ${esc(t('mbps'))} ↑ · ${formatMs(r.pingMs)} ${esc(t('ms'))}</strong>
      <small>${esc(fmtDate(r.timestamp))}</small></div></div>`).join('')
    || `<p class="muted">${esc(t('noHistoryYet'))}</p>`;
}
function renderAnalyzer() {
  const q = signalQuality(wifi?.rssiDbm ?? null);
  el('anRssi').textContent = wifi?.rssiDbm != null ? String(wifi.rssiDbm) : '—';
  setBars('anBars', wifi?.signalLevel ?? q.bars);
  el('anQuality').textContent = wifi ? t(q.key) : t('qualityUnknown');
  el('anNotWifi').classList.toggle('hidden', !(wifi && wifi.transport !== 'wifi'));
  el('anSsid').textContent = wifi?.ssid || t('ssidUnavailable');
  el('anBand').textContent = wifi ? bandLabel(wifi.band, wifi.frequencyMhz) : '—';
  el('anFreq').textContent = wifi?.frequencyMhz ? `${wifi.frequencyMhz} MHz` : '—';
  el('anLink').textContent = wifi?.linkSpeedMbps ? `${wifi.linkSpeedMbps} ${t('mbps')}` : '—';
  el('anIp').textContent = wifi?.ipAddress || '—';
  el('anGateway').textContent = wifi?.gateway || '—';
  el('anDns').textContent = wifi?.dnsServers?.length ? wifi.dnsServers.join(', ') : '—';
  const needsPerm = isNative() && wifi && !wifi.ssid && wifi.ssidPermissionGranted === false;
  el('anPermissionCard').classList.toggle('hidden', !needsPerm);
}
function renderTips() {
  const keys = ['tipMoveCloser', 'tipReduceWalls', 'tipUse5Ghz', 'tipRestartRouter', 'tipUpdateFirmware', 'tipChangeChannel'];
  el('anTipsList').innerHTML = keys.map((k) => `<li>${esc(t(k))}</li>`).join('');
}

// ---------- speed test ----------
const GAUGE_LEN = 267;
function setGauge(mbps) {
  const frac = gaugeFraction(mbps);
  const arc = el('gaugeArc');
  arc.style.strokeDasharray = String(GAUGE_LEN);
  arc.style.strokeDashoffset = String(GAUGE_LEN * (1 - frac));
  el('gaugeNeedle').setAttribute('transform', `rotate(${-90 + frac * 180} 100 105)`);
  el('gaugeValue').textContent = formatMbps(mbps ?? 0);
}
function updateSpeedIdleLabel() {
  if (speedRunning) return;
  el('speedPhase').textContent = isNative() ? t('speedReady') : t('openInApp');
  el('btnSpeedStartLabel').textContent = store.getHistory().length ? t('repeatTest') : t('startTest');
}
function setSpeedRunning(running, keepPhase = false) {
  speedRunning = running;
  el('btnSpeedStart').classList.toggle('hidden', running);
  el('btnSpeedCancel').classList.toggle('hidden', !running);
  el('speedProgressWrap').classList.toggle('hidden', !running);
  if (!running) {
    el('speedProgressBar').style.width = '0%';
    if (keepPhase) el('btnSpeedStartLabel').textContent = t('repeatTest');
    else updateSpeedIdleLabel();
  }
}
async function runSpeedTest() {
  if (speedRunning) return;
  el('speedError').classList.add('hidden');
  if (!isNative()) {
    el('speedError').textContent = `${t('openInApp')} — ${t('openInAppDesc')}`;
    el('speedError').classList.remove('hidden');
    return;
  }
  speedCancelling = false;
  let succeeded = false;
  setSpeedRunning(true);
  setGauge(0);
  el('speedPhase').textContent = t('phasePing');
  try {
    const r = await callNative('speedTest', {}, 0); // no timeout: native drives phases
    const record = {
      id: `st-${r.timestamp || Date.now()}`,
      timestamp: r.timestamp || Date.now(),
      downloadMbps: r.downloadMbps, uploadMbps: r.uploadMbps,
      pingMs: r.pingMs, jitterMs: r.jitterMs,
      bytesDownloaded: r.bytesDownloaded, bytesUploaded: r.bytesUploaded,
      server: r.server || 'speed.cloudflare.com',
      ssid: wifi?.ssid || null,
    };
    store.addHistory(record);
    setGauge(r.downloadMbps);
    el('speedPhase').textContent = t('phaseDone');
    el('resDl').textContent = formatMbps(r.downloadMbps);
    el('resUl').textContent = formatMbps(r.uploadMbps);
    el('resPing').textContent = formatMs(r.pingMs);
    el('resJitter').textContent = formatMs(r.jitterMs);
    el('resServer').textContent = record.server;
    el('resBytesDown').textContent = formatBytes(r.bytesDownloaded);
    el('resBytesUp').textContent = formatBytes(r.bytesUploaded);
    el('resDate').textContent = fmtDate(record.timestamp);
    el('resDateFull').textContent = fmtDate(record.timestamp);
    el('speedResults').classList.remove('hidden');
    pendingInterstitial = true;
    succeeded = true;
    renderDashboard(); renderHistory();
  } catch (err) {
    el('speedError').textContent = (speedCancelling || err.code === 'cancelled')
      ? t('testCancelled') : t('testFailed');
    el('speedError').classList.remove('hidden');
    setGauge(0);
  } finally {
    setSpeedRunning(false, succeeded);
  }
}
onNativeEvent((event) => {
  if (event.type === 'speed' && speedRunning) {
    const phaseKey = { ping: 'phasePing', download: 'phaseDownload', upload: 'phaseUpload' }[event.phase];
    if (phaseKey) el('speedPhase').textContent = `${t(phaseKey)} — ${t('speedRunning')}`;
    if (Number.isFinite(event.progress)) {
      el('speedProgressBar').style.width = `${Math.round(Math.min(1, Math.max(0, event.progress)) * 100)}%`;
    }
    if (Number.isFinite(event.currentMbps)) setGauge(event.currentMbps);
    else if (Number.isFinite(event.pingMs)) el('gaugeValue').textContent = formatMs(event.pingMs);
  }
  if (event.type === 'permissionResult') {
    toast(event.granted ? t('permissionGranted') : t('permissionDenied'));
    refreshWifi();
  }
});

// ---------- diagnostics ----------
function checkItem(labelKey, explKey, status, detail) {
  const icon = status === 'ok' ? '#i-check' : status === 'fail' ? '#i-x' : '#i-warn';
  const pillKey = { ok: 'statusOk', warn: 'statusWarn', fail: 'statusFail', info: 'statusInfo' }[status];
  return `<div class="check-item"><span class="check-icon ${status}"><svg class="ic"><use href="${icon}"/></svg></span>
    <div class="check-main"><strong>${esc(t(labelKey))}</strong>
    <small>${esc(detail || t(explKey))}</small></div>
    <span class="pill ${status}">${esc(t(pillKey))}</span></div>`;
}
async function runDiagnostics() {
  if (!isNative()) { toast(t('openInApp')); return; }
  const btn = el('btnRunDiag');
  btn.disabled = true;
  el('diagProgress').classList.remove('hidden');
  el('diagVerdict').textContent = t('diagnosing');
  try {
    const d = await callNative('diagnostics', {}, 60000);
    const rssi = d.wifi?.rssiDbm ?? null;
    const items = [
      checkItem('diagConnectivity', 'explanationConnectivity', d.connected ? 'ok' : 'fail', transportLabel(d.transport)),
      checkItem('diagValidated', 'explanationValidated', d.validatedInternet ? 'ok' : 'fail'),
      checkItem('diagCaptive', 'explanationCaptive', d.captivePortal ? 'fail' : 'ok'),
      checkItem('diagDns', 'explanationDns', d.dns?.ok ? 'ok' : 'fail',
        d.dns?.avgMs != null ? `${formatMs(d.dns.avgMs)} ${t('ms')}` : ''),
      checkItem('diagLatency', 'explanationLatency',
        d.latency?.avgMs == null ? 'info' : d.latency.avgMs <= 80 ? 'ok' : d.latency.avgMs <= 150 ? 'warn' : 'fail',
        d.latency?.avgMs != null ? `${formatMs(d.latency.avgMs)} ${t('ms')}` : ''),
      checkItem('diagLoss', 'explanationLoss',
        d.latency?.lossPercent == null ? 'info' : d.latency.lossPercent <= 1 ? 'ok' : d.latency.lossPercent <= 5 ? 'warn' : 'fail',
        d.latency?.lossPercent != null ? `${Number(d.latency.lossPercent).toFixed(1)}%` : ''),
      checkItem('diagGateway', 'explanationGateway',
        !d.gateway?.ip ? 'info' : d.gateway.reachable ? 'ok' : 'fail',
        d.gateway?.ip ? `${d.gateway.ip}${d.gateway.ms != null ? ` · ${formatMs(d.gateway.ms)} ${t('ms')}` : ''}` : ''),
      checkItem('diagSignal', 'explanationSignal',
        rssi == null ? 'info' : rssi >= -60 ? 'ok' : rssi >= -70 ? 'warn' : 'fail',
        rssi != null ? `${rssi} dBm · ${t(signalQuality(rssi).key)}` : ''),
    ];
    el('diagChecklist').innerHTML = items.join('');
    el('diagEmpty').classList.add('hidden');
    el('diagVerdict').textContent = t(diagnosisVerdict(d));
    el('diagRecs').innerHTML = recommendations(d).map((r) => `<li>${esc(t(r.key))}</li>`).join('');
    el('diagRecCard').classList.remove('hidden');
    pendingInterstitial = true;
  } catch {
    el('diagVerdict').textContent = t('errorGeneric');
    toast(t('errorGeneric'));
  } finally {
    btn.disabled = false;
    el('diagProgress').classList.add('hidden');
  }
}

// ---------- troubleshooting ----------
const TOPICS = ['topicSlow', 'topicWeak', 'topicDisconnects', 'topicHighPing', 'topicNoInternet', 'topicDns', 'topicUnstable'];
function renderTrouble() {
  el('troubleList').innerHTML = TOPICS.map((key) => `
    <div class="list-item acc">
      <button type="button" class="acc-head" data-acc="${key}">
        <svg class="ic blue"><use href="#i-wrench"/></svg><span>${esc(t(key))}</span>
        <svg class="ic chev"><use href="#i-chevron"/></svg></button>
      <div class="acc-body"><ol>${t(`${key}Steps`).split('|').map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>
    </div>`).join('');
  el('troubleList').querySelectorAll('[data-acc]').forEach((head) =>
    head.addEventListener('click', () => head.parentElement.classList.toggle('open')));
}

// ---------- history / report ----------
function renderHistory() {
  const history = store.getHistory();
  const stats = historyStats(history);
  el('statAvgDl').textContent = formatMbps(stats.avgDownload);
  el('statBest').textContent = formatMbps(stats.bestDownload);
  el('statWorst').textContent = formatMbps(stats.worstDownload);
  const cmp = compareLatest(history);
  if (cmp?.download) {
    const pct = cmp.download.percent;
    const word = Math.abs(cmp.download.diff) < 0.05 ? t('noChange')
      : cmp.download.diff > 0 ? t('improved') : t('declined');
    el('historyCompare').textContent =
      `${t('latestVsPrevious')}: ${word}${pct != null ? ` (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% ${t('download')})` : ''}`;
  } else {
    el('historyCompare').textContent = '';
  }
  el('historyEmpty').classList.toggle('hidden', history.length > 0);
  el('btnClearHistory').classList.toggle('hidden', history.length === 0);
  el('historyList').innerHTML = history.map((r) => `
    <div class="history-item"><svg class="ic blue"><use href="#i-gauge"/></svg>
      <div class="history-main">
        <strong>${formatMbps(r.downloadMbps)} ${esc(t('mbps'))} ↓ · ${formatMbps(r.uploadMbps)} ${esc(t('mbps'))} ↑ · ${formatMs(r.pingMs)} ${esc(t('ms'))}</strong>
        <small>${esc(fmtDate(r.timestamp))}${r.ssid ? ` · ${esc(r.ssid)}` : ''}</small></div>
      <button type="button" class="del-btn" data-delete-id="${esc(r.id)}" aria-label="${esc(t('delete'))}">
        <svg class="ic"><use href="#i-trash"/></svg></button></div>`).join('');
  el('historyList').querySelectorAll('[data-delete-id]').forEach((b) =>
    b.addEventListener('click', () => {
      store.deleteHistory(b.getAttribute('data-delete-id'));
      renderHistory(); renderDashboard(); toast(t('toastDeleted'));
    }));
}
function buildReport() {
  const history = store.getHistory();
  const stats = historyStats(history);
  const lines = [
    `${t('reportTitle')} — ${fmtDate(Date.now())}`,
    `${t('statsAvg')}: ${formatMbps(stats.avgDownload)} ${t('mbps')} ↓ / ${formatMbps(stats.avgUpload)} ${t('mbps')} ↑ / ${formatMs(stats.avgPing)} ${t('ms')}`,
    `${t('statsBest')}: ${formatMbps(stats.bestDownload)} ${t('mbps')} · ${t('statsWorst')}: ${formatMbps(stats.worstDownload)} ${t('mbps')}`,
    '',
    ...history.map((r) => `${fmtDate(r.timestamp)} — ${formatMbps(r.downloadMbps)} ${t('mbps')} ↓, ${formatMbps(r.uploadMbps)} ${t('mbps')} ↑, ${formatMs(r.pingMs)} ${t('ms')}${r.ssid ? ` (${r.ssid})` : ''}`),
  ];
  return lines.join('\n');
}
async function exportReport() {
  const content = buildReport();
  if (isNative()) {
    try {
      await callNative('saveReport', { fileName: 'wifi-doctor-report.txt', content }, 15000);
      toast(t('reportSaved'));
      return;
    } catch { /* fall through to browser download */ }
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'wifi-doctor-report.txt'; a.click();
  URL.revokeObjectURL(url);
  toast(t('reportSaved'));
}
async function copyReport() {
  const content = buildReport();
  try {
    if (isNative()) await callNative('copyText', { text: content }, 10000);
    else await navigator.clipboard.writeText(content);
    toast(t('reportCopied'));
  } catch { toast(t('errorGeneric')); }
}
async function clearAllHistory() {
  if (!store.getHistory().length) { toast(t('historyEmpty')); return; }
  if (await confirmDialog(t('clearAllConfirm'))) {
    store.clearHistory(); renderHistory(); renderDashboard(); toast(t('toastCleared'));
  }
}

// ---------- premium / privacy ----------
function renderPremiumBenefits() {
  el('premiumBenefitsList').innerHTML =
    t('premiumBenefits').split('|').map((s) => `<li>${esc(s)}</li>`).join('');
  el('premiumActiveBanner').classList.toggle('hidden', !premium);
}
function renderPrivacy() {
  el('privacyBody').innerHTML =
    t('privacyBody').split('|').map((s) => `<p>${esc(s)}</p>`).join('');
}

// ---------- onboarding ----------
let obStep = 1;
function showObStep(n) {
  obStep = n;
  [1, 2, 3].forEach((i) => el(`obStep${i}`).classList.toggle('hidden', i !== n));
  el('obDots').querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', i < n));
}
function finishOnboarding() {
  store.setOnboarded();
  el('onboarding').classList.add('hidden');
}

// ---------- wiring ----------
function wire() {
  document.querySelectorAll('.tab').forEach((tab) =>
    tab.addEventListener('click', () => navigate(tab.getAttribute('data-tab'))));
  document.querySelectorAll('.back-btn').forEach((b) =>
    b.addEventListener('click', () => navigate(b.getAttribute('data-back-to') || 'more')));
  el('btnHeaderPremium').addEventListener('click', () => navigate('premium'));
  el('btnDashDiagnose').addEventListener('click', () => { navigate('diagnose'); runDiagnostics(); });
  el('btnDashSpeed').addEventListener('click', () => navigate('speed'));
  el('btnDashAnalyzer').addEventListener('click', () => navigate('analyzer'));
  el('btnDashTrouble').addEventListener('click', () => navigate('troubleshooting'));
  el('btnDashHistory').addEventListener('click', () => navigate('history'));
  el('btnDashRefresh').addEventListener('click', refreshWifi);
  el('btnSpeedStart').addEventListener('click', runSpeedTest);
  el('btnSpeedCancel').addEventListener('click', async () => {
    speedCancelling = true;
    try { await callNative('cancelSpeedTest', {}, 10000); } catch { /* test promise settles */ }
  });
  el('btnAnRefresh').addEventListener('click', refreshWifi);
  el('btnGrantPerm').addEventListener('click', async () => {
    if (!isNative()) { toast(t('openInApp')); return; }
    try {
      const r = await callNative('requestPermissions', {}, 60000);
      toast(r.granted || r.ssidPermissionGranted ? t('permissionGranted') : t('permissionDenied'));
    } catch { toast(t('permissionDenied')); }
    refreshWifi();
  });
  el('btnWifiSettings').addEventListener('click', async () => {
    if (!isNative()) { toast(t('openInApp')); return; }
    try { await callNative('openWifiSettings', {}, 10000); } catch { toast(t('errorGeneric')); }
  });
  el('btnRunDiag').addEventListener('click', runDiagnostics);
  el('btnMoreHistory').addEventListener('click', () => navigate('history'));
  el('btnMoreTrouble').addEventListener('click', () => navigate('troubleshooting'));
  el('btnMorePremium').addEventListener('click', () => navigate('premium'));
  el('btnMoreSettings').addEventListener('click', () => navigate('settings'));
  el('btnMorePrivacy').addEventListener('click', () => navigate('privacy'));
  el('btnClearHistory').addEventListener('click', clearAllHistory);
  el('btnSettingsClear').addEventListener('click', clearAllHistory);
  el('btnExport').addEventListener('click', exportReport);
  el('btnCopyReport').addEventListener('click', copyReport);
  el('btnSettingsPrivacy').addEventListener('click', () => navigate('privacy'));
  el('btnAppSettings').addEventListener('click', async () => {
    if (!isNative()) { toast(t('openInApp')); return; }
    try { await callNative('openAppSettings', {}, 10000); } catch { toast(t('errorGeneric')); }
  });
  // Honest premium button: no fake purchase flow in the web UI.
  el('btnPremium').addEventListener('click', () => toast(premium ? t('premiumActive') : t('premiumButton')));
  el('btnConfirmYes').addEventListener('click', () => closeConfirm(true));
  el('btnConfirmNo').addEventListener('click', () => closeConfirm(false));
  el('btnObNext1').addEventListener('click', () => showObStep(2));
  el('btnObNext2').addEventListener('click', () => showObStep(3));
  el('btnObStart').addEventListener('click', finishOnboarding);
  el('btnObSkip').addEventListener('click', finishOnboarding);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
}

// ---------- init ----------
async function init() {
  applyTheme();
  wire();
  applyI18n();
  setGauge(0);
  if (!store.isOnboarded()) { el('onboarding').classList.remove('hidden'); showObStep(1); }
  if (isNative()) {
    try {
      const info = await callNative('appInfo', {}, 10000);
      premium = !!info.premium;
      el('aboutVersion').textContent = info.versionName
        ? `${info.versionName} (${info.versionCode ?? ''})` : '—';
      renderPremiumBenefits();
    } catch { /* version stays — */ }
  }
  refreshWifi();
}
init();
