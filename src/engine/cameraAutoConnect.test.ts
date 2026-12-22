import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCandidateUrlsForIp,
  buildLinkedCameraAndDossier,
  CAMERA_VENDOR_PROFILES,
  generateLocalLanDiscoveryBridgeScript,
  generateMediaMtxConfigYaml,
  parseVendorCameraPayload,
} from './cameraAutoConnect';

test('parseVendorCameraPayload detects Yi IoT QR JSON and extracts SSID, UID, IP, MAC', () => {
  const payload = JSON.stringify({
    t: 'yi-lan-pair',
    s: 'Casa-WiFi',
    b: 'YI-992817',
    ip: '192.168.1.44',
    mac: 'aa:bb:cc:dd:ee:11',
    model: 'YI Dome Guard',
  });
  const parsed = parseVendorCameraPayload(payload);
  assert.equal(parsed.vendor, 'yi_iot');
  assert.equal(parsed.wifiSsid, 'Casa-WiFi');
  assert.equal(parsed.serialOrUid, 'YI-992817');
  assert.equal(parsed.localIp, '192.168.1.44');
  assert.equal(parsed.macAddress, 'AA:BB:CC:DD:EE:11');
  assert.ok(parsed.candidateRtspUrls.some((u) => u.includes('192.168.1.44')));
  assert.ok(parsed.honestNote.length > 10);
});

test('parseVendorCameraPayload detects V360 Pro RTSP URL and masks plaintext passwords', () => {
  const parsed = parseVendorCameraPayload(
    'rtsp://admin:supersecret@192.168.1.88:554/stream1',
    'v360_pro'
  );
  assert.equal(parsed.vendor, 'v360_pro');
  assert.equal(parsed.localIp, '192.168.1.88');
  assert.equal(parsed.port, 554);
  assert.ok(!parsed.rtspUrl.includes('supersecret'), 'password must be masked in display URL');
  assert.ok(parsed.rtspUrl.includes('***'));
  assert.equal(parsed.readiness, 'needs_local_rtsp_gateway');
});

test('buildCandidateUrlsForIp builds real vendor-specific RTSP & HTTP templates', () => {
  const tapo = buildCandidateUrlsForIp({ vendor: 'tapo', ip: '192.168.0.55' });
  assert.ok(tapo.rtsp[0].includes('192.168.0.55:554/stream1'));
  const reolink = buildCandidateUrlsForIp({ vendor: 'reolink', ip: '192.168.0.70' });
  assert.ok(reolink.rtsp[0].includes('h264Preview_01_main'));
  assert.ok(reolink.http[0].includes('cmd=Snap'));
});

test('buildLinkedCameraAndDossier produces consistent SecurityCameraDevice and OmniskanDeviceDossier', () => {
  const parsed = parseVendorCameraPayload('http://192.168.1.120:8080/video', 'rtsp_lan');
  const { camera, dossier } = buildLinkedCameraAndDossier({
    data: parsed,
    locationName: 'Sala',
  });
  assert.equal(camera.protocol, 'mjpeg_http');
  assert.equal(camera.streamUrl, 'http://192.168.1.120:8080/video');
  assert.equal(camera.status, 'online');
  assert.equal(dossier.id, `cam-${camera.id}`);
  assert.equal(dossier.status, 'online');
});

test('generateMediaMtxConfigYaml escapes unsafe quotes and includes all RTSP/Yi cameras', () => {
  const parsed = parseVendorCameraPayload('rtsp://admin:pass@192.168.1.90:554/stream1', 'v360_pro');
  const { camera } = buildLinkedCameraAndDossier({ data: parsed });
  const yaml = generateMediaMtxConfigYaml([
    { ...camera, localIp: '192.168.1.90"\\inject' },
  ]);
  assert.ok(yaml.includes('webrtc: yes'));
  assert.ok(yaml.includes('hls: yes'));
  assert.ok(yaml.includes('\\"'), 'YAML quotes must be escaped');
});

test('generateLocalLanDiscoveryBridgeScript includes ONVIF WS-Discovery and vendor profiles list is populated', () => {
  assert.ok(CAMERA_VENDOR_PROFILES.length >= 9);
  const script = generateLocalLanDiscoveryBridgeScript();
  assert.ok(script.includes('239.255.255.250'));
  assert.ok(script.includes('NetworkVideoTransmitter'));
  assert.ok(script.includes('8899'));
  assert.ok(script.includes('2020'));
});
