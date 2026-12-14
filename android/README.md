# WiFi Doctor — Android

Native Android shell (brand: Mhtidap). Package `com.yazid882.wifidoctor`,
version 1.0.0 (versionCode 1), minSdk 26, target/compile SDK 36.

## How it works

- Single Kotlin `MainActivity` hosting a WebView. The web app in `../web`
  is copied to `app/src/main/assets/` by `scripts/sync-assets.sh` and served
  by a custom `shouldInterceptRequest` handler over
  `https://appassets.androidplatform.net/assets/` — **no androidx.webkit**
  (that dependency crashed Calcul-crypto v1.0.0 on launch in the
  manually-built APK). Until `../web/index.html` exists, sync keeps the
  placeholder `assets/index.html` so the pipeline stays buildable.
- Edge-to-edge insets padding, adaptive icon (WiFi arcs + medical cross on
  soft blue), crash-log recorder dialog on next launch after a crash.
- Native bridge `window.WifiDoctorNative.call(action, paramsJson, callbackId)`
  → `window.__wdCallback(callbackId, jsonString)`; progress events via
  `window.__wdEvent(jsonString)`. Actions: `wifiInfo`,
  `requestPermissions`, `speedTest`, `cancelSpeedTest`, `diagnostics`,
  `copyText`, `saveReport` (Downloads via MediaStore), `openWifiSettings`,
  `openAppSettings`, `showInterstitial`, `appInfo`. Speed test = real
  measurements against `speed.cloudflare.com` (`__down`/`__up`, adaptive
  sizes, ~12s/10s caps) + TCP-connect ping to 1.1.1.1:443. All network off
  the UI thread; errors reply as `{error:{code,message}}`, never crash.

## Permissions

INTERNET, ACCESS_NETWORK_STATE, ACCESS_WIFI_STATE, AD_ID (AdMob),
NEARBY_WIFI_DEVICES (`neverForLocation`, API 33+, unlocks SSID) and
ACCESS_FINE_LOCATION with `maxSdkVersion=32` (SSID on older Android only;
no location permission at all on Android 13+). Nothing is requested at
startup — only via the bridge `requestPermissions` after the web UI
explains why.

## Ads (AdMob) — TEST IDs only in this build

- SDK `com.google.android.gms:play-services-ads:25.5.0`; adaptive banner
  below the WebView (collapses on no-fill, retry with backoff), preloaded
  interstitial shown only via bridge request, max once per 3 minutes,
  never during a speed test. Init is try/catch guarded.
- **Current IDs are Google's sample/test IDs** (app
  `ca-app-pub-3940256099942544~3347511713`, banner `…/6300978111`,
  interstitial `…/1033173712`). Safe to click; no revenue.
- Real release: create the WiFi Doctor app + banner + interstitial units in
  AdMob, then build with real IDs — Gradle:
  `-PadmobAppId=… -PadmobBannerId=… -PadmobInterstitialId=…`, or manual:
  `ADMOB_APP_ID=… ADMOB_BANNER_ID=… ADMOB_INTERSTITIAL_ID=… python3 scripts/build-manual.py`.
  Never click ads in a real-ads build (invalid clicks can suspend AdMob).
- Premium flag: SharedPreferences `wifi_doctor/premium` (default false);
  when true, banner hidden and interstitials skipped. **Play Billing is
  deliberately deferred to the Play release** to reduce launch risk — it
  will set this flag; ad gating already honours it.

## Build

Gradle (Android Studio): open `android/`, run `bash scripts/sync-assets.sh`
after web changes, then `assembleDebug` (AGP 8.13.2, Kotlin 2.3.21, JDK 17).

Manual (no Gradle daemon, as in this VM):

```bash
bash android/scripts/sync-assets.sh
python3 android/scripts/build-manual.py
# → android/build/outputs/WiFi-Doctor-1.0.0-TEST-ads.apk (debug-signed)
python3 android/scripts/build-aab.py   # Play bundle; needs bundletool,
                                       # sign with upload key via env
```

Manual pipeline resolves the ads dependency graph from Google Maven/Maven
Central, merges manifests, aapt2, Kotlin 2.3.21, d8 multidex, zipalign,
debug-signs with `~/workspace/.toolchains/debug.keystore` (override with
`DEBUG_KEYSTORE`). Debug-signed APKs install directly but are **not**
Play-uploadable; Play needs Farok's own upload key.
