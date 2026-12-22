import crypto from 'crypto';

// Pure TypeScript Dalvik Executable (DEX 035) Assembler
// Compiles a self-contained Android WebView app that serves embedded assets/www/
// over https://echomesh.local/index.html (full SecureContext, offline-first, dark native UI).

const ACC_PUBLIC = 0x0001;
const ACC_PRIVATE = 0x0002;
const ACC_PROTECTED = 0x0004;
const ACC_CONSTRUCTOR = 0x10000;

function writeUleb128(out: number[], value: number): void {
  let v = value >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    out.push(byte);
  } while (v !== 0);
}

function writeSleb128(out: number[], value: number): void {
  let v = value | 0;
  let more = true;
  while (more) {
    let byte = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (byte & 0x40) === 0) || (v === -1 && (byte & 0x40) !== 0)) {
      more = false;
    } else {
      byte |= 0x80;
    }
    out.push(byte);
  }
}

function encodeMutf8StringData(str: string): Buffer {
  const bytes: number[] = [];
  writeUleb128(bytes, str.length);
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c !== 0 && c <= 0x7f) {
      bytes.push(c);
    } else if (c <= 0x7ff) {
      bytes.push(0xc0 | (0x1f & (c >> 6)));
      bytes.push(0x80 | (0x3f & c));
    } else {
      bytes.push(0xe0 | (0x0f & (c >> 12)));
      bytes.push(0x80 | (0x3f & (c >> 6)));
      bytes.push(0x80 | (0x3f & c));
    }
  }
  bytes.push(0x00);
  return Buffer.from(bytes);
}

function compareUtf16(a: string, b: string): number {
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i++) {
    const ca = a.charCodeAt(i);
    const cb = b.charCodeAt(i);
    if (ca !== cb) return ca - cb;
  }
  return a.length - b.length;
}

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

function shortyTypeChar(desc: string): string {
  if (desc === 'V' || desc === 'Z' || desc === 'I') return desc;
  return 'L';
}

interface FieldSpec {
  cls: string;
  name: string;
  type: string;
}

interface MethodSpec {
  cls: string;
  name: string;
  ret: string;
  params: string[];
}

interface TrySpec {
  startLabel: string;
  endLabel: string;
  catchAllLabel: string;
}

interface BuiltCode {
  insns: number[];
  tries: Array<{ startAddr: number; insnCount: number; catchAllAddr: number }>;
}

interface EncodedFieldDef {
  spec: FieldSpec;
  accessFlags: number;
}

interface EncodedMethodDef {
  spec: MethodSpec;
  accessFlags: number;
  registersSize: number;
  insSize: number;
  outsSize: number;
  buildCode: (ctx: DexLookup) => BuiltCode;
}

interface ClassSpec {
  descriptor: string;
  superDescriptor: string;
  accessFlags: number;
  instanceFields: EncodedFieldDef[];
  directMethods: EncodedMethodDef[];
  virtualMethods: EncodedMethodDef[];
}

interface DexLookup {
  strIdx: (s: string) => number;
  typeIdx: (desc: string) => number;
  fieldIdx: (f: FieldSpec) => number;
  methodIdx: (m: MethodSpec) => number;
}

// Symbolic label-aware Dalvik assembler so branch offsets & try ranges are always exact
class MethodAsm {
  private words: number[] = [];
  private labels = new Map<string, number>();
  private branchFixups: Array<{
    pc: number;
    wordPos: number;
    target: string;
    bits: 8 | 16;
  }> = [];
  private trySpecs: TrySpec[] = [];

  get pc(): number {
    return this.words.length;
  }

  label(name: string): this {
    this.labels.set(name, this.words.length);
    return this;
  }

  emit(...w: number[]): this {
    for (const x of w) this.words.push(x & 0xffff);
    return this;
  }

  addTry(startLabel: string, endLabel: string, catchAllLabel: string): this {
    this.trySpecs.push({ startLabel, endLabel, catchAllLabel });
    return this;
  }

  moveResult(vAA: number): this {
    return this.emit(((vAA & 0xff) << 8) | 0x0a);
  }
  moveResultObject(vAA: number): this {
    return this.emit(((vAA & 0xff) << 8) | 0x0c);
  }
  moveException(vAA: number): this {
    return this.emit(((vAA & 0xff) << 8) | 0x0d);
  }
  returnVoid(): this {
    return this.emit(0x000e);
  }
  returnVal(vAA: number): this {
    return this.emit(((vAA & 0xff) << 8) | 0x0f);
  }
  returnObject(vAA: number): this {
    return this.emit(((vAA & 0xff) << 8) | 0x11);
  }
  const4(vA: number, lit4: number): this {
    return this.emit(((lit4 & 0xf) << 12) | ((vA & 0xf) << 8) | 0x12);
  }
  const16(vAA: number, lit16: number): this {
    return this.emit(((vAA & 0xff) << 8) | 0x13, lit16 & 0xffff);
  }
  const32(vAA: number, lit32: number): this {
    return this.emit(
      ((vAA & 0xff) << 8) | 0x14,
      lit32 & 0xffff,
      (lit32 >>> 16) & 0xffff
    );
  }
  constString(vAA: number, stringIndex: number): this {
    return this.emit(((vAA & 0xff) << 8) | 0x1a, stringIndex & 0xffff);
  }
  newInstance(vAA: number, typeIndex: number): this {
    return this.emit(((vAA & 0xff) << 8) | 0x22, typeIndex & 0xffff);
  }
  newArray(vDest: number, vLen: number, arrayTypeIndex: number): this {
    return this.emit(
      ((vLen & 0xf) << 12) | ((vDest & 0xf) << 8) | 0x23,
      arrayTypeIndex & 0xffff
    );
  }
  goto8(target: string): this {
    const instrPc = this.words.length;
    this.words.push(0x0028);
    this.branchFixups.push({ pc: instrPc, wordPos: instrPc, target, bits: 8 });
    return this;
  }
  ifEqz(vAA: number, target: string): this {
    const instrPc = this.words.length;
    this.words.push(((vAA & 0xff) << 8) | 0x38, 0);
    this.branchFixups.push({ pc: instrPc, wordPos: instrPc + 1, target, bits: 16 });
    return this;
  }
  ifNez(vAA: number, target: string): this {
    const instrPc = this.words.length;
    this.words.push(((vAA & 0xff) << 8) | 0x39, 0);
    this.branchFixups.push({ pc: instrPc, wordPos: instrPc + 1, target, bits: 16 });
    return this;
  }
  aputObject(vVal: number, vArr: number, vIdx: number): this {
    return this.emit(
      ((vVal & 0xff) << 8) | 0x4d,
      ((vIdx & 0xff) << 8) | (vArr & 0xff)
    );
  }
  igetObject(vDest: number, vObj: number, fieldIndex: number): this {
    return this.emit(
      ((vObj & 0xf) << 12) | ((vDest & 0xf) << 8) | 0x54,
      fieldIndex & 0xffff
    );
  }
  iputObject(vVal: number, vObj: number, fieldIndex: number): this {
    return this.emit(
      ((vObj & 0xf) << 12) | ((vVal & 0xf) << 8) | 0x5b,
      fieldIndex & 0xffff
    );
  }
  private invoke35c(opcode: number, methodIndex: number, args: number[]): this {
    const count = args.length;
    const a4 = args[4] ?? 0;
    const a3 = args[3] ?? 0;
    const a2 = args[2] ?? 0;
    const a1 = args[1] ?? 0;
    const a0 = args[0] ?? 0;
    return this.emit(
      ((count & 0xf) << 12) | ((a4 & 0xf) << 8) | (opcode & 0xff),
      methodIndex & 0xffff,
      ((a3 & 0xf) << 12) | ((a2 & 0xf) << 8) | ((a1 & 0xf) << 4) | (a0 & 0xf)
    );
  }
  invokeVirtual(methodIndex: number, args: number[]): this {
    return this.invoke35c(0x6e, methodIndex, args);
  }
  invokeSuper(methodIndex: number, args: number[]): this {
    return this.invoke35c(0x6f, methodIndex, args);
  }
  invokeDirect(methodIndex: number, args: number[]): this {
    return this.invoke35c(0x70, methodIndex, args);
  }
  invokeInterface(methodIndex: number, args: number[]): this {
    return this.invoke35c(0x72, methodIndex, args);
  }

  finish(): BuiltCode {
    for (const fix of this.branchFixups) {
      const targetPc = this.labels.get(fix.target);
      if (targetPc === undefined) {
        throw new Error(`Unresolved DEX label: ${fix.target}`);
      }
      const delta = targetPc - fix.pc;
      if (fix.bits === 8) {
        this.words[fix.wordPos] = ((delta & 0xff) << 8) | 0x28;
      } else {
        this.words[fix.wordPos] = delta & 0xffff;
      }
    }

    const tries = this.trySpecs.map((t) => {
      const startAddr = this.labels.get(t.startLabel);
      const endAddr = this.labels.get(t.endLabel);
      const catchAllAddr = this.labels.get(t.catchAllLabel);
      if (
        startAddr === undefined ||
        endAddr === undefined ||
        catchAllAddr === undefined
      ) {
        throw new Error('Unresolved DEX try/catch label');
      }
      return {
        startAddr,
        insnCount: endAddr - startAddr,
        catchAllAddr,
      };
    });

    return { insns: this.words, tries };
  }
}

export function buildClassesDex(targetAppUrl: string): Buffer {
  const safeRemoteUrl = (targetAppUrl.trim() || 'https://echomesh.app').replace(
    /['"\\]/g,
    ''
  );
  const nativeConfigScript = `window.__ECHOMESH_NATIVE__={isNativeApk:true,serverUrl:'${safeRemoteUrl}'};`;
  const localAppEntryUrl = 'https://echomesh.local/index.html';
  const offlineApiJson = '{"offline":true,"error":"Modo app local offline en APK"}';

  // Type descriptors
  const T_MAIN_ACTIVITY = 'Lcom/echomesh/spatial3d/MainActivity;';
  const T_WEBVIEW_CLIENT = 'Lcom/echomesh/spatial3d/EchoWebViewClient;';
  const T_WEBCHROME_CLIENT = 'Lcom/echomesh/spatial3d/EchoWebChromeClient;';

  const T_OBJECT = 'Ljava/lang/Object;';
  const T_ACTIVITY = 'Landroid/app/Activity;';
  const T_CONTEXT = 'Landroid/content/Context;';
  const T_ASSET_MGR = 'Landroid/content/res/AssetManager;';
  const T_BUNDLE = 'Landroid/os/Bundle;';
  const T_VIEW = 'Landroid/view/View;';
  const T_WINDOW = 'Landroid/view/Window;';
  const T_URI = 'Landroid/net/Uri;';
  const T_WEBVIEW = 'Landroid/webkit/WebView;';
  const T_WEBSETTINGS = 'Landroid/webkit/WebSettings;';
  const T_BASE_WV_CLIENT = 'Landroid/webkit/WebViewClient;';
  const T_BASE_WC_CLIENT = 'Landroid/webkit/WebChromeClient;';
  const T_WEB_RES_REQ = 'Landroid/webkit/WebResourceRequest;';
  const T_WEB_RES_RESP = 'Landroid/webkit/WebResourceResponse;';
  const T_VALUE_CB = 'Landroid/webkit/ValueCallback;';
  const T_PERM_REQ = 'Landroid/webkit/PermissionRequest;';
  const T_GEO_CB = 'Landroid/webkit/GeolocationPermissions$Callback;';
  const T_INPUT_STREAM = 'Ljava/io/InputStream;';
  const T_BYTE_ARRAY_IS = 'Ljava/io/ByteArrayInputStream;';
  const T_STRING = 'Ljava/lang/String;';
  const T_STRING_ARR = '[Ljava/lang/String;';
  const T_BYTE_ARR = '[B';

  // Fields
  const F_MAIN_WEBVIEW: FieldSpec = {
    cls: T_MAIN_ACTIVITY,
    name: 'webView',
    type: T_WEBVIEW,
  };
  const F_WVC_ASSETS: FieldSpec = {
    cls: T_WEBVIEW_CLIENT,
    name: 'assets',
    type: T_ASSET_MGR,
  };

  // Framework Methods
  const M_ACTIVITY_INIT: MethodSpec = { cls: T_ACTIVITY, name: '<init>', ret: 'V', params: [] };
  const M_ACTIVITY_ONCREATE: MethodSpec = { cls: T_ACTIVITY, name: 'onCreate', ret: 'V', params: [T_BUNDLE] };
  const M_ACTIVITY_ONBACK: MethodSpec = { cls: T_ACTIVITY, name: 'onBackPressed', ret: 'V', params: [] };
  const M_ACTIVITY_SETCONTENT: MethodSpec = { cls: T_ACTIVITY, name: 'setContentView', ret: 'V', params: [T_VIEW] };
  const M_ACTIVITY_REQWINDOWFEAT: MethodSpec = { cls: T_ACTIVITY, name: 'requestWindowFeature', ret: 'Z', params: ['I'] };
  const M_ACTIVITY_GETWINDOW: MethodSpec = { cls: T_ACTIVITY, name: 'getWindow', ret: T_WINDOW, params: [] };
  const M_ACTIVITY_REQPERMS: MethodSpec = { cls: T_ACTIVITY, name: 'requestPermissions', ret: 'V', params: [T_STRING_ARR, 'I'] };
  const M_CONTEXT_GETASSETS: MethodSpec = { cls: T_CONTEXT, name: 'getAssets', ret: T_ASSET_MGR, params: [] };

  const M_WIN_SETSTATUSBAR: MethodSpec = { cls: T_WINDOW, name: 'setStatusBarColor', ret: 'V', params: ['I'] };
  const M_WIN_SETNAVBAR: MethodSpec = { cls: T_WINDOW, name: 'setNavigationBarColor', ret: 'V', params: ['I'] };

  const M_ASSET_OPEN: MethodSpec = { cls: T_ASSET_MGR, name: 'open', ret: T_INPUT_STREAM, params: [T_STRING] };
  const M_URI_GETHOST: MethodSpec = { cls: T_URI, name: 'getHost', ret: T_STRING, params: [] };
  const M_URI_GETPATH: MethodSpec = { cls: T_URI, name: 'getPath', ret: T_STRING, params: [] };
  const M_REQ_GETURL: MethodSpec = { cls: T_WEB_RES_REQ, name: 'getUrl', ret: T_URI, params: [] };

  const M_STR_EQUALS: MethodSpec = { cls: T_STRING, name: 'equals', ret: 'Z', params: [T_OBJECT] };
  const M_STR_STARTSWITH: MethodSpec = { cls: T_STRING, name: 'startsWith', ret: 'Z', params: [T_STRING] };
  const M_STR_ENDSWITH: MethodSpec = { cls: T_STRING, name: 'endsWith', ret: 'Z', params: [T_STRING] };
  const M_STR_CONCAT: MethodSpec = { cls: T_STRING, name: 'concat', ret: T_STRING, params: [T_STRING] };
  const M_STR_GETBYTES: MethodSpec = { cls: T_STRING, name: 'getBytes', ret: T_BYTE_ARR, params: [] };

  const M_BAIS_INIT: MethodSpec = { cls: T_BYTE_ARRAY_IS, name: '<init>', ret: 'V', params: [T_BYTE_ARR] };
  const M_WRR_INIT: MethodSpec = { cls: T_WEB_RES_RESP, name: '<init>', ret: 'V', params: [T_STRING, T_STRING, T_INPUT_STREAM] };

  const M_VIEW_SETBG: MethodSpec = { cls: T_VIEW, name: 'setBackgroundColor', ret: 'V', params: ['I'] };
  const M_WV_INIT: MethodSpec = { cls: T_WEBVIEW, name: '<init>', ret: 'V', params: [T_CONTEXT] };
  const M_WV_GETSETTINGS: MethodSpec = { cls: T_WEBVIEW, name: 'getSettings', ret: T_WEBSETTINGS, params: [] };
  const M_WV_SETWVC: MethodSpec = { cls: T_WEBVIEW, name: 'setWebViewClient', ret: 'V', params: [T_BASE_WV_CLIENT] };
  const M_WV_SETWCC: MethodSpec = { cls: T_WEBVIEW, name: 'setWebChromeClient', ret: 'V', params: [T_BASE_WC_CLIENT] };
  const M_WV_LOADURL: MethodSpec = { cls: T_WEBVIEW, name: 'loadUrl', ret: 'V', params: [T_STRING] };
  const M_WV_CANGOBACK: MethodSpec = { cls: T_WEBVIEW, name: 'canGoBack', ret: 'Z', params: [] };
  const M_WV_GOBACK: MethodSpec = { cls: T_WEBVIEW, name: 'goBack', ret: 'V', params: [] };
  const M_WV_EVALJS: MethodSpec = { cls: T_WEBVIEW, name: 'evaluateJavascript', ret: 'V', params: [T_STRING, T_VALUE_CB] };

  const M_WS_JS: MethodSpec = { cls: T_WEBSETTINGS, name: 'setJavaScriptEnabled', ret: 'V', params: ['Z'] };
  const M_WS_DOM: MethodSpec = { cls: T_WEBSETTINGS, name: 'setDomStorageEnabled', ret: 'V', params: ['Z'] };
  const M_WS_DB: MethodSpec = { cls: T_WEBSETTINGS, name: 'setDatabaseEnabled', ret: 'V', params: ['Z'] };
  const M_WS_MEDIA: MethodSpec = { cls: T_WEBSETTINGS, name: 'setMediaPlaybackRequiresUserGesture', ret: 'V', params: ['Z'] };
  const M_WS_WIN: MethodSpec = { cls: T_WEBSETTINGS, name: 'setJavaScriptCanOpenWindowsAutomatically', ret: 'V', params: ['Z'] };
  const M_WS_FILE: MethodSpec = { cls: T_WEBSETTINGS, name: 'setAllowFileAccess', ret: 'V', params: ['Z'] };
  const M_WS_CONTENT: MethodSpec = { cls: T_WEBSETTINGS, name: 'setAllowContentAccess', ret: 'V', params: ['Z'] };
  const M_WS_MIXED: MethodSpec = { cls: T_WEBSETTINGS, name: 'setMixedContentMode', ret: 'V', params: ['I'] };
  const M_WS_VIEWPORT: MethodSpec = { cls: T_WEBSETTINGS, name: 'setUseWideViewPort', ret: 'V', params: ['Z'] };
  const M_WS_OVERVIEW: MethodSpec = { cls: T_WEBSETTINGS, name: 'setLoadWithOverviewMode', ret: 'V', params: ['Z'] };

  const M_BASE_WVC_INIT: MethodSpec = { cls: T_BASE_WV_CLIENT, name: '<init>', ret: 'V', params: [] };
  const M_BASE_WVC_INTERCEPT: MethodSpec = { cls: T_BASE_WV_CLIENT, name: 'shouldInterceptRequest', ret: T_WEB_RES_RESP, params: [T_WEBVIEW, T_WEB_RES_REQ] };
  const M_BASE_WVC_FINISHED: MethodSpec = { cls: T_BASE_WV_CLIENT, name: 'onPageFinished', ret: 'V', params: [T_WEBVIEW, T_STRING] };
  const M_BASE_WCC_INIT: MethodSpec = { cls: T_BASE_WC_CLIENT, name: '<init>', ret: 'V', params: [] };

  const M_PERM_GETRES: MethodSpec = { cls: T_PERM_REQ, name: 'getResources', ret: T_STRING_ARR, params: [] };
  const M_PERM_GRANT: MethodSpec = { cls: T_PERM_REQ, name: 'grant', ret: 'V', params: [T_STRING_ARR] };
  const M_GEO_INVOKE: MethodSpec = { cls: T_GEO_CB, name: 'invoke', ret: 'V', params: [T_STRING, 'Z', 'Z'] };

  // App Methods
  const M_MY_WVC_INIT: MethodSpec = { cls: T_WEBVIEW_CLIENT, name: '<init>', ret: 'V', params: [T_ASSET_MGR] };
  const M_MY_WVC_TRYOPEN: MethodSpec = { cls: T_WEBVIEW_CLIENT, name: 'tryOpenAsset', ret: T_INPUT_STREAM, params: [T_STRING] };
  const M_MY_WVC_GUESSMIME: MethodSpec = { cls: T_WEBVIEW_CLIENT, name: 'guessMime', ret: T_STRING, params: [T_STRING] };
  const M_MY_WVC_OVERRIDE_STR: MethodSpec = { cls: T_WEBVIEW_CLIENT, name: 'shouldOverrideUrlLoading', ret: 'Z', params: [T_WEBVIEW, T_STRING] };
  const M_MY_WVC_OVERRIDE_REQ: MethodSpec = { cls: T_WEBVIEW_CLIENT, name: 'shouldOverrideUrlLoading', ret: 'Z', params: [T_WEBVIEW, T_WEB_RES_REQ] };
  const M_MY_WVC_INTERCEPT: MethodSpec = { cls: T_WEBVIEW_CLIENT, name: 'shouldInterceptRequest', ret: T_WEB_RES_RESP, params: [T_WEBVIEW, T_WEB_RES_REQ] };
  const M_MY_WVC_FINISHED: MethodSpec = { cls: T_WEBVIEW_CLIENT, name: 'onPageFinished', ret: 'V', params: [T_WEBVIEW, T_STRING] };

  const M_MY_WCC_INIT: MethodSpec = { cls: T_WEBCHROME_CLIENT, name: '<init>', ret: 'V', params: [] };
  const M_MY_WCC_PERM: MethodSpec = { cls: T_WEBCHROME_CLIENT, name: 'onPermissionRequest', ret: 'V', params: [T_PERM_REQ] };
  const M_MY_WCC_GEO: MethodSpec = { cls: T_WEBCHROME_CLIENT, name: 'onGeolocationPermissionsShowPrompt', ret: 'V', params: [T_STRING, T_GEO_CB] };

  const M_MAIN_INIT: MethodSpec = { cls: T_MAIN_ACTIVITY, name: '<init>', ret: 'V', params: [] };
  const M_MAIN_ONCREATE: MethodSpec = { cls: T_MAIN_ACTIVITY, name: 'onCreate', ret: 'V', params: [T_BUNDLE] };
  const M_MAIN_ONBACK: MethodSpec = { cls: T_MAIN_ACTIVITY, name: 'onBackPressed', ret: 'V', params: [] };

  const runtimePermissions = [
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.NEARBY_WIFI_DEVICES',
    'android.permission.BLUETOOTH_SCAN',
    'android.permission.BLUETOOTH_CONNECT',
  ];

  const mimeMappings: Array<[string, string]> = [
    ['.js', 'application/javascript'],
    ['.mjs', 'application/javascript'],
    ['.css', 'text/css'],
    ['.html', 'text/html'],
    ['.json', 'application/json'],
    ['.webmanifest', 'application/json'],
    ['.png', 'image/png'],
    ['.svg', 'image/svg+xml'],
    ['.jpg', 'image/jpeg'],
    ['.webp', 'image/webp'],
    ['.woff2', 'font/woff2'],
    ['.wasm', 'application/wasm'],
  ];

  const extraStrings = [
    localAppEntryUrl,
    nativeConfigScript,
    offlineApiJson,
    'echomesh.local',
    '',
    '/',
    '/index.html',
    '/api/',
    'www',
    'www/index.html',
    'UTF-8',
    'application/octet-stream',
    ...runtimePermissions,
    ...mimeMappings.flat(),
  ];

  const classes: ClassSpec[] = [
    {
      descriptor: T_WEBVIEW_CLIENT,
      superDescriptor: T_BASE_WV_CLIENT,
      accessFlags: ACC_PUBLIC,
      instanceFields: [{ spec: F_WVC_ASSETS, accessFlags: ACC_PRIVATE }],
      directMethods: [
        {
          spec: M_MY_WVC_INIT,
          accessFlags: ACC_PUBLIC | ACC_CONSTRUCTOR,
          registersSize: 2,
          insSize: 2, // v0 = this, v1 = AssetManager
          outsSize: 1,
          buildCode: (ctx) =>
            new MethodAsm()
              .invokeDirect(ctx.methodIdx(M_BASE_WVC_INIT), [0])
              .iputObject(1, 0, ctx.fieldIdx(F_WVC_ASSETS))
              .returnVoid()
              .finish(),
        },
        {
          spec: M_MY_WVC_TRYOPEN,
          accessFlags: ACC_PRIVATE,
          registersSize: 3,
          insSize: 2, // v1 = this, v2 = assetPath
          outsSize: 2,
          buildCode: (ctx) =>
            new MethodAsm()
              .igetObject(0, 1, ctx.fieldIdx(F_WVC_ASSETS))
              .label('try_start')
              .invokeVirtual(ctx.methodIdx(M_ASSET_OPEN), [0, 2])
              .label('try_end')
              .moveResultObject(0)
              .returnObject(0)
              .label('catch_all')
              .moveException(0)
              .const4(0, 0)
              .returnObject(0)
              .addTry('try_start', 'try_end', 'catch_all')
              .finish(),
        },
        {
          spec: M_MY_WVC_GUESSMIME,
          accessFlags: ACC_PRIVATE,
          registersSize: 3,
          insSize: 2, // v1 = this, v2 = path
          outsSize: 2,
          buildCode: (ctx) => {
            const asm = new MethodAsm();
            mimeMappings.forEach(([ext, mime], idx) => {
              const nextLbl = `mime_next_${idx}`;
              asm
                .constString(0, ctx.strIdx(ext))
                .invokeVirtual(ctx.methodIdx(M_STR_ENDSWITH), [2, 0])
                .moveResult(0)
                .ifEqz(0, nextLbl)
                .constString(0, ctx.strIdx(mime))
                .returnObject(0)
                .label(nextLbl);
            });
            return asm
              .constString(0, ctx.strIdx('application/octet-stream'))
              .returnObject(0)
              .finish();
          },
        },
      ],
      virtualMethods: [
        {
          spec: M_MY_WVC_OVERRIDE_STR,
          accessFlags: ACC_PUBLIC,
          registersSize: 4,
          insSize: 3,
          outsSize: 0,
          buildCode: () => new MethodAsm().const4(0, 0).returnVal(0).finish(),
        },
        {
          spec: M_MY_WVC_OVERRIDE_REQ,
          accessFlags: ACC_PUBLIC,
          registersSize: 4,
          insSize: 3,
          outsSize: 0,
          buildCode: () => new MethodAsm().const4(0, 0).returnVal(0).finish(),
        },
        {
          spec: M_MY_WVC_INTERCEPT,
          accessFlags: ACC_PUBLIC,
          registersSize: 8,
          insSize: 3, // v5 = this, v6 = view, v7 = WebResourceRequest
          outsSize: 4,
          buildCode: (ctx) =>
            new MethodAsm()
              .invokeInterface(ctx.methodIdx(M_REQ_GETURL), [7])
              .moveResultObject(0) // v0 = uri
              .ifEqz(0, 'call_super')
              .invokeVirtual(ctx.methodIdx(M_URI_GETHOST), [0])
              .moveResultObject(1) // v1 = host
              .constString(2, ctx.strIdx('echomesh.local'))
              .invokeVirtual(ctx.methodIdx(M_STR_EQUALS), [2, 1])
              .moveResult(1)
              .ifEqz(1, 'call_super')
              .invokeVirtual(ctx.methodIdx(M_URI_GETPATH), [0])
              .moveResultObject(0) // v0 = path
              .ifEqz(0, 'default_path')
              .constString(1, ctx.strIdx(''))
              .invokeVirtual(ctx.methodIdx(M_STR_EQUALS), [0, 1])
              .moveResult(1)
              .ifEqz(1, 'check_slash')
              .goto8('default_path')
              .label('check_slash')
              .constString(1, ctx.strIdx('/'))
              .invokeVirtual(ctx.methodIdx(M_STR_EQUALS), [0, 1])
              .moveResult(1)
              .ifEqz(1, 'check_api')
              .label('default_path')
              .constString(0, ctx.strIdx('/index.html'))
              .label('check_api')
              .constString(1, ctx.strIdx('/api/'))
              .invokeVirtual(ctx.methodIdx(M_STR_STARTSWITH), [0, 1])
              .moveResult(1)
              .ifEqz(1, 'load_asset')
              // Offline fast JSON for /api/*
              .constString(1, ctx.strIdx(offlineApiJson))
              .invokeVirtual(ctx.methodIdx(M_STR_GETBYTES), [1])
              .moveResultObject(1)
              .newInstance(2, ctx.typeIdx(T_BYTE_ARRAY_IS))
              .invokeDirect(ctx.methodIdx(M_BAIS_INIT), [2, 1])
              .newInstance(0, ctx.typeIdx(T_WEB_RES_RESP))
              .constString(1, ctx.strIdx('application/json'))
              .constString(3, ctx.strIdx('UTF-8'))
              .invokeDirect(ctx.methodIdx(M_WRR_INIT), [0, 1, 3, 2])
              .returnObject(0)
              .label('load_asset')
              .constString(1, ctx.strIdx('www'))
              .invokeVirtual(ctx.methodIdx(M_STR_CONCAT), [1, 0])
              .moveResultObject(1) // v1 = "www" + path
              .invokeDirect(ctx.methodIdx(M_MY_WVC_TRYOPEN), [5, 1])
              .moveResultObject(2) // v2 = InputStream
              .ifNez(2, 'build_resp')
              // Fallback to www/index.html for SPA routes
              .constString(0, ctx.strIdx('/index.html'))
              .constString(1, ctx.strIdx('www/index.html'))
              .invokeDirect(ctx.methodIdx(M_MY_WVC_TRYOPEN), [5, 1])
              .moveResultObject(2)
              .ifEqz(2, 'call_super')
              .label('build_resp')
              .invokeDirect(ctx.methodIdx(M_MY_WVC_GUESSMIME), [5, 0])
              .moveResultObject(1) // v1 = mime
              .constString(3, ctx.strIdx('UTF-8'))
              .newInstance(4, ctx.typeIdx(T_WEB_RES_RESP))
              .invokeDirect(ctx.methodIdx(M_WRR_INIT), [4, 1, 3, 2])
              .returnObject(4)
              .label('call_super')
              .invokeSuper(ctx.methodIdx(M_BASE_WVC_INTERCEPT), [5, 6, 7])
              .moveResultObject(0)
              .returnObject(0)
              .finish(),
        },
        {
          spec: M_MY_WVC_FINISHED,
          accessFlags: ACC_PUBLIC,
          registersSize: 5,
          insSize: 3, // v2 = this, v3 = view, v4 = url
          outsSize: 3,
          buildCode: (ctx) =>
            new MethodAsm()
              .invokeSuper(ctx.methodIdx(M_BASE_WVC_FINISHED), [2, 3, 4])
              .constString(0, ctx.strIdx(nativeConfigScript))
              .const4(1, 0)
              .invokeVirtual(ctx.methodIdx(M_WV_EVALJS), [3, 0, 1])
              .returnVoid()
              .finish(),
        },
      ],
    },
    {
      descriptor: T_WEBCHROME_CLIENT,
      superDescriptor: T_BASE_WC_CLIENT,
      accessFlags: ACC_PUBLIC,
      instanceFields: [],
      directMethods: [
        {
          spec: M_MY_WCC_INIT,
          accessFlags: ACC_PUBLIC | ACC_CONSTRUCTOR,
          registersSize: 1,
          insSize: 1,
          outsSize: 1,
          buildCode: (ctx) =>
            new MethodAsm()
              .invokeDirect(ctx.methodIdx(M_BASE_WCC_INIT), [0])
              .returnVoid()
              .finish(),
        },
      ],
      virtualMethods: [
        {
          spec: M_MY_WCC_PERM,
          accessFlags: ACC_PUBLIC,
          registersSize: 3,
          insSize: 2, // v1 = this, v2 = PermissionRequest
          outsSize: 2,
          buildCode: (ctx) =>
            new MethodAsm()
              .invokeVirtual(ctx.methodIdx(M_PERM_GETRES), [2])
              .moveResultObject(0)
              .invokeVirtual(ctx.methodIdx(M_PERM_GRANT), [2, 0])
              .returnVoid()
              .finish(),
        },
        {
          spec: M_MY_WCC_GEO,
          accessFlags: ACC_PUBLIC,
          registersSize: 5,
          insSize: 3, // v2 = this, v3 = origin, v4 = callback
          outsSize: 4,
          buildCode: (ctx) =>
            new MethodAsm()
              .const4(0, 1)
              .const4(1, 0)
              .invokeInterface(ctx.methodIdx(M_GEO_INVOKE), [4, 3, 0, 1])
              .returnVoid()
              .finish(),
        },
      ],
    },
    {
      descriptor: T_MAIN_ACTIVITY,
      superDescriptor: T_ACTIVITY,
      accessFlags: ACC_PUBLIC,
      instanceFields: [{ spec: F_MAIN_WEBVIEW, accessFlags: ACC_PRIVATE }],
      directMethods: [
        {
          spec: M_MAIN_INIT,
          accessFlags: ACC_PUBLIC | ACC_CONSTRUCTOR,
          registersSize: 1,
          insSize: 1,
          outsSize: 1,
          buildCode: (ctx) =>
            new MethodAsm()
              .invokeDirect(ctx.methodIdx(M_ACTIVITY_INIT), [0])
              .returnVoid()
              .finish(),
        },
      ],
      virtualMethods: [
        {
          spec: M_MAIN_ONCREATE,
          accessFlags: ACC_PROTECTED,
          registersSize: 7,
          insSize: 2, // v5 = this, v6 = Bundle
          outsSize: 3,
          buildCode: (ctx) => {
            const asm = new MethodAsm()
              .invokeSuper(ctx.methodIdx(M_ACTIVITY_ONCREATE), [5, 6])
              .const4(0, 1) // Window.FEATURE_NO_TITLE
              .invokeVirtual(ctx.methodIdx(M_ACTIVITY_REQWINDOWFEAT), [5, 0])
              .moveResult(0)
              .invokeVirtual(ctx.methodIdx(M_ACTIVITY_GETWINDOW), [5])
              .moveResultObject(0)
              .ifEqz(0, 'after_window')
              .const32(1, 0xff06090f) // #06090F dark background
              .invokeVirtual(ctx.methodIdx(M_WIN_SETSTATUSBAR), [0, 1])
              .invokeVirtual(ctx.methodIdx(M_WIN_SETNAVBAR), [0, 1])
              .label('after_window')
              .const4(0, runtimePermissions.length)
              .newArray(0, 0, ctx.typeIdx(T_STRING_ARR));

            runtimePermissions.forEach((perm, idx) => {
              asm
                .constString(1, ctx.strIdx(perm))
                .const4(2, idx)
                .aputObject(1, 0, 2);
            });

            return asm
              .const16(1, 1001)
              .invokeVirtual(ctx.methodIdx(M_ACTIVITY_REQPERMS), [5, 0, 1])
              .newInstance(0, ctx.typeIdx(T_WEBVIEW))
              .invokeDirect(ctx.methodIdx(M_WV_INIT), [0, 5])
              .const32(1, 0xff06090f)
              .invokeVirtual(ctx.methodIdx(M_VIEW_SETBG), [0, 1])
              .iputObject(0, 5, ctx.fieldIdx(F_MAIN_WEBVIEW))
              .invokeVirtual(ctx.methodIdx(M_WV_GETSETTINGS), [0])
              .moveResultObject(1)
              .const4(2, 1)
              .const4(3, 0)
              .invokeVirtual(ctx.methodIdx(M_WS_JS), [1, 2])
              .invokeVirtual(ctx.methodIdx(M_WS_DOM), [1, 2])
              .invokeVirtual(ctx.methodIdx(M_WS_DB), [1, 2])
              .invokeVirtual(ctx.methodIdx(M_WS_MEDIA), [1, 3])
              .invokeVirtual(ctx.methodIdx(M_WS_WIN), [1, 2])
              .invokeVirtual(ctx.methodIdx(M_WS_FILE), [1, 2])
              .invokeVirtual(ctx.methodIdx(M_WS_CONTENT), [1, 2])
              .invokeVirtual(ctx.methodIdx(M_WS_VIEWPORT), [1, 2])
              .invokeVirtual(ctx.methodIdx(M_WS_OVERVIEW), [1, 2])
              .const4(4, 2)
              .invokeVirtual(ctx.methodIdx(M_WS_MIXED), [1, 4])
              .invokeVirtual(ctx.methodIdx(M_CONTEXT_GETASSETS), [5])
              .moveResultObject(2)
              .newInstance(1, ctx.typeIdx(T_WEBVIEW_CLIENT))
              .invokeDirect(ctx.methodIdx(M_MY_WVC_INIT), [1, 2])
              .invokeVirtual(ctx.methodIdx(M_WV_SETWVC), [0, 1])
              .newInstance(1, ctx.typeIdx(T_WEBCHROME_CLIENT))
              .invokeDirect(ctx.methodIdx(M_MY_WCC_INIT), [1])
              .invokeVirtual(ctx.methodIdx(M_WV_SETWCC), [0, 1])
              .invokeVirtual(ctx.methodIdx(M_ACTIVITY_SETCONTENT), [5, 0])
              .constString(1, ctx.strIdx(localAppEntryUrl))
              .invokeVirtual(ctx.methodIdx(M_WV_LOADURL), [0, 1])
              .returnVoid()
              .finish();
          },
        },
        {
          spec: M_MAIN_ONBACK,
          accessFlags: ACC_PUBLIC,
          registersSize: 3,
          insSize: 1, // v2 = this
          outsSize: 1,
          buildCode: (ctx) =>
            new MethodAsm()
              .igetObject(0, 2, ctx.fieldIdx(F_MAIN_WEBVIEW))
              .ifEqz(0, 'call_super')
              .invokeVirtual(ctx.methodIdx(M_WV_CANGOBACK), [0])
              .moveResult(1)
              .ifEqz(1, 'call_super')
              .invokeVirtual(ctx.methodIdx(M_WV_GOBACK), [0])
              .returnVoid()
              .label('call_super')
              .invokeSuper(ctx.methodIdx(M_ACTIVITY_ONBACK), [2])
              .returnVoid()
              .finish(),
        },
      ],
    },
  ];

  const allFieldSpecs = [F_MAIN_WEBVIEW, F_WVC_ASSETS];
  const allMethodSpecs = [
    M_ACTIVITY_INIT,
    M_ACTIVITY_ONCREATE,
    M_ACTIVITY_ONBACK,
    M_ACTIVITY_SETCONTENT,
    M_ACTIVITY_REQWINDOWFEAT,
    M_ACTIVITY_GETWINDOW,
    M_ACTIVITY_REQPERMS,
    M_CONTEXT_GETASSETS,
    M_WIN_SETSTATUSBAR,
    M_WIN_SETNAVBAR,
    M_ASSET_OPEN,
    M_URI_GETHOST,
    M_URI_GETPATH,
    M_REQ_GETURL,
    M_STR_EQUALS,
    M_STR_STARTSWITH,
    M_STR_ENDSWITH,
    M_STR_CONCAT,
    M_STR_GETBYTES,
    M_BAIS_INIT,
    M_WRR_INIT,
    M_VIEW_SETBG,
    M_WV_INIT,
    M_WV_GETSETTINGS,
    M_WV_SETWVC,
    M_WV_SETWCC,
    M_WV_LOADURL,
    M_WV_CANGOBACK,
    M_WV_GOBACK,
    M_WV_EVALJS,
    M_WS_JS,
    M_WS_DOM,
    M_WS_DB,
    M_WS_MEDIA,
    M_WS_WIN,
    M_WS_FILE,
    M_WS_CONTENT,
    M_WS_MIXED,
    M_WS_VIEWPORT,
    M_WS_OVERVIEW,
    M_BASE_WVC_INIT,
    M_BASE_WVC_INTERCEPT,
    M_BASE_WVC_FINISHED,
    M_BASE_WCC_INIT,
    M_PERM_GETRES,
    M_PERM_GRANT,
    M_GEO_INVOKE,
    M_MY_WVC_INIT,
    M_MY_WVC_TRYOPEN,
    M_MY_WVC_GUESSMIME,
    M_MY_WVC_OVERRIDE_STR,
    M_MY_WVC_OVERRIDE_REQ,
    M_MY_WVC_INTERCEPT,
    M_MY_WVC_FINISHED,
    M_MY_WCC_INIT,
    M_MY_WCC_PERM,
    M_MY_WCC_GEO,
    M_MAIN_INIT,
    M_MAIN_ONCREATE,
    M_MAIN_ONBACK,
  ];

  // Collect strings, types, protos
  const stringSet = new Set<string>(extraStrings);
  const typeSet = new Set<string>();
  const protoKey = (ret: string, params: string[]) => `${ret}|${params.join(',')}`;
  const protoMap = new Map<string, { ret: string; params: string[]; shorty: string }>();

  const registerType = (desc: string) => {
    typeSet.add(desc);
    stringSet.add(desc);
  };
  const registerProto = (ret: string, params: string[]) => {
    registerType(ret);
    params.forEach(registerType);
    const shorty = shortyTypeChar(ret) + params.map(shortyTypeChar).join('');
    stringSet.add(shorty);
    protoMap.set(protoKey(ret, params), { ret, params, shorty });
  };

  for (const c of classes) {
    registerType(c.descriptor);
    registerType(c.superDescriptor);
  }
  for (const f of allFieldSpecs) {
    registerType(f.cls);
    registerType(f.type);
    stringSet.add(f.name);
  }
  for (const m of allMethodSpecs) {
    registerType(m.cls);
    stringSet.add(m.name);
    registerProto(m.ret, m.params);
  }
  registerType(T_STRING_ARR);

  // 1. Sorted string_ids
  const sortedStrings = Array.from(stringSet).sort(compareUtf16);
  const strIdxMap = new Map<string, number>();
  sortedStrings.forEach((s, i) => strIdxMap.set(s, i));
  const strIdx = (s: string) => {
    const idx = strIdxMap.get(s);
    if (idx === undefined) throw new Error(`Missing DEX string: ${s}`);
    return idx;
  };

  // 2. Sorted type_ids
  const sortedTypes = Array.from(typeSet).sort((a, b) => strIdx(a) - strIdx(b));
  const typeIdxMap = new Map<string, number>();
  sortedTypes.forEach((t, i) => typeIdxMap.set(t, i));
  const typeIdx = (desc: string) => {
    const idx = typeIdxMap.get(desc);
    if (idx === undefined) throw new Error(`Missing DEX type: ${desc}`);
    return idx;
  };

  // 3. Sorted proto_ids
  const sortedProtos = Array.from(protoMap.values()).sort((a, b) => {
    const rDiff = typeIdx(a.ret) - typeIdx(b.ret);
    if (rDiff !== 0) return rDiff;
    const minLen = Math.min(a.params.length, b.params.length);
    for (let i = 0; i < minLen; i++) {
      const pDiff = typeIdx(a.params[i]) - typeIdx(b.params[i]);
      if (pDiff !== 0) return pDiff;
    }
    return a.params.length - b.params.length;
  });
  const protoIdxMap = new Map<string, number>();
  sortedProtos.forEach((p, i) => protoIdxMap.set(protoKey(p.ret, p.params), i));
  const protoIdx = (ret: string, params: string[]) =>
    protoIdxMap.get(protoKey(ret, params))!;

  // 4. Sorted field_ids
  const sortedFields = [...allFieldSpecs].sort((a, b) => {
    const c = typeIdx(a.cls) - typeIdx(b.cls);
    if (c !== 0) return c;
    const n = strIdx(a.name) - strIdx(b.name);
    if (n !== 0) return n;
    return typeIdx(a.type) - typeIdx(b.type);
  });
  const fieldKey = (f: FieldSpec) => `${f.cls}->${f.name}:${f.type}`;
  const fieldIdxMap = new Map<string, number>();
  sortedFields.forEach((f, i) => fieldIdxMap.set(fieldKey(f), i));
  const fieldIdx = (f: FieldSpec) => fieldIdxMap.get(fieldKey(f))!;

  // 5. Sorted method_ids
  const sortedMethods = [...allMethodSpecs].sort((a, b) => {
    const c = typeIdx(a.cls) - typeIdx(b.cls);
    if (c !== 0) return c;
    const n = strIdx(a.name) - strIdx(b.name);
    if (n !== 0) return n;
    return protoIdx(a.ret, a.params) - protoIdx(b.ret, b.params);
  });
  const methodKey = (m: MethodSpec) => `${m.cls}->${m.name}(${m.params.join(',')})${m.ret}`;
  const methodIdxMap = new Map<string, number>();
  sortedMethods.forEach((m, i) => methodIdxMap.set(methodKey(m), i));
  const methodIdx = (m: MethodSpec) => methodIdxMap.get(methodKey(m))!;

  const lookup: DexLookup = { strIdx, typeIdx, fieldIdx, methodIdx };

  const sortedClasses = [...classes].sort(
    (a, b) => typeIdx(a.descriptor) - typeIdx(b.descriptor)
  );

  // Header & table offsets
  const headerSize = 0x70;
  const stringIdsOff = headerSize;
  const typeIdsOff = stringIdsOff + sortedStrings.length * 4;
  const protoIdsOff = typeIdsOff + sortedTypes.length * 4;
  const fieldIdsOff = protoIdsOff + sortedProtos.length * 12;
  const methodIdsOff = fieldIdsOff + sortedFields.length * 8;
  const classDefsOff = methodIdsOff + sortedMethods.length * 8;
  const dataOff = classDefsOff + sortedClasses.length * 32;

  const dataChunks: Buffer[] = [];
  let cursor = dataOff;
  const align4 = () => {
    const pad = (4 - (cursor % 4)) % 4;
    if (pad > 0) {
      dataChunks.push(Buffer.alloc(pad));
      cursor += pad;
    }
  };

  // A) type_lists
  const typeListOffsets = new Map<string, number>();
  let firstTypeListOff = 0;
  let typeListCount = 0;
  for (const p of sortedProtos) {
    if (p.params.length === 0) continue;
    const key = p.params.join(',');
    if (typeListOffsets.has(key)) continue;
    align4();
    if (firstTypeListOff === 0) firstTypeListOff = cursor;
    typeListOffsets.set(key, cursor);
    typeListCount++;
    const buf = Buffer.alloc(4 + p.params.length * 2);
    buf.writeUInt32LE(p.params.length, 0);
    p.params.forEach((paramDesc, idx) => {
      buf.writeUInt16LE(typeIdx(paramDesc), 4 + idx * 2);
    });
    dataChunks.push(buf);
    cursor += buf.length;
  }

  // B) code_items (supporting optional try_item + encoded_catch_handler_list)
  const codeOffsets = new Map<string, number>();
  let firstCodeItemOff = 0;
  let codeItemCount = 0;
  for (const c of sortedClasses) {
    for (const m of [...c.directMethods, ...c.virtualMethods]) {
      align4();
      if (firstCodeItemOff === 0) firstCodeItemOff = cursor;
      const built = m.buildCode(lookup);
      const insns = built.insns;
      const tries = built.tries;
      const needsPad = tries.length > 0 && insns.length % 2 === 1;

      const hdrAndInsns = Buffer.alloc(
        16 + insns.length * 2 + (needsPad ? 2 : 0)
      );
      hdrAndInsns.writeUInt16LE(m.registersSize, 0);
      hdrAndInsns.writeUInt16LE(m.insSize, 2);
      hdrAndInsns.writeUInt16LE(m.outsSize, 4);
      hdrAndInsns.writeUInt16LE(tries.length, 6);
      hdrAndInsns.writeUInt32LE(0, 8); // debug_info_off
      hdrAndInsns.writeUInt32LE(insns.length, 12);
      insns.forEach((word, idx) => {
        hdrAndInsns.writeUInt16LE(word & 0xffff, 16 + idx * 2);
      });

      let fullCodeBuf: Buffer = hdrAndInsns;
      if (tries.length > 0) {
        const handlerBytes: number[] = [];
        writeUleb128(handlerBytes, tries.length);
        const tryItemsBuf = Buffer.alloc(tries.length * 8);
        tries.forEach((t, idx) => {
          const handlerOff = handlerBytes.length;
          writeSleb128(handlerBytes, 0); // 0 typed catches -> catch-all only
          writeUleb128(handlerBytes, t.catchAllAddr);

          const off = idx * 8;
          tryItemsBuf.writeUInt32LE(t.startAddr, off);
          tryItemsBuf.writeUInt16LE(t.insnCount, off + 4);
          tryItemsBuf.writeUInt16LE(handlerOff, off + 6);
        });
        fullCodeBuf = Buffer.concat([
          hdrAndInsns,
          tryItemsBuf,
          Buffer.from(handlerBytes),
        ]);
      }

      codeOffsets.set(methodKey(m.spec), cursor);
      codeItemCount++;
      dataChunks.push(fullCodeBuf);
      cursor += fullCodeBuf.length;
    }
  }

  // C) string_data_items
  const stringDataOffsets: number[] = [];
  const firstStringDataOff = cursor;
  for (const s of sortedStrings) {
    stringDataOffsets.push(cursor);
    const enc = encodeMutf8StringData(s);
    dataChunks.push(enc);
    cursor += enc.length;
  }

  // D) class_data_items
  const classDataOffsets: number[] = [];
  const firstClassDataOff = cursor;
  for (const c of sortedClasses) {
    classDataOffsets.push(cursor);
    const out: number[] = [];

    const instFields = [...c.instanceFields].sort(
      (a, b) => fieldIdx(a.spec) - fieldIdx(b.spec)
    );
    const dirMethods = [...c.directMethods].sort(
      (a, b) => methodIdx(a.spec) - methodIdx(b.spec)
    );
    const virtMethods = [...c.virtualMethods].sort(
      (a, b) => methodIdx(a.spec) - methodIdx(b.spec)
    );

    writeUleb128(out, 0);
    writeUleb128(out, instFields.length);
    writeUleb128(out, dirMethods.length);
    writeUleb128(out, virtMethods.length);

    let prevField = 0;
    for (const f of instFields) {
      const idx = fieldIdx(f.spec);
      writeUleb128(out, idx - prevField);
      prevField = idx;
      writeUleb128(out, f.accessFlags);
    }

    let prevDirect = 0;
    for (const m of dirMethods) {
      const idx = methodIdx(m.spec);
      writeUleb128(out, idx - prevDirect);
      prevDirect = idx;
      writeUleb128(out, m.accessFlags);
      writeUleb128(out, codeOffsets.get(methodKey(m.spec))!);
    }

    let prevVirtual = 0;
    for (const m of virtMethods) {
      const idx = methodIdx(m.spec);
      writeUleb128(out, idx - prevVirtual);
      prevVirtual = idx;
      writeUleb128(out, m.accessFlags);
      writeUleb128(out, codeOffsets.get(methodKey(m.spec))!);
    }

    const buf = Buffer.from(out);
    dataChunks.push(buf);
    cursor += buf.length;
  }

  // E) map_list
  align4();
  const mapOff = cursor;
  const mapItems: Array<{ type: number; count: number; offset: number }> = [
    { type: 0x0000, count: 1, offset: 0 },
    { type: 0x0001, count: sortedStrings.length, offset: stringIdsOff },
    { type: 0x0002, count: sortedTypes.length, offset: typeIdsOff },
    { type: 0x0003, count: sortedProtos.length, offset: protoIdsOff },
    { type: 0x0004, count: sortedFields.length, offset: fieldIdsOff },
    { type: 0x0005, count: sortedMethods.length, offset: methodIdsOff },
    { type: 0x0006, count: sortedClasses.length, offset: classDefsOff },
  ];
  if (typeListCount > 0) {
    mapItems.push({ type: 0x1001, count: typeListCount, offset: firstTypeListOff });
  }
  mapItems.push(
    { type: 0x2001, count: codeItemCount, offset: firstCodeItemOff },
    { type: 0x2002, count: sortedStrings.length, offset: firstStringDataOff },
    { type: 0x2000, count: sortedClasses.length, offset: firstClassDataOff },
    { type: 0x1000, count: 1, offset: mapOff }
  );

  const mapBuf = Buffer.alloc(4 + mapItems.length * 12);
  mapBuf.writeUInt32LE(mapItems.length, 0);
  mapItems.forEach((item, i) => {
    const off = 4 + i * 12;
    mapBuf.writeUInt16LE(item.type, off);
    mapBuf.writeUInt16LE(0, off + 2);
    mapBuf.writeUInt32LE(item.count, off + 4);
    mapBuf.writeUInt32LE(item.offset, off + 8);
  });
  dataChunks.push(mapBuf);
  cursor += mapBuf.length;

  const fileSize = cursor;
  const dataSize = fileSize - dataOff;

  const prefix = Buffer.alloc(dataOff);
  Buffer.from('dex\n035\0', 'ascii').copy(prefix, 0);
  prefix.writeUInt32LE(fileSize, 32);
  prefix.writeUInt32LE(headerSize, 36);
  prefix.writeUInt32LE(0x12345678, 40);
  prefix.writeUInt32LE(0, 44);
  prefix.writeUInt32LE(0, 48);
  prefix.writeUInt32LE(mapOff, 52);
  prefix.writeUInt32LE(sortedStrings.length, 56);
  prefix.writeUInt32LE(stringIdsOff, 60);
  prefix.writeUInt32LE(sortedTypes.length, 64);
  prefix.writeUInt32LE(typeIdsOff, 68);
  prefix.writeUInt32LE(sortedProtos.length, 72);
  prefix.writeUInt32LE(protoIdsOff, 76);
  prefix.writeUInt32LE(sortedFields.length, 80);
  prefix.writeUInt32LE(fieldIdsOff, 84);
  prefix.writeUInt32LE(sortedMethods.length, 88);
  prefix.writeUInt32LE(methodIdsOff, 92);
  prefix.writeUInt32LE(sortedClasses.length, 96);
  prefix.writeUInt32LE(classDefsOff, 100);
  prefix.writeUInt32LE(dataSize, 104);
  prefix.writeUInt32LE(dataOff, 108);

  stringDataOffsets.forEach((off, i) => {
    prefix.writeUInt32LE(off, stringIdsOff + i * 4);
  });

  sortedTypes.forEach((desc, i) => {
    prefix.writeUInt32LE(strIdx(desc), typeIdsOff + i * 4);
  });

  sortedProtos.forEach((p, i) => {
    const off = protoIdsOff + i * 12;
    prefix.writeUInt32LE(strIdx(p.shorty), off);
    prefix.writeUInt32LE(typeIdx(p.ret), off + 4);
    prefix.writeUInt32LE(
      p.params.length > 0 ? typeListOffsets.get(p.params.join(','))! : 0,
      off + 8
    );
  });

  sortedFields.forEach((f, i) => {
    const off = fieldIdsOff + i * 8;
    prefix.writeUInt16LE(typeIdx(f.cls), off);
    prefix.writeUInt16LE(typeIdx(f.type), off + 2);
    prefix.writeUInt32LE(strIdx(f.name), off + 4);
  });

  sortedMethods.forEach((m, i) => {
    const off = methodIdsOff + i * 8;
    prefix.writeUInt16LE(typeIdx(m.cls), off);
    prefix.writeUInt16LE(protoIdx(m.ret, m.params), off + 2);
    prefix.writeUInt32LE(strIdx(m.name), off + 4);
  });

  sortedClasses.forEach((c, i) => {
    const off = classDefsOff + i * 32;
    prefix.writeUInt32LE(typeIdx(c.descriptor), off);
    prefix.writeUInt32LE(c.accessFlags, off + 4);
    prefix.writeUInt32LE(typeIdx(c.superDescriptor), off + 8);
    prefix.writeUInt32LE(0, off + 12);
    prefix.writeUInt32LE(0xffffffff, off + 16);
    prefix.writeUInt32LE(0, off + 20);
    prefix.writeUInt32LE(classDataOffsets[i], off + 24);
    prefix.writeUInt32LE(0, off + 28);
  });

  const fullDex = Buffer.concat([prefix, ...dataChunks]);
  const sha1 = crypto.createHash('sha1').update(fullDex.subarray(32)).digest();
  sha1.copy(fullDex, 12);
  const chk = adler32(fullDex.subarray(12));
  fullDex.writeUInt32LE(chk, 8);

  return fullDex;
}
