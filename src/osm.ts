/** Fond de carte : OpenStreetMap ou photos. Les tuiles ne sont demandées que pour la zone affichée, une fois la carte activée. */
const EARTH = 40075016.686, MAX_Z = 19;
export interface Geo { lat: number; lon: number }

/** Mercator : le monde entier tient dans [0, 1] × [0, 1], y vers le sud. */
export const toUnit = ({ lat, lon }: Geo) => ({ x: (lon + 180) / 360, y: (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2 });
export const fromUnit = (x: number, y: number): Geo => ({ lon: ((((x % 1) + 1) % 1) * 360) - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * Math.max(0.002, Math.min(0.998, y))))) * 180) / Math.PI });
/** Mètres réels par unité de Mercator à cette latitude. */
export const metersPerUnit = (lat: number) => EARTH * Math.cos((lat * Math.PI) / 180);
export function moved(g: Geo, east: number, north: number): Geo { const u = toUnit(g), m = metersPerUnit(g.lat); return fromUnit(u.x + east / m, u.y - north / m); }

/** Dessin d'OpenStreetMap, ou photos vues du ciel. */
export type Base = 'plan' | 'photo';
type Source = 'osm' | 'ign' | 's2';
const URLS: Record<Source, (z: number, x: number, y: number) => string> = {
  osm: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  // Photos aériennes de l'IGN, d'environ 20 cm par pixel : la France, et une vue grossière du reste.
  ign: (z, x, y) => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`,
  // Le monde entier par satellite, à 10 m par pixel.
  s2: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${z}/${y}/${x}.jpg`,
};
/** Zoom au-delà duquel la photo Sentinel-2 n'apporte plus aucun détail. */
const S2_MAX = 14;
/** Hors de France, l'IGN répond par un refus ou par une image toute blanche, reconnaissable à son poids. */
const BLANK = 1700;

/** 'none' : pas d'image à cet endroit ; 'fail' : le réseau n'a pas répondu. */
const cache = new Map<string, HTMLImageElement | 'wait' | 'none' | 'fail'>();
const waiting = new Set<() => void>();
let failures = 0, onFail: (() => void) | null = null;
export const onTileFailure = (f: () => void) => { onFail = f; };
export const resetTiles = () => { for (const [k, i] of cache) if (i === 'fail') cache.delete(k); failures = 0; };
function show(k: string, src: string) {
  const i = new Image(); i.crossOrigin = 'anonymous';
  const free = () => { if (src.startsWith('blob:')) URL.revokeObjectURL(src); };
  i.onload = () => { free(); failures = 0; cache.set(k, i); tileArrived(); };
  i.onerror = () => { free(); failed(k); };
  i.src = src;
}
function failed(k: string) { cache.set(k, 'fail'); if (++failures === 3) onFail?.(); }
async function photo(k: string, url: string) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(25000) }), b = r.ok ? await r.blob() : null;
    if (b && b.size > BLANK) show(k, URL.createObjectURL(b));
    else if (b || r.status === 404) { cache.set(k, 'none'); tileArrived(); } else failed(k);
  } catch { failed(k); }
}
function tile(s: Source, z: number, x: number, y: number, load: boolean): HTMLImageElement | 'none' | null {
  const n = 2 ** z, col = ((x % n) + n) % n, k = `${s}/${z}/${col}/${y}`, i = cache.get(k);
  if (i) { cache.delete(k); cache.set(k, i); } else if (load) {
    cache.set(k, 'wait');
    if (cache.size > 700) cache.delete(cache.keys().next().value!);
    if (s === 'ign') void photo(k, URLS.ign(z, col, y)); else show(k, URLS[s](z, col, y));
  }
  return i === 'wait' || i === 'fail' || !i ? null : i;
}
/** Tuile demandée, ou à défaut le morceau agrandi d'une tuile plus large déjà chargée. */
function piece(s: Source, z: number, x: number, y: number, max = z): { img: HTMLImageElement; sx: number; sy: number; s: number } | 'none' | null {
  const drop = Math.max(0, z - max);
  for (let up = drop; up <= Math.min(drop + 5, z); up++) {
    const k = 2 ** up, img = tile(s, z - up, Math.floor(x / k), Math.floor(y / k), up === drop);
    if (img === 'none' && up === drop) return 'none';
    if (img && img !== 'none') { const q = 256 / k; return { img, sx: (((x % k) + k) % k) * q, sy: (y % k) * q, s: q }; }
  }
  return null;
}
export const onTile = (f: () => void) => { waiting.add(f); };
/** Prévient que la carte peut être redessinée. */
export const tileArrived = () => { for (const f of waiting) f(); };

/**
 * Dessine la carte, nord en haut, dans un repère en mètres centré sur g (x vers l'est, y vers le sud).
 * view : zone visible en mètres ; px : pixels écran par mètre.
 */
export function drawMap(ctx: CanvasRenderingContext2D, g: Geo, view: { x0: number; y0: number; x1: number; y1: number }, px: number, base: Base = 'plan') {
  const M = metersPerUnit(g.lat), u = toUnit(g);
  let z = Math.max(0, Math.min(MAX_Z, Math.ceil(Math.log2((px * M) / 256) - 0.35)));
  const box = (q: number) => { const n = 2 ** q; return { n, a: Math.floor((u.x + view.x0 / M) * n), b: Math.floor((u.x + view.x1 / M) * n), c: Math.max(0, Math.floor((u.y + view.y0 / M) * n)), d: Math.min(n - 1, Math.floor((u.y + view.y1 / M) * n)) }; };
  let t = box(z);
  while (z > 0 && (t.b - t.a + 1) * (t.d - t.c + 1) > 90) t = box(--z);
  const size = M / t.n;
  for (let y = t.c; y <= t.d; y++) for (let x = t.a; x <= t.b; x++) {
    const X = (x / t.n - u.x) * M, Y = (y / t.n - u.y) * M;
    let q = piece(base === 'photo' ? 'ign' : 'osm', z, x, y);
    if (q === 'none') q = piece('s2', z, x, y, S2_MAX);
    if (q && q !== 'none') ctx.drawImage(q.img, q.sx, q.sy, q.s, q.s, X, Y, size * 1.002, size * 1.002);
  }
}

/** Carte carrée, nord en haut, pour servir de sol à la vue 3D. */
export function mapPatch(canvas: HTMLCanvasElement, g: Geo, half: number, base: Base, over?: (ctx: CanvasRenderingContext2D, view: { x0: number; y0: number; x1: number; y1: number }, px: number) => void) {
  const ctx = canvas.getContext('2d')!, k = canvas.width / (2 * half);
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#e4e7e2'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(k, 0, 0, k, canvas.width / 2, canvas.height / 2);
  const view = { x0: -half, y0: -half, x1: half, y1: half };
  drawMap(ctx, g, view, k, base); over?.(ctx, view, k);
}
