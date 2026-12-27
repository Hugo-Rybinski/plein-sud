import type { Field } from './sim';

/** Rampe du froid au chaud : bleu, turquoise, jaune, orange, rouge. */
const STOPS = [[43, 76, 170], [48, 145, 205], [112, 196, 165], [250, 216, 92], [240, 130, 48], [190, 32, 38]];
export const SUN_RGB = [255, 190, 60];

export function ramp(t: number): [number, number, number] {
  const v = Math.max(0, Math.min(1, t)) * (STOPS.length - 1), i = Math.min(STOPS.length - 2, Math.floor(v)), f = v - i;
  return [0, 1, 2].map((k) => Math.round(STOPS[i][k] + (STOPS[i + 1][k] - STOPS[i][k]) * f)) as [number, number, number];
}
export const cssRamp = `linear-gradient(90deg, ${STOPS.map((s) => `rgb(${s})`).join(',')})`;

export type Mode = 'instant' | 'hours' | 'moments' | 'lux' | 'year';
/** Matin, milieu de journée, fin de journée. */
export const PERIOD_RGB = [[42, 120, 214], [237, 161, 0], [194, 56, 107]];
/** Haut des échelles : dehors, le soleil dure plus longtemps et éclaire dix fois plus. */
export const scale = { hours: 8, lux: 10000 };
export function setOutdoorScale(on: boolean) { scale.hours = on ? 14 : 8; scale.lux = on ? 100000 : 10000; }
/** Haut de l'échelle des moyennes sur l'année, en heures par jour. */
export const YEAR_TOP = 6;
export const LUX_MIN = 30;
export const luxT = (v: number) => Math.log(Math.max(v, LUX_MIN) / LUX_MIN) / Math.log(scale.lux / LUX_MIN);

export function paintField(f: Field, mode: Mode, canvas = document.createElement('canvas')): HTMLCanvasElement {
  canvas.width = f.nx; canvas.height = f.ny;
  const ctx = canvas.getContext('2d')!, img = ctx.createImageData(f.nx, f.ny), d = img.data;
  for (let c = 0; c < f.data.length; c++) {
    if (!f.mask[c]) continue;
    const v = f.data[c], o = c * 4;
    let rgb: number[], a: number;
    if (mode === 'instant') { rgb = SUN_RGB; a = v > 0 ? 110 + 130 * Math.min(1, v) : 0; }
    else if (mode === 'moments') { rgb = v ? PERIOD_RGB[v - 1] : SUN_RGB; a = v ? 140 + 95 * Math.min(1, (f.weight?.[c] ?? 3) / 3) : 0; }
    else if (mode === 'hours') { rgb = ramp(v / scale.hours); a = v > 0 ? 225 : 0; }
    else if (mode === 'year') { rgb = ramp(v / YEAR_TOP); a = v > 0 ? 225 : 0; }
    else { rgb = ramp(luxT(v)); a = v >= LUX_MIN ? 225 : 0; }
    d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = a;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Terrain autour de la maison : l'ombre en mode Soleil, sinon les mêmes couleurs que dedans. */
export function paintOutdoor(f: Field, mode: Mode): HTMLCanvasElement {
  if (mode !== 'instant') return paintField(f, mode);
  const canvas = document.createElement('canvas'); canvas.width = f.nx; canvas.height = f.ny;
  const ctx = canvas.getContext('2d')!, img = ctx.createImageData(f.nx, f.ny);
  for (let c = 0; c < f.data.length; c++) if (f.mask[c] && !f.data[c]) img.data.set([38, 54, 92, 105], c * 4);
  ctx.putImageData(img, 0, 0);
  return canvas;
}
