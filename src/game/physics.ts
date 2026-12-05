import { GAME_CONSTANTS, type AnimState } from '../shared/protocol';
import {
  evaluatePlatformPos,
  type PlatformDef,
  type TowerWorldData,
} from './towerMap';

export interface PlayerBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  grounded: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  standingPlatformId: number | null;
  anim: AnimState;
  hitFlashTimer: number;
  squash: number;
}

export interface PlayerInput {
  moveX: number;
  moveZ: number;
  cameraYaw: number;
  sprint: boolean;
  jumpHeld: boolean;
  jumpJustPressed: boolean;
  anchorHeld: boolean;
}

export interface PhysicsEvents {
  jumped: boolean;
  bounced: boolean;
  mantled: boolean;
  landedSpeed: number;
  chainClinkTension: number;
  unlockedCheckpointIndex: number | null;
  onSummit: boolean;
  sweeperHit: boolean;
}

const _platPosNow = { x: 0, y: 0, z: 0 };
const _platPosPrev = { x: 0, y: 0, z: 0 };

export function createPlayerBody(x: number, y: number, z: number): PlayerBody {
  return {
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: Math.PI, // Face toward the central tower (-Z) at start!
    grounded: false,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    standingPlatformId: null,
    anim: 'idle',
    hitFlashTimer: 0,
    squash: 1,
  };
}

export function stepPlayerPhysics(
  body: PlayerBody,
  input: PlayerInput,
  partner: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    grounded: boolean;
  } | null,
  world: TowerWorldData,
  worldTime: number,
  dt: number,
  isSymmetricLocal: boolean,
  partnerWeightFactor = 1.0
): PhysicsEvents {
  const events: PhysicsEvents = {
    jumped: false,
    bounced: false,
    mantled: false,
    landedSpeed: 0,
    chainClinkTension: 0,
    unlockedCheckpointIndex: null,
    onSummit: false,
    sweeperHit: false,
  };

  if (body.hitFlashTimer > 0) {
    body.hitFlashTimer = Math.max(0, body.hitFlashTimer - dt);
  }
  body.squash += (1 - body.squash) * (1 - Math.exp(-14 * dt));

  // 1. Carry with moving platform
  if (body.grounded && body.standingPlatformId !== null) {
    const bucketIdx = Math.floor(body.y / world.bucketSize);
    for (let bi = bucketIdx - 1; bi <= bucketIdx + 1; bi++) {
      const list = world.buckets.get(bi);
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.id === body.standingPlatformId && p.kind === 'moving') {
          evaluatePlatformPos(p, worldTime - dt, _platPosPrev);
          evaluatePlatformPos(p, worldTime, _platPosNow);
          body.x += _platPosNow.x - _platPosPrev.x;
          body.y += _platPosNow.y - _platPosPrev.y;
          body.z += _platPosNow.z - _platPosPrev.z;
          break;
        }
      }
    }
  }

  // 2. Coyote & Jump Buffer
  if (body.grounded) {
    body.coyoteTimer = GAME_CONSTANTS.COYOTE_TIME;
  } else {
    body.coyoteTimer = Math.max(0, body.coyoteTimer - dt);
  }

  if (input.jumpJustPressed) {
    body.jumpBufferTimer = GAME_CONSTANTS.JUMP_BUFFER_TIME;
  } else {
    body.jumpBufferTimer = Math.max(0, body.jumpBufferTimer - dt);
  }

  // 3. Movement relative to cameraYaw
  const sinY = Math.sin(input.cameraYaw);
  const cosY = Math.cos(input.cameraYaw);
  let wishX = input.moveX * cosY + input.moveZ * -sinY;
  let wishZ = input.moveX * -sinY + input.moveZ * -cosY;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 1) {
    wishX /= wishLen;
    wishZ /= wishLen;
  }

  const maxSpeed = input.sprint ? GAME_CONSTANTS.SPRINT_SPEED : GAME_CONSTANTS.MOVE_SPEED;
  const targetVx = wishX * maxSpeed;
  const targetVz = wishZ * maxSpeed;

  const accel = body.grounded ? 19.0 : 9.0 * GAME_CONSTANTS.MAX_AIR_CONTROL;
  const friction = body.grounded ? 15.0 : 1.5;
  const blend = wishLen > 0.05 ? 1 - Math.exp(-accel * dt) : 1 - Math.exp(-friction * dt);

  body.vx += (targetVx - body.vx) * blend;
  body.vz += (targetVz - body.vz) * blend;

  if (wishLen > 0.12) {
    const desiredYaw = Math.atan2(wishX, wishZ);
    let diff = desiredYaw - body.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    body.yaw += diff * (1 - Math.exp(-16 * dt));
  }

  // 4. Jump execution
  if (body.jumpBufferTimer > 0 && body.coyoteTimer > 0) {
    body.vy = GAME_CONSTANTS.JUMP_VELOCITY;
    body.grounded = false;
    body.coyoteTimer = 0;
    body.jumpBufferTimer = 0;
    body.standingPlatformId = null;
    body.squash = 1.24;
    events.jumped = true;
  }

  if (!input.jumpHeld && body.vy > 4.2) {
    body.vy *= Math.exp(-6.5 * dt);
  }

  // 5. Gravity
  body.vy += GAME_CONSTANTS.GRAVITY * dt;
  if (body.vy < -34) body.vy = -34;

  // 6. Chain Tether Constraint
  if (partner) {
    const hOffset = 0.95;
    const dx = partner.x - body.x;
    const dy = partner.y + hOffset - (body.y + hOffset);
    const dz = partner.z - body.z;
    const dist = Math.hypot(dx, dy, dz);

    if (dist > GAME_CONSTANTS.CHAIN_SOFT_ZONE) {
      const tensionRatio = Math.min(
        1,
        (dist - GAME_CONSTANTS.CHAIN_SOFT_ZONE) /
          (GAME_CONSTANTS.CHAIN_MAX_LENGTH - GAME_CONSTANTS.CHAIN_SOFT_ZONE)
      );
      if (tensionRatio > 0.78) {
        events.chainClinkTension = tensionRatio;
      }
    }

    if (dist > GAME_CONSTANTS.CHAIN_MAX_LENGTH && dist > 0.0001) {
      const nx = dx / dist;
      const ny = dy / dist;
      const nz = dz / dist;
      const excess = dist - GAME_CONSTANTS.CHAIN_MAX_LENGTH;

      let yieldFactor = 0.65;
      if (!body.grounded && partner.grounded) {
        yieldFactor = 0.96;
      } else if (body.grounded && !partner.grounded) {
        yieldFactor = input.anchorHeld ? 0.12 : 0.24;
      } else if (isSymmetricLocal) {
        yieldFactor = 0.5 * partnerWeightFactor;
      }

      const springAccel = Math.min(95, excess * 52) * yieldFactor;
      body.vx += nx * springAccel * dt;
      body.vy += ny * springAccel * dt;
      body.vz += nz * springAccel * dt;

      const radialVel = body.vx * nx + body.vy * ny + body.vz * nz;
      if (radialVel < 0) {
        const damp = Math.min(0.95, 0.65 + yieldFactor * 0.3);
        body.vx -= nx * radialVel * damp;
        body.vy -= ny * radialVel * damp;
        body.vz -= nz * radialVel * damp;
      }

      const hardCap = GAME_CONSTANTS.CHAIN_MAX_LENGTH + 0.75;
      if (dist > hardCap) {
        const pullBack = (dist - hardCap) * yieldFactor;
        body.x += nx * pullBack;
        body.y += ny * pullBack;
        body.z += nz * pullBack;
      }
    }
  }

  // 7. Integrate position & resolve AABB platform collisions + Ledge Mantle
  const prevY = body.y;
  body.x += body.vx * dt;
  body.z += body.vz * dt;
  body.y += body.vy * dt;

  const wasGrounded = body.grounded;
  const preLandVy = body.vy;
  body.grounded = false;
  body.standingPlatformId = null;

  const r = GAME_CONSTANTS.PLAYER_RADIUS;
  const h = GAME_CONSTANTS.PLAYER_HEIGHT;

  // Solid central spire cylinder collision (cannot walk inside the central column)
  if (body.y < world.spireTopY && body.y + h > -14) {
    const distFromCenter = Math.hypot(body.x, body.z);
    const minAllowedR = world.spireRadius + r;
    if (distFromCenter < minAllowedR) {
      const nx = distFromCenter > 0.001 ? body.x / distFromCenter : 0;
      const nz = distFromCenter > 0.001 ? body.z / distFromCenter : 1;
      body.x = nx * minAllowedR;
      body.z = nz * minAllowedR;
      const dot = body.vx * nx + body.vz * nz;
      if (dot < 0) {
        body.vx -= nx * dot;
        body.vz -= nz * dot;
      }
    }
  }

  const bucketStart = Math.floor((body.y - 3) / world.bucketSize);
  const bucketEnd = Math.floor((body.y + h + 3) / world.bucketSize);
  const checkedIds = new Set<number>();

  for (let bi = bucketStart; bi <= bucketEnd; bi++) {
    const bucket = world.buckets.get(bi);
    if (!bucket) continue;

    for (let i = 0; i < bucket.length; i++) {
      const p: PlatformDef = bucket[i];
      if (checkedIds.has(p.id)) continue;
      checkedIds.add(p.id);

      evaluatePlatformPos(p, worldTime, _platPosNow);
      const halfX = p.sx * 0.5;
      const halfY = p.sy * 0.5;
      const halfZ = p.sz * 0.5;

      const minX = _platPosNow.x - halfX - r;
      const maxX = _platPosNow.x + halfX + r;
      const minZ = _platPosNow.z - halfZ - r;
      const maxZ = _platPosNow.z + halfZ + r;
      const topY = _platPosNow.y + halfY;
      const bottomY = _platPosNow.y - halfY;

      if (body.x > minX && body.x < maxX && body.z > minZ && body.z < maxZ) {
        // Top landing
        if (body.vy <= 0 && prevY >= topY - 0.36 && body.y <= topY + 0.08) {
          body.y = topY;
          if (p.kind === 'bounce') {
            body.vy = p.bounceVy;
            body.grounded = false;
            body.standingPlatformId = null;
            body.squash = 1.32;
            events.bounced = true;
          } else {
            if (!wasGrounded && preLandVy < -4.5) {
              events.landedSpeed = Math.abs(preLandVy);
              body.squash = Math.max(0.74, 1 - Math.abs(preLandVy) * 0.012);
            }
            body.vy = 0;
            body.grounded = true;
            body.standingPlatformId = p.id;
            if (p.kind === 'checkpoint' && typeof p.checkpointIndex === 'number') {
              events.unlockedCheckpointIndex = p.checkpointIndex;
            }
            if (p.kind === 'summit') {
              events.onSummit = true;
              events.unlockedCheckpointIndex = p.checkpointIndex ?? null;
            }
          }
        } else if (
          // Auto Ledge Mantle: if player's chest catches the top 0.58m lip while jumping/moving in!
          !wasGrounded &&
          body.vy > -11.5 &&
          body.y >= topY - 0.58 &&
          body.y < topY - 0.12 &&
          wishLen > 0.15
        ) {
          body.y = topY + 0.02;
          body.vy = 1.8;
          body.grounded = false;
          body.squash = 1.15;
          events.mantled = true;
        } else if (body.vy > 0 && prevY + h <= bottomY + 0.25 && body.y + h > bottomY) {
          body.y = bottomY - h;
          body.vy = -1.2;
        } else if (body.y < topY - 0.15 && body.y + h > bottomY + 0.12) {
          const penLeft = body.x - minX;
          const penRight = maxX - body.x;
          const penBack = body.z - minZ;
          const penFront = maxZ - body.z;
          const minPen = Math.min(penLeft, penRight, penBack, penFront);
          if (minPen === penLeft) {
            body.x = minX;
            if (body.vx > 0) body.vx = 0;
          } else if (minPen === penRight) {
            body.x = maxX;
            if (body.vx < 0) body.vx = 0;
          } else if (minPen === penBack) {
            body.z = minZ;
            if (body.vz > 0) body.vz = 0;
          } else {
            body.z = maxZ;
            if (body.vz < 0) body.vz = 0;
          }
        }
      }

      // Rotating sweeper hazard collision
      if (p.sweeper) {
        const swY = topY + p.sweeper.heightOffset;
        if (body.y < swY + 0.45 && body.y + h > swY - 0.25) {
          const theta = worldTime * p.sweeper.speed + p.sweeper.phase;
          const cosT = Math.cos(theta);
          const sinT = Math.sin(theta);
          const relX = body.x - _platPosNow.x;
          const relZ = body.z - _platPosNow.z;
          const along = relX * cosT + relZ * sinT;
          const perp = -relX * sinT + relZ * cosT;
          if (Math.abs(along) < p.sweeper.length && Math.abs(perp) < p.sweeper.thickness + r) {
            const pushSign = perp >= 0 ? 1 : -1;
            const tangX = -sinT * pushSign;
            const tangZ = cosT * pushSign;
            body.vx = tangX * 9.5;
            body.vz = tangZ * 9.5;
            body.vy = Math.max(body.vy, 5.2);
            body.grounded = false;
            body.hitFlashTimer = 0.25;
            events.sweeperHit = true;
          }
        }
      }
    }
  }

  const horizSpeed = Math.hypot(body.vx, body.vz);
  if (body.grounded) {
    body.anim = horizSpeed > 0.7 ? 'run' : 'idle';
  } else if (
    partner &&
    Math.hypot(partner.x - body.x, partner.y - body.y, partner.z - body.z) >
      GAME_CONSTANTS.CHAIN_MAX_LENGTH * 0.94 &&
    partner.y > body.y + 1.2
  ) {
    body.anim = 'dangle';
  } else if (body.vy > 1.0) {
    body.anim = 'jump';
  } else {
    body.anim = 'fall';
  }

  return events;
}

export function findShadowGroundY(
  x: number,
  y: number,
  z: number,
  world: TowerWorldData,
  worldTime: number
): number | null {
  let bestY: number | null = null;
  const bucketEnd = Math.floor(y / world.bucketSize);
  const bucketStart = Math.max(Math.floor(-10 / world.bucketSize), bucketEnd - 3);

  for (let bi = bucketStart; bi <= bucketEnd; bi++) {
    const list = world.buckets.get(bi);
    if (!list) continue;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      evaluatePlatformPos(p, worldTime, _platPosNow);
      const halfX = p.sx * 0.5;
      const halfZ = p.sz * 0.5;
      const topY = _platPosNow.y + p.sy * 0.5;
      if (
        topY <= y + 0.25 &&
        x >= _platPosNow.x - halfX - 0.1 &&
        x <= _platPosNow.x + halfX + 0.1 &&
        z >= _platPosNow.z - halfZ - 0.1 &&
        z <= _platPosNow.z + halfZ + 0.1
      ) {
        if (bestY === null || topY > bestY) {
          bestY = topY;
        }
      }
    }
  }
  return bestY;
}
