import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import zlib from 'node:zlib';
import { buildSignedAndroidApk } from './apkBinaryBuilder';

function adler32(data: Buffer): number {
  const MOD = 65521;
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < data.length; i++) {
    s1 = (s1 + data[i]) % MOD;
    s2 = (s2 + s1) % MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

test('buildSignedAndroidApk embeds full dist/ app into assets/www and signs with v1+v2 without zip wrapper', async () => {
  const result = await buildSignedAndroidApk({
    appName: 'EchoMesh 3D',
    applicationId: 'com.echomesh.spatial3d',
    versionName: '1.2.0',
    versionCode: 12,
    appUrl: 'https://echomesh.example.app',
  });

  assert.equal(result.fileName, 'EchoMesh3D-v1.2.0.apk');
  assert.ok(
    result.embeddedAssetCount >= 4,
    `Expected embedded web assets >= 4, got ${result.embeddedAssetCount}`
  );
  assert.ok(
    result.apkBuffer.length > 200_000,
    `Expected full self-contained APK > 200 KB, got ${result.apkBuffer.length} bytes`
  );
  assert.equal(result.apkBuffer.subarray(0, 4).toString('hex'), '504b0304');

  // Verify APK Signature Scheme v2 magic ("APK Sig Block 42") immediately before Central Directory
  const eocdOffset = result.apkBuffer.lastIndexOf(Buffer.from('504b0506', 'hex'));
  assert.ok(eocdOffset > 0);
  const cdOffset = result.apkBuffer.readUInt32LE(eocdOffset + 16);
  const magicSlice = result.apkBuffer.subarray(cdOffset - 16, cdOffset).toString('ascii');
  assert.equal(magicSlice, 'APK Sig Block 42');

  const trailingBlockSize = Number(result.apkBuffer.readBigUInt64LE(cdOffset - 24));
  const blockStart = cdOffset - 8 - trailingBlockSize;
  const leadingBlockSize = Number(result.apkBuffer.readBigUInt64LE(blockStart));
  assert.equal(leadingBlockSize, trailingBlockSize);
  assert.equal(result.apkBuffer.readUInt32LE(blockStart + 16), 0x7109871a);

  // Parse ZIP entries from Central Directory
  const cdEnd = eocdOffset;
  let cdCursor = cdOffset;
  const entryMap = new Map<
    string,
    { method: number; compressedSize: number; uncompressedSize: number; localOff: number }
  >();

  while (cdCursor < cdEnd) {
    assert.equal(result.apkBuffer.readUInt32LE(cdCursor), 0x02014b50);
    const method = result.apkBuffer.readUInt16LE(cdCursor + 10);
    const compressedSize = result.apkBuffer.readUInt32LE(cdCursor + 20);
    const uncompressedSize = result.apkBuffer.readUInt32LE(cdCursor + 24);
    const nameLen = result.apkBuffer.readUInt16LE(cdCursor + 28);
    const extraLen = result.apkBuffer.readUInt16LE(cdCursor + 30);
    const commentLen = result.apkBuffer.readUInt16LE(cdCursor + 32);
    const localOff = result.apkBuffer.readUInt32LE(cdCursor + 42);
    const name = result.apkBuffer
      .subarray(cdCursor + 46, cdCursor + 46 + nameLen)
      .toString('utf8');
    entryMap.set(name, { method, compressedSize, uncompressedSize, localOff });
    cdCursor += 46 + nameLen + extraLen + commentLen;
  }

  for (const required of [
    'AndroidManifest.xml',
    'classes.dex',
    'resources.arsc',
    'res/mipmap-xxxhdpi-v4/ic_launcher.png',
    'assets/www/index.html',
    'META-INF/MANIFEST.MF',
    'META-INF/CERT.SF',
    'META-INF/CERT.RSA',
  ]) {
    assert.ok(entryMap.has(required), `Missing APK entry: ${required}`);
  }

  const hasBundledJs = Array.from(entryMap.keys()).some(
    (k) => k.startsWith('assets/www/assets/') && k.endsWith('.js')
  );
  const hasBundledCss = Array.from(entryMap.keys()).some(
    (k) => k.startsWith('assets/www/assets/') && k.endsWith('.css')
  );
  assert.ok(hasBundledJs, 'Expected compiled JS bundle in assets/www/assets/');
  assert.ok(hasBundledCss, 'Expected compiled CSS bundle in assets/www/assets/');

  // resources.arsc must be stored uncompressed (method 0) and 4-byte aligned (Android 11+ rule)
  const arscEntry = entryMap.get('resources.arsc')!;
  assert.equal(arscEntry.method, 0);
  const arscNameLen = result.apkBuffer.readUInt16LE(arscEntry.localOff + 26);
  const arscExtraLen = result.apkBuffer.readUInt16LE(arscEntry.localOff + 28);
  const arscDataOffset = arscEntry.localOff + 30 + arscNameLen + arscExtraLen;
  assert.equal(arscDataOffset % 4, 0);

  // Verify classes.dex magic, SHA-1 signature, Adler-32 checksum, and offline AssetManager loader
  const dexEntry = entryMap.get('classes.dex')!;
  const dexNameLen = result.apkBuffer.readUInt16LE(dexEntry.localOff + 26);
  const dexExtraLen = result.apkBuffer.readUInt16LE(dexEntry.localOff + 28);
  const dexCompStart = dexEntry.localOff + 30 + dexNameLen + dexExtraLen;
  const dexCompBuf = result.apkBuffer.subarray(
    dexCompStart,
    dexCompStart + dexEntry.compressedSize
  );
  const dexBuf = zlib.inflateRawSync(dexCompBuf);
  assert.equal(dexBuf.subarray(0, 8).toString('ascii'), 'dex\n035\0');
  const expectedSha1 = crypto.createHash('sha1').update(dexBuf.subarray(32)).digest();
  assert.deepEqual(dexBuf.subarray(12, 32), expectedSha1);
  assert.equal(dexBuf.readUInt32LE(8), adler32(dexBuf.subarray(12)));
  assert.ok(dexBuf.includes(Buffer.from('https://echomesh.local/index.html', 'utf8')));
  assert.ok(dexBuf.includes(Buffer.from('shouldInterceptRequest', 'utf8')));
  assert.ok(dexBuf.includes(Buffer.from('tryOpenAsset', 'utf8')));
});
