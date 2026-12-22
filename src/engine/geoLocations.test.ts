import assert from 'node:assert/strict';
import test from 'node:test';
import {
  autoPlaceCamerasForLocation,
  bearingDegrees,
  buildExternalMapLinks,
  describeEmitterKindEs,
  describeHumanPostureEs,
  describeHumanSourceEs,
  estimateDistanceFromRssi,
  formatCoordinates,
  haversineDistanceMeters,
  headingToCardinalEs,
  isValidLatLng,
  normalizeHeadingDeg,
  offsetLatLngByMeters,
  projectLocalPointToGps,
} from './geoLocations';
import type { LocationZone, SecurityCameraDevice } from './types';

test('normalizeHeadingDeg and headingToCardinalEs map angles accurately', () => {
  assert.equal(normalizeHeadingDeg(0), 0);
  assert.equal(normalizeHeadingDeg(360), 0);
  assert.equal(normalizeHeadingDeg(-90), 270);
  assert.equal(normalizeHeadingDeg(450), 90);
  assert.equal(headingToCardinalEs(0), 'N');
  assert.equal(headingToCardinalEs(45), 'NE');
  assert.equal(headingToCardinalEs(90), 'E');
  assert.equal(headingToCardinalEs(180), 'S');
  assert.equal(headingToCardinalEs(225), 'SO');
  assert.equal(headingToCardinalEs(270), 'O');
  assert.equal(headingToCardinalEs(315), 'NO');
});

test('offsetLatLngByMeters, haversineDistanceMeters and bearingDegrees agree', () => {
  const origin = { lat: 19.432608, lng: -99.133209 };
  const north10 = offsetLatLngByMeters(origin, 0, 10);
  const east15 = offsetLatLngByMeters(origin, 15, 0);

  const distNorth = haversineDistanceMeters(origin, north10);
  assert.ok(Math.abs(distNorth - 10) < 0.05, `expected ~10m, got ${distNorth}`);
  const distEast = haversineDistanceMeters(origin, east15);
  assert.ok(Math.abs(distEast - 15) < 0.05, `expected ~15m, got ${distEast}`);

  const brgNorth = bearingDegrees(origin, north10);
  assert.ok(brgNorth < 1 || brgNorth > 359, `expected ~0 deg, got ${brgNorth}`);
  const brgEast = bearingDegrees(origin, east15);
  assert.ok(Math.abs(brgEast - 90) < 0.5, `expected ~90 deg, got ${brgEast}`);
});

test('isValidLatLng and formatCoordinates handle bounds properly', () => {
  assert.equal(isValidLatLng(19.43, -99.13), true);
  assert.equal(isValidLatLng(91, 0), false);
  assert.equal(isValidLatLng(0, -181), false);
  assert.equal(isValidLatLng(Number.NaN, 10), false);
  assert.equal(formatCoordinates(19.4326084, -99.1332091), '19.432608, -99.133209');
});

test('autoPlaceCamerasForLocation assigns GPS points and respects existing pins', () => {
  const loc: LocationZone = {
    id: 'loc-1',
    name: 'Casa Principal',
    center: { x: 0, z: 0 },
    radiusMeters: 8,
    colorHex: '#06b6d4',
    gps: { lat: 19.4326, lng: -99.1332, headingDeg: 0, capturedAt: 1 },
    createdAt: 1,
  };
  const cams: SecurityCameraDevice[] = [
    {
      id: 'c1',
      name: 'Cam Entrada',
      protocol: 'yi_iot_lan',
      localIp: '192.168.1.20',
      port: 554,
      streamUrl: '',
      wifiSsid: 'Local',
      locationId: 'loc-1',
      position: { x: 5, y: 2, z: -4 },
      scheduleMode: '24_7',
      scheduleStartHour: 0,
      scheduleEndHour: 24,
      aiEnabled: true,
      autoRecordOnAlert: true,
      lensMode: 'normal',
      resetConfirmed: true,
      pairedVia: 'qr_yi',
      pairedAt: 1,
      lastSeenAt: 1,
      status: 'online',
      cameraFingerprint: 'fp1',
    },
    {
      id: 'c2',
      name: 'Cam Patio',
      protocol: 'rtsp_lan_gateway',
      localIp: '192.168.1.21',
      port: 554,
      streamUrl: '',
      wifiSsid: 'Local',
      position: { x: 0, y: 2, z: 0 },
      scheduleMode: '24_7',
      scheduleStartHour: 0,
      scheduleEndHour: 24,
      aiEnabled: true,
      autoRecordOnAlert: true,
      lensMode: 'normal',
      resetConfirmed: true,
      pairedVia: 'lan_scan',
      pairedAt: 1,
      lastSeenAt: 1,
      status: 'online',
      cameraFingerprint: 'fp2',
      gps: { lat: 19.5, lng: -99.2, capturedAt: 1 },
    },
  ];

  const placed = autoPlaceCamerasForLocation(loc, cams);
  assert.ok(placed[0].gps);
  assert.ok(placed[0].gps!.lat > loc.gps!.lat);
  assert.ok(placed[0].gps!.lng > loc.gps!.lng);
  assert.equal(placed[1].gps?.lat, 19.5); // preserved without overwrite

  const overwritten = autoPlaceCamerasForLocation(loc, cams, { overwriteExisting: true });
  assert.ok(haversineDistanceMeters(loc.gps!, overwritten[1].gps!) < 30);
});

test('buildExternalMapLinks generates valid Google Maps, Earth, Street View, OSM URLs', () => {
  const links = buildExternalMapLinks({ lat: 19.432608, lng: -99.133209, headingDeg: 135 });
  assert.match(links.googleMapsUrl, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=19\.432608,-99\.133209$/);
  assert.match(links.googleEarthUrl, /^https:\/\/earth\.google\.com\/web\/@19\.432608,-99\.133209/);
  assert.match(links.googleStreetViewUrl, /map_action=pano&viewpoint=19\.432608,-99\.133209&heading=135/);
  assert.match(links.openStreetMapUrl, /^https:\/\/www\.openstreetmap\.org\/\?mlat=19\.432608&mlon=-99\.133209/);
});

test('projectLocalPointToGps, estimateDistanceFromRssi and Spanish descriptors work accurately', () => {
  const loc: LocationZone = {
    id: 'loc-gps',
    name: 'Oficina',
    center: { x: 0, z: 0 },
    radiusMeters: 6,
    colorHex: '#06b6d4',
    gps: { lat: 19.4326, lng: -99.1332, headingDeg: 0, capturedAt: 1 },
    createdAt: 1,
  };
  const pt = projectLocalPointToGps(loc, { x: 4, z: -3 });
  assert.ok(pt);
  const d = haversineDistanceMeters(loc.gps!, pt!);
  assert.ok(Math.abs(d - 5) < 0.25, `expected ~5m, got ${d}`);

  assert.equal(projectLocalPointToGps({ ...loc, gps: undefined }, { x: 1, z: 1 }), null);
  assert.ok(estimateDistanceFromRssi(-52) <= 1.2);
  assert.ok(estimateDistanceFromRssi(-80) > estimateDistanceFromRssi(-60));
  assert.equal(describeEmitterKindEs('bluetooth'), 'Bluetooth / BLE');
  assert.equal(describeEmitterKindEs('wifi_router'), 'Wi-Fi / Punto de acceso');
  assert.equal(describeHumanSourceEs('wifi_csi'), 'Wi-Fi CSI / rebote');
  assert.equal(describeHumanPostureEs('walking'), 'Caminando');
});
