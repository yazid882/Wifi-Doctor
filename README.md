<p align="center">
  <img src="docs/icon-512.png" alt="WiFi Doctor logo" width="160">
</p>

<h1 align="center">WiFi Doctor</h1>

<p align="center"><strong>Diagnose and fix your WiFi</strong><br>by <strong>Mhtidap</strong></p>

<p align="center">
  Real speed tests, a WiFi signal analyzer, one-tap connection diagnostics and
  step-by-step fixes — in English, French, Arabic and Moroccan Darija.
</p>

<div dir="rtl" lang="ary">

## بالدارجة 🇲🇦

**WiFi Doctor** هو تطبيق أندرويد كيعاونك تفهم وتصلّح مشاكل الويفي ديالك:
كيقيس السرعة الحقيقية ديال التحميل والرفع والبينغ، كيحلّل قوة الإشارة
(dBm) والنطاق وسرعة الرابط، وكيدير فحص كامل للاتصال (DNS، البينغ، ضياع
الحزم، البوابة، صفحة تسجيل الدخول) وكيعطيك نصائح عملية باش تحسّن الاتصال.
فيه حتى حلول خطوة بخطوة للمشاكل المعروفة، وسجلّ للقياسات مع الإحصائيات
وتصدير التقرير. التطبيق خدام بالإنجليزية والفرنسية والعربية والدارجة
المغربية، بالمظهر الفاتح والداكن. ما كاين حتى حساب، وما كيطلبش كلمة السر
ديال الويفي، والسجلّ كيبقى غير في التيليفون ديالك.

</div>

## Features

- **Speed test — real measurements.** Download, upload, ping and jitter are
  measured live against Cloudflare's speed-test endpoint
  (`speed.cloudflare.com`, adaptive transfer sizes) with a TCP-connect ping.
  Nothing is simulated: if a measurement cannot run, the app says so instead
  of inventing numbers.
- **WiFi analyzer.** Signal strength in dBm with a quality label and scale,
  network name (SSID), band (2.4 / 5 / 6 GHz), frequency, link speed, IP
  address, gateway and DNS servers, plus practical tips to improve coverage.
- **One-tap diagnostics.** Eight checks — connectivity, real internet access,
  captive portal (sign-in page), DNS resolution, latency, packet loss,
  gateway/router reachability and WiFi signal — each with a plain-language
  explanation, an overall verdict and tailored **recommendations** (move
  closer, switch band, restart the router, fix DNS, contact your provider…).
- **Troubleshooting guides.** Step-by-step fixes for 7 common problems:
  slow internet, weak signal, frequent disconnects, high ping in games/calls,
  connected but no internet, DNS errors and unstable connection.
- **History, statistics and export.** Every speed test is saved on-device
  (up to 100 entries) with average / best / worst download, latest-vs-previous
  comparison, and a shareable text report you can copy or save to Downloads.
- **4 languages, full RTL.** English, Français, العربية (formal Arabic) and
  الدارجة المغربية (Moroccan Darija), with correct right-to-left layout for
  Arabic and Darija.
- **Light & dark themes** (or follow the system).
- **Ads & Premium.** The free version shows a Google AdMob banner and an
  occasional interstitial (never during a test, at most once every 3 minutes).
  The build ships with Google's **test ad IDs** by default; real IDs are
  injected at build time (see below). **Premium** removes all ads; purchases
  are handled by Google Play in the Play release.

## Screenshots

<p align="center">
  <img src="docs/screenshots/dashboard.png" alt="Dashboard" width="240">
  <img src="docs/screenshots/speed-test.png" alt="Speed test" width="240">
  <img src="docs/screenshots/analyzer.png" alt="WiFi analyzer" width="240">
</p>
<p align="center">
  <img src="docs/screenshots/diagnostics.png" alt="Diagnostics" width="240">
  <img src="docs/screenshots/darija-rtl.png" alt="Moroccan Darija (RTL)" width="240">
  <img src="docs/screenshots/dark-mode.png" alt="Dark mode" width="240">
</p>

<p align="center"><em>Illustrative UI renders with sample values — your real
results depend on your own network. The app never displays fake
measurements.</em></p>

## Installation (APK)

1. Download `WiFi-Doctor-1.0.0.apk` (or the latest release APK) to your phone.
2. Requires **Android 8.0 (API 26) or newer**.
3. Open the file and allow **“Install unknown apps”** for your browser/file
   manager when Android asks (Settings → Apps → Special access → Install
   unknown apps). This is only needed for direct APK installs outside Google
   Play.
4. Tap **Install**, then open WiFi Doctor and pick your language.

> Builds produced by the manual pipeline are debug-signed: perfect for direct
> installation and testing, but not uploadable to Google Play. A Play release
> must be signed with your own upload key.

## Building from source

### Option A — Android Studio / Gradle

Requirements: JDK 17, Android SDK (compile/target SDK 36).

```bash
bash android/scripts/sync-assets.sh   # copy web/ into the Android assets
# then open the android/ folder in Android Studio and Run,
# or from the command line:
cd android && ./gradlew assembleDebug
```

### Option B — Manual pipeline (no Gradle daemon)

```bash
bash android/scripts/sync-assets.sh
python3 android/scripts/build-manual.py
# → android/build/outputs/WiFi-Doctor-1.0.0-TEST-ads.apk (debug-signed)
python3 android/scripts/build-aab.py   # Play bundle; sign with your upload key
```

Run `sync-assets.sh` again after any change under `web/`.

### AdMob IDs (test → real)

The repository defaults to Google's sample/test ad IDs — safe to click, no
revenue. For a real release, create the app and ad units in AdMob and inject
the real IDs **at build time only**:

```bash
# Gradle
./gradlew assembleRelease \
  -PadmobAppId=ca-app-pub-XXXX~YYYY \
  -PadmobBannerId=ca-app-pub-XXXX/ZZZZ \
  -PadmobInterstitialId=ca-app-pub-XXXX/WWWW

# Manual pipeline
ADMOB_APP_ID=ca-app-pub-XXXX~YYYY \
ADMOB_BANNER_ID=ca-app-pub-XXXX/ZZZZ \
ADMOB_INTERSTITIAL_ID=ca-app-pub-XXXX/WWWW \
python3 android/scripts/build-manual.py
```

**Never commit real ad IDs, secrets, keystores or signing keys to the
repository**, and never click ads in a real-ads build (invalid clicks can get
an AdMob account suspended).

## Permissions explained

| Permission | Why |
|---|---|
| `INTERNET` | Speed test, diagnostics and ads. |
| `ACCESS_NETWORK_STATE` | Detect connection type and whether internet really works. |
| `ACCESS_WIFI_STATE` | Read WiFi signal (dBm), band, frequency and link speed. |
| `NEARBY_WIFI_DEVICES` (Android 13+, `neverForLocation`) | Unlocks the WiFi network name (SSID). Location is never derived from WiFi. |
| `ACCESS_FINE_LOCATION` (Android 12 and below only, `maxSdkVersion=32`) | Older Android versions require it to reveal the SSID. It is not present at all on Android 13+, and location is never tracked or stored. |
| `AD_ID` | Google AdMob advertising ID for the free version's ads. |

Nothing is requested at startup: the SSID permission is asked for only after
the app explains why, and the analyzer keeps working (without the network
name) if you decline.

## Privacy

No accounts, no WiFi passwords, no tracking by us. Test history stays on your
device; speed tests exchange test data with Cloudflare; the free version's
AdMob ads may use the advertising ID. Full details:
[docs/privacy-policy.html](docs/privacy-policy.html).

## Architecture

```
web/                 Vanilla JS UI (ES modules, no dependencies)
  index.html         All screens: dashboard, speed, analyzer, diagnostics,
                     troubleshooting, history, settings, premium, privacy
  css/style.css      Light/dark via CSS variables, RTL aware
  js/app.js          UI controller, navigation, interstitial policy
  js/native.js       Bridge wrapper (callNative / onNativeEvent)
  js/i18n.js         en / fr / ar / ary dictionaries (220 keys each)
  js/logic.js        Pure, Node-testable logic (scoring, verdicts, stats)
  js/store.js        localStorage: language, theme, history (≤100)
  icons/icon.svg     Logo (WiFi arcs + medical cross)
android/             Native shell: single Kotlin MainActivity + WebView
  app/src/main/java/com/yazid882/wifidoctor/MainActivity.kt
  scripts/           sync-assets.sh, build-manual.py, build-aab.py
tests/               Node test suite for the pure logic
docs/                Icon, feature graphic, screenshots, privacy policy
```

The Android app (`com.yazid882.wifidoctor`, minSdk 26, target SDK 36) serves
the web UI from app assets and exposes a small native bridge
(`wifiInfo`, `speedTest`, `diagnostics`, `requestPermissions`, `saveReport`,
`showInterstitial`, …) for the measurements a browser cannot make. Opened in a
desktop browser, live-measurement screens show an honest “open in the Android
app” message instead of fake data.

## Testing

```bash
npm test
```

Node's built-in test runner checks the pure logic, i18n key parity across all
four languages, Darija phrases, and that every element id / translation key
referenced from JS exists. CI runs the same suite on every push and pull
request (`.github/workflows/test.yml`).

## Limitations

- **SSID needs permission.** Without the nearby-WiFi (or, on old Android,
  location) permission, Android hides the network name; everything else still
  works.
- **No fake measurements.** In a desktop browser — or when a check cannot
  run — the app shows a limitation message rather than invented values.
- Speed results depend on your line, router, distance and other devices;
  test near the router and pause downloads for the most accurate numbers.
- Premium purchasing is wired to Google Play Billing in the Play release;
  the ad-removal flag already exists in the app.

## License

[MIT](LICENSE) © Mhtidap / Farok.

---

<p align="center">Made with ❤️ in Morocco by <strong>Mhtidap</strong></p>
