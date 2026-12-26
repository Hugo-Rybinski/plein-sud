/** Toits dessinés sur le plan. Chacun est un volume convexe : un rectangle, coupé par les plans de ses versants. */
import type { Project, Roof } from './model';

/** z ≤ c + ku·u + kv·v, avec u le long du faîtage et v en travers, depuis le centre du toit. */
interface Slope { ku: number; kv: number; c: number }
export interface RoofSolid {
  roof: Roof; x: number; y: number; cos: number; sin: number;
  /** Demi-longueur et demi-largeur, débords compris. */
  hl: number; hw: number;
  /** Dessous des débords, et point le plus haut, au-dessus du plancher. */
  base: number; top: number; slopes: Slope[];
  /** Hauteur du toit à l'aplomb des murs. */
  low: number;
  /** Sommets en coordonnées du plan : quatre en bas, puis ceux du haut. */
  pts: { x: number; y: number; z: number }[];
}
/** Hauteurs réellement utilisées : le toit ne descend jamais sous le plafond des pièces. */
export const roofHeights = (r: Roof, ceiling: number) => { const low = Math.max(r.low, ceiling); return { low, high: Math.max(r.high, low + 0.1) }; };
/** Du repère du toit vers le plan. */
export function roofPoint(r: Roof, u: number, v: number) { const a = (r.angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return { x: r.x + u * c - v * s, y: r.y + u * s + v * c }; }

/** Le tracé suit l'axe des murs, mais la pente et le débord partent de leur face extérieure. */
export function roofSolid(r: Roof, p: Pick<Project, 'ceiling' | 'thickness'>): RoofSolid {
  const { low, high } = roofHeights(r, p.ceiling), e = r.eave, hw0 = (r.width + p.thickness) / 2, hl = (r.length + p.thickness) / 2 + e, hw = hw0 + e, a = (r.angle * Math.PI) / 180;
  const k = r.shape === 'flat' ? 0 : (high - low) / (r.shape === 'shed' ? 2 * hw0 : hw0), base = low - k * e;
  let slopes: Slope[], ridge: [number, number][], top = high;
  if (r.shape === 'flat') { slopes = [{ ku: 0, kv: 0, c: high }]; ridge = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]]; }
  else if (r.shape === 'shed') { slopes = [{ ku: 0, kv: k, c: (low + high) / 2 }]; top = high + k * e; ridge = [[-hl, hw], [hl, hw]]; }
  else {
    slopes = [{ ku: 0, kv: k, c: high }, { ku: 0, kv: -k, c: high }];
    // Croupes : même pente que les grands versants, tant que la longueur le permet.
    const run = r.shape === 'hip' ? Math.min(hl, hw) : 0, end = run ? (high - base) / run : 0;
    if (run) slopes.push({ ku: end, kv: 0, c: base + end * hl }, { ku: -end, kv: 0, c: base + end * hl });
    ridge = hl - run > 0.01 ? [[-(hl - run), 0], [hl - run, 0]] : [[0, 0]];
  }
  const corners: [number, number][] = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]];
  return { roof: r, x: r.x, y: r.y, cos: Math.cos(a), sin: Math.sin(a), hl, hw, base, top, slopes, low, pts: [...corners.map(([u, v]) => ({ ...roofPoint(r, u, v), z: base })), ...ridge.map(([u, v]) => ({ ...roofPoint(r, u, v), z: top }))] };
}

let t0 = 0, t1 = 0;
/** Garde la part du rayon où a + b·t ≤ 0 ; faux s'il n'en reste rien. */
function clip(a: number, b: number) {
  if (Math.abs(b) < 1e-9) return a <= 0;
  if (b > 0) t1 = Math.min(t1, -a / b); else t0 = Math.max(t0, -a / b);
  return t1 > t0 + 1e-6;
}
/** Part du rayon horizontal qui survole le toit, à partir de la distance `from`, dans t0 et t1. */
function over(s: RoofSolid, x: number, y: number, dx: number, dy: number, from: number): [number, number, number, number] | null {
  const X = x - s.x, Y = y - s.y, u = X * s.cos + Y * s.sin, v = Y * s.cos - X * s.sin, du = dx * s.cos + dy * s.sin, dv = dy * s.cos - dx * s.sin;
  t0 = from; t1 = Infinity;
  return clip(u - s.hl, du) && clip(-u - s.hl, -du) && clip(v - s.hw, dv) && clip(-v - s.hw, -dv) ? [u, v, du, dv] : null;
}
/** Vrai si le toit coupe, au-delà de la distance `from`, le rayon parti de (x, y, z) qui monte de `tan` par mètre. */
export function roofHit(s: RoofSolid, x: number, y: number, z: number, dx: number, dy: number, tan: number, from = 0): boolean {
  const q = over(s, x, y, dx, dy, from);
  if (!q || !clip(s.base - z, -tan)) return false;
  for (const p of s.slopes) if (!clip(z - p.c - p.ku * q[0] - p.kv * q[1], tan - p.ku * q[2] - p.kv * q[3])) return false;
  return true;
}
/** Tangente de la hauteur sous laquelle le toit cache le ciel. Nulle sous ses propres débords. */
export function roofRise(s: RoofSolid, x: number, y: number, z: number, dx: number, dy: number): number {
  const q = over(s, x, y, dx, dy, 0);
  if (!q || t0 <= 0) return 0;
  const lines = s.slopes.map((p) => [p.c + p.ku * q[0] + p.kv * q[1] - z, p.ku * q[2] + p.kv * q[3]]), at = [t0, t1];
  // Le plus haut point apparent est à un bord du toit ou à la rencontre de deux versants.
  for (let i = 0; i < lines.length; i++) for (let j = 0; j < i; j++) { const t = (lines[i][0] - lines[j][0]) / (lines[j][1] - lines[i][1]); if (t > t0 && t < t1) at.push(t); }
  return Math.max(0, ...at.map((t) => Math.min(...lines.map(([a, b]) => a + b * t)) / Math.max(0.01, t)));
}
/** Hauteur jusqu'où monter un mur pour qu'il rejoigne le toit qui le couvre. */
export function wallTop(p: Project, w: { ax: number; ay: number; bx: number; by: number }, solids: RoofSolid[]): number {
  const X = (w.ax + w.bx) / 2, Y = (w.ay + w.by) / 2;
  return Math.max(p.ceiling, ...solids.filter((s) => Math.abs((X - s.x) * s.cos + (Y - s.y) * s.sin) <= s.hl && Math.abs((Y - s.y) * s.cos - (X - s.x) * s.sin) <= s.hw).map((s) => s.low));
}
