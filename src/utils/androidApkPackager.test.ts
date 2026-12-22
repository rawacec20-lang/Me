import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAndroidManifestXml,
  buildAppGradleKts,
  buildMainActivityKotlin,
  generateAndroidApkProjectZip,
  sanitizeApplicationId,
} from './androidApkPackager';

test('sanitizeApplicationId normalizes invalid package names', () => {
  assert.equal(sanitizeApplicationId('com.EchoMesh.App!'), 'com.echomesh.app');
  assert.equal(sanitizeApplicationId('invalid'), 'com.echomesh.spatial3d');
});

test('buildAndroidManifestXml includes camera, audio, WiFi, and BLE permissions', () => {
  const xml = buildAndroidManifestXml({
    appName: 'EchoMesh 3D',
    applicationId: 'com.echomesh.spatial3d',
    versionName: '1.2.0',
    versionCode: 12,
    appUrl: 'https://example.run.app',
  });
  assert.ok(xml.includes('android.permission.CAMERA'));
  assert.ok(xml.includes('android.permission.RECORD_AUDIO'));
  assert.ok(xml.includes('android.permission.BLUETOOTH_SCAN'));
  assert.ok(xml.includes('android.permission.ACCESS_WIFI_STATE'));
});

test('generateAndroidApkProjectZip builds a non-empty zip containing Gradle and Kotlin sources', async () => {
  const cfg = {
    appName: 'EchoMesh 3D',
    applicationId: 'com.echomesh.spatial3d',
    versionName: '1.2.0',
    versionCode: 12,
    appUrl: 'https://example.run.app',
  };
  const kt = buildMainActivityKotlin(cfg);
  const gradle = buildAppGradleKts(cfg);
  assert.ok(kt.includes('https://example.run.app'));
  assert.ok(kt.includes('shouldOverrideUrlLoading'));
  assert.ok(kt.includes('onGeolocationPermissionsShowPrompt'));
  assert.ok(kt.includes('DownloadManager'));
  assert.ok(gradle.includes('versionName = "1.2.0"'));

  const result = await generateAndroidApkProjectZip(cfg);
  assert.equal(result.fileName, 'EchoMesh3D-Android-v1.2.0-APK-Project.zip');
  assert.ok(result.blob.size > 1000);
  assert.ok(result.fileCount >= 9);
});
