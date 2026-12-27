/** Altitudes Mapterhorn (libres, sans clé, monde entier) et courbes de niveau dessinées sur la carte. */
import { type Geo, metersPerUnit, tileArrived, toUnit } from './osm';
import { fmt } from './editor';

/** Côté d'une tuile d'altitude, en points. */
export const DEM = 512;
/** Jusqu'au zoom 12, tout le globe est couvert, par pas d'environ 30 m ; au-delà, seulement les pays qui publient mieux. */
export const DEM_WORLD = 12, DEM_BEST = 17;
/**
 * Couleurs exactes d'une tuile. On évite le canevas : contre le pistage, Brave (et Safari ou Firefox en navigation privée)
 * change au hasard quelques couleurs relues, et un cran de rouge vaut 256 m. order : place du rouge, 0 ou 2.
 */
async function pixels(blob: Blob): Promise<{ d: Uint8Array | Uint8ClampedArray; order: 0 | 2; exact: boolean }> {
  if (typeof ImageDecoder !== 'undefined') try {
    const dec = new ImageDecoder({ data: await blob.arrayBuffer(), type: blob.type || 'image/webp', colorSpaceConversion: 'none' }), f = (await dec.decode()).image;
    try { if (f.codedWidth === DEM && /^(RGB|BGR)[AX]$/.test(f.format ?? '')) { const d = new Uint8Array(f.allocationSize()); await f.copyTo(d); if (d.length === DEM * DEM * 4) return { d, order: f.format!.startsWith('B') ? 2 : 0, exact: true }; } } finally { f.close(); dec.close(); }
  } catch { /* format refusé : on passe par le canevas */ }
  const im = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), c = document.createElement('canvas'); c.width = c.height = DEM;
  const ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(im, 0, 0);
  return { d: ctx.getImageData(0, 0, DEM, DEM).data, order: 0, exact: false };
}
/** Répare les points isolés décalés de 256 m par le navigateur, sans toucher au vrai relief. */
export function unspike(h: Float32Array, n: number): Float32Array {
  const out = h.slice();
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const c = j * n + i, near = [i ? h[c - 1] : NaN, i < n - 1 ? h[c + 1] : NaN, j ? h[c - n] : NaN, j < n - 1 ? h[c + n] : NaN].filter((v) => !Number.isNaN(v)).sort((a, b) => a - b), d = h[c] - (near[1] + near[near.length - 2]) / 2;
    if (Math.abs(Math.abs(d) - 256) < 60) out[c] -= Math.sign(d) * 256;
  }
  return out;
}
/** Altitudes d'une tuile, en mètres, ou null si le lieu n'est pas couvert à ce zoom. */
export async function loadHeights(z: number, x: number, y: number): Promise<Float32Array | null> {
  const n = 2 ** z, r = await fetch(`https://tiles.mapterhorn.com/${z}/${((x % n) + n) % n}/${y}.webp`, { signal: AbortSignal.timeout(25000) });
  // En pleine mer, il n'y a pas de tuile du tout.
  if (r.status === 404) return z > DEM_WORLD ? null : new Float32Array(DEM * DEM);
  if (!r.ok) throw new Error(`Relief ${r.status}`);
  const { d, order, exact } = await pixels(await r.blob()), out = new Float32Array(DEM * DEM);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + order] * 256 + d[i * 4 + 1] + d[i * 4 + 2 - order] / 256 - 32768;
  return exact ? out : unspike(out, DEM);
}

// ---- Tuiles gardées pour la carte ----
const cache = new Map<string, Float32Array | 'wait' | 'fail'>();
/** Zoom le plus fin disponible, par secteur : on l'apprend en recevant un refus. */
const finest = new Map<string, number>();
const sector = (g: Geo) => { const u = toUnit(g), n = 2 ** DEM_WORLD; return `${Math.floor(u.x * n)}/${Math.floor(u.y * n)}`; };
let onFail: (() => void) | null = null;
export const onHeightFailure = (f: () => void) => { onFail = f; };
export const retryHeights = () => { for (const [k, v] of cache) if (v === 'fail') cache.delete(k); };
function heights(z: number, x: number, y: number, area: string): Float32Array | null {
  const k = `${z}/${x}/${y}`, v = cache.get(k);
  if (v === undefined) {
    if (cache.size > 60) cache.delete(cache.keys().next().value!);
    cache.set(k, 'wait');
    loadHeights(z, x, y).then((h) => { if (h) cache.set(k, h); else { cache.delete(k); finest.set(area, Math.min(finest.get(area) ?? DEM_BEST, z - 1)); } tileArrived(); }, () => { const first = ![...cache.values()].includes('fail'); cache.set(k, 'fail'); if (first) onFail?.(); });
  }
  return v instanceof Float32Array ? v : null;
}

// ---- Courbes ----
export interface Curve { level: number; /** Segments mis bout à bout : x1, y1, x2, y2… en cases de la grille. */ pts: number[] }
/** Suit chaque altitude multiple de `every` dans une grille ; les cases sans donnée (NaN) sont sautées. */
export function trace(h: Float32Array, nx: number, ny: number, every: number): Curve[] {
  const out = new Map<number, number[]>();
  for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
    const c = j * nx + i, a = h[c], b = h[c + 1], d = h[c + nx + 1], e = h[c + nx], lo = Math.min(a, b, d, e), hi = Math.max(a, b, d, e);
    if (!(hi - lo >= 0)) continue;
    for (let k = Math.floor(lo / every) + 1; k * every <= hi; k++) {
      const v = k * every, p: number[] = [];
      if (a < v !== b < v) p.push(i + (v - a) / (b - a), j);
      if (b < v !== d < v) p.push(i + 1, j + (v - b) / (d - b));
      if (e < v !== d < v) p.push(i + (v - e) / (d - e), j + 1);
      if (a < v !== e < v) p.push(i, j + (v - a) / (e - a));
      if (p.length < 4) continue;
      let l = out.get(v); if (!l) out.set(v, (l = []));
      // Au col, quatre croisements : le centre dit lesquels relier.
      if (p.length === 8 && (a + b + d + e) / 4 < v === a < v) l.push(p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7]);
      else if (p.length === 8) l.push(p[0], p[1], p[6], p[7], p[2], p[3], p[4], p[5]);
      else l.push(p[0], p[1], p[2], p[3]);
    }
  }
  return [...out].map(([level, pts]) => ({ level, pts }));
}
/** Écart entre courbes, en mètres, pour qu'elles restent espacées à l'écran. */
export function spacing(slope: number, px: number): number { const want = (22 / px) * slope; return [1, 2, 5, 10, 20, 50, 100, 200, 500].find((v) => v >= want) ?? 1000; }

const CELL = 7;
/** Derniers tracés : la vue 3D en demande plusieurs, à des échelles différentes. */
const drawn = new Map<string, { curves: Curve[]; every: number; full: boolean }>();
/**
 * Dessine les courbes dans le même repère que drawMap : mètres autour de g, nord en haut.
 * px : pixels par mètre ; bold : grossissement des traits et des chiffres, pour la vue 3D ; photo : traits clairs, lisibles sur une photo.
 */
export function drawContours(ctx: CanvasRenderingContext2D, g: Geo, view: { x0: number; y0: number; x1: number; y1: number }, px: number, bold = 1, photo = false) {
  // Un point d'altitude pour deux ou trois pixels : plus fin, on sauterait des points, et de petites boucles apparaîtraient au hasard.
  const M = metersPerUnit(g.lat), u = toUnit(g), area = sector(g), z = Math.max(2, Math.min(finest.get(area) ?? DEM_BEST, Math.round(Math.log2((px * M) / DEM) - 1.5))), n = 2 ** z, size = DEM * n;
  // Grille calée sur le monde, pour que les courbes ne tremblent pas quand on déplace la carte.
  const cell = CELL / px / M, i0 = Math.floor((u.x + view.x0 / M) / cell), j0 = Math.floor((u.y + view.y0 / M) / cell), nx = Math.ceil((u.x + view.x1 / M) / cell) - i0 + 2, ny = Math.ceil((u.y + view.y1 / M) / cell) - j0 + 2;
  if (nx * ny > 250000) return;
  const key = [z, cell, i0, j0, nx, ny].join();
  let last = drawn.get(key);
  if (!last?.full) {
    let full = true, tx = NaN, ty = NaN, tile: Float32Array | null = null;
    const at = (i: number, j: number) => {
      const a = Math.floor(i / DEM), b = Math.floor(j / DEM);
      if (a !== tx || b !== ty) { tx = a; ty = b; tile = b < 0 || b >= n ? null : heights(z, a, b, area); if (!tile && b >= 0 && b < n) full = false; }
      return tile ? tile[(j - b * DEM) * DEM + i - a * DEM] : NaN;
    };
    // Lissage cubique : de près, un point d'altitude couvre plusieurs mètres.
    const w = (f: number) => [(1 - f) ** 3 / 6, (3 * f ** 3 - 6 * f * f + 4) / 6, (-3 * f ** 3 + 3 * f * f + 3 * f + 1) / 6, f ** 3 / 6], h = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = (i0 + i) * cell * size - 0.5, b = (j0 + j) * cell * size - 0.5, ia = Math.floor(a), ib = Math.floor(b), wa = w(a - ia), wb = w(b - ib);
      let v = 0; for (let q = 0; q < 4; q++) for (let r = 0; r < 4; r++) v += wa[r] * wb[q] * at(ia + r - 1, ib + q - 1);
      h[j * nx + i] = v;
    }
    let sum = 0, m = 0; const step = CELL / px;
    for (let j = 0; j + 1 < ny; j += 3) for (let i = 0; i + 1 < nx; i += 3) { const c = j * nx + i, s = Math.hypot(h[c + 1] - h[c], h[c + nx] - h[c]) / step; if (s >= 0) { sum += s; m++; } }
    const every = spacing(m ? sum / m : 0, px);
    drawn.delete(key); drawn.set(key, (last = { every, full, curves: trace(h, nx, ny, every) }));
    if (drawn.size > 6) drawn.delete(drawn.keys().next().value!);
  }
  const { curves, every } = last, X = (i: number) => ((i0 + i) * cell - u.x) * M, Y = (j: number) => ((j0 + j) * cell - u.y) * M, tags: { x: number; y: number; a: number; t: string }[] = [];
  ctx.save(); ctx.lineCap = 'round'; ctx.strokeStyle = photo ? '#ffe08a' : '#8f5321';
  for (const { level, pts } of curves) {
    const main = Math.round(level / every) % 5 === 0;
    ctx.globalAlpha = main ? 0.95 : 0.6; ctx.lineWidth = ((main ? 1.8 : 1) * bold) / px; ctx.beginPath();
    for (let k = 0; k < pts.length; k += 4) {
      const x1 = X(pts[k]), y1 = Y(pts[k + 1]), x2 = X(pts[k + 2]), y2 = Y(pts[k + 3]); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      if ((main || curves.length < 5) && !tags.some((t) => Math.hypot(t.x - x1, t.y - y1) * px < 170 * bold)) tags.push({ x: x1, y: y1, a: Math.atan2(y2 - y1, x2 - x1), t: `${fmt(level)} m` });
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `600 ${11 * bold}px system-ui, sans-serif`; ctx.fillStyle = '#6d3c12'; ctx.strokeStyle = '#ffffffd9'; ctx.lineWidth = 4 * bold; ctx.lineJoin = 'round';
  for (const t of tags) { ctx.save(); ctx.translate(t.x, t.y); ctx.scale(1 / px, 1 / px); ctx.rotate(Math.abs(t.a) > Math.PI / 2 ? t.a + Math.PI : t.a); ctx.strokeText(t.t, 0, 0); ctx.fillText(t.t, 0, 0); ctx.restore(); }
  ctx.restore();
}
