import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import type { AndroidApkBundleConfig } from './androidApkPackager.ts';
import {
  buildBinaryAndroidManifest,
  buildBinaryResourcesArsc,
} from './androidBinaryResources.ts';
import {
  applyApkSignatureSchemeV2,
  buildPkcs7CertRsa,
  getOrCreateApkSigningCredentials,
} from './asn1CryptoSigner.ts';
import { buildClassesDex } from './dexBuilder.ts';

// Pure TypeScript Android .apk Binary Packager
// - Embeds the full built web application bundle (dist/ -> assets/www/) inside the APK
// - Zipaligns resources.arsc uncompressed on 4-byte boundary (Android 11+ mandatory)
// - Signs with JAR v1 (MANIFEST.MF + CERT.SF + CERT.RSA) + APK Signature Scheme v2

interface ZipEntryInput {
  name: string;
  data: Buffer;
  store?: boolean;
  align4?: boolean;
}

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildAlignedZip(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressedSize = entry.data.length;
    const crc = crc32(entry.data);
    const useStore = Boolean(entry.store);
    const compressedData = useStore
      ? entry.data
      : zlib.deflateRawSync(entry.data, { level: 9 });
    const method = useStore ? 0 : 8;

    let extraField = Buffer.alloc(0);
    if (useStore && entry.align4) {
      // Valid ZIP extra field padding so payload offset % 4 === 0
      const baseDataOff = offset + 30 + nameBuf.length;
      const rem = baseDataOff % 4;
      if (rem !== 0) {
        const padBytes = 4 - rem;
        extraField = Buffer.alloc(4 + padBytes);
        extraField.writeUInt16LE(0xffff, 0);
        extraField.writeUInt16LE(padBytes, 2);
      }
    }

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0x0800, 6);
    localHdr.writeUInt16LE(method, 8);
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0x5421, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compressedData.length, 18);
    localHdr.writeUInt32LE(uncompressedSize, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(extraField.length, 28);

    const localRecord = Buffer.concat([localHdr, nameBuf, extraField, compressedData]);
    localParts.push(localRecord);

    const cdHdr = Buffer.alloc(46);
    cdHdr.writeUInt32LE(0x02014b50, 0);
    cdHdr.writeUInt16LE(20, 4);
    cdHdr.writeUInt16LE(20, 6);
    cdHdr.writeUInt16LE(0x0800, 8);
    cdHdr.writeUInt16LE(method, 10);
    cdHdr.writeUInt16LE(0, 12);
    cdHdr.writeUInt16LE(0x5421, 14);
    cdHdr.writeUInt32LE(crc, 16);
    cdHdr.writeUInt32LE(compressedData.length, 20);
    cdHdr.writeUInt32LE(uncompressedSize, 24);
    cdHdr.writeUInt16LE(nameBuf.length, 28);
    cdHdr.writeUInt16LE(0, 30);
    cdHdr.writeUInt16LE(0, 32);
    cdHdr.writeUInt16LE(0, 34);
    cdHdr.writeUInt16LE(0, 36);
    cdHdr.writeUInt32LE(0, 38);
    cdHdr.writeUInt32LE(offset, 42);

    cdParts.push(Buffer.concat([cdHdr, nameBuf]));
    offset += localRecord.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function sha256Base64(data: Buffer): string {
  return crypto.createHash('sha256').update(data).digest('base64');
}

function loadLauncherIconPng(): Buffer {
  const candidates = [
    path.resolve(process.cwd(), 'public', 'pwa-192x192.png'),
    path.resolve(process.cwd(), 'dist', 'pwa-192x192.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return fs.readFileSync(p);
    }
  }
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
}

let activeViteBuildPromise: Promise<void> | null = null;

async function ensureDistBuilt(): Promise<string> {
  const distDir = path.resolve(process.cwd(), 'dist');
  const distIndex = path.join(distDir, 'index.html');
  if (fs.existsSync(distIndex)) {
    return distDir;
  }
  if (!activeViteBuildPromise) {
    activeViteBuildPromise = (async () => {
      try {
        const { build } = await import('vite');
        await build({ logLevel: 'silent' });
      } finally {
        activeViteBuildPromise = null;
      }
    })();
  }
  await activeViteBuildPromise;
  return distDir;
}

function collectDistAssetEntries(distDir: string): ZipEntryInput[] {
  const results: ZipEntryInput[] = [];
  if (!fs.existsSync(distDir)) return results;

  const walk = (dir: string, relBase: string) => {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      const fullPath = path.join(dir, item.name);
      const relPath = relBase ? `${relBase}/${item.name}` : item.name;
      if (item.isDirectory()) {
        walk(fullPath, relPath);
        continue;
      }
      if (!item.isFile()) continue;
      // Skip PWA service worker & source maps inside native APK asset bundle
      if (
        item.name === 'sw.js' ||
        item.name.startsWith('workbox-') ||
        item.name.endsWith('.map')
      ) {
        continue;
      }
      const data = fs.readFileSync(fullPath);
      const alreadyCompressed =
        item.name.endsWith('.png') ||
        item.name.endsWith('.jpg') ||
        item.name.endsWith('.webp');
      results.push({
        name: `assets/www/${relPath}`,
        data,
        store: alreadyCompressed,
      });
    }
  };

  walk(distDir, '');
  return results;
}

export async function buildSignedAndroidApk(config: AndroidApkBundleConfig): Promise<{
  apkBuffer: Buffer;
  fileName: string;
  sha256Hex: string;
  certificateDer: Buffer;
  embeddedAssetCount: number;
}> {
  const distDir = await ensureDistBuilt();
  const webAssetEntries = collectDistAssetEntries(distDir);
  if (webAssetEntries.length === 0) {
    throw new Error('No se encontraron los archivos compilados de la app para empaquetar en el APK.');
  }

  const manifestBin = buildBinaryAndroidManifest(config);
  const resourcesArsc = buildBinaryResourcesArsc(config);
  const classesDex = buildClassesDex(config.appUrl);
  const iconPng = loadLauncherIconPng();

  const payloadEntries: ZipEntryInput[] = [
    { name: 'AndroidManifest.xml', data: manifestBin },
    { name: 'classes.dex', data: classesDex },
    {
      name: 'resources.arsc',
      data: resourcesArsc,
      store: true,
      align4: true,
    },
    {
      name: 'res/mipmap-xxxhdpi-v4/ic_launcher.png',
      data: iconPng,
      store: true,
      align4: true,
    },
    ...webAssetEntries,
  ];

  // Build JAR v1 Manifest & Signature File
  const mfHeader = 'Manifest-Version: 1.0\r\nCreated-By: EchoMesh APK Compiler\r\n\r\n';
  const mfEntrySections: string[] = [];
  const sfEntrySections: string[] = [];

  for (const entry of payloadEntries) {
    const digest = sha256Base64(entry.data);
    const mfSection = `Name: ${entry.name}\r\nSHA-256-Digest: ${digest}\r\n\r\n`;
    mfEntrySections.push(mfSection);

    const sectionDigest = sha256Base64(Buffer.from(mfSection, 'utf8'));
    sfEntrySections.push(
      `Name: ${entry.name}\r\nSHA-256-Digest: ${sectionDigest}\r\n\r\n`
    );
  }

  const manifestMf = Buffer.from(mfHeader + mfEntrySections.join(''), 'utf8');
  const mainAttrsDigest = sha256Base64(Buffer.from(mfHeader, 'utf8'));
  const fullMfDigest = sha256Base64(manifestMf);

  const certSfStr =
    `Signature-Version: 1.0\r\n` +
    `Created-By: EchoMesh APK Signer\r\n` +
    `SHA-256-Digest-Manifest: ${fullMfDigest}\r\n` +
    `SHA-256-Digest-Manifest-Main-Attributes: ${mainAttrsDigest}\r\n\r\n` +
    sfEntrySections.join('');
  const certSf = Buffer.from(certSfStr, 'utf8');

  const creds = getOrCreateApkSigningCredentials();
  const certRsa = buildPkcs7CertRsa(certSf, creds);

  const allEntries: ZipEntryInput[] = [
    ...payloadEntries,
    { name: 'META-INF/MANIFEST.MF', data: manifestMf },
    { name: 'META-INF/CERT.SF', data: certSf },
    { name: 'META-INF/CERT.RSA', data: certRsa },
  ];

  const v1Apk = buildAlignedZip(allEntries);
  const v2Apk = applyApkSignatureSchemeV2(v1Apk, creds);
  const sha256Hex = crypto.createHash('sha256').update(v2Apk).digest('hex');

  const cleanVersion = (config.versionName.trim() || '1.2.0').replace(
    /[^a-zA-Z0-9._-]/g,
    ''
  );
  return {
    apkBuffer: v2Apk,
    fileName: `EchoMesh3D-v${cleanVersion}.apk`,
    sha256Hex,
    certificateDer: creds.certificateDer,
    embeddedAssetCount: webAssetEntries.length,
  };
}
