import tzlookup from 'tz-lookup';
import type { Sky } from './model';

const R = Math.PI / 180;
export interface Sun { /** Azimut en radians, horaire depuis le nord. */ az: number; /** Hauteur en radians. */ alt: number }

/** Position du soleil (algorithme NOAA, réfraction comprise). */
export function sunAt(utcMs: number, lat: number, lon: number): Sun {
  const T = (utcMs / 86400000 + 2440587.5 - 2451545) / 36525;
  const L = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = (357.52911 + T * (35999.05029 - 0.0001537 * T)) * R;
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M) * (0.019993 - 0.000101 * T) + Math.sin(3 * M) * 0.000289;
  const om = (125.04 - 1934.136 * T) * R;
  const lam = (L + C - 0.00569 - 0.00478 * Math.sin(om)) * R;
  const eps = (23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om)) * R;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const y = Math.tan(eps / 2) ** 2, L0 = L * R;
  const eqT = 4 / R * (y * Math.sin(2 * L0) - 2 * e * Math.sin(M) + 4 * e * y * Math.sin(M) * Math.cos(2 * L0) - 0.5 * y * y * Math.sin(4 * L0) - 1.25 * e * e * Math.sin(2 * M));
  const utcMin = (utcMs / 60000) % 1440;
  const ha = ((utcMin + eqT + 4 * lon) / 4 - 180) * R;
  const la = lat * R;
  const sinAlt = Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha);
  let alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const az = Math.atan2(-Math.sin(ha) * Math.cos(dec), Math.cos(la) * Math.sin(dec) - Math.sin(la) * Math.cos(dec) * Math.cos(ha));
  const deg = alt / R;
  if (deg > -0.9) alt += (1.02 / Math.tan((deg + 10.3 / (deg + 5.11)) * R) / 60) * R;
  return { az: (az + 2 * Math.PI) % (2 * Math.PI), alt };
}

export function timezone(lat: number, lon: number): string {
  try { return tzlookup(lat, lon); } catch { return 'UTC'; }
}

function offsetMin(tz: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(utcMs);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return Math.round((Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute')) - utcMs) / 60000);
}

/** Vrai si l'heure d'été est en vigueur à cette date. */
export function isDst(date: string, tz: string): boolean {
  const y = Number(date.slice(0, 4)), [, m, d] = date.split('-').map(Number), off = (mo: number, da: number) => offsetMin(tz, Date.UTC(y, mo, da, 12));
  return off(m - 1, d) > Math.min(off(0, 1), off(6, 1));
}

/** Instant UTC de 0 h locale ; le décalage est pris à midi pour ignorer les jours de changement d'heure. */
export function dayStart(date: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const noon = Date.UTC(y, m - 1, d, 12);
  return noon - 43200000 - offsetMin(tz, noon) * 60000;
}

/** Le 21 du mois, ou celui du mois suivant si la date est déjà un 21 ; après décembre, on revient en janvier de la même année. */
export function next21(date: string): string {
  const [y, m, d] = date.split('-');
  return `${y}-${String(d === '21' ? (Number(m) % 12) + 1 : Number(m)).padStart(2, '0')}-21`;
}
export interface DaySun { rise: number | null; set: number | null; always: 'day' | 'night' | null; /** Minute où le soleil est au plus haut. */ noon: number; at: (min: number) => Sun }

/** Demi-journée qui sert d'échelle : du zénith au lever ou au coucher. Null s'il n'y a ni l'un ni l'autre. */
function halfDay(d: DaySun, after: boolean): number | null {
  if (d.always) return d.always === 'day' ? 720 : null;
  const edge = after ? d.set : d.rise;
  if (edge === null) return null;
  return (((after ? edge - d.noon : d.noon - edge) % 1440) + 1440) % 1440 || null;
}
/** Place d'une heure dans la journée : -1 au lever, 0 au zénith, 1 au coucher ; au-delà, la nuit. */
export function dayPosition(d: DaySun, min: number): number {
  const off = ((((min - d.noon + 720) % 1440) + 1440) % 1440) - 720, half = halfDay(d, off > 0);
  if (!half) return off / 720;
  const a = Math.abs(off), v = a <= half ? a / half : 1 + (a - half) / Math.max(1, 720 - half);
  return off < 0 ? -v : v;
}
/** Heure qui occupe la même place un autre jour. */
export function minuteAt(d: DaySun, pos: number): number {
  const half = halfDay(d, pos > 0) ?? 0, a = Math.abs(pos), off = a <= 1 ? a * half : half + (a - 1) * (720 - half);
  return Math.round(((d.noon + (pos < 0 ? -off : off)) % 1440 + 1440) % 1440) % 1440;
}

export function daySun(date: string, lat: number, lon: number): DaySun {
  const start = dayStart(date, timezone(lat, lon));
  const at = (min: number) => sunAt(start + min * 60000, lat, lon);
  let rise: number | null = null, set: number | null = null;
  let prev = at(0).alt > 0;
  const first = prev;
  let noon = 0, top = -9;
  for (let m = 1; m <= 1440; m++) {
    const alt = at(m).alt, up = alt > 0;
    if (alt > top) { top = alt; noon = m; }
    if (up && !prev) rise ??= m;
    if (!up && prev) set = m;
    prev = up;
  }
  return { rise, set, always: rise === null && set === null ? (first ? 'day' : 'night') : null, noon, at };
}

/** Éclairements extérieurs en lux (modèle IES) : soleil direct face au rayon, et ciel sur un plan horizontal. */
export function outdoorLux(alt: number, sky: Sky): { sun: number; sky: number } {
  if (alt <= 0) return { sun: 0, sky: 0 };
  const s = Math.sin(alt);
  if (sky === 'clear') return { sun: 127500 * Math.exp(-0.21 / s), sky: 800 + 15500 * Math.sqrt(s) };
  if (sky === 'partly') return { sun: 127500 * Math.exp(-0.8 / s), sky: 300 + 45000 * s };
  return { sun: 0, sky: 300 + 21000 * s };
}
