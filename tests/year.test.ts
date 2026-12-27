import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/model';
import { buildScene, floorSun, lightProbe, luxField, skyField } from '../src/sim';
import { next21 } from '../src/sun';
import { brightShare, floorYear, inSeason, lightYear, luxAt, typeDays, yearSheet } from '../src/year';

const finish = <T,>(g: Generator<number, T>): T => { let r = g.next(); while (!r.done) r = g.next(); return r.value; };
const [lat, lon] = [45.76, 4.82];

describe("lumière sur l'année", () => {
  const p = { ...sampleProject(), lat, lon }, s = buildScene(p)!, sky = skyField(s), days = typeDays('2026', lat, lon), probe = lightProbe(s, sky), light = finish(lightYear(days, probe));
  it("mesure la même lumière que la carte d'un instant", () => {
    const sun = days[6].day.at(days[6].day.noon), { rooms } = luxField(s, sky, sun, 'overcast'), v = probe.at(sun)('overcast');
    probe.groups.slice(1).forEach((g, i) => { const mean = g.pts.reduce((a, c) => a + v[c], 0) / g.pts.length; expect(mean / rooms[i]).toBeGreaterThan(0.85); expect(mean / rooms[i]).toBeLessThan(1.15); });
  });
  it('trouve plus de lumière en été, entre 0 et 100 % de la journée', () => {
    const v = light.get('house')!.overcast, [w, y, e] = (['winter', 'year', 'summer'] as const).map((k) => brightShare(v, days, k, lat)!);
    expect(w).toBeGreaterThanOrEqual(0); expect(w).toBeLessThan(y); expect(y).toBeLessThan(e); expect(e).toBeLessThanOrEqual(1);
  });
  it('fait la nuit hors du jour, et garde le changement d\'heure', () => {
    const sh = yearSheet('2026', lat, lon), v = light.get('house')!.clear;
    expect(luxAt(sh, days, v, 15, 7 * 60)).toBeNull(); expect(luxAt(sh, days, v, 172, 7 * 60)).toBeGreaterThan(0); expect(luxAt(sh, days, v, 365, 13 * 60)).toBeGreaterThan(0);
    // Le soleil se couche une heure plus tard à la montre après le 29 mars.
    expect(luxAt(sh, days, v, 80, 20 * 60)).toBeNull(); expect(luxAt(sh, days, v, 95, 20 * 60)).toBeGreaterThan(0);
  });
  it("fait entrer le soleil plus loin en hiver, et inverse les saisons dans l'autre hémisphère", () => {
    const f = floorSun(s), m = finish(floorYear(days, lat, f.base, f.begin)), lit = (d: Float32Array) => d.reduce((a, v) => a + (v > 0 ? 1 : 0), 0);
    expect(lit(m.winter.data)).toBeGreaterThan(lit(m.summer.data)); expect(Math.max(...m.year.data)).toBeLessThan(13);
    expect([inSeason(0, 'winter', 45), inSeason(0, 'winter', -45), inSeason(0, 'summer', -45), inSeason(3, 'summer', 45), inSeason(3, 'winter', 45), inSeason(3, 'year', 45)]).toEqual([true, false, true, false, false, true]);
  });
  it('supporte la nuit et le jour polaires', () => {
    const d = typeDays('2026', 88, 15), l = finish(lightYear(d, probe)), sh = yearSheet('2026', 88, 15);
    expect(brightShare(l.get('house')!.clear, d, 'winter', 88)).toBeNull(); expect(luxAt(sh, d, l.get('house')!.clear, 172, 60)).toBeGreaterThan(0);
  });
});

it('passe au 21 suivant et boucle sur la même année', () => {
  expect(['2026-04-03', '2026-04-21', '2026-12-27', '2026-12-21'].map(next21)).toEqual(['2026-04-21', '2026-05-21', '2026-12-21', '2026-01-21']);
});
