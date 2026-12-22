import { useState } from 'react';
import { Download, Share, Tablet, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { generateIpadMobileConfigProfile } from '../utils/ipadAppPackager';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIPad, isIOS, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [downloadingProfile, setDownloadingProfile] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handlePrimaryClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  const handleDownloadIpadProfile = async () => {
    setDownloadingProfile(true);
    try {
      const origin =
        typeof window !== 'undefined'
          ? window.location.origin
          : 'https://echomesh.app';
      const { blob, fileName } = await generateIpadMobileConfigProfile({
        appName: 'EchoMesh 3D',
        bundleId: 'com.echomesh.spatial3d',
        versionName: '1.2.0',
        appUrl: origin,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } finally {
      setDownloadingProfile(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handlePrimaryClick()}
        data-testid="pwa-install-btn"
        className={`rounded-md border border-cyan-500/60 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'
        }`}
      >
        {isIPad || isIOS ? (
          <Tablet className="w-3.5 h-3.5 text-cyan-300" />
        ) : (
          <Download className="w-3.5 h-3.5 text-cyan-300" />
        )}
        <span>
          {isInstallable
            ? 'Instalar App'
            : isIPad
            ? 'Instalar en iPad'
            : 'Instalar'}
        </span>
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-modal-title"
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-[#0D131F] border border-[#1B2538] rounded-lg p-5 flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3 border-b border-[#1B2538] pb-3">
              <div>
                <h3
                  id="pwa-install-modal-title"
                  className="font-display text-sm font-semibold text-slate-100 flex items-center gap-2"
                >
                  <Tablet className="w-4 h-4 text-cyan-400" />
                  Descargar e Instalar en iPad / Android
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Funciona a pantalla completa y con soporte offline.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Cerrar guía de instalación"
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-3.5 text-xs text-slate-300 leading-relaxed flex flex-col gap-2">
              <div className="font-semibold text-cyan-300 flex items-center gap-1.5">
                <Share className="w-3.5 h-3.5" />
                En iPad / iPhone (Safari):
              </div>
              <ol className="list-decimal list-inside space-y-1 text-slate-300">
                <li>
                  Toca el botón <strong>Compartir</strong> en la barra superior de Safari.
                </li>
                <li>
                  Elige <strong>Añadir a pantalla de inicio</strong> y confirma{' '}
                  <strong>Añadir</strong>.
                </li>
              </ol>
              <div className="pt-2 border-t border-[#1B2538] flex flex-col gap-2">
                <span className="text-[11px] text-slate-400">
                  O descarga el perfil instalador oficial de iPadOS (WebClip):
                </span>
                <button
                  type="button"
                  disabled={downloadingProfile}
                  onClick={() => void handleDownloadIpadProfile()}
                  className="w-full py-2 px-3 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingProfile
                    ? 'Generando perfil...'
                    : 'Descargar Instalador iPad (.mobileconfig)'}
                </button>
              </div>
            </div>

            <div className="bg-[#06090F] border border-[#1B2538] rounded-md p-3 text-xs text-slate-300">
              <span className="font-semibold text-emerald-300">
                En Android / Escritorio (Chrome/Edge):
              </span>{' '}
              Abre el menú del navegador y selecciona{' '}
              <strong>Instalar aplicación</strong>.
            </div>
          </div>
        </div>
      )}
    </>
  );
}
