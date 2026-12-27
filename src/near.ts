/**
 * Ce qui entoure la maison : bâtiments voisins (OpenStreetMap) et relief (altitudes Mapterhorn).
 * Tout est exprimé en mètres autour du point GPS, x vers l'est et y vers le sud.
 */
import { type Geo, metersPerUnit, toUnit } from './osm';
import { DEM, DEM_WORLD, loadHeights } from './terrain';
import type { Grove } from './model';
import type { DaySun, Sun } from './sun';

/** Distance jusqu'à laquelle un bâtiment est pris en compte. */
export const REACH = 200;
type Ring = [number, number][];
export interface Building { /** Contours en latitude, longitude ; les cours intérieures sont des contours comme les autres. */ rings: Ring[]; h: number; /** Hauteur absente d'OpenStreetMap, donc supposée. */ guess: boolean }
export interface Site { lat: number; lon: number; buildings: Building[]; /** Hauteur supposée des bâtiments sans donnée. */ typical: number; /** Hauteur de l'horizon en radians, tous les 2° depuis le nord vers l'est. */ horizon: number[]; altitude: number | null; /** Pente du terrain proche : mètres gagnés par mètre vers l'est et vers le sud. */ slope: [number, number]; /** Vrai une fois les bâtiments reçus, même s'il n'y en a aucun. */ listed: boolean; /** Terrain proche : voir readLand. */ land: number[] | null; /** Terrain lointain : voir readFar. */ far: number[] | null }

// ---- Bâtiments ----
interface Element { type: string; tags?: Record<string, string>; geometry?: { lat: number; lon: number }[]; members?: { type: string; geometry?: { lat: number; lon: number }[] }[] }
/** Raccorde bout à bout les tronçons d'un contour découpé en plusieurs lignes. */
function join(parts: Ring[]): Ring[] {
  const same = (a: [number, number], b: [number, number]) => a[0] === b[0] && a[1] === b[1], out: Ring[] = [], left = parts.filter((r) => r.length > 1).map((r) => r.slice());
  while (left.length) {
    const r = left.pop()!;
    while (!same(r[0], r.at(-1)!)) {
      const i = left.findIndex((q) => same(q[0], r.at(-1)!) || same(q.at(-1)!, r.at(-1)!));
      if (i < 0) break;
      const q = left.splice(i, 1)[0]; if (!same(q[0], r.at(-1)!)) q.reverse();
      r.push(...q.slice(1));
    }
    if (r.length > 3 && same(r[0], r.at(-1)!)) out.push(r.slice(0, -1));
  }
  return out;
}
export function readBuildings(els: Element[]): { buildings: Building[]; typical: number } {
  const out: Building[] = [], known: number[] = [];
  for (const e of els) {
    const t = e.tags ?? {};
    if (t.location === 'underground' || t.building === 'no') continue;
    const pts = (g?: { lat: number; lon: number }[]): Ring => (g ?? []).filter(Boolean).map((q) => [q.lat, q.lon]);
    const rings = join(e.type === 'relation' ? (e.members ?? []).filter((m) => m.type === 'way').map((m) => pts(m.geometry)) : [pts(e.geometry)]);
    if (!rings.length) continue;
    const num = (s?: string) => { const v = parseFloat((s ?? '').replace(',', '.')); return v > 0 && v < 900 ? v : 0; };
    // Trois mètres par étage, plus un mètre de toit ou d'acrotère.
    const h = num(t.height) || (num(t['building:levels']) ? num(t['building:levels']) * 3 + 1 : 0), small = /^(garage|garages|shed|hut|carport|greenhouse|roof)$/.test(t.building ?? '');
    if (h && !small) known.push(h);
    out.push({ rings, h: h || (small ? 3 : 0), guess: !h });
  }
  known.sort((a, b) => a - b);
  const typical = known.length >= 5 ? known[known.length >> 1] : 6;
  for (const b of out) b.h ||= typical;
  return { buildings: out, typical };
}
async function fetchBuildings(g: Geo) {
  const at = `(around:${REACH + 50},${g.lat.toFixed(5)},${g.lon.toFixed(5)})`;
  const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: `[out:json][timeout:25];(way[building]${at};relation[building]${at};);out tags geom;` }), signal: AbortSignal.timeout(35000) });
  if (!r.ok) throw new Error(`Overpass ${r.status}`);
  return readBuildings((await r.json()).elements);
}

// ---- Relief ----
type Height = (x: number, y: number) => number;
const DEG = Math.PI / 180, EARTH_R = 6371000;
/** Altitude autour du point, bonne jusqu'à `reach` mètres ; descend d'un zoom tant que le lieu n'est pas couvert. */
async function terrain(g: Geo, zoom: number, reach: number): Promise<Height> {
  for (let z = zoom; ; z--) {
    const n = 2 ** z, u = toUnit(g), M = metersPerUnit(g.lat), px = DEM * n, x0 = Math.floor((u.x - reach / M) * n), x1 = Math.floor((u.x + reach / M) * n), y0 = Math.max(0, Math.floor((u.y - reach / M) * n)), y1 = Math.min(n - 1, Math.floor((u.y + reach / M) * n));
    const got = await Promise.all(Array.from({ length: (x1 - x0 + 1) * (y1 - y0 + 1) }, (_, i) => loadHeights(z, x0 + (i % (x1 - x0 + 1)), y0 + Math.floor(i / (x1 - x0 + 1)))));
    if (z > DEM_WORLD && got.includes(null)) continue;
    const at = (i: number, j: number) => { const a = Math.floor(i / DEM), b = Math.floor(j / DEM), d = a < x0 || a > x1 || b < y0 || b > y1 ? null : got[(b - y0) * (x1 - x0 + 1) + a - x0]; return d ? d[(j - b * DEM) * DEM + i - a * DEM] : 0; };
    return (x, y) => {
      const a = (u.x + x / M) * px - 0.5, b = (u.y + y / M) * px - 0.5, i = Math.floor(a), j = Math.floor(b), f = a - i, k = b - j;
      return (at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - k) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * k;
    };
  }
}
/** Profil de l'horizon et pente locale. On part de 150 m : plus près, c'est l'affaire du terrain en relief. */
export function readRelief(near: Height, far: Height): Pick<Site, 'horizon' | 'altitude' | 'slope'> {
  const eye = near(0, 0) + 1.5, horizon: number[] = [];
  for (let a = 0; a < 180; a++) {
    const s = Math.sin(a * 2 * DEG), c = -Math.cos(a * 2 * DEG); let best = 0;
    // La courbure de la Terre, un peu compensée par la réfraction, abaisse les sommets lointains.
    for (let d = 150; d < 25000; d *= 1.03) best = Math.max(best, ((d < 4000 ? near : far)(s * d, c * d) - eye - (0.87 * d * d) / (2 * EARTH_R)) / d);
    horizon.push(Math.round(Math.atan(best) * 1e4) / 1e4);
  }
  let sx = 0, sy = 0, n = 0;
  for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) { const h = near(i * 40, j * 40); sx += h * i * 40; sy += h * j * 40; n += (i * 40) ** 2; }
  return { horizon, altitude: Math.round(near(0, 0)), slope: [sx / n, sy / n] };
}

/** Pas et nombre de points par côté du terrain proche, qui couvre REACH mètres de chaque côté. */
export const LAND_STEP = 2.5, LAND_N = (2 * REACH) / LAND_STEP + 1;
/** Hauteurs du terrain proche en décimètres, par rapport au point GPS : des entiers prennent moins de place. */
export function readLand(h: Height): number[] {
  const o = h(0, 0);
  return Array.from({ length: LAND_N ** 2 }, (_, c) => Math.round((h((c % LAND_N) * LAND_STEP - REACH, Math.floor(c / LAND_N) * LAND_STEP - REACH) - o) * 10));
}
/**
 * Terrain lointain, pour le paysage : des carrés de plus en plus grands autour du terrain proche, jusqu'à 25 km.
 * Le premier suit exactement son bord ; chaque carré a le même nombre de points, donc le détail diminue avec la distance.
 */
export const FAR_RINGS = 124, FAR_N = 4 * (LAND_N - 1);
const GROW = 1.04;
/** Largeur du fondu entre les altitudes fines et celles du paysage. */
const EDGE = 150;
export const farReach = (ring: number) => REACH * GROW ** ring;
/** Le terrain lointain se découpe en trois couronnes, chacune avec sa propre image de carte. */
export const BELTS = [0, 41, 82, FAR_RINGS - 1];
/** Demi-côté de l'image de carte de chaque couronne, en mètres. */
export const BELT_HALF = BELTS.slice(1).map(farReach);
/** Point k d'un carré de côté 2, en partant du coin nord-ouest vers l'est. */
export function farPoint(k: number): [number, number] {
  const n = LAND_N - 1, t = ((k % n) / n) * 2 - 1;
  return ([[t, -1], [1, t], [-t, 1], [-1, -t]] as [number, number][])[Math.floor(k / n) % 4];
}
/** Hauteurs du terrain lointain en décimètres, dans le même repère que readLand : close, near et far sont de moins en moins fins. */
export function readFar(close: Height, near: Height, far: Height): number[] {
  const o = close(0, 0), out: number[] = [];
  for (let j = 0; j < FAR_RINGS; j++) {
    // Les trois sources ne donnent pas tout à fait la même altitude : on passe de l'une à l'autre en douceur.
    const r = farReach(j), wide = Math.max(0, Math.min(1, (r - 3300) / 800)), fine = Math.max(0, 1 - (r - REACH) / EDGE);
    for (let k = 0; k < FAR_N; k++) {
      const [u, v] = farPoint(k), x = u * r, y = v * r, h = fine > 0 ? close(x, y) * fine + near(x, y) * (1 - fine) : (wide < 1 ? near(x, y) * (1 - wide) : 0) + (wide > 0 ? far(x, y) * wide : 0);
      out.push(Math.round((h - o - (j ? (0.87 * (x * x + y * y)) / (2 * EARTH_R) : 0)) * 10));
    }
  }
  return out;
}
/** Hauteur entre les points de readFar. */
function beyond(h: Float32Array, x: number, y: number): number {
  const r = Math.max(Math.abs(x), Math.abs(y)), n = LAND_N - 1, j = Math.max(0, Math.min(FAR_RINGS - 2, Math.floor(Math.log(r / REACH) / Math.log(GROW)))), f = Math.max(0, Math.min(1, (r - farReach(j)) / (farReach(j + 1) - farReach(j))));
  const u = x / r, v = y / r, at = v === -1 ? (u + 1) / 2 : u === 1 ? 1 + (v + 1) / 2 : v === 1 ? 2 + (1 - u) / 2 : 3 + (1 - v) / 2, k = Math.floor(at * n), g = at * n - k;
  const ring = (i: number) => h[i * FAR_N + (k % FAR_N)] * (1 - g) + h[i * FAR_N + ((k + 1) % FAR_N)] * g;
  return ring(j) * (1 - f) + ring(j + 1) * f;
}
/** Télécharge les alentours demandés. Un des deux services peut manquer : on garde alors l'autre, et ce que `old` contenait déjà. */
export async function fetchSite(g: Geo, want: { buildings: boolean; relief: boolean }, old: Site = { ...EMPTY_SITE, lat: g.lat, lon: g.lon }): Promise<{ site: Site; missing: ('buildings' | 'relief')[] }> {
  const relief = () => Promise.all([terrain(g, 12, 4300), terrain(g, 9, 25500), terrain(g, 15, REACH + EDGE + 5)]).then(([n, f, l]) => ({ ...readRelief(n, f), land: readLand(l), far: readFar(l, n, f) }));
  const [b, r] = await Promise.allSettled([want.buildings ? fetchBuildings(g).then((v) => ({ ...v, listed: true })) : {}, want.relief ? relief() : {}]);
  const missing = [...(b.status === 'rejected' ? ['buildings' as const] : []), ...(r.status === 'rejected' ? ['relief' as const] : [])];
  if (missing.length === Number(want.buildings) + Number(want.relief)) throw new Error('Les alentours');
  return { site: { ...old, ...(b.status === 'fulfilled' ? b.value : {}), ...(r.status === 'fulfilled' ? r.value : {}) }, missing };
}
/** Déplacement en mètres (est, sud) de a vers b. */
export function offset(a: Geo, b: Geo): [number, number] { const u = toUnit(a), v = toUnit(b), m = metersPerUnit(a.lat); return [(v.x - u.x) * m, (v.y - u.y) * m]; }

// ---- Ombres ----
export interface Solid { rings: Ring[]; /** Bas et haut par rapport au sol de la maison. */ base: number; top: number; guess: boolean }
/** Position et orientation de la maison dans son plan. */
export interface Frame { x: number; y: number; north: number; /** Hauteur du sol extérieur dans le plan. */ ground: number; /** Points semés sur l'emprise de la maison. */ foot: [number, number][]; /** Arbres plantés au pinceau, en coordonnées du plan. */ trees?: Grove[]; /** Terrain en relief : le sol suit les altitudes. */ relief?: boolean }
export const EMPTY_SITE: Site = { lat: 0, lon: 0, buildings: [], typical: 6, horizon: [], altitude: null, slope: [0, 0], listed: false, land: null, far: null };
type Blocks = (x: number, y: number, h: number) => boolean;
const RISE = 32;

function inside(rings: Ring[], x: number, y: number) {
  let on = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) on = !on;
  return on;
}

/** Hauteur entre les points de readLand. Chaque case est coupée en deux triangles, comme la surface dessinée en 3D. */
function between(h: Float32Array, x: number, y: number): number {
  const a = Math.max(0, Math.min(LAND_N - 1.001, (x + REACH) / LAND_STEP)), b = Math.max(0, Math.min(LAND_N - 1.001, (y + REACH) / LAND_STEP)), i = Math.floor(a), j = Math.floor(b), u = a - i, v = b - j, c = j * LAND_N + i;
  return u + v < 1 ? h[c] + (h[c + 1] - h[c]) * u + (h[c + LAND_N] - h[c]) * v : h[c + LAND_N + 1] + (h[c + LAND_N] - h[c + LAND_N + 1]) * (1 - u) + (h[c + 1] - h[c + LAND_N + 1]) * (1 - v);
}

export class Around {
  readonly solids: Solid[] = [];
  /** Hauteur bâtie par case d'un mètre. */
  private top = new Float32Array((2 * REACH) ** 2); private solid = new Uint8Array((2 * REACH) ** 2); private max = 0;
  private cos: number; private sin: number;
  /** Nœuds où l'on connaît la hauteur d'ombre, dans un disque autour de la maison. */
  private step = 1.25; private n: number; private R: number;
  private shades = new Map<string, Float32Array>(); private rises = new Map<number, Float32Array>();
  /** Hauteur du sol par rapport à celui de la maison, aux points de readLand ; null si le terrain est supposé plat. */
  readonly land: Float32Array | null = null; readonly far: Float32Array | null = null; private min = 0;
  private grounds: Float32Array | null = null;
  private last: { sun: Sun; fn: Blocks | null } | null = null;

  constructor(readonly site: Site, geo: Geo, private frame: Frame, reach: number) {
    const a = (frame.north * Math.PI) / 180; this.cos = Math.cos(a); this.sin = Math.sin(a);
    const foot = frame.foot.map(([x, y]) => this.toGeo(x, y)), S = 2 * REACH;
    this.R = reach + Math.max(4, ...foot.map(([x, y]) => Math.hypot(x, y))); this.n = Math.ceil((2 * this.R) / this.step) + 2;
    const raw = site.land?.length === LAND_N ** 2 ? Float32Array.from(site.land, (v) => v / 10) : null, spots = foot.length ? foot : [[0, 0] as [number, number]];
    let level = 0;
    if (raw) { const o = level = spots.reduce((s, [x, y]) => s + between(raw, x, y), 0) / spots.length; for (let c = 0; c < raw.length; c++) raw[c] -= o; }
    if (raw && frame.relief) {
      // La maison est posée sur une terrasse plane, raccordée en pente douce : son niveau exact par rapport au terrain n'est pas connu.
      this.land = raw.slice(); if (site.far?.length === FAR_RINGS * FAR_N) this.far = Float32Array.from(site.far, (v) => v / 10 - level);
      for (let c = 0; c < raw.length; c++) { const x = (c % LAND_N) * LAND_STEP - REACH, y = Math.floor(c / LAND_N) * LAND_STEP - REACH, d = Math.min(...spots.map(([a, b]) => Math.hypot(a - x, b - y))), t = Math.max(0, Math.min(1, (d - 4.5) / 6)); this.land[c] *= t * t * (3 - 2 * t); }
      for (let c = 0; c < S * S; c++) { this.top[c] = between(this.land, (c % S) + 0.5 - REACH, Math.floor(c / S) + 0.5 - REACH); this.min = Math.min(this.min, this.top[c]); }
    }
    for (const b of site.buildings) {
      const rings = b.rings.map((r) => r.map(([lat, lon]) => offset(geo, { lat, lon }) as [number, number])), all = rings.flat();
      if (!all.some(([x, y]) => Math.abs(x) < REACH && Math.abs(y) < REACH)) continue;
      // La maison étudiée figure en général elle-même sur la carte : on ne la compte pas comme voisine.
      if (foot.length && foot.filter(([x, y]) => inside(rings, x, y)).length > foot.length * 0.25) continue;
      const cx = all.reduce((s, q) => s + q[0], 0) / all.length, cy = all.reduce((s, q) => s + q[1], 0) / all.length, base = this.land ? between(this.land, cx, cy) : raw ? between(raw, cx, cy) : site.slope[0] * cx + site.slope[1] * cy;
      const solid = { rings, base, top: base + b.h, guess: b.guess }; this.solids.push(solid);
      if (solid.top <= this.min) continue;
      const ys = all.map((q) => q[1]);
      for (let j = Math.max(0, Math.floor(Math.min(...ys) + REACH)); j < Math.min(S, Math.ceil(Math.max(...ys) + REACH)); j++) {
        const y = j + 0.5 - REACH, xs: number[] = [];
        for (const r of rings) for (let i = 0, k = r.length - 1; i < r.length; k = i++) if (r[i][1] > y !== r[k][1] > y) xs.push(((r[k][0] - r[i][0]) * (y - r[i][1])) / (r[k][1] - r[i][1]) + r[i][0]);
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2) for (let i = Math.max(0, Math.round(xs[k] + REACH)); i < Math.min(S, Math.round(xs[k + 1] + REACH)); i++) { this.top[j * S + i] = Math.max(this.top[j * S + i], solid.top); this.solid[j * S + i] = 1; }
      }
    }
    for (const g of frame.trees ?? []) {
      const [x, y] = this.toGeo(g.x, g.y), h = g.h + this.lift(x, y);
      for (let j = Math.max(0, Math.floor(y - g.r + REACH)); j < Math.min(S, y + g.r + REACH); j++) for (let i = Math.max(0, Math.floor(x - g.r + REACH)); i < Math.min(S, x + g.r + REACH); i++) if (Math.hypot(i + 0.5 - REACH - x, j + 0.5 - REACH - y) <= g.r) this.top[j * S + i] = Math.max(this.top[j * S + i], h);
    }
    // Un voisin dessiné un peu trop près ne doit pas entrer dans la maison.
    for (const [x, y] of foot) for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const i = Math.floor(x + REACH) + u, j = Math.floor(y + REACH) + v; if (i >= 0 && j >= 0 && i < S && j < S) { this.top[j * S + i] = 0; this.solid[j * S + i] = 0; } }
    for (const v of this.top) if (v > this.max) this.max = v;
  }
  private lift(x: number, y: number) { return !this.land ? 0 : this.far && Math.max(Math.abs(x), Math.abs(y)) > REACH ? beyond(this.far, x, y) : between(this.land, x, y); }
  /** Hauteur du sol en un point du plan, par rapport au sol de la maison. */
  groundAt(x: number, y: number) { return this.land ? this.lift(...this.toGeo(x, y)) : 0; }
  private toGeo(x: number, y: number): [number, number] { const u = x - this.frame.x, v = y - this.frame.y; return [u * this.cos + v * this.sin, -u * this.sin + v * this.cos]; }
  private cell(x: number, y: number) { const i = Math.floor(x + REACH), j = Math.floor(y + REACH), S = 2 * REACH; return i < 0 || j < 0 || i >= S || j >= S ? -1 : j * S + i; }
  private height(x: number, y: number) { const c = this.cell(x, y); return c < 0 ? this.min : this.top[c]; }
  /** Vrai si ce point du plan est dans un bâtiment voisin. */
  built(x: number, y: number) { const [a, b] = this.toGeo(x, y); const c = this.cell(a, b); return c >= 0 && this.solid[c] > 0; }
  /** Hauteur de l'horizon dans cette direction, en radians. */
  horizon(az: number) { const h = this.site.horizon; if (!h.length) return 0; const k = ((((az / DEG) % 360) + 360) % 360) / 2, i = Math.floor(k); return h[i % 180] * (1 - k + i) + h[(i + 1) % 180] * (k - i); }
  /** Le soleil est levé, mais encore derrière le relief. */
  hidden(sun: Sun) { return sun.alt > 0 && sun.alt < this.horizon(sun.az); }

  private sample(f: Float32Array, o: number, x: number, y: number) {
    const n = this.n, a = Math.max(0, Math.min(n - 1.001, (x + this.R) / this.step)), b = Math.max(0, Math.min(n - 1.001, (y + this.R) / this.step)), i = Math.floor(a), j = Math.floor(b), u = a - i, v = b - j, c = o + j * n + i;
    return (f[c] * (1 - u) + f[c + 1] * u) * (1 - v) + (f[c + n] * (1 - u) + f[c + n + 1] * u) * v;
  }
  private march(fn: (x: number, y: number, c: number) => void) {
    const lim = (this.R + 2) ** 2;
    for (let j = 0; j < this.n; j++) for (let i = 0; i < this.n; i++) { const x = i * this.step - this.R, y = j * this.step - this.R; if (x * x + y * y < lim) fn(x, y, j * this.n + i); }
  }
  /** Test d'ombre pour une position du soleil, ou null si rien ne le cache. */
  blocks(sun: Sun): Blocks | null {
    if (this.last?.sun === sun) return this.last.fn;
    let fn: Blocks | null = null;
    if (this.hidden(sun)) fn = () => true;
    else if (this.max > 0 && sun.alt > 0) {
      const id = `${sun.az.toFixed(4)}/${sun.alt.toFixed(4)}`;
      let f = this.shades.get(id);
      if (!f) {
        // Pour chaque nœud, on avance vers le soleil : hauteur sous laquelle on est à l'ombre d'un voisin.
        const g = new Float32Array(this.n * this.n), dx = Math.sin(sun.az), dy = -Math.cos(sun.az), tan = Math.tan(sun.alt), end = Math.min(REACH * 1.4, (this.max - this.min) / tan), low = this.min, first = this.land ? 1.5 : 0.5;
        this.march((x, y, c) => { let best = low; for (let t = first; t < end; t += Math.max(1, t * 0.03)) { const h = this.height(x + dx * t, y + dy * t) - t * tan; if (h > best) best = h; } g[c] = best; });
        if (this.shades.size > 400) this.shades.clear();
        this.shades.set(id, (f = g));
      }
      const s = f, ground = this.frame.ground;
      fn = (x, y, h) => { const [a, b] = this.toGeo(x, y); return this.sample(s, 0, a, b) > (this.land ? h - ground + 0.15 : Math.max(0.05, h - ground)); };
    }
    this.last = { sun, fn };
    return fn;
  }
  /** Tangente de la hauteur où commence le ciel, vue de (x, y, h) dans une direction du plan. */
  rise(x: number, y: number, h: number, dx: number, dy: number): number { return this.skyline(Math.max(this.land ? -Infinity : 0, Math.round((h - this.frame.ground) * 2) / 2), x, y, dx, dy); }
  /** De même au ras du sol, qu'il soit plat ou en pente. */
  riseGround(x: number, y: number, dx: number, dy: number): number { return this.skyline(this.land ? NaN : 0, x, y, dx, dy); }
  /** z : hauteur au-dessus du sol de la maison, ou NaN pour suivre le terrain. */
  private skyline(z: number, x: number, y: number, dx: number, dy: number): number {
    const n2 = this.n * this.n, own = Number.isNaN(z);
    let f = this.rises.get(z);
    if (!f) {
      const g = new Float32Array(n2 * RISE);
      for (let k = 0; k < RISE; k++) {
        const az = (k / RISE) * 2 * Math.PI, sx = Math.sin(az), sy = -Math.cos(az), far = Math.tan(this.horizon(az));
        if (own && !this.grounds) { const e = (this.grounds = new Float32Array(n2)); this.march((a, b, c) => { e[c] = this.lift(a, b) + 0.15; }); }
        this.march((a, b, c) => { const from = own ? this.grounds![c] : z; let best = far; if (this.max > from) for (let t = 0.75; t < REACH; t += Math.max(1.5, t * 0.06)) { const v = (this.height(a + sx * t, b + sy * t) - from) / t; if (v > best) best = v; } g[k * n2 + c] = best; });
      }
      if (this.rises.size > 12) this.rises.clear();
      this.rises.set(z, (f = g));
    }
    const [a, b] = this.toGeo(x, y), ex = dx * this.cos + dy * this.sin, ey = -dx * this.sin + dy * this.cos, k = Math.round((Math.atan2(ex, -ey) / (2 * Math.PI)) * RISE + RISE) % RISE;
    return this.sample(f, k * n2, a, b);
  }
  /** Minutes de soleil que le relief seul retire à cette journée. */
  lostMinutes(day: DaySun) { let n = 0; for (let m = 0; m < 1440; m += 2) if (this.hidden(day.at(m))) n += 2; return n; }
}
