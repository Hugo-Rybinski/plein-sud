import { describe, expect, it } from 'vitest';
import page from '../index.html?raw';
import { PAGE } from '../src/i18n';

describe('traduction de la page', () => {
  const html = page.replace(/<(script|style)[\s\S]*?<\/\1>/g, '');
  // Noms propres, unités et symboles : identiques dans les deux langues.
  const same = new Set(['Plein Sud', 'Mapterhorn', 'Satellite', 'Photos © IGN', 'Sentinel-2 cloudless 2016 © EOX', 'FR', 'EN', 'Français', 'English', 'N', 'Y', 'Z', 'm']);
  const texts = [...html.replace(/<[^>]+>/g, '\n').split('\n'), ...[...html.matchAll(/(?:title|aria-label)="([^"]+)"/g)].map((m) => m[1])].map((t) => t.trim()).filter((t) => /[a-zà-ÿ]/i.test(t) && !same.has(t) && !t.startsWith('EOxCloudless'));
  it('a une version anglaise pour chaque texte fixe', () => { expect(texts.length).toBeGreaterThan(80); expect(texts.filter((t) => !(t in PAGE))).toEqual([]); });
  it('ne garde pas de traduction inutile', () => { expect(Object.keys(PAGE).filter((t) => !texts.includes(t))).toEqual([]); });
});
