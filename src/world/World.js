import * as THREE from 'three';
import { configureAlphaCoverage } from '../core/alphaCoverage.js';
import { parseOSM, pointInPolygon, areaTest } from './osm.js';
import { paintMap } from './mapPainter.js';
import { buildGround } from './ground.js';
import { Terrain, terrainReady } from './terrain.js';
import { drapeObject } from './drape.js';
import { buildRoads, sidewalks } from './roads.js';
import { buildBuildings } from './buildings.js';
import { buildShopfronts } from './shopfronts.js';
import { TreeField, pickSpecies, buildHedges } from './vegetation.js';
import { GrassField } from './grass.js';
import { buildProps, buildBarriers } from './props.js';
import { TextAtlas } from './textAtlas.js';
import { CollisionWorld, canClimb } from './collision.js';
import { RoadIndex } from './roadIndex.js';
import { mulberry32 } from './geometryUtils.js';
import { buildEstate, FenceKit, HardMask } from './estate.js';
import { crossing, edgeGaps, leadsOut, nearestOn } from './parkEdge.js';
import { buildPark } from './park.js';
import { SwingGates } from './gates.js';
import { buildLandmarks } from './landmarks.js';
import { planHideouts, buildHideouts, hideAreas } from './hideouts.js';
import { models } from './models.js';
import { chunkWorld, DistanceCuller } from './chunking.js';
import { lidarReady, applyLidarHeights, lidarTree } from './lidar.js';

const LANDMARK_TYPES = new Set(['pavilion', 'surface', 'flower_island', 'park_gate', 'fence', 'field_gate', 'sign_board', 'store', 'hedge', 'glass_pavilion', 'road_sign', 'bollards', 'timber_swing', 'timber_climber', 'skate_ramp', 'shelter', 'kick_wall', 'swing_gate']);

/**
 * Builds the explorable 3D version of the location from OpenStreetMap data:
 * textured ground, roads with kerbs, pavements and markings, detailed buildings,
 * trees and grass, street furniture, walls and fences, plus collision and the minimap.
 */
export class World {
  /**
   * @param onBuilt optional (newObjects) => void, called after each build step with the meshes
   *   it added, e.g. to start compiling their shaders while the next step runs (Graphics.precompile)
   */
  constructor({ config, projection, osm, textures, anisotropy = 8, onProgress = () => {}, onBuilt = () => {} }) {
    this.config = config;
    this.projection = projection;
    this.textures = textures;
    this.anisotropy = anisotropy;
    this.group = new THREE.Group();
    this.onProgress = onProgress;
    this.onBuilt = onBuilt;
    this.uniforms = { uTime: { value: 0 } }; // shared by wind, signals, beacons

    this.features = parseOSM(osm, projection);
    this.applyAreaOverrides();
    this.applyBuildingOverrides();
    this.applyRoadOverrides();
    this.applyExtras();
    this.terrain = new Terrain(this.groundShapes);
    this.pavePathsOutsideWoods();

    const hx = config.halfSizeMeters.x, hz = config.halfSizeMeters.z;
    this.bounds = { minX: -hx, maxX: hx, minZ: -hz, maxZ: hz };
    // Area covered by the ground texture / minimap (slightly larger than the playable area)
    this.mapSize = Math.max(hx, hz) * 2 * 1.3;
    this.mapMin = { x: -this.mapSize / 2, z: -this.mapSize / 2 };
    // paved spots added on top of the ground (drives, play surfaces, courts): no grass blades there
    this.hardMask = new HardMask(this.mapMin.x, this.mapMin.z, this.mapSize, 0.5);
    // footprint of the hand-placed landmarks, kept clear of generated garden fences, cars and bins
    this.landmarkMask = new HardMask(this.mapMin.x, this.mapMin.z, this.mapSize, 0.5);

    this.collision = new CollisionWorld();
    this.collision.bounds = this.bounds;
    this.roadIndex = new RoadIndex(this.features.roads);
    this.atlas = new TextAtlas(2048, 4096); // street plates + every fascia/sign in the play area
    this.props = [];
    this.playDefs = []; // play equipment and seats people can use (built by src/game/playground)
    this.benches = []; // every bench on the map: you can sit on them
  }

  /**
   * OSM treats an untagged highway=path as an earth track. Out in the woods that's right,
   * but across parks and estates here these are tarmac footpaths (see Street View), so only
   * keep them as dirt where they run through woodland or scrub.
   */
  pavePathsOutsideWoods() {
    const wild = this.features.areas.filter((a) => a.kind === 'wood' || a.kind === 'scrub');
    for (const r of this.features.roads) {
      if (r.kind !== 'dirt' || r.surface || r.highway !== 'path') continue;
      const inWild = r.points.filter(([x, z]) => wild.some((a) => pointInPolygon(x, z, a.rings))).length;
      if (inWild < r.points.length * 0.4) r.kind = 'path';
    }
  }

  /** extras → { type: 'tree_row', from: [lat, lon], to: [lat, lon], count, species } */
  treeRow(e) {
    const a = this.projection.toLocal(e.from[0], e.from[1]), b = this.projection.toLocal(e.to[0], e.to[1]);
    const n = Math.max(2, e.count || 2);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      this.features.trees.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, scale: (e.scale || 1) * (0.9 + ((i * 7919) % 13) / 60), species: e.species });
    }
  }

  /**
   * location.config.json → "buildings": per-building corrections keyed by OSM id, for blocks
   * Street View shows differently from what the footprint alone suggests (flats, shop parades).
   */
  /**
   * location.config.json → "areas": correct mapped areas by OSM id, e.g. pitches that are now
   * plain grass ({ "kind": "grass" }) or a pitch's sport and fence ({ "sport": "rugby", "fence": "security" }).
   */
  applyAreaOverrides() {
    const ov = this.config.areas || {};
    const gone = new Set();
    for (const a of this.features.areas) {
      const o = ov[a.id];
      if (!o || typeof o !== 'object') continue;
      if (o.kind && o.kind !== a.kind) {
        if (a.name) gone.add(a.name);
        a.kind = o.kind;
        a.sport = o.sport;
      } else if (o.sport) a.sport = o.sport;
      if (o.fence) a.fence = o.fence;
    }
    // a pitch that's gone takes its map label with it
    if (gone.size) this.features.labels = this.features.labels.filter((l) => !gone.has(l.name));
  }

  applyBuildingOverrides() {
    const ov = this.config.buildings || {};
    for (const b of this.features.buildings) {
      const o = ov[b.id];
      if (!o) continue;
      b.override = o;
      if (o.kind) b.kind = o.kind;
      if (o.levels) { b.levels = o.levels; b.height = o.levels * 2.9; }
      // "home": [lat, lon] inside one house of a semi/terrace mapped as one outline: "enter" uses that house's door
      if (Array.isArray(o.home)) { const q = this.projection.toLocal(o.home[0], o.home[1]); b.homeAt = { x: q.x, z: q.z }; }
    }
  }

  /**
   * location.config.json → "roads": per-street corrections from Street View, keyed by OSM way
   * ("w123") or street name: surface ("concrete"), verge (grass strip in metres between kerb and
   * footway) and markings (["double_yellow"]).
   */
  applyRoadOverrides() {
    const ov = this.config.roads || {};
    for (const r of this.features.roads) {
      const o = ov[`w${r.id}`] || (r.name && ov[r.name]);
      if (!o || typeof o !== 'object') continue;
      if (o.surface) r.surfaceOverride = o.surface;
      if (o.verge) r.verge = o.verge;
      if (o.markings) r.markings = o.markings;
    }
    // "barriers": per-way corrections for mapped fences, e.g. { "w123": { "height": 2, "style": "mesh" } }
    const bo = this.config.barriers || {};
    for (const b of this.features.barriers) {
      const o = b.id !== undefined && bo[`w${b.id}`];
      if (!o || typeof o !== 'object') continue;
      if (o.height) b.h = o.height;
      if (o.style) b.style = o.style;
    }
  }

  /** Adds hand-placed items from location.config.json → "extras". */
  applyExtras() {
    this.groundShapes = [];
    let pathId = 0;
    for (const e of this.config.extras || []) {
      if (e.type === 'footpath') {
        // paths seen on the aerial / Street View but missing from OpenStreetMap
        const points = e.points.map(([lat, lon]) => { const q = this.projection.toLocal(lat, lon); return [q.x, q.z]; });
        this.features.roads.push({ id: `extra-path-${pathId++}`, points, nodeIds: null, kind: e.surface === 'gravel' ? 'dirt' : 'path', highway: 'footway', width: e.width || 1.6, name: null, surface: e.surface || 'asphalt', sidewalk: null, oneway: false, lanes: null, layer: 0 });
        continue;
      }
      const p = this.projection.toLocal(e.lat, e.lon);
      if (e.type === 'ground_shape') { this.groundShapes.push({ x: p.x, z: p.z, radius: e.radius || 8, height: e.height || 1 }); continue; }
      if (e.type === 'poi') {
        // a personal point of interest (e.g. a friend's house): pin on the maps + floating label, nothing built
        (this.features.markers ||= []).push({ x: p.x, z: p.z, name: e.name || '', color: e.color || '#e53935' });
        if (e.name) this.features.labels.push({ x: p.x, z: p.z, name: e.name, kind: 'pin' });
        continue;
      }
      if (e.type === 'tree') this.features.trees.push({ x: p.x, z: p.z, scale: e.scale, species: e.species });
      else if (e.type === 'tree_row') this.treeRow(e);
      else if (LANDMARK_TYPES.has(e.type)) continue; // built in buildLandmarks()
      else this.features.pois.push({ x: p.x, z: p.z, kind: e.type, rotation: e.rotation === undefined ? undefined : (e.rotation * Math.PI) / 180, name: e.name });
      if (e.name) this.features.labels.push({ x: p.x, z: p.z, name: e.name, kind: e.type });
    }
  }

  async build() {
    // hand-made landmark models (Blender → public/models); anything missing falls back to the built-in
    // version. Still downloading (main.js starts them at page load): the ground, roads and buildings
    // don't use them, so those are built meanwhile and the models are waited for at the landmarks.
    const modelsReady = models.load();
    this.models = models;
    // measured roof and tree heights (public/data/lidar.json, downloading since page load)
    this.lidar = await lidarReady;
    // the real shape of the ground (public/data/terrain.bin): everything below is draped over it
    this.terrain.setGrid(await terrainReady);
    this.collision.groundAt = (x, z) => this.terrain.ground(x, z); // collision heights are above the ground
    this.lidarBuildings = applyLidarHeights(this.features.buildings, this.lidar);
    const steps = [
      ['Shaping the ground', () => this.buildGround()],
      ['Laying roads, kerbs and pavements', () => this.buildRoads()],
      ['Raising buildings', () => this.buildBuildings()],
      ['Adding local landmarks', () => this.buildLandmarks()],
      ['Laying out gardens, drives and fences', () => this.buildEstate()],
      ['Fitting out the park', () => this.buildPark()],
      ['Making dens and hiding spots', () => this.buildHideouts()],
      ['Planting trees and hedges', () => this.buildVegetation()],
      ['Placing street furniture', () => this.buildStreetFurniture()],
      ['Building fences and walls', () => this.buildBarriers()],
      ['Closing gaps in the fences', () => this.closeParkEdge()],
      ['Drawing the minimap', () => this.buildMinimap()],
    ];
    let built = 0; // group.children already handed to onBuilt
    const signs = []; // their material only gets its texture (a different shader) at atlas.finalize()
    const isSign = (o) => (Array.isArray(o.material) ? o.material : [o.material]).some((m) => this.atlas.materials.includes(m));
    const handOver = () => {
      // built flat: put each new mesh on the real ground before it's shown (drape.js)
      for (const o of this.group.children.slice(built)) drapeObject(o, this.terrain);
      const fresh = this.group.children.slice(built).filter((o) => {
        if (!isSign(o)) return true;
        signs.push(o);
        return false;
      });
      if (fresh.length) this.onBuilt(fresh);
      built = this.group.children.length;
    };
    // (and every step after it; if it's ever renamed, wait before the first step as before)
    const firstModelStep = Math.max(0, steps.findIndex(([name]) => name === 'Adding local landmarks'));
    for (let i = 0; i < steps.length; i++) {
      if (i === firstModelStep) {
        this.onProgress('Loading park models', i / steps.length);
        await modelsReady;
      }
      this.onProgress(steps[i][0], i / steps.length);
      await new Promise((r) => setTimeout(r, 0)); // let the loading screen repaint
      const t0 = performance.now();
      steps[i][1]();
      this.timings = { ...this.timings, [steps[i][0]]: Math.round(performance.now() - t0) };
      handOver(); // their shaders compile on the GPU while the next step runs
    }
    // the Blender models placed above, one instanced mesh per model
    this.add(models.buildMeshes());
    models.setAnisotropy(this.anisotropy);
    handOver();
    this.atlas.finalize(this.anisotropy);
    if (signs.length) this.onBuilt(signs);
    for (const m of this.group.children) {
      if (!m.isInstancedMesh && m.name !== 'trees') { m.matrixAutoUpdate = false; m.updateMatrix(); }
    }
    // split map-wide meshes into tiles so the camera and shadow camera can cull them
    const t0 = performance.now();
    this.chunks = chunkWorld(this.group, { cell: +(new URLSearchParams(location.search).get('cell') || 192) }); // ?cell= for A/B
    this.culler = new DistanceCuller(this.chunks);
    this.timings = { ...this.timings, 'Tiling meshes': Math.round(performance.now() - t0) };
    // The world never moves: stop three.js recomputing ~4000 world matrices every frame.
    this.group.matrixAutoUpdate = false;
    this.trees.group.traverse((o) => { o.matrixAutoUpdate = false; });
    this.group.updateMatrixWorld(true);
    // ...nor walk its ~1,000 objects each frame to find that out (Graphics.updateVisibleMatrices).
    // Anything added to this group later must update its own world matrix.
    this.group.matrixWorldAutoUpdate = false;
    this.onProgress('Ready', 1);
    return this;
  }

  add(meshes) {
    for (const m of meshes) if (m) this.group.add(m);
  }

  buildGround() {
    const ground = buildGround(this.features, { mapMin: this.mapMin, mapSize: this.mapSize, textures: this.textures, anisotropy: this.anisotropy, terrain: this.terrain });
    this.groundSample = ground.sample;
    this.add(ground.meshes);
  }

  buildRoads() {
    const { meshes, props } = buildRoads(this.features, { textures: this.textures, atlas: this.atlas, bounds: this.bounds, terrain: this.terrain });
    this.add(meshes);
    this.props.push(...props);
  }

  buildBuildings() {
    for (const b of this.features.buildings) this.collision.addPolygon(b.rings, b.height + 3);
    const { meshes, props, entrances } = buildBuildings(this.features.buildings, {
      textures: this.textures, roadIndex: this.roadIndex, atlas: this.atlas, shops: this.features.shops || [],
    });
    this.add(meshes);
    this.props.push(...props);
    // shops and pubs you can walk into: their doors, and the shopfront detail round them
    this.entrances = entrances;
    const fronts = buildShopfronts(entrances, { atlas: this.atlas, collision: this.collision, roadIndex: this.roadIndex });
    this.add(fronts.meshes);
    for (const c of fronts.colliders) this.collision.addCircle(c.x, c.z, c.r, c.h);
  }

  buildEstate() {
    const est = buildEstate(this.features, {
      roadIndex: this.roadIndex, collision: this.collision, hardMask: this.hardMask, textures: this.textures, uniforms: this.uniforms, bounds: this.bounds, keepOut: this.landmarkMask,
      extraFences: (this.config.fences || []).filter((r) => r.points).map((r) => ({ ...r, points: r.points.map(([lat, lon]) => { const p = this.projection.toLocal(lat, lon); return [p.x, p.z]; }) })),
    });
    this.add(est.meshes);
    this.features.barriers.push(...est.hedges); // planted with the other hedges
    for (const c of est.colliders) c.ref = this.collision.addCircle(c.x, c.z, c.r);
    // parked cars and vans, for src/game/Vehicles.js (index = the car's id online)
    this.parkedVehicles = est.vehicles.map((v, id) => ({ ...v, id, colliders: v.colliders.map((c) => Object.assign(c.ref, { kind: 'car' })) }));
    // wheelie bins, which a car knocks flying
    this.bins = (est.bins || []).map((b, id) => ({ x: b.x, z: b.z, rot: b.rot, color: b.color, id, collider: b.collider?.ref && Object.assign(b.collider.ref, { kind: 'bin' }) }));
    this.estateStats = est.stats;
  }

  buildPark() {
    const park = buildPark(this.features, {
      roadIndex: this.roadIndex, collision: this.collision, hardMask: this.hardMask, textures: this.textures, config: this.config, projection: this.projection,
    });
    this.add(park.meshes);
    this.playDefs.push(...park.play); // working play equipment (src/game/playground)
    this.props.push(...park.props);
    this.features.trees.push(...park.trees);
    for (const c of park.colliders) this.collision.addCircle(c.x, c.z, c.r, c.h ?? 3).see = !!c.see; // (see: the camera ignores it)
    this.cage = park.cage;
    // every goal mouth a ball can go in: the cage's two, then the grass pitches' (goal confetti)
    this.goalMouths = [...(park.cage?.goals || []), ...park.pitchGoals];
    this.gates = new SwingGates(this.collision, (x, z) => this.terrain.ground(x, z));
    for (const g of park.swingGates) this.gates.add(g);
  }

  /**
   * Hide and seek's dens, log piles and bushes in The Bongs and Crowy (src/world/hideouts.js),
   * before the trees so none grows through them. Online, every game must agree on them: they
   * only depend on the map.
   */
  buildHideouts() {
    const avoid = this.features.areas.filter((a) => ['pitch', 'playground', 'parking', 'water', 'plaza'].includes(a.kind));
    const b = this.bounds;
    // fences and hedges aren't solid yet (barrierCollision comes later): keep off the ones round the play areas
    const { bongs, park } = hideAreas(this.features.areas);
    const box = [bongs, park].filter(Boolean).flatMap((a) => a.rings[0]).reduce((m, [x, z]) => [Math.min(m[0], x), Math.min(m[1], z), Math.max(m[2], x), Math.max(m[3], z)], [Infinity, Infinity, -Infinity, -Infinity]);
    const segs = [];
    for (const f of this.features.barriers) {
      for (let i = 0; i < f.points.length - 1; i++) {
        const [ax, az] = f.points[i], [bx, bz] = f.points[i + 1];
        if (Math.max(ax, bx) > box[0] - 20 && Math.min(ax, bx) < box[2] + 20 && Math.max(az, bz) > box[1] - 20 && Math.min(az, bz) < box[3] + 20) segs.push([ax, az, bx, bz]);
      }
    }
    const nearFence = (x, z, d) => segs.some(([ax, az, bx, bz]) => {
      const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(ax + dx * t - x, az + dz * t - z) < d;
    });
    // (and off the walls and fences that are solid already: landmarks, the park's own)
    const nearWall = (x, z, d) => {
      let hit = false;
      this.collision.eachSegment(x, z, d + 1, (sg) => { if (!hit && CollisionWorld.closest(sg, x, z).d < d) hit = true; });
      return hit;
    };
    const ok = (x, z, r) => (!b || (x > b.minX + 10 && x < b.maxX - 10 && z > b.minZ + 10 && z < b.maxZ - 10))
      && !nearFence(x, z, r + 1.5) && !nearWall(x, z, r + 1.5)
      && !this.roadIndex.isNear(x, z, r + 1.2) && !this.collision.insideBuilding(x, z) && !this.nearBuilding(x, z, r + 1.5)
      && !this.hardMask.test(x, z) && !this.landmarkMask.test(x, z) && this.collision.isFree(x, z, r)
      && !avoid.some((a) => pointInPolygon(x, z, a.rings));
    // the opening faces the nearest path, if there's one close by (and nothing's in the way of it)
    const doorDir = (x, z) => {
      let best = null, bd = Infinity;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2, dx = -Math.sin(a), dz = -Math.cos(a);
        if (nearFence(x + dx * 3.5, z + dz * 3.5, 1) || this.collision.crossesWall(x, z, x + dx * 4, z + dz * 4)) continue;
        const n = this.roadIndex.nearest(x + dx * 8, z + dz * 8, 30);
        if (n && n.distance < bd) { bd = n.distance; best = a; }
      }
      return best;
    };
    const spots = planHideouts(this.features.areas, { ok, doorDir });
    const built = buildHideouts(spots, { heightAt: (x, z) => this.heightAt(x, z), uniforms: this.uniforms });
    this.add(built.meshes);
    for (const c of built.colliders) this.collision.addCircle(c.x, c.z, c.r, c.h);
    this.features.trees.push(...built.trees);
    this.playDefs.push(...built.play);
    this.hideouts = spots;
    const main = spots.find((s) => s.main);
    if (main) this.features.labels.push({ x: main.x, z: main.z, name: main.name, kind: 'den' });
  }

  /** Near a hiding spot (no trees planted here). */
  nearHideout(x, z, d = 3) {
    return !!this.hideouts?.some((s) => Math.abs(s.x - x) < d && Math.abs(s.z - z) < d && Math.hypot(s.x - x, s.z - z) < d);
  }

  buildLandmarks() {
    const lm = buildLandmarks(this.config, { projection: this.projection, collision: this.collision, hardMask: this.hardMask, keepOut: this.landmarkMask, textures: this.textures, atlas: this.atlas, terrain: this.terrain });
    this.add(lm.meshes);
    this.playDefs.push(...lm.play);
    this.parkRailings = lm.railings;
    this.parkGateLeaves = lm.gateLeaves; // (hidden while the keeper has the gates locked: src/game/DayNight.js)
    this.features.barriers.push(...lm.hedges);
  }

  /**
   * Trees the LiDAR survey found (public/data/lidar.json → trees: [lat, lon, height, crown
   * radius]), outside the mapped woods and scrub (those keep their dense scatter). Skips any
   * that would stand on a road, in a building, on a pitch or court, or on top of a tree placed
   * by hand or mapped in OSM (those are newer: the 2025 aerial shows saplings the survey missed).
   */
  plantLidarTrees(list, trees, { rnd, inBounds, blocked, inAvoid }) {
    const wild = this.features.areas.filter((a) => a.kind === 'wood' || a.kind === 'scrub');
    const inWild = (x, z) => wild.some((a) => pointInPolygon(x, z, a.rings));
    const placed = [...this.features.trees, ...trees].filter((t) => t.species !== 'bush');
    const grid = new Map(); // 8 m cells of explicit trees, for the duplicate check
    const key = (x, z) => `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
    for (const t of placed) { const k = key(t.x, t.z); (grid.get(k) || grid.set(k, []).get(k)).push(t); }
    const nearPlaced = (x, z, r) => {
      const cx = Math.floor(x / 8), cz = Math.floor(z / 8);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        for (const t of grid.get(`${cx + i},${cz + j}`) || []) if (Math.hypot(t.x - x, t.z - z) < r) return true;
      }
      return false;
    };
    const residential = this.features.areas.filter((a) => a.kind === 'residential');
    let n = 0;
    for (const [lat, lon, height, crown] of list) {
      const { x, z } = this.projection.toLocal(lat, lon);
      if (!inBounds(x, z) || inWild(x, z) || inAvoid(x, z)) continue;
      // trunks stay off the carriageway and out of buildings; the crown may overhang either
      if (blocked(x, z, height < 6 ? 0.6 : 0.9) || nearPlaced(x, z, Math.max(3, crown * 0.8))) continue;
      const setting = this.roadIndex.isNear(x, z, 4) ? 'street'
        : residential.some((a) => pointInPolygon(x, z, a.rings)) ? 'garden' : 'park';
      const { species, scale } = lidarTree(setting, height, rnd(), pickSpecies);
      trees.push({ x, z, species, scale, lidar: true });
      n++;
    }
    this.lidarTreeCount = n;
  }

  buildVegetation() {
    const rnd = mulberry32(42);
    const trees = [];
    const inBounds = (x, z, pad = 0) =>
      x > this.mapMin.x + pad && x < -this.mapMin.x - pad && z > this.mapMin.z + pad && z < -this.mapMin.z - pad;
    const blocked = (x, z, margin) => this.roadIndex.isNear(x, z, margin) || this.collision.insideBuilding(x, z) || this.nearBuilding(x, z, 2.5) || this.hardMask.test(x, z) || this.nearHideout(x, z);
    const avoidAreas = this.features.areas.filter((a) => ['pitch', 'playground', 'parking', 'water', 'plaza', 'commercial'].includes(a.kind));
    const inAvoid = (x, z) => avoidAreas.some((a) => pointInPolygon(x, z, a.rings));

    const scatter = (area, spacing, prob, setting, { bush = 0, margin = 1.4 } = {}) => {
      const ring = area.rings[0];
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
      for (let gx = minX; gx < maxX; gx += spacing) {
        for (let gz = minZ; gz < maxZ; gz += spacing) {
          if (rnd() > prob) continue;
          const x = gx + rnd() * spacing, z = gz + rnd() * spacing;
          if (!inBounds(x, z) || !pointInPolygon(x, z, area.rings) || blocked(x, z, margin) || inAvoid(x, z)) continue;
          const isBush = rnd() < bush;
          trees.push({ x, z, species: isBush ? 'bush' : pickSpecies(setting, rnd()), scale: isBush ? 0.8 + rnd() * 0.7 : 1 });
        }
      }
    };

    // With the LiDAR tree list, the trees outside the mapped woods are the real ones it found;
    // without it, a random scatter fills parks, greens and gardens.
    const lidarTrees = this.lidar?.trees?.length ? this.lidar.trees : null;
    const decorative = this.config.decorativeTrees !== false && !lidarTrees;
    for (const a of this.features.areas) {
      if (a.kind === 'wood') scatter(a, 6.5, 1, 'wood', { bush: 0.18 });
      else if (a.kind === 'scrub') scatter(a, 4.5, 0.75, 'wood', { bush: 0.75 });
      else if (decorative && (a.kind === 'park' || a.kind === 'grass' || a.kind === 'cemetery')) scatter(a, 22, 0.35, 'park', { bush: 0.2 });
      else if (decorative && a.kind === 'residential') scatter(a, 16, 0.3, 'garden', { bush: 0.55, margin: 2.6 });
    }
    if (lidarTrees) this.plantLidarTrees(lidarTrees, trees, { rnd, inBounds, blocked, inAvoid });
    // Individually mapped trees: street trees if they stand by a road
    for (const t of this.features.trees) {
      if (!inBounds(t.x, t.z)) continue;
      const setting = this.roadIndex.isNear(t.x, t.z, 6) ? 'street' : 'park';
      trees.push({ x: t.x, z: t.z, scale: t.scale, species: t.species || pickSpecies(setting, rnd()) });
    }

    this.trees = new TreeField(trees, { textures: this.textures, uniforms: this.uniforms, height: (x, z) => this.terrain.ground(x, z) });
    this.group.add(this.trees.group);
    for (const t of trees) {
      if (t.species !== 'bush') this.collision.addCircle(t.x, t.z, 0.32 * (t._scale || 1));
    }
    this.treeList = trees;
    this.treeCount = trees.filter((t) => t.species !== 'bush').length;
    this.hedges = buildHedges(this.features.barriers, this.trees.leafMat);

    this.grass = new GrassField({ sample: (x, z) => (this.hardMask.test(x, z) ? null : this.groundSample(x, z)), height: (x, z) => this.terrain.heightAt(x, z), uniforms: this.uniforms });
  }

  /** Ground height at (x, z): 0 except on hand-placed mounds and dips. */
  /** The surface at (x, z); y (the asker's height now) picks a bridge deck or the ground under it. */
  heightAt(x, z, y) {
    return this.terrain ? this.terrain.heightAt(x, z, y) : 0;
  }

  /** True if (x, z) is within `d` metres of a building wall (keeps trees off houses). */
  nearBuilding(x, z, d) {
    for (const [ox, oz] of [[d, 0], [-d, 0], [0, d], [0, -d]]) if (this.collision.insideBuilding(x + ox, z + oz)) return true;
    return false;
  }

  buildStreetFurniture() {
    const list = [...this.props];
    for (const p of this.features.pois) {
      let kind = p.kind;
      if (kind === 'bus_stop' && (p.tags?.shelter === 'yes')) kind = 'bus_shelter';
      let rot = p.rotation;
      if (rot === undefined) {
        // Face the nearest road/path, like real benches and bus stops do.
        const near = this.roadIndex.nearest(p.x, p.z, 25);
        rot = near ? this.facingRoad(p, near.road) : 0;
      }
      let title = p.name;
      if (kind === 'info_board' && !title) title = this.describe(p.x, p.z).area || this.config.name;
      list.push({ kind, x: p.x, z: p.z, rot, title });
    }
    list.push(...this.streetLamps(list));
    this.benches = list.filter((p) => p.kind === 'bench');
    this.litterBins = list.filter((p) => p.kind === 'bin');
    this.lamps = list.filter((p) => p.kind === 'lamp' || p.kind === 'park_lamp'); // (lit at night: src/world/lampGlow.js)
    const { meshes, colliders } = buildProps(list, { atlas: this.atlas, uniforms: this.uniforms });
    this.add(meshes);
    for (const c of colliders) this.collision.addCircle(c.x, c.z, c.r);
    this.propCount = list.length;
  }

  /**
   * OpenStreetMap only has some of the area's lamp columns, but every street here is lit.
   * Adds columns along the kerb every ~32 m, alternating sides, where none are mapped.
   */
  streetLamps(existing) {
    const mapped = existing.filter((p) => p.kind === 'lamp');
    const out = [];
    const LIT = new Set(['residential', 'unclassified', 'tertiary', 'secondary', 'primary', 'living_street', 'tertiary_link', 'secondary_link']);
    const near = (list, x, z, d) => list.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < d * d);
    for (const road of this.features.roads) {
      if (!LIT.has(road.highway)) continue;
      const sw = sidewalks(road);
      let side = 1, next = 12;
      let dist = 0;
      for (let i = 0; i < road.points.length - 1; i++) {
        const [ax, az] = road.points[i], [bx, bz] = road.points[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.01) continue;
        const dx = (bx - ax) / len, dz = (bz - az) / len;
        while (next <= dist + len) {
          const t = next - dist;
          next += 32;
          const lx = dz, lz = -dx; // left of travel
          let s = side;
          if (!(s === 1 ? sw.left : sw.right)) s = -s;
          if (!(s === 1 ? sw.left : sw.right)) continue;
          side = -side;
          const off = road.width / 2 + 0.45;
          const x = ax + dx * t + lx * off * s, z = az + dz * t + lz * off * s;
          if (x < this.bounds.minX || x > this.bounds.maxX || z < this.bounds.minZ || z > this.bounds.maxZ) continue;
          if (near(mapped, x, z, 18) || near(out, x, z, 14) || near(existing, x, z, 1.5)) continue;
          // keep clear of junction mouths and buildings
          const other = this.roadIndex.nearest(x, z, 4, (r) => r !== road && r.kind !== 'path' && r.kind !== 'dirt');
          if (other && other.distance < 1.5) continue;
          if (this.collision.insideBuilding(x, z) || this.nearBuilding(x, z, 0.6)) continue;
          out.push({ kind: 'lamp', x, z, rot: Math.atan2(lx * s, lz * s) }); // -z (lantern side) towards the road
        }
        dist += len;
      }
    }
    return out;
  }

  facingRoad(p, road) {
    let best = null, bestD = Infinity;
    for (let i = 0; i < road.points.length - 1; i++) {
      const [ax, az] = road.points[i], [bx, bz] = road.points[i + 1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.z - az) * dz) / l2));
      const cx = ax + dx * t, cz = az + dz * t;
      const d = Math.hypot(p.x - cx, p.z - cz);
      if (d < bestD) { bestD = d; best = [cx, cz]; }
    }
    if (!best) return 0;
    // models face -z, so rotate so that -z points from the prop toward the road
    return Math.atan2(-(best[0] - p.x), -(best[1] - p.z));
  }

  buildBarriers() {
    this.add(buildBarriers(this.features.barriers, { textures: this.textures, hedgeMesh: this.hedges }));
    this.barrierCollision();
  }

  /**
   * The park's edge is mapped railings, gates, hedges and the back fences of the gardens, each put
   * up on its own: this joins them where they stop short of each other (src/world/parkEdge.js).
   * Paths through it stay open, and so do the long open stretches.
   */
  closeParkEdge() {
    const parks = this.features.areas.filter((a) => a.kind === 'park'), rings = parks.map((a) => a.rings[0]);
    const inPark = areaTest(parks), roads = this.features.roads;
    const through = new Set(); // paths that really go through it, not just up to it
    for (const r of roads) for (const ring of rings) for (let i = 1; i < r.points.length; i++) for (let j = 0; j < ring.length; j++) {
      const P = crossing(r.points[i - 1], r.points[i], ring[j], ring[(j + 1) % ring.length]);
      if (P && [1, -1].every((dir) => leadsOut(r, i, P, dir, roads))) through.add(r);
    }
    const wayThrough = (r) => through.has(r) || (r.kind !== 'path' && r.kind !== 'dirt');
    const open = (x, z, margin = 0.5) => !!this.roadIndex.nearest(x, z, margin, wayThrough);
    const kit = new FenceKit({ roadIndex: { isNear: open }, collision: this.collision });
    const opts = { dedupe: false, clearance: 0.1, short: true };
    const solid = (x, z, reach, ok = () => true, minH = 0.9) => {
      let best = null, bd = reach;
      this.collision.eachSegment(x, z, reach, (s) => {
        if (s.h < minH || s.y0 > 0 || s.gate) return;
        const q = nearestOn(s, x, z), d = Math.hypot(q[0] - x, q[1] - z);
        if (d < bd && ok(s, q, d)) { bd = d; best = q; }
      });
      return best;
    };
    // the park gates' railings out to whatever's beside them
    for (const g of this.parkGateLeaves || []) for (const [x, z, ox, oz] of g.wings || []) {
      const own = (s) => Math.min(Math.hypot(s.ax - x, s.az - z), Math.hypot(s.bx - x, s.bz - z)) < 0.02;
      if (solid(x, z, 0.4, (s) => !own(s))) continue; // (there already)
      // (a low garden wall will do)
      const q = solid(x, z, 9, (s, p, d) => !own(s) && ((p[0] - x) * ox + (p[1] - z) * oz) / d > 0.3, 0.5);
      if (q) kit.run(x, z, ...q, 'railing', { ...opts, tint: '#24402f', h: 1.8 });
    }
    // a mapped fence that stops short of the next one
    for (const b of this.features.barriers) {
      if (b.kind !== 'fence' || b.points.length < 2) continue;
      for (const [x, z] of [b.points[0], b.points.at(-1)]) {
        const own = (s) => Math.min(Math.hypot(s.ax - x, s.az - z), Math.hypot(s.bx - x, s.bz - z)) < 0.6;
        if (solid(x, z, 0.2, (s) => !own(s))) continue;
        const q = solid(x, z, 4, (s) => !own(s));
        if (q) kit.run(x, z, ...q, b.style === 'mesh' ? 'mesh' : 'railing', { ...opts, tint: '#2a3a2e', h: b.h || (b.style === 'mesh' ? 1.8 : 1.25) });
      }
    }
    // and what's left of the gaps along the edge itself
    const cover = (x, z, nx, nz) => solid(x, z, 0.85, (s, p) => Math.abs((p[0] - x) * nz - (p[1] - z) * nx) < 0.2);
    const edge = (x, z, nx, nz) => inPark(x + nx, z + nz) !== inPark(x - nx, z - nz);
    for (const ring of rings) for (const gap of edgeGaps(ring, { cover, open, edge })) {
      for (let i = 1; i < gap.points.length; i++) kit.run(...gap.points[i - 1], ...gap.points[i], 'concrete', opts);
    }
    // the railings along the lanes in, back to the edge
    for (const { ends, h, tint } of this.parkRailings || []) for (const [x, z] of ends) {
      const own = (s) => Math.min(Math.hypot(s.ax - x, s.az - z), Math.hypot(s.bx - x, s.bz - z)) < 0.6;
      const q = !solid(x, z, 0.3, (s) => !own(s)) && solid(x, z, 4, (s) => !own(s) && s.kind !== 'hedge');
      if (q) kit.run(x, z, ...q, 'railing', { ...opts, tint, h });
    }
    this.add(kit.meshes(this.textures));
  }

  /**
   * Mapped fences, walls and hedges are solid. Where a road or footpath runs through one,
   * a gap is left (OpenStreetMap puts gates on the line as single points, which we don't
   * draw), so routes through the park stay open.
   */
  barrierCollision() {
    for (const b of this.features.barriers) {
      if (b.collided) continue;
      const H = b.kind === 'hedge' ? b.h || 1.15 : b.kind === 'fence' ? b.h || (b.style === 'mesh' ? 1.8 : 1.25) : b.kind === 'wall' ? 1.05 : 0.9;
      const vault = canClimb(b.kind, H);
      for (let i = 0; i < b.points.length - 1; i++) {
        const [ax, az] = b.points[i], [bx, bz] = b.points[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.05) continue;
        const n = Math.max(1, Math.ceil(len / 0.5));
        let start = null;
        for (let k = 0; k <= n; k++) {
          const t = k / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          const near = this.roadIndex.nearest(x, z, 8);
          const open = near && near.distance < near.road.width / 2 + 0.5;
          if (!open && start === null) start = t;
          if ((open || k === n) && start !== null) {
            const t1 = open ? Math.max(start, (k - 1) / n) : 1;
            if (t1 - start > 1e-3) this.collision.addSegment(ax + (bx - ax) * start, az + (bz - az) * start, ax + (bx - ax) * t1, az + (bz - az) * t1, { h: H, vault, kind: b.kind === 'fence' ? b.style || 'fence' : b.kind });
            start = null;
          }
        }
      }
    }
  }

  buildMinimap() {
    this.minimapCanvas = paintMap(this.features, {
      minX: this.mapMin.x, minZ: this.mapMin.z, size: this.mapSize, pixels: 2048, roads: true, buildings: true,
    });
  }

  /** Applies a graphics quality preset (grass radius, detailed-tree radius). */
  setQuality(q) {
    this.grass?.setRadius(q.grass, this.group);
    this.trees?.setNearRadius(q.treeNear, q.shadowRange);
    this.culler?.setScale(q.propDistance ?? 1);
    // Leaves, railings and wire fences: alpha-to-coverage with MSAA, else a mip-aware alpha test
    // that keeps thin wires from breaking into dashes (src/core/alphaCoverage.js).
    this.group.traverse((o) => configureAlphaCoverage(o.material, q.msaa));
  }

  /** Per-frame: wind/animation clock, tree LOD and grass around the player. */
  update(dt, focus) {
    this.uniforms.uTime.value += dt;
    this.trees?.update(focus);
    this.grass?.update(focus);
    this.culler?.update(focus);
  }

  /** Describes where (x, z) is: smallest named area containing it + nearest named street. */
  describe(x, z) {
    let area = null;
    for (const a of this.features.areas) {
      if (!a.name || (area && a.area > area.area)) continue;
      if (pointInPolygon(x, z, a.rings)) area = a;
    }
    const near = this.roadIndex.nearest(x, z, 30, (r) => !!r.name);
    return { area: area?.name || null, street: near?.road.name || null, streetDistance: near?.distance };
  }
}
