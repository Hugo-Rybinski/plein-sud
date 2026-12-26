/** Pièces tracées à la main sur un modèle importé : des contours posés sur un niveau. */
import type { Zone } from './model';
import type { Field } from './sim';

export interface P { x: number; y: number }

export function inside(pts: P[], x: number, y: number): boolean {
  let on = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) on = !on; }
  return on;
}
/** Point placé dans la pièce, près de son milieu : sert à poser son nom, même pour une pièce en L. */
export function middle(pts: P[]): P {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let best = -1, at = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  for (let i = 1; i < 16; i++) for (let j = 1; j < 16; j++) {
    const x = x0 + ((x1 - x0) * i) / 16, y = y0 + ((y1 - y0) * j) / 16; if (!inside(pts, x, y)) continue;
    let d = Infinity; pts.forEach((a, k) => { const b = pts[(k + 1) % pts.length], l = (b.x - a.x) ** 2 + (b.y - a.y) ** 2, t = l ? Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / l)) : 0; d = Math.min(d, Math.hypot(a.x + (b.x - a.x) * t - x, a.y + (b.y - a.y) * t - y)); });
    if (d > best) { best = d; at = { x, y }; }
  }
  return at;
}
/** Même carte, limitée au sol de la pièce : murs et zones sans toit restent exclus. */
export function only(f: Field, pts: P[]): Field {
  const mask = new Uint8Array(f.mask.length);
  for (let c = 0; c < mask.length; c++) if (f.mask[c] && inside(pts, f.x0 + ((c % f.nx) + 0.5) * f.res, f.y0 + (Math.floor(c / f.nx) + 0.5) * f.res)) mask[c] = 1;
  return { ...f, mask };
}
/** Points du sol de la pièce, au plus `max`, répartis partout. */
export function samples(f: Field, max = 120): P[] {
  const all: P[] = [];
  for (let c = 0; c < f.mask.length; c++) if (f.mask[c]) all.push({ x: f.x0 + ((c % f.nx) + 0.5) * f.res, y: f.y0 + (Math.floor(c / f.nx) + 0.5) * f.res });
  const n = Math.min(max, all.length);
  // Un pas irrationnel évite de tomber toujours sur les mêmes colonnes.
  return Array.from({ length: n }, (_, k) => all[Math.floor(((k * 0.6180339887) % 1) * all.length)]);
}
/** Accroche un point : premier angle pour fermer, angles des autres pièces, puis angle droit avec le côté précédent. */
export function snap(q: P, draft: P[], others: Zone[], tol: number): { at: P; close: boolean } {
  const near = (p: P) => Math.hypot(p.x - q.x, p.y - q.y) < tol;
  if (draft.length > 2 && near(draft[0])) return { at: draft[0], close: true };
  for (const z of others) for (const p of z.pts) if (near(p)) return { at: { ...p }, close: false };
  const at = { ...q }, last = draft.at(-1);
  if (last) {
    const dx = Math.abs(q.x - last.x), dy = Math.abs(q.y - last.y);
    if (dy < dx * 0.08) at.y = last.y; else if (dx < dy * 0.08) at.x = last.x;
    // S'aligne aussi sur le premier angle, pour fermer d'équerre.
    if (at.x !== last.x && Math.abs(q.x - draft[0].x) < tol) at.x = draft[0].x;
    if (at.y !== last.y && Math.abs(q.y - draft[0].y) < tol) at.y = draft[0].y;
  }
  return { at, close: false };
}
