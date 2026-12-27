import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { type Grove, type Project, type Wall, wallLength, wallThickness } from './model';
import { type Field, type Scene, planDir } from './sim';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ModelSim, isGlass } from './modelsim';
import type { Sun } from './sun';
import { L, Notice, compass } from './i18n';
import { BELTS, BELT_HALF, FAR_N, FAR_RINGS, LAND_N, REACH, type Solid, farPoint, farReach } from './near';
import { roofSolid, wallTop } from './roof';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';

export type UpAxis = 'y' | 'z';

/** Suit le tracé d'une pièce : déplacements et clics, ramenés au sol ; tol est l'équivalent de 12 pixels, en mètres. */
export interface Tracer { floor: number; top: number; move: (q: { x: number; y: number } | null, tol: number) => void; click: (q: { x: number; y: number }, tol: number) => void }
export interface Outline { pts: { x: number; y: number }[]; name: string; at: { x: number; y: number }; on: boolean }

export class View3D {
  private tracer: Tracer | null = null; private press: { x: number; y: number } | null = null; private outlines = new THREE.Group(); private pen = new THREE.Group();
  private renderer: THREE.WebGLRenderer; private scene = new THREE.Scene(); private cam = new THREE.PerspectiveCamera(45, 1, 0.05, 2000);
  private ctl: OrbitControls; private light = new THREE.DirectionalLight('#ffe2b0', 3); private hemi = new THREE.HemisphereLight('#dfeaff', '#8d93a0', 1.4);
  private house = new THREE.Group(); private sunG = new THREE.Group(); private overlay: THREE.Mesh | null = null; private ground: THREE.Mesh;
  private raw: THREE.Object3D | null = null; private holder = new THREE.Group();
  private box = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(10, 2.5, 8));
  model: ModelSim | null = null;
  private outer: THREE.Mesh | null = null; private outerShape: { f: Field; geo: THREE.BufferGeometry } | null = null;
  private mapMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null;
  private land: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null;
  private belts: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
  private near: THREE.Group | null = null; private trees: THREE.Group | null = null;
  private pending = false; private roof: THREE.MeshStandardMaterial[] = []; private roofOn = false;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    host.append(this.renderer.domElement);
    this.light.castShadow = true; this.light.shadow.mapSize.set(4096, 4096); this.light.shadow.bias = -0.0004; this.light.shadow.normalBias = 0.01;
    this.ground = new THREE.Mesh(new THREE.CircleGeometry(200, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#cdd6c8', roughness: 1, depthWrite: false }));
    // Terrain puis carte sont peints en premier et sans profondeur : quelques millimètres les séparent,
    // et la carte graphique ne saurait pas lequel est devant.
    this.ground.receiveShadow = true; this.ground.renderOrder = -2;
    this.scene.add(this.light, this.light.target, this.hemi, this.house, this.holder, this.sunG, this.ground, this.outlines, this.pen);
    this.ctl = new OrbitControls(this.cam, this.renderer.domElement);
    this.ctl.maxPolarAngle = Math.PI * 0.495; this.ctl.addEventListener('change', () => { this.surface(); this.render(); });
    new ResizeObserver(() => this.resize()).observe(host);
    const el = this.renderer.domElement;
    // Écouté avant OrbitControls, pour que la vue ne tourne pas quand on saisit la maison.
    host.addEventListener('pointerdown', (e) => {
      if (!this.mover || e.button !== 0 || !e.isPrimary) return;
      const at = this.grab(e); if (!at) return;
      this.ctl.enabled = false; this.held = { at, x: 0, z: 0 }; host.setPointerCapture(e.pointerId); el.style.cursor = 'grabbing';
    }, true);
    host.addEventListener('pointermove', (e) => {
      if (!this.mover) return;
      const h = this.held; if (!h) { if (!e.buttons) el.style.cursor = this.grab(e) ? 'grab' : 'pointer'; return; }
      // Le point saisi reste sous le pointeur, à la même hauteur.
      const q = this.ray(e).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -h.at.y), new THREE.Vector3()); if (!q || q.distanceTo(this.cam.position) > 1500) return;
      const dx = q.x - h.at.x, dz = q.z - h.at.z; h.x += dx; h.z += dz; this.slide(dx, dz);
    });
    const drop = () => { const h = this.held; if (!h) return; this.held = null; this.press = null; this.ctl.enabled = true; el.style.cursor = 'grab'; if (Math.hypot(h.x, h.z) > 0.01) this.mover?.(h.x, h.z); };
    host.addEventListener('pointerup', drop); host.addEventListener('pointercancel', drop);
    el.addEventListener('pointerdown', (e) => { this.press = e.button === 0 && e.isPrimary ? { x: e.clientX, y: e.clientY } : null; });
    el.addEventListener('pointermove', (e) => { if (this.tracer && !e.buttons) { const a = this.aim(e); this.tracer.move(a?.q ?? null, a?.tol ?? 0); } });
    el.addEventListener('pointerleave', () => this.tracer?.move(null, 0));
    // Un clic pose un angle ; un glissement tourne la vue comme d'habitude.
    el.addEventListener('pointerup', (e) => { const p = this.press; this.press = null; if (this.mover && !this.held && p && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= 5) { this.putAt(e); return; } if (!this.tracer || !p || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) return; const a = this.aim(e); if (a) this.tracer.click(a.q, a.tol); });
  }
  private resize() { const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return; this.renderer.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); this.render(); }
  /** Le premier plan le plus proche dépend du recul : trop près, le relief lointain manquerait de précision et scintillerait. */
  private lens() {
    const near = Math.max(0.05, Math.min(5, this.cam.position.distanceTo(this.ctl.target) * 0.01)), far = this.belts.length ? 80000 : 2000;
    if (this.cam.far === far && Math.abs(near / this.cam.near - 1) < 0.1) return;
    this.cam.near = near; this.cam.far = far; this.cam.updateProjectionMatrix();
  }
  render() { if (this.pending) return; this.pending = true; requestAnimationFrame(() => { this.pending = false; if (this.host.clientWidth) this.lens(), this.renderer.render(this.scene, this.cam); }); }

  fit() {
    const c = this.box.getCenter(new THREE.Vector3()), r = Math.max(4, this.box.getSize(new THREE.Vector3()).length() / 2);
    this.ctl.target.copy(c);
    const k = Math.max(1, 1.3 / this.cam.aspect);
    this.cam.position.set(c.x + r * 0.7 * k, c.y + r * 2.4 * k, c.z + r * 1.7 * k); this.ctl.update(); this.render();
  }

  private ray(e: PointerEvent) { const r = this.renderer.domElement.getBoundingClientRect(), c = new THREE.Raycaster(); c.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.cam); return c; }
  private mover: ((dx: number, dz: number) => void) | null = null; private held: { at: THREE.Vector3; x: number; z: number } | null = null;
  /** Active le déplacement de la maison sur le terrain ; done reçoit le trajet, en mètres du plan, une fois la maison lâchée. */
  moving(done: ((dx: number, dz: number) => void) | null) { this.mover = done; this.held = null; this.ctl.enabled = true; this.renderer.domElement.style.cursor = ''; }
  /** Point de la maison sous le pointeur, avec une marge pour la saisir même de loin. */
  private grab(e: PointerEvent) {
    const m = (this.cam.position.distanceTo(this.box.getCenter(new THREE.Vector3())) * 2 * Math.tan((this.cam.fov * Math.PI) / 360) * 10) / this.host.clientHeight;
    return this.ray(e).ray.intersectBox(this.box.clone().expandByScalar(m), new THREE.Vector3());
  }
  private putAt(e: PointerEvent) {
    const q = this.ray(e).intersectObjects(this.land ? [this.land, ...this.belts] : [this.ground])[0]?.point; if (!q) return;
    const c = this.box.getCenter(new THREE.Vector3()), x = q.x - c.x, z = q.z - c.z; this.slide(x, z); this.mover?.(x, z);
  }
  /** Avance la maison de (dx, dz) à l'écran. Elle reste à l'origine de la scène : c'est le terrain et la caméra qui reculent ensemble. */
  slide(dx: number, dz: number) {
    for (const o of [this.mapMesh, this.land, ...this.belts, this.near, this.trees, this.cam, ...this.house.children.filter((c) => c.userData.fixed)]) if (o) { o.position.x -= dx; o.position.z -= dz; }
    this.ctl.target.x -= dx; this.ctl.target.z -= dz; this.slid.x += dx; this.slid.z += dz; this.ctl.update(); this.render();
  }
  /** Recul du terrain depuis qu'il a été posé. */
  private slid = { x: 0, z: 0 };

  private aim(e: PointerEvent) {
    const t = this.tracer, r = this.renderer.domElement.getBoundingClientRect(); if (!t || !this.model) return null;
    const cast = this.ray(e), q = this.model.pick(cast.ray, t.top, t.floor); if (!q) return null;
    const d = this.cam.position.distanceTo(new THREE.Vector3(q.x, t.floor, q.y));
    return { q, tol: (d * 2 * Math.tan((this.cam.fov * Math.PI) / 360) * 12) / r.height };
  }
  /** Commence ou arrête un tracé ; la vue passe à la verticale pour bien voir les murs. */
  trace(t: Tracer | null) {
    const first = t && !this.tracer; this.tracer = t; this.renderer.domElement.style.cursor = t ? 'crosshair' : ''; if (!t) this.setPen([], 0);
    if (!first) return;
    const c = this.box.getCenter(new THREE.Vector3()), s = this.box.getSize(new THREE.Vector3()), k = Math.tan((this.cam.fov * Math.PI) / 360);
    this.ctl.target.set(c.x, t.floor, c.z); this.cam.position.set(c.x, t.top + (Math.max(s.z, s.x / this.cam.aspect) * 0.62) / k, c.z + 0.01); this.ctl.update(); this.render();
  }
  /** Contours et noms des pièces du niveau affiché. */
  setOutlines(list: Outline[], y: number) {
    clear(this.outlines);
    for (const o of list) {
      this.outlines.add(ribbon([...o.pts, o.pts[0]], y + 0.04, o.on ? '#1d4ed8' : '#22304a', o.on ? 0.09 : 0.05));
      const t = tag(o.name, o.on ? '#1d4ed8' : '#22304a'); t.position.set(o.at.x, y + 0.3, o.at.y); this.outlines.add(t);
    }
    this.render();
  }
  /** Tracé en cours : angles posés, puis point visé. */
  setPen(pts: { x: number; y: number }[], y: number, close = false) {
    clear(this.pen);
    if (pts.length > 1) this.pen.add(ribbon(pts, y + 0.05, '#1d4ed8', 0.06));
    pts.forEach((p, i) => { const m = new THREE.Mesh(new THREE.CircleGeometry(close && i === 0 ? 0.2 : 0.1, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#1d4ed8', depthTest: false, transparent: true })); m.position.set(p.x, y + 0.06, p.y); m.renderOrder = 9; this.pen.add(m); });
    this.render();
  }

  dolly(f: number) { this.cam.position.sub(this.ctl.target).divideScalar(f).add(this.ctl.target); this.ctl.update(); this.render(); }

  /** Hauteur du terrain plat, qui sert aussi de niveau zéro au terrain en relief. */
  private level = -0.03;
  /** Terrain en relief autour du point (x, z), et paysage au loin ; null pour un sol plat. Sans paysage, le grand disque passe dessous, en arrière-plan. */
  setLand(h: Float32Array | null, far: Float32Array | null, x = 0, z = 0, north = 0, lift: (x: number, z: number) => number = () => 0) {
    // La carte épouse le terrain : elle est à reposer s'il change.
    if (this.land || h) this.dropMap();
    if (this.land) { this.scene.remove(this.land); this.land.geometry.dispose(); this.land.material.dispose(); this.land = null; }
    if (h) {
      const geo = new THREE.PlaneGeometry(2 * REACH, 2 * REACH, LAND_N - 1, LAND_N - 1).rotateX(-Math.PI / 2), pos = geo.attributes.position; for (let c = 0; c < h.length; c++) pos.setY(c, h[c]);
      geo.computeVertexNormals();
      // Repoussé d'un rien en profondeur, pour que les cartes de soleil posées dessus restent visibles.
      this.land = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#c3cfba', roughness: 1, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 4 }));
      this.land.receiveShadow = this.land.castShadow = true; this.land.position.set(x, this.level, z); this.land.rotation.y = (-north * Math.PI) / 180; this.scene.add(this.land);
    }
    this.setFar(h && far, x, z, north);
    this.slid = { x: 0, z: 0 }; this.lift = lift; this.settle(h ? Math.min(...h) : 0); this.surface(); this.render();
  }
  private setFar(h: Float32Array | null, x: number, z: number, north: number) {
    for (const m of this.belts) { this.scene.remove(m); m.geometry.dispose(); m.material.map?.dispose(); m.material.dispose(); }
    this.belts = []; this.ground.visible = !h; this.ctl.maxDistance = h ? 9000 : Infinity;
    // La brume adoucit les lointains et cache la fin du terrain ; elle ne touche pas la maison.
    this.scene.fog = h ? new THREE.Fog(this.scene.background instanceof THREE.Color ? this.scene.background : '#cfe0f2', 4000, 27000) : null;
    if (!h) return;
    const xy = Array.from({ length: FAR_N }, (_, k) => farPoint(k)), pos = new Float32Array(h.length * 3), all = new THREE.BufferGeometry();
    for (let j = 0, c = 0; j < FAR_RINGS; j++) { const r = farReach(j); for (const [a, b] of xy) { pos[c * 3] = a * r; pos[c * 3 + 1] = h[c]; pos[c * 3 + 2] = b * r; c++; } }
    const faces = (a: number, b: number) => { const out: number[] = []; for (let j = a; j < b; j++) for (let k = 0; k < FAR_N; k++) { const p = j * FAR_N + k, q = j * FAR_N + ((k + 1) % FAR_N); out.push(p, q, p + FAR_N, q, q + FAR_N, p + FAR_N); } return out; };
    all.setAttribute('position', new THREE.BufferAttribute(pos, 3)); all.setIndex(faces(0, FAR_RINGS - 1)); all.computeVertexNormals();
    this.belts = BELT_HALF.map((half, i) => {
      const a = BELTS[i] * FAR_N, b = (BELTS[i + 1] + 1) * FAR_N, geo = new THREE.BufferGeometry(), uv = new Float32Array((b - a) * 2);
      for (let c = a; c < b; c++) { uv[(c - a) * 2] = 0.5 + pos[c * 3] / (2 * half); uv[(c - a) * 2 + 1] = 0.5 - pos[c * 3 + 2] / (2 * half); }
      geo.setAttribute('position', new THREE.BufferAttribute(pos.slice(a * 3, b * 3), 3)); geo.setAttribute('normal', new THREE.BufferAttribute((all.attributes.normal.array as Float32Array).slice(a * 3, b * 3), 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(faces(0, BELTS[i + 1] - BELTS[i]));
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#c3cfba', roughness: 1 }));
      m.position.set(x, this.level, z); m.rotation.y = (-north * Math.PI) / 180; this.scene.add(m); return m;
    });
  }
  /** Habille une couronne du terrain lointain avec la carte, ou lui rend sa couleur unie. */
  setFarMap(i: number, canvas: HTMLCanvasElement | null) {
    const m = this.belts[i]?.material; if (!m) return;
    if (canvas && m.map) m.map.needsUpdate = true;
    else if (canvas) { m.map = new THREE.CanvasTexture(canvas); m.map.colorSpace = THREE.SRGBColorSpace; m.map.anisotropy = 8; m.needsUpdate = true; }
    else if (m.map) { m.map.dispose(); m.map = null; m.needsUpdate = true; }
    m.color.set(canvas ? '#ffffff' : '#c3cfba'); this.render();
  }
  get hasFar() { return this.belts.length > 0; }
  private low = 0; private lift: (x: number, z: number) => number = () => 0;
  /** Garde la caméra au-dessus du terrain, sinon on passe sous la montagne en tournant ; de loin, garde aussi la maison en vue par-dessus les collines. */
  private surface() {
    if (!this.land) return;
    const c = this.cam.position, t = this.ctl.target, d = c.distanceTo(t), at = (f: number) => this.level + this.lift(t.x + (c.x - t.x) * f + this.slid.x, t.z + (c.z - t.z) * f + this.slid.z);
    let y = at(1) + 2;
    if (d > 200) for (let f = 0.1; f <= 1; f += 0.05) y = Math.max(y, t.y + (at(f) + d * 0.02 * f - t.y) / f);
    if (c.y < y - 0.01) { c.y = y; this.ctl.update(); }
  }
  private settle(low = this.low) { this.low = low; this.ground.position.y = this.level + (this.land ? low - 0.5 : 0); for (const m of [this.land, ...this.belts]) if (m) m.position.y = this.level; }
  /** Pose la carte au sol, centrée sur le point (x, z) et tournée vers le nord. À rappeler quand le dessin de la carte change. */
  setMap(canvas: HTMLCanvasElement | null, half = 0, x = 0, z = 0, north = 0) {
    if (this.land) this.land.material.color.set(canvas ? '#ffffff' : '#c3cfba');
    if (!canvas) { this.dropMap(); this.render(); return; }
    if (!this.mapMesh) {
      const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
      this.mapMesh = new THREE.Mesh(this.land ? this.land.geometry.clone() : new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 1, depthWrite: false, ...(this.land ? { polygonOffset: true, polygonOffsetFactor: 0.75, polygonOffsetUnits: 2 } : {}) }));
      // Sur un terrain en relief, la carte se peint juste après lui.
      this.mapMesh.receiveShadow = true; this.mapMesh.renderOrder = this.land ? 1 : -1; this.scene.add(this.mapMesh);
    }
    if (this.land) this.mapMesh.scale.setScalar(1); else this.mapMesh.scale.set(half * 2, 1, half * 2); this.mapMesh.rotation.y = (-north * Math.PI) / 180;
    this.mapMesh.position.set(x, this.level + 0.008, z); this.mapMesh.material.map!.needsUpdate = true;
    this.render();
  }
  private dropMap() { const m = this.mapMesh; if (!m) return; this.scene.remove(m); m.geometry.dispose(); m.material.map?.dispose(); m.material.dispose(); this.mapMesh = null; }
  /** Volumes des bâtiments voisins, translucides pour ne pas cacher la maison. */
  setNear(solids: Solid[] | null, x = 0, z = 0, north = 0) {
    if (this.near) { this.scene.remove(this.near); clear(this.near); this.near = null; }
    if (solids?.length) {
      const g = (this.near = new THREE.Group()), geos: THREE.BufferGeometry[] = [];
      for (const s of solids) {
        // Un contour contenu dans un autre est une cour.
        const path = s.rings.map((q) => q.map(([a, b]) => new THREE.Vector2(a, b))), outer = path.filter((q) => !path.some((o) => o !== q && within(q[0], o)));
        for (const o of outer) {
          const shape = new THREE.Shape(o); shape.holes.push(...path.filter((q) => q !== o && within(q[0], o)).map((q) => new THREE.Path(q)));
          const low = this.land ? s.base - 8 : Math.min(0, s.base), geo = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.1, s.top - low), bevelEnabled: false }); geo.rotateX(Math.PI / 2); geo.translate(0, s.top, 0); geos.push(geo);
        }
      }
      const m = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ color: '#b9c2cf', roughness: 1, transparent: true, opacity: 0.45, depthWrite: false })); geos.forEach((q) => q.dispose());
      m.castShadow = true; m.renderOrder = 5; g.add(m); g.position.set(x, this.level, z); g.rotation.y = (-north * Math.PI) / 180; this.scene.add(g);
    }
    this.render();
  }
  /** Arbres du pinceau ; (x, z) décale le plan dans la scène. */
  setTrees(forest: Grove[], x = 0, z = 0, lift: (x: number, y: number) => number = () => 0) {
    if (this.trees) { this.scene.remove(this.trees); clear(this.trees); this.trees = null; }
    if (forest.length) {
      // Chaque bouquet se compose de houppiers serrés, disposés en spirale pour remplir le disque.
      const at: THREE.Matrix4[] = [], foot: THREE.Matrix4[] = [], q = new THREE.Quaternion();
      for (const g of forest) {
        const c = Math.max(0.4, Math.min(g.r, g.h * 0.3, 4)), n = Math.min(40, Math.max(1, Math.round((g.r / c) ** 2 * 1.3)));
        for (let k = 0; k < n; k++) {
          const d = n === 1 ? 0 : (g.r - c * 0.8) * Math.sqrt((k + 0.5) / n), a = k * 2.4 + g.x, px = g.x + x + Math.cos(a) * d, pz = g.y + z + Math.sin(a) * d, up = lift(px, pz);
          at.push(new THREE.Matrix4().compose(new THREE.Vector3(px, up + g.h * 0.58, pz), q, new THREE.Vector3(c, g.h * 0.42, c)));
          foot.push(new THREE.Matrix4().compose(new THREE.Vector3(px, up + g.h * 0.15, pz), q, new THREE.Vector3(c * 0.12, g.h * 0.3, c * 0.12)));
        }
      }
      const make = (geo: THREE.BufferGeometry, color: string, m: THREE.Matrix4[]) => { const i = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true }), m.length); m.forEach((v, k) => i.setMatrixAt(k, v)); i.castShadow = i.receiveShadow = true; i.frustumCulled = false; return i; };
      this.trees = new THREE.Group(); this.trees.add(make(new THREE.IcosahedronGeometry(1, 1), '#5f8f5a', at), make(new THREE.CylinderGeometry(1, 1, 1, 6), '#7a5c43', foot));
      this.trees.position.y = this.level; this.scene.add(this.trees);
    }
    this.render();
  }
  /** Montre ou retire le plafond de la maison tracée ; il porte son ombre dans les deux cas. */
  showRoof(on: boolean) {
    this.roofOn = on;
    for (const m of this.roof) m.colorWrite = m.depthWrite = on;
    this.render();
  }
  /** Tourne la caméra avec les points cardinaux : à l'écran, c'est la maison qui pivote. */
  turn(deg: number) { this.cam.position.sub(this.ctl.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), (-deg * Math.PI) / 180).add(this.ctl.target); this.ctl.update(); this.render(); }
  /** Garde l'angle de vue et recentre la caméra sur une hauteur. */
  focus(y: number) { const d = y - this.ctl.target.y; this.ctl.target.y += d; this.cam.position.y += d; this.ctl.update(); this.render(); }

  build(p: Project, s: Scene | null) {
    clear(this.house); this.roof = [];
    // Le plafond et le toit portent leur ombre même sans être dessinés, pour garder la vue plongeante.
    const lid = (color: string) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 1, colorWrite: this.roofOn, depthWrite: this.roofOn, side: THREE.DoubleSide }); this.roof.push(m); return m; };
    const roofs = p.roofs.map((r) => roofSolid(r, p)), upper = lid('#f5f3ee');
    const wallMat = new THREE.MeshStandardMaterial({ color: '#f5f3ee', roughness: 0.95 }), obst = new THREE.MeshStandardMaterial({ color: '#a4adb9', roughness: 1 });
    const glass = new THREE.MeshStandardMaterial({ color: '#8fd0f2', transparent: true, opacity: 0.28, roughness: 0.1, depthWrite: false });
    const H = p.ceiling;
    const add = (w: Wall, a: number, b: number, y0: number, y1: number, th: number, mat: THREE.Material, shadow = true, off = 0) => {
      if (b - a < 0.002 || y1 - y0 < 0.002) return;
      const len = wallLength(w), ux = (w.bx - w.ax) / len, uy = (w.by - w.ay) / len, m = new THREE.Mesh(new THREE.BoxGeometry(b - a, y1 - y0, th), mat), mid = (a + b) / 2;
      m.position.set(w.ax + ux * mid - uy * off, (y0 + y1) / 2, w.ay + uy * mid + ux * off); m.rotation.y = -Math.atan2(uy, ux);
      m.castShadow = shadow; m.receiveShadow = shadow; this.house.add(m);
    };
    for (const w of p.walls) {
      const len = wallLength(w), th = wallThickness(p, w); if (len < 0.05) continue;
      if (w.kind === 'obstacle') { add(w, 0, len, -p.elevation, (w.height ?? 6) - p.elevation, th, obst); this.house.children.at(-1)!.userData.fixed = true; continue; }
      // Les murs débordent d'une demi-épaisseur pour fermer les angles.
      const top = wallTop(p, w, roofs); if (top > H + 0.01) add(w, -th / 2, len + th / 2, H, top, th, upper);
      const ops = p.openings.filter((o) => o.wall === w.id).sort((a, b) => a.pos - b.pos);
      let at = -th / 2;
      for (const o of ops) {
        const a = Math.max(at, o.pos - o.width / 2), b = Math.min(len, o.pos + o.width / 2), hi = Math.min(H, o.sill + o.height);
        if (b <= a) continue;
        add(w, at, a, 0, H, th, wallMat); add(w, a, b, 0, o.sill, th, wallMat); add(w, a, b, hi, H, th, wallMat);
        if (o.trans <= 0) add(w, a, b, o.sill, hi, th * 0.4, obst); else if (o.type === 'window') add(w, a, b, o.sill, hi, 0.02, glass, false);
        if (o.overhang > 0 && s) {
          const len2 = wallLength(w), nx = -(w.by - w.ay) / len2, ny = (w.bx - w.ax) / len2, mx = w.ax + ((w.bx - w.ax) * o.pos) / len2, my = w.ay + ((w.by - w.ay) * o.pos) / len2;
          const g = s.grid, d = th / 2 + g.res * 2, i = Math.floor((mx + nx * d - g.x0) / g.res), j = Math.floor((my + ny * d - g.y0) / g.res);
          const out = g.label[j * g.nx + i] > 0 ? -1 : 1;
          add(w, a - 0.5, b + 0.5, hi, hi + 0.08, o.overhang, obst, true, out * (th / 2 + o.overhang / 2));
        }
        at = b;
      }
      add(w, at, len + th / 2, 0, H, th, wallMat);
    }
    if (s) {
      const g = s.grid, pos: number[] = [];
      for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx;) {
        if (g.label[j * g.nx + i] === 0) { i++; continue; }
        const i0 = i; while (i < g.nx && g.label[j * g.nx + i] !== 0) i++;
        const x0 = g.x0 + i0 * g.res, x1 = g.x0 + i * g.res, z0 = g.y0 + j * g.res, z1 = z0 + g.res;
        pos.push(x0, 0, z0, x0, 0, z1, x1, 0, z1, x0, 0, z0, x1, 0, z1, x1, 0, z0);
      }
      if (s.rooms.length) {
        const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
        const floor = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#d9cdb9', roughness: 1 })); floor.receiveShadow = true;
        const roof = new THREE.Mesh(geo, lid('#b9c1cd')); /* Sous un toit, le plafond ne doit pas dépasser des versants. */ roof.position.y = H + (roofs.length ? -0.02 : 0.02); roof.castShadow = true;
        this.house.add(floor, roof);
      }
    }
    for (const r of roofs) { const m = new THREE.Mesh(new ConvexGeometry(r.pts.map((q) => new THREE.Vector3(q.x, q.z + 0.04, q.y))), lid('#b5654a')); /* Quatre centimètres de couverture, au-dessus du haut des murs. */ m.castShadow = m.receiveShadow = true; this.house.add(m); }
    if (!this.raw) { this.box.makeEmpty(); for (const w of p.walls) if (w.kind !== 'obstacle') { this.box.expandByPoint(new THREE.Vector3(w.ax, 0, w.ay)); this.box.expandByPoint(new THREE.Vector3(w.bx, H, w.by)); } for (const r of roofs) for (const q of r.pts) this.box.expandByPoint(new THREE.Vector3(q.x, q.z, q.y)); if (this.box.isEmpty()) this.box.set(new THREE.Vector3(0, 0, 0), new THREE.Vector3(10, 2.5, 8)); }
    this.level = -Math.max(0.03, p.elevation); this.settle();
    this.render();
  }

  async load(file: File): Promise<void> {
    const ext = file.name.split('.').pop()!.toLowerCase(), buf = await file.arrayBuffer();
    let o: THREE.Object3D;
    if (ext === 'glb' || ext === 'gltf') { const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js'); o = (await new GLTFLoader().parseAsync(ext === 'glb' ? buf : new TextDecoder().decode(buf), '')).scene; }
    else if (ext === 'obj') { const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js'); o = new OBJLoader().parse(new TextDecoder().decode(buf)); }
    else if (ext === 'stl') { const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js'); o = new THREE.Mesh(new STLLoader().parse(buf), new THREE.MeshStandardMaterial({ color: '#f1efe9' })); }
    else throw new Notice(L('Format 3D non pris en charge. Utilisez un fichier GLB, glTF, OBJ ou STL.', 'Unsupported 3D format. Use a GLB, glTF, OBJ or STL file.'));
    this.raw = o;
  }
  /** Applique l'unité et l'axe vertical, puis prépare le lancer de rayons. Renvoie la hauteur du modèle. */
  place(scale: number, up: UpAxis): THREE.Box3 {
    clear(this.holder, false);
    const wrap = new THREE.Group(); wrap.add(this.raw!); wrap.scale.setScalar(scale); if (up === 'z') wrap.rotation.x = -Math.PI / 2;
    wrap.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(wrap); wrap.position.set(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    this.holder.add(wrap);
    this.model = new ModelSim(this.holder);
    this.raw!.traverse((m) => { const q = m as THREE.Mesh; if (!q.isMesh) return; const mats = Array.isArray(q.material) ? q.material : [q.material]; q.castShadow = !(mats.every(isGlass) || /glass|glazing|verre|vitre|vitrage/i.test(q.name)); q.receiveShadow = true; mats.forEach((k) => { k.side = THREE.DoubleSide; k.shadowSide = THREE.DoubleSide; }); });
    this.box.copy(this.model.box); this.level = -0.02; this.settle();
    return this.box;
  }
  /** Surface du terrain, qui épouse les terrasses et les marches d'un modèle importé. */
  private terrain(f: Field): THREE.BufferGeometry {
    const o = this.outerShape?.f;
    if (o && o.h === f.h && o.nx === f.nx && o.ny === f.ny && o.res === f.res && o.x0 === f.x0 && o.y0 === f.y0) return this.outerShape!.geo;
    this.outerShape?.geo.dispose();
    const w = f.nx * f.res, h = f.ny * f.res, geo = f.h ? new THREE.PlaneGeometry(w, h, f.nx, f.ny) : new THREE.PlaneGeometry(w, h);
    geo.rotateX(-Math.PI / 2); geo.translate(f.x0 + w / 2, 0, f.y0 + h / 2);
    if (f.h) {
      const pos = geo.attributes.position;
      for (let j = 0, k = 0; j <= f.ny; j++) for (let i = 0; i <= f.nx; i++, k++) {
        let y = -Infinity;
        for (const [a, b] of [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]]) if (a >= 0 && b >= 0 && a < f.nx && b < f.ny && f.mask[b * f.nx + a]) y = Math.max(y, f.h[b * f.nx + a]);
        pos.setY(k, y === -Infinity ? 0 : y);
      }
    }
    this.outerShape = { f, geo };
    return geo;
  }
  size() { return this.raw ? new THREE.Box3().setFromObject(this.raw).getSize(new THREE.Vector3()) : new THREE.Vector3(); }
  unload() { this.raw = null; this.model = null; clear(this.holder); }
  /** Coupe le modèle au-dessus de cette hauteur à l'affichage ; les ombres gardent le toit. */
  cut(y: number | null) {
    const planes = y === null ? null : [new THREE.Plane(new THREE.Vector3(0, -1, 0), y)];
    this.renderer.localClippingEnabled = true;
    this.raw?.traverse((m) => { const q = m as THREE.Mesh; if (q.isMesh) (Array.isArray(q.material) ? q.material : [q.material]).forEach((k) => { k.clippingPlanes = planes; k.clipShadows = false; k.needsUpdate = true; }); });
    this.render();
  }

  update(p: Project, sun: Sun, path: Sun[], ov: { canvas: HTMLCanvasElement; field: Field; y: number } | null, flat: boolean, gridY: number | null, outer: { canvas: HTMLCanvasElement; field: Field } | null, hidden = false) {
    this.house.visible = !this.raw; this.holder.visible = !!this.raw;
    const c = this.box.getCenter(new THREE.Vector3()), r = Math.max(3, this.box.getSize(new THREE.Vector3()).length() / 2 + 0.5), up = sun.alt > 0 && !hidden, d = ModelSim.dir(sun, p.north);
    const s = Math.max(0, Math.sin(sun.alt)), low = Math.max(0, 1 - s / 0.35);
    // Avec des voisins, l'ombre se calcule sur un plus grand carré, et de plus loin.
    const far = Math.max(this.near || this.trees || this.land ? 300 : 60, r * 3), wide = this.near || this.trees || this.land ? r + 45 : r;
    this.light.position.copy(c).addScaledVector(d, far); this.light.target.position.copy(c);
    const sc = this.light.shadow.camera; sc.left = sc.bottom = -wide; sc.right = sc.top = wide; sc.near = 0.5; /* L'ombre s'étire quand le soleil est bas. */ sc.far = far + Math.max(r * 2, Math.min(80, (this.box.getSize(new THREE.Vector3()).y + 1) / Math.max(0.05, Math.sin(sun.alt)))) + (wide - r);
    this.light.shadow.bias = -0.03 / (sc.far - sc.near); sc.updateProjectionMatrix();
    this.light.intensity = up && p.sky !== 'overcast' && !flat ? (p.sky === 'partly' ? 1.8 : 3.4) * Math.min(1, s * 8 + 0.3) * (1 - 0.5 * s) : 0;
    this.light.color.set('#fff1d6').lerp(new THREE.Color('#ff9d4a'), low * 0.8);
    this.hemi.intensity = flat ? 3 : up ? 2.4 - 0.5 * s : 0.5;
    const night = new THREE.Color('#1c2740'), dayC = new THREE.Color('#cfe0f2'), dusk = new THREE.Color('#efd3b8');
    this.scene.background = !up ? night : dayC.lerp(dusk, low * 0.7); this.scene.fog?.color.copy(this.scene.background as THREE.Color);
    clear(this.sunG);
    const R = r * 1.45, at = (q: Sun) => c.clone().setY(0).addScaledVector(ModelSim.dir(q, p.north), R);
    if (path.length > 1) this.sunG.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path.map(at)), 80, r * 0.009, 6), new THREE.MeshBasicMaterial({ color: '#f0a020' })));
    if (up) { const m = new THREE.Mesh(new THREE.SphereGeometry(r * 0.055, 24, 16), new THREE.MeshBasicMaterial({ color: '#ffb629' })); m.position.copy(at(sun)); this.sunG.add(m); }
    compass().forEach((t, i) => { const [dx, dz] = planDir((i * Math.PI) / 2, p.north), l = letter(t, i ? '#33415c' : '#b3261e'); l.position.set(c.x + dx * R, this.level + r * 0.08, c.z + dz * R); l.scale.setScalar(r * 0.17); this.sunG.add(l); });
    if (gridY !== null) this.sunG.add(northGrid(R * 0.97, p.north, c.x, gridY + 0.025, c.z));
    if (this.overlay) { this.scene.remove(this.overlay); const m = this.overlay.material as THREE.MeshBasicMaterial; m.map?.dispose(); m.dispose(); this.overlay.geometry.dispose(); this.overlay = null; }
    if (this.outer) { this.scene.remove(this.outer); const m = this.outer.material as THREE.MeshBasicMaterial; m.map?.dispose(); m.dispose(); this.outer = null; }
    if (this.mapMesh) this.mapMesh.position.y = this.level + 0.008;
    // En mode Soleil, les vraies ombres de la scène suffisent.
    if (outer && flat) {
      const tex = new THREE.CanvasTexture(outer.canvas); tex.colorSpace = THREE.SRGBColorSpace;
      this.outer = new THREE.Mesh(this.terrain(outer.field), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: this.mapMesh ? 0.65 : 0.85 }));
      if (!outer.field.h) this.outer.position.y = this.level + 0.02; else if (this.land) { this.outer.position.y = 0.02; this.outer.renderOrder = 2; }
      this.scene.add(this.outer);
    }
    if (ov) {
      const f = ov.field, w = f.nx * f.res, h = f.ny * f.res, tex = new THREE.CanvasTexture(ov.canvas); tex.colorSpace = THREE.SRGBColorSpace;
      this.overlay = new THREE.Mesh(new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: flat ? 1 : p.sky === 'overcast' ? 0 : 0.7 }));
      this.overlay.position.set(f.x0 + w / 2, ov.y + 0.012, f.y0 + h / 2); this.scene.add(this.overlay);
    }
    this.render();
  }
}
/** Quadrillage d'un mètre aligné sur le nord, avec l'axe nord (rouge) et sud (gris) au sol. */
function northGrid(R: number, north: number, x: number, y: number, z: number) {
  const g = new THREE.Group(), n = Math.floor(R), pts: number[] = [];
  for (let i = -n; i <= n; i++) { const h = Math.sqrt(R * R - i * i); pts.push(i, 0, -h, i, 0, h, -h, 0, i, h, 0, i); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#3c547c', transparent: true, opacity: 0.4, depthWrite: false })));
  for (const [s, color] of [[-1, '#b3261e'], [1, '#33415c']] as const) { const m = new THREE.Mesh(new THREE.PlaneGeometry(0.07, R).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color })); m.position.set(0, 0.004, (s * R) / 2); g.add(m); }
  g.position.set(x, y, z); g.rotation.y = (-north * Math.PI) / 180;
  return g;
}
/** Bande plate le long d'une ligne, visible à travers les meubles. */
function ribbon(pts: { x: number; y: number }[], y: number, color: string, half: number) {
  const pos: number[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], l = Math.hypot(b.x - a.x, b.y - a.y); if (l < 1e-6) continue;
    const ux = ((b.x - a.x) / l) * half, uy = ((b.y - a.y) / l) * half, q = [[a.x - ux - uy, a.y - uy + ux], [b.x + ux - uy, b.y + uy + ux], [b.x + ux + uy, b.y + uy - ux], [a.x - ux + uy, a.y - uy - ux]];
    for (const k of [0, 1, 2, 0, 2, 3]) pos.push(q[k][0], y, q[k][1]);
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthTest: false, transparent: true })); m.renderOrder = 8; m.frustumCulled = false;
  return m;
}
/** Nom de pièce, de taille constante à l'écran. */
function tag(t: string, color: string) {
  const c = document.createElement('canvas'), x = c.getContext('2d')!, font = '600 40px system-ui, sans-serif'; x.font = font;
  const w = (c.width = Math.ceil(Math.min(700, x.measureText(t).width) + 24)); c.height = 60;
  x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 9; x.lineJoin = 'round'; x.strokeStyle = '#fff'; x.strokeText(t, w / 2, 31, 700); x.fillStyle = color; x.fillText(t, w / 2, 31, 700);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false })); s.renderOrder = 11; s.scale.set((0.032 * w) / 60, 0.032, 1);
  return s;
}
function letter(t: string, color: string) {
  const c = document.createElement('canvas'); c.width = c.height = 96; const x = c.getContext('2d')!;
  x.font = '700 66px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 10; x.strokeStyle = '#fff'; x.strokeText(t, 48, 50); x.fillStyle = color; x.fillText(t, 48, 50);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false })); s.renderOrder = 10;
  return s;
}
function within(q: THREE.Vector2, o: THREE.Vector2[]) { let on = false; for (let i = 0, j = o.length - 1; i < o.length; j = i++) if (o[i].y > q.y !== o[j].y > q.y && q.x < ((o[j].x - o[i].x) * (q.y - o[i].y)) / (o[j].y - o[i].y) + o[i].x) on = !on; return on; }
function clear(g: THREE.Object3D, dispose = true) {
  if (dispose) g.traverse((o) => { const m = o as THREE.Mesh; if (!m.material) return; if (!(o instanceof THREE.Sprite)) m.geometry.dispose(); (Array.isArray(m.material) ? m.material : [m.material]).forEach((k) => { (k as THREE.MeshBasicMaterial).map?.dispose(); k.dispose(); }); });
  g.clear();
}
