import { roofHeights, roofSolid } from './roof';
import { type Opening, type Project, ROOF_SHAPES, type Zone, emptyProject, parseProject, sampleProject, uid, wallLength } from './model';
import { type DayMaps, type Field, PERIODS, type Room, type Scene, type Span, MARGIN, buildScene, floorSun, hoursField, instantField, northFrom, planDir, labelAt, lightProbe, luxField, outdoorHours, outdoorInstant, outdoorLight, outdoorSpans, pointSpans, roomSpans, skyField, spanHours } from './sim';
import { type DaySun, type Sun, dayPosition, daySun, isDst, minuteAt, next21, timezone } from './sun';
import { Editor, type Selection, type Tool, fmt, isField } from './editor';
import { type Mode, PERIOD_RGB, SUN_RGB, YEAR_TOP, cssRamp, paintField, paintOutdoor, scale, setOutdoorScale } from './colors';
import { BELT_HALF, Around, EMPTY_SITE, REACH, type Site, fetchSite, offset } from './near';
import { type Base, type Geo, mapPatch, moved, onTile, onTileFailure, resetTiles } from './osm';
import { L, Notice, dayMonth, heading, lang, type Lang, monthName, monthShort, setLang, translatePage } from './i18n';
import { drawContours, onHeightFailure, retryHeights } from './terrain';
import { middle, only, samples, snap, type P } from './zones';
import type { View3D, UpAxis } from './view3d';
import type { Level } from './modelsim';
import { GOOD_AT, LUX_TOP, type Probe, type Season, type Sheet, type TypeDay, type YearLight, brightShare, floorYear, lightYear, luxAt, paintSheet, typeDays, yearSheet } from './year';

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as unknown as T;
const inp = (id: string) => $<HTMLInputElement>('#' + id);
const KEY = 'plein-sud';
const hm = (m: number) => lang === 'en' ? `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}` : `${Math.floor(m / 60) % 24} h ${String(Math.round(m) % 60).padStart(2, '0')}`;
const dur = (h: number) => { const m = Math.round(h * 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''}`; };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Intervalle d'heures. */
const from = (a: number, b: number) => `${hm(a)} ${L('à', 'to')} ${hm(b)}`;
const MONTHS = Array.from({ length: 12 }, (_, m) => m);

let p: Project = load();
let scene: Scene | null = null, day: DaySun, path: Sun[] = [], now: Sun;
let mode: Mode = 'instant', tab: 'plan' | '3d' = 'plan', roomSel: string | null = null;
let grid = false, turned = 0, outdoor = true, mapOn = localStorage.getItem('plein-sud-carte') === '1';
let base: Base = localStorage.getItem('plein-sud-fond') === 'photo' ? 'photo' : 'plan';
let contours = localStorage.getItem('plein-sud-courbes') === '1';
const brush = { r: 3, h: 12, erase: false };
let reliefOn = localStorage.getItem('plein-sud-relief') === '1';
let nearOn = localStorage.getItem('plein-sud-voisins') === '1', site: Site | null = null, around: Around | null = null, aroundKey = '';
let outF: DayMaps | null = null, outer: { canvas: HTMLCanvasElement; field: Field } | null = null;
let hoursF: DayMaps | null = null, skyF: Field | null = null, spans: Span[][] = [], year: number[][] | null = null, roomLux: number[] = [];
let overlay: { canvas: HTMLCanvasElement; field: Field; y: number } | null = null;
let view: View3D | null = null, viewLoading: Promise<View3D> | null = null;
let model: { name: string; floor: number; cut: number; unit: number; up: UpAxis; height: number; hours: DayMaps | null; levels: Level[]; level: number | null } | null = null, roofOn = false;
const undo: string[] = [];

function load(): Project {
  try { const s = localStorage.getItem(KEY); if (s) return parseProject(JSON.parse(s)); } catch { /* stockage illisible : on repart de l'exemple */ }
  return sampleProject();
}
let saveT = 0, warned = false;
function persist() {
  clearTimeout(saveT);
  saveT = window.setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {
      try { localStorage.setItem(KEY, JSON.stringify({ ...p, plan: null })); } catch { /* stockage indisponible */ }
      if (!warned) { warned = true; toast(L('L\'image du plan est trop lourde pour être gardée par le navigateur. Utilisez Enregistrer pour ne rien perdre.', 'The plan image is too large for the browser to keep. Use Save so you don\'t lose anything.')); }
    }
  }, 400);
}
let toastT = 0;
function toast(t: string) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toastT); toastT = window.setTimeout(() => (e.hidden = true), 6000); }
function ask(o: { title: string; text: string; ok: string; no?: string; label?: string; value?: string }): Promise<string | null> {
  const d = $<HTMLDialogElement>('#dlg');
  $('#dlg-t').textContent = o.title; $('#dlg-p').textContent = o.text; $('#dlg-ok').textContent = o.ok; $('#dlg-no').textContent = o.no ?? L('Annuler', 'Cancel');
  $('#dlg-l').hidden = !o.label; $('#dlg-l span').textContent = o.label ?? ''; inp('dlg-i').value = o.value ?? '';
  d.returnValue = 'cancel'; d.showModal(); if (o.label) inp('dlg-i').select(); else $('#dlg-ok').focus();
  return new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok' ? inp('dlg-i').value : null), { once: true }));
}
// Entrée doit valider, et non déclencher le premier bouton (Annuler).
inp('dlg-i').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#dlg-ok').click(); } });

const editor = new Editor($<HTMLCanvasElement>('#plan'), {
  project: () => p, scene: () => scene, overlay: () => (model ? null : overlay), sun: () => ({ now, path }), northGrid: () => grid, outer: () => (model ? null : outer), map: () => (mapOn && !model ? { geo: p, at: anchor(), contours, base } : null), moveMap, moveHouse,
  near: () => { if (!around?.solids.length || model) return null; const [dx, dy] = offset(p, aroundAt); return { solids: around.solids, at: anchor(), dx, dy }; },
  brush: () => brush, aimName,
  aimed: (dx, dy) => {
    turned = 0; $('#turned').textContent = ''; setNorth(northFrom(dx, dy, bearing), true); editor.setTool('select');
    toast(L(`Nord réglé à ${p.north}° d'après votre flèche.`, `North set to ${p.north}° from your arrow.`));
  },
  begin: snapshot,
  edited: (final) => { p.sample = false; geometry(final); if (final) props(); },
  selected: (s) => props(s), toolChanged: hint,
  scaled: async (len, a) => {
    if (!p.plan) return;
    const v = await ask({ title: L('Régler l\'échelle', 'Set the scale'), text: L('Quelle est la distance réelle entre ces deux points ?', 'What is the real distance between these two points?'), label: L('Distance en mètres', 'Distance in metres'), ok: L('Valider', 'Confirm') });
    const real = Number(v?.replace(',', '.'));
    if (v === null) return;
    if (!(real > 0.05 && real < 1000)) { toast(L('Indiquez une distance en mètres, par exemple 4,20.', 'Enter a distance in metres, for example 4.20.')); return; }
    snapshot();
    const k = real / len;
    p.plan.scale *= k; p.plan.x = a.x + (p.plan.x - a.x) * k; p.plan.y = a.y + (p.plan.y - a.y) * k;
    for (const w of p.walls) { w.ax = a.x + (w.ax - a.x) * k; w.bx = a.x + (w.bx - a.x) * k; w.ay = a.y + (w.ay - a.y) * k; w.by = a.y + (w.by - a.y) * k; }
    for (const o of p.openings) { o.pos *= k; o.width *= k; }
    for (const r of p.roofs) { r.x = a.x + (r.x - a.x) * k; r.y = a.y + (r.y - a.y) * k; r.length *= k; r.width *= k; }
    for (const g of p.forest) { g.x = a.x + (g.x - a.x) * k; g.y = a.y + (g.y - a.y) * k; g.r *= k; }
    if (p.anchor) p.anchor = { x: a.x + (p.anchor.x - a.x) * k, y: a.y + (p.anchor.y - a.y) * k };
    for (const n of p.names) { n.x = a.x + (n.x - a.x) * k; n.y = a.y + (n.y - a.y) * k; }
    editor.setTool(p.walls.length ? 'select' : 'wall'); geometry(true); editor.fit();
  },
  probe: (t, x, y) => { const e = $('#tip'); e.hidden = !t; if (t) { e.textContent = t; e.style.left = `${x + 14}px`; e.style.top = `${y + 14}px`; } },
  probeAt: (x, y) => {
    if (!scene?.rooms.length || model) return null;
    if (outdoor && outer && labelAt(scene.grid, x, y) === 0) {
      const f = outer.field, i = Math.floor((x - f.x0) / f.res), j = Math.floor((y - f.y0) / f.res), c = j * f.nx + i;
      if (i < 0 || j < 0 || i >= f.nx || j >= f.ny || !f.mask[c]) return null;
      return mode === 'lux' ? `${lux(f.data[c])} lux ${L('dehors', 'outdoors')}` : mode === 'instant' ? (f.data[c] ? L('Dehors, au soleil', 'Outdoors, in the sun') : L('Dehors, à l\'ombre', 'Outdoors, in the shade')) : outdoorSpans(scene, day, x, y).map((s) => from(s.from, s.to)).join(', ') || L('Jamais au soleil', 'Never in the sun');
    }
    if (!overlay) return null;
    const f = overlay.field, i = Math.floor((x - f.x0) / f.res), j = Math.floor((y - f.y0) / f.res), c = j * f.nx + i;
    if (i < 0 || j < 0 || i >= f.nx || j >= f.ny || !f.mask[c]) return null;
    const v = f.data[c];
    if (mode === 'year') return v ? `${dur(v)} ${L('de soleil par jour en moyenne', 'of sun per day on average')}` : L('Jamais au soleil', 'Never in the sun');
    return mode === 'instant' ? (v > 0 ? L('Au soleil', 'In the sun') : L('À l\'ombre', 'In the shade')) : mode === 'lux' ? `${lux(v)} lux` : pointSpans(scene, day, x, y).map((s) => from(s.from, s.to)).join(', ') || L('Jamais au soleil', 'Never in the sun');
  },
});
/** Direction connue vers laquelle pointera la flèche, en degrés depuis le nord. */
let bearing = 0;
function aimName() { const o = $<HTMLSelectElement>('#aim-dir').selectedOptions[0]; return o?.value ? o.textContent! : `${bearing}°`; }
const lux = (v: number) => fmt(v < 100 ? Math.round(v) : v < 1000 ? Math.round(v / 10) * 10 : Math.round(v / 100) * 100);

function snapshot(moved = tab === 'plan' && editor.tool === 'house') { undo.push(JSON.stringify({ ...p, moved, plan: p.plan ? { ...p.plan, src: '' } : null })); if (undo.length > 60) undo.shift(); $<HTMLButtonElement>('#undo').disabled = false; }
function doUndo() {
  const s = undo.pop(); if (!s) return;
  const q = JSON.parse(s) as Project & { moved: boolean }, src = p.plan?.src;
  // Les réglages de lieu et d'heure ne font pas partie de l'historique du dessin, sauf si la maison a été déplacée sur la carte.
  p.walls = q.walls; p.openings = q.openings; p.names = q.names; p.roofs = q.roofs; p.forest = q.forest; p.zones = q.zones;
  if (q.plan && src && p.plan) p.plan = { ...q.plan, src, opacity: p.plan.opacity };
  $<HTMLButtonElement>('#undo').disabled = !undo.length;
  editor.select(null);
  if (q.moved) { const [e, s] = offset(p, q), a = planDir(Math.PI / 2, p.north), b = planDir(Math.PI, p.north); const x = e * a[0] + s * b[0], y = e * a[1] + s * b[1]; if (tab === '3d') view?.slide(x, y); else editor.shift(x, y); setPlace(q.lat, q.lon); }
  geometry(true);
}

// ---- Chaîne de calcul ----
const byDay = () => mode === 'hours' || mode === 'moments';
let heavyT = 0;
function geometry(final: boolean) {
  if (final) placeAround();
  scene = buildScene(p, model ? null : around);
  hoursF = skyF = outF = null; year = null; spans = []; yearly = null; yearRun = '';
  if (final) { heavy(); view?.build(p, scene); }
  time(); hint(); persist();
}
function heavy() {
  clearTimeout(heavyT);
  heavyT = window.setTimeout(() => {
    // La vue de l'année ne dépend pas de la date : elle a son propre calcul, plus long.
    if (mode === 'year') { time(); results(); return; }
    if (model && view?.model && byDay()) { model.hours = levelDay(model.floor, 20); outF = outdoor ? view.model.outHours(day, p.north, 20) : null; }
    if (scene?.rooms.length && !model) {
      spans = roomSpans(scene, day);
      if (byDay()) { hoursF = hoursField(scene, day); outF = outdoor ? outdoorHours(scene, day, 10) : null; }
      if (mode === 'lux') skyF ??= skyField(scene);
      if (!year) { const y = p.date.slice(0, 4), s = scene; year = MONTHS.map((_, m) => roomSpans(s, daySun(`${y}-${String(m + 1).padStart(2, '0')}-21`, p.lat, p.lon), 20).map(spanHours)); }
    }
    time(); results();
  }, 60);
}
/** Cartes de la journée déjà calculées, par hauteur de sol et finesse ; vidées dès que le soleil ou la maison change. */
const dayCache = new Map<string, DayMaps>();
let dayKey = '';
function levelDay(y: number, step: number): DayMaps {
  const k = [p.date, p.lat, p.lon, p.north, aroundKey].join();
  if (k !== dayKey) { dayCache.clear(); dayKey = k; }
  const id = `${y}/${step}`;
  let m = dayCache.get(id);
  if (!m) { if (dayCache.size > 40) dayCache.clear(); m = view!.model!.hours(y, day, p.north, step); dayCache.set(id, m); }
  return m;
}
/** Pendant la lecture ou le glissement : mêmes résultats, avec un pas plus grossier pour rester fluide. */
let liveAt = 0, drafting = false;
function live() {
  drafting = true; try { liveStep(); } finally { drafting = false; }
}
function liveStep() {
  if (mode === 'year') { time(); return; }
  if (model && view?.model) {
    if (byDay()) { model.hours = levelDay(model.floor, 60); if (outdoor) outF = view.model.outHours(day, p.north, 60); }
  } else if (scene?.rooms.length) {
    if (byDay()) { hoursF = hoursField(scene, day, 20); if (outdoor) outF = outdoorHours(scene, day, 60); }
    if (mode === 'lux') skyF ??= skyField(scene);
  }
  const t = performance.now();
  // Les autres niveaux d'un modèle coûtent un calcul chacun : on les rafraîchit moins souvent que la carte affichée.
  if (t - liveAt < (model && byDay() ? 500 : 150)) { time(); return; }
  liveAt = t;
  if (model) { time(); results(); } else if (scene?.rooms.length) { spans = roomSpans(scene, day, 20); results(); } else time();
}
function dateChanged() { day = daySun(p.date, p.lat, p.lon); path = []; for (let m = 0; m <= 1440; m += 10) { const s = day.at(m); if (s.alt > -0.01) path.push(s); } path = sortPath(path); }
/** Si le jour enjambe minuit (hautes latitudes, fuseaux décalés), recolle l'arc au bon endroit. */
function sortPath(a: Sun[]): Sun[] { let g = -1; for (let i = 1; i < a.length; i++) if (Math.abs(Math.sin((a[i].az - a[i - 1].az) / 2)) > 0.12 && a[i].alt < 0.05 && a[i - 1].alt < 0.05) g = i; return g > 0 ? [...a.slice(g), ...a.slice(0, g)] : a; }

function time() {
  now = day.at(p.minutes);
  overlay = null; roomLux = [];
  if (model && view?.model) {
    const m = view.model, y = model.floor;
    let f: Field | null = null;
    if (mode === 'year') f = yearly?.floors.get(y)?.[season] ?? null;
    else if (byDay()) f = model.hours?.[mode as keyof DayMaps] ?? null;
    else if (mode === 'instant') f = m.instant(y, now, p.north);
    else f = m.lux(y + 0.8, now, p.north, p.sky, p.reflect);
    if (f) overlay = { canvas: paintField(f, mode), field: f, y };
  } else if (scene?.rooms.length) {
    let f: Field | null = null;
    if (mode === 'instant') f = instantField(scene, now);
    else if (mode === 'year') f = yearly?.floors.get(0)?.[season] ?? null;
    else if (byDay()) f = hoursF?.[mode as keyof DayMaps] ?? null;
    if (skyF) { const l = luxField(scene, skyF, now, p.sky); roomLux = l.rooms; if (mode === 'lux') f = l.field; }
    if (f) overlay = { canvas: paintField(f, mode), field: f, y: 0 };
  }
  outer = null;
  if (outdoor && mode !== 'year' && (model ? view?.model : scene?.rooms.length)) {
    const m = model ? view!.model! : null;
    const f = byDay() ? outF?.[mode as keyof DayMaps] ?? null
      : mode === 'lux' ? (m ? m.outLight(now, p.north, p.sky) : outdoorLight(scene!, now, p.sky))
        : now.alt <= 0 || m ? null : outdoorInstant(scene!, now);
    if (f) outer = { canvas: paintOutdoor(f, mode), field: f };
  }
  $('#clock').textContent = hm(p.minutes); inp('minutes').value = String(p.minutes); inp('minutes').setAttribute('aria-valuetext', hm(p.minutes));
  const deg = (now.az * 180) / Math.PI;
  $('#sunpos').textContent = around?.hidden(now) ? L('Soleil caché par le relief', 'Sun hidden by terrain') : now.alt > 0 ? `${L('Soleil', 'Sun')} ${heading(deg)}, ${fmt((now.alt * 180) / Math.PI)}°` : L('Soleil couché', 'Sun is down');
  document.querySelectorAll<HTMLElement>('#daytrack .pin').forEach((e) => (e.style.left = `${(p.minutes / 1439) * 100}%`));
  document.querySelectorAll<HTMLElement>('[data-min]').forEach((e) => e.setAttribute('aria-pressed', String(Number(e.dataset.min) === p.minutes)));
  document.querySelectorAll<HTMLElement>('.bar em').forEach((e) => (e.style.left = `${pct(p.minutes)}%`));
  document.querySelectorAll<HTMLElement>('[data-lux]').forEach((e) => { const v = roomLux[Number(e.dataset.lux)]; e.textContent = mode === 'lux' && v !== undefined ? `${lux(v)} lux ${L('en moyenne à', 'on average at')} ${hm(p.minutes)}` : e.dataset.txt!; });
  if (mode === 'year') sheetNow();
  editor.draw();
  if (view && tab === '3d') view.update(p, now, path, overlay, mode !== 'instant', grid ? (model ? model.floor : 0) : null, outer, !!around?.hidden(now));
}
const range = () => (day.always === 'night' ? [0, 1440] : day.rise !== null && day.set !== null && day.set > day.rise ? [Math.floor(day.rise / 60) * 60, Math.ceil(day.set / 60) * 60] : [0, 1440]);
/** Heure ronde, pour les graduations. */
const hour = (m: number) => (lang === 'en' || m % 60 ? hm(m) : `${m / 60} h`);
const pct = (m: number) => { const [a, b] = range(); return Math.max(-1, Math.min(101, ((m - a) / (b - a)) * 100)); };

// ---- Vue « Année » ----
const still = () => byDay() || mode === 'year';
let yearly: { /** Maison ou modèle étudié : un fichier réimporté sous le même nom reste un autre modèle. */ of: object; key: string; days: TypeDay[]; sheet: Sheet; rooms: string; light: YearLight | null; floors: Map<number, Record<Season, Field>> } | null = null;
let season: Season = 'year', yearPick = 'house', yearRun = '', yearDone = 0;
/** Image déjà peinte, gardée tant que rien de ce qu'elle montre ne change. */
let sheetShown: { of: YearLight; id: string; canvas: HTMLCanvasElement } | null = null;
const seasonName = (s: Season) => ({ year: L('Sur l\'année', 'Over the year'), winter: L('En hiver', 'In winter'), summer: L('En été', 'In summer') })[s];
/** Hauteur de sol de chaque niveau du modèle, ou celle qui est réglée s'il n'en a pas de reconnu. */
const floors = () => (model!.levels.length ? model!.levels.map((l, i) => (model!.level === i ? model!.floor : levelFloor(l))) : [model!.floor]);
function* yearProbe(): Generator<number, Probe> {
  if (!model) return lightProbe(scene!, (skyF ??= skyField(scene!)));
  const m = view!.model!, base = floors().map((y) => m.floorSun(y, p.north).base), size = base.map((f) => f.mask.reduce((a, v) => a + v, 0)), all = size.reduce((a, v) => a + v, 0);
  const pts: { x: number; y: number; h: number; level: number; main: boolean }[] = [], groups: Probe['groups'] = [];
  const add = (f: Field, level: number, n: number, main: boolean) => samples(f, n).map((q) => pts.push({ ...q, h: floors()[level] + 0.8, level, main }) - 1);
  const levels = base.map((f, i) => add(f, i, Math.max(60, Math.round((400 * size[i]) / Math.max(1, all))), true));
  // Le nombre de points suit la surface : un petit étage ne pèse pas autant qu'un grand.
  groups.push({ id: 'house', pts: levels.flat() }, ...levels.map((v, i) => ({ id: `level-${i}`, pts: v })));
  for (const z of zones()) { const i = Math.max(0, zoneLevel(z)); groups.push({ id: z.id, pts: add(only(base[i], z.pts), i, 80, false) }); }
  return yield* m.lightProbe(pts, groups, p.north, p.reflect);
}
/** Lance ce qui manque, par petits morceaux pour que la page reste fluide. Sans effet si tout est prêt ou déjà en route. */
function startYear() {
  if (model ? !view?.model : !scene?.rooms.length) return;
  const y = p.date.slice(0, 4), key = [y, p.lat, p.lon].join(), rooms = model ? JSON.stringify([floors(), zones().map((z) => [z.id, z.pts, z.floor])]) : '', of = model ? view!.model! : scene!;
  if (yearly?.key !== key || yearly.of !== of) { yearRun = ''; yearly = { of, key, days: typeDays(y, p.lat, p.lon), sheet: yearSheet(y, p.lat, p.lon), rooms, light: null, floors: new Map() }; }
  if (yearly.rooms !== rooms) { yearly.rooms = rooms; yearly.light = null; }
  const own: NonNullable<typeof yearly> = yearly, floor = model ? model.floor : 0;
  if (own.light && own.floors.has(floor)) { yearRun = ''; return; }
  const run = `${key}/${rooms}/${floor}`; if (yearRun === run) return;
  yearRun = run; yearDone = 0;
  const work = (function* () {
    if (!own.light) { const probe = yield* yearProbe(), it = lightYear(own.days, probe); let r = it.next(); while (!r.done) { yearDone = r.value; yield 0; r = it.next(); } if (own.rooms === rooms) own.light = r.value; results(); }
    if (!own.floors.has(floor)) { const s = model ? view!.model!.floorSun(floor, p.north) : floorSun(scene!); own.floors.set(floor, yield* floorYear(own.days, p.lat, s.base, s.begin)); time(); }
  })();
  const pump = () => {
    if (yearRun !== run || yearly !== own || mode !== 'year') { if (yearRun === run) yearRun = ''; return; }
    const t = performance.now(); let done = false;
    while (!done && performance.now() - t < 20) done = !!work.next().done;
    if (done) { yearRun = ''; return; }
    const e = document.getElementById('year-wait'); if (e) e.textContent = waiting();
    setTimeout(pump, 0);
  };
  setTimeout(pump, 0);
}
const waiting = () => `${L('Calcul de l\'année…', 'Computing the year…')} ${fmt(yearDone * 100)}${L(' %', '%')}`;
function yearResults(el: HTMLElement) {
  if (model ? !view?.model : !scene?.rooms.length) { el.innerHTML = L('<h2>Année</h2><p class="note">Tracez une maison ou importez un modèle pour voir sa lumière sur l\'année.</p>', '<h2>Year</h2><p class="note">Draw a house or import a model to see its light over the year.</p>'); return; }
  startYear();
  const y = yearly!, light = y.light, focus = (document.activeElement as HTMLElement | null)?.dataset;
  const list = [{ id: 'house', name: L('Toute la maison', 'Whole house') }, ...(model ? [...(model.levels.length > 1 ? model.levels.map((_, i) => ({ id: `level-${i}`, name: `${L('Niveau', 'Level')} ${i + 1}` })) : []), ...zones().map((z) => ({ id: z.id, name: z.name }))] : scene!.rooms.map((r, i) => ({ id: `room-${i}`, name: r.name })))];
  if (!list.some((g) => g.id === yearPick)) yearPick = 'house';
  const share = (id: string, sky: Project['sky']) => brightShare(light!.get(id)![sky], y.days, season, p.lat), pc = (v: number | null) => (v === null ? '–' : `${fmt(v * 100)}${L(' %', '%')}`);
  const head = `<h2>${L('La lumière au fil de l\'année', 'Light through the year')}</h2>`;
  if (!light) { el.innerHTML = `${head}<p class="note" id="year-wait" role="status">${waiting()}</p>`; return; }
  const cur = list.find((g) => g.id === yearPick)!, hours: number[] = [], s = y.sheet;
  for (let h = Math.ceil(s.from / 180) * 180; h <= s.to; h += 180) hours.push(h);
  const at = (m: number) => ((s.to - m) / (s.to - s.from)) * 100, sky = $<HTMLSelectElement>('#sky').selectedOptions[0].textContent!.toLowerCase();
  const clear = share(cur.id, 'clear'), grey = share(cur.id, 'overcast'), who = cur.id === 'house' ? L('la maison', 'the house') : L(`« ${esc(cur.name)} »`, `“${esc(cur.name)}”`);
  const lead = clear === null ? L('Le soleil ne se lève pas pendant cette saison.', 'The sun does not rise during this season.') : L(`${seasonName(season)}, il fait assez clair sans lampe dans ${who} <strong>${pc(clear)}</strong> de la journée par ciel dégagé, et <strong>${pc(grey)}</strong> par ciel couvert.`, `${seasonName(season)}, ${who} is bright enough without a lamp for <strong>${pc(clear)}</strong> of the day under a clear sky, and <strong>${pc(grey)}</strong> under an overcast sky.`);
  el.innerHTML = `${head}
    <div class="seg wide" role="group" aria-label="${L('Saison', 'Season')}">${(['year', 'winter', 'summer'] as const).map((k) => `<button data-season="${k}" aria-pressed="${k === season}">${{ year: L('Année', 'Year'), winter: L('Hiver', 'Winter'), summer: L('Été', 'Summer') }[k]}</button>`).join('')}</div>
    <p class="lead">${lead}</p>
    <div class="sheet"><div class="hours">${hours.map((h) => `<span style="top:${at(h)}%">${hour(h)}</span>`).join('')}</div><div id="sheet" role="img" aria-label="${L('Luminosité selon le mois et l\'heure', 'Light level by month and time')}"><i id="sheet-now"></i></div><div class="months">${MONTHS.map((m) => `<span>${monthName(m)[0].toUpperCase()}</span>`).join('')}</div></div>
    <p class="note" id="sheet-tip"></p>
    <div class="scale"><i style="background:${cssRamp}"><b style="left:${GOOD_AT * 100}%"></b></i><div><span>30 lux</span><span style="left:${GOOD_AT * 100}%">${L('300 : assez clair', '300: bright enough')}</span><span>${fmt(LUX_TOP)} ${L('et plus', 'or more')}</span></div></div>
    <h2 class="sub">${L('Assez clair sans lampe', 'Bright enough without a lamp')}</h2><p class="note">${seasonName(season)}${L(', en part de la journée : ciel couvert à ciel dégagé.', ', as a share of the day: overcast sky to clear sky.')}</p>
    ${list.map((g) => { const a = share(g.id, 'overcast') ?? 0, b = share(g.id, 'clear') ?? 0, lo = Math.min(a, b), hi = Math.max(a, b); return `<button class="pick" data-pick="${g.id}" aria-pressed="${g.id === yearPick}"><span>${esc(g.name)}</span><b>${pc(lo) === pc(hi) ? pc(hi) : `${pc(lo)} ${L('à', 'to')} ${pc(hi)}`}</b><i class="bar"><span style="left:${lo * 100}%;width:${Math.max(1, (hi - lo) * 100)}%"></span></i></button>`; }).join('')}
    <p class="note" style="margin-top:12px">${model && !zones().length ? L('Pour des résultats par pièce, délimitez-les avec « Tracer une pièce » dans la vue 3D. ', 'For results by room, outline them with “Draw a room” in the 3D view. ') : ''}${L('Assez clair : au moins 300 lux sur la moitié du sol, à 80 cm de hauteur. La journée va du lever au coucher. La météo réelle se situe entre les deux ciels.', 'Bright enough: at least 300 lux over half the floor, 80 cm above it. The day runs from sunrise to sunset. Real weather falls between the two skies.')}</p>`;
  const id = `${cur.id}/${p.sky}`, box = $('#sheet');
  if (sheetShown?.of !== light || sheetShown.id !== id) sheetShown = { of: light, id, canvas: paintSheet(s, y.days, light.get(cur.id)![p.sky]) };
  box.prepend(sheetShown.canvas);
  const idle = L(`Ciel ${sky}, à régler dans « Période ». Cliquez pour voir un moment précis.`, `Sky: ${sky}, set under “Time of year”. Click to see a given moment.`), tip = $('#sheet-tip'); tip.textContent = idle;
  const spot = (e: MouseEvent) => { const r = box.getBoundingClientRect(), u = Math.max(0, Math.min(0.9999, (e.clientX - r.left) / r.width)), v = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)); return { n: Math.floor(u * s.count) + 1, m: Math.min(1439, Math.round(s.to - v * (s.to - s.from))) }; };
  box.addEventListener('pointermove', (e) => { const { n, m } = spot(e), v = luxAt(s, y.days, light.get(cur.id)![p.sky], n, m); tip.textContent = `${dayMonth(fromDoy(n))}, ${hm(m)}${L(' :', ':')} ${v === null ? L('nuit', 'night') : `${lux(v)} lux`}`; });
  box.addEventListener('pointerleave', () => { tip.textContent = idle; });
  box.addEventListener('click', (e) => { const { n, m } = spot(e); setDate(fromDoy(n)); setMinutes(m); });
  if (focus?.pick) el.querySelector<HTMLElement>(`[data-pick="${focus.pick}"]`)?.focus(); else if (focus?.season) el.querySelector<HTMLElement>(`[data-season="${focus.season}"]`)?.focus();
  sheetNow();
}
/** Repère de la date et de l'heure affichées sur l'image de l'année. */
function sheetNow() {
  const e = document.getElementById('sheet-now'), s = yearly?.sheet; if (!e || !s) return;
  e.style.left = `${((doy() - 0.5) / s.count) * 100}%`; e.style.top = `${((s.to - p.minutes) / (s.to - s.from)) * 100}%`; e.hidden = p.minutes < s.from || p.minutes > s.to;
}
$('#results').addEventListener('click', (e) => {
  const t = e.target as HTMLElement, s = t.closest<HTMLElement>('[data-season]')?.dataset.season as Season | undefined, id = t.closest<HTMLElement>('[data-pick]')?.dataset.pick;
  if (s) { season = s; results(); time(); }
  if (!id) return;
  yearPick = id;
  // Choisir un niveau ou une pièce du modèle l'affiche aussi en 3D.
  const z = model && zones().find((v) => v.id === id), l = !model ? -1 : z ? zoneLevel(z) : id.startsWith('level-') ? Number(id.slice(6)) : -1;
  if (z) { zoneSel = z.id; drawZones(); }
  if (l >= 0 && model!.level !== l) setLevel(l); else results();
});

// ---- Résultats ----
function results() {
  const el = $('#results');
  if (mode === 'year') { yearResults(el); return; }
  if (model) { modelResults(el); return; }
  if (!scene?.rooms.length) { el.innerHTML = L('<h2>Pièces</h2><p class="note">Les pièces apparaissent dès que les murs forment un contour fermé.</p>', '<h2>Rooms</h2><p class="note">Rooms appear once the walls form a closed outline.</p>'); return; }
  if (!spans.length) return;
  const rooms = scene.rooms.map((r, i) => ({ r, i, h: spanHours(spans[i]) })).sort((a, b) => b.h - a.h);
  const cur = rooms.find((v) => v.r.name === roomSel) ?? rooms[0];
  const [a, b] = range(), top = rooms[0];
  const d = dayMonth(p.date);
  const lead = day.always === 'night' ? L(`Le soleil ne se lève pas le ${d} à cet endroit.`, `The sun does not rise here on ${d}.`) : top.h ? L(`Le ${d}, la pièce la plus ensoleillée est « ${esc(top.r.name)} », avec ${dur(top.h)} de soleil direct.`, `On ${d}, the sunniest room is “${esc(top.r.name)}”, with ${dur(top.h)} of direct sun.`) : L(`Le ${d}, le soleil n'entre directement dans aucune pièce.`, `On ${d}, no room gets direct sun.`);
  const spanTxt = (s: Span[]) => (s.length ? s.map((v) => from(v.from, v.to)).join(', ') : L('Pas de soleil direct', 'No direct sun'));
  el.innerHTML = `<h2>${L('Soleil direct par pièce', 'Direct sun by room')}</h2><p class="lead">${lead}</p>
    <div class="axis"><span>${hour(a)}</span><span>${hour((a + b) / 2)}</span><span>${hour(b)}</span></div>
    ${rooms.map(({ r, i, h }) => `<div class="room${r === cur.r ? ' on' : ''}" data-room="${i}"><div class="top"><input value="${esc(r.name)}" maxlength="60" aria-label="${L('Nom de la pièce', 'Room name')}" /><b>${h ? dur(h) : '0 h'}</b></div>
      <div class="bar">${spans[i].map((s) => `<span style="left:${pct(s.from)}%;width:${pct(s.to) - pct(s.from)}%" title="${from(s.from, s.to)}"></span>`).join('')}<em style="left:${pct(p.minutes)}%"></em></div>
      <small data-lux="${i}" data-txt="${spanTxt(spans[i])}">${spanTxt(spans[i])}</small></div>`).join('')}
    ${year ? yearChart(cur.r, year.map((m) => m[cur.i])) : ''}
    <p class="note" style="margin-top:14px">${L('Durées calculées par temps dégagé, sans compter les nuages. Une fenêtre compte dès que le soleil en traverse 10 %.', 'Durations assume a clear sky, ignoring clouds. A window counts as soon as the sun passes through 10% of it.')}</p>`;
  el.querySelectorAll<HTMLElement>('.room').forEach((e) => {
    const r = scene!.rooms[Number(e.dataset.room)], i = e.querySelector('input')!;
    e.addEventListener('click', (ev) => { if (roomSel === r.name || ev.target === i) return; roomSel = r.name; results(); time(); });
    i.addEventListener('focus', () => { if (cur.r !== r) { roomSel = r.name; } });
    i.addEventListener('change', () => { rename(r, i.value.trim()); });
  });
  el.querySelectorAll<HTMLElement>('[data-month]').forEach((e) => e.addEventListener('click', () => setDate(`${p.date.slice(0, 4)}-${e.dataset.month}-21`)));
  time();
}
function yearChart(r: { name: string }, v: number[]) {
  const max = Math.max(1, ...v), cur = Number(p.date.slice(5, 7)) - 1;
  return `<h2 class="sub">${L(`${esc(r.name)} au fil de l'année`, `${esc(r.name)} through the year`)}</h2><p class="note" style="margin:0">${L('Heures de soleil direct par jour, le 21 de chaque mois', 'Hours of direct sun per day, on the 21st of each month')}</p><div class="year">${v.map((h, m) => `<button data-month="${String(m + 1).padStart(2, '0')}" class="${m === cur ? 'cur' : ''}" title="21 ${monthName(m)}${L(' :', ':')} ${dur(h)}" aria-label="21 ${monthName(m)}, ${dur(h)}. ${L('Afficher cette date', 'Show this date')}">${fmt(h, h % 1 && h < 10 ? 1 : 0)}<i style="height:${(h / max) * 78}px"></i>${monthName(m)[0].toUpperCase()}</button>`).join('')}</div>`;
}
function rename(r: Room, name: string) {
  if (!name) { results(); return; }
  p.names = p.names.filter((n) => labelAt(scene!.grid, n.x, n.y) !== r.id);
  p.names.push({ x: r.cx, y: r.cy, name });
  r.name = name; roomSel = name; persist(); results();
}
/** Carte d'un niveau dans le mode affiché, qu'il soit visible en 3D ou non. */
function levelField(y: number): Field {
  const m = view!.model!;
  if (mode === 'instant' || mode === 'year') return m.instant(y, now, p.north);
  if (mode === 'lux') return m.lux(y + 0.8, now, p.north, p.sky, p.reflect);
  return levelDay(y, drafting ? 60 : 20)[mode];
}
function levelStats(f: Field, room = false): string {
  let n = 0, sum = 0, lit = 0, max = 0; const parts = PERIODS().map(() => 0);
  for (let c = 0; c < f.data.length; c++) if (f.mask[c]) { const v = f.data[c]; n++; sum += v; if (v > 0) lit++; max = Math.max(max, v); if (mode === 'moments' && v) parts[v - 1]++; }
  if (!n) return L('<p>Aucune zone couverte à cette hauteur. Vérifiez que le modèle a un toit, et ajustez « Sol analysé à ».</p>', '<p>No covered area at this height. Check that the model has a roof, and adjust “Floor studied at”.</p>');
  const pc = (k: number) => (k && k / n < 0.01 ? L('moins de 1 %', 'under 1%') : `${fmt((k / n) * 100)}${L(' %', '%')}`), w = (k: number) => `${(k / n) * 100}%`;
  const bar = (inner: string) => `<div class="bar cover">${inner}</div>`, area = `<small>${fmt(n * f.res * f.res)} m² ${L('de sol', 'of floor')}</small>`;
  if (mode === 'moments') return `${room ? '' : bar(parts.map((k, i) => `<span style="width:${w(k)};background:rgb(${PERIOD_RGB[i]})"></span>`).join(''))}<ul>${PERIODS().map((t, i) => `<li><i style="background:rgb(${PERIOD_RGB[i]})"></i>${t}<b>${pc(parts[i])}</b></li>`).join('')}<li><i class="none"></i>${L('Jamais au soleil', 'Never in the sun')}<b>${pc(n - lit)}</b></li></ul>${area}`;
  if (mode === 'lux') return `<p><strong>${lux(sum / n)} lux</strong> ${L('en moyenne à', 'on average at')} ${hm(p.minutes)}</p>${area}`;
  const cover = room ? '' : bar(`<span style="width:${w(lit)}"></span>`);
  if (mode === 'instant') return `<p><strong>${pc(lit)}</strong> ${L('du sol au soleil à', 'of the floor in the sun at')} ${hm(p.minutes)}</p>${cover}${area}`;
  return `<p><strong>${pc(lit)}</strong> ${L('du sol touché dans la journée', 'of the floor gets sun during the day')}</p>${cover}<p>${dur(sum / n)} ${L('en moyenne', 'on average')}, ${dur(day.rise !== null && day.set !== null && day.set > day.rise ? Math.min(max, (day.set - day.rise) / 60) : max)} ${L('au plus', 'at most')}</p>${area}`;
}
function modelResults(el: HTMLElement) {
  if (!model || !view?.model) return;
  const m = model, focus = (document.activeElement as HTMLElement | null)?.dataset.card;
  const fields = m.levels.map((l, i) => levelField(m.level === i ? m.floor : levelFloor(l))), whole = fields.length ? null : levelField(m.floor);
  const cards = m.levels.map((_, i) => {
    const on = m.level === i;
    return `<div class="level${on ? ' on' : ''}"><button data-card="${i}" aria-pressed="${on}"><span>${L('Niveau', 'Level')} ${i + 1}</span><em>${on ? L('Affiché', 'Shown') : L('Afficher', 'Show')}</em></button>${levelStats(fields[i])}</div>`;
  }).join('');
  el.innerHTML = `${zoneCards(m, fields, whole)}<h2>${m.levels.length > 1 ? L('Comparer les niveaux', 'Compare levels') : L('Modèle importé', 'Imported model')}</h2>${cards || levelStats(whole!)}<p class="note">${L('Seules les zones sous un toit sont comptées. Les matériaux transparents sont traités comme du vitrage.', 'Only areas under a roof are counted. Transparent materials are treated as glazing.')}</p>`;
  if (focus) el.querySelector<HTMLElement>(`[data-card="${focus}"]`)?.focus();
}
// ---- Pièces tracées sur le modèle ----
const zones = () => (model ? p.zones.filter((z) => z.model === model!.name && z.unit === model!.unit && z.up === model!.up) : []);
/** Niveau où se trouve une pièce, ou -1 si le modèle n'en a pas de reconnu à cette hauteur. */
const zoneLevel = (z: Zone) => (model ? model.levels.findIndex((l) => Math.abs(l.floor - z.floor) < 0.6) : -1);
const shown = (z: Zone) => !!model && (model.levels.length ? model.level !== null && zoneLevel(z) === model.level : true);
const zoneY = (z: Zone) => { const l = model!.levels[zoneLevel(z)]; return l && model!.level !== zoneLevel(z) ? levelFloor(l) : model!.floor; };
let zoneSel: string | null = null, draft: P[] | null = null;
/** Heures d'une pièce déjà calculées ; la clé contient tout ce dont elles dépendent. */
const zoneCache = new Map<string, Span[]>();
function zoneSpans(z: Zone, f: Field, on: DaySun, date: string, step: number): Span[] {
  const y = zoneY(z), k = JSON.stringify([z.pts, y, p.lat, p.lon, p.north, aroundKey, model!.name, model!.unit, model!.up, date, step]);
  let s = zoneCache.get(k);
  if (!s) { if (zoneCache.size > 600) zoneCache.clear(); s = view!.model!.spans(y, samples(f), on, p.north, step); zoneCache.set(k, s); }
  return s;
}
function zoneCards(m: NonNullable<typeof model>, fields: Field[], whole: Field | null): string {
  const list = zones(); if (!list.length) return '';
  const rows = list.map((z) => { const lv = zoneLevel(z), f = only(fields[lv] ?? whole ?? levelField(m.floor), z.pts), s = zoneSpans(z, f, day, p.date, drafting ? 30 : 10); return { z, lv, f, s, h: spanHours(s) }; }).sort((a, b) => b.h - a.h);
  const cur = rows.find((r) => r.z.id === zoneSel) ?? rows.find((r) => shown(r.z)) ?? rows[0], [a, b] = range(), y = p.date.slice(0, 4);
  const chart = drafting ? '' : yearChart(cur.z, MONTHS.map((mo) => { const d = `${y}-${String(mo + 1).padStart(2, '0')}-21`; return spanHours(zoneSpans(cur.z, cur.f, daySun(d, p.lat, p.lon), d, 20)); }));
  return `<h2>${L('Soleil direct par pièce', 'Direct sun by room')}</h2><div class="axis"><span>${hour(a)}</span><span>${hour((a + b) / 2)}</span><span>${hour(b)}</span></div>
    ${rows.map(({ z, lv, f, s, h }) => `<div class="level zone${z === cur.z ? ' on' : ''}" data-zone="${z.id}"><div class="top"><input value="${esc(z.name)}" maxlength="60" aria-label="${L('Nom de la pièce', 'Room name')}" />${m.levels.length > 1 && lv >= 0 ? `<small>${L('Niveau', 'Level')} ${lv + 1}</small>` : ''}<b>${h ? dur(h) : '0 h'}</b></div>
      <div class="bar">${s.map((v) => `<span style="left:${pct(v.from)}%;width:${pct(v.to) - pct(v.from)}%" title="${from(v.from, v.to)}"></span>`).join('')}<em style="left:${pct(p.minutes)}%"></em></div>
      <p>${s.length ? s.map((v) => from(v.from, v.to)).join(', ') : L('Pas de soleil direct', 'No direct sun')}</p>
      <div class="foot"><div>${levelStats(f, true)}</div><button data-drop="${z.id}" aria-label="${L('Supprimer la pièce', 'Delete room')} ${esc(z.name)}">${L('Supprimer', 'Delete')}</button></div></div>`).join('')}
    ${chart}<div style="height:22px"></div>`;
}
$('#results').addEventListener('click', (e) => {
  const t = e.target as HTMLElement, gone = t.closest<HTMLElement>('[data-drop]')?.dataset.drop, id = t.closest<HTMLElement>('[data-zone]')?.dataset.zone, month = model && t.closest<HTMLElement>('[data-month]')?.dataset.month;
  if (gone) { snapshot(); p.zones = p.zones.filter((z) => z.id !== gone); persist(); drawZones(); results(); toast(L('Pièce supprimée. Ctrl+Z pour la retrouver.', 'Room deleted. Press Ctrl+Z to bring it back.')); return; }
  if (month) { setDate(`${p.date.slice(0, 4)}-${month}-21`); return; }
  if (!id || t instanceof HTMLInputElement) return;
  const z = p.zones.find((v) => v.id === id); if (!z) return;
  zoneSel = id; const l = zoneLevel(z);
  if (l >= 0 && model!.level !== l) setLevel(l); else { drawZones(); results(); }
});
$('#results').addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement, z = p.zones.find((v) => v.id === t.closest<HTMLElement>('[data-zone]')?.dataset.zone); if (!z) return;
  if (t.value.trim()) z.name = t.value.trim(); persist(); drawZones(); results();
});
function drawZones() { view?.setOutlines(model ? zones().filter(shown).map((z) => ({ pts: z.pts, name: z.name, at: middle(z.pts), on: z.id === zoneSel })) : [], model?.floor ?? 0); }
/** Commence, poursuit ou arrête le tracé d'une pièce. */
function tracing(on: boolean) {
  if (on && model && model.level === null && model.levels.length) setLevel(0);
  if (on && shifting) setShifting(false);
  draft = on && model ? [] : null; $('#zone').setAttribute('aria-pressed', String(!!draft)); hint();
  if (!draft || !model) { view?.trace(null); return; }
  const m = model, pen = (q: P | null, close = false) => view?.setPen([...draft!, ...(q ? [q] : [])], m.floor, close);
  pen(null);
  view?.trace({
    floor: m.floor, top: m.cut,
    move: (q, tol) => { if (!draft) return; const s = q && snap(q, draft, zones().filter(shown), tol); pen(s ? s.at : null, !!s?.close); },
    click: (q, tol) => {
      if (!draft) return;
      const s = snap(q, draft, zones().filter(shown), tol), last = draft.at(-1);
      if (s.close) { void closeZone(); return; }
      if (last && Math.hypot(last.x - s.at.x, last.y - s.at.y) < tol / 2) return;
      draft.push(s.at); pen(null); hint();
    },
  });
}
async function closeZone() {
  if (!draft || draft.length < 3 || !model) return;
  const pts = draft, m = model; tracing(true);
  if (!only(levelField(m.floor), pts).mask.some(Boolean)) { toast(L("Aucun sol couvert dans ce contour. Tracez la pièce à l'intérieur de la maison.", 'No covered floor inside this outline. Draw the room inside the house.')); return; }
  const name = await ask({ title: L('Nouvelle pièce', 'New room'), text: L('Donnez-lui un nom pour la retrouver dans les résultats.', 'Give it a name to find it in the results.'), label: L('Nom de la pièce', 'Room name'), value: `${L('Pièce', 'Room')} ${zones().length + 1}`, ok: L('Ajouter', 'Add') });
  if (name === null || model !== m) return;
  snapshot();
  const z: Zone = { id: uid(), name: name.trim().slice(0, 60) || L('Pièce', 'Room'), model: m.name, unit: m.unit, up: m.up, floor: m.floor, pts };
  p.zones = [...p.zones, z]; zoneSel = z.id; persist(); drawZones(); results();
}
$('#zone').addEventListener('click', () => tracing(!draft));
const levelFloor = (l: Level) => l.floor + 0.02;
$('#results').addEventListener('click', (e) => { const c = (e.target as HTMLElement).closest<HTMLElement>('[data-card]'); if (c) setLevel(Number(c.dataset.card)); });

// ---- Panneaux ----
function props(s: Selection = editor.sel) {
  const el = $('#props'); el.hidden = !s; if (!s) { el.innerHTML = ''; return; }
  const field = (id: string, label: string, v: number, min: number, max: number, step = 0.05) => `<label>${label}<input type="number" id="pp-${id}" value="${Math.round(v * 100) / 100}" min="${min}" max="${max}" step="${step}" /></label>`;
  const bind = (id: string, set: (v: number) => void) => { const e = inp('pp-' + id); e.addEventListener('change', () => { const v = e.valueAsNumber; if (!Number.isFinite(v)) { props(); return; } snapshot(); set(Math.min(Number(e.max), Math.max(Number(e.min), v))); p.sample = false; geometry(true); props(); }); };
  if (s.type === 'wall') {
    const w = p.walls.find((v) => v.id === s.id); if (!w) return;
    el.innerHTML = `<h2>${w.kind === 'wall' ? L('Mur', 'Wall') : w.kind === 'partition' ? L('Cloison', 'Partition') : L('Obstacle extérieur', 'Outdoor obstacle')}, ${fmt(wallLength(w), 2)} m</h2>
      ${w.kind === 'obstacle' ? `<div class="grid2">${field('h', L('Hauteur (m)', 'Height (m)'), w.height ?? 6, 0.1, 300, 0.5)}</div><p class="note">${L('Immeuble voisin, haie, mur : tout ce qui fait de l\'ombre. Hauteur mesurée depuis la rue.', 'Nearby building, hedge, wall: anything that casts a shadow. Height is measured from the street.')}</p>` : L('<p class="note">Tirez une extrémité pour déplacer le mur.</p>', '<p class="note">Drag either end to move the wall.</p>')}
      <button class="small danger" id="pp-del">${L('Supprimer', 'Delete')}</button>`;
    if (w.kind === 'obstacle') bind('h', (v) => (w.height = v));
  } else if (s.type === 'roof') {
    const r = p.roofs.find((v) => v.id === s.id); if (!r) return;
    const { low, high } = roofHeights(r, p.ceiling), flat = r.shape === 'flat', solid = roofSolid(r, p), slope = Math.round((Math.atan((solid.top - solid.base) / (r.shape === 'shed' ? 2 * solid.hw : solid.hw)) * 180) / Math.PI);
    const names = { gable: L('Deux pans', 'Gable'), hip: L('Quatre pans', 'Hip'), shed: L('Un pan', 'Single slope'), flat: L('Plat', 'Flat') };
    el.innerHTML = `<h2>${L('Toit', 'Roof')}${flat ? '' : L(`, pente de ${slope}°`, `, ${slope}° slope`)}</h2>
      <label class="full">${L('Forme', 'Shape')}<select id="pp-shape">${ROOF_SHAPES.map((k) => `<option value="${k}" ${k === r.shape ? 'selected' : ''}>${names[k]}</option>`).join('')}</select></label>
      <div class="grid2">${field('high', L('Haut du toit (m)', 'Top of roof (m)'), high, Math.round((low + 0.1) * 100) / 100, 120, 0.1)}${field('low', L('Bas du toit (m)', 'Bottom of roof (m)'), low, p.ceiling, 100, 0.1)}${field('eave', L('Débord (m)', 'Eaves (m)'), r.eave, 0, 3)}${field('len', L('Longueur (m)', 'Length (m)'), r.length, 0.5, 200)}${field('wid', L('Largeur (m)', 'Width (m)'), r.width, 0.5, 200)}</div>
      <p class="note">${L('Hauteurs au-dessus du plancher. Le bas se mesure au droit des murs. Tirez un angle pour ajuster le toit.', 'Heights are above the floor. The bottom is measured in line with the walls. Drag a corner to adjust the roof.')}</p>
      <div class="row">${flat ? '' : `<button class="small" id="pp-turn">${r.shape === 'shed' ? L('Changer le sens de la pente', 'Change the slope direction') : L('Tourner le faîtage', 'Turn the ridge')}</button>`}<button class="small danger" id="pp-del">${L('Supprimer', 'Delete')}</button></div>`;
    const act = (f: () => void) => { snapshot(); f(); p.sample = false; geometry(true); props(); };
    bind('high', (v) => { r.low = low; r.high = v; }); bind('low', (v) => { r.high = Math.max(v + 0.1, v + high - low); r.low = v; }); bind('eave', (v) => (r.eave = v)); bind('len', (v) => (r.length = v)); bind('wid', (v) => (r.width = v));
    $('#pp-shape').addEventListener('change', (e) => act(() => (r.shape = (e.target as HTMLSelectElement).value as typeof r.shape)));
    // Un quart de tour : longueur et largeur s'échangent, l'emprise ne bouge pas.
    document.getElementById('pp-turn')?.addEventListener('click', () => act(() => { [r.length, r.width] = [r.width, r.length]; r.angle = (r.angle + 90) % 360; }));
  } else {
    const o = p.openings.find((v) => v.id === s.id); if (!o) return;
    const w = p.walls.find((v) => v.id === o.wall)!, win = o.type === 'window';
    el.innerHTML = `<h2>${win ? L('Fenêtre', 'Window') : L('Porte', 'Door')}</h2><div class="grid2">${field('w', L('Largeur (m)', 'Width (m)'), o.width, 0.1, Math.max(0.1, wallLength(w)))}${field('ht', L('Hauteur (m)', 'Height (m)'), o.height, 0.05, p.ceiling)}${field('s', L('Allège (m)', 'Sill height (m)'), o.sill, 0, p.ceiling)}${win ? field('ov', L('Avancée au-dessus (m)', 'Overhang above (m)'), o.overhang, 0, 20) : ''}</div>
      ${win ? `<label class="full">${L('Lumière transmise', 'Light transmitted')}<select id="pp-tr">${[[0.8, L('Simple vitrage, 80 %', 'Single glazing, 80%')], [0.7, L('Double vitrage, 70 %', 'Double glazing, 70%')], [0.55, L('Triple vitrage, 55 %', 'Triple glazing, 55%')], [0.25, L('Voilage ou vitre opale, 25 %', 'Net curtain or frosted glass, 25%')], [0, L('Volets fermés', 'Shutters closed')]].map(([v, t]) => `<option value="${v}" ${Math.abs(o.trans - Number(v)) < 0.03 ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <div class="row" style="margin-bottom:10px"><button class="small" id="pp-bay">${L('Passer en baie vitrée', 'Make it a patio door')}</button></div>` : `<label class="check"><input type="checkbox" id="pp-open" ${o.trans > 0 ? 'checked' : ''} />${L('Ouverte ou vitrée', 'Open or glazed')}</label>`}
      <button class="small danger" id="pp-del">${L('Supprimer', 'Delete')}</button>`;
    const fit = () => { const l = wallLength(w); o.width = Math.min(o.width, l); o.pos = Math.max(o.width / 2, Math.min(l - o.width / 2, o.pos)); };
    bind('w', (v) => { o.width = v; fit(); }); bind('ht', (v) => (o.height = v)); bind('s', (v) => (o.sill = v));
    const act = (f: (o: Opening) => void) => { snapshot(); f(o); p.sample = false; geometry(true); props(); };
    if (win) {
      bind('ov', (v) => (o.overhang = v));
      $('#pp-tr').addEventListener('change', (e) => act((q) => (q.trans = Number((e.target as HTMLSelectElement).value))));
      $('#pp-bay').addEventListener('click', () => act((q) => { q.sill = 0; q.height = 2.15; q.width = Math.max(q.width, 2.4); fit(); }));
    } else inp('pp-open').addEventListener('change', (e) => act((q) => (q.trans = (e.target as HTMLInputElement).checked ? 1 : 0)));
  }
  $('#pp-del').addEventListener('click', () => editor.remove());
}
function hint(t: Tool = editor.tool) {
  document.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
  $('#aim').setAttribute('aria-pressed', String(t === 'aim' && tab === 'plan'));
  $('#forest').hidden = t !== 'forest' || tab !== 'plan';
  const chain = L('Cliquez pour poser les angles. Échap ou double-clic pour terminer.', 'Click to place corners. Press Esc or double-click to finish.');
  const T: Record<Tool, string> = {
    select: !scene?.rooms.length ? (p.walls.length ? L('Les murs ne forment pas encore un contour fermé : continuez avec l\'outil Mur.', 'The walls do not form a closed outline yet: carry on with the Wall tool.') : L('Tracez les murs extérieurs avec l\'outil Mur, ou importez un plan.', 'Draw the outer walls with the Wall tool, or import a plan.')) : p.sample ? L('Maison exemple. Importez votre plan ou modifiez celle-ci.', 'Example house. Import your own plan or edit this one.') : '',
    wall: chain, partition: chain, window: L('Cliquez sur un mur pour y poser une fenêtre.', 'Click a wall to add a window.'), door: L('Cliquez sur un mur pour y poser une porte.', 'Click a wall to add a door.'),
    obstacle: L('Cliquez deux points pour tracer ce qui fait de l\'ombre dehors : immeuble, haie, mur.', 'Click two points to draw something that casts a shadow outdoors: building, hedge, wall.'),
    forest: '',
    roof: L('Cliquez deux angles de la maison le long d\'un mur, puis le côté opposé. Pour une maison en L, tracez deux toits.', 'Click two corners of the house along one wall, then the opposite side. For an L-shaped house, draw two roofs.'),
    aim: L(`Tracez sur le plan une flèche qui pointe vers : ${aimName()}.`, `Draw an arrow on the plan that points to: ${aimName()}.`),
    house: L('Glissez la maison à sa place, ou cliquez là où la poser. Glissez à côté pour parcourir la carte. Arbres et obstacles restent sur le terrain.', 'Drag the house into place, or click where to put it. Drag elsewhere to look around the map. Trees and obstacles stay on the land.'),
    map: L('Glissez la carte pour amener votre maison sous le plan, arbres et obstacles compris. Molette pour zoomer, « Tourner la maison » pour aligner.', 'Drag the map to bring your house under the plan, trees and obstacles included. Scroll to zoom, “Turn the house” to align.'),
    scale: L('Cliquez deux points dont vous connaissez la distance réelle, par exemple les deux bouts d\'une cote.', 'Click two points whose real distance you know, such as both ends of a dimension line.'),
  };
  $('#hint').textContent = tab === 'plan' ? T[t] : shifting ? L('Glissez la maison à sa place, ou cliquez là où la poser. Glissez à côté pour tourner la vue. Ctrl+Z pour annuler, Échap pour arrêter.', 'Drag the house into place, or click where to put it. Drag elsewhere to turn the view. Ctrl+Z to undo, Esc to stop.') : !draft ? '' : draft.length < 3 ? L("Cliquez les angles de la pièce, sur les murs. Glissez pour tourner la vue, Échap pour arrêter.", 'Click the corners of the room, on the walls. Drag to turn the view, Esc to stop.') : L('Cliquez le premier angle, ou appuyez sur Entrée, pour fermer la pièce. Retour arrière efface le dernier.', 'Click the first corner, or press Enter, to close the room. Backspace removes the last one.');
}
function syncForm() {
  inp('gps').value = `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`; inp('date').value = p.date;
  $<HTMLSelectElement>('#sky').value = p.sky; $<HTMLSelectElement>('#reflect').value = String([0.3, 0.5, 0.65].reduce((a, b) => (Math.abs(b - p.reflect) < Math.abs(a - p.reflect) ? b : a)));
  for (const k of ['ceiling', 'thickness', 'elevation'] as const) inp(k).value = String(p[k]);
  $('#gps-note').textContent = `${L('Heure locale :', 'Local time:')} ${timezone(p.lat, p.lon).replace(/_/g, ' ')}${isDst(p.date, timezone(p.lat, p.lon)) ? L(', heure d\'été', ', daylight saving') : ''}`;
  const n = ((p.north % 360) + 360) % 360; inp('north').value = String(Math.round(n)); $('#needle').setAttribute('transform', `rotate(${n})`); $('#dial').setAttribute('aria-valuenow', String(Math.round(n)));
  $('#plan-box').hidden = !p.plan; if (p.plan) inp('opacity').value = String(p.plan.opacity);
  $('#model-box').hidden = !model; $('#aim-box').hidden = !!model; $('#zone').hidden = !model || tab !== '3d'; $('#shift').hidden = !mapOn || tab !== '3d'; if (shifting && $('#shift').hidden) setShifting(false); $('#tools').hidden = tab !== 'plan'; $('#zoom').hidden = false;
  levelBar();
  $('#osm').hidden = !(mapOn && base === 'plan') && !nearOn; $('#ign').hidden = $('#s2').hidden = !mapOn || base === 'plan'; $('#photo').hidden = !mapOn; $('#photo').setAttribute('aria-pressed', String(base === 'photo')); $('#contours').hidden = !mapOn; $('#contours').setAttribute('aria-pressed', String(contours)); $('#dem').hidden = !(mapOn && contours) && !nearOn && !reliefOn; $('#relief').setAttribute('aria-pressed', String(reliefOn)); $('#near').setAttribute('aria-pressed', String(nearOn)); nearNote(); $('#map').setAttribute('aria-pressed', String(mapOn)); $('[data-tool=map]').hidden = $('[data-tool=house]').hidden = !mapOn;
  const seasons = L('Printemps Été Automne Hiver', 'Spring Summer Autumn Winter').split(' '), y = p.date.slice(0, 4), S = p.lat >= 0 ? seasons : [...seasons.slice(2), ...seasons.slice(0, 2)], n365 = yearDays();
  inp('doy').max = String(n365); inp('doy').value = String(doy());
  const label = dayMonth(p.date);
  $('#daylabel').textContent = label; inp('doy').setAttribute('aria-valuetext', label);
  $('#months').innerHTML = MONTHS.map((_, m) => { const d = `${y}-${String(m + 1).padStart(2, '0')}-01`, name = monthName(m); return `<button data-d="${d}" style="left:${((doy(d) - 1) / (n365 - 1)) * 100}%" class="tick" aria-label="${dayMonth(d)}" title="${dayMonth(d)}" aria-pressed="${p.date === d}"><span class="long">${name}</span><span class="short">${monthShort(m)}</span><span class="one">${name[0].toUpperCase()}</span></button>`; }).join('');
  $('#seasons').innerHTML = ['03-20', '06-21', '09-22', '12-21'].map((d, i) => `<button data-d="${y}-${d}" style="left:${((doy(`${y}-${d}`) - 1) / (n365 - 1)) * 100}%" class="tick" title="${i % 2 ? 'Solstice' : L('Équinoxe', 'Equinox')}" aria-pressed="${p.date === `${y}-${d}`}">${S[i]}<b>${Number(d.slice(3))} ${L('mars juin sept. déc.', 'Mar Jun Sep Dec').split(' ')[i]}</b></button>`).join('');
  const len = day.always === 'day' ? 1440 : day.always === 'night' ? 0 : day.rise !== null && day.set !== null ? (day.set - day.rise + 1440) % 1440 : null;
  $('#daylen').textContent = day.always === 'day' ? L('Jour permanent', 'Midnight sun') : day.always === 'night' ? L('Nuit permanente', 'Polar night') : len === null ? '' : `${dur(len / 60)} ${L('de jour', 'of daylight')}`;
  // Le jour peut enjamber minuit : la bande claire n'est tracée que dans le cas courant.
  const wrap = day.rise !== null && day.set !== null && day.set < day.rise;
  inp('minutes').style.setProperty('--a', String(day.always === 'night' ? 1 : day.always || wrap ? 0 : (day.rise ?? 0) / 1439));
  inp('minutes').style.setProperty('--b', String(day.always || wrap ? 1 : (day.set ?? 1439) / 1439));
  const mk = (m: number | null, t: string, c: string) => (m === null ? '' : `<button data-min="${m}" class="tick ${c}" style="left:${(m / 1439) * 100}%" aria-pressed="${m === p.minutes}">${t}<b>${hm(m)}</b></button>`);
  $('#marks').classList.toggle('tight', len !== null && len < 330);
  $('#marks').innerHTML = '<i class="pin"></i>' + mk(day.rise, L('Lever', 'Sunrise'), 'rise') + (day.always === 'night' ? '' : mk(day.noon, L('Zénith', 'Solar noon'), 'noon')) + mk(day.set, L('Coucher', 'Sunset'), 'set');
  showHold();
  document.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
  $('#mode-note').textContent = { instant: L('Les taches de soleil au sol à l\'heure choisie. Quand le soleil est bas, il touche surtout les murs : regardez la vue 3D.', 'Patches of sun on the floor at the chosen time. When the sun is low it mostly hits the walls: see the 3D view.'), hours: L('Le nombre d\'heures de soleil direct reçues par le sol dans la journée. Survolez le plan pour lire les horaires.', 'Hours of direct sun the floor gets during the day. Hover over the plan to read the times.'), moments: L('Le moment qui apporte le plus de soleil à chaque endroit du sol. Plus la couleur est soutenue, plus il y reste longtemps.', 'The part of the day that brings the most sun to each spot. The stronger the colour, the longer it stays.'), lux: L('L\'éclairement estimé à 80 cm du sol : soleil, ciel et reflets sur les parois. Un bureau confortable demande environ 500 lux.', 'Estimated light level 80 cm above the floor: sun, sky and reflections off the walls. A comfortable desk needs about 500 lux.'), year: L('Les heures de soleil direct reçues par le sol chaque jour, en moyenne sur l\'année ou une saison. À droite, la luminosité toute l\'année.', 'Hours of direct sun the floor gets each day, averaged over the year or a season. On the right, light levels all year round.') }[mode];
  $('#legend').innerHTML = mode === 'instant' ? `<div style="justify-content:start;gap:8px;align-items:center"><i style="width:22px;height:14px;margin:0;background:rgb(${SUN_RGB})"></i>${L('Soleil direct', 'Direct sun')}</div>${outdoor && !model ? `<div class="key"><i style="background:rgb(38 54 92 / .45)"></i>${L('Ombre dehors', 'Shade outdoors')}</div>` : ''}`
    : mode === 'moments' ? PERIODS().map((t, i) => { const a = hm((day.noon + 1320) % 1440), b = hm((day.noon + 120) % 1440); return `<div class="key"><i style="background:rgb(${PERIOD_RGB[i]})"></i>${t}, ${[`${L('avant', 'before')} ${a}`, `${a} ${L('à', 'to')} ${b}`, `${L('après', 'after')} ${b}`][i]}</div>`; }).join('')
    : mode === 'year' ? `${L('Soleil direct par jour, en moyenne', 'Direct sun per day, on average')}<i style="background:${cssRamp}"></i><div><span>0 h</span><span>${YEAR_TOP / 2} h</span><span>${YEAR_TOP} h ${L('et plus', 'or more')}</span></div>`
    : mode === 'hours' ? `${L('Soleil direct dans la journée', 'Direct sun during the day')}<i style="background:${cssRamp}"></i><div><span>0 h</span><span>${scale.hours / 2} h</span><span>${scale.hours} h ${L('et plus', 'or more')}</span></div>`
      : `${L('Éclairement (lux)', 'Light level (lux)')}<i style="background:${cssRamp}"></i><div><span>30</span><span>${lux(Math.sqrt(30 * scale.lux))}</span><span>${fmt(scale.lux)} ${L('et plus', 'or more')}</span></div>`;
}
function turnHouse(d: number) {
  // Tourner la maison vers la droite revient à faire tourner le nord du plan vers la gauche.
  turned += d; setNorth(p.north - d, true); if (tab === '3d') view?.turn(-d);
  showTurn();
}
function showTurn() { $('#turned').textContent = turned ? `${turned > 0 ? '+' : '−'}${Math.abs(turned)}° ${L('depuis le départ', 'from the start')}` : L('Position de départ', 'Starting position'); }
$('#turn').addEventListener('click', (e) => { const d = Number((e.target as HTMLElement).dataset.turn); if (d) turnHouse(d); });
// ---- Voisins et relief ----
/** Le numéro change quand la source ou le contenu change, pour ne pas relire d'anciennes données. */
const SITE = 'plein-sud-alentours-4'; for (const k of ['', '-2', '-3']) localStorage.removeItem('plein-sud-alentours' + k);
let aroundAt: Geo = { lat: 0, lon: 0 }, siteAsk = 0;
/** Message en cours, sous forme de fonction pour suivre un changement de langue. */
let nearState = () => '';
/** Remet les alentours en place quand la maison, son orientation ou sa position ont changé. */
function placeAround() {
  let next: Around | null = around, key = '';
  // Chaque option ne prend que sa part de ce qui a été téléchargé.
  const land: Site | null = site && (nearOn || reliefOn) ? { ...site, ...(nearOn ? {} : { buildings: [], horizon: [] }) } : p.forest.length ? EMPTY_SITE : null;
  if (land) {
    const foot: [number, number][] = [], b = model && view?.model ? view.model.box : null;
    if (b) { for (let i = 0; i < 14; i++) for (let j = 0; j < 14; j++) foot.push([b.min.x + ((i + 0.5) / 14) * (b.max.x - b.min.x), b.min.z + ((j + 0.5) / 14) * (b.max.z - b.min.z)]); }
    else for (const q of buildScene(p)?.rooms ?? []) for (let i = 0; i < q.samples.length; i += 4) foot.push([q.samples[i], q.samples[i + 1]]);
    const o = anchor(), at = b ? { x: 0, y: 0 } : o, trees = b ? p.forest.map((g) => ({ ...g, x: g.x - o.x, y: g.y - o.y })) : p.forest, frame = { ...at, north: p.north, ground: b ? 0 : -p.elevation, foot, trees, relief: reliefOn };
    key = JSON.stringify([p.lat, p.lon, land.lat, land.lon, land.buildings.length, land.altitude, land.horizon.length, !!land.land, frame]);
    if (key !== aroundKey) { next = new Around(land, p, frame, MARGIN); aroundAt = { lat: p.lat, lon: p.lon }; }
  } else next = null;
  if (key === aroundKey) { if (view?.model) view.model.around = model ? around : null; return; }
  aroundKey = key; around = next; year = null;
  if (view?.model) view.model.around = model ? around : null;
  drawNear(); nearNote();
}
function drawNear() { const a = model ? { x: 0, y: 0 } : anchor(); view?.setLand(around?.land ?? null, around?.far ?? null, a.x, a.y, p.north, (x, y) => around?.groundAt(x, y) ?? 0); groundMap(); view?.setNear(around?.solids ?? null, a.x, a.y, p.north); const o = anchor(); view?.setTrees(p.forest, a.x - o.x, a.y - o.y, (x, y) => around?.groundAt(x, y) ?? 0); }
function horizonNote(alt: number, top: number, az: number, lost: number) {
  const a = fmt(alt), t = fmt(top, 1), way = heading(az);
  return L(`Altitude ${a} m. L'horizon monte jusqu'à ${t}° ${way} : à cette date, le relief retire ${lost ? `${lost} min` : 'moins de 2 min'} de soleil.`, `Elevation ${a} m. The horizon rises to ${t}° ${way}: on this date, terrain takes away ${lost ? `${lost} min` : 'less than 2 min'} of sun.`);
}
/** Dit ce qui a été trouvé, et surtout ce que cela change. */
function nearNote() {
  const el = $('#near-note'); $('#near-box').hidden = !nearOn && !reliefOn;
  if (!around || !site) { el.textContent = nearState(); return; }
  const n = around.solids.length, g = around.solids.filter((v) => v.guess).length, hz = around.site.horizon, top = hz.length ? Math.max(...hz) : 0, lost = around.lostMinutes(day), out = [];
  if (n) out.push(L(`${n} bâtiments à moins de 200 m.`, `${n} buildings within 200 m.`) + (g ? L(` ${g} n'ont pas de hauteur dans OpenStreetMap : ils comptent pour ${fmt(around.site.typical)} m.`, ` ${g} have no height in OpenStreetMap and are counted as ${fmt(around.site.typical)} m tall.`) : ''));
  if (hz.length) out.push(horizonNote(around.site.altitude ?? 0, (top * 180) / Math.PI, hz.indexOf(top) * 2, lost));
  if (around.land) { const [lo, hi] = groundRange(); out.push(L(`À moins de 30 m de la maison, le sol va de ${signed(lo)} à ${signed(hi)} m par rapport à elle.`, `Within 30 m, the ground ranges from ${signed(lo)} to ${signed(hi)} m relative to the house.`)); }
  el.textContent = [...out, nearState()].filter(Boolean).join(' ');
}
const signed = (v: number) => { const t = fmt(Math.abs(v), 1); return `${/[1-9]/.test(t) ? (v < 0 ? '−' : '+') : ''}${t}`; };
/** Point le plus bas et le plus haut du sol étudié autour de la maison. */
function groundRange(): [number, number] {
  const o = model ? { x: 0, y: 0 } : anchor(); let lo = 0, hi = 0;
  for (let r = 2; r <= 30; r += 2) for (let a = 0; a < 24; a++) { const h = around!.groundAt(o.x + r * Math.cos((a * Math.PI) / 12), o.y + r * Math.sin((a * Math.PI) / 12)); lo = Math.min(lo, h); hi = Math.max(hi, h); }
  return [lo, hi];
}
async function loadSite() {
  if (!nearOn && !reliefOn) return;
  if (!site) { try { site = JSON.parse(localStorage.getItem(SITE) ?? 'null') as Site | null; } catch { site = null; } }
  // Un petit ajustement de position ne justifie pas un nouveau téléchargement.
  // Un petit déplacement garde les bâtiments, mais le terrain proche doit rester centré sur la maison.
  const old = site && Math.hypot(...offset(site, p)) < 40 ? site : null, want = { buildings: nearOn && !old?.listed, relief: !old?.land || (reliefOn && Math.hypot(...offset(old, p)) > 0.5) };
  if (old && !want.buildings && !want.relief) { nearState = () => ''; geometry(true); return; }
  const id = ++siteAsk, at = { lat: p.lat, lon: p.lon }; site = null; nearState = () => L('Recherche des bâtiments et du relief…', 'Looking up buildings and terrain…'); geometry(true); nearNote();
  try {
    const got = await fetchSite(at, want, old ? { ...old, ...at } : undefined);
    if (id !== siteAsk || (!nearOn && !reliefOn)) return;
    site = got.site; nearState = () => (got.missing.length ? L(`Non reçu : ${got.missing.map((m) => (m === 'relief' ? 'le relief' : 'les bâtiments voisins')).join(' et ')}. Désactivez puis réactivez pour réessayer.`, `Not received: ${got.missing.map((m) => (m === 'relief' ? 'terrain' : 'nearby buildings')).join(' and ')}. Turn it off and on again to retry.`) : '');
    // Une réponse incomplète n'est pas gardée, pour être redemandée la prochaine fois.
    if (!got.missing.length) try { localStorage.setItem(SITE, JSON.stringify(site)); } catch { /* stockage plein : on retéléchargera */ }
  } catch { if (id !== siteAsk) return; site = old; nearState = () => L('Les bâtiments et le relief n\'ont pas pu être chargés. Vérifiez la connexion, puis réactivez.', 'Buildings and terrain could not be loaded. Check your connection, then turn this on again.'); }
  geometry(true); nearNote();
}
$('#near').addEventListener('click', () => {
  nearOn = !nearOn; localStorage.setItem('plein-sud-voisins', nearOn ? '1' : '0'); siteAsk++; nearState = () => '';
  if (nearOn) { p.anchor ??= anchor(); persist(); syncForm(); void loadSite(); } else { syncForm(); geometry(true); }
});
$('#relief').addEventListener('click', () => {
  reliefOn = !reliefOn; localStorage.setItem('plein-sud-relief', reliefOn ? '1' : '0'); siteAsk++; nearState = () => '';
  if (reliefOn) { p.anchor ??= anchor(); persist(); syncForm(); void loadSite(); } else { syncForm(); geometry(true); }
});
/** Point du plan placé aux coordonnées GPS. */
function anchor() {
  if (p.anchor) return p.anchor;
  const w = p.walls.filter((v) => v.kind !== 'obstacle');
  if (!w.length) return p.plan ? { x: p.plan.x + (p.plan.w * p.plan.scale) / 2, y: p.plan.y + (p.plan.h * p.plan.scale) / 2 } : { x: 0, y: 0 };
  const xs = w.flatMap((v) => [v.ax, v.bx]), ys = w.flatMap((v) => [v.ay, v.by]);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}
const sheet = (n: number) => { const c = document.createElement('canvas'); c.width = c.height = n; return c; };
const patch = sheet(2048);
/** Images de carte du paysage, créées au premier besoin. */
let farSheets: HTMLCanvasElement[] = [], farT = 0;
function farMap() {
  if (farT || !view?.hasFar) return;
  farT = window.setTimeout(() => {
    farT = 0; if (!view?.hasFar || !mapOn || tab !== '3d') return;
    if (!farSheets.length) farSheets = [sheet(2048), sheet(1024), sheet(1024)];
    BELT_HALF.forEach((half, i) => { mapPatch(farSheets[i], p, half, base, contours ? (c, seen, px) => drawContours(c, p, seen, px, 2, base === 'photo') : undefined); view!.setFarMap(i, farSheets[i]); });
  }, 250);
}
let patchT = 0;
/** Redessine le sol de la vue 3D ; regroupe les tuiles qui arrivent en rafale. */
function groundMap() {
  if (!view) return;
  if (!mapOn) { view.setMap(null); for (let i = 0; i < 3; i++) view.setFarMap(i, null); return; }
  farMap();
  clearTimeout(patchT);
  patchT = window.setTimeout(() => { if (!view || !mapOn || tab !== '3d') return; const a = model ? { x: 0, y: 0 } : anchor(), half = around?.land ? REACH : 120; mapPatch(patch, p as Geo, half, base, contours ? (c, seen, px) => drawContours(c, p, seen, px, around?.land ? 2 : 3, base === 'photo') : undefined); view.setMap(patch, half, a.x, a.y, p.north); }, 60);
}
onTile(() => { if (!mapOn) return; if (tab === '3d') groundMap(); else editor.draw(); });
onTileFailure(() => toast(base === 'photo' ? L('Les photos satellites ne se chargent pas. Vérifiez la connexion, puis réactivez la carte.', 'Satellite photos are not loading. Check your connection, then turn the map on again.') : L('La carte OpenStreetMap ne répond pas. Vérifiez la connexion, puis réactivez la carte.', 'The OpenStreetMap map is not responding. Check your connection, then turn the map on again.')));
function setMapOn(on: boolean) {
  mapOn = on; localStorage.setItem('plein-sud-carte', on ? '1' : '0');
  // Fige le point d'attache, pour que la carte ne glisse pas quand on modifie les murs.
  if (on) { resetTiles(); p.anchor ??= anchor(); persist(); } else if (editor.tool === 'map' || editor.tool === 'house') editor.setTool('select');
  syncForm(); groundMap();
  if (!on && tab === 'plan') editor.fit(); else time();
}
function moveMap(east: number, north: number, final: boolean) {
  if (final) { setPlace(p.lat, p.lon); return; }
  Object.assign(p, moved(p, east, north)); inp('gps').value = `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`; editor.draw();
}
function moveHouse(dx: number, dy: number, final: boolean) {
  const e = planDir(Math.PI / 2, p.north), n = planDir(0, p.north);
  // Le plan reste attaché à la maison : ce qui appartient au terrain y recule d'autant.
  for (const w of p.walls) if (w.kind === 'obstacle') { w.ax -= dx; w.bx -= dx; w.ay -= dy; w.by -= dy; }
  p.forest = p.forest.map((g) => ({ ...g, x: g.x - dx, y: g.y - dy }));
  moveMap(dx * e[0] + dy * e[1], dx * n[0] + dy * n[1], false);
  if (final) { moveMap(0, 0, true); geometry(true); }
}
/** Le même outil dans la vue 3D, seul moyen de placer à la main un modèle importé. */
let shifting = false;
function setShifting(on: boolean) {
  if (on && draft) tracing(false);
  shifting = on; $('#shift').setAttribute('aria-pressed', String(on)); hint();
  view?.moving(on ? (dx, dy) => { snapshot(true); moveHouse(dx, dy, true); } : null);
}
$('#shift').addEventListener('click', () => setShifting(!shifting));
$('#map').addEventListener('click', () => { setMapOn(!mapOn); if (mapOn && tab === 'plan') { editor.setTool('house'); editor.zoomAt(0.3); } });
$('#photo').addEventListener('click', () => { base = base === 'photo' ? 'plan' : 'photo'; localStorage.setItem('plein-sud-fond', base); resetTiles(); syncForm(); editor.draw(); groundMap(); });
$('#contours').addEventListener('click', () => { contours = !contours; localStorage.setItem('plein-sud-courbes', contours ? '1' : '0'); if (contours) retryHeights(); syncForm(); editor.draw(); groundMap(); });
onHeightFailure(() => toast(L('Les altitudes ne se chargent pas : les courbes de niveau seront incomplètes. Vérifiez la connexion, puis réactivez-les.', 'Elevations are not loading, so contour lines will be incomplete. Check your connection, then turn them on again.')));
$('#outdoor').addEventListener('click', () => { outdoor = !outdoor; setOutdoorScale(outdoor); $('#outdoor').setAttribute('aria-pressed', String(outdoor)); syncForm(); time(); heavy(); });
$('#grid').addEventListener('click', () => { grid = !grid; $('#grid').setAttribute('aria-pressed', String(grid)); time(); });
const DAY = 86400000;
const yearDays = () => (Date.UTC(Number(p.date.slice(0, 4)) + 1, 0, 1) - Date.UTC(Number(p.date.slice(0, 4)), 0, 1)) / DAY;
const doy = (d = p.date) => (Date.parse(d + 'T00:00Z') - Date.UTC(Number(d.slice(0, 4)), 0, 1)) / DAY + 1;
const fromDoy = (n: number) => new Date(Date.UTC(Number(p.date.slice(0, 4)), 0, n)).toISOString().slice(0, 10);
/** Boutons posés sur la vue 3D : niveaux du modèle importé, ou plafond de la maison tracée. */
function levelBar() {
  const el = $('#levels'); el.hidden = tab !== '3d';
  const b = (id: string, t: string, on: boolean) => `<button data-level="${id}" aria-pressed="${on}">${t}</button>`;
  el.innerHTML = model ? (model.levels.length ? b('all', L('Avec le toit', 'With roof'), model.level === null) + model.levels.map((_, i) => b(String(i), model!.levels.length > 1 ? `${L('Niveau', 'Level')} ${i + 1}` : L('Sans plafond', 'No ceiling'), model!.level === i)).join('') : '')
    : scene?.rooms.length ? b('on', p.roofs.length ? L('Avec le toit', 'With roof') : L('Avec plafond', 'With ceiling'), roofOn) + b('off', L('Sans plafond', 'No ceiling'), !roofOn) : '';
}
function setLevel(i: number | null) {
  if (!model || !view) return;
  model.level = i;
  const l = i === null ? null : model.levels[i];
  if (l) { model.floor = levelFloor(l); model.cut = l.ceiling - 0.03; } else model.cut = model.height;
  inp('m-floor').value = String(Math.round(model.floor * 100) / 100); inp('m-cut').value = String(Math.round(model.cut * 100) / 100);
  view.cut(l ? model.cut : null); view.focus(l ? (l.floor + l.ceiling) / 2 : model.height / 2);
  if (draft) tracing(true); drawZones(); levelBar(); heavy();
}
$('#levels').addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).dataset.level; if (!id) return;
  if (model) setLevel(id === 'all' ? null : Number(id)); else { roofOn = id === 'on'; view?.showRoof(roofOn); levelBar(); }
});
function all(refit = false) { if (refit) { turned = 0; $('#turned').textContent = ''; } dateChanged(); keepPlace(); syncForm(); geometry(true); props(); if (refit) { editor.fit(); view?.fit(); } groundMap(); }
/** Place de l'heure choisie entre lever, zénith et coucher ; gardée à part pour ne pas dériver d'arrondi en arrondi. */
let sunPlace = 0;
const keepPlace = () => { sunPlace = dayPosition(day, p.minutes); };
/** Change de jour en gardant soit l'heure, soit la place du soleil. */
function moveTo(d: string) { p.date = d; dateChanged(); if (p.hold === 'sun') p.minutes = minuteAt(day, sunPlace); }
function setDate(d: string) { moveTo(d); syncForm(); persist(); live(); heavy(); }

// ---- Écouteurs ----
for (const id of ['#months', '#seasons']) $(id).addEventListener('click', (e) => { const d = (e.target as HTMLElement).closest<HTMLElement>('[data-d]')?.dataset.d; if (d) setDate(d); });
inp('date').addEventListener('change', () => (/^[12]\d{3}-\d\d-\d\d$/.test(inp('date').value) ? setDate(inp('date').value) : (inp('date').value = p.date)));
inp('gps').addEventListener('change', () => {
  const m = inp('gps').value.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*°?\s*([NSns])?\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)\s*°?\s*([EOWeow])?$/);
  let la = m ? Number(m[1].replace(',', '.')) : NaN, lo = m ? Number(m[3].replace(',', '.')) : NaN;
  if (m?.[2] && /s/i.test(m[2])) la = -la; if (m?.[4] && /[ow]/i.test(m[4])) lo = -lo;
  const ok = Math.abs(la) <= 90 && Math.abs(lo) <= 180;
  inp('gps').setAttribute('aria-invalid', String(!ok));
  if (!ok) { $('#gps-note').textContent = L('Écrivez la latitude puis la longitude, par exemple 48.8566, 2.3522.', 'Enter latitude then longitude, for example 48.8566, 2.3522.'); return; }
  setPlace(la, lo);
});
function setPlace(la: number, lo: number) { p.lat = la; p.lon = lo; year = null; groundMap(); inp('gps').setAttribute('aria-invalid', 'false'); setDate(p.date); void loadSite(); }
$('#locate').addEventListener('click', () => {
  if (!navigator.geolocation) { toast(L('Ce navigateur ne donne pas la position. Saisissez les coordonnées.', 'This browser does not share your location. Enter the coordinates.')); return; }
  navigator.geolocation.getCurrentPosition((g) => setPlace(g.coords.latitude, g.coords.longitude), () => toast(L('La position n\'a pas pu être lue. Autorisez la localisation ou saisissez les coordonnées.', 'Your location could not be read. Allow location access or enter the coordinates.')), { timeout: 10000 });
});
$('#sky').addEventListener('change', (e) => { p.sky = (e.target as HTMLSelectElement).value as Project['sky']; persist(); time(); if (model || mode === 'year') results(); });
$('#reflect').addEventListener('change', (e) => { p.reflect = Number((e.target as HTMLSelectElement).value); persist(); geometry(true); });
for (const k of ['ceiling', 'thickness', 'elevation'] as const) inp(k).addEventListener('change', () => { const e = inp(k), v = e.valueAsNumber; if (Number.isFinite(v)) p[k] = Math.min(Number(e.max), Math.max(Number(e.min), v)); e.value = String(p[k]); geometry(true); });
function setNorth(v: number, final: boolean) { p.north = ((Math.round(v) % 360) + 360) % 360; syncForm(); geometry(final); groundMap(); }
$('#aim-dir').addEventListener('change', (e) => { const v = (e.target as HTMLSelectElement).value; if (v) { bearing = Number(v); inp('aim-deg').value = v; } else inp('aim-deg').select(); hint(); });
inp('aim-deg').addEventListener('change', () => {
  const e = inp('aim-deg'); if (Number.isFinite(e.valueAsNumber)) bearing = ((Math.round(e.valueAsNumber) % 360) + 360) % 360;
  e.value = String(bearing); $<HTMLSelectElement>('#aim-dir').value = bearing % 45 ? '' : String(bearing); hint();
});
$('#aim').addEventListener('click', async () => { if (editor.tool === 'aim' && tab === 'plan') { editor.setTool('select'); return; } if (tab !== 'plan') await setTab('plan'); editor.setTool('aim'); });
inp('north').addEventListener('change', () => { if (Number.isFinite(inp('north').valueAsNumber)) setNorth(inp('north').valueAsNumber, true); else syncForm(); });
{
  const d = $<SVGSVGElement>('#dial'); let on = false;
  const ang = (e: PointerEvent) => { const r = d.getBoundingClientRect(); return (Math.atan2(e.clientX - r.left - r.width / 2, -(e.clientY - r.top - r.height / 2)) * 180) / Math.PI; };
  d.addEventListener('pointerdown', (e) => { on = true; d.setPointerCapture(e.pointerId); setNorth(ang(e), false); });
  d.addEventListener('pointermove', (e) => { if (on) setNorth(ang(e), false); });
  const end = () => { if (on) { on = false; geometry(true); } };
  d.addEventListener('pointerup', end); d.addEventListener('pointercancel', end);
  d.addEventListener('keydown', (e) => { const k = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (k) { e.preventDefault(); setNorth(p.north + k * (e.shiftKey ? 10 : 1), true); } });
}
function showHold() {
  const sun = p.hold === 'sun', b = $('#hold');
  $('#daytrack').dataset.hold = p.hold; b.textContent = sun ? L('Suit le soleil', 'Follows the sun') : L('Heure fixe', 'Fixed time');
  b.title = sun ? L('Quand la date change, l\'heure garde sa place entre lever, zénith et coucher. Cliquez pour inverser.', 'When the date changes, the time keeps its place between sunrise, solar noon and sunset. Click to switch.') : L('Quand la date change, l\'heure ne change pas. Cliquez pour inverser.', 'When the date changes, the clock time stays the same. Click to switch.');
}
function setHold(h: Project['hold']) { if (p.hold === h) return; p.hold = h; keepPlace(); persist(); showHold(); }
const showHours = () => { $('#hours').innerHTML = '<i class="pin"></i>' + Array.from({ length: 24 }, (_, h) => `<span class="tick${h % 3 ? ' minor' : ''}" style="left:${((h * 60) / 1439) * 100}%"><span>${hour(h * 60)}</span></span>`).join(''); };
$('#hold').addEventListener('click', () => setHold(p.hold === 'sun' ? 'clock' : 'sun'));
{
  // Au-dessus de la barre, on fixe l'heure ; en dessous, la place du soleil. Saisir la pastille ne change pas ce choix.
  const track = $('#daytrack'), bar = inp('minutes');
  const minute = (x: number) => { const b = bar.getBoundingClientRect(); return Math.round(Math.max(0, Math.min(1, (x - b.left - 10) / (b.width - 20))) * 1439); };
  let drag = false;
  track.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const b = bar.getBoundingClientRect(), knob = b.left + 10 + (p.minutes / 1439) * (b.width - 20), onBar = e.target === bar;
    if (onBar && Math.abs(e.clientX - knob) <= 11) return;
    setHold(e.clientY < b.top + b.height / 2 ? 'clock' : 'sun');
    // La barre se règle toute seule, et les repères ont leur propre clic.
    if (onBar || (e.target as HTMLElement).closest('button')) return;
    drag = true; track.setPointerCapture(e.pointerId); setMinutes(minute(e.clientX));
  });
  track.addEventListener('pointermove', (e) => { if (drag) setMinutes(minute(e.clientX)); });
  for (const t of ['pointerup', 'pointercancel']) track.addEventListener(t, () => (drag = false));
}
function setMinutes(m: number) { stop(); p.minutes = m; keepPlace(); persist(); time(); if (model && !still()) results(); }
inp('minutes').addEventListener('input', () => setMinutes(Number(inp('minutes').value)));
$('#marks').addEventListener('click', (e) => { const m = (e.target as HTMLElement).closest<HTMLElement>('[data-min]')?.dataset.min; if (m) { setHold('sun'); setMinutes(Number(m)); } });
let playing = 0, playingYear = false, byMonth = false;
/** Début et fin de la journée à lire, en minutes. */
const dayEnds = () => { const a = day.rise ?? 0; return [a, day.set !== null && day.set > a ? day.set : 1435]; };
function stop() { if (!playing) return; cancelAnimationFrame(playing); playing = 0; $('#play').textContent = $('#play-year').textContent = L('Lire', 'Play'); if (!playingYear || byMonth) keepPlace(); persist(); if (playingYear) heavy(); else if (model) results(); playingYear = false; }
$('#play').addEventListener('click', () => {
  const was = playing && !playingYear; stop(); if (was) return;
  const [a, b] = dayEnds();
  if (p.minutes < a || p.minutes >= b - 5) p.minutes = a;
  let last = performance.now(), acc = p.minutes;
  $('#play').textContent = 'Pause';
  const tick = (t: number) => { acc += Math.min(100, t - last) * 0.06; last = t; if (acc >= b) { p.minutes = b; time(); stop(); return; } const m = Math.floor(acc); if (m !== p.minutes) { p.minutes = m; time(); if (model && !still() && t - liveAt > 150) { liveAt = t; results(); } } playing = requestAnimationFrame(tick); };
  playing = requestAnimationFrame(tick);
});
inp('doy').addEventListener('input', () => { stop(); setDate(fromDoy(Number(inp('doy').value))); });
$('#by-month').addEventListener('click', () => { stop(); byMonth = !byMonth; $('#by-month').setAttribute('aria-pressed', String(byMonth)); });
/** Déroule la journée du 21 de chaque mois, en boucle : environ une minute pour les douze. */
function playMonths() {
  let last = performance.now(), acc = p.minutes, end = 0;
  const open = () => {
    // Près des pôles, le soleil ne se lève pas certains mois : on les passe.
    for (let i = 0; i < 12; i++) { moveTo(next21(p.date)); if (day.always !== 'night') break; }
    [acc, end] = dayEnds(); p.minutes = Math.floor(acc); syncForm(); live(); heavy();
  };
  const [a, b] = dayEnds();
  // Après une pause, on reprend où on en était.
  if (p.date.endsWith('-21') && day.always !== 'night' && acc < b - 5) { acc = Math.max(a, acc); end = b; } else open();
  const tick = (t: number) => {
    acc += Math.min(100, t - last) * 0.15; last = t;
    if (acc >= end) open();
    else if (Math.floor(acc) !== p.minutes) { p.minutes = Math.floor(acc); time(); if (model && !still() && t - liveAt > 150) { liveAt = t; results(); } }
    playing = requestAnimationFrame(tick);
  };
  playing = requestAnimationFrame(tick);
}
$('#play-year').addEventListener('click', () => {
  const was = playing && playingYear; stop(); if (was) return;
  playingYear = true; $('#play-year').textContent = 'Pause';
  if (byMonth) { playMonths(); return; }
  // Une année en une douzaine de secondes, en boucle.
  let last = performance.now(), acc = doy();
  const tick = (t: number) => { acc += Math.min(100, t - last) * 0.03; last = t; const n = yearDays(); if (acc >= n + 1) acc -= n; const d = fromDoy(Math.floor(acc)); if (d !== p.date) { moveTo(d); syncForm(); live(); } playing = requestAnimationFrame(tick); };
  playing = requestAnimationFrame(tick);
});
$('#modes').addEventListener('click', (e) => { const m = (e.target as HTMLElement).dataset.mode as Mode | undefined; if (m) { mode = m; syncForm(); heavy(); } });
$('#tools').addEventListener('click', (e) => { const t = (e.target as HTMLElement).dataset.tool as Tool | undefined; if (!t) return; const from = editor.tool; editor.setTool(t); if (t === 'forest' && from !== 'forest' && !mapOn) { editor.fit(); editor.zoomAt(0.45); } });
$('#undo').addEventListener('click', doUndo);
$('#zoom').addEventListener('click', (e) => { const z = (e.target as HTMLElement).dataset.z; if (z === undefined) return; if (tab === '3d') { if (z === '0') view?.fit(); else view?.dolly(Number(z)); } else if (z === '0') editor.fit(); else editor.zoomAt(Number(z)); });
window.addEventListener('keydown', (e) => {
  if ($<HTMLDialogElement>('#dlg').open || (isField(e.target) && !(e.target instanceof HTMLButtonElement))) return;
  const back = () => { draft!.pop(); view?.setPen(draft!, model?.floor ?? 0); hint(); };
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (draft?.length) back(); else { doUndo(); drawZones(); } }
  else if (shifting && e.key === 'Escape') setShifting(false);
  else if (draft && e.key === 'Escape') { if (draft.length) tracing(true); else tracing(false); }
  else if (draft && e.key === 'Enter' && !(e.target instanceof HTMLButtonElement && e.target.id !== 'zone')) { if (draft.length > 2) { e.preventDefault(); void closeZone(); } }
  else if (draft && (e.key === 'Backspace' || e.key === 'Delete')) { e.preventDefault(); back(); }
  else if (tab === 'plan' && e.key === 'Escape') editor.escape();
  else if (tab === 'plan' && (e.key === 'Delete' || e.key === 'Backspace')) editor.remove();
});

// ---- Vue 3D et fichiers ----
function getView(): Promise<View3D> {
  return (viewLoading ??= import('./view3d').then(({ View3D }) => { view = new View3D($('#view3d')); view.build(p, scene); drawNear(); view.fit(); return view; }).catch((e) => { viewLoading = null; throw e; }));
}
async function setTab(t: 'plan' | '3d') {
  if (draft && t !== '3d') tracing(false);
  tab = t; $('#plan').toggleAttribute('hidden', t !== 'plan'); $('#view3d').hidden = t !== '3d'; $('#tip').hidden = true;
  syncForm(); hint();
  if (t === '3d') { try { const first = !view, v = await getView(); if (first) v.fit(); } catch { toast(L('La vue 3D n\'a pas pu démarrer : WebGL semble indisponible dans ce navigateur.', 'The 3D view could not start: WebGL seems unavailable in this browser.')); tab = 'plan'; $('#plan').hidden = false; $('#view3d').hidden = true; syncForm(); return; } }
  time(); groundMap();
}
$('#tabs').addEventListener('click', (e) => { const t = (e.target as HTMLElement).dataset.tab as 'plan' | '3d' | undefined; if (!t) return; if (t === 'plan' && model) dropModel(); void setTab(t); });
$('#imp-plan').addEventListener('click', () => inp('f-plan').click());
$('#imp-model').addEventListener('click', () => inp('f-model').click());
$('#open').addEventListener('click', () => inp('f-open').click());
function onFile(id: string, fn: (f: File) => Promise<void>) { inp(id).addEventListener('change', async () => { const f = inp(id).files?.[0]; inp(id).value = ''; if (!f) return; try { await fn(f); } catch (e) { console.error(e); toast(e instanceof Notice ? e.message : L(`Impossible de lire « ${f.name} ». Le fichier est peut-être abîmé ou dans un autre format.`, `Could not read “${f.name}”. The file may be damaged or in another format.`)); } }); }

async function readPlan(f: File): Promise<{ src: string; w: number; h: number }> {
  const MAX = 2000, c = document.createElement('canvas'), ctx = c.getContext('2d')!;
  const white = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); };
  if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
    const pdf = await import('pdfjs-dist');
    pdf.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    const doc = await pdf.getDocument({ data: await f.arrayBuffer() }).promise, page = await doc.getPage(1), v1 = page.getViewport({ scale: 1 });
    const v = page.getViewport({ scale: MAX / Math.max(v1.width, v1.height) });
    c.width = Math.round(v.width); c.height = Math.round(v.height); white();
    await page.render({ canvas: c, canvasContext: ctx, viewport: v }).promise;
    if (doc.numPages > 1) toast(L(`Ce PDF a ${doc.numPages} pages. Seule la première est utilisée.`, `This PDF has ${doc.numPages} pages. Only the first one is used.`));
  } else {
    const url = URL.createObjectURL(f), im = new Image();
    try { im.src = url; await im.decode(); } finally { URL.revokeObjectURL(url); }
    const w = im.naturalWidth || 1000, h = im.naturalHeight || 1000, k = Math.min(1, MAX / Math.max(w, h));
    c.width = Math.round(w * k); c.height = Math.round(h * k); white(); ctx.drawImage(im, 0, 0, c.width, c.height);
  }
  return { src: c.toDataURL('image/jpeg', 0.85), w: c.width, h: c.height };
}
onFile('f-plan', async (f) => {
  const im = await readPlan(f);
  if (p.sample) { p.north = 0; p.walls = []; p.openings = []; p.names = []; p.roofs = []; p.forest = []; p.sample = false; p.anchor = null; undo.length = 0; $<HTMLButtonElement>('#undo').disabled = true; }
  else if (p.walls.length && (await ask({ title: L('Un dessin existe déjà', 'There is already a drawing'), text: L('Voulez-vous repartir de zéro sur ce nouveau plan, ou garder les murs déjà tracés ?', 'Do you want to start over on this new plan, or keep the walls already drawn?'), ok: L('Repartir de zéro', 'Start over'), no: L('Garder les murs', 'Keep the walls') })) !== null) { snapshot(); p.walls = []; p.openings = []; p.names = []; p.roofs = []; p.forest = []; p.north = 0; p.anchor = null; }
  dropModel();
  // Échelle provisoire : plan supposé large de 12 m, en attendant les deux points de repère.
  p.plan = { ...im, scale: 12 / im.w, x: 0, y: 0, opacity: 0.6 };
  await setTab('plan'); all(true); editor.setTool('scale');
});
onFile('f-open', async (f) => { let raw: unknown; try { raw = JSON.parse(await f.text()); } catch { throw new Notice(L('Ce fichier ne contient pas de projet.', 'This file does not contain a project.')); } const q = parseProject(raw); dropModel(); p = q; undo.length = 0; $<HTMLButtonElement>('#undo').disabled = true; editor.select(null); if (nearOn || mapOn || reliefOn) p.anchor ??= anchor(); all(true); void loadSite(); });
onFile('f-model', async (f) => {
  const v = await getView();
  await v.load(f);
  const s = v.size(), m = Math.max(s.x, s.y, s.z), unit = m > 3000 ? 0.001 : m > 100 ? 0.01 : 1, up: UpAxis = /\.stl$/i.test(f.name) ? 'z' : 'y';
  if (draft) tracing(false);
  // Des pièces déjà tracées sur ce fichier indiquent les bons réglages.
  const known = p.zones.find((z) => z.model === f.name);
  model = { name: f.name, floor: 0.3, cut: 0, unit: known?.unit ?? unit, up: known?.up ?? up, height: 0, hours: null, levels: [], level: null };
  try { placeModel(); } catch (e) { dropModel(); throw e; }
  outF = null; await setTab('3d'); v.fit(); setLevel(model!.level);
});
function modelInfo() {
  const b = view?.model?.box; if (!model || !b) return;
  const size = `${fmt(b.max.x - b.min.x, 1)} × ${fmt(b.max.z - b.min.z, 1)} m`, high = `${fmt(b.max.y, 1)} m`;
  $('#model-info').textContent = L(`${model.name} : ${size} au sol, ${high} de haut.`, `${model.name}: ${size} footprint, ${high} high.`);
}
function placeModel() {
  if (!model || !view) return;
  const b = view.place(model.unit, model.up); model.height = b.max.y; model.floor = Math.min(0.3, b.max.y / 4); model.cut = Math.round(b.max.y * 100) / 100;
  dayCache.clear(); placeAround();
  $<HTMLSelectElement>('#m-unit').value = String(model.unit); $<HTMLSelectElement>('#m-up').value = model.up; inp('m-floor').value = String(Math.round(model.floor * 100) / 100); inp('m-cut').value = String(model.cut);
  modelInfo();
  model.levels = view.model!.levels();
  if (!model.levels.length) toast(L('Aucun niveau n\'a été reconnu dans ce modèle. Vérifiez l\'unité et l\'axe vertical, ou réglez « Couper à » à la main.', 'No level was recognised in this model. Check the unit and vertical axis, or set “Cut at” by hand.'));
  setLevel(model.levels.length ? 0 : null);
}
for (const id of ['m-unit', 'm-up']) $('#' + id).addEventListener('change', () => { if (!model) return; model.unit = Number($<HTMLSelectElement>('#m-unit').value); model.up = $<HTMLSelectElement>('#m-up').value as UpAxis; placeModel(); view?.fit(); setLevel(model.level); });
inp('m-floor').addEventListener('change', () => { const v = inp('m-floor').valueAsNumber; if (model && Number.isFinite(v)) { model.floor = v; heavy(); } });
inp('m-cut').addEventListener('change', () => { const v = inp('m-cut').valueAsNumber; if (model && Number.isFinite(v)) { model.cut = v; view?.cut(v < model.height - 0.005 ? v : null); } });
function dropModel() { if (!model) return; tracing(false); model = null; drawZones(); outF = null; view?.unload(); geometry(true); view?.fit(); syncForm(); }
$('#drop-model').addEventListener('click', dropModel);
inp('opacity').addEventListener('input', () => { if (p.plan) { p.plan.opacity = Number(inp('opacity').value); editor.draw(); persist(); } });
for (const [id, k, f] of [['tree-h', 'h', 1], ['tree-d', 'r', 0.5]] as const) inp(id).addEventListener('change', () => { const e = inp(id), v = e.valueAsNumber; if (Number.isFinite(v)) brush[k] = Math.min(Number(e.max), Math.max(Number(e.min), v)) * f; e.value = String(brush[k] / f); });
$('#forest').addEventListener('click', (e) => {
  const a = (e.target as HTMLElement).closest<HTMLElement>('[data-brush]')?.dataset.brush; if (!a) return;
  if (a === 'clear') { if (p.forest.length) { snapshot(); p.forest = []; geometry(true); } return; }
  brush.erase = a === 'erase'; document.querySelectorAll<HTMLElement>('[data-brush]').forEach((b) => { if (b.dataset.brush !== 'clear') b.setAttribute('aria-pressed', String(b.dataset.brush === a)); });
});
$('#rescale').addEventListener('click', () => { void setTab('plan'); editor.setTool('scale'); });
$('#drop-plan').addEventListener('click', () => { p.plan = null; if (editor.tool === 'scale') editor.setTool('select'); syncForm(); editor.draw(); persist(); });
$('#new').addEventListener('click', async () => {
  if (!p.sample && p.walls.length && (await ask({ title: L('Nouveau projet', 'New project'), text: L('Le plan actuel sera effacé. Enregistrez-le avant si vous voulez le garder.', 'The current plan will be erased. Save it first if you want to keep it.'), ok: L('Effacer et recommencer', 'Erase and start over') })) === null) return;
  dropModel(); p = { ...emptyProject(), lat: p.lat, lon: p.lon, date: p.date, minutes: p.minutes }; undo.length = 0; $<HTMLButtonElement>('#undo').disabled = true;
  editor.select(null); await setTab('plan'); all(true); editor.setTool('wall');
});
$('#save').addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(p)], { type: 'application/json' })); a.download = `plein-sud-${p.date}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); });

// ---- Langue ----
/** Réécrit tous les textes ; le projet et le modèle importé restent en place. */
function relabel() {
  translatePage(); showHours();
  document.querySelectorAll<HTMLElement>('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  if (p.sample) { p.names = sampleProject().names; roomSel = null; }
}
$('#lang').addEventListener('click', (e) => {
  const l = (e.target as HTMLElement).dataset.lang as Lang | undefined; if (!l || l === lang) return;
  stop(); setLang(l); relabel(); $('#play').textContent = $('#play-year').textContent = L('Lire', 'Play');
  if ($('#turned').textContent) showTurn();
  modelInfo(); syncForm(); geometry(true); props();
});

$<HTMLButtonElement>('#undo').disabled = true;
relabel();
setOutdoorScale(outdoor);
if (mapOn || nearOn || reliefOn) p.anchor ??= anchor();
all(true);
void loadSite();
