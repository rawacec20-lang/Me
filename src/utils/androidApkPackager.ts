import JSZip from 'jszip';

export interface AndroidApkBundleConfig {
  appName: string;
  applicationId: string;
  versionName: string;
  versionCode: number;
  appUrl: string;
}

export function sanitizeApplicationId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '');
  if (!cleaned.includes('.')) {
    return 'com.echomesh.spatial3d';
  }
  return cleaned;
}

export function buildAndroidManifestXml(config: AndroidApkBundleConfig): string {
  const appId = sanitizeApplicationId(config.applicationId);
  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${appId}">

    <!-- Permisos de hardware para Cámara, Visión Nocturna/IR, Sonar Mic y Sensores RF/BLE -->
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />
    <uses-permission android:name="android.permission.CHANGE_WIFI_STATE" />
    <uses-permission android:name="android.permission.NEARBY_WIFI_DEVICES" />
    <uses-permission android:name="android.permission.BLUETOOTH_SCAN" />
    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />

    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="false" />
    <uses-feature android:name="android.hardware.bluetooth_le" android:required="false" />

    <application
        android:allowBackup="true"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:hardwareAccelerated="true"
        android:usesCleartextTraffic="true"
        android:theme="@android:style/Theme.DeviceDefault.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:configChanges="orientation|screenSize|keyboardHidden">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;
}

export function buildMainActivityKotlin(config: AndroidApkBundleConfig): string {
  const appId = sanitizeApplicationId(config.applicationId);
  const escapedUrl = config.appUrl.replace(/"/g, '\\"');
  return `package ${appId}

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.sqrt

class MainActivity : Activity(), SensorEventListener {
    private lateinit var webView: WebView
    private lateinit var sensorManager: SensorManager
    private var magnetometer: Sensor? = null
    private var latestMagUt: Double? = null
    private val targetAppUrl = "${escapedUrl}"
    private val handler = Handler(Looper.getMainLooper())
    private val scanRunnable = object : Runnable {
        override fun run() {
            pushNativeTelemetry()
            handler.postDelayed(this, 2500)
        }
    }

    private val requiredPermissions: Array<String>
        get() {
            val perms = mutableListOf(
                Manifest.permission.CAMERA,
                Manifest.permission.RECORD_AUDIO,
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_WIFI_STATE,
                Manifest.permission.CHANGE_WIFI_STATE
            )
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                perms.add(Manifest.permission.BLUETOOTH_SCAN)
                perms.add(Manifest.permission.BLUETOOTH_CONNECT)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                perms.add(Manifest.permission.NEARBY_WIFI_DEVICES)
            }
            return perms.toTypedArray()
        }

    inner class EchoMeshNativeBridge {
        @JavascriptInterface
        fun requestImmediateScan() {
            runOnUiThread { pushNativeTelemetry() }
        }
    }

    @SuppressLint("SetJavaScriptEnabled", "MissingPermission")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val missing = requiredPermissions.filter {
            checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isNotEmpty()) {
            requestPermissions(missing.toTypedArray(), 1001)
        }

        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        magnetometer = sensorManager.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD)

        webView = WebView(this)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            javaScriptCanOpenWindowsAutomatically = true
            allowFileAccess = true
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        webView.addJavascriptInterface(EchoMeshNativeBridge(), "EchoMeshNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                return false
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                if (request.isForMainFrame) {
                    val safeUrl = targetAppUrl.replace("'", "")
                    val fallbackHtml = """
                        <html><body style="background:#06090F;color:#F8FAFC;font-family:sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;padding:24px;text-align:center;">
                        <h2 style="color:#22D3EE;margin-bottom:8px;">EchoMesh 3D</h2>
                        <p style="color:#94A3B8;font-size:14px;max-width:340px;">No se pudo conectar en este momento con el servidor de la app.</p>
                        <button onclick="location.href='$safeUrl'" style="margin-top:16px;padding:12px 22px;background:#06B6D4;color:#06090F;border:none;border-radius:8px;font-weight:bold;font-size:14px;">Reintentar abrir EchoMesh 3D</button>
                        </body></html>
                    """.trimIndent()
                    view.loadDataWithBaseURL(null, fallbackHtml, "text/html", "UTF-8", null)
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    request.grant(request.resources)
                }
            }

            override fun onGeolocationPermissionsShowPrompt(
                origin: String,
                callback: GeolocationPermissions.Callback
            ) {
                callback.invoke(origin, true, false)
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            try {
                val request = DownloadManager.Request(Uri.parse(url))
                request.setMimeType(mimetype)
                request.addRequestHeader("User-Agent", userAgent)
                request.setTitle(URLUtil.guessFileName(url, contentDisposition, mimetype))
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                request.setDestinationInExternalPublicDir(
                    Environment.DIRECTORY_DOWNLOADS,
                    URLUtil.guessFileName(url, contentDisposition, mimetype)
                )
                val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(request)
            } catch (_: Exception) {
            }
        }

        setContentView(webView)
        webView.loadUrl(targetAppUrl)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onResume() {
        super.onResume()
        magnetometer?.let {
            sensorManager.registerListener(this, it, SensorManager.SENSOR_DELAY_UI)
        }
        handler.postDelayed(scanRunnable, 1500)
    }

    override fun onPause() {
        super.onPause()
        sensorManager.unregisterListener(this)
        handler.removeCallbacks(scanRunnable)
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (event.sensor.type == Sensor.TYPE_MAGNETIC_FIELD) {
            val mag = sqrt(
                (event.values[0] * event.values[0] +
                    event.values[1] * event.values[1] +
                    event.values[2] * event.values[2]).toDouble()
            )
            latestMagUt = Math.round(mag * 10.0) / 10.0
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    @SuppressLint("MissingPermission")
    private fun pushNativeTelemetry() {
        val payload = JSONObject()
        latestMagUt?.let { payload.put("magnetometerUt", it) }

        val wifiArray = JSONArray()
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            val wifiMgr = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            wifiMgr?.scanResults?.take(12)?.forEach { ap ->
                val obj = JSONObject()
                obj.put("bssid", ap.BSSID ?: "")
                obj.put("ssid", ap.SSID ?: "")
                obj.put("rssiDbm", ap.level)
                obj.put("frequencyMhz", ap.frequency)
                wifiArray.put(obj)
            }
        }
        payload.put("wifi", wifiArray)
        val js = "window.__ECHOMESH_NATIVE_UPDATE__ && window.__ECHOMESH_NATIVE_UPDATE__($payload);"
        webView.evaluateJavascript(js, null)
    }
}
`;
}

export function buildAppGradleKts(config: AndroidApkBundleConfig): string {
  const appId = sanitizeApplicationId(config.applicationId);
  return `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "${appId}"
    compileSdk = 35

    defaultConfig {
        applicationId = "${appId}"
        minSdk = 26
        targetSdk = 35
        versionCode = ${Math.max(1, Math.round(config.versionCode))}
        versionName = "${config.versionName}"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}
`;
}

export async function generateAndroidApkProjectZip(
  config: AndroidApkBundleConfig
): Promise<{ blob: Blob; fileName: string; fileCount: number }> {
  const zip = new JSZip();
  const appId = sanitizeApplicationId(config.applicationId);
  const packagePath = appId.replace(/\./g, '/');

  zip.file(
    'settings.gradle.kts',
    `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "EchoMesh3D"
include(":app")
`
  );

  zip.file(
    'build.gradle.kts',
    `plugins {
    id("com.android.application") version "8.7.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
`
  );

  zip.file(
    'gradle.properties',
    `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
`
  );

  zip.file('app/build.gradle.kts', buildAppGradleKts(config));
  zip.file('app/src/main/AndroidManifest.xml', buildAndroidManifestXml(config));
  zip.file(
    `app/src/main/java/${packagePath}/MainActivity.kt`,
    buildMainActivityKotlin(config)
  );
  zip.file(
    'app/src/main/res/values/strings.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${config.appName}</string>
</resources>
`
  );

  zip.file(
    '.github/workflows/build-apk.yml',
    `name: Compilar EchoMesh 3D APK
on:
  workflow_dispatch:
  push:
    branches: [ main, master ]

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17'
      - uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.9'
      - name: Build Debug APK
        run: gradle assembleDebug
      - name: Upload Signed Debug APK
        uses: actions/upload-artifact@v4
        with:
          name: EchoMesh3D-Android-APK
          path: app/build/outputs/apk/debug/app-debug.apk
`
  );

  zip.file(
    'README_COMPILAR_APK.md',
    `# ${config.appName} — Proyecto Android APK

Este paquete contiene el proyecto Android Studio / Gradle configurado para abrir **${config.appName}** (${config.appUrl}) en Android con permisos nativos de Cámara, Micrófono, Wi-Fi, Bluetooth BLE y Ubicación.

## Opción 1: Compilar el archivo .apk en la nube gratis (sin PC ni Android Studio)
1. Sube esta carpeta a un repositorio privado o público en GitHub.
2. En la pestaña **Actions**, ejecuta **Compilar EchoMesh 3D APK** (archivo \`.github/workflows/build-apk.yml\` ya incluido).
3. Descarga el archivo **\`app-debug.apk\`** resultante e instálalo directo en tu teléfono Android (o súbelo a Google Drive desde Ajustes).

## Opción 2: Compilar APK en PC con Android Studio / Gradle
1. Descomprime este archivo ZIP.
2. Ábrelo en **Android Studio** (File -> Open) o ejecuta en terminal dentro de la carpeta:
   \`\`\`bash
   gradle assembleDebug
   \`\`\`
3. El instalador quedará en:
   \`app/build/outputs/apk/debug/app-debug.apk\`
`
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const fileName = `EchoMesh3D-Android-v${config.versionName}-APK-Project.zip`;
  return {
    blob,
    fileName,
    fileCount: Object.keys(zip.files).length,
  };
}
