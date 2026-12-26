import { L, Notice } from './i18n';

/** Toutes les longueurs sont en mètres. Repère du plan : x vers la droite, y vers le bas. */
export type WallKind = 'wall' | 'partition' | 'obstacle';
export interface Wall {
  id: string; kind: WallKind;
  ax: number; ay: number; bx: number; by: number;
  /** Hauteur au-dessus du sol extérieur, pour les obstacles seulement. */
  height?: number;
}
export interface Opening {
  id: string; wall: string; type: 'window' | 'door';
  /** Position du centre, en mètres depuis l'extrémité A du mur. */
  pos: number; width: number; sill: number; height: number;
  /** Part de lumière transmise (0 = opaque, 1 = ouverture libre). */
  trans: number;
  /** Avancée au-dessus de l'ouverture (balcon, casquette, débord de toit). */
  overhang: number;
}
/** Bouquet d'arbres posé par le pinceau : un disque de feuillage de rayon r, haut de h mètres au-dessus du sol. */
export interface Grove { x: number; y: number; r: number; h: number }
export const ROOF_SHAPES = ['gable', 'hip', 'shed', 'flat'] as const;
/** Toit rectangulaire. Le faîtage suit la longueur ; un toit à un pan monte dans le sens de la largeur. */
export interface Roof {
  id: string; shape: (typeof ROOF_SHAPES)[number];
  /** Centre, et angle horaire de la longueur sur le plan, en degrés. */
  x: number; y: number; angle: number;
  /** Dimensions à l'aplomb des murs ; `eave` déborde ensuite de chaque côté. */
  length: number; width: number; eave: number;
  /** Hauteurs au-dessus du plancher, à l'aplomb des murs et au sommet. */
  low: number; high: number;
}
/** Pièce tracée sur un modèle importé. Le modèle n'est pas gardé : son nom de fichier et ses réglages permettent de retrouver ses pièces. */
export interface Zone { id: string; name: string; model: string; unit: number; up: 'y' | 'z'; floor: number; pts: { x: number; y: number }[] }
export interface PlanImage { src: string; w: number; h: number; scale: number; x: number; y: number; opacity: number }
export type Sky = 'clear' | 'partly' | 'overcast';
export interface Project {
  sample: boolean;
  lat: number; lon: number;
  date: string; minutes: number;
  /** Ce qui reste fixe quand la date change : l'heure de la montre, ou la place entre lever, zénith et coucher. */
  hold: 'clock' | 'sun';
  /** Direction du nord sur le plan, en degrés horaires depuis le haut. */
  north: number;
  ceiling: number; thickness: number; elevation: number;
  reflect: number; sky: Sky;
  walls: Wall[]; openings: Opening[]; roofs: Roof[]; forest: Grove[]; zones: Zone[];
  names: { x: number; y: number; name: string }[];
  plan: PlanImage | null;
  /** Point du plan qui correspond aux coordonnées GPS ; au milieu de la maison tant qu'il n'est pas fixé. */
  anchor: { x: number; y: number } | null;
}

export const PARTITION_THICKNESS = 0.1;
export const uid = () => Math.random().toString(36).slice(2, 9);
export const wallThickness = (p: Project, w: Wall) => (w.kind === 'partition' ? PARTITION_THICKNESS : w.kind === 'obstacle' ? 0.2 : p.thickness);
export const wallLength = (w: Wall) => Math.hypot(w.bx - w.ax, w.by - w.ay);

export function emptyProject(): Project {
  const d = new Date();
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return {
    sample: false, lat: 48.8566, lon: 2.3522, date: iso, minutes: 12 * 60, hold: 'sun', north: 0,
    ceiling: 2.5, thickness: 0.3, elevation: 0, reflect: 0.5, sky: 'clear',
    walls: [], openings: [], roofs: [], forest: [], zones: [], names: [], plan: null, anchor: null,
  };
}

export function sampleProject(): Project {
  const p = emptyProject();
  p.sample = true;
  p.north = 20;
  p.minutes = 15 * 60;
  const wall = (kind: WallKind, ax: number, ay: number, bx: number, by: number): Wall => {
    const w = { id: uid(), kind, ax, ay, bx, by };
    p.walls.push(w);
    return w;
  };
  const open = (w: Wall, type: Opening['type'], pos: number, width: number, sill: number, height: number, overhang = 0) =>
    p.openings.push({ id: uid(), wall: w.id, type, pos, width, sill, height, trans: type === 'window' ? 0.7 : 1, overhang });
  const n = wall('wall', 0, 0, 11, 0), e = wall('wall', 11, 0, 11, 8), s = wall('wall', 11, 8, 0, 8), o = wall('wall', 0, 8, 0, 0);
  const mid = wall('partition', 0, 3.6, 11, 3.6);
  wall('partition', 4, 0, 4, 3.6);
  wall('partition', 6.6, 0, 6.6, 3.6);
  const p3 = wall('partition', 7.2, 3.6, 7.2, 8);
  open(s, 'window', 7.6, 2.8, 0, 2.15);
  open(s, 'window', 1.9, 1.4, 0.9, 1.25);
  open(o, 'window', 2, 1.2, 0.9, 1.25);
  open(o, 'window', 6.2, 1.2, 0.9, 1.25);
  open(n, 'window', 5.3, 0.6, 1.3, 0.8);
  open(n, 'window', 8.8, 1.2, 0.9, 1.25);
  open(e, 'window', 5.8, 1.2, 0.9, 1.25);
  open(mid, 'door', 3.3, 0.85, 0, 2.05);
  open(mid, 'door', 5.3, 0.85, 0, 2.05);
  open(p3, 'door', 1, 0.85, 0, 2.05);
  open(mid, 'door', 8.6, 0.85, 0, 2.05);
  p.names = [
    { x: 3.5, y: 6, name: L('Séjour', 'Living room') }, { x: 9, y: 6, name: L('Cuisine', 'Kitchen') }, { x: 2, y: 1.8, name: L('Chambre 1', 'Bedroom 1') },
    { x: 5.3, y: 1.8, name: L('Salle de bain', 'Bathroom') }, { x: 8.8, y: 1.8, name: L('Chambre 2', 'Bedroom 2') },
  ];
  return p;
}

const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Relit un projet venant d'un fichier ou du stockage local, sans jamais lui faire confiance. */
export function parseProject(raw: unknown): Project {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as Project).walls)) throw new Notice(L('Ce fichier ne contient pas de projet.', 'This file does not contain a project.'));
  const r = raw as Partial<Project>;
  const d = emptyProject();
  const xy = (v: unknown) => num(v, 0, -1e4, 1e4);
  const walls: Wall[] = r.walls!.map((w) => ({
    id: String(w.id), kind: (['wall', 'partition', 'obstacle'] as const).find((k) => k === w.kind) ?? 'wall',
    ax: xy(w.ax), ay: xy(w.ay), bx: xy(w.bx), by: xy(w.by),
    ...(w.kind === 'obstacle' ? { height: num(w.height, 6, 0.1, 300) } : {}),
  }));
  const ids = new Set(walls.map((w) => w.id));
  const openings: Opening[] = (Array.isArray(r.openings) ? r.openings : []).filter((o) => ids.has(String(o.wall))).map((o) => ({
    id: String(o.id), wall: String(o.wall), type: o.type === 'door' ? 'door' : 'window',
    pos: num(o.pos, 0, 0, 1e4), width: num(o.width, 1, 0.1, 50), sill: num(o.sill, 0.9, 0, 20), height: num(o.height, 1.2, 0.05, 20),
    trans: num(o.trans, 0.7, 0, 1), overhang: num(o.overhang, 0, 0, 20),
  }));
  const pl = r.plan;
  return {
    sample: !!r.sample, lat: num(r.lat, d.lat, -90, 90), lon: num(r.lon, d.lon, -180, 180),
    date: typeof r.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(r.date) ? r.date : d.date,
    minutes: num(r.minutes, 720, 0, 1439), hold: r.hold === 'clock' ? 'clock' : 'sun', north: num(r.north, 0, -360, 360),
    ceiling: num(r.ceiling, 2.5, 1.5, 20), thickness: num(r.thickness, 0.3, 0.05, 1.5), elevation: num(r.elevation, 0, 0, 300),
    reflect: num(r.reflect, 0.5, 0.1, 0.8), sky: (['clear', 'partly', 'overcast'] as const).find((k) => k === r.sky) ?? 'clear',
    walls, openings,
    roofs: (Array.isArray(r.roofs) ? r.roofs : []).slice(0, 100).map((q): Roof => ({
      id: String(q?.id ?? uid()), shape: ROOF_SHAPES.find((k) => k === q?.shape) ?? 'gable', x: xy(q?.x), y: xy(q?.y), angle: num(q?.angle, 0, -360, 360),
      length: num(q?.length, 8, 0.5, 200), width: num(q?.width, 6, 0.5, 200), eave: num(q?.eave, 0.4, 0, 3), low: num(q?.low, 2.5, 0, 100), high: num(q?.high, 4.5, 0, 120),
    })),
    forest: (Array.isArray(r.forest) ? r.forest : []).slice(0, 5000).map((g) => ({ x: xy(g?.x), y: xy(g?.y), r: num(g?.r, 3, 0.5, 30), h: num(g?.h, 12, 0.5, 100) })),
    zones: (Array.isArray(r.zones) ? r.zones : []).slice(0, 500).map((z): Zone => ({
      id: uid(), name: String(z?.name ?? '').slice(0, 60), model: String(z?.model ?? ''), unit: num(z?.unit, 1, 1e-6, 1e3), up: z?.up === 'z' ? 'z' : 'y', floor: num(z?.floor, 0, -1e3, 1e3),
      pts: (Array.isArray(z?.pts) ? z.pts : []).slice(0, 200).map((q) => ({ x: xy(q?.x), y: xy(q?.y) })),
    })).filter((z) => z.pts.length > 2),
    names: (Array.isArray(r.names) ? r.names : []).map((n) => ({ x: xy(n.x), y: xy(n.y), name: String(n.name).slice(0, 60) })),
    plan: pl && typeof pl.src === 'string' && pl.src.startsWith('data:image/')
      ? { src: pl.src, w: num(pl.w, 1000, 1, 2e4), h: num(pl.h, 1000, 1, 2e4), scale: num(pl.scale, 0.01, 1e-6, 10), x: xy(pl.x), y: xy(pl.y), opacity: num(pl.opacity, 0.5, 0, 1) }
      : null,
    anchor: r.anchor && typeof r.anchor === 'object' ? { x: xy(r.anchor.x), y: xy(r.anchor.y) } : null,
  };
}
