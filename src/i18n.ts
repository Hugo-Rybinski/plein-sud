/** Textes du site en français et en anglais. Les deux versions s'écrivent côte à côte : L('Mur', 'Wall'). */
export type Lang = 'fr' | 'en';
const KEY = 'plein-sud-langue';

function first(): Lang {
  if (typeof document === 'undefined') return 'fr';
  try { const s = localStorage.getItem(KEY); if (s === 'fr' || s === 'en') return s; } catch { /* stockage indisponible */ }
  return navigator.language.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}
export let lang: Lang = first();
export function setLang(l: Lang) { lang = l; try { localStorage.setItem(KEY, l); } catch { /* le choix vaudra pour cette visite */ } }

export const L = (fr: string, en: string) => (lang === 'fr' ? fr : en);
export const locale = () => (lang === 'fr' ? 'fr-FR' : 'en-GB');
/** Points cardinaux, dans l'ordre nord, est, sud, ouest. */
export const compass = () => L('N E S O', 'N E S W').split(' ');
export const heading = (deg: number) => (lang === 'fr' ? ['au nord', 'au nord-est', "à l'est", 'au sud-est', 'au sud', 'au sud-ouest', "à l'ouest", 'au nord-ouest'] : ['to the north', 'to the north-east', 'to the east', 'to the south-east', 'to the south', 'to the south-west', 'to the west', 'to the north-west'])[Math.round(deg / 45) % 8];
/** Nom abrégé, sans le point : « janv », « Jan ». */
export const monthShort = (m: number) => new Date(Date.UTC(2026, m, 15)).toLocaleDateString(locale(), { month: 'short', timeZone: 'UTC' }).replace('.', '');
export const monthName = (m: number) => new Date(Date.UTC(2026, m, 15)).toLocaleDateString(locale(), { month: 'long', timeZone: 'UTC' });
export const dayMonth = (iso: string) => new Date(iso + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'long' });

/** Erreur dont le message, déjà traduit, peut être montré tel quel. */
export class Notice extends Error {}

/** Traduction des textes fixes de index.html, repérés par leur version française. */
export const PAGE: Record<string, string> = {
  'Plein Sud, le soleil dans la maison': 'Plein Sud, sunlight in your home',
  Vue: 'View', Plan: 'Plan', 'Vue 3D': '3D view', Langue: 'Language',
  'Importer un plan': 'Import a plan', 'Importer un modèle 3D': 'Import a 3D model', Nouveau: 'New', Ouvrir: 'Open', Enregistrer: 'Save',
  Paramètres: 'Settings', Lieu: 'Location', 'Coordonnées GPS': 'GPS coordinates', 'Utiliser ma position': 'Use my location',
  'Voisins et relief': 'Neighbours and terrain', 'Voisins et horizon': 'Neighbours and horizon', 'Bâtiments : OpenStreetMap. Altitudes :': 'Buildings: OpenStreetMap. Elevations:', ", car OpenStreetMap n'en contient pas.": ', because OpenStreetMap has none.',
  Période: 'Time of year', Date: 'Date', Ciel: 'Sky', Dégagé: 'Clear', 'Voilé, partiellement nuageux': 'Hazy, partly cloudy', Couvert: 'Overcast',
  Maison: 'House', 'Direction du nord sur le plan, en degrés': 'Direction of north on the plan, in degrees', 'Nord (degrés)': 'North (degrees)',
  'Tournez la boussole pour que N pointe vers le nord réel du plan.': 'Turn the compass so that N points to true north on the plan.',
  'Ou choisissez une direction que vous connaissez, puis tracez-la sur le plan.': 'Or choose a direction you know, then draw it on the plan.', 'Direction connue': 'Known direction', 'Angle (degrés)': 'Angle (degrees)', 'Tracer la flèche': 'Draw the arrow',
  Nord: 'North', 'Nord-est': 'North-east', Est: 'East', 'Sud-est': 'South-east', Sud: 'South', 'Sud-ouest': 'South-west', Ouest: 'West', 'Nord-ouest': 'North-west', 'Autre angle': 'Other angle',
  "Angle lu sur une boussole : 0 au nord, 90 à l'est, 180 au sud, 270 à l'ouest": 'Angle read on a compass: 0 is north, 90 east, 180 south, 270 west',
  'Plafond (m)': 'Ceiling (m)', 'Murs (m)': 'Walls (m)', 'Étage à (m)': 'Floor at (m)',
  'Hauteur du plancher au-dessus de la rue. Compte pour les ombres des obstacles.': 'Height of the floor above the street. Affects shadows from obstacles.',
  'Teinte des parois': 'Wall colour', Foncée: 'Dark', Moyenne: 'Medium', Claire: 'Light',
  'Image du plan': 'Plan image', Opacité: 'Opacity', "Régler l'échelle": 'Set the scale', "Retirer l'image": 'Remove image',
  'Modèle 3D': '3D model', 'Unité du fichier': 'File unit', Mètre: 'Metre', Centimètre: 'Centimetre', Millimètre: 'Millimetre', Pouce: 'Inch', 'Axe vertical': 'Vertical axis',
  'Sol analysé à (m)': 'Floor studied at (m)', 'Couper à (m)': 'Cut at (m)', 'Revenir à mon plan': 'Back to my plan',
  'Outils de dessin': 'Drawing tools', Sélection: 'Select', Mur: 'Wall', Cloison: 'Partition', Fenêtre: 'Window', Porte: 'Door', Toit: 'Roof', Obstacle: 'Obstacle', Forêt: 'Forest', 'Déplacer la maison': 'Move the house', 'Glisser la maison ou le modèle sur la carte': 'Drag the house or model on the map', 'Déplacer la carte': 'Move the map',
  Annuler: 'Undo', 'Annuler (Ctrl+Z)': 'Undo (Ctrl+Z)', 'Niveau affiché': 'Level shown', 'Tracer une pièce': 'Draw a room', 'Délimiter une pièce du modèle pour voir ses propres résultats': 'Outline a room in the model to see its own results', 'Grille nord-sud': 'North-south grid', 'Sol extérieur': 'Outdoor ground', Carte: 'Map', 'Photos vues du ciel à la place du dessin de la carte': 'Photos from above instead of the drawn map', 'Courbes de niveau': 'Contour lines', 'Lignes de même altitude sur la carte': 'Lines of equal elevation on the map', 'Altitudes © Mapterhorn': 'Elevations © Mapterhorn', 'Terrain en relief': '3D terrain', 'Le sol suit les vraies altitudes, dans la vue 3D comme dans les calculs dehors': 'The ground follows real elevations, in the 3D view and in outdoor results',
  'Ombres des bâtiments autour et des montagnes': 'Shadows from nearby buildings and mountains',
  'Tourner la maison': 'Turn the house', '5 degrés vers la gauche': '5 degrees to the left', '1 degré vers la gauche': '1 degree to the left', '1 degré vers la droite': '1 degree to the right', '5 degrés vers la droite': '5 degrees to the right',
  'Pinceau de forêt': 'Forest brush', 'Repassez avec une autre hauteur pour remplacer les arbres': 'Paint again with another height to replace the trees',
  Planter: 'Plant', Effacer: 'Erase', 'Hauteur des arbres': 'Tree height', 'Hauteur des arbres en mètres': 'Tree height in metres', Pinceau: 'Brush', 'Largeur du pinceau en mètres': 'Brush width in metres', 'Tout effacer': 'Clear all',
  'Plan de la maison': 'House plan', Zoomer: 'Zoom in', Dézoomer: 'Zoom out', Cadrer: 'Fit', "© les contributeurs d'OpenStreetMap": '© OpenStreetMap contributors',
  Lire: 'Play', 'Lire la journée': 'Play the day', "Lire l'année": 'Play the year', 'Le 21 du mois': '21st of the month', "Lire la journée entière du 21 de chaque mois, un mois après l'autre": 'Play the whole day of the 21st of each month, one month after another', 'Heure de la journée': 'Time of day', "Jour de l'année": 'Day of the year',
  'Cliquez ici pour garder la même heure quand la date change': 'Click here to keep the same clock time when the date changes', 'Cliquez ici pour suivre le soleil quand la date change': 'Click here to follow the sun when the date changes',
  Résultats: 'Results', 'Afficher au sol': 'Show on the floor', 'Donnée affichée': 'Data shown', Soleil: 'Sun', Heures: 'Hours', Moments: 'Times', Luminosité: 'Light', Année: 'Year',
};

let spots: { fr: string; put: (t: string) => void }[] | null = null;
/** Met les textes fixes de la page dans la langue choisie. Le premier appel les relève, avant que le site n'en ajoute. */
export function translatePage() {
  if (!spots) {
    spots = [];
    const add = (raw: string | null, set: (t: string) => void) => { const fr = raw?.replace(/\s+/g, ' ').trim(); if (fr && fr in PAGE) spots!.push({ fr, put: (t) => set(raw!.replace(raw!.trim(), () => t)) }); };
    const walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const n = walk.currentNode; add(n.nodeValue, (t) => (n.nodeValue = t)); }
    for (const e of document.querySelectorAll('[title], [aria-label]')) for (const a of ['title', 'aria-label']) add(e.getAttribute(a), (t) => e.setAttribute(a, t));
  }
  document.documentElement.lang = lang;
  for (const s of spots) s.put(lang === 'fr' ? s.fr : PAGE[s.fr]);
}
