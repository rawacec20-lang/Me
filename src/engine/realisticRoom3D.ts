import * as THREE from 'three';
import type {
  DefinedMapItem,
  FloorMaterialKind,
  FurnitureMaterialHint,
  WallOpeningDetail,
  WallSegment,
  WallTextureKind,
} from './types';

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap?: THREE.CanvasTexture;
}

/** Deterministic PRNG so procedural textures are crisp and reproducible across rebuilds. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeCanvas(size = 256): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.max(1, anisotropy);
  tex.needsUpdate = true;
  return tex;
}

function generateNeutralWallPbr(kind: WallTextureKind, anisotropy: number): PbrTextureSet {
  const size = 256;
  const [albedoC, aCtx] = makeCanvas(size);
  const [bumpC, bCtx] = makeCanvas(size);
  const rng = mulberry32(hashString(`wall-${kind}`));

  // Neutral near-white albedo base so tinting by real sampled wall.colorHex stays faithful!
  aCtx.fillStyle = '#f2f2f2';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  if (kind === 'brick') {
    const rows = 8;
    const cols = 4;
    const rowH = size / rows;
    const colW = size / cols;
    // Mortar lines
    aCtx.fillStyle = '#d4d4d4';
    aCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#282828';
    bCtx.fillRect(0, 0, size, size);

    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 0 ? 0 : colW * 0.5;
      for (let c = -1; c <= cols; c++) {
        const bx = c * colW + offset + 3;
        const by = r * rowH + 3;
        const bw = colW - 6;
        const bh = rowH - 6;
        const tone = 228 + Math.round((rng() - 0.5) * 38);
        aCtx.fillStyle = `rgb(${tone},${tone - Math.round(rng() * 6)},${tone - Math.round(rng() * 10)})`;
        aCtx.fillRect(bx, by, bw, bh);
        const bt = 175 + Math.round((rng() - 0.5) * 48);
        bCtx.fillStyle = `rgb(${bt},${bt},${bt})`;
        bCtx.fillRect(bx, by, bw, bh);
        for (let s = 0; s < 18; s++) {
          const sx = bx + rng() * bw;
          const sy = by + rng() * bh;
          const g = rng() > 0.5 ? 250 : 185;
          aCtx.fillStyle = `rgba(${g},${g},${g},0.22)`;
          aCtx.fillRect(sx, sy, 2 + rng() * 3, 2);
          bCtx.fillStyle = `rgba(${rng() > 0.5 ? 235 : 90},${rng() > 0.5 ? 235 : 90},${rng() > 0.5 ? 235 : 90},0.35)`;
          bCtx.fillRect(sx, sy, 2, 2);
        }
      }
    }
  } else if (kind === 'wood_panel') {
    const planks = 6;
    const pw = size / planks;
    for (let p = 0; p < planks; p++) {
      const px = p * pw;
      const base = 228 + Math.round((rng() - 0.5) * 28);
      aCtx.fillStyle = `rgb(${base},${base},${base})`;
      aCtx.fillRect(px, 0, pw, size);
      bCtx.fillStyle = `rgb(${155 + Math.round((rng() - 0.5) * 24)},${155},${155})`;
      bCtx.fillRect(px, 0, pw, size);
      for (let g = 0; g < 16; g++) {
        const gx = px + rng() * pw;
        aCtx.strokeStyle = `rgba(145,145,145,${0.12 + rng() * 0.16})`;
        aCtx.lineWidth = 1 + rng();
        aCtx.beginPath();
        aCtx.moveTo(gx, 0);
        aCtx.bezierCurveTo(gx + (rng() - 0.5) * 6, size * 0.35, gx + (rng() - 0.5) * 6, size * 0.7, gx, size);
        aCtx.stroke();
        bCtx.strokeStyle = `rgba(95,95,95,0.35)`;
        bCtx.beginPath();
        bCtx.moveTo(gx, 0);
        bCtx.lineTo(gx, size);
        bCtx.stroke();
      }
      aCtx.fillStyle = 'rgba(70,70,70,0.35)';
      aCtx.fillRect(px, 0, 2, size);
      bCtx.fillStyle = '#1d1d1d';
      bCtx.fillRect(px, 0, 3, size);
    }
  } else if (kind === 'tile') {
    const grid = 4;
    const cell = size / grid;
    aCtx.fillStyle = '#c8c8c8';
    aCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#252525';
    bCtx.fillRect(0, 0, size, size);
    for (let y = 0; y < grid; y++) {
      for (let x = 0; x < grid; x++) {
        const t = 238 + Math.round((rng() - 0.5) * 18);
        aCtx.fillStyle = `rgb(${t},${t},${t})`;
        aCtx.fillRect(x * cell + 3, y * cell + 3, cell - 6, cell - 6);
        bCtx.fillStyle = '#d8d8d8';
        bCtx.fillRect(x * cell + 3, y * cell + 3, cell - 6, cell - 6);
        // Subtle ceramic bevel highlight
        aCtx.strokeStyle = 'rgba(255,255,255,0.45)';
        aCtx.lineWidth = 1.5;
        aCtx.strokeRect(x * cell + 4, y * cell + 4, cell - 8, cell - 8);
      }
    }
  } else if (kind === 'concrete') {
    // Poured architectural concrete formwork panels + subtle pitting
    for (let i = 0; i < 2400; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const s = 1 + rng() * 5;
      const lum = 205 + Math.round((rng() - 0.5) * 55);
      aCtx.fillStyle = `rgba(${lum},${lum},${lum},0.18)`;
      aCtx.fillRect(x, y, s, s);
      const bl = 90 + Math.round(rng() * 110);
      bCtx.fillStyle = `rgba(${bl},${bl},${bl},0.32)`;
      bCtx.fillRect(x, y, s * 0.8, s * 0.8);
    }
    aCtx.strokeStyle = 'rgba(90,90,90,0.28)';
    aCtx.lineWidth = 2;
    aCtx.strokeRect(1, 1, size - 2, size / 2 - 2);
    aCtx.strokeRect(1, size / 2 + 1, size - 2, size / 2 - 2);
    bCtx.strokeStyle = '#383838';
    bCtx.lineWidth = 3;
    bCtx.strokeRect(1, 1, size - 2, size / 2 - 2);
    bCtx.strokeRect(1, size / 2 + 1, size - 2, size / 2 - 2);
    // Subtle tie holes
    for (const [hx, hy] of [[32, 32], [size - 32, 32], [32, size - 32], [size - 32, size - 32]]) {
      aCtx.fillStyle = 'rgba(80,80,80,0.45)';
      aCtx.beginPath();
      aCtx.arc(hx, hy, 4, 0, Math.PI * 2);
      aCtx.fill();
      bCtx.fillStyle = '#181818';
      bCtx.beginPath();
      bCtx.arc(hx, hy, 4.5, 0, Math.PI * 2);
      bCtx.fill();
    }
  } else {
    // Rich plaster / paint_matte subtle trowel clouds & micro stipple
    const blobs = kind === 'paint_matte' ? 180 : 320;
    for (let i = 0; i < blobs; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const r = 8 + rng() * 24;
      const lum = rng() > 0.5 ? 255 : 210;
      const grad = aCtx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `rgba(${lum},${lum},${lum},${kind === 'paint_matte' ? 0.08 : 0.14})`);
      grad.addColorStop(1, `rgba(${lum},${lum},${lum},0)`);
      aCtx.fillStyle = grad;
      aCtx.fillRect(x - r, y - r, r * 2, r * 2);

      const bVal = rng() > 0.5 ? 190 : 95;
      const bGrad = bCtx.createRadialGradient(x, y, 0, x, y, r * 0.7);
      bGrad.addColorStop(0, `rgba(${bVal},${bVal},${bVal},${kind === 'paint_matte' ? 0.18 : 0.34})`);
      bGrad.addColorStop(1, 'rgba(128,128,128,0)');
      bCtx.fillStyle = bGrad;
      bCtx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 1600; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const g = rng() > 0.5 ? 255 : 190;
      aCtx.fillStyle = `rgba(${g},${g},${g},0.16)`;
      aCtx.fillRect(x, y, 1.5, 1.5);
      bCtx.fillStyle = `rgba(${rng() > 0.5 ? 210 : 75},${rng() > 0.5 ? 210 : 75},${rng() > 0.5 ? 210 : 75},0.35)`;
      bCtx.fillRect(x, y, 1.5, 1.5);
    }
  }

  return {
    map: finalizeTexture(albedoC, true, anisotropy),
    bumpMap: finalizeTexture(bumpC, false, anisotropy),
  };
}

function generateNeutralFloorPbr(kind: FloorMaterialKind, anisotropy: number): PbrTextureSet {
  const size = 512;
  const [albedoC, aCtx] = makeCanvas(size);
  const [bumpC, bCtx] = makeCanvas(size);
  const rng = mulberry32(hashString(`floor-${kind}`));

  aCtx.fillStyle = '#efefef';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, size, size);

  if (kind === 'wood') {
    const planks = 8;
    const ph = size / planks;
    for (let r = 0; r < planks; r++) {
      const py = r * ph;
      const stagger = (r % 2) * (size * 0.45);
      for (const seg of [-size * 0.5, 0, size * 0.5]) {
        const px = seg + stagger;
        const tone = 216 + Math.round((rng() - 0.5) * 44);
        aCtx.fillStyle = `rgb(${tone},${tone - 4},${tone - 10})`;
        aCtx.fillRect(px, py + 1.5, size * 0.5 - 2, ph - 3);
        const bt = 158 + Math.round((rng() - 0.5) * 28);
        bCtx.fillStyle = `rgb(${bt},${bt},${bt})`;
        bCtx.fillRect(px, py + 1.5, size * 0.5 - 2, ph - 3);
      }
      // Realistic wood grain streaks
      for (let g = 0; g < 22; g++) {
        const gy = py + rng() * ph;
        aCtx.strokeStyle = `rgba(110,95,80,${0.12 + rng() * 0.16})`;
        aCtx.lineWidth = 1 + rng() * 1.4;
        aCtx.beginPath();
        aCtx.moveTo(0, gy);
        aCtx.bezierCurveTo(size * 0.3, gy + (rng() - 0.5) * 8, size * 0.7, gy + (rng() - 0.5) * 8, size, gy);
        aCtx.stroke();
        bCtx.strokeStyle = 'rgba(70,70,70,0.3)';
        bCtx.beginPath();
        bCtx.moveTo(0, gy);
        bCtx.lineTo(size, gy);
        bCtx.stroke();
      }
      // Horizontal plank seam
      aCtx.fillStyle = 'rgba(55,45,35,0.42)';
      aCtx.fillRect(0, py, size, 2.5);
      bCtx.fillStyle = '#181818';
      bCtx.fillRect(0, py, size, 3);
    }
  } else if (kind === 'marble') {
    aCtx.fillStyle = '#f5f5f5';
    aCtx.fillRect(0, 0, size, size);
    for (let v = 0; v < 26; v++) {
      let x = rng() * size;
      let y = rng() * size;
      aCtx.strokeStyle = `rgba(120,130,145,${0.12 + rng() * 0.2})`;
      aCtx.lineWidth = 1 + rng() * 4;
      aCtx.beginPath();
      aCtx.moveTo(x, y);
      for (let s = 0; s < 8; s++) {
        x += (rng() - 0.25) * 80;
        y += (rng() - 0.5) * 55;
        aCtx.lineTo(x, y);
      }
      aCtx.stroke();
    }
    // Subtle large slab joints
    aCtx.strokeStyle = 'rgba(130,130,130,0.28)';
    aCtx.lineWidth = 3;
    aCtx.strokeRect(0, 0, size / 2, size / 2);
    aCtx.strokeRect(size / 2, size / 2, size / 2, size / 2);
    bCtx.strokeStyle = '#3c3c3c';
    bCtx.lineWidth = 4;
    bCtx.strokeRect(0, 0, size / 2, size / 2);
    bCtx.strokeRect(size / 2, size / 2, size / 2, size / 2);
  } else if (kind === 'carpet') {
    for (let y = 0; y < size; y += 4) {
      for (let x = 0; x < size; x += 4) {
        const alt = (x + y) % 8 === 0 ? 12 : -12;
        const v = Math.max(150, Math.min(255, 224 + alt + Math.round((rng() - 0.5) * 26)));
        aCtx.fillStyle = `rgb(${v},${v},${v})`;
        aCtx.fillRect(x, y, 4, 4);
        const bv = Math.max(40, Math.min(220, 128 + alt * 2 + Math.round((rng() - 0.5) * 60)));
        bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
        bCtx.fillRect(x, y, 4, 4);
      }
    }
  } else if (kind === 'concrete') {
    for (let i = 0; i < 4200; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const lum = 196 + Math.round((rng() - 0.5) * 56);
      aCtx.fillStyle = `rgba(${lum},${lum},${lum},0.22)`;
      aCtx.fillRect(x, y, 2 + rng() * 5, 2 + rng() * 5);
      const bl = 80 + Math.round(rng() * 120);
      bCtx.fillStyle = `rgba(${bl},${bl},${bl},0.35)`;
      bCtx.fillRect(x, y, 2 + rng() * 3, 2 + rng() * 3);
    }
  } else {
    // Architectural ceramic tile grid with realistic grout lines
    const grid = 4;
    const cell = size / grid;
    aCtx.fillStyle = '#c0c0c0';
    aCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#202020';
    bCtx.fillRect(0, 0, size, size);
    for (let r = 0; r < grid; r++) {
      for (let c = 0; c < grid; c++) {
        const tx = c * cell + 5;
        const ty = r * cell + 5;
        const ts = cell - 10;
        const tone = 232 + Math.round((rng() - 0.5) * 24);
        aCtx.fillStyle = `rgb(${tone},${tone},${tone})`;
        aCtx.fillRect(tx, ty, ts, ts);
        bCtx.fillStyle = '#dcdcdc';
        bCtx.fillRect(tx, ty, ts, ts);
        for (let s = 0; s < 35; s++) {
          const sx = tx + rng() * ts;
          const sy = ty + rng() * ts;
          aCtx.fillStyle = `rgba(${rng() > 0.5 ? 255 : 200},${rng() > 0.5 ? 255 : 200},${rng() > 0.5 ? 255 : 200},0.16)`;
          aCtx.fillRect(sx, sy, 3 + rng() * 8, 2 + rng() * 6);
        }
      }
    }
  }

  return {
    map: finalizeTexture(albedoC, true, anisotropy),
    bumpMap: finalizeTexture(bumpC, false, anisotropy),
  };
}

function generateFabricPbr(anisotropy: number): PbrTextureSet {
  const size = 256;
  const [albedoC, aCtx] = makeCanvas(size);
  const [bumpC, bCtx] = makeCanvas(size);
  const rng = mulberry32(4211);
  aCtx.fillStyle = '#ebebeb';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  for (let i = 0; i < size; i += 4) {
    aCtx.fillStyle = i % 8 === 0 ? 'rgba(255,255,255,0.22)' : 'rgba(130,130,130,0.16)';
    aCtx.fillRect(0, i, size, 2);
    aCtx.fillRect(i, 0, 2, size);
    bCtx.fillStyle = i % 8 === 0 ? 'rgba(215,215,215,0.45)' : 'rgba(65,65,65,0.45)';
    bCtx.fillRect(0, i, size, 2);
    bCtx.fillRect(i, 0, 2, size);
  }
  for (let n = 0; n < 700; n++) {
    const x = rng() * size;
    const y = rng() * size;
    aCtx.fillStyle = `rgba(${rng() > 0.5 ? 255 : 185},${rng() > 0.5 ? 255 : 185},${rng() > 0.5 ? 255 : 185},0.16)`;
    aCtx.fillRect(x, y, 2, 2);
  }
  return {
    map: finalizeTexture(albedoC, true, anisotropy, 2, 2),
    bumpMap: finalizeTexture(bumpC, false, anisotropy, 2, 2),
  };
}

function generateRugTexture(primaryHex: string, secondaryHex: string, anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  ctx.fillStyle = primaryHex;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = secondaryHex;
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 14, size - 28, size - 28);
  ctx.lineWidth = 3;
  ctx.strokeRect(28, 28, size - 56, size - 56);
  // Woven geometric diamond motif
  ctx.fillStyle = secondaryHex;
  ctx.globalAlpha = 0.45;
  for (let gx = 64; gx <= size - 64; gx += 64) {
    for (let gy = 64; gy <= size - 64; gy += 64) {
      ctx.beginPath();
      ctx.moveTo(gx, gy - 20);
      ctx.lineTo(gx + 20, gy);
      ctx.lineTo(gx, gy + 20);
      ctx.lineTo(gx - 20, gy);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.globalAlpha = 0.18;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  for (let i = 0; i < size; i += 4) {
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return finalizeTexture(canvas, true, anisotropy, 1, 1);
}

/**
 * Generates crisp, painterly procedural artwork textures for framed wall paintings (cuadros).
 * Returns both albedo canvas texture and impasto canvas-weave bump map for real 3D relief!
 */
function createPaintingArtwork(
  styleHint: string | undefined,
  accentHex: string | undefined,
  seedKey: string,
  anisotropy: number
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size);
  const [bumpC, bCtx] = makeCanvas(size);
  const rng = mulberry32(hashString(`${seedKey}-${styleHint ?? ''}-${accentHex ?? ''}`));
  const accent = accentHex && /^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#3b82f6';
  const style = (styleHint ?? '').toLowerCase();

  // Warm canvas base
  const isLandscape = /land|paisaj|monta|playa|mar|sky|cielo/.test(style) || (!style && rng() > 0.65);
  const isBotanical = /botan|plant|hoja|flor|leaf|natur/.test(style);
  const isMinimal = /minim|arc|linea|geom/.test(style);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  // Linen weave relief
  for (let i = 0; i < size; i += 3) {
    bCtx.fillStyle = i % 6 === 0 ? 'rgba(180,180,180,0.45)' : 'rgba(90,90,90,0.35)';
    bCtx.fillRect(0, i, size, 1);
    bCtx.fillRect(i, 0, 1, size);
  }

  if (isLandscape) {
    const sky = ctx.createLinearGradient(0, 0, 0, size * 0.62);
    sky.addColorStop(0, '#1e3a5f');
    sky.addColorStop(0.55, accent);
    sky.addColorStop(1, '#f4d3b0');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, size, size * 0.65);
    // Sun disc
    ctx.fillStyle = '#fff5db';
    ctx.beginPath();
    ctx.arc(size * 0.72, size * 0.36, 26, 0, Math.PI * 2);
    ctx.fill();
    bCtx.fillStyle = '#cfcfcf';
    bCtx.beginPath();
    bCtx.arc(size * 0.72, size * 0.36, 27, 0, Math.PI * 2);
    bCtx.fill();
    // Layered mountain ridges
    const ridges = ['#475569', '#334155', '#1e293b'];
    ridges.forEach((col, ri) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(0, size);
      const baseY = size * (0.52 + ri * 0.11);
      for (let x = 0; x <= size; x += 24) {
        const y = baseY + Math.sin(x * 0.025 + ri * 2.1) * (24 - ri * 5) + (rng() - 0.5) * 14;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(size, size);
      ctx.closePath();
      ctx.fill();
      bCtx.fillStyle = ri === 2 ? '#e0e0e0' : '#b2b2b2';
      bCtx.fillRect(0, baseY, size, size - baseY);
    });
  } else if (isBotanical) {
    ctx.fillStyle = '#f4efe6';
    ctx.fillRect(0, 0, size, size);
    // Soft organic circle backdrop
    ctx.fillStyle = accent;
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.48, 86, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    // Terracotta arch stem
    ctx.strokeStyle = '#365314';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(size * 0.42, size * 0.92);
    ctx.quadraticCurveTo(size * 0.56, size * 0.5, size * 0.48, size * 0.14);
    ctx.stroke();
    // Layered botanical leaves
    const leafColors = ['#3f6212', '#4d7c0f', '#166534', accent];
    for (let i = 0; i < 8; i++) {
      const t = i / 7;
      const lx = size * (0.44 + Math.sin(t * 2.6) * 0.06);
      const ly = size * (0.2 + t * 0.58);
      const side = i % 2 === 0 ? 1 : -1;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(side * (0.55 + rng() * 0.4));
      ctx.fillStyle = leafColors[i % leafColors.length];
      ctx.beginPath();
      ctx.ellipse(side * 34, 0, 34, 14, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      bCtx.fillStyle = '#d4d4d4';
      bCtx.beginPath();
      bCtx.ellipse(lx + side * 26, ly, 24, 10, 0, 0, Math.PI * 2);
      bCtx.fill();
    }
  } else if (isMinimal) {
    ctx.fillStyle = '#ece5d8';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.72, 92, Math.PI, 0, false);
    ctx.fill();
    ctx.fillStyle = '#1f2937';
    ctx.beginPath();
    ctx.arc(size * 0.62, size * 0.36, 36, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#92400e';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(size * 0.36, size * 0.48, 52, 0.2, Math.PI * 1.1);
    ctx.stroke();
  } else {
    // Rich impasto abstract brushstrokes with real bump relief
    ctx.fillStyle = '#f1ece4';
    ctx.fillRect(0, 0, size, size);
    const palette = [accent, '#1e293b', '#d97706', '#e2c799', '#334155', '#f8fafc'];
    for (let i = 0; i < 42; i++) {
      const x = rng() * size;
      const y = rng() * size;
      const w = 36 + rng() * 96;
      const h = 14 + rng() * 44;
      const rot = (rng() - 0.5) * 1.4;
      const col = palette[Math.floor(rng() * palette.length)];
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.68 + rng() * 0.3;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();

      bCtx.save();
      bCtx.translate(x, y);
      bCtx.rotate(rot);
      const bv = 145 + Math.round(rng() * 100);
      bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bCtx.fillRect(-w * 0.46, -h * 0.46, w * 0.92, h * 0.92);
      bCtx.restore();
    }
    ctx.globalAlpha = 1;
  }

  return {
    map: finalizeTexture(canvas, true, anisotropy, 1, 1),
    bumpMap: finalizeTexture(bumpC, false, anisotropy, 1, 1),
  };
}

export class RealisticTextureBank {
  private readonly anisotropy: number;
  private readonly walls = new Map<WallTextureKind, PbrTextureSet>();
  private readonly floors = new Map<FloorMaterialKind, PbrTextureSet>();
  private fabricSet: PbrTextureSet | null = null;
  private readonly extraTextures: THREE.Texture[] = [];

  constructor(anisotropy: number) {
    this.anisotropy = Math.max(1, anisotropy);
  }

  getWallPbr(kind: WallTextureKind): PbrTextureSet {
    let set = this.walls.get(kind);
    if (!set) {
      set = generateNeutralWallPbr(kind, this.anisotropy);
      this.walls.set(kind, set);
    }
    return set;
  }

  getFloorPbr(kind: FloorMaterialKind): PbrTextureSet {
    let set = this.floors.get(kind);
    if (!set) {
      set = generateNeutralFloorPbr(kind, this.anisotropy);
      this.floors.set(kind, set);
    }
    return set;
  }

  getFabricPbr(): PbrTextureSet {
    if (!this.fabricSet) {
      this.fabricSet = generateFabricPbr(this.anisotropy);
    }
    return this.fabricSet;
  }

  registerTempTexture(tex: THREE.Texture): THREE.Texture {
    this.extraTextures.push(tex);
    return tex;
  }

  getAnisotropy(): number {
    return this.anisotropy;
  }

  dispose(): void {
    for (const set of this.walls.values()) {
      set.map.dispose();
      set.bumpMap.dispose();
      set.roughnessMap?.dispose();
    }
    this.walls.clear();
    for (const set of this.floors.values()) {
      set.map.dispose();
      set.bumpMap.dispose();
      set.roughnessMap?.dispose();
    }
    this.floors.clear();
    if (this.fabricSet) {
      this.fabricSet.map.dispose();
      this.fabricSet.bumpMap.dispose();
      this.fabricSet.roughnessMap?.dispose();
      this.fabricSet = null;
    }
    for (const t of this.extraTextures) t.dispose();
    this.extraTextures.length = 0;
  }
}

function resolveColor(hex: string | undefined, fallback: number): THREE.Color {
  if (hex && /^#[0-9a-fA-F]{6}$/.test(hex)) {
    return new THREE.Color(hex);
  }
  return new THREE.Color(fallback);
}

/**
 * Builds a PBR material for furniture parts combining real AI colors with procedural bump/albedo grain.
 */
function makeFurnitureMaterial(
  colorHex: string | undefined,
  fallbackHex: number,
  hint: FurnitureMaterialHint | undefined,
  bank: RealisticTextureBank,
  isSoftwareGl: boolean
): THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial {
  const col = resolveColor(colorHex, fallbackHex);
  const matHint = hint ?? 'wood';

  if (matHint === 'glass') {
    return new THREE.MeshPhysicalMaterial({
      color: col,
      roughness: 0.08,
      metalness: 0.1,
      transparent: true,
      opacity: isSoftwareGl ? 0.36 : 0.42,
      transmission: 0,
      reflectivity: 0.9,
      clearcoat: isSoftwareGl ? 0 : 0.8,
    });
  }
  if (matHint === 'metal') {
    return new THREE.MeshStandardMaterial({
      color: col,
      roughness: 0.28,
      metalness: 0.84,
    });
  }
  if (matHint === 'ceramic') {
    return new THREE.MeshStandardMaterial({
      color: col,
      roughness: 0.24,
      metalness: 0.08,
    });
  }
  if (matHint === 'fabric' || matHint === 'leather') {
    const fab = bank.getFabricPbr();
    return new THREE.MeshStandardMaterial({
      color: col,
      map: fab.map,
      bumpMap: fab.bumpMap,
      bumpScale: matHint === 'fabric' ? 0.025 : 0.012,
      roughness: matHint === 'fabric' ? 0.92 : 0.48,
      metalness: 0.02,
    });
  }
  if (matHint === 'wood') {
    const wood = bank.getFloorPbr('wood');
    return new THREE.MeshStandardMaterial({
      color: col,
      map: wood.map,
      bumpMap: wood.bumpMap,
      bumpScale: 0.018,
      roughness: 0.62,
      metalness: 0.04,
    });
  }
  return new THREE.MeshStandardMaterial({
    color: col,
    roughness: 0.46,
    metalness: 0.06,
  });
}

/**
 * Adds a volumetric architectural detail (window, door, framed textured painting, mirror,
 * floating shelf with books/vase, wall-mounted TV, curtain, wall sconce, or outlet)
 * flush onto a wall segment, oriented strictly inward toward the room interior.
 */
export function buildWallDetailGroup(
  detail: WallOpeningDetail,
  wallLength: number,
  wallThickness: number,
  wallHeight: number,
  bank: RealisticTextureBank,
  isSoftwareGl: boolean
): THREE.Group {
  const g = new THREE.Group();
  const side: 1 | -1 = detail.inwardSide === -1 ? -1 : 1;
  const localX = (detail.offsetFrac - 0.5) * wallLength;
  const centerY = Math.min(wallHeight - detail.heightM * 0.5 - 0.04, detail.elevationM + detail.heightM * 0.5);
  const surfaceZ = (wallThickness * 0.5 + 0.004) * side;

  g.position.set(localX, Math.max(detail.heightM * 0.5, centerY), surfaceZ);
  if (side === -1) {
    g.rotation.y = Math.PI;
  }

  const w = Math.max(0.14, detail.widthM);
  const h = Math.max(0.14, detail.heightM);
  const frameColor = resolveColor(detail.frameColorHex, 0x3b2f26);

  if (detail.kind === 'window') {
    const frameDepth = 0.085;
    const bar = 0.065;
    const frameMat = new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.48, metalness: 0.18 });
    // Deep recessed outer casing
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(w + bar, bar, frameDepth), frameMat);
    topBar.position.set(0, h * 0.5, frameDepth * 0.4);
    const botSill = new THREE.Mesh(new THREE.BoxGeometry(w + bar * 2.2, 0.055, frameDepth + 0.07), frameMat);
    botSill.position.set(0, -h * 0.5 - 0.015, frameDepth * 0.55);
    const leftBar = new THREE.Mesh(new THREE.BoxGeometry(bar, h, frameDepth), frameMat);
    leftBar.position.set(-w * 0.5, 0, frameDepth * 0.4);
    const rightBar = leftBar.clone();
    rightBar.position.x = w * 0.5;
    // Cross mullions
    const mullionV = new THREE.Mesh(new THREE.BoxGeometry(0.035, h - bar * 0.5, 0.045), frameMat);
    mullionV.position.set(0, 0, 0.04);
    const mullionH = new THREE.Mesh(new THREE.BoxGeometry(w - bar * 0.5, 0.035, 0.045), frameMat);
    mullionH.position.set(0, 0, 0.04);
    // Luminous exterior daylight sky pane (procedural gradient texture)
    const [skyC, sCtx] = makeCanvas(128);
    const grad = sCtx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, '#7dd3fc');
    grad.addColorStop(0.58, detail.colorHex || '#bae6fd');
    grad.addColorStop(1, '#e0f2fe');
    sCtx.fillStyle = grad;
    sCtx.fillRect(0, 0, 128, 128);
    sCtx.fillStyle = 'rgba(255,255,255,0.28)';
    sCtx.beginPath();
    sCtx.moveTo(0, 88);
    sCtx.lineTo(92, 0);
    sCtx.lineTo(118, 0);
    sCtx.lineTo(0, 114);
    sCtx.closePath();
    sCtx.fill();
    const skyTex = finalizeTexture(skyC, true, bank.getAnisotropy());
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: skyTex,
      emissive: new THREE.Color(0x93c5fd),
      emissiveIntensity: 0.42,
      roughness: 0.1,
      metalness: 0.15,
      transparent: true,
      opacity: isSoftwareGl ? 0.78 : 0.84,
      clearcoat: isSoftwareGl ? 0 : 0.85,
    });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(w - bar * 0.4, h - bar * 0.4), glassMat);
    glass.position.z = 0.022;
    g.add(glass, topBar, botSill, leftBar, rightBar, mullionV, mullionH);
  } else if (detail.kind === 'door') {
    const woodPbr = bank.getFloorPbr('wood');
    const doorColor = resolveColor(detail.colorHex, 0x7c5c3e);
    const doorMat = new THREE.MeshStandardMaterial({
      color: doorColor,
      map: woodPbr.map,
      bumpMap: woodPbr.bumpMap,
      bumpScale: 0.015,
      roughness: 0.62,
      metalness: 0.06,
    });
    const frameMat = new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.52, metalness: 0.12 });
    // Molded jambs + header
    const jambL = new THREE.Mesh(new THREE.BoxGeometry(0.08, h + 0.05, 0.095), frameMat);
    jambL.position.set(-w * 0.5, 0.025, 0.03);
    const jambR = jambL.clone();
    jambR.position.x = w * 0.5;
    const header = new THREE.Mesh(new THREE.BoxGeometry(w + 0.16, 0.09, 0.1), frameMat);
    header.position.set(0, h * 0.5 + 0.03, 0.032);
    // Solid door leaf with raised molding panels
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(w - 0.06, h - 0.02, 0.055), doorMat);
    leaf.position.set(0, 0, 0.025);
    const panelMat = new THREE.MeshStandardMaterial({ color: doorColor.clone().offsetHSL(0, 0, -0.06), roughness: 0.58 });
    const panelTop = new THREE.Mesh(new THREE.BoxGeometry(w * 0.66, h * 0.34, 0.022), panelMat);
    panelTop.position.set(0, h * 0.21, 0.058);
    const panelBot = new THREE.Mesh(new THREE.BoxGeometry(w * 0.66, h * 0.34, 0.022), panelMat);
    panelBot.position.set(0, -h * 0.21, 0.058);
    // Metallic lever handle & rosette
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.92 });
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.015, 14), metalMat);
    plate.rotation.x = Math.PI / 2;
    plate.position.set(w * 0.34, -h * 0.04, 0.062);
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.022, 0.024), metalMat);
    lever.position.set(w * 0.3, -h * 0.04, 0.088);
    g.add(leaf, panelTop, panelBot, jambL, jambR, header, plate, lever);
  } else if (detail.kind === 'painting') {
    // Rich volumetric beveled framed painting with real textured impasto CanvasTexture
    const border = Math.min(0.06, Math.max(0.035, Math.min(w, h) * 0.06));
    const depth = 0.055;
    const fMat = new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.45, metalness: 0.16 });
    const topF = new THREE.Mesh(new THREE.BoxGeometry(w + border, border, depth), fMat);
    topF.position.set(0, h * 0.5, depth * 0.5);
    const botF = topF.clone();
    botF.position.y = -h * 0.5;
    const leftF = new THREE.Mesh(new THREE.BoxGeometry(border, h - border, depth), fMat);
    leftF.position.set(-w * 0.5, 0, depth * 0.5);
    const rightF = leftF.clone();
    rightF.position.x = w * 0.5;
    // Recessed cream passepartout mat board
    const matBoard = new THREE.Mesh(
      new THREE.BoxGeometry(w - border * 0.5, h - border * 0.5, 0.022),
      new THREE.MeshStandardMaterial({ color: 0xf6f3ee, roughness: 0.92 })
    );
    matBoard.position.z = 0.015;
    // Raised painted canvas with woven linen & impasto bump relief
    const art = createPaintingArtwork(detail.styleHint, detail.colorHex, detail.id, bank.getAnisotropy());
    const artMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w * 0.84, h * 0.82, 0.018),
      new THREE.MeshStandardMaterial({
        map: art.map,
        bumpMap: art.bumpMap,
        bumpScale: 0.032,
        roughness: 0.72,
        metalness: 0.02,
      })
    );
    artMesh.position.z = 0.032;
    g.add(matBoard, artMesh, topF, botF, leftF, rightF);
  } else if (detail.kind === 'mirror') {
    const border = 0.05;
    const fMat = new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.25, metalness: 0.82 });
    const backing = new THREE.Mesh(new THREE.BoxGeometry(w + border, h + border, 0.045), fMat);
    backing.position.z = 0.022;
    const [mC, mCtx] = makeCanvas(128);
    const mGrad = mCtx.createLinearGradient(0, 0, 128, 128);
    mGrad.addColorStop(0, '#cbd5e1');
    mGrad.addColorStop(0.45, '#f8fafc');
    mGrad.addColorStop(0.58, '#94a3b8');
    mGrad.addColorStop(1, '#e2e8f0');
    mCtx.fillStyle = mGrad;
    mCtx.fillRect(0, 0, 128, 128);
    const mTex = finalizeTexture(mC, true, bank.getAnisotropy());
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(w - border * 0.6, h - border * 0.6),
      new THREE.MeshStandardMaterial({ map: mTex, roughness: 0.06, metalness: 0.94 })
    );
    glass.position.z = 0.048;
    g.add(backing, glass);
  } else if (detail.kind === 'shelf') {
    const wood = bank.getFloorPbr('wood');
    const shelfMat = new THREE.MeshStandardMaterial({
      color: resolveColor(detail.colorHex, 0x8b6240),
      map: wood.map,
      bumpMap: wood.bumpMap,
      bumpScale: 0.015,
      roughness: 0.58,
    });
    const depth = 0.24;
    const board = new THREE.Mesh(new THREE.BoxGeometry(w, 0.045, depth), shelfMat);
    board.position.set(0, -h * 0.2, depth * 0.5);
    g.add(board);
    // Steel L-brackets
    const bMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.85 });
    for (const bx of [-w * 0.36, w * 0.36]) {
      const br = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.16), bMat);
      br.position.set(bx, -h * 0.2 - 0.085, 0.085);
      g.add(br);
    }
    // Mini 3D decorative books + ceramic vase on the shelf
    const bookColors = [0x1d4ed8, 0xb91c1c, 0x0f766e, 0xd97706, 0x475569];
    const startX = -w * 0.36;
    for (let i = 0; i < 4; i++) {
      const bh = 0.17 + (i % 2) * 0.05;
      const book = new THREE.Mesh(
        new THREE.BoxGeometry(0.045, bh, 0.15),
        new THREE.MeshStandardMaterial({ color: bookColors[i % bookColors.length], roughness: 0.78 })
      );
      book.position.set(startX + i * 0.052, -h * 0.2 + 0.022 + bh * 0.5, 0.12);
      g.add(book);
    }
    const vase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.06, 0.18, 12),
      new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.28, metalness: 0.05 })
    );
    vase.position.set(w * 0.28, -h * 0.2 + 0.11, 0.12);
    g.add(vase);
  } else if (detail.kind === 'tv_mount') {
    const bezelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.75 });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.048), bezelMat);
    frame.position.z = 0.032;
    const [tC, tCtx] = makeCanvas(128);
    const tGrad = tCtx.createLinearGradient(0, 0, 128, 128);
    tGrad.addColorStop(0, '#0f172a');
    tGrad.addColorStop(0.5, '#1e293b');
    tGrad.addColorStop(1, '#090d16');
    tCtx.fillStyle = tGrad;
    tCtx.fillRect(0, 0, 128, 128);
    tCtx.fillStyle = 'rgba(255,255,255,0.06)';
    tCtx.beginPath();
    tCtx.moveTo(0, 96);
    tCtx.lineTo(96, 0);
    tCtx.lineTo(128, 0);
    tCtx.lineTo(0, 128);
    tCtx.fill();
    const sTex = finalizeTexture(tC, true, bank.getAnisotropy());
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(w - 0.06, h - 0.06),
      new THREE.MeshStandardMaterial({ map: sTex, roughness: 0.12, metalness: 0.35 })
    );
    screen.position.z = 0.058;
    const led = new THREE.Mesh(
      new THREE.SphereGeometry(0.012, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee })
    );
    led.position.set(w * 0.42, -h * 0.44, 0.06);
    g.add(frame, screen, led);
  } else if (detail.kind === 'curtain') {
    const fab = bank.getFabricPbr();
    const cMat = new THREE.MeshStandardMaterial({
      color: resolveColor(detail.colorHex, 0xd6cfc2),
      map: fab.map,
      bumpMap: fab.bumpMap,
      bumpScale: 0.03,
      roughness: 0.92,
    });
    const rodMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.3, metalness: 0.85 });
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, w + 0.18, 10), rodMat);
    rod.rotation.z = Math.PI / 2;
    rod.position.set(0, h * 0.5, 0.11);
    g.add(rod);
    // Pleated curtain drape folds
    const folds = Math.max(4, Math.min(8, Math.round(w * 3.5)));
    for (let i = 0; i < folds; i++) {
      const fx = -w * 0.44 + (i / (folds - 1)) * w * 0.88;
      const pleat = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.055, h, 8),
        cMat
      );
      pleat.position.set(fx, 0, 0.095 + (i % 2 === 0 ? 0.02 : -0.012));
      g.add(pleat);
    }
  } else if (detail.kind === 'sconce') {
    const brass = new THREE.MeshStandardMaterial({ color: 0xd4a95d, roughness: 0.28, metalness: 0.88 });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.2, 0.03), brass);
    plate.position.z = 0.015;
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.14, 8), brass);
    arm.rotation.x = Math.PI / 2;
    arm.position.set(0, 0, 0.08);
    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.095, 0.16, 14),
      new THREE.MeshStandardMaterial({
        color: 0xfff7ed,
        emissive: new THREE.Color(0xfde68a),
        emissiveIntensity: 0.9,
        roughness: 0.45,
      })
    );
    shade.position.set(0, 0.09, 0.14);
    g.add(plate, arm, shade);
  } else {
    // Wall switch / outlet plate
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(Math.min(0.14, w), Math.min(0.2, h), 0.02),
      new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.42 })
    );
    plate.position.z = 0.01;
    const rocker = new THREE.Mesh(
      new THREE.BoxGeometry(0.04, 0.07, 0.025),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35 })
    );
    rocker.position.z = 0.018;
    g.add(plate, rocker);
  }

  return g;
}

/**
 * Adds solid 3D baseboards (zoclo) and crown molding trims to a textured wall mesh
 * so no wall ever reads as a flat box!
 */
export function buildWallTrimMeshes(
  wallLength: number,
  wallHeight: number,
  wallThickness: number,
  wallColor: THREE.Color
): THREE.Group {
  const trimGroup = new THREE.Group();
  const baseMat = new THREE.MeshStandardMaterial({
    color: wallColor.clone().offsetHSL(0, 0, -0.22),
    roughness: 0.56,
    metalness: 0.08,
  });
  const crownMat = new THREE.MeshStandardMaterial({
    color: wallColor.clone().offsetHSL(0, 0, 0.08),
    roughness: 0.72,
    metalness: 0.04,
  });
  // Baseboard (zoclo) protruding cleanly off both faces
  const baseboard = new THREE.Mesh(
    new THREE.BoxGeometry(wallLength + 0.02, 0.12, wallThickness + 0.045),
    baseMat
  );
  baseboard.position.y = -wallHeight * 0.5 + 0.06;
  // Subtle crown molding cap along the top
  const crown = new THREE.Mesh(
    new THREE.BoxGeometry(wallLength + 0.03, 0.075, wallThickness + 0.05),
    crownMat
  );
  crown.position.y = wallHeight * 0.5 - 0.037;
  // End-cap corner vertical pilasters
  const capGeo = new THREE.BoxGeometry(0.08, wallHeight, wallThickness + 0.032);
  const capL = new THREE.Mesh(capGeo, crownMat);
  capL.position.x = -wallLength * 0.5;
  const capR = new THREE.Mesh(capGeo, crownMat);
  capR.position.x = wallLength * 0.5;

  trimGroup.add(baseboard, crown, capL, capR);
  return trimGroup;
}

/**
 * Builds rich, multi-part volumetric 3D furniture & interior props grounded at y = 0,
 * with textured procedural PBR materials, real AI colors, and soft contact shadows!
 */
export function buildDetailedFurnitureGroup(
  item: DefinedMapItem,
  bank: RealisticTextureBank,
  shadowTex: THREE.Texture,
  isSoftwareGl: boolean
): THREE.Group {
  const g = new THREE.Group();
  const lower = item.name.toLowerCase();
  const isRug = /alfombra|tapete|rug|carpet/.test(lower);
  const isSofa = /sof[aá]|sill[oó]n|couch|loveseat|div[aá]n/.test(lower);
  const isBed = /cama|bed|colch[oó]n|litera/.test(lower);
  const isNightstand = /bur[oó]|mesita|nightstand/.test(lower);
  const isWardrobe = /armario|closet|ropero|gabinete|alacena|c[oó]moda|credenza/.test(lower);
  const isBookshelf = /librero|estante|repisa|shelf|vitrin/.test(lower);
  const isTvStand = /tv|pantalla|televisor|tele|monitor|consola|media/.test(lower);
  const isChair = /silla|chair|taburete|banco|butaca/.test(lower);
  const isLamp = /l[aá]mpara|lamp/.test(lower);
  const isPlant = /planta|maceta|plant|arbol|[aá]rbol|helecho/.test(lower);
  const isFridge = /refri|nevera|frigor|fridge/.test(lower);
  const isDeskOrTable = /mesa|escritorio|desk|table|comedor|centro/.test(lower);

  const w = item.widthM ?? (isBed ? 1.6 : isSofa ? 2.0 : isRug ? 2.2 : isWardrobe ? 1.4 : isDeskOrTable ? 1.35 : 0.7);
  const d = item.depthM ?? (isBed ? 2.05 : isSofa ? 0.9 : isRug ? 1.6 : isWardrobe ? 0.58 : isDeskOrTable ? 0.75 : 0.6);
  const h = item.heightM ?? (isWardrobe ? 2.1 : isBookshelf ? 1.85 : isFridge ? 1.8 : isLamp ? 1.55 : isPlant ? 1.05 : 0.76);

  const primMat = makeFurnitureMaterial(item.primaryColorHex, isSofa ? 0x4b5563 : isBed ? 0x5c4033 : 0x7a5c42, item.materialHint ?? (isSofa || isChair || isRug ? 'fabric' : 'wood'), bank, isSoftwareGl);
  const secMat = makeFurnitureMaterial(item.secondaryColorHex, isBed ? 0xe5e7eb : isSofa ? 0x94a3b8 : 0x1e293b, isSofa || isBed ? 'fabric' : 'metal', bank, isSoftwareGl);
  const legMat = new THREE.MeshStandardMaterial({ color: 0x261c15, roughness: 0.48, metalness: 0.25 });

  // Soft contact shadow grounded under every non-rug object
  if (!isRug) {
    const sh = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.max(0.65, w * 1.18), Math.max(0.65, d * 1.18)),
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.016;
    g.add(sh);
  }

  if (isRug) {
    const tex = bank.registerTempTexture(
      generateRugTexture(item.primaryColorHex || '#7c6a5a', item.secondaryColorHex || '#d6cfc2', bank.getAnisotropy())
    );
    const fab = bank.getFabricPbr();
    const rug = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.024, d),
      new THREE.MeshStandardMaterial({
        map: tex,
        bumpMap: fab.bumpMap,
        bumpScale: 0.03,
        roughness: 0.96,
      })
    );
    rug.position.y = 0.022;
    g.add(rug);
  } else if (isSofa) {
    // 4 wood/metal legs
    const legGeo = new THREE.CylinderGeometry(0.032, 0.024, 0.14, 8);
    for (const lx of [-w * 0.44, w * 0.44]) {
      for (const lz of [-d * 0.38, d * 0.38]) {
        const leg = new THREE.Mesh(legGeo, legMat);
        leg.position.set(lx, 0.07, lz);
        g.add(leg);
      }
    }
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, 0.2, d), primMat);
    base.position.y = 0.24;
    // 3 segmented plush seat cushions
    const cushions = w >= 1.6 ? 3 : 2;
    const cw = (w - 0.32) / cushions - 0.03;
    for (let i = 0; i < cushions; i++) {
      const cx = -((cushions - 1) * 0.5) * (cw + 0.03) + i * (cw + 0.03);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.16, d - 0.22), primMat);
      seat.position.set(cx, 0.41, 0.06);
      const back = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.44, 0.19), primMat);
      back.position.set(cx, 0.66, -d * 0.5 + 0.16);
      back.rotation.x = -0.1;
      g.add(seat, back);
    }
    // Padded armrests
    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.38, d - 0.04), primMat);
    armL.position.set(-w * 0.5 + 0.08, 0.5, 0);
    const armR = armL.clone();
    armR.position.x = w * 0.5 - 0.08;
    // Two angled accent throw pillows
    const pMat = secMat;
    const pillowL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.1), pMat);
    pillowL.position.set(-w * 0.34, 0.62, -d * 0.2);
    pillowL.rotation.set(-0.2, 0.35, -0.12);
    const pillowR = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.1), pMat);
    pillowR.position.set(w * 0.34, 0.62, -d * 0.2);
    pillowR.rotation.set(-0.2, -0.35, 0.12);
    g.add(base, armL, armR, pillowL, pillowR);
  } else if (isBed) {
    // Grounded frame + legs
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w, 0.24, d), primMat);
    frame.position.y = 0.22;
    for (const lx of [-w * 0.45, w * 0.45]) {
      for (const lz of [-d * 0.45, d * 0.45]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.08), legMat);
        leg.position.set(lx, 0.07, lz);
        g.add(leg);
      }
    }
    // Tall paneled headboard
    const hb = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.96, 0.11), primMat);
    hb.position.set(0, 0.68, -d * 0.5 + 0.05);
    const hbTrim = new THREE.Mesh(new THREE.BoxGeometry(w - 0.06, 0.68, 0.04), secMat);
    hbTrim.position.set(0, 0.72, -d * 0.5 + 0.115);
    // Mattress + fitted sheet
    const mattress = new THREE.Mesh(
      new THREE.BoxGeometry(w - 0.08, 0.26, d - 0.14),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.9 })
    );
    mattress.position.set(0, 0.46, 0.02);
    // Folded duvet / blanket covering lower 68%
    const blanket = new THREE.Mesh(new THREE.BoxGeometry(w - 0.02, 0.14, d * 0.66), secMat);
    blanket.position.set(0, 0.54, d * 0.16);
    const fold = new THREE.Mesh(new THREE.BoxGeometry(w - 0.02, 0.07, 0.18), new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.92 }));
    fold.position.set(0, 0.615, -d * 0.12);
    // Two plump pillows
    const pGeo = new THREE.BoxGeometry(w * 0.38, 0.14, 0.36);
    const pMat = new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.94 });
    const pL = new THREE.Mesh(pGeo, pMat);
    pL.position.set(-w * 0.23, 0.64, -d * 0.34);
    pL.rotation.x = 0.16;
    const pR = pL.clone();
    pR.position.x = w * 0.23;
    g.add(frame, hb, hbTrim, mattress, blanket, fold, pL, pR);
  } else if (isNightstand) {
    const nw = Math.max(0.45, Math.min(0.68, w));
    const nd = Math.max(0.4, Math.min(0.58, d));
    const box = new THREE.Mesh(new THREE.BoxGeometry(nw, 0.46, nd), primMat);
    box.position.y = 0.33;
    const dr1 = new THREE.Mesh(new THREE.BoxGeometry(nw - 0.08, 0.17, 0.025), secMat);
    dr1.position.set(0, 0.42, nd * 0.5 + 0.01);
    const dr2 = dr1.clone();
    dr2.position.y = 0.22;
    const knobMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.25, metalness: 0.9 });
    const k1 = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 8), knobMat);
    k1.position.set(0, 0.42, nd * 0.5 + 0.032);
    const k2 = k1.clone();
    k2.position.y = 0.22;
    // Small bedside lamp on top
    const lBase = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.18, 12), knobMat);
    lBase.position.set(0, 0.65, 0);
    const lShade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.125, 0.16, 12),
      new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: new THREE.Color(0xfde68a), emissiveIntensity: 0.72, roughness: 0.6 })
    );
    lShade.position.set(0, 0.8, 0);
    g.add(box, dr1, dr2, k1, k2, lBase, lShade);
    for (const lx of [-nw * 0.4, nw * 0.4]) {
      for (const lz of [-nd * 0.4, nd * 0.4]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.12, 0.045), legMat);
        leg.position.set(lx, 0.06, lz);
        g.add(leg);
      }
    }
  } else if (isWardrobe) {
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), primMat);
    body.position.y = h * 0.5;
    const crown = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, 0.06, d + 0.05), primMat);
    crown.position.y = h - 0.02;
    const doorW = (w - 0.08) * 0.5;
    const doorMat = makeFurnitureMaterial(item.primaryColorHex, 0x6b5344, item.materialHint ?? 'wood', bank, isSoftwareGl);
    const dL = new THREE.Mesh(new THREE.BoxGeometry(doorW, h - 0.22, 0.03), doorMat);
    dL.position.set(-doorW * 0.5 - 0.015, h * 0.5 + 0.02, d * 0.5 + 0.012);
    const dR = dL.clone();
    dR.position.x = doorW * 0.5 + 0.015;
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xd4a95d, roughness: 0.25, metalness: 0.9 });
    const hL = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.24, 8), handleMat);
    hL.position.set(-0.06, h * 0.5, d * 0.5 + 0.045);
    const hR = hL.clone();
    hR.position.x = 0.06;
    g.add(body, crown, dL, dR, hL, hR);
  } else if (isBookshelf) {
    const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.045, h, d), primMat);
    sideL.position.set(-w * 0.5 + 0.022, h * 0.5, 0);
    const sideR = sideL.clone();
    sideR.position.x = w * 0.5 - 0.022;
    const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.025), primMat);
    back.position.set(0, h * 0.5, -d * 0.5 + 0.012);
    g.add(sideL, sideR, back);
    const bookColors = [0x1e40af, 0xb91c1c, 0x0f766e, 0xd97706, 0x334155, 0x7e22ce];
    const shelves = 4;
    for (let s = 0; s <= shelves; s++) {
      const sy = 0.08 + (s / shelves) * (h - 0.14);
      const board = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, 0.035, d), primMat);
      board.position.set(0, sy, 0);
      g.add(board);
      if (s < shelves) {
        const count = Math.max(3, Math.floor((w - 0.2) / 0.075));
        for (let b = 0; b < count; b++) {
          if ((b + s) % 4 === 3) continue; // natural breathing gap
          const bh = 0.18 + ((b * 7 + s * 3) % 5) * 0.02;
          const book = new THREE.Mesh(
            new THREE.BoxGeometry(0.048, bh, d * 0.65),
            new THREE.MeshStandardMaterial({ color: bookColors[(b + s * 2) % bookColors.length], roughness: 0.78 })
          );
          book.position.set(-w * 0.4 + b * 0.072, sy + 0.018 + bh * 0.5, 0.02);
          g.add(book);
        }
      }
    }
  } else if (isTvStand) {
    const cw = Math.max(1.2, w);
    const cd = Math.max(0.38, Math.min(0.55, d));
    const consoleBox = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.44, cd), primMat);
    consoleBox.position.y = 0.34;
    for (const lx of [-cw * 0.42, cw * 0.42]) {
      for (const lz of [-cd * 0.35, cd * 0.35]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.016, 0.14, 8), legMat);
        leg.position.set(lx, 0.07, lz);
        g.add(leg);
      }
    }
    const tvW = cw * 0.82;
    const tvH = tvW * 0.56;
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 0.18), new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.8 }));
    stand.position.set(0, 0.575, 0);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.04), new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.8 }));
    neck.position.set(0, 0.64, -0.02);
    const tvFrame = new THREE.Mesh(new THREE.BoxGeometry(tvW, tvH, 0.042), new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.25, metalness: 0.72 }));
    tvFrame.position.set(0, 0.68 + tvH * 0.5, 0);
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(tvW - 0.05, tvH - 0.05),
      new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.12, metalness: 0.38 })
    );
    screen.position.set(0, 0.68 + tvH * 0.5, 0.024);
    g.add(consoleBox, stand, neck, tvFrame, screen);
  } else if (isChair || item.category === 'persona_puesto') {
    const cw = Math.min(0.62, w);
    const cd = Math.min(0.6, d);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.075, cd), primMat);
    seat.position.y = 0.45;
    const back = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.46, 0.065), primMat);
    back.position.set(0, 0.7, -cd * 0.44);
    back.rotation.x = -0.08;
    for (const lx of [-cw * 0.4, cw * 0.4]) {
      for (const lz of [-cd * 0.38, cd * 0.38]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.018, 0.44, 8), legMat);
        leg.position.set(lx, 0.22, lz);
        g.add(leg);
      }
    }
    g.add(seat, back);
  } else if (isLamp) {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.05, 16), secMat);
    base.position.y = 0.025;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, h - 0.22, 10), secMat);
    pole.position.y = (h - 0.22) * 0.5;
    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.22, 0.28, 18),
      new THREE.MeshStandardMaterial({
        color: resolveColor(item.primaryColorHex, 0xfff7ed),
        emissive: new THREE.Color(0xfde68a),
        emissiveIntensity: 0.75,
        roughness: 0.58,
      })
    );
    shade.position.y = h - 0.12;
    g.add(base, pole, shade);
  } else if (isPlant) {
    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.14, 0.34, 16),
      new THREE.MeshStandardMaterial({ color: resolveColor(item.primaryColorHex, 0xc2704a), roughness: 0.65 })
    );
    pot.position.y = 0.17;
    const soil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.175, 0.175, 0.03, 14),
      new THREE.MeshStandardMaterial({ color: 0x3b2a1c, roughness: 0.96 })
    );
    soil.position.y = 0.33;
    const leafColors = [0x15803d, 0x166534, 0x22c55e, 0x14532d];
    g.add(pot, soil);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const dist = 0.09 + (i % 2) * 0.07;
      const lh = 0.52 + (i % 3) * 0.15;
      const puff = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.15 + (i % 2) * 0.04, 1),
        new THREE.MeshStandardMaterial({ color: leafColors[i % leafColors.length], roughness: 0.85 })
      );
      puff.position.set(Math.cos(ang) * dist, lh, Math.sin(ang) * dist);
      g.add(puff);
    }
  } else if (isFridge) {
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color: resolveColor(item.primaryColorHex, 0xd1d5db), roughness: 0.25, metalness: 0.72 })
    );
    body.position.y = h * 0.5;
    const seam = new THREE.Mesh(new THREE.BoxGeometry(w + 0.01, 0.025, 0.03), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
    seam.position.set(0, h * 0.64, d * 0.5 + 0.005);
    const hMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.18, metalness: 0.9 });
    const hTop = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.28, 0.05), hMat);
    hTop.position.set(w * 0.36, h * 0.78, d * 0.5 + 0.03);
    const hBot = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.42, 0.05), hMat);
    hBot.position.set(w * 0.36, h * 0.4, d * 0.5 + 0.03);
    g.add(body, seam, hTop, hBot);
  } else {
    // Rich composite Table / Desk / Coffee Table / Console with realistic props
    const tableH = Math.min(1.05, Math.max(0.42, h));
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), primMat);
    top.position.y = tableH - 0.03;
    const apron = new THREE.Mesh(new THREE.BoxGeometry(w - 0.1, 0.065, d - 0.1), primMat);
    apron.position.y = tableH - 0.085;
    g.add(top, apron);
    for (const lx of [-w * 0.42, w * 0.42]) {
      for (const lz of [-d * 0.38, d * 0.38]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, tableH - 0.06, 0.06), legMat);
        leg.position.set(lx, (tableH - 0.06) * 0.5, lz);
        g.add(leg);
      }
    }
    if (/escritorio|desk/.test(lower)) {
      // Laptop accent
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.016, 0.24), new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.25, metalness: 0.85 }));
      base.position.set(-0.1, tableH + 0.008, 0.04);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.014), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.3, metalness: 0.78 }));
      lid.position.set(-0.1, tableH + 0.115, -0.078);
      lid.rotation.x = -0.18;
      const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.035, 0.085, 12), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 }));
      mug.position.set(0.28, tableH + 0.042, 0.1);
      g.add(base, lid, mug);
    } else if (/centro/.test(lower)) {
      const tray = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.024, 0.24), new THREE.MeshStandardMaterial({ color: 0xd6cfc2, roughness: 0.6 }));
      tray.position.set(0, tableH + 0.012, 0);
      const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.6), new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.3 }));
      bowl.rotation.x = Math.PI;
      bowl.position.set(0.05, tableH + 0.075, 0);
      g.add(tray, bowl);
    } else if (/comedor|mesa|table/.test(lower)) {
      const vase = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.2, 12), new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.28 }));
      vase.position.set(0, tableH + 0.1, 0);
      const bouquet = new THREE.Mesh(new THREE.DodecahedronGeometry(0.09, 1), new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.85 }));
      bouquet.position.set(0, tableH + 0.25, 0);
      g.add(vase, bouquet);
    }
  }

  if (typeof item.rotationDeg === 'number' && Number.isFinite(item.rotationDeg)) {
    g.rotation.y = THREE.MathUtils.degToRad(item.rotationDeg);
  }
  return g;
}
