import { expect, it } from 'vitest';
import { parseProject } from '../src/model';
import { inside, middle, only, samples, snap } from '../src/zones';

const L_ROOM = [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 6 }, { x: 0, y: 6 }];
const field = { nx: 80, ny: 80, res: 0.1, x0: -1, y0: -1, data: new Float32Array(6400), mask: new Uint8Array(6400).fill(1) };

it('mesure une pièce en L et place son nom à l’intérieur', () => {
  expect(inside(L_ROOM, 1, 5)).toBe(true); expect(inside(L_ROOM, 4, 4)).toBe(false);
  expect(only(field, L_ROOM).mask.reduce((a, b) => a + b, 0) * 0.01).toBeCloseTo(20, 1);
  const m = middle(L_ROOM); expect(inside(L_ROOM, m.x, m.y)).toBe(true);
});
it('garde les murs hors de la pièce, et répartit les points de mesure', () => {
  const mask = field.mask.map((_, c) => (c % 80 < 30 ? 0 : 1)), f = only({ ...field, mask }, L_ROOM), pts = samples(f, 50);
  expect(pts).toHaveLength(50); expect(pts.every((q) => q.x > 2 && inside(L_ROOM, q.x, q.y))).toBe(true);
  expect(Math.max(...pts.map((q) => q.x)) - Math.min(...pts.map((q) => q.x))).toBeGreaterThan(3);
});
it('ferme sur le premier angle et redresse les côtés presque droits', () => {
  const d = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }];
  expect(snap({ x: 0.1, y: 0.1 }, d, [], 0.2).close).toBe(true);
  expect(snap({ x: 4.05, y: 5 }, d.slice(0, 2), [], 0.2).at).toEqual({ x: 4, y: 5 });
  expect(snap({ x: 0.1, y: 3.1 }, d, [], 0.2).at).toEqual({ x: 0, y: 3 });
});
it('relit les pièces enregistrées et écarte celles qui sont abîmées', () => {
  const p = parseProject({ walls: [], zones: [{ name: 'Salon', model: 'a.glb', unit: 0.01, up: 'z', floor: 2.9, pts: L_ROOM }, { name: 'x', pts: [{ x: 1 }] }, null] });
  expect(p.zones).toHaveLength(1); expect(p.zones[0]).toMatchObject({ name: 'Salon', model: 'a.glb', unit: 0.01, up: 'z', floor: 2.9, pts: L_ROOM });
});
