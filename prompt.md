# Turn a floor plan into a Plein Sud file

**For people:** give this whole file to an AI assistant that can read images, along with your floor plan (image or PDF). If you know them, add the location, which way is north, and the ceiling height. Save the answer as `my-house.json`, then choose **Open** in Plein Sud.

Everything below is addressed to the assistant.

---

You are converting a floor plan into a JSON file for Plein Sud, a site that simulates sunlight in a house. The rooms are already clearly drawn on the plan: your job is to transcribe them faithfully, not to redesign them.

## What to return

- One valid JSON file, with no comments and no trailing commas. If you cannot create files, return a single `json` code block.
- After it, a short list of what you assumed or could not read. Never put these notes inside the JSON.
- One file per storey. The format holds a single level.

If the plan has no dimensions, no scale bar and no room areas, ask for one real length before you start. For anything else missing, use the defaults below and say so.

## Coordinates

- All lengths are in **metres**, as numbers: `3.45`, not `"3,45 m"`.
- `x` goes right and `y` goes **down**, as on the image. Keep the plan's orientation: do not rotate it to put north at the top.
- Put the origin at the top-left corner of the outer walls.
- **Walls are drawn along their centre line**, not along a face. Plans usually give the clear size between faces, so add half a thickness on each side:
  - from the centre of an outer wall to the inside face: `thickness / 2`;
  - from the centre of a partition to its face: `0.05`, because partitions are always 0.10 m thick.
- Example: 0.30 m outer walls around a room 5.00 m wide, then a partition. The partition's centre is at `0.15 + 5.00 + 0.05 = 5.20`.

## Fields

```text
{
  "sample": false,
  "lat": 48.8566, "lon": 2.3522,   decimal degrees; south and west are negative
  "date": "2026-06-21",            YYYY-MM-DD
  "minutes": 780,                  time of day in minutes since midnight, 0 to 1439
  "north": 0,                      direction of north on the plan, see below
  "ceiling": 2.5,                  ceiling height, 1.5 to 20
  "thickness": 0.3,                thickness of outer walls, 0.05 to 1.5
  "elevation": 0,                  height of this floor above the street
  "reflect": 0.5,                  wall colour: 0.3 dark, 0.5 medium, 0.65 light
  "sky": "clear",                  "clear", "partly" or "overcast"
  "walls": [], "openings": [], "roofs": [], "names": [], "plan": null
}
```

The values shown are the defaults to use when the plan says nothing. If the location is unknown, keep these coordinates (Paris) and tell the user to correct them in the site.

**`north`** is the angle, in degrees clockwise, from the top of the image to north: `0` if north is up, `90` if it points right, `180` down, `270` left. Read it from the north arrow. If there is none, use `0` and say it must be set.

### `walls`

```json
{ "id": "bottom", "kind": "wall", "ax": 8.9, "ay": 6.3, "bx": 0, "by": 6.3 }
```

- `id`: unique text. `(ax, ay)` is end A and `(bx, by)` is end B.
- `kind`:
  - `"wall"`: outer and thick load-bearing walls, using `thickness`;
  - `"partition"`: thin inner walls, 0.10 m;
  - `"obstacle"`: something outdoors that casts a shadow, such as a garden wall or a building. Add `"height"` in metres above the street. Obstacles never bound a room.
- Outer walls must form a **closed outline**: each one ends exactly where the next begins, with the same numbers.
- A partition ends **on the centre line** of the wall it meets. The wall it meets does not need to be split.
- Draw walls straight through doors and windows; openings are added separately. Never leave a gap for them.
- Draw a curved wall as several short straight ones. Slanted walls are fine.
- Leave out furniture, stairs, dimension lines and text.

Rooms are not listed: the site finds every area enclosed by walls. Two spaces with nothing between them are a single room. If the plan names them separately, as with a kitchen open to a living room, keep one room and give it both names. Do not invent a wall.

### `openings`

```json
{ "id": "bay", "wall": "bottom", "type": "window", "pos": 6.25, "width": 2.4, "sill": 0, "height": 2.15, "trans": 0.7, "overhang": 0 }
```

- `wall`: the `id` of the wall that holds it.
- `pos`: distance from **end A of that wall** to the **centre** of the opening, along the wall. This is the easiest value to get wrong: check which end is A. The opening must fit: `width / 2 <= pos <= wall length - width / 2`.
- `sill`: height of its bottom edge above the floor. `height`: height of the opening itself. `sill + height` must not exceed `ceiling`.
- `trans`: share of light let through.
- `overhang`: depth in metres of a balcony, canopy or eave just above it, otherwise `0`.

| Opening | `type` | `sill` | `height` | `trans` |
|---|---|---|---|---|
| Ordinary window | `window` | 0.9 | 1.25 | 0.7 |
| French window, patio door | `window` | 0 | 2.15 | 0.7 |
| Small bathroom window | `window` | 1.3 | 0.8 | 0.7 |
| Inner door or open doorway | `door` | 0 | 2.05 | 1 |
| Solid front door | `door` | 0 | 2.05 | 0 |

These are defaults: a size written on the plan always wins. For `trans`, use 0.8 for single glazing, 0.55 for triple glazing and 0.25 for frosted glass.

### `roofs`

Leave this list empty unless a section, an elevation or the user gives the shape of the roof.

```json
{ "id": "main", "shape": "gable", "x": 4.45, "y": 3.15, "angle": 0, "length": 8.9, "width": 6.3, "eave": 0.4, "low": 2.5, "high": 4.7 }
```

- `shape`: `"gable"` (two slopes), `"hip"` (four slopes), `"shed"` (one slope) or `"flat"`.
- `(x, y)` is the centre of the roof. `length` and `width` follow the centre lines of the outer walls; `eave` is how far the roof then sticks out on each side.
- `angle`: direction of `length` on the plan, in degrees clockwise from the right: `0` for a ridge running left to right, `90` for top to bottom. The ridge always follows `length`. A `"shed"` roof rises across its `width`: downwards on the plan at angle `0`, upwards at `180`, to the left at `90`, to the right at `270`.
- `low` and `high`: height of the roof above the floor, at the outer walls and at its highest point. `low` cannot be under `ceiling`.
- Cover an L-shaped house with two overlapping roofs.

### `names`

```json
{ "name": "Living room", "x": 2.65, "y": 3.15 }
```

One entry per room, with the name as written on the plan, in its own language. The point must be well inside the room, away from its walls. In an L-shaped room, choose a point in one of its arms.

## Method

1. Find the scale from a dimension, a scale bar or a room's area.
2. List the rooms with their clear sizes. Check that the sizes across the house add up, walls included.
3. Work out the centre lines, then write the outer walls clockwise from the top-left corner.
4. Add the partitions, then the openings wall by wall, then the names.
5. Read the north arrow.

## Check before answering

- [ ] The JSON parses, and every number is a plain number.
- [ ] The outer outline is closed, and every partition touches a wall at both ends.
- [ ] Each opening names an existing wall, fits on it, and is at the right place when measured from end A.
- [ ] Every window on the plan is present, on the correct side of the house.
- [ ] There is one name per enclosed room, and its point is inside.
- [ ] The areas you get match those on the plan to within about 5%. The site itself works on a 10 cm grid, so it may show slightly smaller areas.

If you can run code, compute the areas and draw the result to compare it with the plan.

## Full example

The plan shows 0.30 m outer walls and a north arrow pointing to the top right corner. A living room of 5.00 × 6.00 m is on the left. On the right are a bedroom of 3.50 × 3.40 m and, below it, a bathroom of 3.50 × 2.50 m. The living room has a patio door in the bottom wall, centred 2.65 m from the left. The other two rooms each have a window in the right-hand wall.

- Total width between centre lines: `0.15 + 5.00 + 0.10 + 3.50 + 0.15 = 8.90`.
- Total height: `0.15 + 3.40 + 0.10 + 2.50 + 0.15 = 6.30`.
- The bottom wall runs from right to left, so its end A is at `x = 8.90`. The patio door is therefore at `pos = 8.90 - 2.65 = 6.25`.

```json
{
  "sample": false,
  "lat": 48.8566, "lon": 2.3522,
  "date": "2026-06-21", "minutes": 780,
  "north": 45,
  "ceiling": 2.5, "thickness": 0.3, "elevation": 0,
  "reflect": 0.5, "sky": "clear",
  "walls": [
    { "id": "top", "kind": "wall", "ax": 0, "ay": 0, "bx": 8.9, "by": 0 },
    { "id": "right", "kind": "wall", "ax": 8.9, "ay": 0, "bx": 8.9, "by": 6.3 },
    { "id": "bottom", "kind": "wall", "ax": 8.9, "ay": 6.3, "bx": 0, "by": 6.3 },
    { "id": "left", "kind": "wall", "ax": 0, "ay": 6.3, "bx": 0, "by": 0 },
    { "id": "middle", "kind": "partition", "ax": 5.2, "ay": 0, "bx": 5.2, "by": 6.3 },
    { "id": "bed-bath", "kind": "partition", "ax": 5.2, "ay": 3.6, "bx": 8.9, "by": 3.6 }
  ],
  "openings": [
    { "id": "front-door", "wall": "top", "type": "door", "pos": 1, "width": 0.9, "sill": 0, "height": 2.05, "trans": 0, "overhang": 0 },
    { "id": "bay", "wall": "bottom", "type": "window", "pos": 6.25, "width": 2.4, "sill": 0, "height": 2.15, "trans": 0.7, "overhang": 0 },
    { "id": "bedroom-window", "wall": "right", "type": "window", "pos": 1.85, "width": 1.2, "sill": 0.9, "height": 1.25, "trans": 0.7, "overhang": 0 },
    { "id": "bathroom-window", "wall": "right", "type": "window", "pos": 4.95, "width": 0.6, "sill": 1.3, "height": 0.8, "trans": 0.7, "overhang": 0 },
    { "id": "bedroom-door", "wall": "middle", "type": "door", "pos": 2.9, "width": 0.8, "sill": 0, "height": 2.05, "trans": 1, "overhang": 0 },
    { "id": "bathroom-door", "wall": "middle", "type": "door", "pos": 4.3, "width": 0.8, "sill": 0, "height": 2.05, "trans": 1, "overhang": 0 }
  ],
  "names": [
    { "name": "Living room", "x": 2.65, "y": 3.15 },
    { "name": "Bedroom", "x": 7.05, "y": 1.85 },
    { "name": "Bathroom", "x": 7.05, "y": 4.95 }
  ],
  "plan": null
}
```
