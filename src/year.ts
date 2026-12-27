/** Lumière au fil de l'année : quelques journées types, résumées en une image et en une carte au sol. */
import { ramp } from './colors';
import type { Sky } from './model';
import type { Field } from './sim';
import { type DaySun, type Sun, dayPosition, daySun, minuteAt } from './sun';

export const SKIES: Sky[] = ['clear', 'partly', 'overcast'];
/** Assez clair sans lampe : 300 lux sur la moitié du sol, comme dans la norme européenne EN 17037. */
export const GOOD = 300;
/** Instants étudiés par journée, répartis du lever au coucher. */
const TIMES = 24, FLOOR_TIMES = 16;
export type Season = 'year' | 'winter' | 'summer';
/** Points de mesure, rangés par groupe : la maison, un niveau, une pièce. at(soleil)(ciel) donne les lux de chaque point. */
export interface Probe { groups: { id: string; pts: number[] }[]; at: (sun: Sun) => (sky: Sky) => ArrayLike<number> }
/** Une journée type ; len est la durée du jour, en minutes. */
export interface TypeDay { month: number; doy: number; day: DaySun; len: number }

const length = (d: DaySun) => (d.always ? (d.always === 'day' ? 1440 : 0) : d.rise === null || d.set === null ? 0 : (d.set - d.rise + 1440) % 1440);
const iso = (y: string, doy: number) => new Date(Date.UTC(Number(y), 0, doy)).toISOString().slice(0, 10);
/** Deux journées par mois suffisent : le soleil change peu en deux semaines. */
export function typeDays(y: string, lat: number, lon: number): TypeDay[] {
  return Array.from({ length: 24 }, (_, i) => {
    const month = i >> 1, date = `${y}-${String(month + 1).padStart(2, '0')}-${i % 2 ? '23' : '08'}`, day = daySun(date, lat, lon);
    return { month, doy: (Date.parse(date) - Date.UTC(Number(y), 0, 1)) / 86400000 + 1, day, len: length(day) };
  });
}
/** Les trois mois les plus sombres ou les plus clairs, selon l'hémisphère. */
export const inSeason = (month: number, s: Season, lat: number) => s === 'year' || (s === 'winter') === (lat >= 0 ? [11, 0, 1] : [5, 6, 7]).includes(month) && [11, 0, 1, 5, 6, 7].includes(month);
const place = (k: number, n: number) => -1 + (2 * (k + 0.5)) / n;

/** Par groupe et par ciel : l'éclairement atteint sur la moitié du sol, à chaque instant de chaque journée type. */
export type YearLight = Map<string, Record<Sky, Float32Array>>;
export function* lightYear(days: TypeDay[], probe: Probe): Generator<number, YearLight> {
  const out: YearLight = new Map(probe.groups.map((g) => [g.id, { clear: new Float32Array(days.length * TIMES), partly: new Float32Array(days.length * TIMES), overcast: new Float32Array(days.length * TIMES) }]));
  for (let i = 0; i < days.length; i++) for (let k = 0; k < TIMES && days[i].len; k++) {
    const sun = days[i].day.at(minuteAt(days[i].day, place(k, TIMES)));
    if (sun.alt > 0) {
      const lux = probe.at(sun);
      for (const sky of SKIES) { const v = lux(sky); for (const g of probe.groups) out.get(g.id)![sky][i * TIMES + k] = median(g.pts.map((c) => v[c])); }
    }
    yield (i + k / TIMES) / days.length;
  }
  return out;
}
function median(v: number[]) { if (!v.length) return 0; v.sort((a, b) => a - b); return v[v.length >> 1]; }
/** Part de la journée, du lever au coucher, où il fait assez clair sans lampe ; null si le jour ne se lève pas. */
export function brightShare(v: Float32Array, days: TypeDay[], season: Season, lat: number): number | null {
  let good = 0, all = 0;
  days.forEach((d, i) => { if (!inSeason(d.month, season, lat)) return; all += d.len; let n = 0; for (let k = 0; k < TIMES; k++) if (v[i * TIMES + k] >= GOOD) n++; good += (d.len * n) / TIMES; });
  return all ? good / all : null;
}
/** Heures de soleil direct par jour, en moyenne sur chaque saison. */
export function* floorYear(days: TypeDay[], lat: number, base: Field, begin: (sun: Sun) => (c: number) => boolean): Generator<number, Record<Season, Field>> {
  const n = base.data.length, seasons = ['year', 'winter', 'summer'] as const, sum = { year: new Float32Array(n), winter: new Float32Array(n), summer: new Float32Array(n) };
  for (let i = 0; i < days.length; i++) {
    const d = days[i], into = seasons.filter((s) => inSeason(d.month, s, lat)).map((s) => ({ to: sum[s], add: d.len / 60 / FLOOR_TIMES / days.filter((q) => inSeason(q.month, s, lat)).length }));
    for (let k = 0; k < FLOOR_TIMES && d.len; k++) {
      const sun = d.day.at(minuteAt(d.day, place(k, FLOOR_TIMES)));
      if (sun.alt > 0) { const lit = begin(sun); for (let c = 0; c < n; c++) if (base.mask[c] && lit(c)) for (const { to, add } of into) to[c] += add; }
      yield (i + k / FLOOR_TIMES) / days.length;
    }
  }
  return { year: { ...base, data: sum.year }, winter: { ...base, data: sum.winter }, summer: { ...base, data: sum.summer } };
}

// ---- Image de l'année : un jour par colonne, une heure par ligne ----
export const LUX_TOP = 3000;
const LOW = 30, tone = (v: number) => Math.log(Math.max(v, LOW) / LOW) / Math.log(LUX_TOP / LOW);
/** Place de la limite « assez clair » sur l'échelle de couleurs, de 0 à 1. */
export const GOOD_AT = tone(GOOD);
export interface Sheet { y: string; count: number; days: DaySun[]; /** Heures affichées, en minutes. */ from: number; to: number }
/** Chaque colonne a ses propres lever et coucher : le changement d'heure reste net. */
export function yearSheet(y: string, lat: number, lon: number): Sheet {
  const count = (Date.UTC(Number(y) + 1, 0, 1) - Date.UTC(Number(y), 0, 1)) / 86400000, days = Array.from({ length: Math.ceil(count / 3) }, (_, i) => daySun(iso(y, i * 3 + 1), lat, lon));
  const plain = days.every((d) => d.rise !== null && d.set !== null && d.set > d.rise);
  return { y, count, days, from: plain ? Math.floor(Math.min(...days.map((d) => d.rise!)) / 60) * 60 : 0, to: plain ? Math.ceil(Math.max(...days.map((d) => d.set!)) / 60) * 60 : 1440 };
}
/** Lux un jour et à une heure donnés, entre les journées types voisines ; null la nuit. */
export function luxAt(s: Sheet, types: TypeDay[], v: Float32Array, doy: number, min: number): number | null {
  const d = s.days[Math.min(s.days.length - 1, Math.floor((doy - 1) / 3))], pos = dayPosition(d, min);
  if (d.always === 'night' || Math.abs(pos) > 1) return null;
  let j = types.findIndex((t) => t.doy > doy); if (j < 0) j = 0;
  const i = (j + types.length - 1) % types.length, gap = (types[j].doy - types[i].doy + s.count) % s.count, f = ((doy - types[i].doy + s.count) % s.count) / gap;
  const q = Math.max(0, Math.min(TIMES - 1, ((pos + 1) / 2) * TIMES - 0.5)), a = Math.floor(q), b = Math.min(TIMES - 1, a + 1), log = (n: number, k: number) => Math.log(Math.max(1, v[n * TIMES + k]));
  // Une journée type sans soleil n'a rien à apporter à sa voisine.
  const at = (n: number) => log(n, a) * (1 - (q - a)) + log(n, b) * (q - a), w = !types[i].len ? 1 : !types[j].len ? 0 : f;
  return Math.exp(at(i) * (1 - w) + at(j) * w);
}
export function paintSheet(s: Sheet, types: TypeDay[], v: Float32Array): HTMLCanvasElement {
  const c = document.createElement('canvas'), W = (c.width = s.days.length), H = (c.height = Math.round((s.to - s.from) / 10)), ctx = c.getContext('2d')!, img = ctx.createImageData(W, H);
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) { const lux = luxAt(s, types, v, x * 3 + 1, s.to - (y + 0.5) * 10); img.data.set([...(lux === null ? [34, 48, 74] : ramp(tone(lux))), 255], (y * W + x) * 4); }
  ctx.putImageData(img, 0, 0);
  return c;
}
