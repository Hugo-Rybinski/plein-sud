# <img src="public/logo.svg" alt="" width="32" height="32" /> Plein Sud

Simulates how sunlight enters a house, and falls on the ground around it, from its plan or a 3D model, its GPS coordinates and the date. The site is available in English and French.

## Run the site

You need Node.js (developed with version 26).

```bash
npm install
npm run dev
```

Then open the address shown, usually http://localhost:5173.

| Command | What it does |
|---|---|
| `npm run dev` | Local site, reloaded on every change |
| `npm test` | Checks sun position, shadows, contour lines, translations and file reading |
| `npm run build` | Checks types and writes the version to host to `dist/` |
| `npm run preview` | Serves `dist/` so you can try it |
| `npm run exemples` | Regenerates the files in `exemples/` |

The site is fully static: no server, no database, no access key.

## How to use it

1. **Import a plan** (image or PDF), set the scale by clicking two points, then draw walls, windows and doors. Or **Import a 3D model** (GLB, glTF, OBJ, STL).
2. Enter the **GPS coordinates** and turn the house to face the right way. If you know a direction (say, the garden faces west, or a compass reading of 120°), choose it under the compass and **Draw the arrow** on the plan: north is worked out from it. **Map** shows OpenStreetMap underneath, and **Satellite** swaps it for photos: about 20 cm per pixel in France, only 10 m elsewhere. **Move the house** drags the house to its spot, or puts it where you click; trees and obstacles stay on the land. The same button in the 3D view moves an imported model. On the plan, **Move the map** slides the map under the whole drawing instead. **Contour lines** then adds lines of equal elevation. **3D terrain** gives the ground its real shape, in the 3D view and in outdoor results. The 3D view then shows the real landscape up to 25 km away, dressed with the map or the photos: zoom out to see it.
3. Choose the date and time, or run through them with **Play**. Clicking above the day slider keeps the clock time fixed when the date changes; clicking below ties it to the sun, between sunrise, solar noon and sunset. With **21st of the month** on, playing the year runs through the whole day of the 21st of each month, one month after another, in about a minute.
4. Choose what to show on the floor: patches of **Sun** at the chosen time, **Hours** of sun during the day, the sunniest **Times** of day, or **Light** in lux.

**Roof** adds a roof over a drawn house: click two corners along one wall, then the opposite side. Then set its shape (gable, hip, single slope or flat), its top and bottom heights and its eaves. An L-shaped house takes two roofs, which merge where they cross. The roof lengthens the shadow outdoors, its eaves shade the windows, and it shows in 3D under **With roof**.

On an imported 3D model, **Draw a room** outlines your own rooms. Pick a level, click the corners on the walls, then close the outline by clicking the first corner or pressing Enter. Each room gets its own hours of sun, floor figures and chart of the year, whatever level is shown. Clicking a room in the results takes you to its level.

**Year**, in the right column, sums up the whole year. One picture shows light levels by month and time of day: hover to read it, click to jump to that moment. Below, each room gets the share of the day when it is bright enough without a lamp, from overcast to clear sky, over the year, winter or summer. The floor shows the average hours of direct sun per day.

**FR / EN**, at the top right, switches language. The first visit follows the browser's language, and the choice is then remembered.

Things that cast shadows:

- **Outdoor ground** studies the land up to 30 m around the house.
- **Neighbours and terrain** adds OpenStreetMap buildings within 200 m and the horizon up to 25 km away. The left panel says how many minutes of sun the terrain takes away.
- **Obstacle** draws a wall, hedge or building that is missing from the map.
- **Forest** paints wooded areas with a brush, at a chosen tree height. Painting again with another height replaces the trees.

To skip drawing by hand, give [prompt.md](prompt.md) and your floor plan to an AI assistant: it explains how to write a file that **Open** can read. Check the result against the plan.

The project is kept in the browser. **Save** writes it to a JSON file, which **Open** reads back.

## Privacy

Everything is computed in the browser; plans and models are never sent anywhere. These options, all off at first, contact outside services and reveal the place being studied:

| Option | Service | Receives |
|---|---|---|
| Map | tile.openstreetmap.org | The area shown |
| Satellite | data.geopf.fr (IGN photos), tiles.maps.eox.at (Sentinel-2) | The area shown |
| Contour lines | tiles.mapterhorn.com (elevations) | The area shown |
| Neighbours and horizon | overpass-api.de (buildings) | The coordinates, to within a metre |
| Neighbours and horizon, 3D terrain | tiles.mapterhorn.com (elevations) | The area, to within a few kilometres |

## Example files

`exemples/` holds the same L-shaped house in every format:

| File | Button | Good to know |
|---|---|---|
| `plan.png`, `plan.pdf` | Import a plan | 10.30 m dimension line to set the scale, north at 15° |
| `maison.glb` | Import a 3D model | In metres, with glazing |
| `maison-2-niveaux.glb` | Import a 3D model | Upper floor, stairs and pitched roof, to try viewing level by level |
| `maison.obj` | Import a 3D model | In centimetres |
| `maison.stl` | Import a 3D model | In millimetres, Z axis up |
| `projet.json` | Open | House already drawn, in Lyon, on 21 December |

## Limits

- A drawn house has a single level; 3D models can have several. A drawn roof is always rectangular, cannot come below the ceiling and has no roof windows.
- The ground is flat unless **3D terrain** is on. The house then stands on a level terrace that blends into the slope, since its exact height on the land is unknown. Sunlight in lux is still that of level ground.
- Elevations are precise to a metre or so where a country publishes detailed surveys (most of Europe, the United States, Japan…). Elsewhere there is one point every 30 m, and only the general slope shows.
- Many buildings have no height in OpenStreetMap. They get the median height of known neighbours, or 6 m.
- Trees block all light, even in winter. Trees in OpenStreetMap are not used.
- Forest is painted on the plan, not on an imported model.
- Hours of sun assume a clear sky; there is no weather data. **Year** therefore gives a range, from overcast to clear sky.
- Lux values are an order of magnitude. Altitude has no effect on the strength of the sun.
- An imported 3D model is not kept once the page is closed. The rooms drawn on it are: they come back when you import a file with the same name.

How it works inside, and why, is in [AGENTS.md](AGENTS.md).

Data: © OpenStreetMap contributors; aerial photos © [IGN](https://cartes.gouv.fr/); [EOxCloudless](https://cloudless.eox.at) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016), CC BY 4.0; elevations from [© Mapterhorn](https://mapterhorn.com/attribution/).
