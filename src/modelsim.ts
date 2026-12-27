import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'three-mesh-bvh';
import { type DayMaps, type Field, MARGIN, STEP, type Span, dayMaps, lightOn, planDir, spansWhere, withinMargin } from './sim';
import { type DaySun, type Sun, outdoorLux } from './sun';
import type { Sky } from './model';
import { L, Notice } from './i18n';
import type { Around } from './near';
import type { Probe } from './year';

/** Vitrages : laissés de côté par les ombres comme par le calcul. */
export function isGlass(m: THREE.Material): boolean {
  const s = m as THREE.MeshPhysicalMaterial;
  return (m.transparent && m.opacity < 0.9) || (s.transmission ?? 0) > 0 || /glass|glazing|verre|vitre|vitrage/i.test(m.name);
}

function remember(m: Map<number, Field>, y: number, make: () => Field): Field {
  let f = m.get(y);
  if (!f) { if (m.size > 20) m.clear(); f = make(); m.set(y, f); }
  return f;
}
const SIDES = [[1, 0], [0, 1]].map(([x, z]) => [new THREE.Vector3(x, 0, z), new THREE.Vector3(-x, 0, -z)]);
const AROUND = Array.from({ length: 12 }, (_, i) => new THREE.Vector3(Math.cos((i + 0.3) * Math.PI / 6), 0, Math.sin((i + 0.3) * Math.PI / 6)));
/** Lumière laissée par un vitrage courant : un modèle ne dit pas lequel il a. */
const GLASS = 0.7;
/** Les parois rendent à la pièce une part de ce que reçoit le sol (sol ≈ un quart des surfaces). */
const echo = (mean: number, reflect: number) => (mean * 0.25 * reflect) / (1 - reflect);
/** Directions du ciel et leur poids, dont la somme vaut 1. */
const SKY = (() => {
  const dirs: { d: THREE.Vector3; w: number }[] = []; let tot = 0;
  for (let a = 0; a < 32; a++) for (let k = 0; k < 8; k++) { const al = ((k + 0.5) / 8) * (Math.PI / 2), th = ((a + (k % 2) / 2) / 32) * 2 * Math.PI, w = Math.sin(al) * Math.cos(al); tot += w; dirs.push({ d: new THREE.Vector3(Math.sin(th) * Math.cos(al), Math.sin(al), Math.cos(th) * Math.cos(al)), w }); }
  return dirs.map(({ d, w }) => ({ d, w: w / tot }));
})();
export interface Level { floor: number; /** Sous-face du plafond, au plus bas de la pièce courante. */ ceiling: number }

/** Simulation par lancer de rayons sur un modèle 3D quelconque. */
export class ModelSim {
  private bvh: MeshBVH; box = new THREE.Box3();
  private ray = new THREE.Ray();
  /** Une entrée par hauteur de sol, pour comparer les niveaux sans tout recalculer. */
  private masks = new Map<number, Field>();
  private skies = new Map<number, Field>();
  private near: Around | null = null;
  get around() { return this.near; }
  /** Voisins et relief : les calculs de lumière du ciel en dépendent. */
  set around(a: Around | null) { if (a === this.near) return; this.near = a; this.skies.clear(); this.outSky = null; this.outMask = null; this.outLand = null; }
  constructor(root: THREE.Object3D) {
    root.updateMatrixWorld(true);
    const geos: THREE.BufferGeometry[] = [];
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry.attributes.position) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (mats.every(isGlass) || /glass|glazing|verre|vitre|vitrage/i.test(m.name)) return;
      const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
      const pos = src.attributes.position, arr = new Float32Array(pos.count * 3), v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); arr.set([v.x, v.y, v.z], i * 3); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(arr, 3)); geos.push(g);
    });
    if (!geos.length) throw new Notice(L('Ce modèle ne contient aucune surface opaque.', 'This model has no opaque surface.'));
    const g = mergeGeometries(geos);
    this.bvh = new MeshBVH(g);
    g.computeBoundingBox(); this.box.copy(g.boundingBox!);
  }
  private hit(x: number, y: number, z: number, d: THREE.Vector3) { this.ray.origin.set(x, y, z); this.ray.direction.copy(d); return this.bvh.raycastFirst(this.ray, THREE.DoubleSide, 0.001); }
  private blocked(x: number, y: number, z: number, d: THREE.Vector3) { return !!this.hit(x, y, z, d); }

  /** Repère les niveaux : des colonnes verticales cherchent les vides d'au moins 1,8 m entre un sol et un plafond. */
  levels(): Level[] {
    const { min, max } = this.box, N = 70, step = Math.max(max.x - min.x, max.z - min.z) / N, area = step * step, down = new THREE.Vector3(0, -1, 0);
    const gaps: { lo: number; hi: number; up: boolean }[] = [];
    for (let x = min.x + step / 2; x < max.x; x += step) for (let z = min.z + step / 2; z < max.z; z += step) {
      this.ray.origin.set(x, max.y + 1, z); this.ray.direction.copy(down);
      const hits = this.bvh.raycast(this.ray, THREE.DoubleSide).map((h) => ({ y: h.point.y, up: h.face!.normal.y > 0.3 })).sort((a, b) => a.y - b.y);
      for (let i = 0; i + 1 < hits.length; i++) if (hits[i + 1].y - hits[i].y >= 1.8) gaps.push({ lo: hits[i].y, hi: hits[i + 1].y, up: hits.some((h) => h.up && Math.abs(h.y - hits[i].y) < 0.01) });
    }
    // Un vrai sol est tourné vers le haut ; on ne s'en passe que si les faces du modèle sont mal orientées.
    const ups = gaps.filter((g) => g.up), use = (ups.length > gaps.length * 0.3 ? ups : gaps).sort((a, b) => a.lo - b.lo);
    // Un niveau est une hauteur où beaucoup de colonnes tombent ; les marches d'un escalier, trop petites, ne comptent pas.
    const groups: (typeof gaps)[] = [];
    let from = 0, to = 0;
    const rows = use.map((g) => { while (g.lo - use[from].lo > 0.05) from++; while (to < use.length && use[to].lo - g.lo <= 0.05) to++; return { g, near: to - from }; });
    const big = Math.max(0, ...rows.map((r) => r.near)), out: (Level & { n: number })[] = [];
    for (const { g, near } of rows) {
      if (near < big * 0.12 || near * area < 3) continue;
      const last = groups.at(-1);
      if (last && g.lo - last.at(-1)!.lo < 0.25) last.push(g); else groups.push([g]);
    }
    for (const g of groups) {
      const floor = g[Math.floor(g.length / 2)].lo, his = g.map((v) => v.hi).sort((a, b) => a - b), level = { floor, ceiling: his[Math.floor(his.length * 0.1)], n: g.length };
      const last = out.at(-1);
      // Deux sols à moins de 1,5 m l'un de l'autre font partie du même niveau (marches, demi-niveau).
      if (last && floor - last.floor < 1.5) { if (level.n > last.n) out[out.length - 1] = level; } else out.push(level);
    }
    return out.map(({ floor, ceiling }) => ({ floor, ceiling }));
  }

  private empty(y: number): Field {
    const f = remember(this.masks, y, () => this.scan(y));
    return { ...f, data: new Float32Array(f.data.length) };
  }
  private scan(y: number): Field {
    const { min, max } = this.box, w = max.x - min.x, h = max.z - min.z, res = Math.max(0.05, Math.sqrt((w * h) / 6000));
    const nx = Math.ceil(w / res), ny = Math.ceil(h / res), f: Field = { nx, ny, res, x0: min.x, y0: min.z, data: new Float32Array(nx * ny), mask: new Uint8Array(nx * ny) };
    const up = new THREE.Vector3(0, 1, 0);
    // Un point pris dans l'épaisseur d'un mur voit l'envers des faces de part et d'autre de lui. On regarde
    // à l'horizontale, car en vertical le haut du mur et le plafond se confondent souvent.
    const solid: number[] = [];
    let roofed = 0;
    for (let c = 0; c < f.data.length; c++) {
      const p = this.pt(f, c, y);
      const roof = this.hit(...p, up);
      if (!roof || this.outdoors(p[0], p[1] + roof.distance - 0.15, p[2])) continue;
      f.mask[c] = 1; roofed++;
      if (this.inWall(...p)) solid.push(c);
    }
    // Si presque tout ressort « plein », c'est que les faces du modèle sont orientées à l'envers.
    if (solid.length < roofed * 0.6) for (const c of solid) f.mask[c] = 0;
    return f;
  }
  private inWall(x: number, y: number, z: number) { return SIDES.some((pair) => pair.every((d) => (this.hit(x, y, z, d)?.face?.normal.dot(d) ?? -1) > 0.01)); }
  /** Sous un débord de toit ou un auvent : juste sous le plafond, au-dessus des linteaux, la vue file au loin. */
  private outdoors(x: number, y: number, z: number) {
    let free = 0;
    for (const d of AROUND) if (!this.blocked(x, y, z, d)) free++;
    return free > AROUND.length * 0.35;
  }
  private pt(f: Field, c: number, y: number): [number, number, number] { return [f.x0 + ((c % f.nx) + 0.5) * f.res, f.h ? f.h[c] : y, f.y0 + (Math.floor(c / f.nx) + 0.5) * f.res]; }
  static dir(sun: Sun, north: number) { const [dx, dz] = planDir(sun.az, north), c = Math.cos(sun.alt); return new THREE.Vector3(dx * c, Math.sin(sun.alt), dz * c); }

  private litBy(f: Field, y: number, sun: Sun, north: number) {
    const d = ModelSim.dir(sun, north), near = this.near?.blocks(sun);
    return (c: number) => { const p = this.pt(f, c, y); return !near?.(p[0], p[2], p[1]) && !this.blocked(...p, d); };
  }
  /** Ciel masqué par un voisin ou une montagne dans cette direction. */
  private walled(p: [number, number, number], d: THREE.Vector3, ground = false) { const l = Math.hypot(d.x, d.z); return !!this.near && l > 1e-6 && d.y / l < (ground && this.near.land ? this.near.riseGround(p[0], p[2], d.x / l, d.z / l) : this.near.rise(p[0], p[2], p[1], d.x / l, d.z / l)); }
  instant(y: number, sun: Sun, north: number, base = this.empty(y)): Field {
    if (sun.alt <= 0) return base;
    const lit = this.litBy(base, y, sun, north);
    for (let c = 0; c < base.data.length; c++) if (base.mask[c]) base.data[c] = lit(c) ? 1 : 0;
    return base;
  }
  /** Plages où le soleil entre dans une pièce : on le cherche dans tout son volume, car bas sur l'horizon il touche les murs et non le sol. */
  spans(y: number, pts: { x: number; y: number }[], day: DaySun, north: number, step: number): Span[] {
    const need = Math.max(1, Math.round(pts.length * 3 * 0.01));
    return spansWhere(day, (sun) => {
      const d = ModelSim.dir(sun, north), near = this.near?.blocks(sun); let n = 0;
      for (const p of pts) for (const h of [0.1, 0.9, 1.7]) if (!near?.(p.x, p.y, y + h) && !this.blocked(p.x, y + h, p.y, d) && ++n >= need) return true;
      return false;
    }, step);
  }
  /** Point du modèle visé par un rayon, sans ce qui dépasse de la hauteur de coupe ; à défaut, le sol. */
  pick(ray: THREE.Ray, top: number, floor: number): { x: number; y: number } | null {
    const plane = (h: number) => ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -h), new THREE.Vector3());
    const ground = plane(floor); if (!ground) return null;
    const start = ray.origin.y > top ? plane(top) : ray.origin; if (!start) return null;
    const h = this.hit(start.x, start.y, start.z, ray.direction);
    return h && h.point.y > floor ? { x: h.point.x, y: h.point.z } : { x: ground.x, y: ground.z };
  }
  /** Sol d'un niveau, et de quoi savoir si une de ses cases est au soleil. */
  floorSun(y: number, north: number) { const base = this.empty(y); return { base, begin: (sun: Sun) => this.litBy(base, y, sun, north) }; }
  /** Part du ciel vue d'un point. */
  private skyFrom(p: [number, number, number]) { let v = 0; for (const { d, w } of SKY) if (!this.blocked(...p, d) && !this.walled(p, d)) v += w; return v; }
  /** Prépare des points de mesure pour l'année. Ceux marqués main donnent la lumière moyenne de leur niveau, dont dépendent les reflets. */
  *lightProbe(pts: { x: number; y: number; h: number; level: number; main: boolean }[], groups: Probe['groups'], north: number, reflect: number): Generator<number, Probe> {
    const at = pts.map((q): [number, number, number] => [q.x, q.h, q.y]), skies: number[] = [];
    for (const p of at) { skies.push(this.skyFrom(p)); yield skies.length / at.length; }
    const count = Math.max(0, ...pts.map((q) => q.level + 1));
    return {
      groups, at: (sun) => {
        const d = ModelSim.dir(sun, north), near = this.near?.blocks(sun), lit = at.map((p) => (near?.(p[0], p[2], p[1]) || this.blocked(...p, d) ? 0 : 1));
        return (sky) => {
          const out = outdoorLux(sun.alt, sky), direct = out.sun * Math.sin(sun.alt), v = at.map((_, c) => GLASS * (lit[c] * direct + skies[c] * out.sky)), sum = new Float64Array(count), n = new Float64Array(count);
          pts.forEach((q, c) => { if (q.main) { sum[q.level] += v[c]; n[q.level]++; } });
          return v.map((q, c) => q + echo(sum[pts[c].level] / Math.max(1, n[pts[c].level]), reflect));
        };
      },
    };
  }
  hours(y: number, day: DaySun, north: number, step = STEP * 2): DayMaps {
    const f = this.empty(y);
    return dayMaps(f, day, step, (sun) => this.litBy(f, y, sun, north));
  }
  lux(y: number, sun: Sun, north: number, sky: Sky, reflect: number): Field {
    const s = remember(this.skies, y, () => {
      const s = this.empty(y);
      for (let c = 0; c < s.data.length; c++) if (s.mask[c]) s.data[c] = this.skyFrom(this.pt(s, c, y));
      return s;
    });
    const out = outdoorLux(sun.alt, sky), direct = out.sun * Math.max(0, Math.sin(sun.alt));
    const f = this.instant(y, sun, north, { ...s, data: new Float32Array(s.data.length) });
    let sum = 0, n = 0;
    for (let c = 0; c < f.data.length; c++) if (f.mask[c]) { f.data[c] = GLASS * (f.data[c] * direct + s.data[c] * out.sky); sum += f.data[c]; n++; }
    const refl = n ? echo(sum / n, reflect) : 0;
    for (let c = 0; c < f.data.length; c++) if (f.mask[c]) f.data[c] += refl;
    return f;
  }

  // ---- Dehors : le terrain autour du modèle, terrasses et auvents compris.
  private out: Field | null = null; private outSky: Field | null = null; private outMask: Uint8Array | null = null; private outLand: Float32Array | null = null;
  private outBase(): Field {
    if (!this.out) {
      const { min, max } = this.box, w = max.x - min.x + 2 * MARGIN, d = max.z - min.z + 2 * MARGIN, res = Math.max(0.2, Math.sqrt((w * d) / 40000)), nx = Math.ceil(w / res), ny = Math.ceil(d / res), n = nx * ny;
      const f: Field = { nx, ny, res, x0: min.x - MARGIN, y0: min.z - MARGIN, data: new Float32Array(n), mask: new Uint8Array(n), h: new Float32Array(n) };
      const up = new THREE.Vector3(0, 1, 0), down = new THREE.Vector3(0, -1, 0), EYE = 1.3;
      for (let c = 0; c < n; c++) {
        f.h![c] = min.y + EYE;
        const [x, y, z] = this.pt(f, c, 0);
        if (!withinMargin(x, z, min.x, min.z, max.x, max.z)) { f.h![c] = min.y + 0.03; continue; }
        // Loin du modèle, rien au-dessus ni en dessous.
        if (x < min.x - 0.1 || x > max.x + 0.1 || z < min.z - 0.1 || z > max.z + 0.1) { f.h![c] = min.y + 0.03; f.mask[c] = 1; continue; }
        const under = this.hit(x, y, z, down);
        f.h![c] = (under ? y - under.distance : min.y) + 0.03;
        if (this.inWall(x, y, z)) continue;
        const roof = this.hit(x, y, z, up);
        if (!roof || this.outdoors(x, y + roof.distance - 0.15, z)) f.mask[c] = 1;
      }
      this.out = f;
    }
    const f = this.out, mask = (this.outMask ??= this.near ? f.mask.map((v, c) => { const [x, , z] = this.pt(f, c, 0); return v && !this.near!.built(x, z) ? 1 : 0; }) : f.mask);
    // Autour du modèle, le sol suit le terrain ; sous lui, il garde ses propres terrasses.
    const { min, max } = this.box, h = this.near?.land ? (this.outLand ??= f.h!.map((v, c) => { const [x, , z] = this.pt(f, c, 0); return x < min.x || x > max.x || z < min.z || z > max.z ? min.y + 0.03 + this.near!.groundAt(x, z) : v; })) : f.h;
    return { ...f, h, mask, data: new Float32Array(f.data.length) };
  }
  outInstant(sun: Sun, north: number): Field { return this.instant(0, sun, north, this.outBase()); }
  outHours(day: DaySun, north: number, step: number): DayMaps {
    const f = this.outBase();
    return dayMaps(f, day, step, (sun) => this.litBy(f, 0, sun, north));
  }
  outLight(sun: Sun, north: number, sky: Sky): Field {
    if (!this.outSky) {
      const s = this.outBase(), dirs: { d: THREE.Vector3; w: number }[] = []; let tot = 0;
      for (let a = 0; a < 16; a++) for (let k = 0; k < 5; k++) { const al = ((k + 0.5) / 5) * (Math.PI / 2), th = ((a + (k % 2) / 2) / 16) * 2 * Math.PI, w = Math.sin(al) * Math.cos(al); tot += w; dirs.push({ d: new THREE.Vector3(Math.sin(th) * Math.cos(al), Math.sin(al), Math.cos(th) * Math.cos(al)), w }); }
      for (let c = 0; c < s.data.length; c++) if (s.mask[c]) { const p = this.pt(s, c, 0); let v = 0; for (const { d, w } of dirs) if (!this.walled(p, d, true) && !this.blocked(...p, d)) v += w; s.data[c] = v / tot; }
      this.outSky = s;
    }
    return lightOn(this.outInstant(sun, north), this.outSky, sun, sky);
  }
}

