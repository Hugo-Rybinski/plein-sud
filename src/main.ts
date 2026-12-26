import { type Opening, type Project, emptyProject, parseProject, sampleProject, wallLength } from './model';
import { type DayMaps, type Field, PERIODS, type Room, type Scene, type Span, MARGIN, buildScene, hoursField, instantField, labelAt, luxField, outdoorHours, outdoorInstant, outdoorLight, outdoorSpans, pointSpans, roomSpans, skyField, spanHours } from './sim';
import { type DaySun, type Sun, dayPosition, daySun, isDst, minuteAt, timezone } from './sun';
import { Editor, type Selection, type Tool, fmt, isField } from './editor';
import { type Mode, PERIOD_RGB, SUN_RGB, cssRamp, paintField, paintOutdoor, scale, setOutdoorScale } from './colors';
import { Around, EMPTY_SITE, type Site, fetchSite, offset } from './near';
import { type Geo, mapPatch, moved, onTile, onTileFailure, resetTiles } from './osm';
import type { View3D, UpAxis } from './view3d';
import type { Level } from './modelsim';

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as unknown as T;
const inp = (id: string) => $<HTMLInputElement>('#' + id);
const KEY = 'plein-sud';
const hm = (m: number) => `${Math.floor(m / 60) % 24} h ${String(Math.round(m) % 60).padStart(2, '0')}`;
const dur = (h: number) => { const m = Math.round(h * 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''}`; };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

let p: Project = load();
let scene: Scene | null = null, day: DaySun, path: Sun[] = [], now: Sun;
let mode: Mode = 'instant', tab: 'plan' | '3d' = 'plan', roomSel: string | null = null;
let grid = false, turned = 0, outdoor = true, mapOn = localStorage.getItem('plein-sud-carte') === '1';
const brush = { r: 3, h: 12, erase: false };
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
      if (!warned) { warned = true; toast("L'image du plan est trop lourde pour être gardée par le navigateur. Utilisez Enregistrer pour ne rien perdre."); }
    }
  }, 400);
}
let toastT = 0;
function toast(t: string) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toastT); toastT = window.setTimeout(() => (e.hidden = true), 6000); }
function ask(o: { title: string; text: string; ok: string; no?: string; label?: string; value?: string }): Promise<string | null> {
  const d = $<HTMLDialogElement>('#dlg');
  $('#dlg-t').textContent = o.title; $('#dlg-p').textContent = o.text; $('#dlg-ok').textContent = o.ok; $('#dlg-no').textContent = o.no ?? 'Annuler';
  $('#dlg-l').hidden = !o.label; $('#dlg-l span').textContent = o.label ?? ''; inp('dlg-i').value = o.value ?? '';
  d.returnValue = 'cancel'; d.showModal(); if (o.label) inp('dlg-i').select(); else $('#dlg-ok').focus();
  return new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok' ? inp('dlg-i').value : null), { once: true }));
}
// Entrée doit valider, et non déclencher le premier bouton (Annuler).
inp('dlg-i').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#dlg-ok').click(); } });

const editor = new Editor($<HTMLCanvasElement>('#plan'), {
  project: () => p, scene: () => scene, overlay: () => (model ? null : overlay), sun: () => ({ now, path }), northGrid: () => grid, outer: () => (model ? null : outer), map: () => (mapOn && !model ? { geo: p, at: anchor() } : null), moveMap,
  near: () => { if (!around?.solids.length || model) return null; const [dx, dy] = offset(p, aroundAt); return { solids: around.solids, at: anchor(), dx, dy }; },
  brush: () => brush,
  begin: snapshot,
  edited: (final) => { p.sample = false; geometry(final); if (final) props(); },
  selected: (s) => props(s), toolChanged: hint,
  scaled: async (len, a) => {
    if (!p.plan) return;
    const v = await ask({ title: "Régler l'échelle", text: 'Quelle est la distance réelle entre ces deux points ?', label: 'Distance en mètres', ok: 'Valider' });
    const real = Number(v?.replace(',', '.'));
    if (v === null) return;
    if (!(real > 0.05 && real < 1000)) { toast('Indiquez une distance en mètres, par exemple 4,20.'); return; }
    snapshot();
    const k = real / len;
    p.plan.scale *= k; p.plan.x = a.x + (p.plan.x - a.x) * k; p.plan.y = a.y + (p.plan.y - a.y) * k;
    for (const w of p.walls) { w.ax = a.x + (w.ax - a.x) * k; w.bx = a.x + (w.bx - a.x) * k; w.ay = a.y + (w.ay - a.y) * k; w.by = a.y + (w.by - a.y) * k; }
    for (const o of p.openings) { o.pos *= k; o.width *= k; }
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
      return mode === 'lux' ? `${lux(f.data[c])} lux dehors` : mode === 'instant' ? (f.data[c] ? 'Dehors, au soleil' : "Dehors, à l'ombre") : outdoorSpans(scene, day, x, y).map((s) => `${hm(s.from)} à ${hm(s.to)}`).join(', ') || 'Jamais au soleil';
    }
    if (!overlay) return null;
    const f = overlay.field, i = Math.floor((x - f.x0) / f.res), j = Math.floor((y - f.y0) / f.res), c = j * f.nx + i;
    if (i < 0 || j < 0 || i >= f.nx || j >= f.ny || !f.mask[c]) return null;
    const v = f.data[c];
    return mode === 'instant' ? (v > 0 ? 'Au soleil' : "À l'ombre") : mode === 'lux' ? `${lux(v)} lux` : pointSpans(scene, day, x, y).map((s) => `${hm(s.from)} à ${hm(s.to)}`).join(', ') || 'Jamais au soleil';
  },
});
const lux = (v: number) => fmt(v < 100 ? Math.round(v) : v < 1000 ? Math.round(v / 10) * 10 : Math.round(v / 100) * 100);

function snapshot() { undo.push(JSON.stringify({ ...p, plan: p.plan ? { ...p.plan, src: '' } : null })); if (undo.length > 60) undo.shift(); $<HTMLButtonElement>('#undo').disabled = false; }
function doUndo() {
  const s = undo.pop(); if (!s) return;
  const q = JSON.parse(s) as Project, src = p.plan?.src;
  // Les réglages de lieu et d'heure ne font pas partie de l'historique du dessin.
  p.walls = q.walls; p.openings = q.openings; p.names = q.names; p.forest = q.forest;
  if (q.plan && src && p.plan) p.plan = { ...q.plan, src, opacity: p.plan.opacity };
  $<HTMLButtonElement>('#undo').disabled = !undo.length;
  editor.select(null); geometry(true);
}

// ---- Chaîne de calcul ----
const byDay = () => mode === 'hours' || mode === 'moments';
let heavyT = 0;
function geometry(final: boolean) {
  if (final) placeAround();
  scene = buildScene(p, model ? null : around);
  hoursF = skyF = outF = null; year = null; spans = [];
  if (final) { heavy(); view?.build(p, scene); }
  time(); hint(); persist();
}
function heavy() {
  clearTimeout(heavyT);
  heavyT = window.setTimeout(() => {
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
    if (byDay()) f = model.hours?.[mode as keyof DayMaps] ?? null;
    else if (mode === 'instant') f = m.instant(y, now, p.north);
    else f = m.lux(y + 0.8, now, p.north, p.sky, p.reflect);
    if (f) overlay = { canvas: paintField(f, mode), field: f, y };
  } else if (scene?.rooms.length) {
    let f: Field | null = null;
    if (mode === 'instant') f = instantField(scene, now);
    else if (byDay()) f = hoursF?.[mode as keyof DayMaps] ?? null;
    if (skyF) { const l = luxField(scene, skyF, now, p.sky); roomLux = l.rooms; if (mode === 'lux') f = l.field; }
    if (f) overlay = { canvas: paintField(f, mode), field: f, y: 0 };
  }
  outer = null;
  if (outdoor && (model ? view?.model : scene?.rooms.length)) {
    const m = model ? view!.model! : null;
    const f = byDay() ? outF?.[mode as keyof DayMaps] ?? null
      : mode === 'lux' ? (m ? m.outLight(now, p.north, p.sky) : outdoorLight(scene!, now, p.sky))
        : now.alt <= 0 || m ? null : outdoorInstant(scene!, now);
    if (f) outer = { canvas: paintOutdoor(f, mode), field: f };
  }
  $('#clock').textContent = hm(p.minutes); inp('minutes').value = String(p.minutes); inp('minutes').setAttribute('aria-valuetext', hm(p.minutes));
  const deg = (now.az * 180) / Math.PI;
  $('#sunpos').textContent = around?.hidden(now) ? 'Soleil caché par le relief' : now.alt > 0 ? `Soleil ${['au nord', 'au nord-est', "à l'est", 'au sud-est', 'au sud', 'au sud-ouest', "à l'ouest", 'au nord-ouest'][Math.round(deg / 45) % 8]}, ${fmt((now.alt * 180) / Math.PI)}°` : 'Soleil couché';
  document.querySelectorAll<HTMLElement>('#daytrack .pin').forEach((e) => (e.style.left = `${(p.minutes / 1439) * 100}%`));
  document.querySelectorAll<HTMLElement>('[data-min]').forEach((e) => e.setAttribute('aria-pressed', String(Number(e.dataset.min) === p.minutes)));
  document.querySelectorAll<HTMLElement>('.bar em').forEach((e) => (e.style.left = `${pct(p.minutes)}%`));
  document.querySelectorAll<HTMLElement>('[data-lux]').forEach((e) => { const v = roomLux[Number(e.dataset.lux)]; e.textContent = mode === 'lux' && v !== undefined ? `${lux(v)} lux en moyenne à ${hm(p.minutes)}` : e.dataset.txt!; });
  editor.draw();
  if (view && tab === '3d') view.update(p, now, path, overlay, mode !== 'instant', grid ? (model ? model.floor : 0) : null, outer, !!around?.hidden(now));
}
const range = () => (day.always === 'night' ? [0, 1440] : day.rise !== null && day.set !== null && day.set > day.rise ? [Math.floor(day.rise / 60) * 60, Math.ceil(day.set / 60) * 60] : [0, 1440]);
const pct = (m: number) => { const [a, b] = range(); return Math.max(-1, Math.min(101, ((m - a) / (b - a)) * 100)); };

// ---- Résultats ----
function results() {
  const el = $('#results');
  if (model) { modelResults(el); return; }
  if (!scene?.rooms.length) { el.innerHTML = '<h2>Pièces</h2><p class="note">Les pièces apparaissent dès que les murs forment un contour fermé.</p>'; return; }
  if (!spans.length) return;
  const rooms = scene.rooms.map((r, i) => ({ r, i, h: spanHours(spans[i]) })).sort((a, b) => b.h - a.h);
  const cur = rooms.find((v) => v.r.name === roomSel) ?? rooms[0];
  const [a, b] = range(), top = rooms[0];
  const d = new Date(p.date + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  const lead = day.always === 'night' ? `Le soleil ne se lève pas le ${d} à cet endroit.` : top.h ? `Le ${d}, la pièce la plus ensoleillée est « ${esc(top.r.name)} », avec ${dur(top.h)} de soleil direct.` : `Le ${d}, le soleil n'entre directement dans aucune pièce.`;
  const spanTxt = (s: Span[]) => (s.length ? s.map((v) => `${hm(v.from)} à ${hm(v.to)}`).join(', ') : 'Pas de soleil direct');
  el.innerHTML = `<h2>Soleil direct par pièce</h2><p class="lead">${lead}</p>
    <div class="axis"><span>${a / 60} h</span><span>${((a + b) / 2) % 60 ? hm((a + b) / 2) : `${(a + b) / 120} h`}</span><span>${b / 60} h</span></div>
    ${rooms.map(({ r, i, h }) => `<div class="room${r === cur.r ? ' on' : ''}" data-room="${i}"><div class="top"><input value="${esc(r.name)}" maxlength="60" aria-label="Nom de la pièce" /><b>${h ? dur(h) : '0 h'}</b></div>
      <div class="bar">${spans[i].map((s) => `<span style="left:${pct(s.from)}%;width:${pct(s.to) - pct(s.from)}%" title="${hm(s.from)} à ${hm(s.to)}"></span>`).join('')}<em style="left:${pct(p.minutes)}%"></em></div>
      <small data-lux="${i}" data-txt="${spanTxt(spans[i])}">${spanTxt(spans[i])}</small></div>`).join('')}
    ${year ? yearChart(cur.r, year.map((m) => m[cur.i])) : ''}
    <p class="note" style="margin-top:14px">Durées calculées par temps dégagé, sans compter les nuages. Une fenêtre compte dès que le soleil en traverse 10 %.</p>`;
  el.querySelectorAll<HTMLElement>('.room').forEach((e) => {
    const r = scene!.rooms[Number(e.dataset.room)], i = e.querySelector('input')!;
    e.addEventListener('click', (ev) => { if (roomSel === r.name || ev.target === i) return; roomSel = r.name; results(); time(); });
    i.addEventListener('focus', () => { if (cur.r !== r) { roomSel = r.name; } });
    i.addEventListener('change', () => { rename(r, i.value.trim()); });
  });
  el.querySelectorAll<HTMLElement>('[data-month]').forEach((e) => e.addEventListener('click', () => setDate(`${p.date.slice(0, 4)}-${e.dataset.month}-21`)));
  time();
}
function yearChart(r: Room, v: number[]) {
  const max = Math.max(1, ...v), cur = Number(p.date.slice(5, 7)) - 1;
  return `<h2 class="sub">${esc(r.name)} au fil de l'année</h2><p class="note" style="margin:0">Heures de soleil direct par jour, le 21 de chaque mois</p><div class="year">${v.map((h, m) => `<button data-month="${String(m + 1).padStart(2, '0')}" class="${m === cur ? 'cur' : ''}" title="21 ${MONTHS[m]} : ${dur(h)}" aria-label="21 ${MONTHS[m]}, ${dur(h)}. Afficher cette date">${fmt(h, h % 1 && h < 10 ? 1 : 0)}<i style="height:${(h / max) * 78}px"></i>${MONTHS[m][0].toUpperCase()}</button>`).join('')}</div>`;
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
  if (mode === 'instant') return m.instant(y, now, p.north);
  if (mode === 'lux') return m.lux(y + 0.8, now, p.north, p.sky, p.reflect);
  return levelDay(y, drafting ? 60 : 20)[mode];
}
function levelStats(f: Field): string {
  let n = 0, sum = 0, lit = 0, max = 0; const parts = PERIODS.map(() => 0);
  for (let c = 0; c < f.data.length; c++) if (f.mask[c]) { const v = f.data[c]; n++; sum += v; if (v > 0) lit++; max = Math.max(max, v); if (mode === 'moments' && v) parts[v - 1]++; }
  if (!n) return '<p>Aucune zone couverte à cette hauteur. Vérifiez que le modèle a un toit, et ajustez « Sol analysé à ».</p>';
  const pc = (k: number) => (k && k / n < 0.01 ? 'moins de 1 %' : `${fmt((k / n) * 100)} %`), w = (k: number) => `${(k / n) * 100}%`;
  const bar = (inner: string) => `<div class="bar cover">${inner}</div>`, area = `<small>${fmt(n * f.res * f.res)} m² de sol</small>`;
  if (mode === 'moments') return `${bar(parts.map((k, i) => `<span style="width:${w(k)};background:rgb(${PERIOD_RGB[i]})"></span>`).join(''))}<ul>${PERIODS.map((t, i) => `<li><i style="background:rgb(${PERIOD_RGB[i]})"></i>${t}<b>${pc(parts[i])}</b></li>`).join('')}<li><i class="none"></i>Jamais au soleil<b>${pc(n - lit)}</b></li></ul>${area}`;
  if (mode === 'lux') return `<p><strong>${lux(sum / n)} lux</strong> en moyenne à ${hm(p.minutes)}</p>${area}`;
  const cover = bar(`<span style="width:${w(lit)}"></span>`);
  if (mode === 'instant') return `<p><strong>${pc(lit)}</strong> du sol au soleil à ${hm(p.minutes)}</p>${cover}${area}`;
  return `<p><strong>${pc(lit)}</strong> du sol touché dans la journée</p>${cover}<p>${dur(sum / n)} en moyenne, ${dur(day.rise !== null && day.set !== null && day.set > day.rise ? Math.min(max, (day.set - day.rise) / 60) : max)} au plus</p>${area}`;
}
function modelResults(el: HTMLElement) {
  if (!model || !view?.model) return;
  const m = model, focus = (document.activeElement as HTMLElement | null)?.dataset.card;
  const cards = m.levels.map((l, i) => {
    const on = m.level === i;
    return `<div class="level${on ? ' on' : ''}"><button data-card="${i}" aria-pressed="${on}"><span>Niveau ${i + 1}</span><em>${on ? 'Affiché' : 'Afficher'}</em></button>${levelStats(levelField(on ? m.floor : levelFloor(l)))}</div>`;
  }).join('');
  el.innerHTML = `<h2>${m.levels.length > 1 ? 'Comparer les niveaux' : 'Modèle importé'}</h2>${cards || levelStats(levelField(m.floor))}<p class="note">Seules les zones sous un toit sont comptées. Les matériaux transparents sont traités comme du vitrage.</p>`;
  if (focus) el.querySelector<HTMLElement>(`[data-card="${focus}"]`)?.focus();
}
const levelFloor = (l: Level) => l.floor + 0.02;
$('#results').addEventListener('click', (e) => { const c = (e.target as HTMLElement).closest<HTMLElement>('[data-card]'); if (c) setLevel(Number(c.dataset.card)); });

// ---- Panneaux ----
function props(s: Selection = editor.sel) {
  const el = $('#props'); el.hidden = !s; if (!s) { el.innerHTML = ''; return; }
  const field = (id: string, label: string, v: number, min: number, max: number, step = 0.05) => `<label>${label}<input type="number" id="pp-${id}" value="${Math.round(v * 100) / 100}" min="${min}" max="${max}" step="${step}" /></label>`;
  const bind = (id: string, set: (v: number) => void) => { const e = inp('pp-' + id); e.addEventListener('change', () => { const v = e.valueAsNumber; if (!Number.isFinite(v)) { props(); return; } snapshot(); set(Math.min(Number(e.max), Math.max(Number(e.min), v))); p.sample = false; geometry(true); props(); }); };
  if (s.type === 'wall') {
    const w = p.walls.find((v) => v.id === s.id); if (!w) return;
    el.innerHTML = `<h2>${w.kind === 'wall' ? 'Mur' : w.kind === 'partition' ? 'Cloison' : 'Obstacle extérieur'}, ${fmt(wallLength(w), 2)} m</h2>
      ${w.kind === 'obstacle' ? `<div class="grid2">${field('h', 'Hauteur (m)', w.height ?? 6, 0.1, 300, 0.5)}</div><p class="note">Immeuble voisin, haie, mur : tout ce qui fait de l'ombre. Hauteur mesurée depuis la rue.</p>` : '<p class="note">Tirez une extrémité pour déplacer le mur.</p>'}
      <button class="small danger" id="pp-del">Supprimer</button>`;
    if (w.kind === 'obstacle') bind('h', (v) => (w.height = v));
  } else {
    const o = p.openings.find((v) => v.id === s.id); if (!o) return;
    const w = p.walls.find((v) => v.id === o.wall)!, win = o.type === 'window';
    el.innerHTML = `<h2>${win ? 'Fenêtre' : 'Porte'}</h2><div class="grid2">${field('w', 'Largeur (m)', o.width, 0.1, Math.max(0.1, wallLength(w)))}${field('ht', 'Hauteur (m)', o.height, 0.05, p.ceiling)}${field('s', 'Allège (m)', o.sill, 0, p.ceiling)}${win ? field('ov', 'Avancée au-dessus (m)', o.overhang, 0, 20) : ''}</div>
      ${win ? `<label class="full">Lumière transmise<select id="pp-tr">${[[0.8, 'Simple vitrage, 80 %'], [0.7, 'Double vitrage, 70 %'], [0.55, 'Triple vitrage, 55 %'], [0.25, 'Voilage ou vitre opale, 25 %'], [0, 'Volets fermés']].map(([v, t]) => `<option value="${v}" ${Math.abs(o.trans - Number(v)) < 0.03 ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <div class="row" style="margin-bottom:10px"><button class="small" id="pp-bay">Passer en baie vitrée</button></div>` : `<label class="check"><input type="checkbox" id="pp-open" ${o.trans > 0 ? 'checked' : ''} />Ouverte ou vitrée</label>`}
      <button class="small danger" id="pp-del">Supprimer</button>`;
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
  $('#forest').hidden = t !== 'forest' || tab !== 'plan';
  const chain = 'Cliquez pour poser les angles. Échap ou double-clic pour terminer.';
  const T: Record<Tool, string> = {
    select: !scene?.rooms.length ? (p.walls.length ? "Les murs ne forment pas encore un contour fermé : continuez avec l'outil Mur." : "Tracez les murs extérieurs avec l'outil Mur, ou importez un plan.") : p.sample ? 'Maison exemple. Importez votre plan ou modifiez celle-ci.' : '',
    wall: chain, partition: chain, window: 'Cliquez sur un mur pour y poser une fenêtre.', door: 'Cliquez sur un mur pour y poser une porte.',
    obstacle: "Cliquez deux points pour tracer ce qui fait de l'ombre dehors : immeuble, haie, mur.",
    forest: '',
    map: 'Glissez la carte pour amener votre maison sous le plan. Molette pour zoomer, « Tourner la maison » pour aligner.',
    scale: 'Cliquez deux points dont vous connaissez la distance réelle, par exemple les deux bouts d\'une cote.',
  };
  $('#hint').textContent = tab === 'plan' ? T[t] : '';
}
function syncForm() {
  inp('gps').value = `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`; inp('date').value = p.date;
  $<HTMLSelectElement>('#sky').value = p.sky; $<HTMLSelectElement>('#reflect').value = String([0.3, 0.5, 0.65].reduce((a, b) => (Math.abs(b - p.reflect) < Math.abs(a - p.reflect) ? b : a)));
  for (const k of ['ceiling', 'thickness', 'elevation'] as const) inp(k).value = String(p[k]);
  $('#gps-note').textContent = `Heure locale : ${timezone(p.lat, p.lon).replace(/_/g, ' ')}${isDst(p.date, timezone(p.lat, p.lon)) ? ", heure d'été" : ''}`;
  const n = ((p.north % 360) + 360) % 360; inp('north').value = String(Math.round(n)); $('#needle').setAttribute('transform', `rotate(${n})`); $('#dial').setAttribute('aria-valuenow', String(Math.round(n)));
  $('#plan-box').hidden = !p.plan; if (p.plan) inp('opacity').value = String(p.plan.opacity);
  $('#model-box').hidden = !model; $('#tools').hidden = tab !== 'plan'; $('#zoom').hidden = false;
  levelBar();
  $('#osm').hidden = !mapOn && !nearOn; $('#near').setAttribute('aria-pressed', String(nearOn)); nearNote(); $('#map').setAttribute('aria-pressed', String(mapOn)); $('[data-tool=map]').hidden = !mapOn;
  const y = p.date.slice(0, 4), S = p.lat >= 0 ? ['Printemps', 'Été', 'Automne', 'Hiver'] : ['Automne', 'Hiver', 'Printemps', 'Été'], n365 = yearDays();
  inp('doy').max = String(n365); inp('doy').value = String(doy());
  const label = new Date(p.date + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  $('#daylabel').textContent = label; inp('doy').setAttribute('aria-valuetext', label);
  $('#seasons').innerHTML = ['03-20', '06-21', '09-22', '12-21'].map((d, i) => `<button data-d="${y}-${d}" style="left:${((doy(`${y}-${d}`) - 1) / (n365 - 1)) * 100}%" class="tick" title="${i % 2 ? 'Solstice' : 'Équinoxe'}" aria-pressed="${p.date === `${y}-${d}`}">${S[i]}<b>${Number(d.slice(3))} ${['mars', 'juin', 'sept.', 'déc.'][i]}</b></button>`).join('');
  const len = day.always === 'day' ? 1440 : day.always === 'night' ? 0 : day.rise !== null && day.set !== null ? (day.set - day.rise + 1440) % 1440 : null;
  $('#daylen').textContent = day.always === 'day' ? 'Jour permanent' : day.always === 'night' ? 'Nuit permanente' : len === null ? '' : `${dur(len / 60)} de jour`;
  // Le jour peut enjamber minuit : la bande claire n'est tracée que dans le cas courant.
  const wrap = day.rise !== null && day.set !== null && day.set < day.rise;
  inp('minutes').style.setProperty('--a', String(day.always === 'night' ? 1 : day.always || wrap ? 0 : (day.rise ?? 0) / 1439));
  inp('minutes').style.setProperty('--b', String(day.always || wrap ? 1 : (day.set ?? 1439) / 1439));
  const mk = (m: number | null, t: string, c: string) => (m === null ? '' : `<button data-min="${m}" class="tick ${c}" style="left:${(m / 1439) * 100}%" aria-pressed="${m === p.minutes}">${t}<b>${hm(m)}</b></button>`);
  $('#marks').classList.toggle('tight', len !== null && len < 330);
  $('#marks').innerHTML = '<i class="pin"></i>' + mk(day.rise, 'Lever', 'rise') + (day.always === 'night' ? '' : mk(day.noon, 'Zénith', 'noon')) + mk(day.set, 'Coucher', 'set');
  showHold();
  document.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
  $('#mode-note').textContent = { instant: "Les taches de soleil au sol à l'heure choisie. Quand le soleil est bas, il touche surtout les murs : regardez la vue 3D.", hours: 'Le nombre d\'heures de soleil direct reçues par le sol dans la journée. Survolez le plan pour lire les horaires.', moments: 'Le moment qui apporte le plus de soleil à chaque endroit du sol. Plus la couleur est soutenue, plus il y reste longtemps.', lux: "L'éclairement estimé à 80 cm du sol : soleil, ciel et reflets sur les parois. Un bureau confortable demande environ 500 lux." }[mode];
  $('#legend').innerHTML = mode === 'instant' ? `<div style="justify-content:start;gap:8px;align-items:center"><i style="width:22px;height:14px;margin:0;background:rgb(${SUN_RGB})"></i>Soleil direct</div>${outdoor && !model ? '<div class="key"><i style="background:rgb(38 54 92 / .45)"></i>Ombre dehors</div>' : ''}`
    : mode === 'moments' ? PERIODS.map((t, i) => { const a = hm((day.noon + 1320) % 1440), b = hm((day.noon + 120) % 1440); return `<div class="key"><i style="background:rgb(${PERIOD_RGB[i]})"></i>${t}, ${[`avant ${a}`, `${a} à ${b}`, `après ${b}`][i]}</div>`; }).join('')
    : mode === 'hours' ? `Soleil direct dans la journée<i style="background:${cssRamp}"></i><div><span>0 h</span><span>${scale.hours / 2} h</span><span>${scale.hours} h et plus</span></div>`
      : `Éclairement (lux)<i style="background:${cssRamp}"></i><div><span>30</span><span>${lux(Math.sqrt(30 * scale.lux))}</span><span>${fmt(scale.lux)} et plus</span></div>`;
}
function turnHouse(d: number) {
  // Tourner la maison vers la droite revient à faire tourner le nord du plan vers la gauche.
  turned += d; setNorth(p.north - d, true); if (tab === '3d') view?.turn(-d);
  $('#turned').textContent = turned ? `${turned > 0 ? '+' : '−'}${Math.abs(turned)}° depuis le départ` : 'Position de départ';
}
$('#turn').addEventListener('click', (e) => { const d = Number((e.target as HTMLElement).dataset.turn); if (d) turnHouse(d); });
// ---- Voisins et relief ----
const SITE = 'plein-sud-alentours';
let aroundAt: Geo = { lat: 0, lon: 0 }, siteAsk = 0, nearState = '';
/** Remet les alentours en place quand la maison, son orientation ou sa position ont changé. */
function placeAround() {
  let next: Around | null = around, key = '';
  const land = nearOn && site ? site : p.forest.length ? EMPTY_SITE : null;
  if (land) {
    const foot: [number, number][] = [], b = model && view?.model ? view.model.box : null;
    if (b) { for (let i = 0; i < 14; i++) for (let j = 0; j < 14; j++) foot.push([b.min.x + ((i + 0.5) / 14) * (b.max.x - b.min.x), b.min.z + ((j + 0.5) / 14) * (b.max.z - b.min.z)]); }
    else for (const q of buildScene(p)?.rooms ?? []) for (let i = 0; i < q.samples.length; i += 4) foot.push([q.samples[i], q.samples[i + 1]]);
    const o = anchor(), at = b ? { x: 0, y: 0 } : o, trees = b ? p.forest.map((g) => ({ ...g, x: g.x - o.x, y: g.y - o.y })) : p.forest, frame = { ...at, north: p.north, ground: b ? 0 : -p.elevation, foot, trees };
    key = JSON.stringify([p.lat, p.lon, land.lat, land.lon, land.buildings.length, land.altitude, frame]);
    if (key !== aroundKey) { next = new Around(land, p, frame, MARGIN); aroundAt = { lat: p.lat, lon: p.lon }; }
  } else next = null;
  if (key === aroundKey) { if (view?.model) view.model.around = model ? around : null; return; }
  aroundKey = key; around = next; year = null;
  if (view?.model) view.model.around = model ? around : null;
  drawNear(); nearNote();
}
function drawNear() { const a = model ? { x: 0, y: 0 } : anchor(); view?.setNear(around?.solids ?? null, a.x, a.y, p.north); const o = anchor(); view?.setTrees(p.forest, a.x - o.x, a.y - o.y); }
/** Dit ce qui a été trouvé, et surtout ce que cela change. */
function nearNote() {
  const el = $('#near-note'); $('#near-box').hidden = !nearOn;
  if (!around || !site) { el.textContent = nearState; return; }
  const n = around.solids.length, g = around.solids.filter((v) => v.guess).length, hz = around.site.horizon, top = hz.length ? Math.max(...hz) : 0, lost = around.lostMinutes(day), out = [];
  if (n) out.push(`${n} bâtiments à moins de 200 m.${g ? ` ${g} n'ont pas de hauteur dans OpenStreetMap : ils comptent pour ${fmt(around.site.typical)} m.` : ''}`);
  if (hz.length) out.push(`Altitude ${fmt(around.site.altitude ?? 0)} m. L'horizon monte jusqu'à ${fmt((top * 180) / Math.PI, 1)}° ${['au nord', 'au nord-est', "à l'est", 'au sud-est', 'au sud', 'au sud-ouest', "à l'ouest", 'au nord-ouest'][Math.round((hz.indexOf(top) * 2) / 45) % 8]} : à cette date, le relief retire ${lost ? `${lost} min` : 'moins de 2 min'} de soleil.`);
  el.textContent = [...out, nearState].filter(Boolean).join(' ');
}
async function loadSite() {
  if (!nearOn) return;
  if (!site) { try { site = JSON.parse(localStorage.getItem(SITE) ?? 'null') as Site | null; } catch { site = null; } }
  // Un petit ajustement de position ne justifie pas un nouveau téléchargement.
  if (site && Math.hypot(...offset(site, p)) < 40) { geometry(true); return; }
  const id = ++siteAsk; site = null; nearState = 'Recherche des bâtiments et du relief…'; geometry(true); nearNote();
  try {
    const got = await fetchSite({ lat: p.lat, lon: p.lon });
    if (id !== siteAsk || !nearOn) return;
    site = got.site; nearState = got.missing.length ? `Non reçu : ${got.missing.join(' et ')}. Désactivez puis réactivez pour réessayer.` : '';
    // Une réponse incomplète n'est pas gardée, pour être redemandée la prochaine fois.
    if (!got.missing.length) try { localStorage.setItem(SITE, JSON.stringify(site)); } catch { /* stockage plein : on retéléchargera */ }
  } catch { if (id !== siteAsk) return; nearState = "Les bâtiments et le relief n'ont pas pu être chargés. Vérifiez la connexion, puis réactivez."; }
  geometry(true); nearNote();
}
$('#near').addEventListener('click', () => {
  nearOn = !nearOn; localStorage.setItem('plein-sud-voisins', nearOn ? '1' : '0'); siteAsk++; nearState = '';
  if (nearOn) { p.anchor ??= anchor(); persist(); if (site && !(site.buildings.length && site.horizon.length)) site = null; syncForm(); void loadSite(); } else { syncForm(); geometry(true); }
});
/** Point du plan placé aux coordonnées GPS. */
function anchor() {
  if (p.anchor) return p.anchor;
  const w = p.walls.filter((v) => v.kind !== 'obstacle');
  if (!w.length) return p.plan ? { x: p.plan.x + (p.plan.w * p.plan.scale) / 2, y: p.plan.y + (p.plan.h * p.plan.scale) / 2 } : { x: 0, y: 0 };
  const xs = w.flatMap((v) => [v.ax, v.bx]), ys = w.flatMap((v) => [v.ay, v.by]);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}
const patch = document.createElement('canvas'); patch.width = patch.height = 2048;
let patchT = 0;
/** Redessine le sol de la vue 3D ; regroupe les tuiles qui arrivent en rafale. */
function groundMap() {
  if (!view) return;
  if (!mapOn) { view.setMap(null); return; }
  clearTimeout(patchT);
  patchT = window.setTimeout(() => { if (!view || !mapOn || tab !== '3d') return; const a = model ? { x: 0, y: 0 } : anchor(); mapPatch(patch, p as Geo, 120); view.setMap(patch, 120, a.x, a.y, p.north); }, 60);
}
onTile(() => { if (!mapOn) return; if (tab === '3d') groundMap(); else editor.draw(); });
onTileFailure(() => toast("La carte OpenStreetMap ne répond pas. Vérifiez la connexion, puis réactivez la carte."));
function setMapOn(on: boolean) {
  mapOn = on; localStorage.setItem('plein-sud-carte', on ? '1' : '0');
  // Fige le point d'attache, pour que la carte ne glisse pas quand on modifie les murs.
  if (on) { resetTiles(); p.anchor ??= anchor(); persist(); } else if (editor.tool === 'map') editor.setTool('select');
  syncForm(); groundMap();
  if (!on && tab === 'plan') editor.fit(); else time();
}
function moveMap(east: number, north: number, final: boolean) {
  if (final) { setPlace(p.lat, p.lon); return; }
  Object.assign(p, moved(p, east, north)); inp('gps').value = `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`; editor.draw();
}
$('#map').addEventListener('click', () => { setMapOn(!mapOn); if (mapOn && tab === 'plan') { editor.setTool('map'); editor.zoomAt(0.3); } });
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
  el.innerHTML = model ? (model.levels.length ? b('all', 'Avec le toit', model.level === null) + model.levels.map((_, i) => b(String(i), model!.levels.length > 1 ? `Niveau ${i + 1}` : 'Sans plafond', model!.level === i)).join('') : '')
    : scene?.rooms.length ? b('on', 'Avec plafond', roofOn) + b('off', 'Sans plafond', !roofOn) : '';
}
function setLevel(i: number | null) {
  if (!model || !view) return;
  model.level = i;
  const l = i === null ? null : model.levels[i];
  if (l) { model.floor = levelFloor(l); model.cut = l.ceiling - 0.03; } else model.cut = model.height;
  inp('m-floor').value = String(Math.round(model.floor * 100) / 100); inp('m-cut').value = String(Math.round(model.cut * 100) / 100);
  view.cut(l ? model.cut : null); view.focus(l ? (l.floor + l.ceiling) / 2 : model.height / 2);
  levelBar(); heavy();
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
$('#seasons').addEventListener('click', (e) => { const d = (e.target as HTMLElement).closest<HTMLElement>('[data-d]')?.dataset.d; if (d) setDate(d); });
inp('date').addEventListener('change', () => (/^[12]\d{3}-\d\d-\d\d$/.test(inp('date').value) ? setDate(inp('date').value) : (inp('date').value = p.date)));
inp('gps').addEventListener('change', () => {
  const m = inp('gps').value.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*°?\s*([NSns])?\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)\s*°?\s*([EOWeow])?$/);
  let la = m ? Number(m[1].replace(',', '.')) : NaN, lo = m ? Number(m[3].replace(',', '.')) : NaN;
  if (m?.[2] && /s/i.test(m[2])) la = -la; if (m?.[4] && /[ow]/i.test(m[4])) lo = -lo;
  const ok = Math.abs(la) <= 90 && Math.abs(lo) <= 180;
  inp('gps').setAttribute('aria-invalid', String(!ok));
  if (!ok) { $('#gps-note').textContent = 'Écrivez la latitude puis la longitude, par exemple 48.8566, 2.3522.'; return; }
  setPlace(la, lo);
});
function setPlace(la: number, lo: number) { p.lat = la; p.lon = lo; year = null; groundMap(); inp('gps').setAttribute('aria-invalid', 'false'); setDate(p.date); void loadSite(); }
$('#locate').addEventListener('click', () => {
  if (!navigator.geolocation) { toast('Ce navigateur ne donne pas la position. Saisissez les coordonnées.'); return; }
  navigator.geolocation.getCurrentPosition((g) => setPlace(g.coords.latitude, g.coords.longitude), () => toast("La position n'a pas pu être lue. Autorisez la localisation ou saisissez les coordonnées."), { timeout: 10000 });
});
$('#sky').addEventListener('change', (e) => { p.sky = (e.target as HTMLSelectElement).value as Project['sky']; persist(); time(); if (model) results(); });
$('#reflect').addEventListener('change', (e) => { p.reflect = Number((e.target as HTMLSelectElement).value); persist(); geometry(true); });
for (const k of ['ceiling', 'thickness', 'elevation'] as const) inp(k).addEventListener('change', () => { const e = inp(k), v = e.valueAsNumber; if (Number.isFinite(v)) p[k] = Math.min(Number(e.max), Math.max(Number(e.min), v)); e.value = String(p[k]); geometry(true); });
function setNorth(v: number, final: boolean) { p.north = ((Math.round(v) % 360) + 360) % 360; syncForm(); geometry(final); groundMap(); }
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
  $('#daytrack').dataset.hold = p.hold; b.textContent = sun ? 'Suit le soleil' : 'Heure fixe';
  b.title = `Quand la date change, ${sun ? "l'heure garde sa place entre lever, zénith et coucher" : "l'heure ne change pas"}. Cliquez pour inverser.`;
}
function setHold(h: Project['hold']) { if (p.hold === h) return; p.hold = h; keepPlace(); persist(); showHold(); }
$('#hours').innerHTML = '<i class="pin"></i>' + [0, 3, 6, 9, 12, 15, 18, 21].map((h) => `<span class="tick" style="left:${((h * 60) / 1439) * 100}%">${h} h</span>`).join('');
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
function setMinutes(m: number) { stop(); p.minutes = m; keepPlace(); persist(); time(); if (model && !byDay()) results(); }
inp('minutes').addEventListener('input', () => setMinutes(Number(inp('minutes').value)));
$('#marks').addEventListener('click', (e) => { const m = (e.target as HTMLElement).closest<HTMLElement>('[data-min]')?.dataset.min; if (m) { setHold('sun'); setMinutes(Number(m)); } });
let playing = 0, playingYear = false;
function stop() { if (!playing) return; cancelAnimationFrame(playing); playing = 0; $('#play').textContent = $('#play-year').textContent = 'Lire'; if (!playingYear) keepPlace(); persist(); if (playingYear) heavy(); else if (model) results(); playingYear = false; }
$('#play').addEventListener('click', () => {
  const was = playing && !playingYear; stop(); if (was) return;
  const a = day.rise ?? 0, b = day.set !== null && day.set > a ? day.set : 1435;
  if (p.minutes < a || p.minutes >= b - 5) p.minutes = a;
  let last = performance.now(), acc = p.minutes;
  $('#play').textContent = 'Pause';
  const tick = (t: number) => { acc += Math.min(100, t - last) * 0.06; last = t; if (acc >= b) { p.minutes = b; time(); stop(); return; } const m = Math.floor(acc); if (m !== p.minutes) { p.minutes = m; time(); if (model && !byDay() && t - liveAt > 150) { liveAt = t; results(); } } playing = requestAnimationFrame(tick); };
  playing = requestAnimationFrame(tick);
});
inp('doy').addEventListener('input', () => { stop(); setDate(fromDoy(Number(inp('doy').value))); });
$('#play-year').addEventListener('click', () => {
  const was = playing && playingYear; stop(); if (was) return;
  playingYear = true; $('#play-year').textContent = 'Pause';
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
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); }
  else if (tab === 'plan' && e.key === 'Escape') editor.escape();
  else if (tab === 'plan' && (e.key === 'Delete' || e.key === 'Backspace')) editor.remove();
});

// ---- Vue 3D et fichiers ----
function getView(): Promise<View3D> {
  return (viewLoading ??= import('./view3d').then(({ View3D }) => { view = new View3D($('#view3d')); view.build(p, scene); drawNear(); view.fit(); return view; }).catch((e) => { viewLoading = null; throw e; }));
}
async function setTab(t: 'plan' | '3d') {
  tab = t; $('#plan').toggleAttribute('hidden', t !== 'plan'); $('#view3d').hidden = t !== '3d'; $('#tip').hidden = true;
  syncForm(); hint();
  if (t === '3d') { try { const first = !view, v = await getView(); if (first) v.fit(); } catch { toast("La vue 3D n'a pas pu démarrer : WebGL semble indisponible dans ce navigateur."); tab = 'plan'; $('#plan').hidden = false; $('#view3d').hidden = true; syncForm(); return; } }
  time(); groundMap();
}
$('#tabs').addEventListener('click', (e) => { const t = (e.target as HTMLElement).dataset.tab as 'plan' | '3d' | undefined; if (!t) return; if (t === 'plan' && model) dropModel(); void setTab(t); });
$('#imp-plan').addEventListener('click', () => inp('f-plan').click());
$('#imp-model').addEventListener('click', () => inp('f-model').click());
$('#open').addEventListener('click', () => inp('f-open').click());
function onFile(id: string, fn: (f: File) => Promise<void>) { inp(id).addEventListener('change', async () => { const f = inp(id).files?.[0]; inp(id).value = ''; if (!f) return; try { await fn(f); } catch (e) { console.error(e); toast(e instanceof Error && /[àâéèêëîïôùûç]|modèle|fichier|projet/i.test(e.message) ? e.message : `Impossible de lire « ${f.name} ». Le fichier est peut-être abîmé ou dans un autre format.`); } }); }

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
    if (doc.numPages > 1) toast(`Ce PDF a ${doc.numPages} pages. Seule la première est utilisée.`);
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
  if (p.sample) { p.north = 0; p.walls = []; p.openings = []; p.names = []; p.forest = []; p.sample = false; p.anchor = null; undo.length = 0; $<HTMLButtonElement>('#undo').disabled = true; }
  else if (p.walls.length && (await ask({ title: 'Un dessin existe déjà', text: 'Voulez-vous repartir de zéro sur ce nouveau plan, ou garder les murs déjà tracés ?', ok: 'Repartir de zéro', no: 'Garder les murs' })) !== null) { snapshot(); p.walls = []; p.openings = []; p.names = []; p.forest = []; p.north = 0; p.anchor = null; }
  dropModel();
  // Échelle provisoire : plan supposé large de 12 m, en attendant les deux points de repère.
  p.plan = { ...im, scale: 12 / im.w, x: 0, y: 0, opacity: 0.6 };
  await setTab('plan'); all(true); editor.setTool('scale');
});
onFile('f-open', async (f) => { let raw: unknown; try { raw = JSON.parse(await f.text()); } catch { throw new Error('Ce fichier ne contient pas de projet.'); } const q = parseProject(raw); dropModel(); p = q; undo.length = 0; $<HTMLButtonElement>('#undo').disabled = true; editor.select(null); if (nearOn || mapOn) p.anchor ??= anchor(); all(true); void loadSite(); });
onFile('f-model', async (f) => {
  const v = await getView();
  await v.load(f);
  const s = v.size(), m = Math.max(s.x, s.y, s.z), unit = m > 3000 ? 0.001 : m > 100 ? 0.01 : 1, up: UpAxis = /\.stl$/i.test(f.name) ? 'z' : 'y';
  model = { name: f.name, floor: 0.3, cut: 0, unit, up, height: 0, hours: null, levels: [], level: null };
  try { placeModel(); } catch (e) { dropModel(); throw e; }
  outF = null; await setTab('3d'); v.fit(); setLevel(model!.level);
});
function placeModel() {
  if (!model || !view) return;
  const b = view.place(model.unit, model.up); model.height = b.max.y; model.floor = Math.min(0.3, b.max.y / 4); model.cut = Math.round(b.max.y * 100) / 100;
  dayCache.clear(); placeAround();
  $<HTMLSelectElement>('#m-unit').value = String(model.unit); $<HTMLSelectElement>('#m-up').value = model.up; inp('m-floor').value = String(Math.round(model.floor * 100) / 100); inp('m-cut').value = String(model.cut);
  $('#model-info').textContent = `${model.name} : ${fmt(b.max.x - b.min.x, 1)} × ${fmt(b.max.z - b.min.z, 1)} m au sol, ${fmt(b.max.y, 1)} m de haut.`;
  model.levels = view.model!.levels();
  if (!model.levels.length) toast("Aucun niveau n'a été reconnu dans ce modèle. Vérifiez l'unité et l'axe vertical, ou réglez « Couper à » à la main.");
  setLevel(model.levels.length ? 0 : null);
}
for (const id of ['m-unit', 'm-up']) $('#' + id).addEventListener('change', () => { if (!model) return; model.unit = Number($<HTMLSelectElement>('#m-unit').value); model.up = $<HTMLSelectElement>('#m-up').value as UpAxis; placeModel(); view?.fit(); setLevel(model.level); });
inp('m-floor').addEventListener('change', () => { const v = inp('m-floor').valueAsNumber; if (model && Number.isFinite(v)) { model.floor = v; heavy(); } });
inp('m-cut').addEventListener('change', () => { const v = inp('m-cut').valueAsNumber; if (model && Number.isFinite(v)) { model.cut = v; view?.cut(v < model.height - 0.005 ? v : null); } });
function dropModel() { if (!model) return; model = null; outF = null; view?.unload(); geometry(true); view?.fit(); syncForm(); }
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
  if (!p.sample && p.walls.length && (await ask({ title: 'Nouveau projet', text: 'Le plan actuel sera effacé. Enregistrez-le avant si vous voulez le garder.', ok: 'Effacer et recommencer' })) === null) return;
  dropModel(); p = { ...emptyProject(), lat: p.lat, lon: p.lon, date: p.date, minutes: p.minutes }; undo.length = 0; $<HTMLButtonElement>('#undo').disabled = true;
  editor.select(null); await setTab('plan'); all(true); editor.setTool('wall');
});
$('#save').addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(p)], { type: 'application/json' })); a.download = `plein-sud-${p.date}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); });

$<HTMLButtonElement>('#undo').disabled = true;
setOutdoorScale(outdoor);
if (mapOn || nearOn) p.anchor ??= anchor();
all(true);
void loadSite();
