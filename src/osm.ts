/** Fond de carte OpenStreetMap. Les tuiles ne sont demandées que pour la zone affichée, une fois la carte activée. */
const EARTH = 40075016.686, MAX_Z = 19;
export interface Geo { lat: number; lon: number }

/** Mercator : le monde entier tient dans [0, 1] × [0, 1], y vers le sud. */
export const toUnit = ({ lat, lon }: Geo) => ({ x: (lon + 180) / 360, y: (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2 });
export const fromUnit = (x: number, y: number): Geo => ({ lon: ((((x % 1) + 1) % 1) * 360) - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * Math.max(0.002, Math.min(0.998, y))))) * 180) / Math.PI });
/** Mètres réels par unité de Mercator à cette latitude. */
export const metersPerUnit = (lat: number) => EARTH * Math.cos((lat * Math.PI) / 180);
export function moved(g: Geo, east: number, north: number): Geo { const u = toUnit(g), m = metersPerUnit(g.lat); return fromUnit(u.x + east / m, u.y - north / m); }

const cache = new Map<string, HTMLImageElement>();
const waiting = new Set<() => void>();
let failures = 0, onFail: (() => void) | null = null;
export const onTileFailure = (f: () => void) => { onFail = f; };
export const resetTiles = () => { for (const [k, i] of cache) if (i.complete && !i.naturalWidth) cache.delete(k); failures = 0; };
function tile(z: number, x: number, y: number, load: boolean): HTMLImageElement | null {
  const n = 2 ** z, k = `${z}/${((x % n) + n) % n}/${y}`;
  let i = cache.get(k);
  if (i) { cache.delete(k); cache.set(k, i); } else if (load) {
    i = new Image(); i.crossOrigin = 'anonymous';
    i.onload = () => { failures = 0; for (const f of waiting) f(); };
    i.onerror = () => { if (++failures === 3) onFail?.(); };
    i.src = `https://tile.openstreetmap.org/${k}.png`;
    cache.set(k, i);
    if (cache.size > 400) cache.delete(cache.keys().next().value!);
  }
  return i?.complete && i.naturalWidth ? i : null;
}
export const onTile = (f: () => void) => { waiting.add(f); };
/** Prévient que la carte peut être redessinée. */
export const tileArrived = () => { for (const f of waiting) f(); };

/**
 * Dessine la carte, nord en haut, dans un repère en mètres centré sur g (x vers l'est, y vers le sud).
 * view : zone visible en mètres ; px : pixels écran par mètre.
 */
export function drawMap(ctx: CanvasRenderingContext2D, g: Geo, view: { x0: number; y0: number; x1: number; y1: number }, px: number) {
  const M = metersPerUnit(g.lat), u = toUnit(g);
  let z = Math.max(0, Math.min(MAX_Z, Math.ceil(Math.log2((px * M) / 256) - 0.35)));
  const box = (q: number) => { const n = 2 ** q; return { n, a: Math.floor((u.x + view.x0 / M) * n), b: Math.floor((u.x + view.x1 / M) * n), c: Math.max(0, Math.floor((u.y + view.y0 / M) * n)), d: Math.min(n - 1, Math.floor((u.y + view.y1 / M) * n)) }; };
  let t = box(z);
  while (z > 0 && (t.b - t.a + 1) * (t.d - t.c + 1) > 90) t = box(--z);
  const size = M / t.n;
  for (let y = t.c; y <= t.d; y++) for (let x = t.a; x <= t.b; x++) {
    const X = (x / t.n - u.x) * M, Y = (y / t.n - u.y) * M;
    let img = tile(z, x, y, true), sx = 0, sy = 0, s = 256;
    // En attendant la tuile, on agrandit celle d'un niveau inférieur déjà chargée.
    for (let up = 1; !img && up <= Math.min(5, z); up++) { const k = 2 ** up; img = tile(z - up, Math.floor(x / k), Math.floor(y / k), false); if (img) { s = 256 / k; sx = (((x % k) + k) % k) * s; sy = (y % k) * s; } }
    if (img) ctx.drawImage(img, sx, sy, s, s, X, Y, size * 1.002, size * 1.002);
  }
}

/** Carte carrée, nord en haut, pour servir de sol à la vue 3D. */
export function mapPatch(canvas: HTMLCanvasElement, g: Geo, half: number, over?: (ctx: CanvasRenderingContext2D, view: { x0: number; y0: number; x1: number; y1: number }, px: number) => void) {
  const ctx = canvas.getContext('2d')!, k = canvas.width / (2 * half);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#e4e7e2'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(k, 0, 0, k, canvas.width / 2, canvas.height / 2);
  const view = { x0: -half, y0: -half, x1: half, y1: half };
  drawMap(ctx, g, view, k); over?.(ctx, view, k);
}
