import * as THREE from 'three';
import { expect, it } from 'vitest';
import { ModelSim } from '../src/modelsim';
import { daySun } from '../src/sun';

/** Maison de 8 × 6 m, murs de 20 cm, baie de 3 × 2 m au sud (z = 6). */
function house(g = new THREE.Group(), base = 0) {
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat = new THREE.MeshBasicMaterial()) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat);
    m.position.set((x0 + x1) / 2, base + (y0 + y1) / 2, (z0 + z1) / 2); g.add(m);
  };
  box(0, -0.2, 0, 8, 0, 6); box(0, 2.5, 0, 8, 2.7, 6);
  box(0, 0, 0, 8, 2.5, 0.2); box(0, 0, 0.2, 0.2, 2.5, 5.8); box(7.8, 0, 0.2, 8, 2.5, 5.8);
  box(0, 0, 5.8, 2.5, 2.5, 6); box(5.5, 0, 5.8, 8, 2.5, 6); box(2.5, 2, 5.8, 5.5, 2.5, 6);
  box(2.5, 0, 5.88, 5.5, 2, 5.92, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3 }));
  return g;
}

it('éclaire le sol à travers la vitre, sans compter les murs comme du sol', () => {
  const s = new ModelSim(house()), f = s.instant(0.02, { az: Math.PI, alt: Math.PI / 4 }, 0);
  const at = (x: number, z: number) => Math.floor((z - f.y0) / f.res) * f.nx + Math.floor((x - f.x0) / f.res);
  expect(f.data[at(4, 5)]).toBe(1);
  expect(f.data[at(4, 3.5)]).toBe(0);
  expect(f.data[at(1, 5)]).toBe(0);
  const area = f.mask.reduce((a, b) => a + b, 0) * f.res * f.res;
  expect(Math.abs(area - 7.6 * 5.6)).toBeLessThan(2);
});

it('reconnaît chaque niveau, son sol et son plafond', () => {
  const one = new ModelSim(house()).levels();
  expect(one).toHaveLength(1);
  const two = new ModelSim(house(house(), 2.9)).levels();
  expect(two.map((l) => [l.floor.toFixed(1), l.ceiling.toFixed(1)])).toEqual([['0.0', '2.5'], ['2.9', '5.4']]);
});

it('ne confond pas un escalier avec un niveau', () => {
  const g = house(house(), 2.7);
  // Marches traversant la dalle : on ouvre la trémie en reconstruisant les deux dalles autour d'elle.
  for (const m of [...g.children]) if (Math.abs(m.position.y - 2.6) < 0.11 && Math.abs(m.position.x - 4) < 0.01 && Math.abs(m.position.z - 3) < 0.01) g.remove(m);
  const slab = new THREE.Mesh(new THREE.BoxGeometry(5, 0.2, 6), new THREE.MeshBasicMaterial()); slab.position.set(2.5, 2.6, 3); g.add(slab);
  for (let i = 0; i < 12; i++) { const h = (i + 1) * 0.2, s = new THREE.Mesh(new THREE.BoxGeometry(0.22, h, 1), new THREE.MeshBasicMaterial()); s.position.set(5.1 + i * 0.22, h / 2, 1); g.add(s); }
  expect(new ModelSim(g).levels().map((l) => l.floor.toFixed(1))).toEqual(['0.0', '2.7']);
});

it("garde l'ombre du toit sur chaque niveau", () => {
  const s = new ModelSim(house(house(), 2.9));
  for (const y of [0.02, 2.92]) {
    const f = s.instant(y, { az: Math.PI, alt: Math.PI / 4 }, 0), n = f.data.reduce((a, b) => a + b, 0) * f.res * f.res;
    expect(n).toBeGreaterThan(3); expect(n).toBeLessThan(8);
  }
});

it('ne compte pas le sol extérieur sous un débord de toit', () => {
  const g = house(), eave = new THREE.Mesh(new THREE.BoxGeometry(10, 0.2, 8), new THREE.MeshBasicMaterial()); eave.position.set(4, 2.8, 3); g.add(eave);
  const f = new ModelSim(g).instant(0.02, { az: Math.PI, alt: Math.PI / 4 }, 0), area = f.mask.reduce((a, b) => a + b, 0) * f.res * f.res;
  expect(Math.abs(area - 7.6 * 5.6)).toBeLessThan(2);
});

it("étudie le terrain autour du modèle, à la hauteur des terrasses", () => {
  const g = house(), deck = new THREE.Mesh(new THREE.BoxGeometry(4, 0.4, 3), new THREE.MeshBasicMaterial()); deck.position.set(4, 0, 7.5); g.add(deck);
  const f = new ModelSim(g).outInstant({ az: Math.PI, alt: Math.PI / 4 }, 0), at = (x: number, z: number) => Math.floor((z - f.y0) / f.res) * f.nx + Math.floor((x - f.x0) / f.res);
  expect(f.data[at(4, 8)]).toBe(1); expect(f.h![at(4, 8)]).toBeCloseTo(0.23, 1); // terrasse au soleil
  expect(f.mask[at(4, -1)]).toBe(1); expect(f.data[at(4, -1)]).toBe(0); // ombre au nord
  expect(f.data[at(4, -5)]).toBe(1);
  expect(f.mask[at(4, 3)]).toBe(0); // dedans
});

it('donne à une pièce les heures où le soleil y entre, même quand il ne touche que les murs', () => {
  const s = new ModelSim(house()), pts = [1, 2, 3, 4, 5, 6, 7].flatMap((x) => [1, 2, 3, 4, 5].map((y) => ({ x, y })));
  const day = daySun('2026-12-21', 45.76, 4.84), south = s.spans(0.02, pts, day, 0, 10), north = s.spans(0.02, pts, day, 180, 10);
  expect(south).toHaveLength(1); expect((south[0].to - south[0].from) / 60).toBeGreaterThan(5);
  expect(north).toEqual([]);
});
