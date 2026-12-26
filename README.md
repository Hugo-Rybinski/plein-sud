# Plein Sud

Simule l'entrée du soleil dans une maison, et sur le terrain autour, à partir de son plan ou d'un modèle 3D, de ses coordonnées GPS et de la date.

## Lancer le site

Il faut Node.js (développé avec la version 26).

```bash
npm install
npm run dev
```

Ouvrez ensuite l'adresse affichée, en général http://localhost:5173.

| Commande | Effet |
|---|---|
| `npm run dev` | Site en local, rechargé à chaque modification |
| `npm test` | Vérifie la position du soleil, les ombres et la lecture des données |
| `npm run build` | Vérifie les types et produit la version à héberger dans `dist/` |
| `npm run preview` | Sert `dist/` pour l'essayer |
| `npm run exemples` | Régénère les fichiers de `exemples/` |

Le site est entièrement statique : il n'y a ni serveur, ni base de données, ni clé d'accès.

## Utilisation

1. **Importer un plan** (image ou PDF), régler l'échelle en cliquant deux points, puis tracer murs, fenêtres et portes. Ou **Importer un modèle 3D** (GLB, glTF, OBJ, STL).
2. Indiquer les **coordonnées GPS** et tourner la maison pour l'orienter. **Carte** affiche OpenStreetMap dessous : il suffit de la glisser au bon endroit.
3. Choisir la date et l'heure, ou les faire défiler avec **Lire**.
4. Choisir ce qui s'affiche au sol : taches de **Soleil** à l'instant choisi, **Heures** de soleil dans la journée, **Moments** les plus ensoleillés, ou **Luminosité** en lux.

Ce qui fait de l'ombre autour :

- **Sol extérieur** étudie le terrain jusqu'à 30 m autour de la maison.
- **Voisins et relief** ajoute les bâtiments d'OpenStreetMap à moins de 200 m et la ligne d'horizon jusqu'à 25 km. Le panneau de gauche dit combien de minutes de soleil le relief retire.
- **Obstacle** trace un mur, une haie ou un immeuble absent de la carte.
- **Forêt** peint des zones boisées au pinceau, avec la hauteur des arbres. Repasser avec une autre hauteur remplace les arbres.

Le projet est gardé dans le navigateur. **Enregistrer** en fait un fichier JSON, que **Ouvrir** relit.

## Vie privée

Les calculs se font dans le navigateur ; le plan et le modèle ne sont jamais envoyés. Deux options, désactivées au départ, contactent des services extérieurs et leur révèlent l'endroit étudié :

| Option | Service | Reçoit |
|---|---|---|
| Carte | tile.openstreetmap.org | La zone affichée |
| Voisins et relief | overpass-api.de (bâtiments) | Les coordonnées, à un mètre près |
| Voisins et relief | s3.amazonaws.com, jeu Terrain Tiles (altitudes) | La zone, à quelques kilomètres près |

## Fichiers d'exemple

`exemples/` contient une même maison en L dans chaque format :

| Fichier | Bouton | À savoir |
|---|---|---|
| `plan.png`, `plan.pdf` | Importer un plan | Cote de 10,30 m pour régler l'échelle, nord à 15° |
| `maison.glb` | Importer un modèle 3D | En mètres, avec vitrage |
| `maison-2-niveaux.glb` | Importer un modèle 3D | Étage, escalier et toit à deux pans, pour essayer la visite niveau par niveau |
| `maison.obj` | Importer un modèle 3D | En centimètres |
| `maison.stl` | Importer un modèle 3D | En millimètres, axe Z vertical |
| `projet.json` | Ouvrir | Maison déjà tracée, à Lyon, le 21 décembre |

## Limites

- Une maison tracée n'a qu'un niveau et un toit plat ; les modèles 3D peuvent en avoir plusieurs.
- Le terrain est plat autour de la maison. La pente ne sert qu'à placer les voisins plus haut ou plus bas.
- Beaucoup de bâtiments n'ont pas de hauteur dans OpenStreetMap. Ils prennent la hauteur médiane des voisins connus, ou 6 m.
- Les arbres arrêtent toute la lumière, même en hiver. Ceux d'OpenStreetMap ne sont pas repris.
- La forêt se peint sur le plan, pas sur un modèle importé.
- Les heures de soleil supposent un ciel dégagé ; il n'y a pas de données météo.
- Les lux sont un ordre de grandeur. L'altitude n'a pas d'effet sur l'intensité du soleil.
- Le modèle 3D importé n'est pas gardé après fermeture de la page.

Le fonctionnement interne et les raisons des choix sont dans [AGENTS.md](AGENTS.md).

Données : © les contributeurs d'OpenStreetMap ; altitudes [Terrain Tiles](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
