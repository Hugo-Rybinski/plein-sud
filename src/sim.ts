import { type Opening, type Project, type Wall, wallLength, wallThickness } from './model';
import { L } from './i18n';
import type { Around } from './near';
import { type RoofSolid, roofHit, roofRise, roofSolid, wallTop } from './roof';
import { type DaySun, type Sun, outdoorLux } from './sun';
import type { Probe } from './year';
import { samples } from './zones';

/** Hauteur du plan de travail, usuelle pour mesurer l'éclairement d'une pièce. */
export const WORK_PLANE = 0.8;
export const STEP = 10;

interface W { ax: number; ay: number; ux: number; uy: number; len: number; half: number; top: number; wall: Wall; ops: { a: number; b: number; lo: number; hi: number; tr: number; over: number; /** Côté extérieur du mur : +1, -1, ou 0 si indécis. */ side: number }[] }
interface Glazing { op: Opening; area: number; nx: number; ny: number; pts: { x: number; y: number; z: number }[]; /** Part du ciel vue par la vitre (1 = demi-ciel complet). */ sky: number }
export interface Room { id: number; name: string; area: number; cx: number; cy: number; windows: Glazing[]; samples: number[] }
export interface Grid { res: number; nx: number; ny: number; x0: number; y0: number; /** >0 : pièce, 0 : dehors, -1 : mur. */ label: Int16Array }
export interface Scene { grid: Grid; rooms: Room[]; H: number; north: number; reflect: number; walls: W[]; roofs: RoofSolid[]; /** Hauteur du sol extérieur par rapport au plancher. */ ground: number; /** Voisins et relief, s'ils sont activés. */ around: Around | null; /** Cercle qui contient tout ce qui est dessiné, et son point le plus haut. */ bound: { x: number; y: number; r: number; top: number } }

const MAXG = 256;
const gT = new Float64Array(MAXG), gIn = new Float64Array(MAXG), gOut = new Float64Array(MAXG), gLo = new Float64Array(MAXG), gHi = new Float64Array(MAXG), gTr = new Float64Array(MAXG), gTop = new Float64Array(MAXG);
let gN = 0, gCap = 0;
/** Départ et direction du dernier rayon relevé, distance de sortie de la maison, et toits à tester ensuite. */
let gX = 0, gY = 0, gDx = 0, gDy = 0, gExit = 0, gRoofs: RoofSolid[] = [];

/** Nord du plan, en degrés, sachant qu'une flèche (dx, dy) du plan pointe vers l'azimut `bearing`, en degrés. */
export const northFrom = (dx: number, dy: number, bearing: number) => ((((Math.atan2(dx, -dy) * 180) / Math.PI - bearing) % 360) + 360) % 360;
export const planDir = (az: number, northDeg: number): [number, number] => {
  const a = az + (northDeg * Math.PI) / 180;
  return [Math.sin(a), -Math.cos(a)];
};

export function buildScene(p: Project, around: Around | null = null): Scene | null {
  const solid = p.walls.filter((w) => w.kind !== 'obstacle' && wallLength(w) > 0.05);
  if (solid.length < 3) return null;
  const xs = solid.flatMap((w) => [w.ax, w.bx]), ys = solid.flatMap((w) => [w.ay, w.by]);
  const x0 = Math.min(...xs) - 0.5, y0 = Math.min(...ys) - 0.5, ww = Math.max(...xs) + 0.5 - x0, hh = Math.max(...ys) + 0.5 - y0;
  const res = Math.max(0.1, Math.sqrt((ww * hh) / 20000));
  const nx = Math.ceil(ww / res), ny = Math.ceil(hh / res);
  const label = new Int16Array(nx * ny).fill(-2);
  for (const w of solid) {
    const half = Math.max(wallThickness(p, w) / 2, res * 0.75), len = wallLength(w), ux = (w.bx - w.ax) / len, uy = (w.by - w.ay) / len;
    const i0 = Math.max(0, Math.floor((Math.min(w.ax, w.bx) - half - x0) / res)), i1 = Math.min(nx - 1, Math.ceil((Math.max(w.ax, w.bx) + half - x0) / res));
    const j0 = Math.max(0, Math.floor((Math.min(w.ay, w.by) - half - y0) / res)), j1 = Math.min(ny - 1, Math.ceil((Math.max(w.ay, w.by) + half - y0) / res));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = x0 + (i + 0.5) * res - w.ax, py = y0 + (j + 0.5) * res - w.ay;
      const s = Math.max(0, Math.min(len, px * ux + py * uy));
      if (Math.hypot(px - s * ux, py - s * uy) <= half + 1e-9) label[j * nx + i] = -1;
    }
  }
  const stack: number[] = [];
  const fill = (start: number, v: number) => {
    let n = 0, sx = 0, sy = 0;
    label[start] = v; stack.push(start);
    while (stack.length) {
      const c = stack.pop()!, i = c % nx, j = (c - i) / nx;
      n++; sx += i; sy += j;
      if (i > 0 && label[c - 1] === -2) { label[c - 1] = v; stack.push(c - 1); }
      if (i < nx - 1 && label[c + 1] === -2) { label[c + 1] = v; stack.push(c + 1); }
      if (j > 0 && label[c - nx] === -2) { label[c - nx] = v; stack.push(c - nx); }
      if (j < ny - 1 && label[c + nx] === -2) { label[c + nx] = v; stack.push(c + nx); }
    }
    return { n, cx: x0 + (sx / n + 0.5) * res, cy: y0 + (sy / n + 0.5) * res };
  };
  fill(0, 0);
  for (let i = 0; i < nx; i++) for (const c of [i, (ny - 1) * nx + i]) if (label[c] === -2) fill(c, 0);
  const rooms: Room[] = [];
  for (let c = 0; c < label.length; c++) {
    if (label[c] !== -2) continue;
    const id = rooms.length + 1, f = fill(c, id), area = f.n * res * res;
    if (area < 0.5) { for (let k = 0; k < label.length; k++) if (label[k] === id) label[k] = -1; continue; }
    rooms.push({ id, name: '', area, cx: f.cx, cy: f.cy, windows: [], samples: [] });
  }
  const grid: Grid = { res, nx, ny, x0, y0, label };

  const step = Math.max(1, Math.round(0.35 / res));
  for (let j = 0; j < ny; j += step) for (let i = 0; i < nx; i += step) { const l = label[j * nx + i]; if (l > 0) rooms[l - 1].samples.push(x0 + (i + 0.5) * res, y0 + (j + 0.5) * res); }
  // Le centre d'une pièce en L peut tomber hors d'elle : on prend alors le point intérieur le plus proche.
  for (const r of rooms) {
    if (labelAt(grid, r.cx, r.cy) === r.id || !r.samples.length) continue;
    let best = Infinity, bx = r.cx, by = r.cy;
    for (let k = 0; k < r.samples.length; k += 2) { const d = Math.hypot(r.samples[k] - r.cx, r.samples[k + 1] - r.cy); if (d < best) { best = d; bx = r.samples[k]; by = r.samples[k + 1]; } }
    r.cx = bx; r.cy = by;
  }
  for (const r of rooms) r.name = p.names.find((n) => labelAt(grid, n.x, n.y) === r.id)?.name ?? `${L('Pièce', 'Room')} ${r.id}`;

  const roofs = p.roofs.map((r) => roofSolid(r, p));
  const walls: W[] = p.walls.filter((w) => wallLength(w) > 0.05).map((w) => {
    const len = wallLength(w);
    return {
      ax: w.ax, ay: w.ay, ux: (w.bx - w.ax) / len, uy: (w.by - w.ay) / len, len, half: wallThickness(p, w) / 2, wall: w,
      top: w.kind === 'obstacle' ? (w.height ?? 6) - p.elevation : wallTop(p, w, roofs),
      ops: p.openings.filter((o) => o.wall === w.id && o.trans > 0).map((o) => ({ a: o.pos - o.width / 2, b: o.pos + o.width / 2, lo: o.sill, hi: Math.min(p.ceiling, o.sill + o.height), tr: o.trans, over: o.overhang, side: 0 })),
    };
  });
  const scene: Scene = { grid, rooms, H: p.ceiling, north: p.north, reflect: p.reflect, walls, roofs, ground: -p.elevation, around, bound: { x: 0, y: 0, r: 0, top: 0 } };
  const eaves = roofs.flatMap((r) => r.pts), bx = [...walls.flatMap((w) => [w.ax, w.ax + w.ux * w.len]), ...eaves.map((q) => q.x)], by = [...walls.flatMap((w) => [w.ay, w.ay + w.uy * w.len]), ...eaves.map((q) => q.y)], b = scene.bound;
  b.x = (Math.min(...bx) + Math.max(...bx)) / 2; b.y = (Math.min(...by) + Math.max(...by)) / 2; b.top = Math.max(...walls.map((w) => w.top + ROOF), ...roofs.map((r) => r.top));
  b.r = Math.max(...bx.map((x, i) => Math.hypot(x - b.x, by[i] - b.y))) + 1 + Math.max(0, ...walls.flatMap((w) => w.ops.map((o) => o.over)));
  for (const w of walls) for (const o of w.ops) {
    if (!o.over) continue;
    const m = (o.a + o.b) / 2, d = Math.max(w.half, res) + res, at = (k: number) => labelAt(grid, w.ax + w.ux * m - w.uy * d * k, w.ay + w.uy * m + w.ux * d * k);
    o.side = at(1) === 0 ? 1 : at(-1) === 0 ? -1 : 0;
  }

  for (const o of p.openings) {
    const w = walls.find((v) => v.wall.id === o.wall);
    if (!w || w.wall.kind === 'obstacle' || o.trans <= 0) continue;
    const mx = w.ax + w.ux * o.pos, my = w.ay + w.uy * o.pos, off = Math.max(w.half, res) + res;
    for (const side of [1, -1]) {
      const nxo = -w.uy * side, nyo = w.ux * side; // vers l'extérieur
      const inner = labelAt(grid, mx - nxo * off, my - nyo * off), outer = labelAt(grid, mx + nxo * off, my + nyo * off);
      if (inner <= 0 || outer !== 0) continue;
      const hi = Math.min(p.ceiling, o.sill + o.height), pts = [];
      for (let a = 0; a < 5; a++) for (let b = 0; b < 3; b++) {
        const s = o.pos + o.width * ((a + 0.5) / 5 - 0.5);
        pts.push({ x: w.ax + w.ux * s - nxo * (w.half + 0.01), y: w.ay + w.uy * s - nyo * (w.half + 0.01), z: o.sill + (hi - o.sill) * ((b + 0.5) / 3) });
      }
      const g: Glazing = { op: o, area: o.width * Math.max(0, hi - o.sill), nx: nxo, ny: nyo, pts, sky: 0 };
      let sum = 0, full = 0;
      for (let a = 0; a < 24; a++) {
        const th = ((a + 0.5) / 24) * 2 * Math.PI, dx = Math.sin(th), dy = -Math.cos(th), c = dx * nxo + dy * nyo;
        if (c <= 0.02) continue;
        const pt = pts[7];
        gather(scene, pt.x, pt.y, dx, dy, pt.z);
        const rise = around ? around.rise(pt.x, pt.y, pt.z, dx, dy) : 0;
        for (let k = 0; k < 9; k++) { const al = ((k + 0.5) / 9) * (Math.PI / 2), wgt = c * Math.cos(al) ** 2; full += wgt; if (Math.tan(al) > rise && pass(pt.z, Math.tan(al)) > 0) sum += wgt; }
      }
      g.sky = full ? sum / full : 0;
      rooms[inner - 1].windows.push(g);
    }
  }
  return scene;
}

export function labelAt(g: Grid, x: number, y: number): number {
  const i = Math.floor((x - g.x0) / g.res), j = Math.floor((y - g.y0) / g.res);
  return i < 0 || j < 0 || i >= g.nx || j >= g.ny ? 0 : g.label[j * g.nx + i];
}

/** Relève tous les murs croisés par un rayon horizontal ; la hauteur du soleil est testée ensuite par pass(). */
function gather(s: Scene, x: number, y: number, dx: number, dy: number, h: number) {
  gN = 0; gX = x; gY = y; gDx = dx; gDy = dy; gRoofs = s.roofs;
  for (const w of s.walls) {
    const den = -dx * w.uy + dy * w.ux;
    if (Math.abs(den) < 1e-6) continue;
    const rx = w.ax - x, ry = w.ay - y, t = (-rx * w.uy + ry * w.ux) / den;
    if (t <= 1e-6) continue;
    const du = dx * w.ux + dy * w.uy, pos = t * du - (rx * w.ux + ry * w.uy);
    if (pos < -0.01 || pos > w.len + 0.01 || gN >= MAXG) continue;
    const dt = w.half / Math.abs(den), p0 = pos - dt * du, p1 = pos + dt * du;
    let k = gN++;
    while (k > 0 && gT[k - 1] > t) { gT[k] = gT[k - 1]; gIn[k] = gIn[k - 1]; gOut[k] = gOut[k - 1]; gLo[k] = gLo[k - 1]; gHi[k] = gHi[k - 1]; gTr[k] = gTr[k - 1]; gTop[k] = gTop[k - 1]; k--; }
    gT[k] = t; gTop[k] = w.top; gTr[k] = 0; gIn[k] = Math.max(0, t - dt); gOut[k] = t + dt;
    for (const o of w.ops) {
      if (Math.min(p0, p1) < o.a || Math.max(p0, p1) > o.b) continue;
      gTr[k] = o.tr; gLo[k] = o.lo; gHi[k] = o.hi; gOut[k] = t + (w.half + o.over) / Math.abs(den);
      break;
    }
  }
  // Le rayon doit sortir de la maison avant d'atteindre le plafond.
  gCap = -1;
  for (let k = 0; k < gN; k++) {
    const next = k + 1 < gN ? gT[k + 1] : gT[k] + 1.5;
    let out = false;
    for (const f of [0.5, 0.25, 0.75]) {
      const t = gT[k] + (next - gT[k]) * f, l = labelAt(s.grid, x + dx * t, y + dy * t);
      if (l !== -1) { out = l === 0; break; }
    }
    if (out) { gCap = (s.H - h) / gT[k]; gExit = 2 * gT[k] - gIn[k]; break; }
  }
}

function pass(h: number, tan: number): number {
  if (tan >= gCap) return 0;
  let tr = 1;
  for (let k = 0; k < gN; k++) {
    if (h + gT[k] * tan > gTop[k]) continue;
    if (!gTr[k] || h + gIn[k] * tan < gLo[k] || h + gOut[k] * tan > gHi[k]) return 0;
    tr *= gTr[k];
  }
  // Dehors, le rayon peut encore buter sur un débord ou sur un autre toit.
  for (const r of gRoofs) if (roofHit(r, gX, gY, h, gDx, gDy, tan, gExit)) return 0;
  return tr;
}

/** Part du soleil direct qui atteint un point (0 = à l'ombre). */
export function sunAtPoint(s: Scene, x: number, y: number, h: number, sun: Sun): number {
  if (sun.alt <= 0) return 0;
  const [dx, dy] = planDir(sun.az, s.north);
  gather(s, x, y, dx, dy, h);
  const v = pass(h, Math.tan(sun.alt));
  return v > 0 && s.around?.blocks(sun)?.(x, y, h) ? 0 : v;
}

/** Largeur de terrain étudiée autour de la maison, en mètres. */
export const MARGIN = 30;
/** Le toit dépasse un peu du plafond. */
const ROOF = 0.2;

export interface Field { nx: number; ny: number; res: number; x0: number; y0: number; data: Float32Array; /** Vrai là où la valeur a un sens. */ mask: Uint8Array; /** Heures de soleil, pour doser l'opacité de la carte des moments. */ weight?: Float32Array; /** Hauteur du sol par case, quand il n'est pas plat. */ h?: Float32Array }

function field(s: Scene, sub: number, fn: (x: number, y: number) => number): Field {
  const g = s.grid, nx = g.nx * sub, ny = g.ny * sub, res = g.res / sub;
  const data = new Float32Array(nx * ny), mask = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (g.label[Math.floor(j / sub) * g.nx + Math.floor(i / sub)] <= 0) continue;
    mask[j * nx + i] = 1;
    data[j * nx + i] = fn(g.x0 + (i + 0.5) * res, g.y0 + (j + 0.5) * res);
  }
  return { nx, ny, res, x0: g.x0, y0: g.y0, data, mask };
}

export const instantField = (s: Scene, sun: Sun, h = 0, sub = 2): Field => field(s, sub, sun.alt > 0 ? (x, y) => sunAtPoint(s, x, y, h, sun) : () => 0);

export const PERIODS = () => [L('Matin', 'Morning'), L('Milieu de journée', 'Midday'), L('Fin de journée', 'Evening')];
/** Matin, milieu ou fin de journée, selon l'écart au zénith : le milieu couvre deux heures de part et d'autre. */
export const periodOf = (min: number, noon: number) => { const d = ((((min - noon + 720) % 1440) + 1440) % 1440) - 720; return d < -120 ? 0 : d <= 120 ? 1 : 2; };

/** hours : heures de soleil direct ; moments : 1 à 3 selon la période qui en apporte le plus, 0 à l'ombre. */
export interface DayMaps { hours: Field; moments: Field }
/** Parcourt la journée une seule fois. lit(c) dit si la case c est au soleil pour la direction préparée par begin. */
export function dayMaps(base: Field, day: DaySun, step: number, begin: (sun: Sun) => (c: number) => boolean): DayMaps {
  const n = base.data.length, parts = PERIODS().map(() => new Float32Array(n)), hours = new Float32Array(n), moments = new Float32Array(n);
  for (const { min, sun } of sunSteps(day, step)) { const lit = begin(sun), part = parts[periodOf(min, day.noon)]; for (let c = 0; c < n; c++) if (base.mask[c] && lit(c)) part[c] += step / 60; }
  for (let c = 0; c < n; c++) {
    hours[c] = parts[0][c] + parts[1][c] + parts[2][c];
    if (hours[c]) moments[c] = 1 + parts.reduce((best, q, i) => (q[c] > parts[best][c] ? i : best), 0);
  }
  return { hours: { ...base, data: hours }, moments: { ...base, data: moments, weight: hours } };
}
/** Sol de la maison, et de quoi savoir si une de ses cases est au soleil. */
export function floorSun(s: Scene): { base: Field; begin: (sun: Sun) => (c: number) => boolean } {
  const f = field(s, 1, () => 0);
  return { base: f, begin: (sun) => {
    const [dx, dy] = planDir(sun.az, s.north), tan = Math.tan(sun.alt), near = s.around?.blocks(sun);
    return (c) => { const [x, y] = cellAt(f, c); gather(s, x, y, dx, dy, 0); return pass(0, tan) > 0 && !near?.(x, y, 0); };
  } };
}
export function hoursField(s: Scene, day: DaySun, step = STEP): DayMaps { const { base, begin } = floorSun(s); return dayMaps(base, day, step, begin); }

/** Horaires pendant lesquels un point du sol est au soleil. */
export const pointSpans = (s: Scene, day: DaySun, x: number, y: number): Span[] => spansWhere(day, (sun) => sunAtPoint(s, x, y, 0, sun) > 0);
/** Plages de la journée où la condition est vraie. */
export function spansWhere(day: DaySun, lit: (sun: Sun) => boolean, step = STEP): Span[] {
  const out: Span[] = [];
  for (const { min, sun } of sunSteps(day, step)) {
    if (!lit(sun)) continue;
    const from = min - step / 2, last = out.at(-1);
    if (last && last.to === from) last.to = from + step; else out.push({ from, to: from + step });
  }
  return clampSpans(out, day);
}
/** Le pas de calcul ne doit pas déborder du lever et du coucher. */
function clampSpans(r: Span[], day: DaySun): Span[] {
  if (day.rise !== null && day.set !== null && day.set > day.rise) for (const sp of r) { sp.from = Math.max(sp.from, day.rise); sp.to = Math.min(sp.to, day.set); }
  return r;
}

/** Part de la lumière du ciel reçue par chaque point du plan de travail (indépendante de l'heure). */
export function skyField(s: Scene): Field {
  const NA = 96, NH = 16, tans: number[] = [], wg: number[] = [];
  for (let k = 0; k < NH; k++) { const a = ((k + 0.5) / NH) * (Math.PI / 2); tans.push(Math.tan(a)); wg.push(Math.sin(a) * Math.cos(a)); }
  const total = wg.reduce((a, b) => a + b, 0) * NA;
  const dirs = Array.from({ length: NA }, (_, a) => [Math.sin((a / NA) * 2 * Math.PI), Math.cos((a / NA) * 2 * Math.PI)]);
  const f = field(s, 1, (x, y) => {
    let sum = 0;
    for (const [dx, dy] of dirs) {
      gather(s, x, y, dx, dy, WORK_PLANE);
      const rise = s.around ? s.around.rise(x, y, WORK_PLANE, dx, dy) : 0;
      for (let k = 0; k < NH && tans[k] < gCap; k++) if (tans[k] > rise) sum += wg[k] * pass(WORK_PLANE, tans[k]);
    }
    return sum / total;
  });
  // Lisse l'échantillonnage angulaire sans mélanger deux pièces.
  const src = f.data.slice(), L = s.grid.label;
  for (let j = 1; j < f.ny - 1; j++) for (let i = 1; i < f.nx - 1; i++) {
    const c = j * f.nx + i;
    if (!f.mask[c]) continue;
    let a = 0, n = 0;
    for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const k = c + v * f.nx + u; if (L[k] === L[c]) { a += src[k]; n++; } }
    f.data[c] = a / n;
  }
  return f;
}

/** Éclairement en lux au plan de travail : soleil direct + ciel + réflexions sur les parois. */
export function luxField(s: Scene, skyF: Field, sun: Sun, sky: Project['sky']): { field: Field; rooms: number[] } {
  const out = outdoorLux(sun.alt, sky), direct = out.sun * Math.max(0, Math.sin(sun.alt));
  const SUB = 2, f = instantField(s, sun, WORK_PLANE, SUB), gx = s.grid.nx;
  const cell = (c: number) => Math.floor(Math.floor(c / f.nx) / SUB) * gx + Math.floor((c % f.nx) / SUB);
  const L = s.grid.label, sums = s.rooms.map(() => 0), ns = s.rooms.map(() => 0);
  for (let c = 0; c < f.data.length; c++) if (f.mask[c]) { const g = cell(c), r = L[g] - 1; f.data[c] = f.data[c] * direct + skyF.data[g] * out.sky; sums[r] += f.data[c]; ns[r]++; }
  const refl = s.rooms.map((r, i) => bounce(s, r, sun, r.windows.map((w) => glazingSun(s, w, sun)), out, sums[i] / Math.max(1, ns[i])));
  for (let c = 0; c < f.data.length; c++) if (f.mask[c]) f.data[c] += refl[L[cell(c)] - 1];
  return { field: f, rooms: s.rooms.map((_, i) => sums[i] / Math.max(1, ns[i]) + refl[i]) };
}
/** Lumière rendue par les parois d'une pièce, en lux ; through : part de chaque vitre traversée par le soleil, mean : lux reçus en moyenne. */
function bounce(s: Scene, r: Room, sun: Sun, through: number[], out: { sun: number; sky: number }, mean: number): number {
  const [dx, dy] = planDir(sun.az, s.north), global = out.sun * Math.max(0, Math.sin(sun.alt)) + out.sky;
  let flux = 0;
  r.windows.forEach((w, k) => {
    const cos = Math.cos(sun.alt) * (dx * w.nx + dy * w.ny);
    const beam = cos > 0 && out.sun > 0 ? out.sun * cos * w.op.trans * through[k] : 0;
    flux += w.area * (beam + w.op.trans * (0.5 * out.sky * w.sky + 0.5 * 0.2 * global));
  });
  if (!r.windows.length) flux = mean * r.area;
  const surf = 2 * r.area + 4 * Math.sqrt(r.area) * s.H;
  return (flux * s.reflect) / (surf * (1 - s.reflect));
}
/** Points de mesure de la maison entière et de chaque pièce, pour suivre la lumière sur l'année. */
export function lightProbe(s: Scene, skyF: Field): Probe {
  const pts: { x: number; y: number; room: number; sky: number }[] = [], groups: Probe['groups'] = [];
  const add = (id: string, mask: Uint8Array, n: number) => groups.push({ id, pts: samples({ ...skyF, mask }, n).map((q) => { const c = Math.floor((q.y - skyF.y0) / skyF.res) * skyF.nx + Math.floor((q.x - skyF.x0) / skyF.res); return pts.push({ ...q, room: s.grid.label[c] - 1, sky: skyF.data[c] }) - 1; }) });
  add('house', skyF.mask, 400);
  s.rooms.forEach((r, i) => add(`room-${i}`, Uint8Array.from(s.grid.label, (v) => (v === r.id ? 1 : 0)), 80));
  return {
    groups, at: (sun) => {
      const lit = pts.map((q) => sunAtPoint(s, q.x, q.y, WORK_PLANE, sun)), through = s.rooms.map((r) => r.windows.map((w) => glazingSun(s, w, sun)));
      return (sky) => {
        const out = outdoorLux(sun.alt, sky), direct = out.sun * Math.sin(sun.alt), v = pts.map((q, c) => lit[c] * direct + q.sky * out.sky);
        const refl = s.rooms.map((r, i) => { const own = groups[i + 1].pts; return bounce(s, r, sun, through[i], out, own.reduce((a, c) => a + v[c], 0) / Math.max(1, own.length)); });
        return v.map((q, c) => q + refl[pts[c].room]);
      };
    },
  };
}

/** Fraction de la vitre traversée par le soleil. */
function glazingSun(s: Scene, w: Glazing, sun: Sun): number {
  if (sun.alt <= 0) return 0;
  const [dx, dy] = planDir(sun.az, s.north), tan = Math.tan(sun.alt);
  if (dx * w.nx + dy * w.ny <= 0) return 0;
  const near = s.around?.blocks(sun);
  let n = 0;
  for (const p of w.pts) {
    gather(s, p.x, p.y, dx, dy, p.z);
    if (pass(p.z, tan) > 0 && !near?.(p.x, p.y, p.z)) n++;
  }
  return n / w.pts.length;
}

export function* sunSteps(day: DaySun, step: number): Generator<{ min: number; sun: Sun }> {
  for (let min = step / 2; min < 1440; min += step) { const sun = day.at(min); if (sun.alt > 0) yield { min, sun }; }
}

/** Le soleil entre dans la pièce s'il traverse au moins 10 % d'une vitre, ou s'il touche le sol par une porte ouverte. */
export function roomSunny(s: Scene, r: Room, sun: Sun): boolean {
  if (sun.alt <= 0) return false;
  for (const w of r.windows) if (glazingSun(s, w, sun) >= 0.1) return true;
  // Deux points du semis valent environ 0,25 m² de sol éclairé.
  let lit = 0;
  for (let k = 0; k < r.samples.length; k += 2) if (sunAtPoint(s, r.samples[k], r.samples[k + 1], 0, sun) > 0 && ++lit >= 2) return true;
  return false;
}

export interface Span { from: number; to: number }
export function roomSpans(s: Scene, day: DaySun, step = STEP): Span[][] { return s.rooms.map((r) => spansWhere(day, (sun) => roomSunny(s, r, sun), step)); }
export const spanHours = (sp: Span[]) => sp.reduce((a, b) => a + b.to - b.from, 0) / 60;

// ---- Dehors : la maison est un volume plein qui porte son ombre sur le terrain.

/** Tangente de la hauteur au-dessus de laquelle le ciel est dégagé dans cette direction. */
function skyline(s: Scene, x: number, y: number, dx: number, dy: number, z: number): number {
  let best = 0;
  for (const w of s.walls) {
    const den = -dx * w.uy + dy * w.ux;
    if (Math.abs(den) < 1e-6) continue;
    const rx = w.ax - x, ry = w.ay - y, t = (-rx * w.uy + ry * w.ux) / den;
    if (t <= 1e-6) continue;
    const pos = t * (dx * w.ux + dy * w.uy) - (rx * w.ux + ry * w.uy);
    if (pos < -w.half || pos > w.len + w.half) continue;
    const top = w.wall.kind === 'obstacle' ? w.top : w.top + ROOF;
    // La face la plus proche du point fait l'ombre la plus haute.
    best = Math.max(best, (top - z) / Math.max(0.01, t - w.half / Math.abs(den)));
  }
  return best;
}
/** Balcons, casquettes et débords au-dessus des ouvertures : ils ombragent la terrasse sans cacher l'horizon. */
function underOverhang(s: Scene, x: number, y: number, dx: number, dy: number, tan: number, z: number): boolean {
  for (const w of s.walls) for (const o of w.ops) {
    if (!o.over || !o.side || o.hi <= z) continue;
    const t = (o.hi - z) / tan, px = x + dx * t - w.ax, py = y + dy * t - w.ay, along = px * w.ux + py * w.uy, off = (-px * w.uy + py * w.ux) * o.side;
    if (along >= o.a - 0.5 && along <= o.b + 0.5 && off >= 0 && off <= w.half + o.over) return true;
  }
  return false;
}
/** Hauteur du sol extérieur, qui suit le terrain s'il est en relief. */
const groundAt = (s: Scene, x: number, y: number) => s.ground + (s.around?.groundAt(x, y) ?? 0);
export function sunOutside(s: Scene, x: number, y: number, sun: Sun, z = groundAt(s, x, y)): boolean {
  if (sun.alt <= 0) return false;
  const [dx, dy] = planDir(sun.az, s.north), tan = Math.tan(sun.alt);
  if (s.around?.blocks(sun)?.(x, y, z)) return false;
  // Loin de la maison, la plupart des rayons passent à côté ou au-dessus : inutile d'examiner chaque mur.
  const b = s.bound, u = b.x - x, v = b.y - y, t = u * dx + v * dy;
  if (t < -b.r || Math.abs(u * dy - v * dx) > b.r || (t - b.r) * tan > b.top - z) return true;
  return tan > skyline(s, x, y, dx, dy, z) && !underOverhang(s, x, y, dx, dy, tan, z) && !s.roofs.some((r) => roofHit(r, x, y, z, dx, dy, tan));
}

const outBases = new WeakMap<Scene, Field>(), outSkies = new WeakMap<Scene, Field>();
function outBase(s: Scene): Field {
  let f = outBases.get(s);
  if (!f) {
    const g = s.grid, w = g.nx * g.res + 2 * MARGIN, h = g.ny * g.res + 2 * MARGIN, res = Math.max(0.2, Math.sqrt((w * h) / 60000)), nx = Math.ceil(w / res), ny = Math.ceil(h / res);
    f = { nx, ny, res, x0: g.x0 - MARGIN, y0: g.y0 - MARGIN, data: new Float32Array(nx * ny), mask: new Uint8Array(nx * ny) };
    for (let c = 0; c < f.mask.length; c++) { const [x, y] = cellAt(f, c); f.mask[c] = withinMargin(x, y, g.x0, g.y0, g.x0 + g.nx * g.res, g.y0 + g.ny * g.res) && labelAt(g, x, y) === 0 && !s.around?.built(x, y) ? 1 : 0; }
    if (s.around?.land) { f.h = new Float32Array(nx * ny); for (let c = 0; c < f.h.length; c++) f.h[c] = groundAt(s, ...cellAt(f, c)) + 0.03; }
    outBases.set(s, f);
  }
  return { ...f, data: new Float32Array(f.data.length) };
}
/** Le terrain étudié s'arrête à la même distance tout autour de la maison. */
export const withinMargin = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => Math.hypot(Math.max(0, x0 - x, x - x1), Math.max(0, y0 - y, y - y1)) <= MARGIN;
export const cellAt = (f: Field, c: number): [number, number] => [f.x0 + ((c % f.nx) + 0.5) * f.res, f.y0 + (Math.floor(c / f.nx) + 0.5) * f.res];

export function outdoorInstant(s: Scene, sun: Sun): Field {
  const f = outBase(s);
  if (sun.alt > 0) for (let c = 0; c < f.data.length; c++) if (f.mask[c] && sunOutside(s, ...cellAt(f, c), sun, f.h?.[c] ?? s.ground)) f.data[c] = 1;
  return f;
}
export function outdoorHours(s: Scene, day: DaySun, step: number): DayMaps {
  const f = outBase(s);
  return dayMaps(f, day, step, (sun) => (c) => sunOutside(s, ...cellAt(f, c), sun, f.h?.[c] ?? s.ground));
}
export function outdoorLight(s: Scene, sun: Sun, sky: Project['sky']): Field {
  let k = outSkies.get(s);
  if (!k) {
    k = outBase(s);
    const N = 32, dirs = Array.from({ length: N }, (_, a) => [Math.sin((a / N) * 2 * Math.PI), Math.cos((a / N) * 2 * Math.PI)]);
    // Ciel uniforme : au-dessus d'un masque de hauteur a, le sol reçoit cos²(a) de la lumière du ciel.
    for (let c = 0; c < k.data.length; c++) if (k.mask[c]) { const [x, y] = cellAt(k, c); let v = 0; for (const [dx, dy] of dirs) v += 1 / (1 + Math.max(skyline(s, x, y, dx, dy, k.h?.[c] ?? s.ground), ...s.roofs.map((r) => roofRise(r, x, y, k!.h?.[c] ?? s.ground, dx, dy)), s.around ? s.around.riseGround(x, y, dx, dy) : 0) ** 2); k.data[c] = v / N; }
    outSkies.set(s, k);
  }
  return lightOn(outdoorInstant(s, sun), k, sun, sky);
}
/** Transforme une carte soleil / ombre en lux, sans vitre ni reflets. */
export function lightOn(f: Field, skyF: Field, sun: Sun, sky: Project['sky']): Field {
  const o = outdoorLux(sun.alt, sky), direct = o.sun * Math.max(0, Math.sin(sun.alt));
  for (let c = 0; c < f.data.length; c++) if (f.mask[c]) f.data[c] = f.data[c] * direct + skyF.data[c] * o.sky;
  return f;
}
/** Horaires de soleil d'un point du terrain. */
export const outdoorSpans = (s: Scene, day: DaySun, x: number, y: number): Span[] => spansWhere(day, (sun) => sunOutside(s, x, y, sun));
