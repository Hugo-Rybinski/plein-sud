# Guide pour travailler sur Plein Sud

Contexte et décisions, pour une personne ou un agent qui reprend le code. L'usage du site est décrit dans [README.md](README.md).

## Démarrer

```bash
npm install
npm run dev -- --port 5183 --strictPort   # même port que .claude/launch.json
npx tsc --noEmit && npm test              # à passer avant chaque commit
```

Vite, TypeScript strict sans framework, three.js, three-mesh-bvh, pdfjs-dist, tz-lookup, vitest. L'interface, les commentaires et les tests sont en français, dans une langue simple.

## Code

| Fichier | Rôle |
|---|---|
| `src/model.ts` | Type `Project`, exemple de départ, relecture défensive (`parseProject`) |
| `src/sun.ts` | Position du soleil (NOAA), fuseau, lever et coucher, éclairement extérieur (IES) |
| `src/sim.ts` | Maison tracée : pièces, soleil dedans et dehors, heures, lux |
| `src/modelsim.ts` | Modèle importé : lancer de rayons, détection des niveaux, mêmes cartes |
| `src/near.ts` | Alentours : bâtiments, relief, arbres du pinceau, et leurs ombres (`Around`) |
| `src/osm.ts` | Projection Mercator et tuiles de la carte |
| `src/editor.ts` | Dessin du plan sur canvas et outils |
| `src/view3d.ts` | Scène three.js |
| `src/colors.ts` | Palettes et peinture des cartes |
| `src/main.ts` | État, interface, enchaînement des calculs |

## Conventions

- Longueurs en mètres. Plan : x à droite, y vers le bas. 3D : X = x, Y = hauteur, Z = y.
- Azimut en radians depuis le nord vers l'est. `north` est l'angle horaire du nord sur le plan, en degrés ; `planDir(az, north)` donne la direction dans le plan.
- `near.ts` et `osm.ts` travaillent en mètres vers l'est et le sud, autour du point GPS. `p.anchor` est le point du plan placé à ces coordonnées.
- Le plancher d'une maison tracée est à 0, le sol extérieur à `-elevation`. Un modèle importé est recentré, posé à 0.
- Un `Field` est une grille avec un `mask` ; hors du masque, la valeur n'a pas de sens.
- Tout nouveau champ de `Project` doit être ajouté à `emptyProject` et à `parseProject`, qui ne fait jamais confiance au fichier lu.

## Enchaînement des calculs

- `geometry(final)` reconstruit la maison. Avec `final`, il replace aussi les alentours et lance `heavy()`.
- `heavy()` calcule en pleine qualité, 60 ms après le dernier changement.
- `live()` fait la même chose avec un pas plus grossier, pendant la lecture ou un glissement.
- `time()` ne refait que ce qui dépend de l'heure, puis redessine.

Tout affichage qui dépend de la date doit passer par `live()` et par `heavy()`. L'oubli de `live()` figeait les modes Heures et Moments pendant la lecture.

## Décisions

**Calcul**
- **Deux moteurs.** Une maison tracée se calcule en 2D avec des hauteurs, rapide et exact. Un modèle quelconque demande un lancer de rayons (BVH).
- **Vitrages.** Les matériaux transparents d'un modèle sont ignorés par le lancer de rayons.
- **Niveaux d'un modèle.** Ils sont repérés par les hauteurs de sol les plus fréquentes, pour ne pas confondre un escalier avec un étage.
- **Surfaces d'un modèle.** Seules les zones sous un toit sont comptées, sans l'épaisseur des murs ni les débords.
- **Lecture des dates.** L'heure garde sa place relative entre le lever, le zénith et le coucher ; une heure fixe tomberait la nuit en hiver.
- **Altitude.** Son effet sur l'intensité du soleil a été étudié, puis écarté à la demande de l'utilisateur. Ne pas l'ajouter sans nouvelle demande.

**Alentours**
- **Relief.** OpenStreetMap ne contient pas d'altitudes. Elles viennent des tuiles Terrarium, libres et sans clé. L'effet dépend du lieu : le 21 décembre, l'horizon retire environ 5 h de soleil à Chamonix ; à Lyon, il en retire 14 min le 20 avril.
- **Horizon.** Il part de 300 m, car ces altitudes sont trop grossières de près, et tient compte de la courbure de la Terre.
- **Ombres des voisins.** Tester chaque point contre des centaines de façades serait trop lent. Les hauteurs sont mises sur une grille d'un mètre ; pour chaque position du soleil, on calcule la hauteur sous laquelle un point est à l'ombre. Les bords d'ombre sont donc justes à environ un mètre.
- **Maison sur la carte.** Un bâtiment qui couvre plus d'un quart de la maison étudiée est considéré comme elle, et ignoré.
- **Dedans comme dehors.** Les voisins, le relief et les arbres comptent aussi dans les pièces, y compris pour la lumière du ciel.
- **Forêt.** Le pinceau enregistre des disques (`forest`), plus légers qu'une grille. Le feuillage est opaque et le sol dessous reste étudié.
- **Terrain de 30 m.** C'est un compromis entre longueur des ombres d'hiver et temps de calcul.
- **Réseau.** La carte et les alentours sont désactivés au départ, car ils révèlent le lieu. Les alentours sont gardés dans le navigateur et redemandés au-delà de 40 m de déplacement.

**Affichage**
- **Palette.** Du bleu au rouge, à la demande de l'utilisateur, qui trouvait un dégradé d'une seule teinte peu lisible.
- **Échelles.** Elles montent à 14 h et 100 000 lux avec le sol extérieur, contre 8 h et 10 000 lux sans.
- **Sol 3D.** Le terrain et la carte sont peints en premier, sans écrire de profondeur (`renderOrder` −2 et −1). Séparés de quelques millimètres, ils se mélangeaient à l'écran.
- **Voisins en 3D.** Ils sont translucides, sinon ils cachent la maison en ville.

## Pièges

- Respecter les règles d'usage d'[OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/) : mention visible, pas de téléchargement en masse. Une requête sans navigateur reçoit une image de refus.
- Overpass est un service partagé, parfois lent ou saturé. Une réponse partielle est affichée, mais pas gardée.
- Dans un onglet masqué, le navigateur suspend l'affichage : attendre une image avant de tester un cadrage.
- Vérifier les ombres en 3D avec un soleil bas : la zone couverte par la carte d'ombres est réglée dans `View3D.update`.
