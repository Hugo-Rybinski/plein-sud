import { describe, expect, it } from 'vitest';
import { emptyProject, parseProject, sampleProject, type Project } from '../src/model';
import { buildScene, hoursField, instantField, luxField, outdoorHours, pointSpans, roomSpans, skyField, spanHours, sunAtPoint, sunOutside, planDir, northFrom } from '../src/sim';
import { Around, EMPTY_SITE, type Site, readBuildings, readFar, readLand, readRelief } from '../src/near';
import { fromUnit, moved, toUnit } from '../src/osm';
import { dayPosition, daySun, isDst, minuteAt, sunAt, timezone } from '../src/sun';

const D = Math.PI / 180;

/** Pièce de 6 × 4 m (axes des murs), une baie de 2 m au sud, nord en haut du plan. */
function box(): Project {
  const p = emptyProject();
  const w = (id: string, ax: number, ay: number, bx: number, by: number) => p.walls.push({ id, kind: 'wall', ax, ay, bx, by });
  w('n', 0, 0, 6, 0); w('e', 6, 0, 6, 4); w('s', 6, 4, 0, 4); w('o', 0, 4, 0, 0);
  p.openings.push({ id: 'b', wall: 's', type: 'window', pos: 3, width: 2, sill: 0, height: 2, trans: 1, overhang: 0 });
  return p;
}

describe('soleil', () => {
  it('culmine à la bonne hauteur aux solstices à Paris', () => {
    const max = (d: string) => { const s = daySun(d, 48.8566, 2.3522); return Math.max(...Array.from({ length: 1440 }, (_, m) => s.at(m).alt)) / D; };
    expect(max('2026-06-21')).toBeCloseTo(90 - 48.8566 + 23.44, 0);
    expect(max('2026-12-21')).toBeCloseTo(90 - 48.8566 - 23.44, 0);
  });
  it("est à l'est le matin et à l'ouest le soir, au nord à midi dans l'hémisphère sud", () => {
    expect(sunAt(Date.UTC(2026, 2, 20, 6, 30), 48.85, 2.35).az / D).toBeCloseTo(95, -1);
    expect(sunAt(Date.UTC(2026, 2, 20, 17, 30), 48.85, 2.35).az / D).toBeCloseTo(265, -1);
    const syd = sunAt(Date.UTC(2026, 5, 21, 2), -33.87, 151.2).az / D;
    expect(Math.min(syd, 360 - syd)).toBeLessThan(5);
  });
  it("donne le lever et le coucher en heure locale, heure d'été comprise", () => {
    expect(timezone(48.8566, 2.3522)).toBe('Europe/Paris');
    const s = daySun('2026-06-21', 48.8566, 2.3522);
    expect(Math.abs(s.rise! - (5 * 60 + 47))).toBeLessThan(8); // éphémérides : 5 h 47
    expect(Math.abs(s.set! - (21 * 60 + 58))).toBeLessThan(8); // 21 h 58
  });
  it("place le zénith entre lever et coucher, et reconnaît l'heure d'été", () => {
    const s = daySun('2026-12-21', 48.8566, 2.3522);
    expect(Math.abs(s.noon - (12 * 60 + 49))).toBeLessThan(3);
    expect(Math.abs(s.noon - (s.rise! + s.set!) / 2)).toBeLessThan(3);
    expect(isDst('2026-06-21', 'Europe/Paris')).toBe(true);
    expect(isDst('2026-12-21', 'Europe/Paris')).toBe(false);
    expect(isDst('2026-01-10', 'Australia/Sydney')).toBe(true);
  });
  it("garde la place de l'heure entre lever, zénith et coucher d'une saison à l'autre", () => {
    const e = daySun('2026-06-21', 48.8566, 2.3522), h = daySun('2026-12-21', 48.8566, 2.3522);
    expect(minuteAt(h, dayPosition(e, e.noon))).toBe(h.noon);
    expect(minuteAt(h, dayPosition(e, e.rise!))).toBe(h.rise);
    expect(minuteAt(h, dayPosition(e, e.set!))).toBe(h.set);
    expect(minuteAt(h, dayPosition(e, (e.noon + e.set!) / 2))).toBeCloseTo((h.noon + h.set!) / 2, -0.5);
    for (const d of [e, h, daySun('2026-06-21', 78, 15)]) for (let m = 0; m < 1440; m += 7) expect(minuteAt(d, dayPosition(d, m))).toBe(m);
    expect(Number.isFinite(minuteAt(daySun('2026-12-21', 78, 15), 0.5))).toBe(true);
  });
  it('gère le jour et la nuit polaires', () => {
    expect(daySun('2026-06-21', 78, 15).always).toBe('day');
    expect(daySun('2026-12-21', 78, 15).always).toBe('night');
  });
});

describe('simulation', () => {
  it('détecte la pièce et sa surface intérieure', () => {
    const s = buildScene(box())!;
    expect(s.rooms).toHaveLength(1);
    expect(Math.abs(s.rooms[0].area - 5.7 * 3.7)).toBeLessThan(1.5);
    expect(s.rooms[0].windows).toHaveLength(1);
  });
  it('place la tache de soleil à la profondeur attendue', () => {
    const s = buildScene(box())!, sun = { az: Math.PI, alt: 45 * D };
    // Linteau à 2 m, face extérieure à y = 4,15 : la tache va jusqu'à y = 2,15.
    expect(sunAtPoint(s, 3, 2.25, 0, sun)).toBe(1);
    expect(sunAtPoint(s, 3, 2.05, 0, sun)).toBe(0);
    expect(sunAtPoint(s, 1.9, 3, 0, sun)).toBe(0); // à côté de la baie
    expect(sunAtPoint(s, 3, 3, 0, { az: 0, alt: 45 * D })).toBe(0); // soleil au nord
  });
  it("tient compte du nord, de l'avancée et des obstacles", () => {
    const sun = { az: Math.PI, alt: 45 * D };
    const p = box(); p.north = 180;
    expect(sunAtPoint(buildScene(p)!, 3, 3, 0, { az: 0, alt: 45 * D })).toBe(1);
    const q = box(); q.openings[0].overhang = 1;
    expect(sunAtPoint(buildScene(q)!, 3, 3, 0, sun)).toBe(0); // le bord limite passe à y = 3,15
    expect(sunAtPoint(buildScene(q)!, 3, 3.3, 0, sun)).toBe(1);
    const r = box(); r.walls.push({ id: 'x', kind: 'obstacle', ax: -20, ay: 9, bx: 20, by: 9, height: 10 });
    expect(sunAtPoint(buildScene(r)!, 3, 3, 0, sun)).toBe(0);
    r.elevation = 8; // 2 m d'obstacle restants
    expect(sunAtPoint(buildScene(r)!, 3, 3, 0, sun)).toBe(1);
  });
  it("pénètre plus loin en hiver qu'en été", () => {
    const s = buildScene(box())!;
    const lit = (d: string) => { const day = daySun(d, 48.8566, 2.3522); let best = 0; for (let m = 0; m < 1440; m += 30) best = Math.max(best, instantField(s, day.at(m)).data.reduce((a, b) => a + b, 0)); return best; };
    expect(lit('2026-12-21')).toBeGreaterThan(2 * lit('2026-06-21'));
  });
  it('classe le sol par moment de la journée', () => {
    const p = box(); p.openings.push({ ...p.openings[0], id: 'est', wall: 'e', pos: 2 }, { ...p.openings[0], id: 'ouest', wall: 'o', pos: 2 });
    const s = buildScene(p)!, day = daySun('2026-06-21', 48.8566, 2.3522), { hours, moments } = hoursField(s, day);
    const at = (x: number, y: number) => Math.floor((y - moments.y0) / moments.res) * moments.nx + Math.floor((x - moments.x0) / moments.res);
    expect(moments.data[at(5.6, 2)]).toBe(1); // devant la baie est
    expect(moments.data[at(0.4, 2)]).toBe(3); // devant la baie ouest
    expect(moments.data[at(3, 3.7)]).toBe(2); // devant la baie sud
    for (let c = 0; c < hours.data.length; c++) expect(moments.data[c] > 0).toBe(hours.data[c] > 0);
    const total = pointSpans(s, day, 3, 3.65).reduce((a, b) => a + b.to - b.from, 0) / 60;
    expect(Math.abs(total - hours.data[at(3, 3.65)])).toBeLessThan(0.4);
  });
  it("projette l'ombre de la maison dehors, avancée comprise", () => {
    const p = box(), s = buildScene(p)!, sun = { az: Math.PI, alt: 45 * D };
    // Mur nord, face extérieure à y = -0,15 ; toit à 2,7 m : à 45°, l'ombre va jusqu'à y = -2,85.
    expect(sunOutside(s, 3, -2.7, sun)).toBe(false);
    expect(sunOutside(s, 3, -3, sun)).toBe(true);
    expect(sunOutside(s, 3, 5, sun)).toBe(true); // terrasse au sud
    p.openings[0].overhang = 1.5;
    const t = buildScene(p)!;
    expect(sunOutside(t, 3, 4.5, { az: Math.PI, alt: 80 * D })).toBe(false); // sous l'avancée
    expect(sunOutside(t, 3, 7, { az: Math.PI, alt: 80 * D })).toBe(true);
    const day = daySun('2026-12-21', 48.8566, 2.3522), h = outdoorHours(t, day, 10).hours, at = (x: number, y: number) => h.data[Math.floor((y - h.y0) / h.res) * h.nx + Math.floor((x - h.x0) / h.res)];
    expect(at(3, 9)).toBeGreaterThan(7); expect(at(3, -1)).toBeLessThan(1); expect(at(3, 2)).toBe(0);
  });
  describe('alentours', () => {
    const here = { lat: 45, lon: 5 }, foot: [number, number][] = [[1, 1], [3, 2], [5, 3]], frame = { x: 3, y: 2, north: 0, ground: 0, foot };
    /** Immeuble rectangulaire, en mètres autour de la maison (est, sud). */
    const block = (x0: number, y0: number, x1: number, y1: number, h: number) => ({ rings: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => { const g = moved(here, x, -y); return [g.lat, g.lon] as [number, number]; })], h, guess: false });
    const site = (o: Partial<Site>): Site => ({ ...EMPTY_SITE, ...here, ...o });
    it("porte l'ombre d'un immeuble au sud, dehors et dedans", () => {
      // Façade nord à 20 m au sud du centre, haute de 20 m : à 45°, l'ombre s'arrête au centre.
      const a = new Around(site({ buildings: [block(-30, 20, 30, 30, 20)] }), here, frame, 30), s = buildScene(box(), a)!, sun = { az: Math.PI, alt: 45 * D };
      expect(sunOutside(s, 3, 9, sun)).toBe(false); expect(sunOutside(s, -5, -3, sun)).toBe(true);
      const low = { az: Math.PI, alt: 25 * D };
      expect(sunAtPoint(s, 3, 3, 0, low)).toBe(0); expect(sunAtPoint(buildScene(box())!, 3, 3, 0, low)).toBe(1);
      expect(a.rise(3, 2, 0, 0, 1)).toBeCloseTo(1, 1); expect(a.rise(3, 2, 0, 0, -1)).toBe(0);
      expect(skyField(s).data.reduce((x, y) => x + y)).toBeLessThan(skyField(buildScene(box())!).data.reduce((x, y) => x + y));
    });
    it("fait de l'ombre avec les arbres du pinceau, à leur hauteur", () => {
      const p = box(); p.forest = [{ x: 3, y: 14, r: 3, h: 10 }];
      const s = buildScene(p, new Around(EMPTY_SITE, here, { ...frame, trees: p.forest }, 30))!, sun = { az: Math.PI, alt: 45 * D };
      expect(sunOutside(s, 3, 7, sun)).toBe(false); // lisière à y = 11, ombre de 10 m
      expect(sunOutside(s, 10, 7, sun)).toBe(true);
      expect(sunOutside(s, 3, 14, sun)).toBe(false); expect(s.around!.built(3, 14)).toBe(false); // sous les arbres : à l'ombre, mais étudié
      expect(parseProject(JSON.parse(JSON.stringify(p))).forest).toEqual(p.forest);
    });
    it('suit la rotation du plan', () => {
      // Nord à 90° : l'est réel est en bas du plan.
      const a = new Around(site({ buildings: [block(20, -30, 30, 30, 20)] }), here, { ...frame, north: 90 }, 30);
      expect(a.built(3, 27)).toBe(true); expect(a.built(28, 2)).toBe(false);
      expect(a.blocks({ az: 90 * D, alt: 30 * D })!(3, 7, 0)).toBe(true);
      expect(a.rise(3, 2, 0, 0, 1)).toBeCloseTo(1, 1);
    });
    it('ne compte pas la maison elle-même, et tient compte de la hauteur du plancher', () => {
      expect(new Around(site({ buildings: [block(-4, -3, 4, 3, 8)] }), here, frame, 30).solids).toHaveLength(0);
      const b = new Around(site({ buildings: [block(-30, 10, 30, 20, 6)] }), here, { ...frame, ground: -9 }, 30), sun = { az: Math.PI, alt: 10 * D };
      expect(b.blocks(sun)!(3, 2, 0)).toBe(false); expect(b.blocks(sun)!(3, 2, -9)).toBe(true);
    });
    it("cache le soleil derrière une montagne", () => {
      const r = readRelief(() => 0, (x) => (x > 9000 && x < 11000 ? 1500 : 0)), a = new Around(site(r), here, frame, 30);
      expect(a.horizon(90 * D) / D).toBeGreaterThan(8); expect(a.horizon(270 * D)).toBe(0);
      expect(a.hidden({ az: 90 * D, alt: 5 * D })).toBe(true); expect(a.hidden({ az: 270 * D, alt: 5 * D })).toBe(false);
      expect(readRelief((x) => x * 0.1, () => 0).slope[0]).toBeCloseTo(0.1, 5);
    });
    it('prolonge le terrain au loin sans marche, avec la courbure de la Terre', () => {
      const plane = (x: number, y: number) => 500 + 0.1 * x - 0.05 * y, up = site({ land: readLand(plane), far: readFar(plane, (x, y) => plane(x, y) + 7, plane) }), a = new Around(up, here, { ...frame, relief: true }, 30), o = a.groundAt(0, 150) + 7.5;
      // Juste avant et juste après le bord, malgré les 7 m d'écart entre les deux sources.
      for (const [x, y] of [[199, 60], [201, 60], [-201, -90], [30, 201], [-150, -201]]) expect(a.groundAt(x, y) - o).toBeCloseTo(0.1 * x - 0.05 * y, 0);
      expect(Math.abs(a.groundAt(10000, 3000) - o - 850 + (0.87 * 109e6) / (2 * 6371000))).toBeLessThan(1);
    });
    it('fait suivre au sol les pentes du terrain, avec une terrasse sous la maison', () => {
      const up = site({ land: readLand((_, y) => 200 - 0.5 * y) }), a = new Around(up, here, { ...frame, relief: true }, 30);
      expect(a.groundAt(3, 2)).toBeCloseTo(0, 1); expect(a.groundAt(3, -23)).toBeCloseTo(12.5, 0); expect(a.groundAt(3, 27)).toBeCloseTo(-12.5, 0);
      expect(new Around(up, here, frame, 30).groundAt(3, 27)).toBe(0);
    });
    it("met un versant à l'ombre quand le soleil passe derrière lui", () => {
      // Le terrain monte de 50 % vers le sud : un soleil au sud à 20° reste caché, à 40° il éclaire.
      const s = buildScene(box(), new Around(site({ land: readLand((_, y) => 0.5 * y) }), here, { ...frame, relief: true }, 30))!, lit = (alt: number) => sunOutside(s, 20, -15, { az: Math.PI, alt: alt * D });
      expect(lit(20)).toBe(false); expect(lit(40)).toBe(true);
    });
    it('lit les hauteurs et recolle les contours découpés', () => {
      const q = (lat: number, lon: number) => ({ lat, lon }), sq = [q(0, 0), q(0, 1), q(1, 1), q(0, 0)];
      const { buildings } = readBuildings([
        { type: 'way', tags: { building: 'yes', height: '12,5 m' }, geometry: sq }, { type: 'way', tags: { building: 'yes', 'building:levels': '3' }, geometry: sq }, { type: 'way', tags: { building: 'garage' }, geometry: sq },
        { type: 'relation', tags: { building: 'yes' }, members: [{ type: 'way', geometry: [q(0, 0), q(0, 1), q(1, 1)] }, { type: 'way', geometry: [q(0, 0), q(1, 0), q(1, 1)] }] }]);
      expect(buildings.map((b) => b.h)).toEqual([12.5, 10, 3, 6]); expect(buildings[3].rings[0]).toHaveLength(4);
    });
  });
  it('déplace les coordonnées du bon nombre de mètres', () => {
    const g = moved({ lat: 45, lon: 5 }, 100, 200);
    expect((g.lat - 45) * 111320).toBeCloseTo(200, -1);
    expect((g.lon - 5) * 111320 * Math.cos(45 * D)).toBeCloseTo(100, -1);
    const u = toUnit({ lat: 45.764, lon: 4.8357 }), b = fromUnit(u.x, u.y);
    expect(b.lat).toBeCloseTo(45.764, 8); expect(b.lon).toBeCloseTo(4.8357, 8);
  });
  it('donne un éclairement plausible sous ciel couvert', () => {
    const s = buildScene(box())!, sky = skyField(s);
    const lux = luxField(s, sky, { az: Math.PI, alt: 40 * D }, 'overcast').rooms[0];
    const df = lux / (300 + 21000 * Math.sin(40 * D)); // facteur de lumière du jour, vitrage 4 m² pour 21 m²
    expect(df).toBeGreaterThan(0.02);
    expect(df).toBeLessThan(0.12);
    expect(luxField(s, sky, { az: 0, alt: -0.2 }, 'clear').rooms[0]).toBe(0);
  });
  it('trouve cinq pièces dans la maison exemple, avec des durées bornées par le jour', () => {
    const p = sampleProject(), s = buildScene(p)!;
    expect(s.rooms.map((r) => r.name).sort()).toEqual(['Chambre 1', 'Chambre 2', 'Cuisine', 'Salle de bain', 'Séjour']);
    const day = daySun('2026-12-21', p.lat, p.lon), h = roomSpans(s, day).map(spanHours);
    for (const v of h) expect(v).toBeLessThanOrEqual((day.set! - day.rise!) / 60 + 0.4);
    expect(h[s.rooms.findIndex((r) => r.name === 'Séjour')]).toBeGreaterThan(5);
  });
  it("ne simule rien tant que la maison n'est pas fermée", () => {
    const p = box(); p.walls.pop();
    expect(buildScene(p)!.rooms).toHaveLength(0);
  });
  it('relit un projet exporté et refuse un fichier quelconque', () => {
    const p = sampleProject();
    expect(parseProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(() => parseProject({ a: 1 })).toThrow();
  });
});

describe('nord réglé par une flèche', () => {
  it('retrouve le nord du plan à partir de n\'importe quelle direction connue', () => {
    for (const north of [0, 15, 200, 345]) for (const b of [0, 90, 123, 270]) { const [dx, dy] = planDir((b * Math.PI) / 180, north); expect(Math.abs(((northFrom(dx * 3, dy * 3, b) - north + 540) % 360) - 180)).toBeLessThan(1e-6); }
  });
});
