import { BIOMES, type BiomeDefinition } from '../shared/protocol';

export type PlatformKind =
  | 'static'
  | 'moving'
  | 'bounce'
  | 'beam'
  | 'checkpoint'
  | 'summit';

export interface SweeperDef {
  length: number;
  thickness: number;
  speed: number;
  phase: number;
  heightOffset: number;
}

export interface PlatformDef {
  id: number;
  kind: PlatformKind;
  biomeIndex: number;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  yaw: number;
  guideYaw: number; // Direction toward next platform
  moveAmpX: number;
  moveAmpY: number;
  moveAmpZ: number;
  moveFreq: number;
  movePhase: number;
  bounceVy: number;
  checkpointIndex?: number;
  sweeper?: SweeperDef;
  style: 'timber' | 'stone' | 'steel' | 'moss' | 'neon' | 'obsidian' | 'gold' | 'spring';
}

export interface CheckpointSpawn {
  index: number;
  x: number;
  y: number;
  z: number;
  biomeIndex: number;
}

export interface TowerWorldData {
  platforms: PlatformDef[];
  checkpoints: CheckpointSpawn[];
  buckets: Map<number, PlatformDef[]>;
  bucketSize: number;
  summitY: number;
  spireRadius: number;
  spireTopY: number;
}

export function getBiomeForY(y: number): BiomeDefinition {
  for (let i = 0; i < BIOMES.length; i++) {
    if (y < BIOMES[i].maxY) return BIOMES[i];
  }
  return BIOMES[BIOMES.length - 1];
}

export function getBiomeIndexForY(y: number): number {
  for (let i = 0; i < BIOMES.length; i++) {
    if (y < BIOMES[i].maxY) return i;
  }
  return BIOMES.length - 1;
}

export function evaluatePlatformPos(
  p: PlatformDef,
  worldTime: number,
  out: { x: number; y: number; z: number }
): void {
  if (p.kind === 'moving') {
    const s = Math.sin(worldTime * p.moveFreq + p.movePhase);
    out.x = p.x + p.moveAmpX * s;
    out.y = p.y + p.moveAmpY * s;
    out.z = p.z + p.moveAmpZ * s;
  } else {
    out.x = p.x;
    out.y = p.y;
    out.z = p.z;
  }
}

function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function buildTowerWorld(): TowerWorldData {
  const rng = createRng(20260405);
  const platforms: PlatformDef[] = [];
  const checkpoints: CheckpointSpawn[] = [];
  let nextId = 1;

  const addPlat = (partial: Partial<PlatformDef> & { x: number; y: number; z: number }) => {
    const biomeIndex = partial.biomeIndex ?? getBiomeIndexForY(partial.y);
    const p: PlatformDef = {
      id: nextId++,
      kind: partial.kind ?? 'static',
      biomeIndex,
      x: partial.x,
      y: partial.y,
      z: partial.z,
      sx: partial.sx ?? 4.2,
      sy: partial.sy ?? 0.95,
      sz: partial.sz ?? 4.2,
      yaw: partial.yaw ?? 0,
      guideYaw: 0,
      moveAmpX: partial.moveAmpX ?? 0,
      moveAmpY: partial.moveAmpY ?? 0,
      moveAmpZ: partial.moveAmpZ ?? 0,
      moveFreq: partial.moveFreq ?? 1.0,
      movePhase: partial.movePhase ?? 0,
      bounceVy: partial.bounceVy ?? 19.8,
      checkpointIndex: partial.checkpointIndex,
      sweeper: partial.sweeper,
      style: partial.style ?? 'stone',
    };
    platforms.push(p);
    return p;
  };

  // ============================================================================
  // START HARBOR PIER (0m) - Completely clear of central spire (radius 3.2m)!
  // Placed at z = +14.5 so camera faces the grand tower ahead (-Z)!
  // ============================================================================
  const startPlat = addPlat({
    kind: 'checkpoint',
    x: 0,
    y: 0,
    z: 14.5,
    sx: 14.5,
    sy: 1.4,
    sz: 10.5,
    checkpointIndex: 0,
    style: 'timber',
    biomeIndex: 0,
  });
  checkpoints.push({
    index: 0,
    x: startPlat.x,
    y: startPlat.y + startPlat.sy * 0.5 + 0.05,
    z: startPlat.z,
    biomeIndex: 0,
  });

  // Welcoming starter steps leading into the spiral around the spire
  let curX = 4.2;
  let curY = 1.6;
  let curZ = 11.2;
  addPlat({
    kind: 'static',
    biomeIndex: 0,
    x: curX,
    y: curY,
    z: curZ,
    sx: 5.2,
    sy: 1.0,
    sz: 5.2,
    style: 'stone',
  });

  let angle = Math.atan2(curZ, curX);
  const biomeStyles: PlatformDef['style'][] = [
    'timber',
    'steel',
    'moss',
    'neon',
    'obsidian',
    'gold',
  ];
  const biomeTargets = [56, 118, 180, 242, 304, 355];

  for (let b = 0; b < 6; b++) {
    const targetY = biomeTargets[b];
    const baseStyle = biomeStyles[b];
    let stepInBiome = 0;

    while (curY < targetY - 3.5) {
      stepInBiome++;
      const progress = curY / 355;

      const roll = rng();
      const isBounce = stepInBiome % 7 === 4 && curY < targetY - 8;
      const isMoving = !isBounce && stepInBiome % 4 === 2;
      const isBeam = !isBounce && !isMoving && b >= 1 && roll > 0.68;
      const hasSweeper = !isBounce && !isBeam && b >= 1 && stepInBiome % 5 === 0;

      const prevWasBounce = platforms[platforms.length - 1]?.kind === 'bounce';
      const dy = prevWasBounce
        ? 5.1 + rng() * 1.2
        : isBounce
          ? 1.2 + rng() * 0.45
          : 1.35 + rng() * 0.62;

      // Always keep spiral safely outside central spire (radius >= 10.5m)
      const radius = 11.5 + Math.sin(curY * 0.045) * 4.2 + (rng() - 0.5) * 1.8;
      const angularStep = prevWasBounce
        ? 0.24
        : isMoving
          ? 0.4
          : 0.33 + (rng() - 0.5) * 0.08;

      const dir = b % 2 === 0 ? -1 : 1;
      angle += dir * angularStep;

      const nextX = Math.cos(angle) * radius;
      const nextZ = Math.sin(angle) * radius;
      const nextY = curY + dy;

      const dx = nextX - curX;
      const dz = nextZ - curZ;
      const horizDist = Math.hypot(dx, dz);
      const maxCenterDist = prevWasBounce ? 7.3 : isMoving ? 8.0 : 6.4;
      let fx = nextX;
      let fz = nextZ;
      if (horizDist > maxCenterDist) {
        const scale = maxCenterDist / horizDist;
        fx = curX + dx * scale;
        fz = curZ + dz * scale;
      }

      // Guard minimum distance from central spire (radius 3.2m)
      const centerR = Math.hypot(fx, fz);
      if (centerR < 9.5) {
        const pushOut = 9.5 / Math.max(0.1, centerR);
        fx *= pushOut;
        fz *= pushOut;
      }

      const shrink = 1 - progress * 0.22;
      if (isBounce) {
        addPlat({
          kind: 'bounce',
          biomeIndex: b,
          x: fx,
          y: nextY,
          z: fz,
          sx: 3.8,
          sy: 0.9,
          sz: 3.8,
          bounceVy: 19.8,
          style: 'spring',
        });
      } else if (isMoving) {
        const verticalLift = b >= 2 && rng() > 0.55;
        const amp = verticalLift ? 0 : 2.5 + rng() * 1.3;
        const perpX = -Math.sin(angle);
        const perpZ = Math.cos(angle);
        addPlat({
          kind: 'moving',
          biomeIndex: b,
          x: fx,
          y: nextY,
          z: fz,
          sx: Math.max(3.4, 4.5 * shrink),
          sy: 0.9,
          sz: Math.max(3.4, 4.5 * shrink),
          moveAmpX: verticalLift ? 0 : perpX * amp,
          moveAmpY: verticalLift ? 2.1 : 0,
          moveAmpZ: verticalLift ? 0 : perpZ * amp,
          moveFreq: 0.95 + b * 0.13,
          movePhase: rng() * Math.PI * 2,
          style: b >= 3 ? 'neon' : 'steel',
        });
      } else if (isBeam) {
        const alongX = Math.abs(fx - curX) > Math.abs(fz - curZ);
        addPlat({
          kind: 'beam',
          biomeIndex: b,
          x: fx,
          y: nextY,
          z: fz,
          sx: alongX ? 6.4 : 2.2,
          sy: 0.8,
          sz: alongX ? 2.2 : 6.4,
          style: baseStyle,
        });
      } else {
        const w = (hasSweeper ? 5.8 : 4.2 + rng() * 1.4) * shrink;
        const d = (hasSweeper ? 5.8 : 4.2 + rng() * 1.4) * shrink;
        addPlat({
          kind: 'static',
          biomeIndex: b,
          x: fx,
          y: nextY,
          z: fz,
          sx: Math.max(3.1, w),
          sy: 1.0,
          sz: Math.max(3.1, d),
          style: stepInBiome % 3 === 0 ? 'stone' : baseStyle,
          sweeper: hasSweeper
            ? {
                length: Math.max(2.6, w * 0.82),
                thickness: 0.28,
                speed: (rng() > 0.5 ? 1 : -1) * (1.45 + b * 0.16),
                phase: rng() * Math.PI * 2,
                heightOffset: 0.78,
              }
            : undefined,
        });
      }

      // Twin co-op side platform
      if (!isBounce && !isBeam && stepInBiome % 6 === 3) {
        const outAngle = angle + (rng() > 0.5 ? 0.26 : -0.26);
        const outR = Math.hypot(fx, fz) + 4.2;
        addPlat({
          kind: 'static',
          biomeIndex: b,
          x: Math.cos(outAngle) * outR,
          y: nextY + 0.15,
          z: Math.sin(outAngle) * outR,
          sx: 3.3,
          sy: 0.85,
          sz: 3.3,
          style: baseStyle,
        });
      }

      curX = fx;
      curY = nextY;
      curZ = fz;
    }

    // End-of-biome Grand Checkpoint Terrace (or Summit Altar at center top!)
    const isFinal = b === 5;
    angle += (b % 2 === 0 ? -1 : 1) * 0.3;
    const cpRadius = isFinal ? 0 : 12.0;
    const cpX = isFinal ? 0 : Math.cos(angle) * cpRadius;
    const cpZ = isFinal ? 0 : Math.sin(angle) * cpRadius;

    if (isFinal) {
      addPlat({
        kind: 'static',
        biomeIndex: 5,
        x: curX * 0.48,
        y: targetY - 2.0,
        z: curZ * 0.48,
        sx: 4.8,
        sy: 1.0,
        sz: 4.8,
        style: 'gold',
      });
    }

    const cpPlat = addPlat({
      kind: isFinal ? 'summit' : 'checkpoint',
      biomeIndex: b,
      x: cpX,
      y: targetY,
      z: cpZ,
      sx: isFinal ? 14 : 9.6,
      sy: isFinal ? 1.6 : 1.3,
      sz: isFinal ? 14 : 9.6,
      checkpointIndex: b + 1,
      style: isFinal ? 'gold' : baseStyle,
    });

    checkpoints.push({
      index: b + 1,
      x: cpPlat.x,
      y: cpPlat.y + cpPlat.sy * 0.5 + 0.05,
      z: cpPlat.z,
      biomeIndex: b,
    });

    curX = cpPlat.x;
    curY = cpPlat.y;
    curZ = cpPlat.z;
  }

  // Compute guideYaw pointing from each main-path platform to the next
  for (let i = 0; i < platforms.length - 1; i++) {
    const a = platforms[i];
    const b = platforms[i + 1];
    a.guideYaw = Math.atan2(b.x - a.x, b.z - a.z);
  }

  const bucketSize = 12;
  const buckets = new Map<number, PlatformDef[]>();
  for (const p of platforms) {
    const minY = p.y - p.sy * 0.5 - p.moveAmpY - 2;
    const maxY = p.y + p.sy * 0.5 + p.moveAmpY + 2;
    const bStart = Math.floor(minY / bucketSize);
    const bEnd = Math.floor(maxY / bucketSize);
    for (let bi = bStart; bi <= bEnd; bi++) {
      let arr = buckets.get(bi);
      if (!arr) {
        arr = [];
        buckets.set(bi, arr);
      }
      arr.push(p);
    }
  }

  return {
    platforms,
    checkpoints,
    buckets,
    bucketSize,
    summitY: 355,
    spireRadius: 3.1,
    spireTopY: 353.5,
  };
}
