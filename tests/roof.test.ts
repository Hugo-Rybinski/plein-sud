import { describe, expect, it } from 'vitest';
import { type Project, type Roof, emptyProject, parseProject } from '../src/model';
import { roofHit, roofRise, roofSolid } from '../src/roof';
import { buildScene, outdoorLight, sunAtPoint, sunOutside } from '../src/sim';

/** Murs sans épaisseur, pour des calculs faciles à vérifier. */
const bare = { ceiling: 2.5, thickness: 0 };
const D = Math.PI / 180, south = (alt: number) => ({ az: Math.PI, alt: alt * D });
const roof = (o: Partial<Roof> = {}): Roof => ({ id: 't', shape: 'gable', x: 3, y: 2, angle: 0, length: 6, width: 4, eave: 0, low: 2.5, high: 4.5, ...o });
/** Pièce de 6 × 4 m, une baie de 2 m au sud, nord en haut du plan. */
function box(...roofs: Roof[]): Project {
  const p = emptyProject(), w = (id: string, ax: number, ay: number, bx: number, by: number) => p.walls.push({ id, kind: 'wall', ax, ay, bx, by });
  w('n', 0, 0, 6, 0); w('e', 6, 0, 6, 4); w('s', 6, 4, 0, 4); w('o', 0, 4, 0, 0);
  p.openings.push({ id: 'b', wall: 's', type: 'window', pos: 3, width: 2, sill: 0, height: 2.4, trans: 1, overhang: 0 }); p.roofs = roofs;
  return p;
}
describe('toits', () => {
  it('ont la bonne hauteur en chaque point, selon leur forme', () => {
    // Un rayon horizontal qui traverse le toit d'est en ouest passe juste au-dessus ou juste en dessous de la surface.
    const under = (r: Roof, y: number, z: number, x = -20) => roofHit(roofSolid(r, bare), x, y, z, 1, 0, 0);
    expect(under(roof(), 2, 4.45)).toBe(true); expect(under(roof(), 2, 4.55)).toBe(false);
    expect(under(roof(), 1, 3.45)).toBe(true); expect(under(roof(), 1, 3.55)).toBe(false);
    expect(under(roof({ shape: 'shed' }), 3.9, 4.4)).toBe(true); expect(under(roof({ shape: 'shed' }), 0.1, 2.7)).toBe(false);
    expect(under(roof({ shape: 'flat' }), 0.1, 4.4)).toBe(true);
    // Quatre pans : le faîtage ne va que de x = 2 à x = 4.
    const across = (x: number) => roofHit(roofSolid(roof({ shape: 'hip' }), bare), x, -20, 4.4, 0, 1, 0);
    expect(across(3)).toBe(true); expect(across(1)).toBe(false);
  });
  it('prolongent la pente dans les débords et tournent avec leur angle', () => {
    const s = roofSolid(roof({ eave: 0.5, angle: 90 }), bare);
    expect(s.base).toBeCloseTo(2, 5); expect(s.top).toBeCloseTo(4.5, 5);
    expect(Math.max(...s.pts.map((q) => q.y))).toBeCloseTo(5.5, 5); expect(Math.max(...s.pts.map((q) => q.x))).toBeCloseTo(5.5, 5);
    expect(roofSolid(roof({ low: 1, high: 1 }), bare)).toMatchObject({ low: 2.5, top: 2.6 });
  });
  it("allongent l'ombre de la maison et cachent un peu plus de ciel", () => {
    // À 45°, le faîtage (4,5 m, au milieu) porte à 4,5 m vers le nord ; sans toit, l'ombre s'arrête à 2,7 m du mur sud.
    const flat = buildScene(box())!, high = buildScene(box(roof({ high: 6.5 })))!;
    expect(sunOutside(flat, 3, -3.5, south(45))).toBe(true); expect(sunOutside(high, 3, -3.5, south(45))).toBe(false); expect(sunOutside(high, 3, -5, south(45))).toBe(true);
    expect(roofRise(high.roofs[0], 3, -4, 0, 0, 1)).toBeCloseTo(6.5 / 6, 2);
    const sum = (s: typeof flat) => outdoorLight(s, south(45), 'overcast').data.reduce((a, b) => a + b);
    expect(sum(high)).toBeLessThan(sum(flat));
  });
  it('protègent les fenêtres par leur débord, sans rien changer dedans autrement', () => {
    const at = (p: Project, alt: number) => sunAtPoint(buildScene(p)!, 3, 3.3, 0, south(alt));
    // Avec un mètre de débord sous 2,5 m, le soleil à 65° est arrêté ; à 45° il entre.
    expect(at(box(), 65)).toBe(1); expect(at(box(roof({ shape: 'flat' })), 65)).toBe(1); expect(at(box(roof({ shape: 'flat', eave: 1 })), 65)).toBe(0); expect(at(box(roof({ shape: 'flat', eave: 1 })), 45)).toBe(1);
  });
  it("portent aussi ombre s'ils sont détachés de la maison", () => {
    const s = buildScene(box(roof({ shape: 'flat', y: 8, low: 3, high: 3.2 })))!;
    expect(sunOutside(s, 3, 8, south(80))).toBe(false); expect(sunOutside(s, 3, 8, south(20))).toBe(true);
  });
  it('se relisent depuis un fichier, même abîmé ou ancien', () => {
    const p = box(roof()); expect(parseProject(JSON.parse(JSON.stringify(p))).roofs).toEqual(p.roofs);
    expect(parseProject({ walls: [] }).roofs).toEqual([]); expect(parseProject({ walls: [], roofs: [null, { shape: 'x', width: -4 }] }).roofs).toMatchObject([{ shape: 'gable' }, { shape: 'gable', width: 0.5 }]);
  });
});
