package com.yazid882.wifidoctor

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.wifi.WifiInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.google.android.gms.ads.AdError
import com.google.android.gms.ads.AdListener
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.AdSize
import com.google.android.gms.ads.AdView
import com.google.android.gms.ads.FullScreenContentCallback
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import com.google.android.gms.ads.interstitial.InterstitialAd
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.PrintWriter
import java.io.StringWriter
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs

/**
 * WiFi Doctor (brand: Mhtidap) Android shell.
 *
 * Single Activity hosting a WebView that loads the bundled web app from
 * assets, served by our own shouldInterceptRequest handler over the secure
 * https://appassets.androidplatform.net origin (NO androidx.webkit — see
 * Calcul-crypto v1.0.0 launch crash: WebViewAssetLoader referenced a
 * missing androidx.core class in the manually-built APK).
 *
 * Native bridge: window.WifiDoctorNative.call(action, paramsJson, callbackId)
 * replies via window.__wdCallback(callbackId, jsonString); progress via
 * window.__wdEvent(jsonString). All network work runs off the UI thread,
 * callbacks are delivered on the UI thread, and every bridge action is
 * exception-guarded so it replies with an error JSON instead of crashing.
 *
 * Ads: AdMob adaptive banner below the WebView (collapses on no-fill) plus a
 * preloaded interstitial shown only on explicit bridge request, capped to
 * once per 3 minutes, never during a speed test, never for premium users.
 * IDs in this build are Google TEST IDs (see build.gradle.kts / README).
 * Ads setup is try/catch guarded: ads must never break the app.
 *
 * Premium: SharedPreferences flag "premium" (default false). Play Billing
 * is deliberately deferred to the Play release to reduce launch risk; when
 * billing lands it will set this flag and the ad gating already honours it.
 *
 * A crash safety net records any uncaught exception to filesDir/crash.log;
 * the next launch shows it with copy/dismiss instead of a silent exit.
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView
    private var adView: AdView? = null
    private var adContainer: FrameLayout? = null
    private var adRetryCount = 0
    private val adHandler = android.os.Handler(android.os.Looper.getMainLooper())

    private var interstitialAd: InterstitialAd? = null
    @Volatile private var interstitialLoading = false
    @Volatile private var lastInterstitialShownAt = 0L

    @Volatile private var speedTestRunning = false
    @Volatile private var speedTestCancelled = false
    /** True while a speed test runs: interstitials are blocked meanwhile. */
    @Volatile private var adsBlocked = false

    private val pendingPermissionCallbacks = mutableListOf<String>()

    private val prefs by lazy { getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE) }
    private val isPremium: Boolean get() = prefs.getBoolean(KEY_PREMIUM, false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        installCrashHandler()
        try {
            setupWebView(savedInstanceState)
            showPreviousCrashIfAny()
        } catch (t: Throwable) {
            writeCrashLog(t)
            showErrorScreen(t)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView(savedInstanceState: Bundle?) {
        window.statusBarColor = Color.parseColor(BRAND_DARK)
        window.navigationBarColor = Color.parseColor(BRAND_DARK)

        webView = WebView(this)
        webView.layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        )
        webView.setBackgroundColor(Color.parseColor(BRAND_DARK))

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true // IndexedDB (history / settings)
            allowContentAccess = true
            allowFileAccess = false // assets served over the appassets origin
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            loadsImagesAutomatically = true
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            mediaPlaybackRequiresUserGesture = true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                safeBrowsingEnabled = true
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val url = request.url
                if (url.host != APP_ASSETS_DOMAIN) return null
                return serveAsset(url.path)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val url = request.url
                if (url.host == APP_ASSETS_DOMAIN) return false
                if (url.scheme == "http" || url.scheme == "https") {
                    return try {
                        startActivity(Intent(Intent.ACTION_VIEW, url))
                        true
                    } catch (e: Exception) {
                        true
                    }
                }
                return true
            }
        }
        webView.webChromeClient = WebChromeClient()
        webView.addJavascriptInterface(WifiDoctorBridge(), "WifiDoctorNative")

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor(BRAND_DARK))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        root.addView(webView)
        adContainer = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            visibility = View.GONE
        }
        root.addView(adContainer)

        // Edge-to-edge is enforced for targetSdk 35+: pad the ROOT by the
        // system-bar insets so the WebView stays below the status bar and
        // the banner sits above the navigation bar.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
        }
        root.setOnApplyWindowInsetsListener { view, insets ->
            val bars = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                insets.getInsets(WindowInsets.Type.systemBars())
            } else {
                @Suppress("DEPRECATION")
                android.graphics.Insets.of(
                    insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight, insets.systemWindowInsetBottom
                )
            }
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        setContentView(root)
        root.requestApplyInsets()
        setupAds()

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl("https://$APP_ASSETS_DOMAIN/assets/index.html")
        }
    }

    // ---- Ads --------------------------------------------------------------

    private fun setupAds() {
        if (isPremium) {
            adContainer?.visibility = View.GONE
            return
        }
        try {
            MobileAds.initialize(this) {
                runOnUiThread { loadInterstitial() }
            }
            setupBannerAd()
        } catch (t: Throwable) {
            adContainer?.visibility = View.GONE
        }
    }

    private fun setupBannerAd() {
        try {
            val container = adContainer ?: return
            val ad = AdView(this)
            ad.adUnitId = BuildConfig.ADMOB_BANNER_ID
            val widthDp = (resources.displayMetrics.widthPixels /
                resources.displayMetrics.density).toInt()
            ad.setAdSize(
                AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(this, widthDp)
            )
            ad.layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            ad.adListener = object : AdListener() {
                override fun onAdLoaded() {
                    adRetryCount = 0
                    if (!isPremium) container.visibility = View.VISIBLE
                }

                override fun onAdFailedToLoad(error: LoadAdError) {
                    // No fill / offline: collapse (no blank gap), retry with
                    // backoff capped at 5 minutes.
                    container.visibility = View.GONE
                    adRetryCount++
                    val delayMs = minOf(30_000L * adRetryCount, 300_000L)
                    adHandler.postDelayed({
                        try {
                            if (!isPremium) ad.loadAd(AdRequest.Builder().build())
                        } catch (ignored: Exception) {
                        }
                    }, delayMs)
                }
            }
            container.addView(ad)
            adView = ad
            ad.loadAd(AdRequest.Builder().build())
        } catch (t: Throwable) {
            adContainer?.visibility = View.GONE
        }
    }

    private fun loadInterstitial() {
        if (isPremium || interstitialAd != null || interstitialLoading) return
        interstitialLoading = true
        try {
            InterstitialAd.load(
                this,
                BuildConfig.ADMOB_INTERSTITIAL_ID,
                AdRequest.Builder().build(),
                object : InterstitialAdLoadCallback() {
                    override fun onAdLoaded(ad: InterstitialAd) {
                        interstitialLoading = false
                        interstitialAd = ad
                        ad.fullScreenContentCallback =
                            object : FullScreenContentCallback() {
                                override fun onAdDismissedFullScreenContent() {
                                    interstitialAd = null
                                    loadInterstitial()
                                }

                                override fun onAdFailedToShowFullScreenContent(
                                    error: AdError
                                ) {
                                    interstitialAd = null
                                    loadInterstitial()
                                }
                            }
                    }

                    override fun onAdFailedToLoad(error: LoadAdError) {
                        interstitialLoading = false
                        interstitialAd = null
                    }
                }
            )
        } catch (t: Throwable) {
            interstitialLoading = false
        }
    }

    /** Bridge showInterstitial: honours premium, speed-test block, 3-min cap. */
    private fun showInterstitialAction(callbackId: String) {
        runOnUiThread {
            var shown = false
            try {
                val now = System.currentTimeMillis()
                val ad = interstitialAd
                if (!isPremium && !adsBlocked && !speedTestRunning && ad != null &&
                    now - lastInterstitialShownAt >= INTERSTITIAL_CAP_MS
                ) {
                    lastInterstitialShownAt = now
                    interstitialAd = null
                    ad.show(this)
                    shown = true
                } else if (ad == null) {
                    loadInterstitial() // preload for next time
                }
            } catch (t: Throwable) {
                shown = false
            }
            reply(callbackId, JSONObject().put("shown", shown))
        }
    }

    // ---- Asset serving ----------------------------------------------------

    private fun serveAsset(rawPath: String?): WebResourceResponse {
        val path = rawPath ?: return notFound()
        if (!path.startsWith("/assets/")) return notFound()
        var rel = path.removePrefix("/assets/")
        if (rel.isEmpty() || rel.endsWith("/")) rel += "index.html"
        val segments = rel.split("/")
        if (segments.any { it.isEmpty() || it == "." || it == ".." || it.contains('\\') }) {
            return notFound()
        }
        val assetPath = segments.joinToString("/")
        val mime = mimeTypeFor(assetPath)
        val encoding = if (mime.startsWith("text/") ||
            mime == "application/javascript" ||
            mime == "application/json" ||
            mime == "application/manifest+json" ||
            mime == "image/svg+xml"
        ) "UTF-8" else null
        return try {
            WebResourceResponse(
                mime, encoding, 200, "OK",
                mapOf(
                    "Cache-Control" to "no-store",
                    "Access-Control-Allow-Origin" to "*"
                ),
                assets.open(assetPath)
            )
        } catch (e: Exception) {
            notFound()
        }
    }

    private fun notFound(): WebResourceResponse = WebResourceResponse(
        "text/plain", "UTF-8", 404, "Not Found",
        mapOf("Cache-Control" to "no-store"),
        ByteArrayInputStream("Not found".toByteArray(Charsets.UTF_8))
    )

    private fun mimeTypeFor(path: String): String =
        when (path.substringAfterLast('.', "").lowercase(Locale.US)) {
            "html", "htm" -> "text/html"
            "css" -> "text/css"
            "js", "mjs" -> "application/javascript"
            "json" -> "application/json"
            "webmanifest" -> "application/manifest+json"
            "svg" -> "image/svg+xml"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "gif" -> "image/gif"
            "webp" -> "image/webp"
            "ico" -> "image/x-icon"
            "woff" -> "font/woff"
            "woff2" -> "font/woff2"
            "ttf" -> "font/ttf"
            "txt", "md" -> "text/plain"
            else -> "application/octet-stream"
        }

    // ---- Bridge plumbing --------------------------------------------------

    /** Deliver a bridge reply on the UI thread, safely escaped. */
    private fun reply(callbackId: String, json: JSONObject) {
        val script = "window.__wdCallback && window.__wdCallback(" +
            JSONObject.quote(callbackId) + "," + JSONObject.quote(json.toString()) + ")"
        runOnUiThread {
            try {
                if (::webView.isInitialized) webView.evaluateJavascript(script, null)
            } catch (ignored: Exception) {
            }
        }
    }

    private fun replyError(callbackId: String, code: String, message: String) {
        reply(
            callbackId,
            JSONObject().put(
                "error",
                JSONObject().put("code", code).put("message", message)
            )
        )
    }

    /** Emit a progress / permission event to the web UI. */
    private fun emitEvent(json: JSONObject) {
        val script = "window.__wdEvent && window.__wdEvent(" +
            JSONObject.quote(json.toString()) + ")"
        runOnUiThread {
            try {
                if (::webView.isInitialized) webView.evaluateJavascript(script, null)
            } catch (ignored: Exception) {
            }
        }
    }

    inner class WifiDoctorBridge {
        @JavascriptInterface
        fun call(action: String, paramsJson: String, callbackId: String) {
            val params = try {
                if (paramsJson.isBlank()) JSONObject() else JSONObject(paramsJson)
            } catch (e: Exception) {
                JSONObject()
            }
            try {
                when (action) {
                    "wifiInfo" -> background { reply(callbackId, wifiInfoJson()) }
                    "requestPermissions" -> requestPermissionsAction(callbackId)
                    "speedTest" -> speedTestAction(callbackId)
                    "cancelSpeedTest" -> {
                        speedTestCancelled = true
                        reply(callbackId, JSONObject().put("ok", true))
                    }
                    "diagnostics" -> background { reply(callbackId, diagnosticsJson()) }
                    "copyText" -> copyTextAction(params, callbackId)
                    "saveReport" -> background { saveReportAction(params, callbackId) }
                    "openWifiSettings" -> openWifiSettingsAction(callbackId)
                    "openAppSettings" -> openAppSettingsAction(callbackId)
                    "showInterstitial" -> showInterstitialAction(callbackId)
                    "appInfo" -> reply(
                        callbackId,
                        JSONObject()
                            .put("versionName", BuildConfig.VERSION_NAME)
                            .put("versionCode", BuildConfig.VERSION_CODE)
                            .put("premium", isPremium)
                    )
                    else -> replyError(callbackId, "UNKNOWN_ACTION", "Unknown action: $action")
                }
            } catch (t: Throwable) {
                replyError(callbackId, "SERVER", t.message ?: "Native error")
            }
        }
    }

    private fun background(block: () -> Unit) {
        Thread {
            try {
                block()
            } catch (t: Throwable) {
                // Individual actions reply with their own error JSON where a
                // callbackId is known; this is only a last-resort guard.
            }
        }.apply { isDaemon = true }.start()
    }

    // ---- Permissions ------------------------------------------------------
    // No permission is requested at startup. The web UI explains first, then
    // calls requestPermissions. API 33+: NEARBY_WIFI_DEVICES (declared with
    // neverForLocation) unlocks the SSID. Below 33: ACCESS_FINE_LOCATION
    // (declared with maxSdkVersion=32, so Play sees no location permission
    // on modern Android).

    private fun hasPermission(permission: String): Boolean =
        checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun ssidPermissionGranted(): Boolean =
        if (Build.VERSION.SDK_INT >= 33) {
            hasPermission(PERM_NEARBY_WIFI) || hasPermission(PERM_FINE_LOCATION)
        } else {
            hasPermission(PERM_FINE_LOCATION)
        }

    private fun requestPermissionsAction(callbackId: String) {
        val needed = if (Build.VERSION.SDK_INT >= 33) {
            arrayOf(PERM_NEARBY_WIFI)
        } else {
            arrayOf(PERM_FINE_LOCATION)
        }.filter { !hasPermission(it) }.toTypedArray()

        if (needed.isEmpty()) {
            val granted = ssidPermissionGranted()
            emitEvent(
                JSONObject()
                    .put("type", "permissionResult")
                    .put("granted", granted)
                    .put("ssidPermissionGranted", granted)
            )
            reply(
                callbackId,
                JSONObject().put("granted", granted)
                    .put("ssidPermissionGranted", granted)
            )
            return
        }
        synchronized(pendingPermissionCallbacks) {
            pendingPermissionCallbacks.add(callbackId)
        }
        runOnUiThread {
            try {
                requestPermissions(needed, REQUEST_PERMISSIONS)
            } catch (e: Exception) {
                val pending = drainPendingPermissionCallbacks()
                val granted = ssidPermissionGranted()
                pending.forEach {
                    reply(
                        it,
                        JSONObject().put("granted", granted)
                            .put("ssidPermissionGranted", granted)
                    )
                }
            }
        }
    }

    private fun drainPendingPermissionCallbacks(): List<String> =
        synchronized(pendingPermissionCallbacks) {
            val copy = pendingPermissionCallbacks.toList()
            pendingPermissionCallbacks.clear()
            copy
        }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQUEST_PERMISSIONS) return
        val granted = ssidPermissionGranted()
        emitEvent(
            JSONObject()
                .put("type", "permissionResult")
                .put("granted", granted)
                .put("ssidPermissionGranted", granted)
        )
        drainPendingPermissionCallbacks().forEach {
            reply(
                it,
                JSONObject().put("granted", granted)
                    .put("ssidPermissionGranted", granted)
            )
        }
    }

    // ---- Wi-Fi / network info ---------------------------------------------

    private fun intToIp(value: Int): String? {
        if (value == 0) return null
        return String.format(
            Locale.US, "%d.%d.%d.%d",
            value and 0xff, value shr 8 and 0xff,
            value shr 16 and 0xff, value shr 24 and 0xff
        )
    }

    private fun wifiInfoJson(): JSONObject {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val network = cm.activeNetwork
        val caps = network?.let { cm.getNetworkCapabilities(it) }
        val linkProps = network?.let { cm.getLinkProperties(it) }

        val transport = when {
            caps == null -> "none"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "other"
            else -> "other"
        }
        val connected = network != null && caps != null &&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        val validated = caps?.hasCapability(
            NetworkCapabilities.NET_CAPABILITY_VALIDATED
        ) == true
        val captive = caps?.hasCapability(
            NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL
        ) == true

        // Wi-Fi details: prefer WifiInfo from NetworkCapabilities
        // transportInfo (API 31+), fall back to WifiManager.connectionInfo.
        var wifiInfo: WifiInfo? = null
        if (transport == "wifi") {
            if (Build.VERSION.SDK_INT >= 31) {
                wifiInfo = caps?.transportInfo as? WifiInfo
            }
            if (wifiInfo == null) {
                @Suppress("DEPRECATION")
                wifiInfo = (applicationContext.getSystemService(Context.WIFI_SERVICE)
                    as? WifiManager)?.connectionInfo
            }
        }

        var ssid: String? = null
        var rssi: Int? = null
        var frequency: Int? = null
        var linkSpeed: Int? = null
        if (wifiInfo != null) {
            @Suppress("DEPRECATION")
            val rawSsid = wifiInfo.ssid?.trim()?.removeSurrounding("\"")
            ssid = if (rawSsid.isNullOrBlank() || rawSsid == "<unknown ssid>") {
                null
            } else {
                rawSsid
            }
            if (wifiInfo.rssi in -120..0 && wifiInfo.rssi != 0) rssi = wifiInfo.rssi
            if (wifiInfo.frequency > 0) frequency = wifiInfo.frequency
            if (wifiInfo.linkSpeed > 0) linkSpeed = wifiInfo.linkSpeed
        }
        val band = when {
            frequency == null -> null
            frequency in 2400..2500 -> "2.4"
            frequency in 4900..5924 -> "5"
            frequency in 5925..7125 -> "6"
            else -> null
        }
        val signalLevel = rssi?.let {
            when {
                it >= -50 -> 4
                it >= -60 -> 3
                it >= -70 -> 2
                it >= -80 -> 1
                else -> 0
            }
        }

        // IP / gateway / DNS from LinkProperties, DHCP as fallback.
        var ipAddress: String? = linkProps?.linkAddresses
            ?.firstOrNull { it.address is Inet4Address }
            ?.address?.hostAddress
        var gateway: String? = linkProps?.routes
            ?.firstOrNull { it.isDefaultRoute && it.gateway != null }
            ?.gateway?.hostAddress
        val dnsServers = JSONArray()
        linkProps?.dnsServers?.forEach { dns ->
            dns.hostAddress?.let { dnsServers.put(it) }
        }
        if (transport == "wifi" &&
            (ipAddress == null || gateway == null || dnsServers.length() == 0)
        ) {
            @Suppress("DEPRECATION")
            val dhcp = (applicationContext.getSystemService(Context.WIFI_SERVICE)
                as? WifiManager)?.dhcpInfo
            if (dhcp != null) {
                if (ipAddress == null) ipAddress = intToIp(dhcp.ipAddress)
                if (gateway == null) gateway = intToIp(dhcp.gateway)
                if (dnsServers.length() == 0) {
                    intToIp(dhcp.dns1)?.let { dnsServers.put(it) }
                    intToIp(dhcp.dns2)?.let { dnsServers.put(it) }
                }
            }
        }

        return JSONObject()
            .put("connected", connected)
            .put("transport", transport)
            .put("validatedInternet", validated)
            .put("ssid", ssid ?: JSONObject.NULL)
            .put("ssidPermissionGranted", ssidPermissionGranted())
            .put("rssiDbm", rssi ?: JSONObject.NULL)
            .put("signalLevel", signalLevel ?: JSONObject.NULL)
            .put("frequencyMhz", frequency ?: JSONObject.NULL)
            .put("band", band ?: JSONObject.NULL)
            .put("linkSpeedMbps", linkSpeed ?: JSONObject.NULL)
            .put("ipAddress", ipAddress ?: JSONObject.NULL)
            .put("gateway", gateway ?: JSONObject.NULL)
            .put("dnsServers", dnsServers)
            .put("isCaptivePortal", captive)
    }

    // ---- Speed test -------------------------------------------------------
    // Real measurements only, against Cloudflare's public speed endpoints:
    // ping = timed TCP connects to 1.1.1.1:443; download = streamed GET
    // __down with adaptive sizes; upload = POST __up with generated payload.

    private class SpeedException(val code: String, message: String) :
        Exception(message)

    private data class PingResult(val samplesMs: List<Double>, val failures: Int)

    private fun tcpPing(count: Int, timeoutMs: Int, checkCancel: Boolean): PingResult {
        val samples = mutableListOf<Double>()
        var failures = 0
        repeat(count) {
            if (checkCancel && speedTestCancelled) {
                throw SpeedException("CANCELLED", "Speed test cancelled")
            }
            val start = System.nanoTime()
            try {
                Socket().use { socket ->
                    socket.connect(InetSocketAddress(PING_HOST, 443), timeoutMs)
                }
                samples.add((System.nanoTime() - start) / 1_000_000.0)
            } catch (e: Exception) {
                failures++
            }
        }
        return PingResult(samples, failures)
    }

    private fun jitterOf(samples: List<Double>): Double {
        if (samples.size < 2) return 0.0
        var sum = 0.0
        for (i in 1 until samples.size) sum += abs(samples[i] - samples[i - 1])
        return sum / (samples.size - 1)
    }

    private fun round2(value: Double): Double =
        Math.round(value * 100.0) / 100.0

    private fun speedProgress(
        phase: String,
        currentMbps: Double? = null,
        pingMs: Double? = null,
        bytes: Long? = null
    ) {
        val event = JSONObject()
            .put("type", "speed")
            .put("action", "speedTest")
            .put("phase", phase)
            .put(
                "progress", when (phase) {
                    "ping" -> if (pingMs != null) 0.15 else 0.05
                    "download" -> if (bytes != null) 0.55 else 0.35
                    "upload" -> if (bytes != null) 0.95 else 0.75
                    else -> 0.0
                }
            )
        if (currentMbps != null) event.put("currentMbps", round2(currentMbps))
        if (pingMs != null) event.put("pingMs", round2(pingMs))
        if (bytes != null) event.put("bytes", bytes)
        emitEvent(event)
    }

    private fun openSpeedConnection(url: String): HttpURLConnection {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 5_000
        conn.readTimeout = 5_000
        conn.useCaches = false
        conn.setRequestProperty("User-Agent", "WiFiDoctor/1.0")
        conn.setRequestProperty("Accept-Encoding", "identity")
        conn.setRequestProperty("Cache-Control", "no-cache")
        return conn
    }

    /** Adaptive download; returns (bytes, elapsedMs). */
    private fun measureDownload(): Pair<Long, Long> {
        val sizes = longArrayOf(
            1_000_000, 5_000_000, 10_000_000, 25_000_000, 25_000_000, 25_000_000
        )
        var totalBytes = 0L
        val start = System.nanoTime()
        var lastEmit = 0L
        var index = 0
        while (true) {
            val elapsedMs = (System.nanoTime() - start) / 1_000_000
            if (speedTestCancelled) {
                throw SpeedException("CANCELLED", "Speed test cancelled")
            }
            if (index > 0 && elapsedMs >= 9_000) break
            if (index >= sizes.size && elapsedMs >= 4_000) break
            val size = sizes[minOf(index, sizes.size - 1)]
            index++
            val conn = openSpeedConnection(
                "https://speed.cloudflare.com/__down?bytes=$size"
            )
            try {
                val code = conn.responseCode
                if (code !in 200..299) {
                    throw SpeedException("SERVER", "Download server returned HTTP $code")
                }
                conn.inputStream.use { input ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        if (speedTestCancelled) {
                            throw SpeedException("CANCELLED", "Speed test cancelled")
                        }
                        val read = input.read(buffer)
                        if (read < 0) break
                        totalBytes += read
                        val nowMs = (System.nanoTime() - start) / 1_000_000
                        if (nowMs - lastEmit >= 250 && nowMs > 0) {
                            lastEmit = nowMs
                            speedProgress(
                                "download",
                                currentMbps = totalBytes * 8.0 / (nowMs / 1000.0) / 1e6,
                                bytes = totalBytes
                            )
                        }
                        if (nowMs >= 14_000) break // hard cap ~12s + grace
                    }
                }
            } finally {
                conn.disconnect()
            }
            // Fast link finished all chunks quickly: keep going until we
            // have a steady sample of at least ~4 seconds.
            val doneMs = (System.nanoTime() - start) / 1_000_000
            if (doneMs >= 12_000) break
        }
        val elapsedMs = maxOf(1L, (System.nanoTime() - start) / 1_000_000)
        if (totalBytes == 0L) {
            throw SpeedException("SERVER", "Download returned no data")
        }
        return Pair(totalBytes, elapsedMs)
    }

    /** Adaptive upload; returns (bytes, elapsedMs). */
    private fun measureUpload(): Pair<Long, Long> {
        val sizes = longArrayOf(
            500_000, 2_000_000, 5_000_000, 10_000_000, 10_000_000, 10_000_000
        )
        val chunk = ByteArray(64 * 1024) { (it * 31 % 251).toByte() }
        var totalBytes = 0L
        val start = System.nanoTime()
        var lastEmit = 0L
        var index = 0
        while (true) {
            val elapsedMs = (System.nanoTime() - start) / 1_000_000
            if (speedTestCancelled) {
                throw SpeedException("CANCELLED", "Speed test cancelled")
            }
            if (index > 0 && elapsedMs >= 7_000) break
            if (index >= sizes.size && elapsedMs >= 4_000) break
            val size = sizes[minOf(index, sizes.size - 1)]
            index++
            val conn = openSpeedConnection("https://speed.cloudflare.com/__up")
            try {
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.setChunkedStreamingMode(64 * 1024)
                conn.setRequestProperty("Content-Type", "application/octet-stream")
                var sent = 0L
                conn.outputStream.use { out ->
                    while (sent < size) {
                        if (speedTestCancelled) {
                            throw SpeedException("CANCELLED", "Speed test cancelled")
                        }
                        val n = minOf(chunk.size.toLong(), size - sent).toInt()
                        out.write(chunk, 0, n)
                        sent += n
                        totalBytes += n
                        val nowMs = (System.nanoTime() - start) / 1_000_000
                        if (nowMs - lastEmit >= 250 && nowMs > 0) {
                            lastEmit = nowMs
                            speedProgress(
                                "upload",
                                currentMbps = totalBytes * 8.0 / (nowMs / 1000.0) / 1e6,
                                bytes = totalBytes
                            )
                        }
                        if (nowMs >= 12_000) break // hard cap ~10s + grace
                    }
                    out.flush()
                }
                val code = conn.responseCode
                if (code !in 200..299) {
                    throw SpeedException("SERVER", "Upload server returned HTTP $code")
                }
                try {
                    conn.inputStream.use { it.readBytes() }
                } catch (ignored: Exception) {
                }
            } finally {
                conn.disconnect()
            }
            val doneMs = (System.nanoTime() - start) / 1_000_000
            if (doneMs >= 10_000) break
        }
        val elapsedMs = maxOf(1L, (System.nanoTime() - start) / 1_000_000)
        if (totalBytes == 0L) {
            throw SpeedException("SERVER", "Upload sent no data")
        }
        return Pair(totalBytes, elapsedMs)
    }

    private fun speedTestAction(callbackId: String) {
        if (speedTestRunning) {
            replyError(callbackId, "CANCELLED", "A speed test is already running")
            return
        }
        speedTestRunning = true
        speedTestCancelled = false
        adsBlocked = true
        background {
            try {
                val info = wifiInfoJson()
                if (!info.optBoolean("connected", false)) {
                    throw SpeedException("NO_NETWORK", "No internet connection")
                }
                speedProgress("ping")
                val ping = tcpPing(8, 3_000, checkCancel = true)
                if (ping.samplesMs.isEmpty()) {
                    throw SpeedException(
                        if (wifiInfoJson().optBoolean("connected", false)) {
                            "TIMEOUT"
                        } else {
                            "NO_NETWORK"
                        },
                        "Ping failed (${ping.failures}/8 attempts)"
                    )
                }
                val pingMs = ping.samplesMs.min()
                val jitterMs = jitterOf(ping.samplesMs)
                speedProgress("ping", pingMs = pingMs)

                speedProgress("download", currentMbps = 0.0)
                val (downBytes, downMs) = measureDownload()
                val downloadMbps = downBytes * 8.0 / (downMs / 1000.0) / 1e6
                speedProgress("download", currentMbps = downloadMbps, bytes = downBytes)

                if (speedTestCancelled) {
                    throw SpeedException("CANCELLED", "Speed test cancelled")
                }
                speedProgress("upload", currentMbps = 0.0)
                val (upBytes, upMs) = measureUpload()
                val uploadMbps = upBytes * 8.0 / (upMs / 1000.0) / 1e6
                speedProgress("upload", currentMbps = uploadMbps, bytes = upBytes)

                reply(
                    callbackId,
                    JSONObject()
                        .put("ok", true)
                        .put("pingMs", round2(pingMs))
                        .put("jitterMs", round2(jitterMs))
                        .put("downloadMbps", round2(downloadMbps))
                        .put("uploadMbps", round2(uploadMbps))
                        .put("bytesDownloaded", downBytes)
                        .put("bytesUploaded", upBytes)
                        .put("server", "speed.cloudflare.com")
                        .put("timestamp", System.currentTimeMillis())
                )
            } catch (e: SpeedException) {
                replyError(callbackId, e.code, e.message ?: "Speed test failed")
            } catch (e: SocketTimeoutException) {
                replyError(callbackId, "TIMEOUT", e.message ?: "Connection timed out")
            } catch (e: IOException) {
                val online = try {
                    wifiInfoJson().optBoolean("connected", false)
                } catch (ignored: Exception) {
                    false
                }
                replyError(
                    callbackId,
                    if (online) "SERVER" else "NO_NETWORK",
                    e.message ?: "Network error"
                )
            } catch (t: Throwable) {
                replyError(callbackId, "SERVER", t.message ?: "Speed test failed")
            } finally {
                speedTestRunning = false
                adsBlocked = false
            }
        }
    }

    // ---- Diagnostics ------------------------------------------------------

    private fun diagnosticsJson(): JSONObject {
        val info = wifiInfoJson()

        // DNS resolution timing (results may be cached by the system
        // resolver, so very low times are normal on repeat runs).
        val dnsResults = JSONArray()
        var dnsOkCount = 0
        var dnsTotalMs = 0.0
        for (host in listOf("www.google.com", "one.one.one.one", "www.cloudflare.com")) {
            val start = System.nanoTime()
            var ok = false
            try {
                ok = InetAddress.getAllByName(host).isNotEmpty()
            } catch (e: Exception) {
                ok = false
            }
            val ms = (System.nanoTime() - start) / 1_000_000.0
            if (ok) {
                dnsOkCount++
                dnsTotalMs += ms
            }
            dnsResults.put(
                JSONObject().put("host", host).put("ok", ok).put("ms", round2(ms))
            )
        }
        val dns = JSONObject()
            .put("ok", dnsOkCount > 0)
            .put(
                "avgMs",
                if (dnsOkCount > 0) round2(dnsTotalMs / dnsOkCount) else JSONObject.NULL
            )
            .put("results", dnsResults)

        // Latency: 10 timed TCP connects to 1.1.1.1:443.
        val ping = tcpPing(10, 2_000, checkCancel = false)
        val samples = ping.samplesMs
        val latency = JSONObject()
            .put(
                "avgMs",
                if (samples.isNotEmpty()) round2(samples.average()) else JSONObject.NULL
            )
            .put(
                "minMs",
                if (samples.isNotEmpty()) round2(samples.min()) else JSONObject.NULL
            )
            .put(
                "maxMs",
                if (samples.isNotEmpty()) round2(samples.max()) else JSONObject.NULL
            )
            .put("jitterMs", round2(jitterOf(samples)))
            .put("lossPercent", round2(ping.failures * 10.0))
            .put("samples", samples.size)

        // Gateway reachability: TCP connect to ports 80/443. A fast
        // "connection refused" still proves the gateway answered.
        val gatewayIp = if (info.isNull("gateway")) null else info.optString("gateway")
        var gatewayReachable = false
        var gatewayMs: Double? = null
        if (!gatewayIp.isNullOrBlank()) {
            for (port in intArrayOf(80, 443)) {
                val start = System.nanoTime()
                try {
                    Socket().use { socket ->
                        socket.connect(InetSocketAddress(gatewayIp, port), 1_500)
                    }
                    gatewayReachable = true
                    gatewayMs = (System.nanoTime() - start) / 1_000_000.0
                    break
                } catch (e: ConnectException) {
                    // Refused quickly = gateway is reachable, port closed.
                    gatewayReachable = true
                    gatewayMs = (System.nanoTime() - start) / 1_000_000.0
                    break
                } catch (e: Exception) {
                    // Timeout / unreachable: try next port.
                }
            }
        }
        val gateway = JSONObject()
            .put("ip", gatewayIp ?: JSONObject.NULL)
            .put("reachable", gatewayReachable)
            .put("ms", gatewayMs?.let { round2(it) } ?: JSONObject.NULL)

        val wifi = JSONObject()
            .put("rssiDbm", info.opt("rssiDbm") ?: JSONObject.NULL)
            .put("band", info.opt("band") ?: JSONObject.NULL)
            .put("linkSpeedMbps", info.opt("linkSpeedMbps") ?: JSONObject.NULL)
            .put("ssid", info.opt("ssid") ?: JSONObject.NULL)

        return JSONObject()
            .put("connected", info.optBoolean("connected", false))
            .put("transport", info.optString("transport", "none"))
            .put("validatedInternet", info.optBoolean("validatedInternet", false))
            .put("captivePortal", info.optBoolean("isCaptivePortal", false))
            .put("dns", dns)
            .put("latency", latency)
            .put("gateway", gateway)
            .put("wifi", wifi)
            .put("timestamp", System.currentTimeMillis())
    }

    // ---- Misc bridge actions ----------------------------------------------

    private fun copyTextAction(params: JSONObject, callbackId: String) {
        val text = params.optString("text", "")
        runOnUiThread {
            var ok = false
            try {
                copyToClipboard(text)
                ok = true
            } catch (e: Exception) {
                ok = false
            }
            reply(callbackId, JSONObject().put("ok", ok))
        }
    }

    private fun saveReportAction(params: JSONObject, callbackId: String) {
        val rawName = params.optString("fileName", "wifi-doctor-report.txt")
        val content = params.optString("content", "")
        val safeName = rawName.replace(Regex("[^A-Za-z0-9._-]"), "_")
            .ifBlank { "wifi-doctor-report.txt" }
        val mimeType = when {
            safeName.endsWith(".json", true) -> "application/json"
            safeName.endsWith(".md", true) -> "text/markdown"
            else -> "text/plain"
        }
        var ok = false
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, mimeType)
                    put(
                        MediaStore.Downloads.RELATIVE_PATH,
                        Environment.DIRECTORY_DOWNLOADS
                    )
                }
                val uri = contentResolver.insert(
                    MediaStore.Downloads.EXTERNAL_CONTENT_URI, values
                )
                if (uri != null) {
                    contentResolver.openOutputStream(uri)?.use { out ->
                        out.write(content.toByteArray(Charsets.UTF_8))
                        ok = true
                    }
                }
            } else {
                val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                    ?: filesDir
                FileOutputStream(File(dir, safeName)).use { out ->
                    out.write(content.toByteArray(Charsets.UTF_8))
                }
                ok = true
            }
        } catch (e: Exception) {
            ok = false
        }
        if (ok) toast("Saved to Downloads: $safeName")
        reply(callbackId, JSONObject().put("ok", ok))
    }

    private fun openWifiSettingsAction(callbackId: String) {
        runOnUiThread {
            var ok = false
            try {
                startActivity(Intent(Settings.ACTION_WIFI_SETTINGS))
                ok = true
            } catch (e: Exception) {
                try {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                    ok = true
                } catch (ignored: Exception) {
                    ok = false
                }
            }
            reply(callbackId, JSONObject().put("ok", ok))
        }
    }

    private fun openAppSettingsAction(callbackId: String) {
        runOnUiThread {
            var ok = false
            try {
                startActivity(
                    Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:$packageName")
                    )
                )
                ok = true
            } catch (e: Exception) {
                ok = false
            }
            reply(callbackId, JSONObject().put("ok", ok))
        }
    }

    // ---- Crash safety net -------------------------------------------------

    private fun crashLogFile(): File = File(filesDir, "crash.log")

    private fun installCrashHandler() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try {
                writeCrashLog(throwable)
            } catch (ignored: Exception) {
            }
            if (previous != null) {
                previous.uncaughtException(thread, throwable)
            } else {
                android.os.Process.killProcess(android.os.Process.myPid())
            }
        }
    }

    private fun writeCrashLog(t: Throwable) {
        val sw = StringWriter()
        t.printStackTrace(PrintWriter(sw))
        val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
        crashLogFile().writeText(
            "WiFi Doctor ${BuildConfig.VERSION_NAME} crash at $stamp\n" +
                "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}), " +
                "${Build.MANUFACTURER} ${Build.MODEL}\n\n$sw",
            Charsets.UTF_8
        )
    }

    private fun showPreviousCrashIfAny() {
        val file = crashLogFile()
        if (!file.exists()) return
        val text = try {
            file.readText(Charsets.UTF_8)
        } catch (e: Exception) {
            file.delete()
            return
        }
        if (text.isBlank()) {
            file.delete()
            return
        }
        val message = TextView(this).apply {
            this.text = text
            setTextIsSelectable(true)
            setPadding(48, 32, 48, 32)
            textSize = 12f
        }
        val scroll = ScrollView(this).apply { addView(message) }
        AlertDialog.Builder(this)
            .setTitle("WiFi Doctor — previous crash / خطأ سابق")
            .setView(scroll)
            .setPositiveButton("Copy / نسخ") { _, _ ->
                copyToClipboard(text)
                file.delete()
                toast("Copied")
            }
            .setNegativeButton("Dismiss / إغلاق") { _, _ -> file.delete() }
            .setOnCancelListener { file.delete() }
            .show()
    }

    private fun showErrorScreen(t: Throwable) {
        try {
            val sw = StringWriter()
            t.printStackTrace(PrintWriter(sw))
            val details = sw.toString()
            val title = TextView(this).apply {
                text = "WiFi Doctor could not start / تعذّر تشغيل التطبيق"
                textSize = 18f
                setTextColor(Color.WHITE)
                setPadding(48, 64, 48, 16)
            }
            val body = TextView(this).apply {
                text = details
                textSize = 12f
                setTextColor(Color.parseColor("#D6EAF8"))
                setTextIsSelectable(true)
                setPadding(48, 16, 48, 16)
            }
            val copyButton = Button(this).apply {
                text = "Copy error / نسخ الخطأ"
                setOnClickListener {
                    copyToClipboard(details)
                    toast("Copied")
                }
            }
            val closeButton = Button(this).apply {
                text = "Close / إغلاق"
                setOnClickListener { finish() }
            }
            val column = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(Color.parseColor(BRAND_DARK))
                addView(title)
                addView(copyButton)
                addView(closeButton)
                addView(body)
            }
            setContentView(ScrollView(this).apply { addView(column) })
        } catch (ignored: Exception) {
            finish()
        }
    }

    private fun copyToClipboard(text: String) {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("WiFi Doctor", text))
    }

    // ---- Lifecycle --------------------------------------------------------

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::webView.isInitialized) webView.saveState(outState)
    }

    override fun onPause() {
        try { adView?.pause() } catch (ignored: Exception) { }
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        try { adView?.resume() } catch (ignored: Exception) { }
    }

    override fun onDestroy() {
        speedTestCancelled = true
        adHandler.removeCallbacksAndMessages(null)
        try { adView?.destroy() } catch (ignored: Exception) { }
        adView = null
        interstitialAd = null
        if (::webView.isInitialized) {
            webView.removeJavascriptInterface("WifiDoctorNative")
            webView.destroy()
        }
        super.onDestroy()
    }

    private fun toast(message: String) {
        runOnUiThread { Toast.makeText(this, message, Toast.LENGTH_LONG).show() }
    }

    companion object {
        private const val APP_ASSETS_DOMAIN = "appassets.androidplatform.net"
        private const val BRAND_DARK = "#0A2540"
        private const val PREFS_NAME = "wifi_doctor"
        private const val KEY_PREMIUM = "premium"
        private const val REQUEST_PERMISSIONS = 2001
        private const val INTERSTITIAL_CAP_MS = 3 * 60 * 1000L
        private const val PING_HOST = "1.1.1.1"
        private const val PERM_NEARBY_WIFI = "android.permission.NEARBY_WIFI_DEVICES"
        private const val PERM_FINE_LOCATION = "android.permission.ACCESS_FINE_LOCATION"
    }
}
