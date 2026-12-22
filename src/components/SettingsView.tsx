import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Cloud,
  CloudUpload,
  Download,
  ExternalLink,
  FileArchive,
  FolderSync,
  Laptop,
  LogOut,
  MapPin,
  QrCode,
  RefreshCw,
  Settings,
  ShieldAlert,
  Smartphone,
  Tablet,
  Trash2,
} from 'lucide-react';
import { generateMacosDesktopProjectZip } from '../platform/macosPackager';
import { OPTICAL_LENS_SPECS } from '../engine/opticalFilters';
import type { OpticalLensMode, TelemetryEvent } from '../engine/types';
import {
  type AndroidApkBundleConfig,
  sanitizeApplicationId,
} from '../utils/androidApkPackager';
import {
  generateIpadMobileConfigProfile,
  generateIpadXcodeProjectZip,
} from '../utils/ipadAppPackager';
import type { DriveFileItem } from '../utils/googleDriveAuth';
import type { SonarAcousticMode } from '../utils/webAudioSonar';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  driveUser: User | null;
  driveNeedsAuth: boolean;
  isLoggingIn: boolean;
  driveFiles: DriveFileItem[];
  isLoadingDriveFiles: boolean;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onRefreshDriveFiles: () => Promise<void>;
  onUploadBlobToDrive: (params: {
    blob: Blob;
    fileName: string;
    mimeType: string;
    description: string;
  }) => Promise<DriveFileItem | null>;
  onDeleteDriveFile: (fileId: string) => Promise<void>;
  // App preferences
  lensMode: OpticalLensMode;
  onChangeLensMode: (mode: OpticalLensMode) => void;
  acousticMode: SonarAcousticMode;
  onChangeAcousticMode: (mode: SonarAcousticMode) => void;
  autoFilterEnabled: boolean;
  onToggleAutoFilter: () => void;
  autoRecordOnEvents: boolean;
  onToggleAutoRecordOnEvents: () => void;
  wifiBounceEnabled: boolean;
  onToggleWifiBounce: () => void;
  events: TelemetryEvent[];
  onExportMapJson: () => string;
  mapStatsLabel: string;
  onCreateFullBackupPayload?: () => {
    json: string;
    ply: string | null;
    summary: string;
  };
  onRestoreFullBackupJson?: (rawJson: string) => void;
  onDownloadDriveFileText?: (fileId: string) => Promise<string>;
}

export function SettingsView({
  driveUser,
  driveNeedsAuth,
  isLoggingIn,
  driveFiles,
  isLoadingDriveFiles,
  onGoogleSignIn,
  onGoogleSignOut,
  onRefreshDriveFiles,
  onUploadBlobToDrive,
  onDeleteDriveFile,
  lensMode,
  onChangeLensMode,
  acousticMode,
  onChangeAcousticMode,
  autoFilterEnabled,
  onToggleAutoFilter,
  autoRecordOnEvents,
  onToggleAutoRecordOnEvents,
  wifiBounceEnabled,
  onToggleWifiBounce,
  events,
  onExportMapJson,
  mapStatsLabel,
  onCreateFullBackupPayload,
  onRestoreFullBackupJson,
  onDownloadDriveFileText,
}: SettingsViewProps) {
  const [appName, setAppName] = useState('EchoMesh 3D');
  const [applicationId, setApplicationId] = useState('com.echomesh.spatial3d');
  const [versionName, setVersionName] = useState('1.2.0');
  const [appUrl, setAppUrl] = useState(() => {
    if (typeof window === 'undefined') return 'https://echomesh.app';
    const nativeCfg = (
      window as unknown as {
        __ECHOMESH_NATIVE__?: { isNativeApk?: boolean; serverUrl?: string };
      }
    ).__ECHOMESH_NATIVE__;
    if (nativeCfg?.serverUrl) return nativeCfg.serverUrl;
    if (window.location.hostname === 'echomesh.local') return 'https://echomesh.app';
    return window.location.origin;
  });

  const [isPackaging, setIsPackaging] = useState(false);
  const [isUploadingApk, setIsUploadingApk] = useState(false);
  const [isPackagingIpad, setIsPackagingIpad] = useState(false);
  const [isUploadingIpad, setIsUploadingIpad] = useState(false);
  const [isPackagingMac, setIsPackagingMac] = useState(false);
  const [isUploadingLog, setIsUploadingLog] = useState(false);
  const [androidQrMode, setAndroidQrMode] = useState<'apk' | 'web'>('apk');
  const [androidQrDataUrl, setAndroidQrDataUrl] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
    link?: string;
  } | null>(null);

  // Destructive action confirmation modal state (mandatory per Workspace guidelines)
  const [pendingDeleteFile, setPendingDeleteFile] = useState<DriveFileItem | null>(
    null
  );
  const [isDeletingFile, setIsDeletingFile] = useState(false);
  const [isBackingUpAll, setIsBackingUpAll] = useState(false);
  const [pendingRestoreFile, setPendingRestoreFile] = useState<DriveFileItem | null>(
    null
  );
  const [isRestoringBackup, setIsRestoringBackup] = useState(false);

  const currentConfig: AndroidApkBundleConfig = {
    appName: appName.trim() || 'EchoMesh 3D',
    applicationId: sanitizeApplicationId(applicationId),
    versionName: versionName.trim() || '1.2.0',
    versionCode: 12,
    appUrl: appUrl.trim() || 'https://echomesh.app',
  };

  const directApkDownloadUrl = (() => {
    const baseOrigin =
      typeof window !== 'undefined' ? window.location.origin : currentConfig.appUrl;
    const params = new URLSearchParams({
      appName: currentConfig.appName,
      applicationId: currentConfig.applicationId,
      versionName: currentConfig.versionName,
      versionCode: String(currentConfig.versionCode),
      appUrl: currentConfig.appUrl,
    });
    return `${baseOrigin}/api/android/build-apk?${params.toString()}`;
  })();

  useEffect(() => {
    let active = true;
    const target =
      androidQrMode === 'apk' ? directApkDownloadUrl : currentConfig.appUrl;
    void QRCode.toDataURL(target, {
      width: 180,
      margin: 1,
      color: { dark: '#06090F', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setAndroidQrDataUrl(url);
      })
      .catch(() => {
        if (active) setAndroidQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [androidQrMode, directApkDownloadUrl, currentConfig.appUrl]);

  const fetchCompiledApkBlob = async (): Promise<{
    blob: Blob;
    fileName: string;
  }> => {
    const res = await fetch('/api/android/build-apk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(currentConfig),
    });
    if (!res.ok) {
      let errMsg = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) errMsg = body.error;
      } catch {
        // Ignore parse failure
      }
      throw new Error(errMsg);
    }
    const blob = await res.blob();
    const cleanVer = currentConfig.versionName.replace(/[^a-zA-Z0-9._-]/g, '') || '1.2.0';
    return {
      blob,
      fileName: `EchoMesh3D-v${cleanVer}.apk`,
    };
  };

  const handleDownloadApkDirect = async () => {
    setIsPackaging(true);
    setStatusMessage(null);
    try {
      const { blob, fileName } = await fetchCompiledApkBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setStatusMessage({
        tone: 'success',
        text: `Instalador Android descargado (${fileName}, ${(blob.size / 1024).toFixed(1)} KB, firmado v1+v2 sin ZIP).`,
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text:
          err instanceof Error
            ? `Error al compilar APK: ${err.message}`
            : 'No se pudo generar el archivo .apk.',
      });
    } finally {
      setIsPackaging(false);
    }
  };

  const handleSaveApkToDrive = async () => {
    if (driveNeedsAuth || !driveUser) {
      setStatusMessage({
        tone: 'info',
        text: 'Conecta primero tu cuenta de Google Drive en el panel derecho.',
      });
      return;
    }
    setIsUploadingApk(true);
    setStatusMessage(null);
    try {
      const { blob, fileName } = await fetchCompiledApkBlob();
      const uploaded = await onUploadBlobToDrive({
        blob,
        fileName,
        mimeType: 'application/vnd.android.package-archive',
        description: `Instalador Android APK directo ${currentConfig.appName} (${currentConfig.applicationId} v${currentConfig.versionName})`,
      });
      if (uploaded) {
        setStatusMessage({
          tone: 'success',
          text: `Archivo .apk guardado en tu carpeta "EchoMesh 3D" de Google Drive: ${uploaded.name}`,
          link: uploaded.webViewLink,
        });
      }
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo guardar el .apk en Google Drive.',
      });
    } finally {
      setIsUploadingApk(false);
    }
  };

  const handleSaveTelemetryLogToDrive = async () => {
    if (driveNeedsAuth || !driveUser) {
      setStatusMessage({
        tone: 'info',
        text: 'Conecta primero tu cuenta de Google Drive para respaldar la bitácora.',
      });
      return;
    }
    setIsUploadingLog(true);
    setStatusMessage(null);
    try {
      const payload = JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          app: currentConfig.appName,
          eventCount: events.length,
          events,
        },
        null,
        2
      );
      const blob = new Blob([payload], { type: 'application/json' });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const uploaded = await onUploadBlobToDrive({
        blob,
        fileName: `EchoMesh3D-Telemetry-${stamp}.json`,
        mimeType: 'application/json',
        description: 'Bitácora de detecciones espaciales Sonar/RF/IR',
      });
      if (uploaded) {
        setStatusMessage({
          tone: 'success',
          text: `Bitácora guardada en Google Drive: ${uploaded.name}`,
          link: uploaded.webViewLink,
        });
      }
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Error al respaldar bitácora.',
      });
    } finally {
      setIsUploadingLog(false);
    }
  };

  const handleConfirmDeleteDriveFile = async () => {
    if (!pendingDeleteFile) return;
    setIsDeletingFile(true);
    try {
      await onDeleteDriveFile(pendingDeleteFile.id);
      setStatusMessage({
        tone: 'info',
        text: `Archivo eliminado de Google Drive: ${pendingDeleteFile.name}`,
      });
      setPendingDeleteFile(null);
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Error al eliminar archivo.',
      });
    } finally {
      setIsDeletingFile(false);
    }
  };

  const triggerBlobDownload = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadIpadProfile = async () => {
    setIsPackagingIpad(true);
    setStatusMessage(null);
    try {
      const { blob, fileName } = await generateIpadMobileConfigProfile({
        appName: currentConfig.appName,
        bundleId: currentConfig.applicationId,
        versionName: currentConfig.versionName,
        appUrl: currentConfig.appUrl,
      });
      triggerBlobDownload(blob, fileName);
      setStatusMessage({
        tone: 'success',
        text: `Perfil instalador iPad descargado (${fileName}). En iPadOS: Ajustes -> Perfil descargado -> Instalar.`,
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No se pudo generar el perfil iPad.',
      });
    } finally {
      setIsPackagingIpad(false);
    }
  };

  const handleDownloadIpadXcodeZip = async () => {
    setIsPackagingIpad(true);
    setStatusMessage(null);
    try {
      const { blob, fileName, fileCount } = await generateIpadXcodeProjectZip({
        appName: currentConfig.appName,
        bundleId: currentConfig.applicationId,
        versionName: currentConfig.versionName,
        appUrl: currentConfig.appUrl,
      });
      triggerBlobDownload(blob, fileName);
      setStatusMessage({
        tone: 'success',
        text: `Proyecto fuente Xcode iPadOS ARKit/LiDAR descargado (${fileName}, ${fileCount} archivos — requiere Xcode en Mac para compilar).`,
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Error al generar proyecto iPadOS.',
      });
    } finally {
      setIsPackagingIpad(false);
    }
  };

  const handleDownloadMacosProjectZip = async () => {
    setIsPackagingMac(true);
    setStatusMessage(null);
    try {
      const { blob, fileName, fileCount } = await generateMacosDesktopProjectZip({
        appName: currentConfig.appName,
        bundleId: currentConfig.applicationId,
        version: currentConfig.versionName,
        appUrl: currentConfig.appUrl,
      });
      triggerBlobDownload(blob, fileName);
      setStatusMessage({
        tone: 'success',
        text: `Proyecto escritorio macOS descargado (${fileName}, ${fileCount} archivos fuente Electron + CoreWLAN Swift — ejecuta npm start en Mac).`,
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Error al generar proyecto macOS.',
      });
    } finally {
      setIsPackagingMac(false);
    }
  };

  const handleSaveIpadProfileToDrive = async () => {
    if (driveNeedsAuth || !driveUser) {
      setStatusMessage({
        tone: 'info',
        text: 'Conecta primero tu cuenta de Google Drive en el panel derecho.',
      });
      return;
    }
    setIsUploadingIpad(true);
    setStatusMessage(null);
    try {
      const { blob, fileName } = await generateIpadMobileConfigProfile({
        appName: currentConfig.appName,
        bundleId: currentConfig.applicationId,
        versionName: currentConfig.versionName,
        appUrl: currentConfig.appUrl,
      });
      const uploaded = await onUploadBlobToDrive({
        blob,
        fileName,
        mimeType: 'application/x-apple-aspen-config',
        description: `Instalador iPadOS WebClip ${currentConfig.appName} v${currentConfig.versionName}`,
      });
      if (uploaded) {
        setStatusMessage({
          tone: 'success',
          text: `Instalador iPad guardado en Google Drive: ${uploaded.name}`,
          link: uploaded.webViewLink,
        });
      }
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Error al subir instalador iPad.',
      });
    } finally {
      setIsUploadingIpad(false);
    }
  };

  const handleSaveMapToDriveOrLocal = async (toDrive: boolean) => {
    const json = onExportMapJson();
    const blob = new Blob([json], { type: 'application/json' });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const fileName = `EchoMesh3D-MapaLocaciones-${stamp}.json`;

    if (!toDrive) {
      triggerBlobDownload(blob, fileName);
      setStatusMessage({
        tone: 'success',
        text: `Mapa 3D de locaciones descargado (${fileName}).`,
      });
      return;
    }
    if (driveNeedsAuth || !driveUser) {
      setStatusMessage({
        tone: 'info',
        text: 'Conecta primero Google Drive para guardar el Mapa 3D en la nube.',
      });
      return;
    }
    setIsUploadingLog(true);
    try {
      const uploaded = await onUploadBlobToDrive({
        blob,
        fileName,
        mimeType: 'application/json',
        description: `Mapa 3D escaneado (${mapStatsLabel})`,
      });
      if (uploaded) {
        setStatusMessage({
          tone: 'success',
          text: `Mapa 3D guardado en Google Drive: ${uploaded.name}`,
          link: uploaded.webViewLink,
        });
      }
    } finally {
      setIsUploadingLog(false);
    }
  };

  const handleFullBackupToDrive = async (localOnly = false) => {
    if (!onCreateFullBackupPayload) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const { json, ply, summary } = onCreateFullBackupPayload();
    const jsonBlob = new Blob([json], { type: 'application/json' });
    const jsonFileName = `OMNISKAN-RespaldoCompleto-${stamp}.json`;

    if (localOnly) {
      triggerBlobDownload(jsonBlob, jsonFileName);
      if (ply) {
        triggerBlobDownload(
          new Blob([ply], { type: 'text/plain;charset=utf-8' }),
          `OMNISKAN-Modelo3D-${stamp}.ply`
        );
      }
      setStatusMessage({
        tone: 'success',
        text: `Respaldo local descargado: ${summary}`,
      });
      return;
    }

    if (driveNeedsAuth || !driveUser) {
      setStatusMessage({
        tone: 'info',
        text: 'Conecta primero tu cuenta de Google Drive para subir el respaldo completo.',
      });
      return;
    }

    setIsBackingUpAll(true);
    try {
      const uploadedJson = await onUploadBlobToDrive({
        blob: jsonBlob,
        fileName: jsonFileName,
        mimeType: 'application/json',
        description: `Respaldo completo OMNISKAN (${summary})`,
      });
      if (ply) {
        await onUploadBlobToDrive({
          blob: new Blob([ply], { type: 'text/plain;charset=utf-8' }),
          fileName: `OMNISKAN-Modelo3D-${stamp}.ply`,
          mimeType: 'text/plain',
          description: `Nube/malla 3D PLY (${summary})`,
        });
      }
      setStatusMessage({
        tone: 'success',
        text: `Respaldo completo guardado en Google Drive${ply ? ' (JSON + modelo .PLY)' : ''}: ${summary}`,
        link: uploadedJson?.webViewLink,
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo completar el respaldo en Google Drive.',
      });
    } finally {
      setIsBackingUpAll(false);
    }
  };

  const handleConfirmRestoreBackup = async () => {
    if (!pendingRestoreFile || !onDownloadDriveFileText || !onRestoreFullBackupJson) return;
    setIsRestoringBackup(true);
    try {
      const rawJson = await onDownloadDriveFileText(pendingRestoreFile.id);
      onRestoreFullBackupJson(rawJson);
      setStatusMessage({
        tone: 'success',
        text: `Respaldo restaurado correctamente desde Google Drive: ${pendingRestoreFile.name}`,
      });
      setPendingRestoreFile(null);
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'No se pudo restaurar el respaldo seleccionado.',
      });
    } finally {
      setIsRestoringBackup(false);
    }
  };

  return (
    <div
      data-testid="settings-view"
      className="w-full h-full overflow-y-auto bg-[#06090F] p-4 sm:p-6"
    >
      <div className="max-w-7xl mx-auto flex flex-col gap-6">
        {/* Status Toast / Feedback Banner */}
        {statusMessage && (
          <div
            role="status"
            className={`rounded-lg border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 ${
              statusMessage.tone === 'success'
                ? 'bg-emerald-950/50 border-emerald-500/50 text-emerald-200'
                : statusMessage.tone === 'error'
                ? 'bg-rose-950/60 border-rose-500/50 text-rose-200'
                : 'bg-cyan-950/50 border-cyan-500/50 text-cyan-200'
            }`}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMessage.text}</span>
            </div>
            {statusMessage.link && (
              <a
                href={statusMessage.link}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white font-medium flex items-center gap-1 whitespace-nowrap"
              >
                Abrir en Drive
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left 7 cols: Android APK Package + Preferences */}
          <div className="lg:col-span-7 flex flex-col gap-6">
            {/* iPad / iPadOS Installation & Download Card */}
            <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2538] pb-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                    <Tablet className="w-4 h-4 text-cyan-400" />
                    Instalación y Descarga para iPad (iPadOS + LiDAR)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Instala EchoMesh 3D en tu iPad como App a pantalla completa offline, o descarga el perfil instalador (.mobileconfig) y proyecto Xcode ARKit LiDAR.
                  </p>
                </div>
                <PWAInstallButton />
              </div>

              <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-3 text-xs text-slate-300 leading-relaxed">
                <strong className="text-cyan-300">Safari en iPad:</strong> Usa el botón{' '}
                <strong>Instalar en iPad</strong> o descarga el perfil{' '}
                <span className="font-mono-tabular text-emerald-300">.mobileconfig</span>{' '}
                para añadirla directo a la pantalla de inicio con ícono nativo, cámara HD/MP4 y soporte offline.
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={isPackagingIpad}
                  onClick={() => void handleDownloadIpadProfile()}
                  className="px-3.5 py-2.5 rounded-md bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  Descargar Instalador iPad (.mobileconfig)
                </button>

                <button
                  type="button"
                  disabled={isPackagingIpad}
                  onClick={() => void handleDownloadIpadXcodeZip()}
                  className="px-3.5 py-2.5 rounded-md bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-cyan-200 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <FileArchive className="w-4 h-4 text-cyan-400" />
                  Proyecto Xcode LiDAR (.zip)
                </button>

                <button
                  type="button"
                  disabled={isUploadingIpad}
                  onClick={() => void handleSaveIpadProfileToDrive()}
                  className="px-3.5 py-2.5 rounded-md bg-emerald-500/20 border border-emerald-400 hover:bg-emerald-500/30 disabled:opacity-60 text-emerald-200 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <CloudUpload className="w-4 h-4" />
                  {isUploadingIpad ? 'Subiendo...' : 'Guardar Instalador iPad en Drive'}
                </button>
              </div>
            </section>

            {/* macOS Desktop Container Source Project Generator */}
            <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-5 flex flex-col gap-3">
              <div className="border-b border-[#1B2538] pb-3">
                <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                  <Laptop className="w-4 h-4 text-violet-400" />
                  Contenedor de Escritorio macOS (Electron + Puente CoreWLAN/USB)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Descarga el proyecto fuente de escritorio para MacBook / iMac (incluye servidor bridge local :47890, helper CoreWLAN.swift para Wi-Fi real y detección USB de SDR/cámaras térmicas). Nota: es un paquete fuente listo para ejecutar/empaquetar en Mac (.dmg), no un binario precompilado.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={isPackagingMac}
                  onClick={() => void handleDownloadMacosProjectZip()}
                  className="px-3.5 py-2.5 rounded-md bg-violet-500/20 border border-violet-400/60 hover:bg-violet-500/30 disabled:opacity-60 text-violet-100 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <FileArchive className="w-4 h-4 text-violet-300" />
                  {isPackagingMac ? 'Empaquetando macOS...' : 'Descargar Proyecto macOS Desktop (.zip)'}
                </button>
                <span className="text-[11px] font-mono-tabular text-slate-400">
                  En Mac: npm install &amp;&amp; npm start (o npm run build:mac)
                </span>
              </div>
            </section>

            {/* Android Direct APK Builder & Exporter */}
            <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-5 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1B2538] pb-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-emerald-400" />
                    Instalador Android Nativo (.apk completo offline, sin ZIP)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Compila y descarga el archivo .apk completo con toda la interfaz, motor 3D, radar, cámara IR y escáner integrados dentro del paquete para abrir directo sin navegador ({mapStatsLabel}).
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  <span>Nombre de la App</span>
                  <input
                    type="text"
                    value={appName}
                    onChange={(e) => setAppName(e.target.value)}
                    className="bg-[#06090F] border border-[#1B2538] focus:border-cyan-400 rounded-md px-3 py-2 text-xs text-slate-100 outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  <span>Bundle / Application ID</span>
                  <input
                    type="text"
                    value={applicationId}
                    onChange={(e) => setApplicationId(e.target.value)}
                    className="bg-[#06090F] border border-[#1B2538] focus:border-cyan-400 rounded-md px-3 py-2 text-xs font-mono-tabular text-slate-100 outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  <span>Versión</span>
                  <input
                    type="text"
                    value={versionName}
                    onChange={(e) => setVersionName(e.target.value)}
                    className="bg-[#06090F] border border-[#1B2538] focus:border-cyan-400 rounded-md px-3 py-2 text-xs font-mono-tabular text-slate-100 outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-slate-300">
                  <span>URL del Entorno</span>
                  <input
                    type="url"
                    value={appUrl}
                    onChange={(e) => setAppUrl(e.target.value)}
                    className="bg-[#06090F] border border-[#1B2538] focus:border-cyan-400 rounded-md px-3 py-2 text-xs font-mono-tabular text-slate-100 outline-none"
                  />
                </label>
              </div>

              <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-3 flex flex-col sm:flex-row items-center gap-4">
                {androidQrDataUrl && (
                  <div className="bg-white p-1.5 rounded shrink-0">
                    <img
                      src={androidQrDataUrl}
                      alt={
                        androidQrMode === 'apk'
                          ? 'Código QR para descargar el .apk directo en Android'
                          : 'Código QR para abrir EchoMesh 3D en Android'
                      }
                      className="w-28 h-28"
                    />
                  </div>
                )}
                <div className="flex flex-col gap-2 text-xs text-slate-300 leading-relaxed flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-emerald-300 flex items-center gap-1.5">
                      <QrCode className="w-4 h-4" />
                      {androidQrMode === 'apk'
                        ? 'Escanea para descargar el .apk directo en Android'
                        : 'Escanea para abrir e instalar la App Web'}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setAndroidQrMode('apk')}
                        className={`px-2 py-1 rounded text-[11px] font-medium border ${
                          androidQrMode === 'apk'
                            ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                            : 'border-[#1B2538] text-slate-400'
                        }`}
                      >
                        QR .apk
                      </button>
                      <button
                        type="button"
                        onClick={() => setAndroidQrMode('web')}
                        className={`px-2 py-1 rounded text-[11px] font-medium border ${
                          androidQrMode === 'web'
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                            : 'border-[#1B2538] text-slate-400'
                        }`}
                      >
                        QR WebApp
                      </button>
                    </div>
                  </div>
                  <p className="text-slate-400">
                    {androidQrMode === 'apk'
                      ? 'Escanea este código con la cámara de tu Android para descargar EchoMesh3D.apk directamente e instalarlo (permisos de cámara, micrófono, Wi-Fi, BLE y ubicación incluidos).'
                      : 'Abre la URL de EchoMesh 3D en Chrome Android y toca Instalar App para añadirla a tu pantalla de inicio.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <PWAInstallButton compact />
                    <a
                      href={currentConfig.appUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded border border-[#1B2538] hover:border-cyan-400 text-xs text-cyan-200 flex items-center gap-1"
                    >
                      Abrir App en pestaña nueva
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isPackaging}
                  onClick={() => void handleDownloadApkDirect()}
                  className="px-3.5 py-2.5 rounded-md bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  {isPackaging ? 'Compilando .apk...' : 'Descargar APK (.apk)'}
                </button>

                <button
                  type="button"
                  disabled={isUploadingApk}
                  onClick={() => void handleSaveApkToDrive()}
                  className="px-3.5 py-2.5 rounded-md bg-emerald-500/20 border border-emerald-400 hover:bg-emerald-500/30 disabled:opacity-60 text-emerald-200 text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  <CloudUpload className="w-4 h-4" />
                  {isUploadingApk
                    ? 'Subiendo .apk a Drive...'
                    : 'Guardar APK en Drive (.apk)'}
                </button>

                <button
                  type="button"
                  onClick={() => void handleSaveMapToDriveOrLocal(false)}
                  className="px-3 py-2.5 rounded-md bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <MapPin className="w-3.5 h-3.5 text-cyan-400" />
                  Descargar Mapa 3D (.json)
                </button>

                <button
                  type="button"
                  disabled={isUploadingLog}
                  onClick={() => void handleSaveMapToDriveOrLocal(true)}
                  className="px-3 py-2.5 rounded-md bg-[#06090F] border border-[#1B2538] hover:border-emerald-400 text-emerald-300 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  Guardar Mapa 3D en Drive
                </button>
              </div>
            </section>

            {/* Sensor & Capture Preferences */}
            <section className="bg-[#0D131F] border border-[#1B2538] rounded-lg p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between border-b border-[#1B2538] pb-3">
                <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                  <Settings className="w-4 h-4 text-cyan-400" />
                  Preferencias de Sensores y Grabación
                </h2>
                <button
                  type="button"
                  disabled={isUploadingLog}
                  onClick={() => void handleSaveTelemetryLogToDrive()}
                  className="px-3 py-1.5 rounded-md bg-[#06090F] border border-[#1B2538] hover:border-cyan-400 text-xs font-medium text-cyan-300 flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <FolderSync className="w-3.5 h-3.5" />
                  {isUploadingLog ? 'Guardando...' : 'Respaldar Bitácora en Drive'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1.5 text-xs text-slate-300">
                  <span>Filtro Óptico Predeterminado</span>
                  <select
                    value={lensMode}
                    onChange={(e) =>
                      onChangeLensMode(e.target.value as OpticalLensMode)
                    }
                    className="bg-[#06090F] border border-[#1B2538] rounded-md px-3 py-2 text-xs text-slate-100"
                  >
                    {OPTICAL_LENS_SPECS.map((spec) => (
                      <option key={spec.id} value={spec.id}>
                        {spec.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1.5 text-xs text-slate-300">
                  <span>Frecuencia Sonar Acústico</span>
                  <select
                    value={acousticMode}
                    onChange={(e) =>
                      onChangeAcousticMode(e.target.value as SonarAcousticMode)
                    }
                    className="bg-[#06090F] border border-[#1B2538] rounded-md px-3 py-2 text-xs text-slate-100"
                  >
                    <option value="audible">Ping Táctico Audible (2.4 kHz)</option>
                    <option value="ultrasonic">Barrido Ultrasónico (19 kHz)</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onToggleAutoFilter}
                  className={`px-3 py-2.5 rounded-md border text-xs font-medium text-left transition-colors ${
                    autoFilterEnabled
                      ? 'bg-emerald-500/15 border-emerald-400 text-emerald-200'
                      : 'bg-[#06090F] border-[#1B2538] text-slate-400'
                  }`}
                >
                  Auto-Filtro Baja Luz/IR: {autoFilterEnabled ? 'ON' : 'OFF'}
                </button>

                <button
                  type="button"
                  onClick={onToggleAutoRecordOnEvents}
                  className={`px-3 py-2.5 rounded-md border text-xs font-medium text-left transition-colors ${
                    autoRecordOnEvents
                      ? 'bg-amber-500/15 border-amber-400 text-amber-200'
                      : 'bg-[#06090F] border-[#1B2538] text-slate-400'
                  }`}
                >
                  Auto-Grabar Eventos: {autoRecordOnEvents ? 'ON' : 'OFF'}
                </button>

                <button
                  type="button"
                  onClick={onToggleWifiBounce}
                  className={`px-3 py-2.5 rounded-md border text-xs font-medium text-left transition-colors ${
                    wifiBounceEnabled
                      ? 'bg-cyan-500/15 border-cyan-400 text-cyan-200'
                      : 'bg-[#06090F] border-[#1B2538] text-slate-400'
                  }`}
                >
                  Rebote WiFi CSI: {wifiBounceEnabled ? 'ACTIVO' : 'INACTIVO'}
                </button>
              </div>
            </section>
          </div>

          {/* Right 5 cols: Google Drive Authentication & Cloud File Repository */}
          <section className="lg:col-span-5 bg-[#0D131F] border border-[#1B2538] rounded-lg p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between border-b border-[#1B2538] pb-3">
              <h2 className="font-display text-base font-semibold text-slate-100 flex items-center gap-2">
                <Cloud className="w-4 h-4 text-cyan-400" />
                Google Drive — Carpeta EchoMesh 3D
              </h2>
              {!driveNeedsAuth && driveUser && (
                <button
                  type="button"
                  onClick={() => void onRefreshDriveFiles()}
                  disabled={isLoadingDriveFiles}
                  aria-label="Actualizar archivos de Google Drive"
                  className="p-1.5 rounded border border-[#1B2538] hover:border-cyan-400 text-slate-300 transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      isLoadingDriveFiles ? 'animate-spin' : ''
                    }`}
                  />
                </button>
              )}
            </div>

            {driveNeedsAuth || !driveUser ? (
              <div className="bg-[#06090F] border border-[#1B2538] rounded-lg p-5 flex flex-col items-center text-center gap-4">
                <Cloud className="w-9 h-9 text-cyan-400" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Conecta tu cuenta de Google Drive
                  </h3>
                  <p className="text-xs text-slate-400 mt-1 max-w-xs">
                    Guarda el paquete Android APK, las grabaciones de video/audio y las bitácoras de detección directamente en tu Google Drive personal.
                  </p>
                </div>

                {/* Official Google Sign-In Material Button */}
                <button
                  type="button"
                  disabled={isLoggingIn}
                  onClick={() => void onGoogleSignIn()}
                  className="gsi-material-button"
                >
                  <div className="gsi-material-button-content-wrapper">
                    <div className="gsi-material-button-icon">
                      <svg
                        version="1.1"
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 48 48"
                        style={{ display: 'block' }}
                      >
                        <path
                          fill="#EA4335"
                          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                        />
                        <path
                          fill="#4285F4"
                          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                        />
                        <path
                          fill="#34A853"
                          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                        />
                        <path fill="none" d="M0 0h48v48H0z" />
                      </svg>
                    </div>
                    <span className="gsi-material-button-contents">
                      {isLoggingIn ? 'Conectando...' : 'Sign in with Google'}
                    </span>
                  </div>
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="bg-[#06090F] border border-[#1B2538] rounded-md px-3 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100 truncate">
                      {driveUser.displayName || 'Cuenta de Google'}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-emerald-300 truncate">
                      {driveUser.email}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onGoogleSignOut()}
                    className="px-2.5 py-1.5 rounded border border-[#1B2538] hover:border-rose-500/60 text-xs text-slate-300 hover:text-rose-300 flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Desconectar
                  </button>
                </div>

                {onCreateFullBackupPayload && (
                  <div className="bg-gradient-to-br from-[#071A2E] to-[#081224] border border-cyan-500/45 rounded-lg p-3 flex flex-col gap-2">
                    <div className="text-xs font-semibold text-cyan-200">
                      Respaldo completo (Modelos 3D + Escenas + Datos)
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Sube todas tus escenas 3D, paredes, mediciones, objetos detectados, nube .PLY, escaneos y eventos a tu carpeta de Google Drive.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={isBackingUpAll}
                        onClick={() => void handleFullBackupToDrive(false)}
                        className="flex-1 min-w-[160px] px-3 py-2 rounded-md bg-gradient-to-r from-cyan-400 to-emerald-400 hover:brightness-110 disabled:opacity-50 text-slate-950 text-xs font-bold"
                      >
                        {isBackingUpAll ? 'Subiendo respaldo...' : 'Respaldar Todo en Drive'}
                      </button>
                      <button
                        type="button"
                        disabled={isBackingUpAll}
                        onClick={() => void handleFullBackupToDrive(true)}
                        className="px-3 py-2 rounded-md border border-[#1B2538] bg-[#06090F] hover:border-cyan-400 text-slate-200 text-xs"
                      >
                        Descargar Local
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Archivos guardados en Drive</span>
                  <span className="font-mono-tabular">
                    {driveFiles.length} elementos
                  </span>
                </div>

                {driveFiles.length === 0 ? (
                  <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-6 text-center text-xs text-slate-400">
                    Todavía no has subido archivos. Pulsa &ldquo;Guardar APK en Drive (.apk)&rdquo; o guarda una grabación.
                  </div>
                ) : (
                  <div className="flex flex-col divide-y divide-[#1B2538] bg-[#06090F] border border-[#1B2538] rounded-md max-h-[360px] overflow-y-auto">
                    {driveFiles.map((file) => (
                      <div
                        key={file.id}
                        className="p-3 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex items-center gap-2.5">
                          <FileArchive className="w-4 h-4 text-cyan-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-100 truncate">
                              {file.name}
                            </div>
                            <div className="text-[11px] font-mono-tabular text-slate-400">
                              {file.size
                                ? `${(Number(file.size) / 1024).toFixed(1)} KB`
                                : 'Archivo Drive'}
                              {file.createdTime
                                ? ` · ${new Date(file.createdTime).toLocaleDateString()}`
                                : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {file.mimeType === 'application/json' &&
                            file.name.includes('Respaldo') &&
                            onDownloadDriveFileText &&
                            onRestoreFullBackupJson && (
                              <button
                                type="button"
                                onClick={() => setPendingRestoreFile(file)}
                                className="px-2 py-1 rounded border border-emerald-500/50 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-[10px] font-semibold"
                              >
                                Restaurar
                              </button>
                            )}
                          {file.webViewLink && (
                            <a
                              href={file.webViewLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Abrir ${file.name} en Drive`}
                              className="p-1.5 rounded border border-[#1B2538] hover:border-cyan-400 text-cyan-300"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => setPendingDeleteFile(file)}
                            aria-label={`Eliminar ${file.name} de Drive`}
                            className="p-1.5 rounded border border-[#1B2538] hover:border-rose-500 text-slate-400 hover:text-rose-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Confirmation Modal for Destructive Google Drive Deletion */}
      {pendingDeleteFile && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-drive-title"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-[#0D131F] border border-[#1B2538] rounded-lg p-5 flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div>
                <h3
                  id="confirm-delete-drive-title"
                  className="text-sm font-semibold text-slate-100"
                >
                  ¿Eliminar archivo de Google Drive?
                </h3>
                <p className="text-xs text-slate-300 mt-1">
                  Se eliminará permanentemente de tu Google Drive el archivo:{' '}
                  <span className="font-mono-tabular text-rose-300">
                    {pendingDeleteFile.name}
                  </span>
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeletingFile}
                onClick={() => setPendingDeleteFile(null)}
                className="px-3 py-1.5 rounded-md border border-[#1B2538] text-xs text-slate-300 hover:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isDeletingFile}
                onClick={() => void handleConfirmDeleteDriveFile()}
                className="px-3.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
              >
                {isDeletingFile ? 'Eliminando...' : 'Confirmar y Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Restoring a Google Drive Backup */}
      {pendingRestoreFile && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-restore-drive-title"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-[#0D131F] border border-[#1B2538] rounded-lg p-5 flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <Cloud className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
              <div>
                <h3
                  id="confirm-restore-drive-title"
                  className="text-sm font-semibold text-slate-100"
                >
                  ¿Restaurar respaldo desde Google Drive?
                </h3>
                <p className="text-xs text-slate-300 mt-1">
                  Se reemplazarán las escenas y datos locales actuales con el contenido de:{' '}
                  <span className="font-mono-tabular text-cyan-300">
                    {pendingRestoreFile.name}
                  </span>
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isRestoringBackup}
                onClick={() => setPendingRestoreFile(null)}
                className="px-3 py-1.5 rounded-md border border-[#1B2538] text-xs text-slate-300 hover:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isRestoringBackup}
                onClick={() => void handleConfirmRestoreBackup()}
                className="px-3.5 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold"
              >
                {isRestoringBackup ? 'Restaurando...' : 'Confirmar y Restaurar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* End Settings View */}
    </div>
  );
}
