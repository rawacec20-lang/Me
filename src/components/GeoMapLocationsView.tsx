import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  useApiIsLoaded,
  useApiLoadingStatus,
  APILoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Activity,
  Bluetooth,
  Box,
  Camera,
  CheckCircle2,
  Compass,
  Crosshair,
  ExternalLink,
  Eye,
  Globe,
  ImagePlus,
  Layers,
  LocateFixed,
  MapPin,
  Navigation,
  Plus,
  Radar,
  ScanLine,
  Trash2,
  Users,
  Video,
  Wifi,
} from 'lucide-react';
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
  type LatLngLiteral,
} from '../engine/geoLocations';
import type {
  GeoPointCoordinate,
  HumanTarget,
  LocationReferencePhoto,
  LocationZone,
  RfEmitter,
  SecurityCameraDevice,
} from '../engine/types';

type MapLayerMode = 'roadmap' | 'satellite' | 'hybrid' | 'terrain' | 'streetview';
type ClickPlacementMode = 'select' | 'place_location' | 'place_camera';

const DEFAULT_CENTER: LatLngLiteral = { lat: 19.432608, lng: -99.133209 };

const LOCATION_COLORS = ['#06b6d4', '#10b981', '#f59e0b', '#a855f7', '#f43f5e'];

interface GeoMapLocationsViewProps {
  locations: LocationZone[];
  cameras: SecurityCameraDevice[];
  emitters: RfEmitter[];
  humans: HumanTarget[];
  onCreateLocation: (zone: Omit<LocationZone, 'id' | 'createdAt'>) => LocationZone;
  onUpdateLocation: (zone: LocationZone) => void;
  onDeleteLocation: (locationId: string) => void;
  onUpdateCameras: (nextCameras: SecurityCameraDevice[]) => void;
  onOpenCameraView: () => void;
  onOpen3DForLocation: (locationId: string) => void;
  onOpenScannerForLocation: (locationId: string) => void;
}

interface TrailSegment {
  id: string;
  color: string;
  path: LatLngLiteral[];
  dashed?: boolean;
}

interface LocalBleDetection {
  id: string;
  name: string;
  gps: GeoPointCoordinate;
  detectedAt: number;
  note: string;
}

function TrailPolylineLayer({ segments }: { segments: TrailSegment[] }) {
  const map = useMap();
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    // Clear previous imperative overlays
    for (const line of polylinesRef.current) {
      line.setMap(null);
    }
    polylinesRef.current = [];

    if (!map || typeof google === 'undefined' || !google.maps?.Polyline) return;

    const created: google.maps.Polyline[] = [];
    for (const seg of segments) {
      if (seg.path.length < 2) continue;
      const line = new google.maps.Polyline({
        path: seg.path,
        strokeColor: seg.color,
        strokeOpacity: seg.dashed ? 0.55 : 0.85,
        strokeWeight: seg.dashed ? 2 : 3,
        icons: seg.dashed
          ? [
              {
                icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, scale: 2.5 },
                offset: '0',
                repeat: '12px',
              },
            ]
          : undefined,
        map,
      });
      created.push(line);
    }
    polylinesRef.current = created;

    return () => {
      for (const line of polylinesRef.current) {
        line.setMap(null);
      }
      polylinesRef.current = [];
    };
  }, [map, segments]);

  return null;
}

async function compressPhotoToJpegDataUrl(file: File, maxDim = 640): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.readAsDataURL(file);
  });

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function MapTypeAndCameraSync({
  mapTypeId,
  centerTarget,
  zoomTarget,
}: {
  mapTypeId: 'roadmap' | 'satellite' | 'hybrid' | 'terrain';
  centerTarget: { lat: number; lng: number; seq: number } | null;
  zoomTarget?: number;
}) {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    map.setMapTypeId(mapTypeId);
  }, [map, mapTypeId]);

  useEffect(() => {
    if (!map || !centerTarget) return;
    map.panTo({ lat: centerTarget.lat, lng: centerTarget.lng });
    if (zoomTarget && (map.getZoom() ?? 0) < zoomTarget) {
      map.setZoom(zoomTarget);
    }
  }, [map, centerTarget?.seq, centerTarget?.lat, centerTarget?.lng, zoomTarget]);

  return null;
}

function InlineStreetViewPanel({
  position,
  headingDeg,
  onHeadingChange,
}: {
  position: LatLngLiteral;
  headingDeg: number;
  onHeadingChange: (deg: number) => void;
}) {
  const streetViewLib = useMapsLibrary('streetView');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panoRef = useRef<google.maps.StreetViewPanorama | null>(null);
  const headingCallbackRef = useRef(onHeadingChange);
  const [availability, setAvailability] = useState<'loading' | 'ok' | 'none'>('loading');

  useEffect(() => {
    headingCallbackRef.current = onHeadingChange;
  }, [onHeadingChange]);

  const posKey = `${position.lat.toFixed(6)},${position.lng.toFixed(6)}`;

  useEffect(() => {
    if (!streetViewLib || !containerRef.current) return;
    let cancelled = false;
    setAvailability('loading');

    const service = new streetViewLib.StreetViewService();
    const targetPos = { lat: position.lat, lng: position.lng };

    service
      .getPanorama({ location: targetPos, radius: 75 })
      .then((res) => {
        if (cancelled || !containerRef.current) return;
        const panoData = res?.data;
        if (!panoData?.location?.latLng) {
          setAvailability('none');
          return;
        }
        setAvailability('ok');
        if (!panoRef.current) {
          const pano = new streetViewLib.StreetViewPanorama(containerRef.current, {
            position: panoData.location.latLng,
            pov: { heading: headingDeg, pitch: 0 },
            addressControl: false,
            fullscreenControl: true,
            motionTracking: false,
          });
          pano.addListener('pov_changed', () => {
            const h = pano.getPov()?.heading;
            if (typeof h === 'number' && Number.isFinite(h)) {
              headingCallbackRef.current(Math.round(normalizeHeadingDeg(h)));
            }
          });
          panoRef.current = pano;
        } else {
          panoRef.current.setPosition(panoData.location.latLng);
          panoRef.current.setPov({ heading: headingDeg, pitch: 0 });
        }
      })
      .catch(() => {
        if (!cancelled) setAvailability('none');
      });

    return () => {
      cancelled = true;
    };
  }, [streetViewLib, posKey]);

  useEffect(() => {
    return () => {
      if (panoRef.current) {
        google.maps.event.clearInstanceListeners(panoRef.current);
        panoRef.current = null;
      }
    };
  }, []);

  const links = buildExternalMapLinks({
    lat: position.lat,
    lng: position.lng,
    headingDeg,
  });

  return (
    <div className="relative w-full h-full min-h-[380px] bg-[#050A16] rounded-xl overflow-hidden border border-[#1B2C4E]">
      <div ref={containerRef} className="w-full h-full min-h-[380px]" />
      {availability === 'loading' && (
        <div className="absolute inset-0 bg-[#050A16]/85 flex flex-col items-center justify-center gap-2 text-xs text-slate-300">
          <Eye className="w-6 h-6 text-cyan-400 animate-pulse" />
          <span>Cargando panorama Street View cercano…</span>
        </div>
      )}
      {availability === 'none' && (
        <div className="absolute inset-0 bg-[#050A16]/95 flex flex-col items-center justify-center gap-3 p-6 text-center text-xs text-slate-300">
          <Eye className="w-8 h-8 text-amber-300" />
          <p className="font-semibold text-slate-100">
            Sin cobertura de Street View en un radio de 75 m de estas coordenadas.
          </p>
          <p className="text-slate-400 max-w-sm">
            Usa la vista Satélite / Híbrido para ver el techo exacto o abre esta ubicación directamente en Google Earth 3D.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <a
              href={links.googleEarthUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 font-bold flex items-center gap-1.5"
            >
              <Globe className="w-3.5 h-3.5" />
              Abrir Google Earth
            </a>
            <a
              href={links.googleStreetViewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg border border-cyan-500/40 text-cyan-200 font-semibold flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Buscar Street View
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function MapsStatusBanner() {
  const isLoaded = useApiIsLoaded();
  const status = useApiLoadingStatus();
  if (status === APILoadingStatus.AUTH_FAILURE || status === APILoadingStatus.FAILED) {
    return (
      <div className="absolute inset-x-3 top-3 z-20 rounded-lg bg-rose-950/90 border border-rose-500/50 px-3 py-2 text-[11px] text-rose-100">
        No se pudo cargar Google Maps JS API. Verifica conexión o cuota y usa los enlaces externos de Google Maps / Earth / OpenStreetMap.
      </div>
    );
  }
  if (!isLoaded) {
    return (
      <div className="absolute inset-x-3 top-3 z-20 rounded-lg bg-[#091122]/90 border border-[#1B2C4E] px-3 py-2 text-[11px] text-cyan-200 flex items-center gap-2">
        <Globe className="w-3.5 h-3.5 animate-spin" />
        Cargando Google Maps Platform…
      </div>
    );
  }
  return null;
}

function CameraConeMarker({
  label,
  headingDeg,
  selected,
  status,
}: {
  label: string;
  headingDeg: number;
  selected: boolean;
  status: SecurityCameraDevice['status'];
}) {
  const color = selected
    ? '#facc15'
    : status === 'online'
      ? '#10b981'
      : status === 'blocked'
        ? '#f43f5e'
        : '#38bdf8';

  return (
    <div className="relative flex flex-col items-center cursor-pointer select-none">
      <svg
        width="56"
        height="56"
        viewBox="0 0 56 56"
        className="pointer-events-none"
        style={{ transform: `rotate(${headingDeg}deg)` }}
      >
        <path
          d="M28 28 L12 6 A26 26 0 0 1 44 6 Z"
          fill={color}
          fillOpacity={selected ? 0.38 : 0.22}
          stroke={color}
          strokeOpacity={0.75}
          strokeWidth="1.2"
        />
      </svg>
      <div
        className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full border-2 shadow-lg flex items-center justify-center"
        style={{
          backgroundColor: '#050912',
          borderColor: color,
        }}
      >
        <Video className="w-3.5 h-3.5" style={{ color }} />
      </div>
      <span className="absolute -bottom-3 whitespace-nowrap px-1.5 py-0.5 rounded bg-[#050912]/90 border border-[#1B2C4E] text-[9px] font-bold text-slate-100 shadow">
        {label}
      </span>
    </div>
  );
}

function CompassWidget({
  headingDeg,
  sensorActive,
  onChangeHeading,
  onRequestSensor,
}: {
  headingDeg: number;
  sensorActive: boolean;
  onChangeHeading: (deg: number) => void;
  onRequestSensor: () => void;
}) {
  const cardinal = headingToCardinalEs(headingDeg);
  return (
    <div className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-200">
          <Compass className="w-4 h-4 text-cyan-400" />
          Brújula en vivo
        </div>
        <button
          type="button"
          onClick={onRequestSensor}
          className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
            sensorActive
              ? 'border-emerald-500/50 text-emerald-300 bg-emerald-500/10'
              : 'border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/10'
          }`}
        >
          {sensorActive ? 'Sensor activo' : 'Activar sensor'}
        </button>
      </div>

      <div className="flex items-center gap-3">
        <div className="relative w-20 h-20 shrink-0 rounded-full bg-[#050A16] border border-[#243B64] flex items-center justify-center shadow-inner">
          <span className="absolute top-1 text-[9px] font-bold text-rose-400">N</span>
          <span className="absolute bottom-1 text-[9px] font-bold text-slate-400">S</span>
          <span className="absolute right-1.5 text-[9px] font-bold text-slate-400">E</span>
          <span className="absolute left-1.5 text-[9px] font-bold text-slate-400">O</span>
          <div
            className="w-full h-full flex items-center justify-center transition-transform duration-150"
            style={{ transform: `rotate(${headingDeg}deg)` }}
          >
            <svg width="48" height="48" viewBox="0 0 48 48">
              <polygon points="24,4 29,24 24,20 19,24" fill="#f43f5e" />
              <polygon points="24,44 29,24 24,28 19,24" fill="#64748b" />
              <circle cx="24" cy="24" r="2.5" fill="#e2e8f0" />
            </svg>
          </div>
        </div>

        <div className="flex-1 min-w-0 flex flex-col gap-1.5">
          <div className="flex items-baseline gap-1.5">
            <span className="font-mono-tabular text-2xl font-bold text-white leading-none">
              {String(Math.round(headingDeg)).padStart(3, '0')}°
            </span>
            <span className="text-sm font-bold text-cyan-300">{cardinal}</span>
          </div>
          <label className="text-[10px] text-slate-400">
            Ajustar rumbo manualmente
            <input
              type="range"
              min={0}
              max={359}
              value={Math.round(headingDeg)}
              onChange={(e) => onChangeHeading(Number(e.target.value))}
              className="w-full mt-1 accent-cyan-400"
            />
          </label>
        </div>
      </div>
    </div>
  );
}

export function GeoMapLocationsView({
  locations,
  cameras,
  emitters,
  humans,
  onCreateLocation,
  onUpdateLocation,
  onDeleteLocation,
  onUpdateCameras,
  onOpenCameraView,
  onOpen3DForLocation,
  onOpenScannerForLocation,
}: GeoMapLocationsViewProps) {
  const mapsApiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const [layerMode, setLayerMode] = useState<MapLayerMode>('hybrid');
  const [clickMode, setClickMode] = useState<ClickPlacementMode>('select');
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(
    locations.find((l) => l.gps)?.id ?? locations[0]?.id ?? null
  );
  const [selectedCameraId, setSelectedCameraId] = useState<string | null>(null);
  const [infoPopup, setInfoPopup] = useState<
    | { kind: 'location'; id: string }
    | { kind: 'camera'; id: string }
    | { kind: 'emitter'; id: string }
    | { kind: 'human'; id: string }
    | null
  >(null);

  const [showBluetoothLayer, setShowBluetoothLayer] = useState(true);
  const [showWifiLayer, setShowWifiLayer] = useState(true);
  const [showHumansLayer, setShowHumansLayer] = useState(true);
  const [showTrailsLayer, setShowTrailsLayer] = useState(true);
  const [bleDetections, setBleDetections] = useState<LocalBleDetection[]>([]);
  const [isScanningBle, setIsScanningBle] = useState(false);

  const [newLocName, setNewLocName] = useState('');
  const [photoLabel, setPhotoLabel] = useState('');
  const [compassHeading, setCompassHeading] = useState(0);
  const [compassSensorActive, setCompassSensorActive] = useState(false);

  const [liveGps, setLiveGps] = useState<GeoPointCoordinate | null>(null);
  const [gpsWatching, setGpsWatching] = useState(false);
  const [gpsStatusMsg, setGpsStatusMsg] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const panSeqRef = useRef(0);
  const [panTarget, setPanTarget] = useState<{ lat: number; lng: number; seq: number } | null>(
    null
  );

  const selectedLocation = useMemo(
    () => locations.find((l) => l.id === selectedLocationId) ?? locations[0] ?? null,
    [locations, selectedLocationId]
  );

  const selectedCamera = useMemo(
    () => cameras.find((c) => c.id === selectedCameraId) ?? null,
    [cameras, selectedCameraId]
  );

  const activeCenter: LatLngLiteral = useMemo(() => {
    if (selectedLocation?.gps && isValidLatLng(selectedLocation.gps.lat, selectedLocation.gps.lng)) {
      return { lat: selectedLocation.gps.lat, lng: selectedLocation.gps.lng };
    }
    if (liveGps && isValidLatLng(liveGps.lat, liveGps.lng)) {
      return { lat: liveGps.lat, lng: liveGps.lng };
    }
    const firstWithGps = locations.find((l) => l.gps && isValidLatLng(l.gps.lat, l.gps.lng));
    if (firstWithGps?.gps) {
      return { lat: firstWithGps.gps.lat, lng: firstWithGps.gps.lng };
    }
    return DEFAULT_CENTER;
  }, [selectedLocation, liveGps, locations]);

  const externalLinks = useMemo(
    () =>
      buildExternalMapLinks({
        lat: activeCenter.lat,
        lng: activeCenter.lng,
        headingDeg: compassHeading,
      }),
    [activeCenter.lat, activeCenter.lng, compassHeading]
  );

  const panToCoords = useCallback((coords: LatLngLiteral) => {
    panSeqRef.current += 1;
    setPanTarget({ lat: coords.lat, lng: coords.lng, seq: panSeqRef.current });
  }, []);

  // DeviceOrientation listener for real compass heading
  useEffect(() => {
    if (!compassSensorActive || typeof window === 'undefined') return;
    const handler = (ev: DeviceOrientationEvent) => {
      const webkitHeading = (ev as DeviceOrientationEvent & { webkitCompassHeading?: number })
        .webkitCompassHeading;
      if (typeof webkitHeading === 'number' && Number.isFinite(webkitHeading)) {
        setCompassHeading(Math.round(normalizeHeadingDeg(webkitHeading)));
      } else if (typeof ev.alpha === 'number' && Number.isFinite(ev.alpha)) {
        setCompassHeading(Math.round(normalizeHeadingDeg(360 - ev.alpha)));
      }
    };
    window.addEventListener('deviceorientation', handler, true);
    return () => window.removeEventListener('deviceorientation', handler, true);
  }, [compassSensorActive]);

  const handleRequestCompass = useCallback(async () => {
    if (typeof window === 'undefined' || typeof DeviceOrientationEvent === 'undefined') {
      setGpsError('Este dispositivo no reporta brújula magnética; usa el deslizador manual.');
      return;
    }
    const maybeReq = (
      DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      }
    ).requestPermission;
    if (typeof maybeReq === 'function') {
      try {
        const res = await maybeReq();
        if (res === 'granted') {
          setCompassSensorActive(true);
        } else {
          setGpsError('Permiso de brújula denegado. Puedes ajustar el rumbo manualmente.');
        }
      } catch {
        setGpsError('No se pudo activar el sensor de brújula.');
      }
    } else {
      setCompassSensorActive((prev) => !prev);
    }
  }, []);

  // Clean up GPS watcher on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const captureGeoFix = useCallback(
    (onSuccess?: (fix: GeoPointCoordinate) => void) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setGpsError('Este navegador no soporta geolocalización GPS.');
        return;
      }
      setGpsError(null);
      setGpsStatusMsg('Obteniendo señal GPS…');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const fix: GeoPointCoordinate = {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
            accuracyM: Number.isFinite(pos.coords.accuracy)
              ? Math.round(pos.coords.accuracy)
              : undefined,
            altitudeM:
              typeof pos.coords.altitude === 'number' && Number.isFinite(pos.coords.altitude)
                ? Math.round(pos.coords.altitude)
                : undefined,
            headingDeg:
              typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
                ? Math.round(normalizeHeadingDeg(pos.coords.heading))
                : compassHeading,
            capturedAt: Date.now(),
          };
          setLiveGps(fix);
          if (typeof fix.headingDeg === 'number') setCompassHeading(fix.headingDeg);
          setGpsStatusMsg(
            `GPS exacto obtenido${fix.accuracyM ? ` (±${fix.accuracyM} m)` : ''}.`
          );
          panToCoords({ lat: fix.lat, lng: fix.lng });
          onSuccess?.(fix);
        },
        (err) => {
          setGpsStatusMsg(null);
          if (err.code === err.PERMISSION_DENIED) {
            setGpsError('Permiso de ubicación GPS denegado en el navegador.');
          } else {
            setGpsError('No se pudo obtener una lectura GPS. Intenta en exteriores o marca el punto en el mapa.');
          }
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
      );
    },
    [compassHeading, panToCoords]
  );

  const toggleLiveGpsWatch = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Geolocalización GPS no disponible.');
      return;
    }
    if (gpsWatching) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setGpsWatching(false);
      setGpsStatusMsg('Seguimiento GPS pausado.');
      return;
    }
    setGpsError(null);
    setGpsWatching(true);
    setGpsStatusMsg('Siguiendo tu ubicación GPS en vivo…');
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const fix: GeoPointCoordinate = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyM: Math.round(pos.coords.accuracy),
          altitudeM:
            typeof pos.coords.altitude === 'number' && Number.isFinite(pos.coords.altitude)
              ? Math.round(pos.coords.altitude)
              : undefined,
          headingDeg:
            typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
              ? Math.round(normalizeHeadingDeg(pos.coords.heading))
              : undefined,
          capturedAt: Date.now(),
        };
        setLiveGps(fix);
        if (typeof fix.headingDeg === 'number') {
          setCompassHeading(fix.headingDeg);
        }
      },
      () => {
        setGpsError('Se perdió la señal de seguimiento GPS.');
        setGpsWatching(false);
      },
      { enableHighAccuracy: true, maximumAge: 4000, timeout: 15000 }
    );
  }, [gpsWatching]);

  const handleMarkNewLocationAtGps = useCallback(() => {
    captureGeoFix((fix) => {
      const name = newLocName.trim() || `Locación GPS ${locations.length + 1}`;
      const created = onCreateLocation({
        name,
        center: { x: 0, z: 0 },
        radiusMeters: 8,
        colorHex: LOCATION_COLORS[locations.length % LOCATION_COLORS.length],
        gps: fix,
        referencePhotos: [],
      });
      setSelectedLocationId(created.id);
      setNewLocName('');
      setGpsStatusMsg(`Locación "${created.name}" marcada con GPS y lista para cámaras.`);
    });
  }, [captureGeoFix, newLocName, locations.length, onCreateLocation]);

  const handleAssignGpsToSelectedLocation = useCallback(() => {
    if (!selectedLocation) return;
    captureGeoFix((fix) => {
      onUpdateLocation({ ...selectedLocation, gps: fix });
      setGpsStatusMsg(`GPS actualizado en "${selectedLocation.name}".`);
    });
  }, [captureGeoFix, selectedLocation, onUpdateLocation]);

  const handleMapClick = useCallback(
    (latLng: LatLngLiteral) => {
      const fixedGps: GeoPointCoordinate = {
        lat: Number(latLng.lat.toFixed(6)),
        lng: Number(latLng.lng.toFixed(6)),
        headingDeg: compassHeading,
        capturedAt: Date.now(),
      };

      if (clickMode === 'place_location') {
        if (selectedLocation) {
          onUpdateLocation({ ...selectedLocation, gps: fixedGps });
          setGpsStatusMsg(`Ubicación "${selectedLocation.name}" fijada en ${formatCoordinates(fixedGps.lat, fixedGps.lng)}.`);
        } else {
          const created = onCreateLocation({
            name: newLocName.trim() || `Locación ${locations.length + 1}`,
            center: { x: 0, z: 0 },
            radiusMeters: 8,
            colorHex: LOCATION_COLORS[locations.length % LOCATION_COLORS.length],
            gps: fixedGps,
            referencePhotos: [],
          });
          setSelectedLocationId(created.id);
          setNewLocName('');
        }
        setClickMode('select');
      } else if (clickMode === 'place_camera' && selectedCamera) {
        onUpdateCameras(
          cameras.map((cam) =>
            cam.id === selectedCamera.id
              ? {
                  ...cam,
                  locationId: selectedLocation?.id ?? cam.locationId,
                  locationName: selectedLocation?.name ?? cam.locationName,
                  gps: fixedGps,
                  headingDeg: compassHeading,
                }
              : cam
          )
        );
        setGpsStatusMsg(`Cámara "${selectedCamera.name}" posicionada en el mapa.`);
        setClickMode('select');
      }
    },
    [
      clickMode,
      compassHeading,
      selectedLocation,
      selectedCamera,
      newLocName,
      locations.length,
      cameras,
      onCreateLocation,
      onUpdateLocation,
      onUpdateCameras,
    ]
  );

  const handleAutoPlaceCameras = useCallback(() => {
    if (!selectedLocation?.gps) {
      setGpsError('Primero marca una ubicación GPS para esta locación.');
      return;
    }
    if (cameras.length === 0) {
      setGpsError('No hay cámaras vinculadas todavía. Vincula una en Dispositivos o Cámaras.');
      return;
    }
    setGpsError(null);
    const updated = autoPlaceCamerasForLocation(selectedLocation, cameras, {
      overwriteExisting: true,
    });
    onUpdateCameras(updated);
    const placedCount = updated.filter((c) => c.gps && (!c.locationId || c.locationId === selectedLocation.id)).length;
    setGpsStatusMsg(
      `${placedCount} punto${placedCount === 1 ? '' : 's'} de cámara generado${placedCount === 1 ? '' : 's'} sobre "${selectedLocation.name}".`
    );
  }, [selectedLocation, cameras, onUpdateCameras]);

  const handleAddReferencePhoto = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0 || !selectedLocation) return;
      const newPhotos: LocationReferencePhoto[] = [];
      for (const file of Array.from(files).slice(0, 6)) {
        const dataUrl = await compressPhotoToJpegDataUrl(file);
        newPhotos.push({
          id: `geo-photo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          dataUrl,
          label:
            photoLabel.trim() ||
            `${headingToCardinalEs(compassHeading)} ${Math.round(compassHeading)}° · ${new Date().toLocaleTimeString('es-MX', {
              hour: '2-digit',
              minute: '2-digit',
            })}`,
          headingDeg: Math.round(compassHeading),
          gps: liveGps ?? selectedLocation.gps,
          capturedAt: Date.now(),
        });
      }
      onUpdateLocation({
        ...selectedLocation,
        referencePhotos: [...(selectedLocation.referencePhotos ?? []), ...newPhotos].slice(-12),
      });
      setPhotoLabel('');
      setGpsStatusMsg(
        `${newPhotos.length} foto${newPhotos.length === 1 ? '' : 's'} de referencia agregada${newPhotos.length === 1 ? '' : 's'} a "${selectedLocation.name}".`
      );
    },
    [selectedLocation, photoLabel, compassHeading, liveGps, onUpdateLocation]
  );

  const handleDeletePhoto = useCallback(
    (photoId: string) => {
      if (!selectedLocation) return;
      onUpdateLocation({
        ...selectedLocation,
        referencePhotos: (selectedLocation.referencePhotos ?? []).filter((p) => p.id !== photoId),
      });
    },
    [selectedLocation, onUpdateLocation]
  );

  const handleUpdateCameraHeading = useCallback(
    (camId: string, headingDeg: number) => {
      onUpdateCameras(
        cameras.map((cam) =>
          cam.id === camId
            ? {
                ...cam,
                headingDeg: Math.round(normalizeHeadingDeg(headingDeg)),
                gps: cam.gps
                  ? { ...cam.gps, headingDeg: Math.round(normalizeHeadingDeg(headingDeg)) }
                  : cam.gps,
              }
            : cam
        )
      );
    },
    [cameras, onUpdateCameras]
  );

  const handleDropCameraNearLocation = useCallback(
    (camId: string) => {
      if (!selectedLocation?.gps) return;
      const offset = offsetLatLngByMeters(
        selectedLocation.gps,
        Math.sin((compassHeading * Math.PI) / 180) * 10,
        Math.cos((compassHeading * Math.PI) / 180) * 10
      );
      onUpdateCameras(
        cameras.map((c) =>
          c.id === camId
            ? {
                ...c,
                locationId: selectedLocation.id,
                locationName: selectedLocation.name,
                headingDeg: Math.round(normalizeHeadingDeg(compassHeading + 180)),
                gps: {
                  lat: Number(offset.lat.toFixed(6)),
                  lng: Number(offset.lng.toFixed(6)),
                  headingDeg: Math.round(normalizeHeadingDeg(compassHeading + 180)),
                  capturedAt: Date.now(),
                },
              }
            : c
        )
      );
      setSelectedCameraId(camId);
    },
    [selectedLocation, compassHeading, cameras, onUpdateCameras]
  );

  const gpsCameras = useMemo(
    () => cameras.filter((c) => c.gps && isValidLatLng(c.gps.lat, c.gps.lng)),
    [cameras]
  );

  // Anchor location for projecting local 3D emitters & radar persons onto real GPS coordinates
  const projectionAnchor: LocationZone = useMemo(() => {
    if (selectedLocation?.gps && isValidLatLng(selectedLocation.gps.lat, selectedLocation.gps.lng)) {
      return selectedLocation;
    }
    return {
      id: selectedLocation?.id ?? 'gps-anchor',
      name: selectedLocation?.name ?? 'Punto GPS activo',
      center: selectedLocation?.center ?? { x: 0, z: 0 },
      radiusMeters: selectedLocation?.radiusMeters ?? 8,
      colorHex: selectedLocation?.colorHex ?? '#06b6d4',
      gps: {
        lat: activeCenter.lat,
        lng: activeCenter.lng,
        headingDeg: compassHeading,
        capturedAt: Date.now(),
      },
      createdAt: selectedLocation?.createdAt ?? Date.now(),
    };
  }, [selectedLocation, activeCenter.lat, activeCenter.lng, compassHeading]);

  const projectedEmitters = useMemo(() => {
    return emitters
      .map((em) => {
        const pos = em.estimatedPosition ?? em.position;
        const gpsPos = projectLocalPointToGps(projectionAnchor, { x: pos.x, z: pos.z });
        if (!gpsPos) return null;
        const distEst = estimateDistanceFromRssi(em.rssiDbm);
        return {
          emitter: em,
          gps: gpsPos,
          distEst,
          isBluetooth: em.kind === 'bluetooth',
          isWifi: em.kind === 'wifi_router' || em.kind === 'wifi_video_tx',
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [emitters, projectionAnchor]);

  const projectedHumans = useMemo(() => {
    return humans
      .map((h) => {
        const gpsPos = projectLocalPointToGps(projectionAnchor, { x: h.position.x, z: h.position.z });
        if (!gpsPos) return null;
        const trailGps = (h.trail ?? [])
          .map((tp) => projectLocalPointToGps(projectionAnchor, { x: tp.x, z: tp.z }))
          .filter((p): p is LatLngLiteral => p !== null);
        return { human: h, gps: gpsPos, trailGps };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [humans, projectionAnchor]);

  const trailSegments: TrailSegment[] = useMemo(() => {
    if (!showTrailsLayer) return [];
    const segs: TrailSegment[] = [];
    if (showHumansLayer) {
      for (const item of projectedHumans) {
        if (item.trailGps.length >= 2) {
          segs.push({
            id: `human-trail-${item.human.id}`,
            color: item.human.behindWall ? '#f43f5e' : '#f59e0b',
            path: item.trailGps,
          });
        }
      }
    }
    if (projectionAnchor.gps) {
      for (const item of projectedEmitters) {
        if (item.isBluetooth && !showBluetoothLayer) continue;
        if (!item.isBluetooth && !showWifiLayer) continue;
        if (item.emitter.status === 'moving') {
          segs.push({
            id: `rf-link-${item.emitter.id}`,
            color: item.isBluetooth ? '#38bdf8' : '#a855f7',
            path: [projectionAnchor.gps, item.gps],
            dashed: true,
          });
        }
      }
    }
    return segs;
  }, [showTrailsLayer, showHumansLayer, showBluetoothLayer, showWifiLayer, projectedHumans, projectedEmitters, projectionAnchor]);

  const handleScanRealBluetooth = useCallback(async () => {
    const navBt = navigator as Navigator & {
      bluetooth?: {
        requestDevice: (opts: { acceptAllDevices: boolean }) => Promise<{ id?: string; name?: string }>;
      };
    };
    if (!navBt.bluetooth) {
      setGpsError('Web Bluetooth no está disponible en este navegador (usa Chrome/Edge en Android o escritorio).');
      return;
    }
    setIsScanningBle(true);
    setGpsError(null);
    try {
      const dev = await navBt.bluetooth.requestDevice({ acceptAllDevices: true });
      const coords = liveGps ?? {
        lat: activeCenter.lat,
        lng: activeCenter.lng,
        headingDeg: compassHeading,
        capturedAt: Date.now(),
      };
      const entry: LocalBleDetection = {
        id: dev.id || `ble-${Date.now()}`,
        name: dev.name?.trim() || 'Dispositivo Bluetooth BLE',
        gps: coords,
        detectedAt: Date.now(),
        note: `Detectado vía Web Bluetooth en ${selectedLocation?.name ?? 'ubicación GPS actual'} (${headingToCardinalEs(compassHeading)} ${Math.round(compassHeading)}°).`,
      };
      setBleDetections((prev) => [entry, ...prev.filter((d) => d.id !== entry.id)].slice(0, 16));
      setGpsStatusMsg(`Bluetooth real detectado y marcado: "${entry.name}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('cancel')) {
        setGpsError('No se pudo escanear Bluetooth BLE. Verifica permisos del navegador.');
      }
    } finally {
      setIsScanningBle(false);
    }
  }, [liveGps, activeCenter.lat, activeCenter.lng, compassHeading, selectedLocation]);

  return (
    <div className="w-full h-full overflow-y-auto p-3 sm:p-5 bg-[#050912]">
      <div className="max-w-7xl mx-auto flex flex-col gap-4">
        {/* Top Header */}
        <header className="rounded-xl bg-gradient-to-r from-[#091122] via-[#0B162C] to-[#091122] border border-[#1B2C4E] p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5 text-cyan-300" />
            </div>
            <div>
              <h1 className="font-display text-lg sm:text-xl font-bold text-white">
                Mapa GPS, Brújula y Locaciones Reales
              </h1>
              <p className="text-xs text-slate-300 mt-0.5">
                Marca coordenadas exactas con GPS, adjunta fotos de referencia por orientación, explora Google Maps / Satélite / Street View / Earth y posiciona tus cámaras sobre el mapa real.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleMarkNewLocationAtGps}
              className="px-3.5 py-2 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-[0_0_16px_rgba(6,182,212,0.3)]"
            >
              <LocateFixed className="w-4 h-4" />
              Marcar mi ubicación GPS
            </button>
            <button
              type="button"
              onClick={toggleLiveGpsWatch}
              className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${
                gpsWatching
                  ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                  : 'border-[#263C63] bg-[#070D1A] text-slate-200 hover:border-cyan-400'
              }`}
            >
              <Navigation className="w-3.5 h-3.5" />
              {gpsWatching ? 'GPS en vivo ON' : 'Seguir GPS'}
            </button>
          </div>
        </header>

        {/* Feedback banners */}
        {(gpsStatusMsg || gpsError) && (
          <div className="flex flex-wrap gap-2">
            {gpsStatusMsg && (
              <div className="px-3 py-2 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{gpsStatusMsg}</span>
              </div>
            )}
            {gpsError && (
              <div className="px-3 py-2 rounded-lg bg-amber-950/60 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-2">
                <Crosshair className="w-4 h-4 shrink-0" />
                <span>{gpsError}</span>
              </div>
            )}
          </div>
        )}

        {/* Main Grid: Map + Street View on Left, Controls / Compass / Photos / Cameras on Right */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left Column: Map & External Providers */}
          <div className="xl:col-span-8 flex flex-col gap-3">
            {/* Layer Switcher + Placement Mode */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#091122] border border-[#1B2C4E] p-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-cyan-400 ml-1" />
                {(
                  [
                    { id: 'roadmap', label: 'Mapa' },
                    { id: 'satellite', label: 'Satélite' },
                    { id: 'hybrid', label: 'Híbrido' },
                    { id: 'terrain', label: 'Relieve' },
                    { id: 'streetview', label: 'Street View' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setLayerMode(tab.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                      layerMode === tab.id
                        ? 'bg-cyan-500 text-slate-950'
                        : 'bg-[#050A16] border border-[#1B2C4E] text-slate-300 hover:border-cyan-500/50'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setClickMode((m) => (m === 'place_location' ? 'select' : 'place_location'))
                  }
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1 ${
                    clickMode === 'place_location'
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'border-[#1B2C4E] bg-[#050A16] text-slate-300 hover:border-amber-400/50'
                  }`}
                >
                  <Plus className="w-3 h-3" />
                  {clickMode === 'place_location' ? 'Clic en mapa…' : 'Fijar locación'}
                </button>
                {selectedCamera && (
                  <button
                    type="button"
                    onClick={() =>
                      setClickMode((m) => (m === 'place_camera' ? 'select' : 'place_camera'))
                    }
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1 ${
                      clickMode === 'place_camera'
                        ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                        : 'border-[#1B2C4E] bg-[#050A16] text-slate-300 hover:border-emerald-400/50'
                    }`}
                  >
                    <Video className="w-3 h-3" />
                    {clickMode === 'place_camera' ? 'Clic para cámara…' : 'Mover cámara'}
                  </button>
                )}
              </div>
            </div>

            {/* Interactive Google Map / Street View Viewport */}
            <div className="relative w-full h-[460px] sm:h-[520px] rounded-xl overflow-hidden border border-[#1B2C4E] bg-[#050A16]">
              {mapsApiKey ? (
                <APIProvider apiKey={mapsApiKey} language="es" region="MX">
                  {layerMode === 'streetview' ? (
                    <InlineStreetViewPanel
                      position={activeCenter}
                      headingDeg={compassHeading}
                      onHeadingChange={setCompassHeading}
                    />
                  ) : (
                    <>
                      <MapsStatusBanner />
                      <GoogleMap
                        mapId="DEMO_MAP_ID"
                        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                        defaultCenter={activeCenter}
                        defaultZoom={18}
                        gestureHandling="greedy"
                        streetViewControl={true}
                        mapTypeControl={false}
                        fullscreenControl={true}
                        style={{ width: '100%', height: '100%' }}
                        onClick={(ev) => {
                          if (ev.detail.latLng) {
                            handleMapClick(ev.detail.latLng);
                          }
                        }}
                      >
                        <MapTypeAndCameraSync
                          mapTypeId={layerMode}
                          centerTarget={panTarget}
                          zoomTarget={18}
                        />

                        {/* Live user GPS blue dot */}
                        {liveGps && (
                          <AdvancedMarker
                            position={{ lat: liveGps.lat, lng: liveGps.lng }}
                            title="Tu ubicación GPS actual"
                          >
                            <div className="relative flex items-center justify-center">
                              <span className="absolute w-7 h-7 rounded-full bg-blue-500/30 animate-ping" />
                              <span className="w-4 h-4 rounded-full bg-blue-500 border-2 border-white shadow-lg" />
                            </div>
                          </AdvancedMarker>
                        )}

                        {/* Location Zone Pins */}
                        {locations
                          .filter((l) => l.gps && isValidLatLng(l.gps.lat, l.gps.lng))
                          .map((loc) => {
                            const isSel = loc.id === selectedLocation?.id;
                            return (
                              <AdvancedMarker
                                key={loc.id}
                                position={{ lat: loc.gps!.lat, lng: loc.gps!.lng }}
                                onClick={() => {
                                  setSelectedLocationId(loc.id);
                                  setInfoPopup({ kind: 'location', id: loc.id });
                                }}
                              >
                                <div className="flex flex-col items-center cursor-pointer select-none">
                                  <div
                                    className="px-2 py-1 rounded-full border-2 shadow-lg flex items-center gap-1 text-[10px] font-bold text-white"
                                    style={{
                                      backgroundColor: '#050912',
                                      borderColor: isSel ? '#22d3ee' : loc.colorHex,
                                    }}
                                  >
                                    <MapPin
                                      className="w-3.5 h-3.5"
                                      style={{ color: loc.colorHex }}
                                    />
                                    <span>{loc.name}</span>
                                    {(loc.referencePhotos?.length ?? 0) > 0 && (
                                      <span className="text-cyan-300">
                                        ({loc.referencePhotos!.length})
                                      </span>
                                    )}
                                  </div>
                                  <div
                                    className="w-2.5 h-2.5 rotate-45 -mt-1.5 border-r-2 border-b-2"
                                    style={{
                                      backgroundColor: '#050912',
                                      borderColor: isSel ? '#22d3ee' : loc.colorHex,
                                    }}
                                  />
                                </div>
                              </AdvancedMarker>
                            );
                          })}

                        {/* Camera GPS Pins with directional FOV cone */}
                        {gpsCameras.map((cam) => (
                          <AdvancedMarker
                            key={cam.id}
                            position={{ lat: cam.gps!.lat, lng: cam.gps!.lng }}
                            onClick={() => {
                              setSelectedCameraId(cam.id);
                              setInfoPopup({ kind: 'camera', id: cam.id });
                            }}
                          >
                            <CameraConeMarker
                              label={cam.name}
                              headingDeg={cam.headingDeg ?? cam.gps?.headingDeg ?? 0}
                              selected={cam.id === selectedCameraId}
                              status={cam.status}
                            />
                          </AdvancedMarker>
                        ))}

                        {/* Imperative movement trails for radar persons & moving RF nodes */}
                        <TrailPolylineLayer segments={trailSegments} />

                        {/* Real Web Bluetooth detections */}
                        {showBluetoothLayer &&
                          bleDetections.map((ble) => (
                            <AdvancedMarker
                              key={`ble-${ble.id}`}
                              position={{ lat: ble.gps.lat, lng: ble.gps.lng }}
                              title={ble.name}
                            >
                              <div className="px-2 py-1 rounded-full bg-sky-950/95 border border-sky-400 text-[9px] font-bold text-sky-200 flex items-center gap-1 shadow-lg">
                                <Bluetooth className="w-3 h-3 text-sky-300" />
                                <span>{ble.name}</span>
                              </div>
                            </AdvancedMarker>
                          ))}

                        {/* Bluetooth / Wi-Fi / RF Emitter Markers */}
                        {projectedEmitters.map(({ emitter: em, gps: emGps, isBluetooth }) => {
                          if (isBluetooth && !showBluetoothLayer) return null;
                          if (!isBluetooth && !showWifiLayer) return null;
                          const badgeColor = em.isHiddenRisk
                            ? '#f43f5e'
                            : isBluetooth
                              ? '#38bdf8'
                              : '#a855f7';
                          return (
                            <AdvancedMarker
                              key={`em-${em.id}`}
                              position={emGps}
                              onClick={() => setInfoPopup({ kind: 'emitter', id: em.id })}
                            >
                              <div
                                className="px-2 py-0.5 rounded-full bg-[#050912]/95 border shadow-lg flex items-center gap-1 text-[9px] font-bold text-white cursor-pointer"
                                style={{ borderColor: badgeColor }}
                              >
                                {isBluetooth ? (
                                  <Bluetooth className="w-3 h-3" style={{ color: badgeColor }} />
                                ) : (
                                  <Wifi className="w-3 h-3" style={{ color: badgeColor }} />
                                )}
                                <span className="max-w-[96px] truncate">{em.name}</span>
                              </div>
                            </AdvancedMarker>
                          );
                        })}

                        {/* Physical Person Radar Markers */}
                        {showHumansLayer &&
                          projectedHumans.map(({ human: h, gps: hGps }) => {
                            const hColor = h.behindWall ? '#f43f5e' : '#f59e0b';
                            return (
                              <AdvancedMarker
                                key={`hum-${h.id}`}
                                position={hGps}
                                onClick={() => setInfoPopup({ kind: 'human', id: h.id })}
                              >
                                <div className="relative flex flex-col items-center cursor-pointer select-none">
                                  <span
                                    className="w-8 h-8 rounded-full animate-ping absolute opacity-40"
                                    style={{ backgroundColor: hColor }}
                                  />
                                  <div
                                    className="w-7 h-7 rounded-full border-2 bg-[#050912] flex items-center justify-center shadow-lg z-10"
                                    style={{ borderColor: hColor }}
                                  >
                                    <Users className="w-3.5 h-3.5" style={{ color: hColor }} />
                                  </div>
                                  <span className="mt-0.5 px-1.5 py-0.5 rounded bg-[#050912]/90 border border-[#1B2C4E] text-[8px] font-bold text-amber-200 whitespace-nowrap">
                                    {h.label} · {h.speedMps.toFixed(1)} m/s
                                  </span>
                                </div>
                              </AdvancedMarker>
                            );
                          })}

                        {/* InfoWindow for selected location, camera, emitter or person */}
                        {infoPopup?.kind === 'location' && (() => {
                          const loc = locations.find((l) => l.id === infoPopup.id);
                          if (!loc?.gps) return null;
                          return (
                            <InfoWindow
                              position={{ lat: loc.gps.lat, lng: loc.gps.lng }}
                              onCloseClick={() => setInfoPopup(null)}
                            >
                              <div className="p-1 text-slate-900 text-xs max-w-[220px]">
                                <div className="font-bold">{loc.name}</div>
                                <div className="font-mono text-[10px] text-slate-600 mt-0.5">
                                  {formatCoordinates(loc.gps.lat, loc.gps.lng)}
                                </div>
                                <div className="text-[10px] text-slate-700 mt-1">
                                  Fotos de ref: {loc.referencePhotos?.length ?? 0}
                                </div>
                              </div>
                            </InfoWindow>
                          );
                        })()}

                        {infoPopup?.kind === 'camera' && (() => {
                          const cam = cameras.find((c) => c.id === infoPopup.id);
                          if (!cam?.gps) return null;
                          const dist = selectedLocation?.gps
                            ? Math.round(haversineDistanceMeters(selectedLocation.gps, cam.gps))
                            : null;
                          return (
                            <InfoWindow
                              position={{ lat: cam.gps.lat, lng: cam.gps.lng }}
                              onCloseClick={() => setInfoPopup(null)}
                            >
                              <div className="p-1 text-slate-900 text-xs max-w-[220px]">
                                <div className="font-bold">{cam.name}</div>
                                <div className="font-mono text-[10px] text-slate-600">
                                  {formatCoordinates(cam.gps.lat, cam.gps.lng)}
                                </div>
                                <div className="text-[10px] text-slate-700 mt-1">
                                  Rumbo: {cam.headingDeg ?? 0}° ({headingToCardinalEs(cam.headingDeg ?? 0)})
                                  {dist !== null ? ` · ${dist} m del centro` : ''}
                                </div>
                              </div>
                            </InfoWindow>
                          );
                        })()}

                        {infoPopup?.kind === 'emitter' && (() => {
                          const item = projectedEmitters.find((x) => x.emitter.id === infoPopup.id);
                          if (!item) return null;
                          const { emitter: em, gps: emGps, distEst } = item;
                          return (
                            <InfoWindow
                              position={emGps}
                              onCloseClick={() => setInfoPopup(null)}
                            >
                              <div className="p-1 text-slate-900 text-xs max-w-[240px]">
                                <div className="font-bold">{em.name}</div>
                                <div className="text-[10px] text-slate-700">
                                  {describeEmitterKindEs(em.kind)} · {em.frequencyLabel}
                                </div>
                                <div className="text-[10px] text-slate-700 mt-0.5">
                                  Locación: <strong>{em.roomName}</strong> · RSSI {em.rssiDbm.toFixed(0)} dBm (~{distEst} m)
                                </div>
                                <div className="font-mono text-[10px] text-slate-600">
                                  {formatCoordinates(emGps.lat, emGps.lng)}
                                </div>
                              </div>
                            </InfoWindow>
                          );
                        })()}

                        {infoPopup?.kind === 'human' && (() => {
                          const item = projectedHumans.find((x) => x.human.id === infoPopup.id);
                          if (!item) return null;
                          const { human: h, gps: hGps } = item;
                          return (
                            <InfoWindow
                              position={hGps}
                              onCloseClick={() => setInfoPopup(null)}
                            >
                              <div className="p-1 text-slate-900 text-xs max-w-[240px]">
                                <div className="font-bold">{h.label}</div>
                                <div className="text-[10px] text-slate-700">
                                  {describeHumanPostureEs(h.posture)} · {h.speedMps.toFixed(2)} m/s · {describeHumanSourceEs(h.source)}
                                </div>
                                <div className="text-[10px] text-slate-700 mt-0.5">
                                  Locación: <strong>{h.roomName}</strong>
                                  {h.behindWall ? ' · Tras muro' : ''}
                                </div>
                                <div className="font-mono text-[10px] text-slate-600">
                                  {formatCoordinates(hGps.lat, hGps.lng)}
                                </div>
                              </div>
                            </InfoWindow>
                          );
                        })()}
                      </GoogleMap>
                    </>
                  )}
                </APIProvider>
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center gap-3 text-xs text-slate-300">
                  <Globe className="w-10 h-10 text-cyan-400" />
                  <p className="font-semibold text-white">
                    Google Maps API aún no está disponible en este entorno.
                  </p>
                  <p className="text-slate-400 max-w-md">
                    Aun así puedes registrar tu GPS exacto, brújula, fotos de referencia y abrir la ubicación en Google Maps, Google Earth 3D, Street View u OpenStreetMap.
                  </p>
                </div>
              )}

              {/* Subtle Coordinate Overlay */}
              <div className="absolute left-3 bottom-3 z-10 px-2.5 py-1.5 rounded-lg bg-[#050912]/88 border border-[#1B2C4E] backdrop-blur text-[10px] font-mono-tabular text-cyan-200 flex items-center gap-2 pointer-events-none">
                <Radar className="w-3 h-3 text-cyan-400" />
                <span>{formatCoordinates(activeCenter.lat, activeCenter.lng)}</span>
                <span className="text-slate-400">
                  {headingToCardinalEs(compassHeading)} {Math.round(compassHeading)}°
                </span>
                {liveGps?.accuracyM && (
                  <span className="text-emerald-300">±{liveGps.accuracyM}m</span>
                )}
              </div>
            </div>

            {/* External Map Launchers (Google Earth 3D, Google Maps, Street View, OSM, Apple Maps) */}
            <div className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-cyan-400" />
                Abrir locación en otros mapas:
              </span>
              <div className="flex flex-wrap gap-1.5">
                <a
                  href={externalLinks.googleEarthUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg bg-[#050A16] border border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/15 text-[11px] font-semibold flex items-center gap-1"
                >
                  <Globe className="w-3 h-3" />
                  Google Earth 3D
                </a>
                <a
                  href={externalLinks.googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg bg-[#050A16] border border-[#1B2C4E] text-slate-200 hover:border-cyan-400 text-[11px] font-semibold flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  Google Maps
                </a>
                <a
                  href={externalLinks.googleStreetViewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg bg-[#050A16] border border-[#1B2C4E] text-slate-200 hover:border-cyan-400 text-[11px] font-semibold flex items-center gap-1"
                >
                  <Eye className="w-3 h-3" />
                  Street View
                </a>
                <a
                  href={externalLinks.openStreetMapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg bg-[#050A16] border border-[#1B2C4E] text-slate-200 hover:border-cyan-400 text-[11px] font-semibold flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  OpenStreetMap
                </a>
                <a
                  href={externalLinks.appleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-lg bg-[#050A16] border border-[#1B2C4E] text-slate-200 hover:border-cyan-400 text-[11px] font-semibold flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" />
                  Apple Maps
                </a>
              </div>
            </div>
          </div>

          {/* Right Column: Compass + Locations + Reference Photos + Camera Pins */}
          <div className="xl:col-span-4 flex flex-col gap-3">
            {/* Live Compass */}
            <CompassWidget
              headingDeg={compassHeading}
              sensorActive={compassSensorActive}
              onChangeHeading={setCompassHeading}
              onRequestSensor={() => void handleRequestCompass()}
            />

            {/* Locations Selector & Create */}
            <div className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-3 flex flex-col gap-2.5">
              <div className="text-xs font-bold text-slate-100 flex items-center justify-between">
                <span>Locaciones registradas ({locations.length})</span>
                {selectedLocation?.gps && (
                  <button
                    type="button"
                    onClick={() => panToCoords(selectedLocation.gps!)}
                    className="text-[10px] text-cyan-300 hover:underline"
                  >
                    Centrar mapa
                  </button>
                )}
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={newLocName}
                  onChange={(e) => setNewLocName(e.target.value)}
                  placeholder="Nombre (ej. Casa, Bodega, Patio)"
                  className="flex-1 min-w-0 bg-[#050A16] border border-[#1B2C4E] rounded-lg px-2.5 py-1.5 text-xs text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleMarkNewLocationAtGps}
                  className="px-2.5 py-1.5 rounded-lg bg-cyan-500 text-slate-950 font-bold text-[11px] shrink-0"
                >
                  + GPS
                </button>
              </div>

              <div className="max-h-40 overflow-y-auto flex flex-col gap-1.5">
                {locations.length === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    Todavía no hay locaciones. Pulsa <strong>Marcar mi ubicación GPS</strong> o usa <strong>Fijar locación</strong> en el mapa.
                  </p>
                ) : (
                  locations.map((loc) => {
                    const active = loc.id === selectedLocation?.id;
                    return (
                      <div
                        key={loc.id}
                        className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer ${
                          active
                            ? 'bg-cyan-500/10 border-cyan-400/70'
                            : 'bg-[#050A16] border-[#1B2C4E] hover:border-slate-600'
                        }`}
                        onClick={() => {
                          setSelectedLocationId(loc.id);
                          if (loc.gps) panToCoords(loc.gps);
                        }}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-100 truncate flex items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: loc.colorHex }}
                            />
                            {loc.name}
                          </div>
                          <div className="text-[10px] font-mono-tabular text-slate-400">
                            {loc.gps
                              ? formatCoordinates(loc.gps.lat, loc.gps.lng)
                              : 'Sin GPS todavía'}
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Eliminar ${loc.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteLocation(loc.id);
                          }}
                          className="p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {selectedLocation && (
                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-[#1B2C4E]">
                  <button
                    type="button"
                    onClick={handleAssignGpsToSelectedLocation}
                    className="px-2.5 py-1.5 rounded-lg bg-[#050A16] border border-cyan-500/40 text-cyan-200 text-[10px] font-semibold flex items-center gap-1"
                  >
                    <LocateFixed className="w-3 h-3" />
                    Actualizar GPS aquí
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenScannerForLocation(selectedLocation.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#050A16] border border-violet-500/40 text-violet-200 text-[10px] font-semibold flex items-center gap-1"
                  >
                    <ScanLine className="w-3 h-3" />
                    Modelo 3D IA
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpen3DForLocation(selectedLocation.id)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#050A16] border border-[#1B2C4E] text-slate-200 text-[10px] font-semibold flex items-center gap-1"
                  >
                    <Box className="w-3 h-3" />
                    Ver en 3D
                  </button>
                </div>
              )}
            </div>

            {/* Reference Photos per Location */}
            {selectedLocation && (
              <div className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-3 flex flex-col gap-2.5">
                <div className="flex items-center justify-between text-xs font-bold text-slate-100">
                  <span className="flex items-center gap-1.5">
                    <Camera className="w-3.5 h-3.5 text-cyan-400" />
                    Fotos de referencia · {selectedLocation.name}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {selectedLocation.referencePhotos?.length ?? 0}/12
                  </span>
                </div>

                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={photoLabel}
                    onChange={(e) => setPhotoLabel(e.target.value)}
                    placeholder="Etiqueta (ej. Fachada Norte)"
                    className="flex-1 min-w-0 bg-[#050A16] border border-[#1B2C4E] rounded-lg px-2 py-1.5 text-[11px] text-slate-100"
                  />
                  <label className="cursor-pointer px-2.5 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 text-[11px] font-semibold flex items-center gap-1 shrink-0">
                    <ImagePlus className="w-3.5 h-3.5" />
                    Agregar
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleAddReferencePhoto(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {(selectedLocation.referencePhotos?.length ?? 0) === 0 ? (
                  <p className="text-[11px] text-slate-400">
                    Toma o sube fotos de referencia de esta ubicación; se guardan marcadas con el ángulo de la brújula ({headingToCardinalEs(compassHeading)} {Math.round(compassHeading)}°).
                  </p>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    {selectedLocation.referencePhotos!.map((photo) => (
                      <div
                        key={photo.id}
                        className="relative group rounded-lg overflow-hidden border border-[#1B2C4E] bg-[#050A16]"
                      >
                        <img
                          src={photo.dataUrl}
                          alt={photo.label}
                          className="w-full h-20 object-cover"
                        />
                        <div className="p-1 text-[9px] text-slate-200 truncate">
                          {photo.label}
                        </div>
                        {typeof photo.headingDeg === 'number' && (
                          <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-[#050912]/85 text-[8px] font-bold text-cyan-300">
                            {headingToCardinalEs(photo.headingDeg)} {photo.headingDeg}°
                          </span>
                        )}
                        <button
                          type="button"
                          aria-label="Eliminar foto"
                          onClick={() => handleDeletePhoto(photo.id)}
                          className="absolute top-1 right-1 p-1 rounded bg-[#050912]/85 text-rose-300 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Camera Points on Location */}
            <div className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-3 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-200 flex items-center gap-1.5">
                  <Video className="w-3.5 h-3.5 text-emerald-400" />
                  Puntos de cámaras ({gpsCameras.length}/{cameras.length})
                </span>
                <button
                  type="button"
                  onClick={handleAutoPlaceCameras}
                  className="px-2.5 py-1 rounded-lg bg-emerald-500 text-slate-950 font-bold text-[10px]"
                >
                  Generar puntos
                </button>
              </div>

              {cameras.length === 0 ? (
                <div className="text-[11px] text-slate-400 flex flex-col gap-2">
                  <p>No tienes cámaras vinculadas todavía. Vincula una Yi IoT, V360 Pro, Tapo u ONVIF para ver sus puntos exactos en el mapa.</p>
                  <button
                    type="button"
                    onClick={onOpenCameraView}
                    className="self-start px-2.5 py-1.5 rounded-lg border border-cyan-500/40 text-cyan-200 font-semibold text-[11px]"
                  >
                    Ir a Cámaras en vivo
                  </button>
                </div>
              ) : (
                <div className="max-h-52 overflow-y-auto flex flex-col gap-1.5">
                  {cameras.map((cam) => {
                    const isSel = cam.id === selectedCameraId;
                    const bearingFromCenter =
                      selectedLocation?.gps && cam.gps
                        ? Math.round(bearingDegrees(selectedLocation.gps, cam.gps))
                        : null;
                    return (
                      <div
                        key={cam.id}
                        className={`rounded-lg border p-2 text-[11px] flex flex-col gap-1.5 ${
                          isSel
                            ? 'bg-emerald-500/10 border-emerald-400/60'
                            : 'bg-[#050A16] border-[#1B2C4E]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCameraId(cam.id);
                              if (cam.gps) panToCoords(cam.gps);
                            }}
                            className="font-semibold text-slate-100 text-left truncate"
                          >
                            {cam.name}
                          </button>
                          {cam.gps ? (
                            <span className="text-[9px] font-mono-tabular text-emerald-300 shrink-0">
                              {headingToCardinalEs(cam.headingDeg ?? 0)} {cam.headingDeg ?? 0}°
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleDropCameraNearLocation(cam.id)}
                              className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 text-[9px] font-semibold"
                            >
                              Posicionar
                            </button>
                          )}
                        </div>
                        {cam.gps && (
                          <>
                            <div className="text-[9px] font-mono-tabular text-slate-400">
                              {formatCoordinates(cam.gps.lat, cam.gps.lng)}
                              {bearingFromCenter !== null
                                ? ` · ${bearingFromCenter}° desde centro`
                                : ''}
                            </div>
                            {isSel && (
                              <label className="text-[10px] text-slate-300 flex items-center gap-2">
                                Apuntar
                                <input
                                  type="range"
                                  min={0}
                                  max={359}
                                  value={cam.headingDeg ?? 0}
                                  onChange={(e) =>
                                    handleUpdateCameraHeading(cam.id, Number(e.target.value))
                                  }
                                  className="flex-1 accent-emerald-400"
                                />
                              </label>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Bluetooth, Wi-Fi & Radar Physical Person Movement Detailed Inspector */}
        <section className="rounded-xl bg-[#091122] border border-[#1B2C4E] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-cyan-400" />
                Radar de Puntos Bluetooth, Wi-Fi y Movimiento de Personas
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Descripción detallada de cada señal y desplazamiento proyectado sobre la locación activa ({projectionAnchor.name}).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleScanRealBluetooth()}
                disabled={isScanningBle}
                className="px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/50 text-sky-200 text-[11px] font-bold flex items-center gap-1.5 disabled:opacity-60"
              >
                <Bluetooth className="w-3.5 h-3.5" />
                {isScanningBle ? 'Escaneando…' : 'Detectar Bluetooth real'}
              </button>
              <button
                type="button"
                onClick={() => setShowBluetoothLayer((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border text-[10px] font-semibold ${
                  showBluetoothLayer
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-[#050A16] border-[#1B2C4E] text-slate-400'
                }`}
              >
                BT ({projectedEmitters.filter((e) => e.isBluetooth).length + bleDetections.length})
              </button>
              <button
                type="button"
                onClick={() => setShowWifiLayer((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border text-[10px] font-semibold ${
                  showWifiLayer
                    ? 'bg-violet-500/20 border-violet-400 text-violet-200'
                    : 'bg-[#050A16] border-[#1B2C4E] text-slate-400'
                }`}
              >
                Wi-Fi / RF ({projectedEmitters.filter((e) => !e.isBluetooth).length})
              </button>
              <button
                type="button"
                onClick={() => setShowHumansLayer((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border text-[10px] font-semibold ${
                  showHumansLayer
                    ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                    : 'bg-[#050A16] border-[#1B2C4E] text-slate-400'
                }`}
              >
                Personas ({projectedHumans.length})
              </button>
              <button
                type="button"
                onClick={() => setShowTrailsLayer((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border text-[10px] font-semibold ${
                  showTrailsLayer
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                    : 'bg-[#050A16] border-[#1B2C4E] text-slate-400'
                }`}
              >
                Estelas
              </button>
            </div>
          </div>

          <div className="rounded-lg bg-[#050A16] border border-[#1B2C4E] px-3 py-2 text-[10px] text-slate-400">
            <strong>Transparencia técnica:</strong> Un navegador web solo puede escanear Bluetooth BLE cuando tú confirmas el permiso en el selector, y no puede leer tablas Wi-Fi/CSI crudas del chip sin un nodo local (puente LAN, ESP32 o app nativa). Los puntos Wi-Fi/RF y personas que se muestran aquí provienen en tiempo real de tus sensores/nodos activos en OMNISKAN.
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Bluetooth & Wi-Fi Detailed List */}
            <div className="flex flex-col gap-2">
              <div className="text-xs font-bold text-cyan-200 flex items-center gap-1.5">
                <Wifi className="w-3.5 h-3.5 text-violet-400" />
                Puntos Bluetooth y Wi-Fi / RF ({projectedEmitters.length + bleDetections.length})
              </div>
              {projectedEmitters.length === 0 && bleDetections.length === 0 ? (
                <div className="rounded-lg bg-[#050A16] border border-[#1B2C4E] p-3 text-[11px] text-slate-400">
                  Sin emisores Bluetooth/Wi-Fi detectados aún. Pulsa <strong>Detectar Bluetooth real</strong> o activa el escaneo en Sensores / Radar espacial.
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto flex flex-col gap-2 pr-1">
                  {bleDetections.map((ble) => (
                    <div
                      key={`card-ble-${ble.id}`}
                      className="rounded-lg bg-[#050A16] border border-sky-500/40 p-2.5 text-[11px] flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sky-200 flex items-center gap-1.5">
                          <Bluetooth className="w-3.5 h-3.5" />
                          {ble.name}
                        </span>
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200 font-semibold">
                          Hardware BLE real
                        </span>
                      </div>
                      <div className="text-slate-300">{ble.note}</div>
                      <div className="font-mono-tabular text-[10px] text-slate-400">
                        GPS: {formatCoordinates(ble.gps.lat, ble.gps.lng)}
                      </div>
                    </div>
                  ))}
                  {projectedEmitters.map(({ emitter: em, gps: emGps, distEst, isBluetooth }) => (
                    <div
                      key={`card-em-${em.id}`}
                      onClick={() => {
                        panToCoords(emGps);
                        setInfoPopup({ kind: 'emitter', id: em.id });
                      }}
                      className="cursor-pointer rounded-lg bg-[#050A16] border border-[#1B2C4E] hover:border-cyan-500/60 p-2.5 text-[11px] flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-100 flex items-center gap-1.5 truncate">
                          {isBluetooth ? (
                            <Bluetooth className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          ) : (
                            <Wifi className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                          )}
                          {em.name}
                        </span>
                        <span
                          className={`text-[9px] px-1.5 py-0.5 rounded font-semibold shrink-0 ${
                            em.isHiddenRisk
                              ? 'bg-rose-500/20 text-rose-200'
                              : em.status === 'moving'
                                ? 'bg-amber-500/20 text-amber-200'
                                : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {em.isHiddenRisk
                            ? 'Riesgo oculto'
                            : em.status === 'moving'
                              ? 'En movimiento'
                              : em.isReal
                                ? 'Real'
                                : 'Estimado'}
                        </span>
                      </div>
                      <div className="text-slate-300">
                        <strong>{describeEmitterKindEs(em.kind)}</strong> · Banda {em.frequencyLabel} · Locación: <strong>{em.roomName}</strong>
                      </div>
                      <div className="text-slate-400 text-[10px]">
                        Señal: <strong className="text-slate-200">{em.rssiDbm.toFixed(0)} dBm</strong> (~{distEst} m) · Delta {em.deltaDbm >= 0 ? '+' : ''}{em.deltaDbm.toFixed(1)} dB · EMF {em.emfMicroTesla.toFixed(1)} µT · Confianza {Math.round(em.confidence)}%
                      </div>
                      {em.sourceDetail && (
                        <div className="text-[10px] text-cyan-300/90">{em.sourceDetail}</div>
                      )}
                      <div className="font-mono-tabular text-[10px] text-slate-500">
                        GPS: {formatCoordinates(emGps.lat, emGps.lng)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Physical Person Radar Movements */}
            <div className="flex flex-col gap-2">
              <div className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-amber-400" />
                Movimiento de personas por radar ({projectedHumans.length})
              </div>
              {projectedHumans.length === 0 ? (
                <div className="rounded-lg bg-[#050A16] border border-[#1B2C4E] p-3 text-[11px] text-slate-400">
                  No hay personas activas rastreadas en el radar en este momento. Activa el sonar/cámara o el nodo LAN para ver trayectorias en vivo.
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto flex flex-col gap-2 pr-1">
                  {projectedHumans.map(({ human: h, gps: hGps, trailGps }) => {
                    const brg = projectionAnchor.gps
                      ? Math.round(bearingDegrees(projectionAnchor.gps, hGps))
                      : 0;
                    const dist = projectionAnchor.gps
                      ? haversineDistanceMeters(projectionAnchor.gps, hGps).toFixed(1)
                      : '—';
                    return (
                      <div
                        key={`card-hum-${h.id}`}
                        onClick={() => {
                          panToCoords(hGps);
                          setInfoPopup({ kind: 'human', id: h.id });
                        }}
                        className="cursor-pointer rounded-lg bg-[#050A16] border border-[#1B2C4E] hover:border-amber-400/60 p-2.5 text-[11px] flex flex-col gap-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-amber-100 flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-amber-400" />
                            {h.label}
                          </span>
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded font-semibold ${
                              h.behindWall
                                ? 'bg-rose-500/20 text-rose-200'
                                : 'bg-emerald-500/20 text-emerald-200'
                            }`}
                          >
                            {h.behindWall ? 'Tras muro' : 'Línea directa'}
                          </span>
                        </div>
                        <div className="text-slate-300">
                          Postura: <strong>{describeHumanPostureEs(h.posture)}</strong> · Velocidad: <strong>{h.speedMps.toFixed(2)} m/s</strong> · Locación: <strong>{h.roomName}</strong>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Fuente: <strong className="text-slate-200">{describeHumanSourceEs(h.source)}</strong> · Respiración: {h.breathingHz.toFixed(2)} Hz · Estatura ~{h.heightMeters.toFixed(2)} m · Confianza {Math.round(h.confidence)}%
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Distancia al centro: {dist} m ({headingToCardinalEs(brg)} {brg}°) · Puntos de trayectoria: {trailGps.length}
                        </div>
                        <div className="font-mono-tabular text-[10px] text-slate-500">
                          GPS: {formatCoordinates(hGps.lat, hGps.lng)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Google Maps Platform End User Terms & Location Consent Note */}
        <footer className="text-[10px] text-slate-500 text-center px-2">
          El uso de mapas interactivos integra funciones de Google Maps sujetas a los{' '}
          <a
            href="https://maps.google.com/help/terms_maps/"
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-slate-300"
          >
            Términos de servicio de Google Maps
          </a>{' '}
          y la{' '}
          <a
            href="https://policies.google.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-slate-300"
          >
            Política de privacidad de Google
          </a>
          . El GPS solo se consulta cuando tú lo activas.
        </footer>
      </div>
    </div>
  );
}
