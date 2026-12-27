import { type Opening, type Project, type Roof, type Wall, uid, wallLength, wallThickness } from './model';
import { type Field, type Scene, planDir } from './sim';
import type { Sun } from './sun';
import { L, compass, locale } from './i18n';
import { type Base, type Geo, drawMap } from './osm';
import { drawContours } from './terrain';
import type { Solid } from './near';
import { roofHeights, roofPoint, roofSolid } from './roof';

export type Tool = 'select' | 'wall' | 'partition' | 'window' | 'door' | 'obstacle' | 'scale' | 'map' | 'forest' | 'aim' | 'roof' | 'house';
export type Selection = { type: 'wall' | 'opening' | 'roof'; id: string } | null;
type P = { x: number; y: number };

export interface EditorHost {
  project: () => Project;
  scene: () => Scene | null;
  overlay: () => { canvas: HTMLCanvasElement; field: Field } | null;
  sun: () => { now: Sun; path: Sun[] };
  northGrid: () => boolean;
  outer: () => { canvas: HTMLCanvasElement; field: Field } | null;
  /** Fond de carte : coordonnées et point du plan correspondant. */
  map: () => { geo: Geo; at: P; contours: boolean; base: Base } | null;
  /** Bâtiments voisins, en mètres autour du même point ; dx, dy : décalage pendant qu'on glisse la carte. */
  near: () => { solids: Solid[]; at: P; dx: number; dy: number } | null;
  /** Réglages du pinceau de forêt. */
  brush: () => { r: number; h: number; erase: boolean };
  moveMap: (east: number, north: number, final: boolean) => void;
  /** Déplace la maison seule de (dx, dy) mètres du plan ; la carte, les arbres et les obstacles restent en place. */
  moveHouse: (dx: number, dy: number, final: boolean) => void;
  begin: () => void;
  edited: (final: boolean) => void;
  selected: (s: Selection) => void;
  toolChanged: (t: Tool) => void;
  scaled: (px: number, a: P) => void;
  /** Flèche tracée vers une direction connue, et nom de cette direction. */
  aimed: (dx: number, dy: number) => void;
  aimName: () => string;
  probe: (text: string | null, x: number, y: number) => void;
  probeAt: (x: number, y: number) => string | null;
}

const INK = '#22304a', BLUE = '#2f6fde', GLASS = '#5fb4e6', TILE = '#a8482c';

export class Editor {
  tool: Tool = 'select';
  sel: Selection = null;
  private ctx: CanvasRenderingContext2D;
  private zoom = 50; private ox = 0; private oy = 0;
  /** Second angle d'un toit en cours de tracé. */
  private side: P | null = null;
  private start: P | null = null; private hover: P | null = null; private snapped = false;
  private drag: null | { kind: 'pan'; x: number; y: number; ox: number; oy: number; /** Un simple clic pose la maison ici. */ drop?: boolean } | { kind: 'house'; last: P; began: boolean } | { kind: 'end'; ends: { w: Wall; e: 'a' | 'b' }[]; began: boolean } | { kind: 'open'; o: Opening; began: boolean } | { kind: 'roof'; r: Roof; /** Angle opposé, qui reste fixe. */ far: P; began: boolean } | { kind: 'map'; last: P } | { kind: 'forest'; began: boolean; last: P } = null;
  private img = new Image(); private imgSrc = '';
  private space = false;

  constructor(private canvas: HTMLCanvasElement, private host: EditorHost) {
    this.ctx = canvas.getContext('2d')!;
    this.img.onload = () => this.draw();
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', () => this.up());
    canvas.addEventListener('pointerleave', () => { this.hover = null; host.probe(null, 0, 0); this.draw(); });
    canvas.addEventListener('dblclick', () => { this.start = null; this.draw(); });
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); this.start = null; this.draw(); });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || !e.shiftKey) this.zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.offsetX, e.offsetY);
      else { this.ox -= e.deltaX || e.deltaY; this.draw(); }
    }, { passive: false });
    window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !isField(e.target)) { this.space = true; if (e.target === document.body) e.preventDefault(); } });
    window.addEventListener('keyup', (e) => { if (e.code === 'Space') this.space = false; });
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  setTool(t: Tool) { this.tool = t; this.start = null; if (t !== 'select') this.select(null); this.canvas.style.cursor = this.cursor(); this.host.toolChanged(t); this.draw(); }
  select(s: Selection) { this.sel = s; this.host.selected(s); this.draw(); }
  private cursor() { return this.tool === 'select' ? 'default' : this.tool === 'map' ? 'grab' : this.tool === 'house' ? 'pointer' : 'crosshair'; }
  escape() { if (this.start) { this.start = null; this.draw(); } else if (this.tool !== 'select') this.setTool('select'); else this.select(null); }
  remove() {
    if (!this.sel) return;
    const p = this.host.project(), { id, type } = this.sel;
    this.host.begin();
    if (type === 'wall') { p.walls = p.walls.filter((w) => w.id !== id); p.openings = p.openings.filter((o) => o.wall !== id); }
    else if (type === 'roof') p.roofs = p.roofs.filter((r) => r.id !== id);
    else p.openings = p.openings.filter((o) => o.id !== id);
    this.select(null); this.host.edited(true);
  }
  zoomAt(f: number, sx = this.canvas.clientWidth / 2, sy = this.canvas.clientHeight / 2) {
    const z = Math.max(this.host.map() || this.host.near() ? 0.0004 : 4, Math.min(600, this.zoom * f)), k = z / this.zoom;
    this.ox = sx - (sx - this.ox) * k; this.oy = sy - (sy - this.oy) * k; this.zoom = z; this.draw();
  }
  fit() {
    const p = this.host.project(), xs: number[] = [], ys: number[] = [];
    for (const w of p.walls) if (w.kind !== 'obstacle') { xs.push(w.ax, w.bx); ys.push(w.ay, w.by); }
    if (p.plan) { xs.push(p.plan.x, p.plan.x + p.plan.w * p.plan.scale); ys.push(p.plan.y, p.plan.y + p.plan.h * p.plan.scale); }
    if (!xs.length) { xs.push(0, 12); ys.push(0, 9); }
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    if (!W || !H) return;
    // La couronne solaire entoure la maison : on garde la place de la dessiner.
    const m = p.plan ? 40 : 60, d = p.plan ? 0 : Math.hypot(x1 - x0, y1 - y0);
    this.zoom = Math.max(4, Math.min((W - 2 * m) / Math.max(x1 - x0, d, 1), (H - 2 * m) / Math.max(y1 - y0, d, 1)));
    this.ox = W / 2 - ((x0 + x1) / 2) * this.zoom; this.oy = H / 2 - ((y0 + y1) / 2) * this.zoom;
    this.draw();
  }

  private resize() {
    const r = devicePixelRatio || 1, W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    if (!W || !H) return;
    const first = this.canvas.dataset.ready !== '1';
    this.canvas.width = W * r; this.canvas.height = H * r;
    if (first) { this.canvas.dataset.ready = '1'; this.fit(); } else this.draw();
  }
  private world(e: PointerEvent): P { return { x: (e.offsetX - this.ox) / this.zoom, y: (e.offsetY - this.oy) / this.zoom }; }

  /** Accroche : extrémités, puis murs, puis alignement à angle droit, puis pas de 5 cm. */
  private snap(q: P, free: boolean, skip: Set<Wall> = new Set(), from: P | null = this.start): P {
    this.snapped = false;
    if (free) return q;
    const p = this.host.project(), tol = 11 / this.zoom;
    let best = tol, hit: P | null = null;
    for (const w of p.walls) if (!skip.has(w)) for (const c of [{ x: w.ax, y: w.ay }, { x: w.bx, y: w.by }]) { const d = Math.hypot(c.x - q.x, c.y - q.y); if (d < best) { best = d; hit = c; } }
    if (hit) { this.snapped = true; return { ...hit }; }
    let r = { x: Math.round(q.x * 20) / 20, y: Math.round(q.y * 20) / 20 };
    let axis: 'x' | 'y' | null = null;
    if (from) {
      const dx = Math.abs(q.x - from.x), dy = Math.abs(q.y - from.y);
      if (dy < dx * 0.12) { r.y = from.y; axis = 'y'; } else if (dx < dy * 0.12) { r.x = from.x; axis = 'x'; }
    }
    // Aligne aussi sur les angles déjà posés, pour que le contour se ferme d'équerre.
    let ax = tol, ay = tol;
    for (const w of p.walls) if (!skip.has(w)) for (const c of [{ x: w.ax, y: w.ay }, { x: w.bx, y: w.by }]) {
      if (axis !== 'x' && Math.abs(c.x - q.x) < ax) { ax = Math.abs(c.x - q.x); r.x = c.x; }
      if (axis !== 'y' && Math.abs(c.y - q.y) < ay) { ay = Math.abs(c.y - q.y); r.y = c.y; }
    }
    for (const w of p.walls) {
      if (skip.has(w)) continue;
      const len = wallLength(w); if (!len) continue;
      const ux = (w.bx - w.ax) / len, uy = (w.by - w.ay) / len, s = (q.x - w.ax) * ux + (q.y - w.ay) * uy, d = Math.abs(-(q.x - w.ax) * uy + (q.y - w.ay) * ux);
      if (s < 0 || s > len || d > tol) continue;
      this.snapped = true;
      if (axis === 'y' && Math.abs(uy) > 0.2) return { x: w.ax + ((r.y - w.ay) / uy) * ux, y: r.y };
      if (axis === 'x' && Math.abs(ux) > 0.2) return { x: r.x, y: w.ay + ((r.x - w.ax) / ux) * uy };
      return { x: w.ax + ux * s, y: w.ay + uy * s };
    }
    return r;
  }
  private wallAt(q: P, tol: number): { w: Wall; s: number } | null {
    let best = Infinity, hit = null;
    const p = this.host.project();
    for (const w of p.walls) {
      const len = wallLength(w); if (!len) continue;
      const ux = (w.bx - w.ax) / len, uy = (w.by - w.ay) / len, s = Math.max(0, Math.min(len, (q.x - w.ax) * ux + (q.y - w.ay) * uy));
      const d = Math.hypot(w.ax + ux * s - q.x, w.ay + uy * s - q.y);
      if (d < best && d < Math.max(tol, wallThickness(p, w) / 2)) { best = d; hit = { w, s }; }
    }
    return hit;
  }
  private place(w: Wall, s: number, width: number) { const len = wallLength(w), h = Math.min(width, len) / 2; return Math.round(Math.max(h, Math.min(len - h, s)) * 100) / 100; }

  private down(e: PointerEvent) {
    this.canvas.setPointerCapture(e.pointerId);
    if (e.button === 1 || (e.button === 0 && this.space)) { this.pan(e); return; }
    if (e.button !== 0) return;
    if (this.tool === 'map') { this.drag = { kind: 'map', last: this.world(e) }; this.canvas.style.cursor = 'grabbing'; return; }
    if (this.tool === 'house') {
      if (this.onHouse(e)) { this.drag = { kind: 'house', last: { x: e.offsetX, y: e.offsetY }, began: false }; this.canvas.style.cursor = 'grabbing'; }
      else { this.pan(e); if (this.drag?.kind === 'pan') this.drag.drop = true; }
      return;
    }
    if (this.tool === 'forest') { const q = this.world(e); this.drag = { kind: 'forest', began: false, last: q }; this.paint(q); return; }
    const p = this.host.project(), q = this.world(e), tol = 9 / this.zoom;
    if (this.tool === 'select') {
      if (this.sel?.type === 'wall') {
        const w = p.walls.find((v) => v.id === this.sel!.id);
        if (w) for (const c of [{ x: w.ax, y: w.ay }, { x: w.bx, y: w.by }]) if (Math.hypot(c.x - q.x, c.y - q.y) < tol * 1.3) {
          const near = (x: number, y: number) => Math.hypot(x - c.x, y - c.y) < 0.01;
          this.drag = { kind: 'end', began: false, ends: p.walls.flatMap((v) => [...(near(v.ax, v.ay) ? [{ w: v, e: 'a' as const }] : []), ...(near(v.bx, v.by) ? [{ w: v, e: 'b' as const }] : [])]) };
          return;
        }
      }
      if (this.sel?.type === 'roof') {
        const r = p.roofs.find((v) => v.id === this.sel!.id), c = r && corners(r), i = c ? c.findIndex((v) => Math.hypot(v.x - q.x, v.y - q.y) < tol * 1.3) : -1;
        if (r && c && i >= 0) { this.drag = { kind: 'roof', r, far: c[(i + 2) % 4], began: false }; return; }
      }
      // Le toit suit souvent les murs : on le saisit par ses débords, son faîtage ou ses arêtes.
      const h = this.wallAt(q, tol), roof = h ? null : p.roofs.find((r) => roofLines(r, p).some(([a, b]) => toSegment(q, a, b) < tol));
      if (roof) { this.select({ type: 'roof', id: roof.id }); return; }
      if (!h) { this.select(null); this.pan(e); return; }
      const o = p.openings.find((v) => v.wall === h.w.id && Math.abs(v.pos - h.s) <= v.width / 2);
      if (o) { this.select({ type: 'opening', id: o.id }); this.drag = { kind: 'open', o, began: false }; } else this.select({ type: 'wall', id: h.w.id });
      return;
    }
    if (this.tool === 'window' || this.tool === 'door') {
      const h = this.wallAt(q, 16 / this.zoom);
      if (!h || h.w.kind === 'obstacle') return;
      const win = this.tool === 'window', width = Math.min(win ? 1.2 : 0.85, wallLength(h.w));
      const o: Opening = { id: uid(), wall: h.w.id, type: win ? 'window' : 'door', width, pos: this.place(h.w, h.s, width), sill: win ? 0.9 : 0, height: win ? 1.25 : 2.05, trans: win ? 0.7 : 1, overhang: 0 };
      this.host.begin(); p.openings.push(o); this.host.edited(true);
      this.setTool('select'); this.select({ type: 'opening', id: o.id });
      return;
    }
    const pt = this.snap(q, e.altKey || this.tool === 'scale' || this.tool === 'aim');
    if (!this.start) { this.start = pt; this.side = null; this.hover = pt; this.draw(); return; }
    const len = Math.hypot(pt.x - this.start.x, pt.y - this.start.y);
    if (len < 0.05) return;
    if (this.tool === 'roof') {
      if (!this.side) { this.side = pt; this.draw(); return; }
      const r = this.rect(this.start, this.side, pt, p.ceiling); if (!r) return;
      this.host.begin(); p.roofs.push(r); this.start = null; this.host.edited(true); this.setTool('select'); this.select({ type: 'roof', id: r.id });
      return;
    }
    if (this.tool === 'aim') { this.aim(pt); return; }
    if (this.tool === 'scale') { const a = this.start; this.start = null; this.host.scaled(len, a); return; }
    this.host.begin();
    const closing = this.snapped;
    p.walls.push({ id: uid(), kind: this.tool, ax: this.start.x, ay: this.start.y, bx: pt.x, by: pt.y, ...(this.tool === 'obstacle' ? { height: 6 } : {}) });
    this.start = closing || this.tool === 'obstacle' ? null : pt;
    this.host.edited(true);
  }
  /** Toit posé sur le côté a-b et étendu jusqu'à c. Le faîtage suit le plus grand côté, avec une pente de 35°. */
  private rect(a: P, b: P, c: P, ceiling: number): Roof | null {
    const l = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / l, uy = (b.y - a.y) / l, d = (c.y - a.y) * ux - (c.x - a.x) * uy, w = Math.abs(d);
    if (l < 0.5 || w < 0.5) return null;
    const deg = (Math.atan2(uy, ux) * 180) / Math.PI, long = l >= w, cm = (v: number) => Math.round(v * 100) / 100;
    return { id: uid(), shape: 'gable', x: cm((a.x + b.x) / 2 - (uy * d) / 2), y: cm((a.y + b.y) / 2 + (ux * d) / 2), angle: Math.round((long ? deg : deg > 90 ? deg - 270 : deg + 90) * 100) / 100, length: cm(Math.max(l, w)), width: cm(Math.min(l, w)), eave: 0.4, low: ceiling, high: Math.round((ceiling + Math.min(l, w) * 0.35) * 10) / 10 };
  }
  private aim(to: P) { const a = this.start!; this.start = null; this.host.aimed(to.x - a.x, to.y - a.y); }
  /** Plante ou arrache sous le pinceau, depuis le dernier point pour ne pas laisser de trou. */
  private paint(q: P) {
    const d = this.drag; if (d?.kind !== 'forest') return;
    const p = this.host.project(), { r, h, erase } = this.host.brush(), gap = r * 0.6, n = Math.max(1, Math.ceil(Math.hypot(q.x - d.last.x, q.y - d.last.y) / gap));
    let next = p.forest;
    for (let k = 1; k <= n; k++) {
      const x = d.last.x + ((q.x - d.last.x) * k) / n, y = d.last.y + ((q.y - d.last.y) * k) / n;
      if (erase) { next = next.filter((g) => Math.hypot(g.x - x, g.y - y) > r); continue; }
      if (next.some((g) => g.h === h && Math.hypot(g.x - x, g.y - y) < Math.max(gap, g.r - r + 0.01) * 0.95)) continue;
      // Repasser avec une autre hauteur remplace les arbres déjà là.
      next = [...next.filter((g) => g.h === h || Math.hypot(g.x - x, g.y - y) > r), { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, r, h }];
    }
    d.last = q;
    if (next !== p.forest && !(erase && next.length === p.forest.length)) { if (!d.began) { this.host.begin(); d.began = true; } p.forest = next; }
    this.draw();
  }
  /** Emprise de la maison sur le plan, ou à défaut celle de l'image importée. */
  private houseBox() {
    const p = this.host.project(), w = p.walls.filter((v) => v.kind !== 'obstacle'), l = p.plan, at = this.host.map()?.at ?? { x: 0, y: 0 };
    const xs = w.length ? w.flatMap((v) => [v.ax, v.bx]) : l ? [l.x, l.x + l.w * l.scale] : [at.x], ys = w.length ? w.flatMap((v) => [v.ay, v.by]) : l ? [l.y, l.y + l.h * l.scale] : [at.y];
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  }
  /** Avec une marge, pour pouvoir saisir la maison même minuscule sur une carte dézoomée. */
  private onHouse(e: PointerEvent) { const b = this.houseBox(), q = this.world(e), m = 14 / this.zoom; return q.x > b.x0 - m && q.x < b.x1 + m && q.y > b.y0 - m && q.y < b.y1 + m; }
  /** Décale la vue, pour que la carte reste immobile à l'écran quand la maison avance. */
  shift(dx: number, dy: number) { this.ox += dx * this.zoom; this.oy += dy * this.zoom; }
  private pan(e: PointerEvent) { this.drag = { kind: 'pan', x: e.offsetX, y: e.offsetY, ox: this.ox, oy: this.oy }; this.canvas.style.cursor = 'grabbing'; }
  private move(e: PointerEvent) {
    const q = this.world(e), d = this.drag;
    if (d?.kind === 'pan') { this.ox = d.ox + e.offsetX - d.x; this.oy = d.oy + e.offsetY - d.y; this.draw(); return; }
    if (d?.kind === 'map') {
      // La carte suit le pointeur : la maison, fixe, avance donc en sens inverse.
      const dx = q.x - d.last.x, dy = q.y - d.last.y, n = planDir(0, this.host.project().north), e90 = planDir(Math.PI / 2, this.host.project().north);
      d.last = q; this.host.moveMap(-(dx * e90[0] + dy * e90[1]), -(dx * n[0] + dy * n[1]), false);
      return;
    }
    if (d?.kind === 'forest') { this.hover = q; this.paint(q); return; }
    if (d?.kind === 'house') {
      const dx = (e.offsetX - d.last.x) / this.zoom, dy = (e.offsetY - d.last.y) / this.zoom; if (!dx && !dy) return;
      if (!d.began) { this.host.begin(); d.began = true; }
      d.last = { x: e.offsetX, y: e.offsetY }; this.shift(dx, dy); this.host.moveHouse(dx, dy, false);
      return;
    }
    if (d) {
      if (!d.began) { this.host.begin(); d.began = true; }
      if (d.kind === 'end') { const s = this.snap(q, e.altKey, new Set(d.ends.map((v) => v.w)), null); for (const v of d.ends) if (v.e === 'a') { v.w.ax = s.x; v.w.ay = s.y; } else { v.w.bx = s.x; v.w.by = s.y; } }
      else if (d.kind === 'roof') {
        const s = this.snap(q, e.altKey, new Set(), null), a = (d.r.angle * Math.PI) / 180, X = s.x - d.far.x, Y = s.y - d.far.y, u = X * Math.cos(a) + Y * Math.sin(a), v = Y * Math.cos(a) - X * Math.sin(a);
        if (Math.abs(u) >= 0.5 && Math.abs(v) >= 0.5) { d.r.length = Math.abs(u); d.r.width = Math.abs(v); const m = roofPoint({ ...d.r, x: d.far.x, y: d.far.y }, u / 2, v / 2); d.r.x = m.x; d.r.y = m.y; }
      }
      else { const w = this.host.project().walls.find((v) => v.id === d.o.wall)!, l = wallLength(w); d.o.pos = this.place(w, ((q.x - w.ax) * (w.bx - w.ax) + (q.y - w.ay) * (w.by - w.ay)) / l, d.o.width); }
      this.host.edited(false);
      return;
    }
    if (this.tool === 'house') this.canvas.style.cursor = this.onHouse(e) ? 'grab' : this.cursor();
    this.hover = this.tool === 'select' || this.tool === 'map' || this.tool === 'house' || this.tool === 'forest' ? q : this.tool === 'window' || this.tool === 'door' ? q : this.snap(q, e.altKey || this.tool === 'scale' || this.tool === 'aim');
    this.host.probe(this.tool === 'select' || this.tool === 'map' ? this.host.probeAt(q.x, q.y) : null, e.offsetX, e.offsetY);
    this.draw();
  }
  private up(e?: PointerEvent) {
    const d = this.drag; this.drag = null;
    // La flèche se trace en deux clics ou d'un seul geste.
    if (!d && this.tool === 'aim' && this.start && this.hover && Math.hypot(this.hover.x - this.start.x, this.hover.y - this.start.y) * this.zoom > 20) { this.aim(this.hover); return; }
    if (d?.kind === 'pan') this.canvas.style.cursor = this.cursor();
    if (d?.kind === 'pan' && d.drop && e && Math.hypot(e.offsetX - d.x, e.offsetY - d.y) < 4) {
      const b = this.houseBox(), q = this.world(e), dx = q.x - (b.x0 + b.x1) / 2, dy = q.y - (b.y0 + b.y1) / 2;
      this.host.begin(); this.shift(dx, dy); this.host.moveHouse(dx, dy, true); return;
    }
    if (d?.kind === 'house') { this.canvas.style.cursor = 'grab'; if (d.began) this.host.moveHouse(0, 0, true); return; }
    if (d?.kind === 'map') { this.canvas.style.cursor = this.cursor(); this.host.moveMap(0, 0, true); return; }
    if (d && d.kind !== 'pan' && d.began) { this.clampOpenings(); this.host.edited(true); }
  }
  private clampOpenings() {
    const p = this.host.project();
    for (const o of p.openings) { const w = p.walls.find((v) => v.id === o.wall); if (w) { o.width = Math.min(o.width, wallLength(w)); o.pos = this.place(w, o.pos, o.width); } }
  }

  draw() {
    const { ctx, zoom: z } = this, p = this.host.project(), r = devicePixelRatio || 1, W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    if (!W) return;
    ctx.setTransform(r, 0, 0, r, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#eef2f7'; ctx.fillRect(0, 0, W, H);
    const X = (x: number) => this.ox + x * z, Y = (y: number) => this.oy + y * z;
    // Pendant le placement, la carte doit rester lisible à travers la maison.
    const map = this.host.map(), placing = this.tool === 'map' || this.tool === 'house', outer = placing ? null : this.host.outer();
    if (map) {
      ctx.save(); ctx.translate(X(map.at.x), Y(map.at.y)); ctx.rotate((p.north * Math.PI) / 180); ctx.scale(z, z); ctx.imageSmoothingEnabled = true;
      // Rectangle visible ramené dans le repère de la carte, tournée vers le nord.
      const a = (-p.north * Math.PI) / 180, cs = [[0, 0], [W, 0], [W, H], [0, H]].map(([sx, sy]) => { const x = (sx - X(map.at.x)) / z, y = (sy - Y(map.at.y)) / z; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; });
      const seen = { x0: Math.min(...cs.map((c) => c[0])), x1: Math.max(...cs.map((c) => c[0])), y0: Math.min(...cs.map((c) => c[1])), y1: Math.max(...cs.map((c) => c[1])) };
      drawMap(ctx, map.geo, seen, z, map.base); if (map.contours) drawContours(ctx, map.geo, seen, z, 1, map.base === 'photo');
      ctx.restore();
    }
    if (outer) { ctx.globalAlpha = map ? 0.6 : 0.75; ctx.imageSmoothingEnabled = true; ctx.drawImage(outer.canvas, X(outer.field.x0), Y(outer.field.y0), outer.field.nx * outer.field.res * z, outer.field.ny * outer.field.res * z); ctx.globalAlpha = 1; }
    // Quadrillage de 1 m
    if (z > 12 && !map) {
      ctx.strokeStyle = '#dde4ee'; ctx.lineWidth = 1; ctx.beginPath();
      for (let x = Math.ceil(-this.ox / z); X(x) < W; x++) { ctx.moveTo(Math.round(X(x)) + 0.5, 0); ctx.lineTo(Math.round(X(x)) + 0.5, H); }
      for (let y = Math.ceil(-this.oy / z); Y(y) < H; y++) { ctx.moveTo(0, Math.round(Y(y)) + 0.5); ctx.lineTo(W, Math.round(Y(y)) + 0.5); }
      ctx.stroke();
    }
    const near = this.host.near();
    if (near) {
      ctx.save(); ctx.translate(X(near.at.x), Y(near.at.y)); ctx.rotate((p.north * Math.PI) / 180); ctx.beginPath();
      for (const s of near.solids) for (const g of s.rings) { g.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo']((x + near.dx) * z, (y + near.dy) * z)); ctx.closePath(); }
      ctx.fillStyle = map ? 'rgba(88, 101, 122, .35)' : '#aab4c3'; ctx.fill('evenodd'); ctx.strokeStyle = '#66738a'; ctx.lineWidth = 1; ctx.stroke(); ctx.restore();
    }
    const sc = this.host.scene(), ov = placing ? null : this.host.overlay();
    if (p.forest.length) {
      // Un seul tracé pour tout le bois, afin que les disques se fondent les uns dans les autres.
      ctx.fillStyle = 'rgba(63, 125, 74, .5)'; ctx.beginPath();
      for (const g of p.forest) { ctx.moveTo(X(g.x) + g.r * z, Y(g.y)); ctx.arc(X(g.x), Y(g.y), g.r * z, 0, 2 * Math.PI); }
      ctx.fill();
    }
    if (sc && !p.plan) {
      ctx.fillStyle = placing ? 'rgba(47, 111, 222, .18)' : '#d3dbe7';
      const g = sc.grid;
      for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx;) { if (g.label[j * g.nx + i] <= 0) { i++; continue; } const i0 = i; while (i < g.nx && g.label[j * g.nx + i] > 0) i++; ctx.fillRect(X(g.x0 + i0 * g.res), Y(g.y0 + j * g.res), (i - i0) * g.res * z, g.res * z + 0.6); }
    }
    if (p.plan) {
      if (this.imgSrc !== p.plan.src) { this.imgSrc = p.plan.src; this.img.src = p.plan.src; }
      if (this.img.complete && this.img.naturalWidth) { ctx.globalAlpha = p.plan.opacity; if (map) ctx.globalCompositeOperation = 'multiply'; ctx.drawImage(this.img, X(p.plan.x), Y(p.plan.y), p.plan.w * p.plan.scale * z, p.plan.h * p.plan.scale * z); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
    }
    if (ov) { ctx.globalAlpha = p.plan ? 0.8 : 1; ctx.imageSmoothingEnabled = true; ctx.drawImage(ov.canvas, X(ov.field.x0), Y(ov.field.y0), ov.field.nx * ov.field.res * z, ov.field.ny * ov.field.res * z); ctx.globalAlpha = 1; }
    if (this.host.northGrid()) this.drawNorthGrid(X, Y, W, H);
    this.drawSun(X, Y);

    for (const w of p.walls) {
      const sel = this.sel?.type === 'wall' && this.sel.id === w.id;
      ctx.lineCap = w.kind === 'obstacle' ? 'butt' : 'square'; ctx.lineWidth = Math.max(2, wallThickness(p, w) * z);
      ctx.strokeStyle = sel ? BLUE : w.kind === 'obstacle' ? '#8a94a6' : INK;
      ctx.setLineDash(w.kind === 'obstacle' ? [8, 5] : []);
      ctx.beginPath(); ctx.moveTo(X(w.ax), Y(w.ay)); ctx.lineTo(X(w.bx), Y(w.by)); ctx.stroke(); ctx.setLineDash([]);
      if (w.kind === 'obstacle') this.label(`${fmt(w.height ?? 6, 1)} m ${L('de haut', 'high')}`, X((w.ax + w.bx) / 2), Y((w.ay + w.by) / 2) - 14, INK);
    }
    for (const r of p.roofs) {
      const sel = this.sel?.type === 'roof' && this.sel.id === r.id, color = sel ? BLUE : TILE, c = corners(r), low = c.reduce((a, b) => (b.y > a.y + 0.01 ? b : a)), side = c.filter((q) => q !== low).reduce((a, b) => (Math.abs(b.y - low.y) < Math.abs(a.y - low.y) ? b : a));
      ctx.strokeStyle = color; ctx.lineWidth = sel ? 2.5 : 1.8;
      roofLines(r, p).forEach(([a, b], i) => { ctx.setLineDash(i < 4 ? [9, 5] : []); ctx.beginPath(); ctx.moveTo(X(a.x), Y(a.y)); ctx.lineTo(X(b.x), Y(b.y)); ctx.stroke(); });
      ctx.setLineDash([]);
      if (r.shape === 'shed') { const a = roofPoint(r, 0, -r.width * 0.2), b = roofPoint(r, 0, r.width * 0.2); this.arrow(X(a.x), Y(a.y), X(b.x), Y(b.y), color, L('monte', 'up')); }
      this.label(`${L('Toit', 'Roof')} ${fmt(roofHeights(r, p.ceiling).high, 1)} m`, X((low.x + side.x) / 2), Y((low.y + side.y) / 2) + r.eave * z + 15, color, 600);
      if (sel) for (const q of c) this.dot(X(q.x), Y(q.y), 6);
    }
    // Une étiquette par groupe d'arbres de même hauteur, sans surcharger le bois.
    const tags: P[] = [];
    for (const g of p.forest) if (!tags.some((t) => Math.hypot(t.x - g.x, t.y - g.y) * z < 130)) { tags.push(g); this.label(`${fmt(g.h, 1)} m`, X(g.x), Y(g.y), '#22492b'); }
    ctx.lineCap = 'butt';
    for (const o of p.openings) {
      const w = p.walls.find((v) => v.id === o.wall); if (!w) continue;
      const len = wallLength(w), ux = (w.bx - w.ax) / len, uy = (w.by - w.ay) / len, t = Math.max(3, wallThickness(p, w) * z);
      const a = o.pos - o.width / 2, b = o.pos + o.width / 2, sel = this.sel?.type === 'opening' && this.sel.id === o.id;
      const seg = () => { ctx.beginPath(); ctx.moveTo(X(w.ax + ux * a), Y(w.ay + uy * a)); ctx.lineTo(X(w.ax + ux * b), Y(w.ay + uy * b)); ctx.stroke(); };
      ctx.strokeStyle = sel ? BLUE : INK; ctx.lineWidth = t + (sel ? 4 : 0); seg();
      ctx.strokeStyle = o.trans > 0 ? '#ffffff' : '#9aa5b8'; ctx.lineWidth = t - 1.5; seg();
      if (o.type === 'window') { ctx.strokeStyle = GLASS; ctx.lineWidth = Math.max(2, t * 0.3); seg(); }
    }
    if (this.sel?.type === 'wall') {
      const w = p.walls.find((v) => v.id === this.sel!.id);
      if (w) { for (const [x, y] of [[w.ax, w.ay], [w.bx, w.by]]) this.dot(X(x), Y(y), 6); this.label(`${fmt(wallLength(w), 2)} m`, X((w.ax + w.bx) / 2), Y((w.ay + w.by) / 2) - 18, BLUE); }
    }
    if (sc) for (const m of sc.rooms) if (Math.sqrt(m.area) * z > 55) { this.label(m.name, X(m.cx), Y(m.cy) - 8, INK, 600); this.label(`${fmt(m.area, 1)} m²`, X(m.cx), Y(m.cy) + 9, '#46536b'); }

    if (map && placing) { const b = this.houseBox(); if (Math.max(b.x1 - b.x0, b.y1 - b.y0) * z < 24) { ctx.strokeStyle = BLUE; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(X((b.x0 + b.x1) / 2), Y((b.y0 + b.y1) / 2), 14, 0, 2 * Math.PI); ctx.stroke(); } }
    const h = this.hover;
    if (h && this.tool === 'forest') { const b = this.host.brush(); ctx.strokeStyle = b.erase ? '#b3261e' : '#22602f'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(h.x), Y(h.y), b.r * z, 0, 2 * Math.PI); ctx.stroke(); }
    else if (h && this.tool !== 'select' && this.tool !== 'map' && this.tool !== 'house') {
      if (this.tool === 'window' || this.tool === 'door') { const hit = this.wallAt(h, 16 / z); if (hit && hit.w.kind !== 'obstacle') this.dot(X(hit.w.ax + ((hit.w.bx - hit.w.ax) * hit.s) / wallLength(hit.w)), Y(hit.w.ay + ((hit.w.by - hit.w.ay) * hit.s) / wallLength(hit.w)), 6); }
      else {
        if (this.start && this.tool === 'aim') this.arrow(X(this.start.x), Y(this.start.y), X(h.x), Y(h.y), '#b3261e', this.host.aimName());
        else if (this.start && this.side && this.tool === 'roof') {
          const r = this.rect(this.start, this.side, h, p.ceiling), c = r ? corners(r) : [this.start, this.side];
          ctx.strokeStyle = TILE; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath(); c.forEach((q, i) => ctx[i ? 'lineTo' : 'moveTo'](X(q.x), Y(q.y))); ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
          if (r) this.label(`${fmt(r.length, 2)} × ${fmt(r.width, 2)} m`, X(r.x), Y(r.y), TILE, 600);
        }
        else if (this.start) {
          ctx.strokeStyle = BLUE; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(X(this.start.x), Y(this.start.y)); ctx.lineTo(X(h.x), Y(h.y)); ctx.stroke(); ctx.setLineDash([]);
          this.dot(X(this.start.x), Y(this.start.y), 4);
          if (this.tool !== 'scale') this.label(`${fmt(Math.hypot(h.x - this.start.x, h.y - this.start.y), 2)} m`, X((h.x + this.start.x) / 2), Y((h.y + this.start.y) / 2) - 16, BLUE);
        }
        if (this.tool !== 'aim' || !this.start) this.dot(X(h.x), Y(h.y), this.snapped ? 7 : 4);
      }
    }
  }

  private arrow(x1: number, y1: number, x2: number, y2: number, color: string, name: string) {
    const { ctx } = this, len = Math.hypot(x2 - x1, y2 - y1); if (len < 4) return;
    const ux = (x2 - x1) / len, uy = (y2 - y1) / len, k = Math.min(16, len * 0.6);
    ctx.strokeStyle = ctx.fillStyle = color; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2 - ux * k * 0.8, y2 - uy * k * 0.8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - ux * k - uy * k * 0.5, y2 - uy * k + ux * k * 0.5); ctx.lineTo(x2 - ux * k + uy * k * 0.5, y2 - uy * k - ux * k * 0.5); ctx.fill();
    this.label(name, x2 + ux * 24, y2 + uy * 18, color, 700);
  }
  /** Quadrillage aligné sur le nord réel, un mètre par case, avec l'axe nord-sud au milieu. */
  private drawNorthGrid(X: (n: number) => number, Y: (n: number) => number, W: number, H: number) {
    const p = this.host.project(), sc = this.host.scene(), { ctx, zoom: z } = this, g = sc?.rooms.length ? sc.grid : null, pl = p.plan;
    const cx = g ? X(g.x0 + (g.nx * g.res) / 2) : pl ? X(pl.x + (pl.w * pl.scale) / 2) : W / 2, cy = g ? Y(g.y0 + (g.ny * g.res) / 2) : pl ? Y(pl.y + (pl.h * pl.scale) / 2) : H / 2;
    const R = Math.hypot(W, H) + Math.hypot(cx - W / 2, cy - H / 2), step = z * 5 ** Math.max(0, Math.ceil(Math.log(12 / z) / Math.log(5))), n = Math.ceil(R / step);
    ctx.save(); ctx.translate(cx, cy); ctx.rotate((p.north * Math.PI) / 180);
    ctx.strokeStyle = 'rgba(60, 84, 124, .32)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let i = -n; i <= n; i++) if (i) { ctx.moveTo(i * step, -R); ctx.lineTo(i * step, R); ctx.moveTo(-R, i * step); ctx.lineTo(R, i * step); }
    ctx.moveTo(-R, 0); ctx.lineTo(R, 0); ctx.stroke();
    ctx.lineWidth = 2.5; ctx.strokeStyle = '#b3261e'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -R); ctx.stroke();
    ctx.strokeStyle = '#33415c'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, R); ctx.stroke();
    ctx.restore();
    if (!g) { const k = Math.min(W, H) * 0.4; compass().forEach((t, i) => { const [dx, dy] = planDir((i * Math.PI) / 2, p.north); this.label(t, cx + dx * k, cy + dy * k, i ? '#33415c' : '#b3261e', 700); }); }
  }

  /** Course du soleil autour de la maison : l'arc va du lever au coucher. */
  private drawSun(X: (n: number) => number, Y: (n: number) => number) {
    const sc = this.host.scene(), p = this.host.project(), { ctx } = this;
    if (!sc?.rooms.length) return;
    const g = sc.grid, cx = X(g.x0 + (g.nx * g.res) / 2), cy = Y(g.y0 + (g.ny * g.res) / 2), R = (Math.hypot(g.nx, g.ny) * g.res * this.zoom) / 2 + 10;
    const at = (az: number, k = R): [number, number] => { const [dx, dy] = planDir(az, p.north); return [cx + dx * k, cy + dy * k]; };
    ctx.strokeStyle = '#c3cddc'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke();
    const { now, path } = this.host.sun();
    if (path.length > 1) { ctx.strokeStyle = '#f0a020'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath(); path.forEach((s, i) => { const [x, y] = at(s.az); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke(); ctx.lineCap = 'butt'; }
    compass().forEach((t, i) => { const [x, y] = at((i * Math.PI) / 2, R + 17); this.label(t, x, y, i ? '#5b687f' : '#b3261e', 700); });
    if (now.alt > 0) {
      const [x, y] = at(now.az), [ex, ey] = at(now.az, R * 0.86);
      ctx.strokeStyle = '#f0a020'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.fillStyle = '#ffb629'; ctx.strokeStyle = '#8a4b00'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fill(); ctx.stroke();
    }
  }
  private dot(x: number, y: number, r: number) { const c = this.ctx; c.fillStyle = '#fff'; c.strokeStyle = BLUE; c.lineWidth = 2; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); c.stroke(); }
  private label(t: string, x: number, y: number, color: string, weight = 500) {
    const c = this.ctx; c.font = `${weight} 12.5px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = 4; c.lineJoin = 'round'; c.strokeStyle = 'rgba(255,255,255,.85)'; c.strokeText(t, x, y); c.fillStyle = color; c.fillText(t, x, y);
  }
}
/** Angles du toit à l'aplomb des murs. */
const corners = (r: Roof): P[] => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => roofPoint(r, (u * r.length) / 2, (v * r.width) / 2));
/** Traits du toit vu de dessus : quatre bords, puis faîtage et arêtes. */
function roofLines(r: Roof, p: Project): [P, P][] {
  const q = roofSolid(r, p).pts, out: [P, P][] = [0, 1, 2, 3].map((i) => [q[i], q[(i + 1) % 4]]), a = q[4], b = q[5] ?? a;
  if (r.shape === 'gable' || r.shape === 'hip') out.push([a, b]);
  if (r.shape === 'hip') out.push([q[0], a], [q[3], a], [q[1], b], [q[2], b]);
  return out;
}
function toSegment(q: P, a: P, b: P) { const X = b.x - a.x, Y = b.y - a.y, t = Math.max(0, Math.min(1, ((q.x - a.x) * X + (q.y - a.y) * Y) / (X * X + Y * Y || 1))); return Math.hypot(a.x + t * X - q.x, a.y + t * Y - q.y); }
export const isField = (t: EventTarget | null) => t instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(t.tagName);
export const fmt = (v: number, d = 0) => v.toLocaleString(locale(), { minimumFractionDigits: d, maximumFractionDigits: d });
