import { describe, expect, it } from 'vitest';
import { spacing, trace, unspike } from '../src/terrain';

describe('courbes de niveau', () => {
  const grid = (n: number, f: (x: number, y: number) => number) => Float32Array.from({ length: n * n }, (_, c) => f(c % n, Math.floor(c / n)));
  it('suit une pente régulière au bon endroit', () => {
    const c = trace(grid(11, (x) => x * 2 + 0.5), 11, 11, 5);
    expect(c.map((v) => v.level).sort((a, b) => a - b)).toEqual([5, 10, 15, 20]);
    for (const { level, pts } of c) for (let k = 0; k < pts.length; k += 2) expect(pts[k]).toBeCloseTo((level - 0.5) / 2, 4);
  });
  it("entoure un sommet d'une boucle fermée", () => {
    const [c] = trace(grid(21, (x, y) => 9 - Math.hypot(x - 10.2, y - 9.7)), 21, 21, 5).filter((v) => v.level === 5), ends = new Map<string, number>();
    for (let k = 0; k < c.pts.length; k += 2) { const id = `${c.pts[k].toFixed(3)}/${c.pts[k + 1].toFixed(3)}`; ends.set(id, (ends.get(id) ?? 0) + 1); expect(Math.hypot(c.pts[k] - 10.2, c.pts[k + 1] - 9.7)).toBeCloseTo(4, 0); }
    expect([...ends.values()].every((v) => v === 2)).toBe(true);
  });
  it('efface les pics de 256 m ajoutés par certains navigateurs, pas les vraies pentes', () => {
    const land = grid(20, (x, y) => 300 + 40 * x + 15 * y), bad = land.slice(); bad[0] += 256; bad[5 * 20 + 7] -= 256; bad[5 * 20 + 8] += 256; bad[19] += 256;
    expect([...unspike(bad, 20)]).toEqual([...land]); expect([...unspike(land, 20)]).toEqual([...land]);
  });
  it('saute les zones sans donnée et espace les courbes en montagne', () => {
    expect(trace(new Float32Array(9).fill(NaN), 3, 3, 1)).toEqual([]);
    expect(spacing(0.5, 0.1)).toBe(200); expect(spacing(0.001, 10)).toBe(1);
  });
});
