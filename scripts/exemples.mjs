// Génère la même maison en L dans tous les formats acceptés par le site : npm run exemples
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const out = (n) => fileURLToPath(new URL(`../exemples/${n}`, import.meta.url));
const EXT = 0.3, INT = 0.1, H = 2.5, NORTH = 15;
const W = (id, kind, ax, ay, bx, by) => ({ id, kind, ax, ay, bx, by });
const walls = [
  W('nord', 'wall', 0, 0, 10, 0), W('est', 'wall', 10, 0, 10, 5), W('sud-cuisine', 'wall', 10, 5, 6, 5),
  W('est-sejour', 'wall', 6, 5, 6, 9), W('sud', 'wall', 6, 9, 0, 9), W('ouest', 'wall', 0, 9, 0, 0),
  W('refend', 'partition', 0, 5, 6, 5), W('c1', 'partition', 3.6, 0, 3.6, 5), W('c2', 'partition', 6, 0, 6, 5),
];
let n = 0;
const O = (wall, type, pos, width, sill, height, overhang = 0) => ({ id: `o${++n}`, wall, type, pos, width, sill, height, trans: type === 'window' ? 0.7 : 1, overhang });
const openings = [
  O('sud', 'window', 3, 3, 0, 2.15), O('ouest', 'window', 2, 1.4, 0.9, 1.25), O('ouest', 'window', 6.5, 1.2, 0.9, 1.25),
  O('sud-cuisine', 'window', 2, 1.8, 0.9, 1.25), O('est', 'window', 2.5, 1.2, 0.9, 1.25), O('nord', 'window', 4.8, 0.6, 1.3, 0.8),
  O('refend', 'door', 2.9, 0.85, 0, 2.05), O('refend', 'door', 4.8, 0.85, 0, 2.05), O('c2', 'door', 4.3, 0.85, 0, 2.05),
];
const names = [['Séjour', 3, 7], ['Chambre', 1.8, 2.5], ['Salle de bain', 4.8, 2.5], ['Cuisine', 8, 2.5]].map(([name, x, y]) => ({ name, x, y }));
const th = (w) => (w.kind === 'wall' ? EXT : INT);
const dir = (w) => { const l = Math.hypot(w.bx - w.ax, w.by - w.ay); return { l, ux: (w.bx - w.ax) / l, uy: (w.by - w.ay) / l }; };

// --- Projet du site
writeFileSync(out('projet.json'), JSON.stringify({ sample: false, lat: 45.764, lon: 4.8357, date: '2026-12-21', minutes: 780, north: NORTH, ceiling: H, thickness: EXT, elevation: 0, reflect: 0.5, sky: 'clear', walls, openings, names, plan: null }, null, 1));

// --- Plan coté en PDF, 100 points par mètre
{
  const S = 100, MX = 250, MY = 220, PW = 1500, PH = 1350, X = (x) => (MX + x * S).toFixed(1), Y = (y) => (PH - MY - y * S).toFixed(1);
  const c = [];
  const line = (x1, y1, x2, y2, w, g = 0) => c.push(`${g} G ${w} w ${X(x1)} ${Y(y1)} m ${X(x2)} ${Y(y2)} l S`);
  const text = (t, x, y, s, rot = 0) => { const e = [...t].map((k) => { const v = k.charCodeAt(0); return v > 126 || '()\\'.includes(k) ? '\\' + v.toString(8).padStart(3, '0') : k; }).join(''), hw = t.length * s * 0.25; c.push(rot ? `BT /F1 ${s} Tf 0 1 -1 0 ${X(x)} ${(+Y(y) - hw).toFixed(1)} Tm (${e}) Tj ET` : `BT /F1 ${s} Tf ${(+X(x) - hw).toFixed(1)} ${Y(y)} Td (${e}) Tj ET`); };
  c.push(`1 g 0 0 ${PW} ${PH} re f 0 g 2 J`);
  for (const k of [...walls].reverse()) line(k.ax, k.ay, k.bx, k.by, th(k) * S, 0.15);
  c.push('0 J');
  for (const o of openings) {
    const k = walls.find((v) => v.id === o.wall), { ux, uy } = dir(k), p = (s, d = 0) => [k.ax + ux * s - uy * d, k.ay + uy * s + ux * d], a = o.pos - o.width / 2, b = o.pos + o.width / 2;
    line(...p(a), ...p(b), th(k) * S + 2, 1);
    if (o.type === 'window') for (const d of [-0.15, -0.03, 0.03, 0.15]) line(...p(a, d), ...p(b, d), 2);
    else { line(...p(a), ...p(a, -o.width), 3); let q = p(a, -o.width); for (let i = 1; i <= 16; i++) { const t = (i / 16) * Math.PI / 2, r = p(a + o.width * Math.sin(t), -o.width * Math.cos(t)); line(...q, ...r, 1); q = r; } }
  }
  c.push('0 g');
  for (const m of names) text(m.name, m.x, m.y, 26);
  const dim = (x1, y1, x2, y2, t) => { const v = x1 === x2; line(x1, y1, x2, y2, 1.5); for (const [x, y] of [[x1, y1], [x2, y2]]) line(x - 0.08, y + 0.08, x + 0.08, y - 0.08, 3); text(t, v ? x1 - 0.1 : (x1 + x2) / 2, v ? (y1 + y2) / 2 : y1 - 0.12, 26, v); };
  dim(-0.15, -0.8, 10.15, -0.8, '10,30 m'); dim(-0.9, -0.15, -0.9, 9.15, '9,30 m');
  const r = (NORTH * Math.PI) / 180, nx = 11.5, ny = 0.8, sx = Math.sin(r), sy = -Math.cos(r);
  line(nx - sx * 0.6, ny - sy * 0.6, nx + sx * 0.6, ny + sy * 0.6, 4);
  c.push(`${X(nx + sx * 0.8)} ${Y(ny + sy * 0.8)} m ${X(nx + sx * 0.4 + sy * 0.15)} ${Y(ny + sy * 0.4 - sx * 0.15)} l ${X(nx + sx * 0.4 - sy * 0.15)} ${Y(ny + sy * 0.4 + sx * 0.15)} l f`);
  text('N', nx + sx * 1.1, ny + sy * 1.0, 34); text('Maison en L, plan de rez-de-chaussée', 5, 10.3, 26);
  const body = c.join('\n'), objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PW} ${PH}]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>`, `<</Length ${body.length}>>stream\n${body}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'];
  let pdf = '%PDF-1.4\n'; const off = objs.map((b, i) => { const o = pdf.length; pdf += `${i + 1} 0 obj\n${b}\nendobj\n`; return o; }), x = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  writeFileSync(out('plan.pdf'), pdf, 'latin1');
  if (process.platform === 'darwin') execFileSync('sips', ['-s', 'format', 'png', out('plan.pdf'), '--out', out('plan.png')], { stdio: 'ignore' });
}

// --- Volumes 3D : Y vers le haut, Z vers le bas du plan
const solid = [], glass = [];
const block = (list, x0, y0, z0, x1, y1, z1) => { if (x1 - x0 > 1e-4 && y1 - y0 > 1e-4 && z1 - z0 > 1e-4) list.push([x0, y0, z0, x1, y1, z1]); };
for (const [x1, z0, z1] of [[10.15, -0.15, 5.15], [6.15, 5.15, 9.15]]) { block(solid, -0.15, -0.2, z0, x1, 0, z1); block(solid, -0.15, H, z0, x1, H + 0.2, z1); }
const raise = (walls, openings, base, solid, glass) => { for (const w of walls) {
  const { l, ux, uy } = dir(w), t = th(w) / 2;
  const put = (list, a, b, y0, y1, d = t) => { if (b - a < 1e-4) return; const xs = [w.ax + ux * a, w.ax + ux * b].sort((p, q) => p - q), zs = [w.ay + uy * a, w.ay + uy * b].sort((p, q) => p - q), h = Math.abs(ux) > 0.5; block(list, xs[0] - (h ? 0 : d), base + y0, zs[0] - (h ? d : 0), xs[1] + (h ? 0 : d), base + y1, zs[1] + (h ? d : 0)); };
  let at = -t;
  for (const o of openings.filter((v) => v.wall === w.id).sort((a, b) => a.pos - b.pos)) {
    const a = o.pos - o.width / 2, b = o.pos + o.width / 2;
    put(solid, at, a, 0, H); put(solid, a, b, 0, o.sill); put(solid, a, b, o.sill + o.height, H);
    if (o.type === 'window') put(glass, a, b, o.sill, o.sill + o.height, 0.01);
    at = b;
  }
  put(solid, at, l + t, 0, H);
} };
raise(walls, openings, 0, solid, glass);
const QUADS = [[[0, 0, 1], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]], [[0, 0, -1], [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]]], [[1, 0, 0], [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]]], [[-1, 0, 0], [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]], [[0, 1, 0], [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]], [[0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]]];
const tris = (list) => list.flatMap((b) => QUADS.flatMap(([nor, q]) => { const p = q.map((v) => v.map((k, i) => b[i + 3 * k])); return [[nor, p[0], p[1], p[2]], [nor, p[0], p[2], p[3]]]; }));

// GLB : en mètres, avec du vrai vitrage transparent
function glb(file, solid, glass, extra = []) {
  const bufs = [], views = [], acc = [];
  const add = (rows, minmax) => { const b = Buffer.from(new Float32Array(rows.flat()).buffer); views.push({ buffer: 0, byteOffset: bufs.reduce((s, v) => s + v.length, 0), byteLength: b.length }); bufs.push(b); acc.push({ bufferView: views.length - 1, componentType: 5126, count: rows.length, type: 'VEC3', ...(minmax ? { min: [0, 1, 2].map((i) => Math.fround(Math.min(...rows.map((r) => r[i])))), max: [0, 1, 2].map((i) => Math.fround(Math.max(...rows.map((r) => r[i])))) } : {}) }); return acc.length - 1; };
  const mesh = (name, list, material) => { const t = [...tris(list), ...(material ? [] : extra)]; return { name, primitives: [{ attributes: { POSITION: add(t.flatMap((v) => v.slice(1)), true), NORMAL: add(t.flatMap((v) => [v[0], v[0], v[0]])) }, material }] }; };
  const meshes = [mesh('Murs', solid, 0), mesh('Vitrage', glass, 1)], bin = Buffer.concat(bufs);
  const mat = (name, c, extra = {}) => ({ name, pbrMetallicRoughness: { baseColorFactor: c, metallicFactor: 0, roughnessFactor: 0.9 }, ...extra });
  let js = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 1] }], nodes: [{ mesh: 0 }, { mesh: 1 }], meshes, materials: [mat('Enduit', [0.9, 0.87, 0.82, 1]), mat('Verre', [0.55, 0.8, 0.95, 0.3], { alphaMode: 'BLEND' })], accessors: acc, bufferViews: views, buffers: [{ byteLength: bin.length }] }));
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 32)]);
  const u = (...v) => Buffer.from(new Uint32Array(v).buffer);
  writeFileSync(out(file), Buffer.concat([u(0x46546c67, 2, 28 + js.length + bin.length, js.length, 0x4e4f534a), js, u(bin.length, 0x004e4942), bin]));
}
glb('maison.glb', solid, glass);
{ // Deux niveaux : la maison en L, un étage sur sa partie nord, une trémie d'escalier et un toit à deux pans
  const s = [], g = [], U = H + 0.2;
  block(s, -0.15, -0.2, -0.15, 10.15, 0, 5.15); block(s, -0.15, -0.2, 5.15, 6.15, 0, 9.15);
  raise(walls, openings, 0, s, g);
  const [hx0, hx1, hz0, hz1] = [6.3, 9.2, 0.15, 1.1];
  block(s, -0.15, H, 5.15, 6.15, U, 9.15);
  block(s, -0.15, H, -0.15, hx0, U, 5.15); block(s, hx1, H, -0.15, 10.15, U, 5.15); block(s, hx0, H, -0.15, hx1, U, hz0); block(s, hx0, H, hz1, hx1, U, 5.15);
  for (let i = 0; i < 12; i++) block(s, hx0 + i * 0.24, 0, hz0, hx0 + (i + 1) * 0.24, (i + 1) * (U / 13), hz1);
  const up = [W('n', 'wall', 0, 0, 10, 0), W('e', 'wall', 10, 0, 10, 5), W('s', 'wall', 10, 5, 0, 5), W('o', 'wall', 0, 5, 0, 0), W('c', 'partition', 5, 0, 5, 5)];
  raise(up, [O('s', 'window', 2.5, 1.6, 0.9, 1.25), O('s', 'window', 7.5, 2.2, 0, 2.15), O('o', 'window', 2.5, 1.2, 0.9, 1.25), O('e', 'window', 2.5, 1.2, 0.9, 1.25), O('c', 'door', 3.8, 0.85, 0, 2.05)], U, s, g);
  const b = U + H, [x0, x1, z0, z1, zm, r] = [-0.4, 10.4, -0.4, 5.4, 2.5, b + 1.9];
  const A = [x0, b, z0], B = [x1, b, z0], C = [x1, b, z1], D = [x0, b, z1], E = [x0, r, zm], F = [x1, r, zm], k = Math.hypot(1.9, 2.9), ns = [0, 2.9 / k, 1.9 / k], nn = [0, 2.9 / k, -1.9 / k];
  glb('maison-2-niveaux.glb', s, g, [[[0, -1, 0], A, B, C], [[0, -1, 0], A, C, D], [ns, D, C, F], [ns, D, F, E], [nn, B, A, E], [nn, B, E, F], [[-1, 0, 0], A, D, E], [[1, 0, 0], C, B, F]]);
}
{ // OBJ : en centimètres, sans vitres
  const t = tris(solid);
  writeFileSync(out('maison.obj'), '# Maison en L, en centimètres\no Maison\n' + t.flatMap((v) => v.slice(1)).map((p) => `v ${p.map((k) => +(k * 100).toFixed(2)).join(' ')}`).join('\n') + '\n' + t.map((_, i) => `f ${i * 3 + 1} ${i * 3 + 2} ${i * 3 + 3}`).join('\n') + '\n');
}
{ // STL : en millimètres, Z vers le haut
  const t = tris(solid), b = Buffer.alloc(84 + t.length * 50), z = ([x, y, d]) => [x, -d, y];
  b.writeUInt32LE(t.length, 80);
  t.forEach(([nor, ...p], i) => [z(nor), ...p.map((q) => z(q).map((k) => k * 1000))].flat().forEach((v, j) => b.writeFloatLE(v, 84 + i * 50 + j * 4)));
  writeFileSync(out('maison.stl'), b);
}
