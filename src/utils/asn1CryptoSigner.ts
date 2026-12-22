import crypto from 'crypto';

// Minimal, strict ASN.1 DER encoder for X.509 v3 certificates and PKCS#7 SignedData (CERT.RSA)
function derLength(len: number): Buffer {
  if (len < 0x80) {
    return Buffer.from([len]);
  }
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derSequence(...items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(...items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}

function derInteger(bytes: Buffer): Buffer {
  // Ensure positive unsigned integer encoding (prepend 0x00 if MSB is set)
  let b = bytes;
  if (b.length === 0) {
    b = Buffer.from([0]);
  } else if (b[0] & 0x80) {
    b = Buffer.concat([Buffer.from([0x00]), b]);
  }
  return derTag(0x02, b);
}

function derSmallInt(val: number): Buffer {
  if (val === 0) return derTag(0x02, Buffer.from([0x00]));
  const bytes: number[] = [];
  let v = val;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v >>>= 8;
  }
  return derInteger(Buffer.from(bytes));
}

function derOctetString(content: Buffer): Buffer {
  return derTag(0x04, content);
}

function derBitString(content: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), content]));
}

function derNull(): Buffer {
  return Buffer.from([0x05, 0x00]);
}

function derOid(oid: string): Buffer {
  const parts = oid.split('.').map(Number);
  const out: number[] = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i];
    if (v === 0) {
      out.push(0);
      continue;
    }
    const stack: number[] = [];
    while (v > 0) {
      stack.unshift(v & 0x7f);
      v >>>= 7;
    }
    for (let j = 0; j < stack.length; j++) {
      out.push(j < stack.length - 1 ? stack[j] | 0x80 : stack[j]);
    }
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8String(text: string): Buffer {
  return derTag(0x0c, Buffer.from(text, 'utf8'));
}

function derUtcTime(yyMmDdHhMmSsZ: string): Buffer {
  return derTag(0x17, Buffer.from(yyMmDdHhMmSsZ, 'ascii'));
}

function derExplicit(index: number, content: Buffer): Buffer {
  return derTag(0xa0 | index, content);
}

function derImplicit(index: number, content: Buffer): Buffer {
  return derTag(0xa0 | index, content);
}

const OID_RSA_ENCRYPTION = '1.2.840.113549.1.1.1';
const OID_SHA256_WITH_RSA = '1.2.840.113549.1.1.11';
const OID_SHA256 = '2.16.840.1.101.3.4.2.1';
const OID_PKCS7_DATA = '1.2.840.113549.1.7.1';
const OID_PKCS7_SIGNED_DATA = '1.2.840.113549.1.7.2';
const OID_COMMON_NAME = '2.5.4.3';
const OID_ORG_NAME = '2.5.4.10';

export interface ApkSigningCredentials {
  privateKeyPem: string;
  publicKeySpkiDer: Buffer;
  certificateDer: Buffer;
  issuerDer: Buffer;
  serialBytes: Buffer;
}

let cachedCreds: ApkSigningCredentials | null = null;

export function getOrCreateApkSigningCredentials(): ApkSigningCredentials {
  if (cachedCreds) return cachedCreds;

  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const serialBytes = crypto.randomBytes(12);
  serialBytes[0] &= 0x7f;
  if (serialBytes[0] === 0) serialBytes[0] = 0x01;

  const issuerDer = derSequence(
    derSet(derSequence(derOid(OID_COMMON_NAME), derUtf8String('EchoMesh 3D'))),
    derSet(derSequence(derOid(OID_ORG_NAME), derUtf8String('EchoMesh Spatial')))
  );

  const algSha256Rsa = derSequence(derOid(OID_SHA256_WITH_RSA), derNull());
  const validity = derSequence(
    derUtcTime('250101000000Z'),
    derUtcTime('500101000000Z')
  );

  const tbsCertificate = derSequence(
    derExplicit(0, derSmallInt(2)), // v3
    derInteger(serialBytes),
    algSha256Rsa,
    issuerDer,
    validity,
    issuerDer,
    publicKey
  );

  const certSignature = crypto.sign('RSA-SHA256', tbsCertificate, privateKey);
  const certificateDer = derSequence(
    tbsCertificate,
    algSha256Rsa,
    derBitString(certSignature)
  );

  cachedCreds = {
    privateKeyPem: privateKey,
    publicKeySpkiDer: publicKey,
    certificateDer,
    issuerDer,
    serialBytes,
  };
  return cachedCreds;
}

export function buildPkcs7CertRsa(
  certSfBytes: Buffer,
  creds: ApkSigningCredentials
): Buffer {
  const sfSignature = crypto.sign('RSA-SHA256', certSfBytes, creds.privateKeyPem);
  const sha256AlgId = derSequence(derOid(OID_SHA256), derNull());
  const rsaAlgId = derSequence(derOid(OID_RSA_ENCRYPTION), derNull());

  const signerInfo = derSequence(
    derSmallInt(1),
    derSequence(creds.issuerDer, derInteger(creds.serialBytes)),
    sha256AlgId,
    rsaAlgId,
    derOctetString(sfSignature)
  );

  const signedData = derSequence(
    derSmallInt(1),
    derSet(sha256AlgId),
    derSequence(derOid(OID_PKCS7_DATA)),
    derImplicit(0, creds.certificateDer),
    derSet(signerInfo)
  );

  return derSequence(
    derOid(OID_PKCS7_SIGNED_DATA),
    derExplicit(0, signedData)
  );
}

// =========================================================================
// APK Signature Scheme v2 (Mandatory on Android 11+ / API 30+)
// =========================================================================

const APK_SIG_BLOCK_MAGIC = Buffer.from('APK Sig Block 42', 'ascii');
const APK_SIGNATURE_SCHEME_V2_BLOCK_ID = 0x7109871a;
const SIGNATURE_RSA_PKCS1_V1_5_WITH_SHA256 = 0x0103;
const CHUNK_SIZE_BYTES = 1024 * 1024;

function lenPrefixed32(buf: Buffer): Buffer {
  const hdr = Buffer.alloc(4);
  hdr.writeUInt32LE(buf.length, 0);
  return Buffer.concat([hdr, buf]);
}

function uint32LE(val: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(val >>> 0, 0);
  return b;
}

function uint64LE(val: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(val), 0);
  return b;
}

function chunkedSha256Digests(section: Buffer): Buffer[] {
  const digests: Buffer[] = [];
  if (section.length === 0) {
    const hdr = Buffer.alloc(5);
    hdr[0] = 0xa5;
    hdr.writeUInt32LE(0, 1);
    digests.push(crypto.createHash('sha256').update(hdr).digest());
    return digests;
  }
  for (let offset = 0; offset < section.length; offset += CHUNK_SIZE_BYTES) {
    const chunk = section.subarray(
      offset,
      Math.min(section.length, offset + CHUNK_SIZE_BYTES)
    );
    const hdr = Buffer.alloc(5);
    hdr[0] = 0xa5;
    hdr.writeUInt32LE(chunk.length, 1);
    const digest = crypto
      .createHash('sha256')
      .update(hdr)
      .update(chunk)
      .digest();
    digests.push(digest);
  }
  return digests;
}

export function applyApkSignatureSchemeV2(
  unsignedOrV1Apk: Buffer,
  creds: ApkSigningCredentials
): Buffer {
  // Locate EOCD (last occurrence of PK\x05\x06 with 0 comment length)
  let eocdOffset = -1;
  for (let i = unsignedOrV1Apk.length - 22; i >= Math.max(0, unsignedOrV1Apk.length - 65557); i--) {
    if (
      unsignedOrV1Apk[i] === 0x50 &&
      unsignedOrV1Apk[i + 1] === 0x4b &&
      unsignedOrV1Apk[i + 2] === 0x05 &&
      unsignedOrV1Apk[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('ZIP End of Central Directory not found');
  }

  const cdOffset = unsignedOrV1Apk.readUInt32LE(eocdOffset + 16);
  const section1 = unsignedOrV1Apk.subarray(0, cdOffset);
  const section3 = unsignedOrV1Apk.subarray(cdOffset, eocdOffset);
  // Section 4 for digest computation keeps cdOffset pointing to start of APK Signing Block (= section1.length)
  const section4ForDigest = Buffer.from(unsignedOrV1Apk.subarray(eocdOffset));
  section4ForDigest.writeUInt32LE(cdOffset, 16);

  const allChunkDigests = [
    ...chunkedSha256Digests(section1),
    ...chunkedSha256Digests(section3),
    ...chunkedSha256Digests(section4ForDigest),
  ];

  const topHeader = Buffer.alloc(5);
  topHeader[0] = 0x5a;
  topHeader.writeUInt32LE(allChunkDigests.length, 1);
  const topDigest = crypto
    .createHash('sha256')
    .update(topHeader)
    .update(Buffer.concat(allChunkDigests))
    .digest();

  const digestEntry = lenPrefixed32(
    Buffer.concat([uint32LE(SIGNATURE_RSA_PKCS1_V1_5_WITH_SHA256), lenPrefixed32(topDigest)])
  );
  const digestsSeq = lenPrefixed32(digestEntry);
  const certsSeq = lenPrefixed32(lenPrefixed32(creds.certificateDer));
  const additionalAttrs = uint32LE(0);

  const signedData = Buffer.concat([digestsSeq, certsSeq, additionalAttrs]);
  const v2Signature = crypto.sign('RSA-SHA256', signedData, creds.privateKeyPem);

  const sigEntry = lenPrefixed32(
    Buffer.concat([uint32LE(SIGNATURE_RSA_PKCS1_V1_5_WITH_SHA256), lenPrefixed32(v2Signature)])
  );
  const signaturesSeq = lenPrefixed32(sigEntry);

  const signerBlock = Buffer.concat([
    lenPrefixed32(signedData),
    signaturesSeq,
    lenPrefixed32(creds.publicKeySpkiDer),
  ]);
  const v2BlockValue = lenPrefixed32(lenPrefixed32(signerBlock));

  const pair = Buffer.concat([
    uint64LE(4 + v2BlockValue.length),
    uint32LE(APK_SIGNATURE_SCHEME_V2_BLOCK_ID),
    v2BlockValue,
  ]);

  // size_of_block excludes initial 8-byte size field and includes trailing 8-byte size + 16-byte magic
  const sizeOfBlock = pair.length + 8 + APK_SIG_BLOCK_MAGIC.length;
  const apkSigBlock = Buffer.concat([
    uint64LE(sizeOfBlock),
    pair,
    uint64LE(sizeOfBlock),
    APK_SIG_BLOCK_MAGIC,
  ]);

  const patchedEocd = Buffer.from(unsignedOrV1Apk.subarray(eocdOffset));
  patchedEocd.writeUInt32LE(cdOffset + apkSigBlock.length, 16);

  return Buffer.concat([section1, apkSigBlock, section3, patchedEocd]);
}
