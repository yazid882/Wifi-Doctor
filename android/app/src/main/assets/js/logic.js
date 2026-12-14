// Pure logic for WiFi Doctor — no DOM, no storage. Node-testable.

/** Map RSSI dBm to quality. Boundaries: >=-50 excellent, >=-60 good,
 *  >=-70 fair, >=-80 weak, below veryWeak. Null/invalid -> unknown. */
export function signalQuality(rssi) {
  if (rssi === null || rssi === undefined || !Number.isFinite(Number(rssi))) {
    return { key: 'qualityUnknown', level: 0, bars: 0 };
  }
  const v = Number(rssi);
  if (v >= -50) return { key: 'qualityExcellent', level: 4, bars: 4 };
  if (v >= -60) return { key: 'qualityGood', level: 3, bars: 3 };
  if (v >= -70) return { key: 'qualityFair', level: 2, bars: 2 };
  if (v >= -80) return { key: 'qualityWeak', level: 1, bars: 1 };
  return { key: 'qualityVeryWeak', level: 0, bars: 0 };
}

export function formatMbps(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  if (n >= 100) return n.toFixed(0);
  if (n >= 10) return n.toFixed(1);
  return n.toFixed(2);
}

export function formatMs(v) {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  return String(Math.round(Number(v)));
}

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || !Number.isFinite(Number(bytes))) return '—';
  const n = Number(bytes);
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function bandLabel(band, frequencyMhz) {
  if (band === '2.4' || band === '5' || band === '6') return `${band} GHz`;
  const f = Number(frequencyMhz);
  if (Number.isFinite(f) && f > 0) {
    if (f < 3000) return '2.4 GHz';
    if (f < 5900) return '5 GHz';
    return '6 GHz';
  }
  return '—';
}

/** records: [{timestamp, downloadMbps, uploadMbps, pingMs, ...}] newest first or any order. */
export function historyStats(records) {
  const list = Array.isArray(records) ? records.filter((r) => r && Number.isFinite(Number(r.downloadMbps))) : [];
  if (!list.length) return { count: 0, avgDownload: null, avgUpload: null, avgPing: null, bestDownload: null, worstDownload: null };
  const avg = (key) => {
    const vals = list.map((r) => Number(r[key])).filter(Number.isFinite);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  const dls = list.map((r) => Number(r.downloadMbps));
  return {
    count: list.length,
    avgDownload: avg('downloadMbps'),
    avgUpload: avg('uploadMbps'),
    avgPing: avg('pingMs'),
    bestDownload: Math.max(...dls),
    worstDownload: Math.min(...dls),
  };
}

/** Compare newest vs second-newest (by timestamp). Returns deltas or null. */
export function compareLatest(records) {
  if (!Array.isArray(records) || records.length < 2) return null;
  const sorted = [...records].sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
  const [latest, previous] = sorted;
  const delta = (key) => {
    const a = Number(latest[key]); const b = Number(previous[key]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    return { diff: a - b, percent: b === 0 ? null : ((a - b) / Math.abs(b)) * 100 };
  };
  return {
    latest, previous,
    download: delta('downloadMbps'),
    upload: delta('uploadMbps'),
    ping: delta('pingMs'),
  };
}

/**
 * recommendations(input) -> [{key, severity:'info'|'warn'|'fail'}]
 * input may combine diagnostics + wifi + speed fields (all optional):
 * {connected, validatedInternet, captivePortal, dns:{ok}, latency:{avgMs,lossPercent,jitterMs},
 *  gateway:{reachable}, wifi:{rssiDbm,band}, rssiDbm, downloadMbps, pingMs}
 */
export function recommendations(input = {}) {
  const recs = [];
  const add = (key, severity) => { if (!recs.some((r) => r.key === key)) recs.push({ key, severity }); };
  const rssi = input.wifi?.rssiDbm ?? input.rssiDbm ?? null;
  const band = input.wifi?.band ?? input.band ?? null;
  const ping = input.latency?.avgMs ?? input.pingMs ?? null;
  const loss = input.latency?.lossPercent ?? null;
  const jitter = input.latency?.jitterMs ?? null;

  if (input.connected === false) { add('recNoInternet', 'fail'); add('recRestartRouter', 'warn'); return recs; }
  if (input.captivePortal) add('recCaptive', 'fail');
  if (input.validatedInternet === false && !input.captivePortal) add('recNoInternet', 'fail');
  if (input.dns && input.dns.ok === false) add('recDnsFail', 'fail');
  if (input.gateway && input.gateway.reachable === false) add('recGatewayUnreachable', 'fail');
  if (rssi !== null && rssi !== undefined && Number.isFinite(Number(rssi))) {
    if (Number(rssi) < -70) { add('recWeakSignal', 'warn'); add('recMoveCloser', 'warn'); }
    else if (Number(rssi) < -60 && band === '2.4') add('recUse5Ghz', 'info');
  }
  if (ping !== null && Number(ping) > 150) add('recHighPing', 'warn');
  else if (ping !== null && Number(ping) > 80) add('recHighPing', 'info');
  if (loss !== null && Number(loss) > 5) add('recPacketLoss', 'fail');
  else if (loss !== null && Number(loss) > 1) add('recPacketLoss', 'warn');
  if (jitter !== null && Number(jitter) > 30) add('recUnstable', 'warn');
  if (Number.isFinite(Number(input.downloadMbps)) && input.downloadMbps !== null && input.downloadMbps !== undefined && Number(input.downloadMbps) < 5) {
    add('recSlowDownload', 'warn'); add('recRestartRouter', 'info');
  }
  if (!recs.length) add('recAllGood', 'info');
  return recs;
}

/** Overall verdict i18n key from diagnostics-ish input. */
export function diagnosisVerdict(input = {}) {
  if (input.connected === false) return 'verdictOffline';
  if (input.captivePortal || input.validatedInternet === false) return 'verdictPoor';
  if (input.dns && input.dns.ok === false) return 'verdictPoor';
  const rssi = input.wifi?.rssiDbm ?? input.rssiDbm ?? null;
  const ping = input.latency?.avgMs ?? input.pingMs ?? null;
  const loss = input.latency?.lossPercent ?? null;
  let score = 100;
  if (rssi !== null && Number.isFinite(Number(rssi))) {
    if (Number(rssi) < -80) score -= 40; else if (Number(rssi) < -70) score -= 25;
    else if (Number(rssi) < -60) score -= 10;
  }
  if (ping !== null && Number.isFinite(Number(ping))) {
    if (Number(ping) > 150) score -= 30; else if (Number(ping) > 80) score -= 15;
    else if (Number(ping) > 40) score -= 5;
  }
  if (loss !== null && Number.isFinite(Number(loss))) {
    if (Number(loss) > 5) score -= 35; else if (Number(loss) > 1) score -= 15;
  }
  if (input.gateway && input.gateway.reachable === false) score -= 30;
  if (score >= 90) return 'verdictExcellent';
  if (score >= 75) return 'verdictGood';
  if (score >= 50) return 'verdictFair';
  return 'verdictPoor';
}

/** Gauge fraction 0..1 on a log scale, max ~500 Mbps. */
export function gaugeFraction(mbps) {
  const n = Number(mbps);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(1, Math.log10(1 + n) / Math.log10(501));
}
