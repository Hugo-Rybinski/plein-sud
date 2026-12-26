import { expect, it } from 'vitest';
import prompt from '../prompt.md?raw';
import { emptyProject, parseProject, wallLength } from '../src/model';
import { buildScene, roomSpans, spanHours } from '../src/sim';
import { daySun } from '../src/sun';

const example = JSON.parse([...prompt.matchAll(/```json\n([\s\S]*?)```/g)].at(-1)![1]);

it("l'exemple de prompt.md s'ouvre avec les pièces et surfaces annoncées", () => {
  const p = parseProject(example), s = buildScene(p)!;
  const area = Object.fromEntries(s.rooms.map((r) => [r.name, r.area]));
  expect(Object.keys(area).sort()).toEqual(['Bathroom', 'Bedroom', 'Living room']);
  // La grille de 10 cm du site rogne un peu les petites pièces.
  for (const [name, m2] of [['Living room', 30], ['Bedroom', 11.9], ['Bathroom', 8.75]] as const) expect(Math.abs(area[name] / m2 - 1)).toBeLessThan(0.07);
  expect(s.rooms.map((r) => r.windows.length)).toEqual([1, 1, 1]);
  for (const o of p.openings) { const l = wallLength(p.walls.find((w) => w.id === o.wall)!); expect(o.pos - o.width / 2).toBeGreaterThanOrEqual(0); expect(o.pos + o.width / 2).toBeLessThanOrEqual(l); }
  expect(roomSpans(s, daySun(p.date, p.lat, p.lon)).every((v) => spanHours(v) > 0)).toBe(true);
});
it('la relecture ne change aucune valeur de cet exemple', () => { expect(parseProject(example)).toMatchObject(example); });
it("l'exemple ne contient que des champs connus", () => { const known = Object.keys(emptyProject()); expect(Object.keys(example).filter((k) => !known.includes(k))).toEqual([]); });
