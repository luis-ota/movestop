import * as THREE from 'three';
import { LevelDef } from '../levels';
import { arenaCollider, omitArenaCover } from '../arena-colliders';
import { NavGrid } from '../navigation';
import type { ThemeDef } from '../catalog';
import { PlayerAvatar, makeCoinMesh, isSharedGeometry } from '../voxel';
import { audio } from '../audio';
import { buildLandscape } from '../landscape';
import { getBiome, type BiomeId } from '../biomes';
import { getTextures } from '../textures';
import { airFor } from '../atmosphere';
import { lighten, type Collider, type Barrel, type DestructibleRock } from '../game-types';
import { updateMenuCamera } from './camera';
import { clearDuelBullets } from './duel-scene';
import { clearHazards } from './hazards';
import { clearBullets } from './bullets';
import { removeBoss, spawnBoss } from './clockmaker-boss';
import type { Game } from '../game';

export function applyTheme(g: Game, theme: ThemeDef, biomeId: BiomeId = g.currentBiomeId): void {
  g.wake();
  const air = airFor(theme.id, biomeId);
  g.scene.background = new THREE.Color(air.horizon);
  g.scene.fog = new THREE.Fog(air.horizon, air.fogNear, air.fogFar);
  const washed = theme.id === 'theme-washi';
  g.hemi.color.setHex(washed ? air.mid : theme.sky);
  g.hemi.groundColor.setHex(washed ? lighten(theme.ground, 0.04) : theme.ground);
  g.hemi.intensity = g.lowQuality ? 1.15 : (air.night ? 0.78 : 1.12);
  g.dir.color.setHex(air.sun);
  g.dir.intensity = air.night ? 1.6 : biomeId === 'burnt' ? 2.5 : 2.55;
  g.ambient.color.setHex(air.mid);
  g.ambient.intensity = g.lowQuality ? 0.38 : (air.night ? 0.22 : 0.3);
}

export function buildArena(g: Game, level: LevelDef): void {
  const rows = level.grid.length;
  const cols = level.grid[0].length;
  g.halfW = (cols - 1) / 2;
  g.halfH = (rows - 1) / 2;
  g.nav = new NavGrid(cols, rows);
  g.floorCellList = [];

  const crateCells: { row: number; col: number }[] = [];
  const barrelCells: { row: number; col: number }[] = [];
  const rockCells: { row: number; col: number }[] = [];
  const coinCells: { row: number; col: number }[] = [];
  let playerSpawn: { row: number; col: number } | null = null;

  // The grid still drives collision and level design. Visually, walls are
  // replaced by landscape props (trees, rocks, bamboo), never black boxes.
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const ch = level.grid[r][c];
      const x = c - g.halfW;
      const z = r - g.halfH;
      g.floorCellList.push({ row: r, col: c, x, z });
      if (ch === '#') {
        g.colliders.push(arenaCollider('wall', x, z));
      } else if (ch === 'x') {
        crateCells.push({ row: r, col: c });
      } else if (ch === 'b') {
        barrelCells.push({ row: r, col: c });
      } else if (ch === 'R') {
        rockCells.push({ row: r, col: c });
      } else if (ch === 'o') {
        coinCells.push({ row: r, col: c });
      } else if (ch === 'P') {
        playerSpawn = { row: r, col: c };
      }
    }
  }

  const biome = getBiome(level.id);
  g.landscape = buildLandscape({
    grid: level.grid,
    halfW: g.halfW,
    halfH: g.halfH,
    biome,
    theme: g.loadout.theme,
    seed: level.id * 911 + 31,
  });
  g.gameGroup.add(g.landscape.group);

  const spawnCell = playerSpawn ?? { row: Math.floor(rows / 2), col: Math.floor(cols / 2) };
  const spawnX = spawnCell.col - g.halfW;
  const spawnZ = spawnCell.row - g.halfH;
  const nearCamera = (x: number, z: number): boolean => omitArenaCover(x, z, spawnX, spawnZ);

  // cover: crates are hand-built boxes, not walls
  const tex = getTextures(g.loadout.theme);
  const crateMat = new THREE.MeshStandardMaterial({
    map: tex.wood,
    color: biome.id === 'snow' ? 0xc7c2b5 : biome.id === 'burnt' ? 0x8e7962 : 0xc7a176,
    roughness: 0.9,
    metalness: 0,
  });
  const crateGeo = new THREE.BoxGeometry(0.86, 0.9, 0.86);
  for (const cell of crateCells) {
    const x = cell.col - g.halfW;
    const z = cell.row - g.halfH;
    if (nearCamera(x, z)) continue;
    const crate = new THREE.Mesh(crateGeo, crateMat);
    crate.position.set(x, 0.45, z);
    crate.rotation.y = (cell.row * 3 + cell.col) % 2 === 0 ? 0.08 : -0.06;
    crate.castShadow = true;
    crate.receiveShadow = true;
    g.gameGroup.add(crate);
    g.colliders.push(arenaCollider('crate', x, z));
  }

  // powder kegs
  for (const cell of barrelCells) {
    const x = cell.col - g.halfW;
    const z = cell.row - g.halfH;
    if (nearCamera(x, z)) continue;
    createBarrel(g, x, z);
  }

  // cracked rocks: real cover that can be removed under pressure
  for (const cell of rockCells) {
    const x = cell.col - g.halfW;
    const z = cell.row - g.halfH;
    if (nearCamera(x, z)) continue;
    createRock(g, x, z);
  }

  // fragments
  for (const cell of coinCells) {
    const mesh = makeCoinMesh();
    const x = cell.col - g.halfW;
    const z = cell.row - g.halfH;
    mesh.position.set(x, 0.55, z);
    g.gameGroup.add(mesh);
    g.coins.push({ mesh, x, z, taken: false, phase: Math.random() * 6 });
    g.fragmentsTotal++;
  }

  // boss
  if (level.boss) {
    const [br, bc] = level.boss.at;
    spawnBoss(g, level, bc - g.halfW, br - g.halfH);
  }

  if (!playerSpawn) playerSpawn = { row: Math.floor(rows / 2), col: Math.floor(cols / 2) };
  g.playerSpawnCell = playerSpawn;
}

export function findPlayerSpawn(g: Game, level: LevelDef): { x: number; z: number } {
  for (let r = 0; r < level.grid.length; r++) {
    const c = level.grid[r].indexOf('P');
    if (c >= 0) {
      return { x: c - g.halfW, z: r - g.halfH };
    }
  }
  return { x: 0, z: 0 };
}

export function createBarrel(g: Game, x: number, z: number): void {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x8f2a1c, roughness: 0.72 });
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x2a2026, roughness: 0.5, metalness: 0.35 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.78, 0.7), bodyMat);
  body.position.y = 0.4;
  body.castShadow = true;
  const band1 = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.08, 0.74), bandMat);
  band1.position.y = 0.22;
  const band2 = band1.clone();
  band2.position.y = 0.58;
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.08, 0.6), bandMat);
  cap.position.y = 0.82;
  group.add(body, band1, band2, cap);
  group.position.set(x, 0, z);
  g.gameGroup.add(group);
  const collider: Collider = arenaCollider('barrel', x, z);
  const barrel: Barrel = { x, z, mesh: group, alive: true, fuse: -1, collider };
  collider.barrel = barrel;
  g.barrels.push(barrel);
  g.colliders.push(collider);
}

export function createRock(g: Game, x: number, z: number): void {
  const maxHp = g.loadout.difficulty === 'impossible' ? 3 : 2;
  const mat = new THREE.MeshStandardMaterial({
    color: getBiome(g.level!.id).id === 'snow' ? 0x9a9a93 : 0x68675f,
    roughness: 0.96,
    metalness: 0.02,
    emissive: 0x000000,
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.88, 1.05, 0.88), mat);
  mesh.position.set(x, 0.52, z);
  mesh.rotation.y = ((Math.round(x * 7 + z * 11) % 5) - 2) * 0.035;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.gameGroup.add(mesh);
  const collider: Collider = arenaCollider('rock', x, z);
  const rock: DestructibleRock = { x, z, mesh, hp: maxHp, maxHp, collider };
  collider.rock = rock;
  g.rocks.push(rock);
  g.colliders.push(collider);
}

export function damageRock(g: Game, rock: DestructibleRock, amount: number): void {
  if (!rock.collider.active || amount <= 0) return;
  rock.hp = Math.max(0, rock.hp - amount);
  const mat = rock.mesh.material as THREE.MeshStandardMaterial;
  mat.emissive.setHex(rock.hp > 0 ? 0x5b3b16 : 0x000000);
  mat.emissiveIntensity = rock.hp > 0 ? 0.65 : 0;
  g.fx.sparks(rock.x, 0.6, rock.z, 0xd8c8a4, 6, 3.5);
  audio.impact();
  if (rock.hp > 0) return;
  rock.collider.active = false;
  rock.mesh.visible = false;
  g.fx.debris(rock.x, 0.55, rock.z, 0x77736a, 14, 4.8, 0.13);
  g.fx.ring(rock.x, rock.z, 0xb7aa8e, 1.5, 0.4);
  g.shake = Math.max(g.shake, 0.18);
}

export function buildMenu(g: Game): void {
  g.menuDirty = false;
  g.menuLandscape?.dispose();
  g.menuLandscape = null;
  disposeGroup(g, g.menuGroup);
  const theme = g.loadout.theme;

  const miniGrid = [
    '#########',
    '#.......#',
    '#.......#',
    '#.......#',
    '#.......#',
    '#.......#',
    '#.......#',
    '#.......#',
    '#########',
  ];
  g.menuLandscape = buildLandscape({
    grid: miniGrid,
    halfW: 4,
    halfH: 4,
    biome: getBiome(1),
    theme,
    seed: 41,
    menu: true,
  });
  g.menuGroup.add(g.menuLandscape.group);

  // A single silhouette in the foreground; the valley completes the title shot.
  const avatar = new PlayerAvatar(g.loadout.skin);
  avatar.group.position.set(3, 0, 2.05);
  avatar.group.rotation.y = -0.45;
  avatar.group.scale.setScalar(1.65);
  g.menuGroup.add(avatar.group);
  avatar.animate(0.016, false, 0.2);

  updateMenuCamera(g);
}

export function disposeLevel(g: Game): void {
  g.releaseInputs();
  removeBoss(g);
  g.duelActive = false;
  g.duelLocalId = '';
  g.duelSnapshot = null;
  g.duelRemote = null;
  clearDuelBullets(g);
  clearBullets(g);
  g.bullets = [];
  g.coins = [];
  g.ammoPickups = [];
  g.barrels = [];
  g.rocks = [];
  clearHazards(g);
  g.enemies = [];
  g.colliders = [];
  g.nav = null;
  g.boss = null;
  g.player = null;
  g.playerStats = null;
  g.level = null;
  g.fx.clear();
  g.landscape?.dispose();
  g.landscape = null;
  disposeGroup(g, g.gameGroup);
  g.winSent = false;
  g.deathSent = false;
  g.completionPending = false;
}

export function disposeGroup(g: Game, group: THREE.Group): void {
  const toRemove: THREE.Object3D[] = [];
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      if (mesh.geometry && !isSharedGeometry(mesh.geometry)) {
        mesh.geometry.dispose();
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        m.dispose();
      }
    }
    if (obj instanceof THREE.Line) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
  while (group.children.length) {
    toRemove.push(group.children[0]);
    group.remove(group.children[0]);
  }
  toRemove.length = 0;
}
