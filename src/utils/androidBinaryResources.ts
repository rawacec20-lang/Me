import type { AndroidApkBundleConfig } from './androidApkPackager.ts';
import { sanitizeApplicationId } from './androidApkPackager.ts';

// Android Binary XML (AXML) and Binary Resource Table (resources.arsc) compiler

const CHUNK_RES_STRING_POOL = 0x0001;
const CHUNK_RES_TABLE = 0x0002;
const CHUNK_RES_XML = 0x0003;
const CHUNK_RES_XML_START_NAMESPACE = 0x0100;
const CHUNK_RES_XML_END_NAMESPACE = 0x0101;
const CHUNK_RES_XML_START_ELEMENT = 0x0102;
const CHUNK_RES_XML_END_ELEMENT = 0x0103;
const CHUNK_RES_XML_RESOURCE_MAP = 0x0180;
const CHUNK_RES_TABLE_PACKAGE = 0x0200;
const CHUNK_RES_TABLE_TYPE = 0x0201;
const CHUNK_RES_TABLE_TYPE_SPEC = 0x0202;

const TYPE_REFERENCE = 0x01;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;
const TYPE_INT_BOOLEAN = 0x12;

function encodeUtf16LePoolString(str: string): Buffer {
  // ResStringPool UTF-16LE format: uint16 charLen + utf16le code units + uint16 0x0000
  const buf = Buffer.alloc(2 + str.length * 2 + 2);
  buf.writeUInt16LE(str.length, 0);
  buf.write(str, 2, 'utf16le');
  buf.writeUInt16LE(0, 2 + str.length * 2);
  return buf;
}

function buildStringPoolChunk(strings: string[]): Buffer {
  const offsets: number[] = [];
  const dataChunks: Buffer[] = [];
  let cursor = 0;

  for (const s of strings) {
    offsets.push(cursor);
    const enc = encodeUtf16LePoolString(s);
    dataChunks.push(enc);
    cursor += enc.length;
  }

  let dataBuf = Buffer.concat(dataChunks);
  const padLen = (4 - (dataBuf.length % 4)) % 4;
  if (padLen > 0) {
    dataBuf = Buffer.concat([dataBuf, Buffer.alloc(padLen)]);
  }

  const headerSize = 28;
  const stringsStart = headerSize + strings.length * 4;
  const totalSize = stringsStart + dataBuf.length;

  const header = Buffer.alloc(stringsStart);
  header.writeUInt16LE(CHUNK_RES_STRING_POOL, 0);
  header.writeUInt16LE(headerSize, 2);
  header.writeUInt32LE(totalSize, 4);
  header.writeUInt32LE(strings.length, 8); // stringCount
  header.writeUInt32LE(0, 12); // styleCount
  header.writeUInt32LE(0, 16); // flags (UTF-16LE)
  header.writeUInt32LE(stringsStart, 20);
  header.writeUInt32LE(0, 24); // stylesStart

  for (let i = 0; i < offsets.length; i++) {
    header.writeUInt32LE(offsets[i], headerSize + i * 4);
  }

  return Buffer.concat([header, dataBuf]);
}

// =========================================================================
// Binary resources.arsc
// =========================================================================

export function buildBinaryResourcesArsc(config: AndroidApkBundleConfig): Buffer {
  const appId = sanitizeApplicationId(config.applicationId);
  const appName = config.appName.trim() || 'EchoMesh 3D';

  // Global value string pool: [0] mipmap PNG path, [1] app_name string
  const globalPool = buildStringPoolChunk([
    'res/mipmap-xxxhdpi-v4/ic_launcher.png',
    appName,
  ]);

  // Type string pool: type 1 = mipmap (0x7f010000), type 2 = string (0x7f020000)
  const typePool = buildStringPoolChunk(['mipmap', 'string']);

  // Key string pool: key 0 = ic_launcher, key 1 = app_name
  const keyPool = buildStringPoolChunk(['ic_launcher', 'app_name']);

  const buildTypeSpec = (typeId: number, entryCount: number): Buffer => {
    const size = 16 + entryCount * 4;
    const b = Buffer.alloc(size);
    b.writeUInt16LE(CHUNK_RES_TABLE_TYPE_SPEC, 0);
    b.writeUInt16LE(16, 2);
    b.writeUInt32LE(size, 4);
    b.writeUInt8(typeId, 8);
    b.writeUInt8(0, 9);
    b.writeUInt16LE(0, 10);
    b.writeUInt32LE(entryCount, 12);
    return b;
  };

  const buildSingleEntryType = (
    typeId: number,
    keyIndex: number,
    globalStringIndex: number
  ): Buffer => {
    const configSize = 64;
    const headerSize = 20 + configSize; // 84
    const entriesStart = headerSize + 4; // 1 entry offset (uint32)
    const entrySize = 16; // ResTable_entry (8) + Res_value (8)
    const totalSize = entriesStart + entrySize;

    const b = Buffer.alloc(totalSize);
    b.writeUInt16LE(CHUNK_RES_TABLE_TYPE, 0);
    b.writeUInt16LE(headerSize, 2);
    b.writeUInt32LE(totalSize, 4);
    b.writeUInt8(typeId, 8);
    b.writeUInt8(0, 9);
    b.writeUInt16LE(0, 10);
    b.writeUInt32LE(1, 12); // entryCount
    b.writeUInt32LE(entriesStart, 16);
    b.writeUInt32LE(configSize, 20); // ResTable_config.size

    // Entry offset[0] = 0
    b.writeUInt32LE(0, headerSize);

    // ResTable_entry
    b.writeUInt16LE(8, entriesStart); // entry.size
    b.writeUInt16LE(0, entriesStart + 2); // entry.flags
    b.writeUInt32LE(keyIndex, entriesStart + 4); // entry.key.index

    // Res_value
    b.writeUInt16LE(8, entriesStart + 8); // value.size
    b.writeUInt8(0, entriesStart + 10); // res0
    b.writeUInt8(TYPE_STRING, entriesStart + 11);
    b.writeUInt32LE(globalStringIndex, entriesStart + 12);

    return b;
  };

  const mipmapSpec = buildTypeSpec(1, 1);
  const mipmapType = buildSingleEntryType(1, 0, 0);
  const stringSpec = buildTypeSpec(2, 1);
  const stringType = buildSingleEntryType(2, 1, 1);

  const pkgHeaderSize = 288;
  const typeStringsOffset = pkgHeaderSize;
  const keyStringsOffset = pkgHeaderSize + typePool.length;
  const pkgBody = Buffer.concat([
    typePool,
    keyPool,
    mipmapSpec,
    mipmapType,
    stringSpec,
    stringType,
  ]);
  const pkgTotalSize = pkgHeaderSize + pkgBody.length;

  const pkgHeader = Buffer.alloc(pkgHeaderSize);
  pkgHeader.writeUInt16LE(CHUNK_RES_TABLE_PACKAGE, 0);
  pkgHeader.writeUInt16LE(pkgHeaderSize, 2);
  pkgHeader.writeUInt32LE(pkgTotalSize, 4);
  pkgHeader.writeUInt32LE(0x7f, 8); // package id 0x7f
  // name: uint16[128] (256 bytes) at offset 12
  pkgHeader.write(appId.slice(0, 120), 12, 'utf16le');
  pkgHeader.writeUInt32LE(typeStringsOffset, 268);
  pkgHeader.writeUInt32LE(2, 272); // lastPublicType
  pkgHeader.writeUInt32LE(keyStringsOffset, 276);
  pkgHeader.writeUInt32LE(2, 280); // lastPublicKey
  pkgHeader.writeUInt32LE(0, 284); // typeIdOffset

  const pkgChunk = Buffer.concat([pkgHeader, pkgBody]);

  const tableHeaderSize = 12;
  const tableTotalSize = tableHeaderSize + globalPool.length + pkgChunk.length;
  const tableHeader = Buffer.alloc(tableHeaderSize);
  tableHeader.writeUInt16LE(CHUNK_RES_TABLE, 0);
  tableHeader.writeUInt16LE(tableHeaderSize, 2);
  tableHeader.writeUInt32LE(tableTotalSize, 4);
  tableHeader.writeUInt32LE(1, 8); // packageCount

  return Buffer.concat([tableHeader, globalPool, pkgChunk]);
}

// =========================================================================
// Binary AndroidManifest.xml (AXML)
// =========================================================================

// Ordered android.R.attr resource IDs — MUST sit at indices 0..N-1 in StringPool
const ANDROID_ATTRS: Array<{ name: string; id: number }> = [
  { name: 'theme', id: 0x01010000 },
  { name: 'label', id: 0x01010001 },
  { name: 'icon', id: 0x01010002 },
  { name: 'name', id: 0x01010003 },
  { name: 'exported', id: 0x01010010 },
  { name: 'configChanges', id: 0x0101001f },
  { name: 'minSdkVersion', id: 0x0101020c },
  { name: 'versionCode', id: 0x0101021b },
  { name: 'versionName', id: 0x0101021c },
  { name: 'targetSdkVersion', id: 0x01010270 },
  { name: 'required', id: 0x0101028e },
  { name: 'hardwareAccelerated', id: 0x010102d3 },
  { name: 'usesCleartextTraffic', id: 0x010104ec },
];

interface XmlAttr {
  ns: string | null;
  name: string;
  type: number;
  value: number | string | boolean;
}

export function buildBinaryAndroidManifest(config: AndroidApkBundleConfig): Buffer {
  const appId = sanitizeApplicationId(config.applicationId);
  const versionName = config.versionName.trim() || '1.2.0';
  const versionCode = Math.max(1, Math.round(config.versionCode));

  const ANDROID_NS = 'http://schemas.android.com/apk/res/android';
  const strings: string[] = ANDROID_ATTRS.map((a) => a.name);
  const strIndex = new Map<string, number>();
  strings.forEach((s, idx) => strIndex.set(s, idx));

  const intern = (s: string): number => {
    const existing = strIndex.get(s);
    if (existing !== undefined) return existing;
    const idx = strings.length;
    strings.push(s);
    strIndex.set(s, idx);
    return idx;
  };

  // Pre-intern namespace strings
  const nsPrefixIdx = intern('android');
  const nsUriIdx = intern(ANDROID_NS);

  const chunks: Buffer[] = [];
  let lineNum = 1;

  const pushNamespaceStart = () => {
    const b = Buffer.alloc(24);
    b.writeUInt16LE(CHUNK_RES_XML_START_NAMESPACE, 0);
    b.writeUInt16LE(16, 2);
    b.writeUInt32LE(24, 4);
    b.writeUInt32LE(lineNum++, 8);
    b.writeUInt32LE(0xffffffff, 12);
    b.writeUInt32LE(nsPrefixIdx, 16);
    b.writeUInt32LE(nsUriIdx, 20);
    chunks.push(b);
  };

  const pushNamespaceEnd = () => {
    const b = Buffer.alloc(24);
    b.writeUInt16LE(CHUNK_RES_XML_END_NAMESPACE, 0);
    b.writeUInt16LE(16, 2);
    b.writeUInt32LE(24, 4);
    b.writeUInt32LE(lineNum++, 8);
    b.writeUInt32LE(0xffffffff, 12);
    b.writeUInt32LE(nsPrefixIdx, 16);
    b.writeUInt32LE(nsUriIdx, 20);
    chunks.push(b);
  };

  const startElem = (tag: string, attrs: XmlAttr[] = []) => {
    const tagIdx = intern(tag);
    const headerSize = 16;
    const elemSize = 36 + attrs.length * 20;
    const b = Buffer.alloc(elemSize);
    b.writeUInt16LE(CHUNK_RES_XML_START_ELEMENT, 0);
    b.writeUInt16LE(headerSize, 2);
    b.writeUInt32LE(elemSize, 4);
    b.writeUInt32LE(lineNum++, 8);
    b.writeUInt32LE(0xffffffff, 12); // comment
    b.writeUInt32LE(0xffffffff, 16); // ns
    b.writeUInt32LE(tagIdx, 20);
    b.writeUInt16LE(20, 24); // attributeStart
    b.writeUInt16LE(20, 26); // attributeSize
    b.writeUInt16LE(attrs.length, 28);
    b.writeUInt16LE(0, 30); // idIndex
    b.writeUInt16LE(0, 32); // classIndex
    b.writeUInt16LE(0, 34); // styleIndex

    attrs.forEach((attr, idx) => {
      const off = 36 + idx * 20;
      const aNs = attr.ns ? intern(attr.ns) : 0xffffffff;
      const aName = intern(attr.name);

      let rawVal = 0xffffffff;
      let dataVal = 0;

      if (attr.type === TYPE_STRING) {
        const sIdx = intern(String(attr.value));
        rawVal = sIdx;
        dataVal = sIdx;
      } else if (attr.type === TYPE_INT_BOOLEAN) {
        dataVal = attr.value ? 0xffffffff : 0x00000000;
      } else {
        dataVal = Number(attr.value) >>> 0;
      }

      b.writeUInt32LE(aNs, off);
      b.writeUInt32LE(aName, off + 4);
      b.writeUInt32LE(rawVal, off + 8);
      b.writeUInt16LE(8, off + 12); // typedValue.size
      b.writeUInt8(0, off + 14); // res0
      b.writeUInt8(attr.type, off + 15);
      b.writeUInt32LE(dataVal, off + 16);
    });

    chunks.push(b);
  };

  const endElem = (tag: string) => {
    const tagIdx = intern(tag);
    const b = Buffer.alloc(24);
    b.writeUInt16LE(CHUNK_RES_XML_END_ELEMENT, 0);
    b.writeUInt16LE(16, 2);
    b.writeUInt32LE(24, 4);
    b.writeUInt32LE(lineNum++, 8);
    b.writeUInt32LE(0xffffffff, 12);
    b.writeUInt32LE(0xffffffff, 16);
    b.writeUInt32LE(tagIdx, 20);
    chunks.push(b);
  };

  pushNamespaceStart();

  startElem('manifest', [
    { ns: ANDROID_NS, name: 'versionCode', type: TYPE_INT_DEC, value: versionCode },
    { ns: ANDROID_NS, name: 'versionName', type: TYPE_STRING, value: versionName },
    { ns: null, name: 'package', type: TYPE_STRING, value: appId },
  ]);

  startElem('uses-sdk', [
    { ns: ANDROID_NS, name: 'minSdkVersion', type: TYPE_INT_DEC, value: 26 },
    { ns: ANDROID_NS, name: 'targetSdkVersion', type: TYPE_INT_DEC, value: 34 },
  ]);
  endElem('uses-sdk');

  const permissions = [
    'android.permission.INTERNET',
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
    'android.permission.MODIFY_AUDIO_SETTINGS',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.ACCESS_WIFI_STATE',
    'android.permission.CHANGE_WIFI_STATE',
    'android.permission.NEARBY_WIFI_DEVICES',
    'android.permission.BLUETOOTH_SCAN',
    'android.permission.BLUETOOTH_CONNECT',
  ];
  for (const perm of permissions) {
    startElem('uses-permission', [
      { ns: ANDROID_NS, name: 'name', type: TYPE_STRING, value: perm },
    ]);
    endElem('uses-permission');
  }

  const optionalFeatures = [
    'android.hardware.camera',
    'android.hardware.camera.autofocus',
    'android.hardware.microphone',
    'android.hardware.bluetooth_le',
  ];
  for (const feat of optionalFeatures) {
    startElem('uses-feature', [
      { ns: ANDROID_NS, name: 'name', type: TYPE_STRING, value: feat },
      { ns: ANDROID_NS, name: 'required', type: TYPE_INT_BOOLEAN, value: false },
    ]);
    endElem('uses-feature');
  }

  startElem('application', [
    { ns: ANDROID_NS, name: 'theme', type: TYPE_REFERENCE, value: 0x01030006 }, // @android:style/Theme.NoTitleBar
    { ns: ANDROID_NS, name: 'label', type: TYPE_REFERENCE, value: 0x7f020000 }, // @string/app_name
    { ns: ANDROID_NS, name: 'icon', type: TYPE_REFERENCE, value: 0x7f010000 }, // @mipmap/ic_launcher
    { ns: ANDROID_NS, name: 'hardwareAccelerated', type: TYPE_INT_BOOLEAN, value: true },
    { ns: ANDROID_NS, name: 'usesCleartextTraffic', type: TYPE_INT_BOOLEAN, value: true },
  ]);

  startElem('activity', [
    { ns: ANDROID_NS, name: 'name', type: TYPE_STRING, value: 'com.echomesh.spatial3d.MainActivity' },
    { ns: ANDROID_NS, name: 'exported', type: TYPE_INT_BOOLEAN, value: true },
    { ns: ANDROID_NS, name: 'configChanges', type: TYPE_INT_HEX, value: 0x04a0 }, // orientation|screenSize|keyboardHidden
  ]);

  startElem('intent-filter');
  startElem('action', [
    { ns: ANDROID_NS, name: 'name', type: TYPE_STRING, value: 'android.intent.action.MAIN' },
  ]);
  endElem('action');
  startElem('category', [
    { ns: ANDROID_NS, name: 'name', type: TYPE_STRING, value: 'android.intent.category.LAUNCHER' },
  ]);
  endElem('category');
  endElem('intent-filter');

  endElem('activity');
  endElem('application');
  endElem('manifest');
  pushNamespaceEnd();

  const stringPool = buildStringPoolChunk(strings);

  const resMapSize = 8 + ANDROID_ATTRS.length * 4;
  const resMap = Buffer.alloc(resMapSize);
  resMap.writeUInt16LE(CHUNK_RES_XML_RESOURCE_MAP, 0);
  resMap.writeUInt16LE(8, 2);
  resMap.writeUInt32LE(resMapSize, 4);
  ANDROID_ATTRS.forEach((a, idx) => {
    resMap.writeUInt32LE(a.id, 8 + idx * 4);
  });

  const body = Buffer.concat([stringPool, resMap, ...chunks]);
  const xmlHeader = Buffer.alloc(8);
  xmlHeader.writeUInt16LE(CHUNK_RES_XML, 0);
  xmlHeader.writeUInt16LE(8, 2);
  xmlHeader.writeUInt32LE(8 + body.length, 4);

  return Buffer.concat([xmlHeader, body]);
}
