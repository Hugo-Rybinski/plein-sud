# Working on Plein Sud

Context and decisions, for a person or an agent picking up the code. How to use the site is described in [README.md](README.md).

## Getting started

```bash
npm install
npm run dev -- --port 5183 --strictPort   # same port as .claude/launch.json
npx tsc --noEmit && npm test              # run before every commit
```

Vite, strict TypeScript with no framework, three.js, three-mesh-bvh, pdfjs-dist, tz-lookup, vitest.

## Languages

- `README.md` and `AGENTS.md` are in English only. Code comments and test names are in French, in plain wording.
- The interface exists in French and English. Every visible string must have both.
- In code, write `L('Mur', 'Wall')`, evaluated when displayed and never stored in a constant at load time, or it would not follow a language change.
- Fixed text in `index.html` stays in French; its English version goes in `PAGE` (`src/i18n.ts`). `tests/i18n.test.ts` fails if one is missing or unused.
- Errors meant for the user are thrown as `Notice`, with a translated message. Any other error gets a generic message.
- Names typed by the user are never translated. Only the untouched example house changes its room names.

## Code

| File | Role |
|---|---|
| `src/model.ts` | `Project` type, starting example, defensive reading (`parseProject`) |
| `src/sun.ts` | Sun position (NOAA), time zone, sunrise and sunset, outdoor illuminance (IES) |
| `src/sim.ts` | Drawn house: rooms, sun indoors and outdoors, hours, lux |
| `src/modelsim.ts` | Imported model: ray casting, level detection, same maps |
| `src/roof.ts` | Drawn roofs: shape, and whether a ray hits them |
| `src/zones.ts` | Rooms drawn on an imported model: outline geometry and snapping |
| `src/near.ts` | Surroundings: buildings, terrain, painted trees, and their shadows (`Around`) |
| `src/osm.ts` | Mercator projection, map and photo tiles |
| `src/terrain.ts` | Elevation tiles and contour lines |
| `src/editor.ts` | Plan drawing on canvas, and tools |
| `src/view3d.ts` | three.js scene |
| `src/year.ts` | Light over the year: typical days, picture of the year, share of the day that is bright enough |
| `src/colors.ts` | Palettes and map painting |
| `src/i18n.ts` | Current language, translations, compass and date wording |
| `src/main.ts` | State, interface, order of computations |
| `prompt.md` | Explains the project file to an AI assistant, so it can write one from a floor plan. Update it when the format changes; `tests/prompt.test.ts` opens its example |
| `public/logo.svg` | Logo, used in the header and as the tab icon |

## Conventions

- Lengths in metres. Plan: x to the right, y down. 3D: X = x, Y = height, Z = y.
- Azimuth in radians from north towards east. `north` is the clockwise angle of north on the plan, in degrees; `planDir(az, north)` gives the direction on the plan.
- `near.ts`, `osm.ts` and `terrain.ts` work in metres east and south of the GPS point. `p.anchor` is the plan point placed at those coordinates.
- The floor of a drawn house is at 0, the outdoor ground at `-elevation`. An imported model is recentred and set down at 0.
- A `Field` is a grid with a `mask`; outside the mask, the value is meaningless.
- Any new `Project` field must be added to `emptyProject` and to `parseProject`, which never trusts the file it reads.

## Order of computations

- `geometry(final)` rebuilds the house. With `final`, it also places the surroundings again and starts `heavy()`.
- `heavy()` computes at full quality, 60 ms after the last change.
- `live()` does the same with a coarser step, during playback or dragging.
- `time()` only redoes what depends on the time of day, then redraws.

Anything displayed that depends on the date must go through both `live()` and `heavy()`. Forgetting `live()` used to freeze the Hours and Times modes during playback.

The Year mode does not depend on the date. `startYear()` computes it in 20 ms slices so that the page stays responsive, and keeps it in `yearly` until the house, the model or the place changes.

## Decisions

**Computation**
- **Two engines.** A drawn house is computed in 2D with heights, which is fast and exact. An arbitrary model needs ray casting (BVH).
- **Glazing.** Transparent materials in a model are ignored by ray casting.
- **Levels of a model.** They are found from the most common floor heights, so that stairs are not mistaken for a storey.
- **Areas of a model.** Only areas under a roof are counted, without wall thickness or eaves.
- **Rooms on a model.** `p.zones` stores hand-drawn outlines, because walls in an arbitrary model are too irregular to detect rooms reliably. Wall thickness is already left out of the floor map, so an outline may run along the middle of a wall. Each outline carries the file name, unit and vertical axis, since the model itself is not saved.
- **Sun in a drawn room.** It is looked for through the whole volume, up to 1.7 m, and counts from 1% of the points. On the floor alone, low winter sun would be missed. On the example house, hours agree with the 2D engine to within about 20 minutes for the living room, and up to 1 h 40 less for the bedroom, where the sun grazes the window.
- **Year.** Two typical days per month (8th and 23rd), at instants spread from sunrise to sunset rather than by the clock, so that short days are as well sampled as long ones and the clock change stays sharp. Light is measured at sample points, not on the whole floor. The value kept is the median, i.e. the level reached on half the floor: with a mean, one small sun patch would make a dark room look bright. “Bright enough” is 300 lux on half the floor, as in EN 17037. Winter and summer are the three calendar months, swapped in the southern hemisphere.
- **Drawn roofs.** Each `p.roofs` entry is a rectangle with a shape, heights above the floor and eaves. It becomes a convex solid, so shade is an exact and fast test, and an L-shaped house is simply two overlapping roofs. The slope and eaves start from the outer face of the walls, otherwise the walls would poke through. The roof never goes below the ceiling, because rooms have a flat one. Indoors, it only counts once the ray has left the house. Without a drawn roof, the house keeps its flat top 0.2 m above the walls.
- **Playing dates.** `hold` says what stays fixed when the date changes: `clock` keeps the time, `sun` keeps the relative place between sunrise, solar noon and sunset. Clicking above the slider picks the first, below it the second. `sun` is the default, because a fixed time can fall at night in winter. With `byMonth`, playing the year ignores `hold` and runs each 21st from sunrise to sunset (`playMonths`), skipping months of polar night.
- **North from an arrow.** The user picks a known bearing, then draws it on the plan; `northFrom` works out `north`. It is rounded to a degree, like the compass, and is not part of the drawing's undo history. The option is hidden with an imported model, which has no plan to draw on.
- **Moving the house.** The plan's coordinates stay tied to the house. Moving it changes the GPS point, shifts trees and obstacles the other way so that they stay on the land, and shifts the view so that the map stands still. This is the only change of place that can be undone. In 3D, the house or model stays at the origin: `View3D.slide` moves the land and the camera back together, and the place only changes on release. Moving the map keeps trees and obstacles with the house.
- **Altitude.** Its effect on the strength of the sun was considered, then dropped at the user's request. Do not add it unless asked again.

**Surroundings**
- **Terrain.** OpenStreetMap has no elevations. They come from [Mapterhorn](https://mapterhorn.com/data-access/), which is free, needs no key and gathers national surveys. Against the French IGN survey, at Chamonix, Lyon and Montmartre, it was within 0.2 m on average with a spread under 1 m; the previous source, Terrain Tiles, was 3 to 7 m off with a spread of 1 to 6 m. Zoom 12 covers the world; finer zooms exist only in some countries, so a 404 means trying one level lower. The effect depends on the place: on 21 December the horizon takes away about 5 h of sun in Chamonix; in Lyon it takes away 14 min on 20 April.
- **Horizon.** It starts at 150 m, because it is read from 30 m elevations, too coarse up close, and allows for the curvature of the Earth.
- **3D terrain.** A 2.5 m grid, 200 m each way, stored in `Site.land` in decimetres. `Around` levels it to 4.5 m from the rooms, then blends it over 6 m. The same surface is drawn in 3D and casts shade, by adding its height to that of buildings. The land hides the sun even with neighbours off. The camera is kept above it.
- **Landscape.** Beyond 200 m, `Site.far` holds 124 square rings growing by 4% each, up to 25 km, so detail falls with distance. The first ring shares the edge points of `Site.land`, so there is no gap, and the two elevation sources are cross-faded over 150 m. It comes from tiles already loaded for the horizon. It is only for show: distant shade still comes from `horizon`. Three belts each have their own map image, to limit tile requests. The camera's near plane follows the zoom, otherwise distant ridges would flicker, and the camera rises when a hill would hide the house.
- **Contour lines.** They are computed from the same elevations rather than fetched as ready-made map tiles, which avoids another service. The interval adapts to the zoom and slope, from 1 to 1,000 m, with every fifth line thicker. Elevations are smoothed, because a single point covers several metres. The lines need the map to be on and do not affect the sun.
- **Neighbours' shadows.** Testing each point against hundreds of walls would be too slow. Heights are put on a one-metre grid; for each sun position, we compute the height below which a point is in shade. Shadow edges are therefore right to about a metre.
- **House on the map.** A building that covers more than a quarter of the house being studied is taken to be that house, and ignored.
- **Indoors as well as outdoors.** Neighbours, terrain and trees also count in the rooms, including for light from the sky.
- **Forest.** The brush stores discs (`forest`), lighter than a grid. Foliage is opaque and the ground beneath is still studied.
- **30 m of land.** A compromise between the length of winter shadows and computing time.
- **Photos.** IGN aerial photos (open licence, no key) cover France. Elsewhere IGN answers 404 or a plain white tile, recognised by its weight (`BLANK`), and Sentinel-2 cloudless 2016 takes over; later years are not free for commercial use. Esri World Imagery is sharper outside France, but its terms ask for a subscription or Esri software, so it is not used.
- **Network.** Map, photos, contour lines, terrain and surroundings are off at first, because they reveal the place. Surroundings are kept in the browser and requested again after a move of more than 40 m.

**Display**
- **Palette.** Blue to red, at the request of the user, who found a single-hue gradient hard to read.
- **Scales.** They go up to 14 h and 100,000 lux with the outdoor ground, against 8 h and 10,000 lux without.
- **3D ground.** The land and the map are painted first, without writing depth (`renderOrder` −2 and −1). Set a few millimetres apart, they flickered into each other.
- **Neighbours in 3D.** They are translucent, otherwise they hide the house in towns.

## Pitfalls

- Never read data back from a canvas. Against tracking, Brave changes a few colours at random (Safari and Firefox can too in private windows), and one step of red in an elevation tile is 256 m: contour lines then show tight rings, and the horizon and terrain are wrong. `pixels` in `terrain.ts` uses `ImageDecoder`; the canvas is only a fallback, followed by `unspike`. Chrome does not show the problem, so test in Brave.
- Follow [OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/)'s usage rules: visible credit, no bulk downloads. A request without a browser gets a refusal image.
- Overpass is a shared service, sometimes slow or overloaded. A partial answer is shown but not kept.
- In a hidden tab, the browser suspends drawing: wait for a frame before testing the framing.
- Check 3D shadows with a low sun: the area covered by the shadow map is set in `View3D.update`.
