import * as THREE from 'three';
import type { AnimState, PlayerSlot } from '../shared/protocol';
import {
  evaluatePlatformPos,
  type PlatformDef,
  type TowerWorldData,
} from './towerMap';

export interface ClimberRig {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  capePivot: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  harnessAnchorLocal: THREE.Vector3;
  shadowDisc: THREE.Mesh;
  torsoMat: THREE.MeshStandardMaterial;
  visorMat: THREE.MeshStandardMaterial;
  povHideMeshes: THREE.Object3D[];
}

export interface DynamicPlatformVisual {
  def: PlatformDef;
  group: THREE.Group;
  sweeperPivot?: THREE.Group;
  bounceCap?: THREE.Mesh;
  beaconCrystal?: THREE.Mesh;
  beaconRing?: THREE.Mesh;
  haloMesh?: THREE.Mesh;
}

export interface BuiltWorldScene {
  worldGroup: THREE.Group;
  skyDome: THREE.Mesh;
  skyUniforms: {
    uZenithColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uTime: { value: number };
    uStarAlpha: { value: number };
  };
  waterUniforms: { uTime: { value: number } };
  motesPoints: THREE.Points;
  dynamicPlatforms: DynamicPlatformVisual[];
  checkpointVisuals: Map<number, DynamicPlatformVisual>;
  cloudsMesh: THREE.InstancedMesh;
  cloudOffsets: { x: number; y: number; z: number; speed: number; scale: number }[];
  dispose: () => void;
}

function makeCanvasTexture(
  drawFn: (ctx: CanvasRenderingContext2D, size: number) => void,
  maxAnisotropy: number,
  repeat = 1,
  isColor = true
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  drawFn(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = maxAnisotropy;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(5, 8, 16, 0.78)');
  grad.addColorStop(0.55, 'rgba(5, 8, 16, 0.34)');
  grad.addColorStop(1, 'rgba(5, 8, 16, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSoftGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.38)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createClimberRig(
  slot: PlayerSlot,
  shadowTexture: THREE.CanvasTexture
): ClimberRig {
  const isP1 = slot === 1;
  const primaryHex = isP1 ? 0xff6b35 : 0x06b6d4;
  const accentHex = isP1 ? 0xfbbf24 : 0x67e8f9;
  const capeHex = isP1 ? 0xf97316 : 0x22d3ee;
  const darkHex = 0x1e293b;
  const skinHex = 0xf1c27d;

  const group = new THREE.Group();
  const bodyPivot = new THREE.Group();
  group.add(bodyPivot);

  const torsoMat = new THREE.MeshStandardMaterial({
    color: primaryHex,
    roughness: 0.48,
    metalness: 0.16,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: darkHex,
    roughness: 0.78,
    metalness: 0.08,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.2,
    metalness: 0.9,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: skinHex,
    roughness: 0.72,
    metalness: 0.02,
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 0.85,
    roughness: 0.15,
    metalness: 0.65,
  });
  const capeMat = new THREE.MeshStandardMaterial({
    color: capeHex,
    emissive: capeHex,
    emissiveIntensity: 0.18,
    roughness: 0.82,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const bootMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.6,
    metalness: 0.3,
  });

  const povHideMeshes: THREE.Object3D[] = [];

  // 1. Torso Jacket + Chest Harness Strap
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.68, 0.34), torsoMat);
  torso.position.y = 0.98;
  torso.castShadow = true;
  bodyPivot.add(torso);
  povHideMeshes.push(torso);

  const chestStrap = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 0.37), metalMat);
  chestStrap.position.y = 0.95;
  bodyPivot.add(chestStrap);
  povHideMeshes.push(chestStrap);

  // 2. Collar
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.29, 0.12, 12), metalMat);
  collar.position.y = 1.34;
  bodyPivot.add(collar);
  povHideMeshes.push(collar);

  // 3. Climbing Backpack + Metallic Carabiner Anchor
  const pack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 0.22), pantsMat);
  pack.position.set(0, 1.0, -0.25);
  pack.castShadow = true;
  bodyPivot.add(pack);
  povHideMeshes.push(pack);

  const carabiner = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.032, 8, 16), metalMat);
  carabiner.position.set(0, 0.96, -0.37);
  carabiner.rotation.y = Math.PI / 2;
  bodyPivot.add(carabiner);
  povHideMeshes.push(carabiner);

  // 4. Fluttering Explorer Scarf / Cape
  const capePivot = new THREE.Group();
  capePivot.position.set(0, 1.32, -0.22);
  const capeMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.72, 0.035), capeMat);
  capeMesh.position.set(0, -0.36, -0.06);
  capeMesh.castShadow = true;
  capePivot.add(capeMesh);
  bodyPivot.add(capePivot);
  povHideMeshes.push(capePivot);

  // 5. Head Group (Head + Helmet + Glowing Visor)
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.56;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 14), skinMat);
  head.castShadow = true;
  headGroup.add(head);

  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.248, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
    torsoMat
  );
  helmet.position.y = 0.02;
  helmet.castShadow = true;
  headGroup.add(helmet);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.11, 0.16), visorMat);
  visor.position.set(0, 0, 0.17);
  headGroup.add(visor);
  bodyPivot.add(headGroup);
  povHideMeshes.push(headGroup);

  // 6-7. Articulated Arms + Gloves
  const buildArm = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.38, 1.26, 0);
    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.36, 4, 8), torsoMat);
    sleeve.position.y = -0.22;
    sleeve.castShadow = true;
    pivot.add(sleeve);
    const glove = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 10), visorMat);
    glove.position.y = -0.45;
    pivot.add(glove);
    bodyPivot.add(pivot);
    return pivot;
  };
  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  // 8-9. Articulated Legs + Boots
  const buildLeg = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.16, 0.64, 0);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.34, 4, 8), pantsMat);
    leg.position.y = -0.24;
    leg.castShadow = true;
    pivot.add(leg);
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.14, 0.29), bootMat);
    boot.position.set(0, -0.52, 0.04);
    boot.castShadow = true;
    pivot.add(boot);
    bodyPivot.add(pivot);
    return pivot;
  };
  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  // 10. Soft radial contact shadow
  const shadowDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(1.42, 1.42),
    new THREE.MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      depthWrite: false,
      opacity: 0.75,
    })
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.renderOrder = 2;

  return {
    group,
    bodyPivot,
    headGroup,
    capePivot,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    harnessAnchorLocal: new THREE.Vector3(0, 0.96, -0.37),
    shadowDisc,
    torsoMat,
    visorMat,
    povHideMeshes,
  };
}

export function setClimberPovVisibility(rig: ClimberRig, hideForPov: boolean): void {
  for (let i = 0; i < rig.povHideMeshes.length; i++) {
    rig.povHideMeshes[i].visible = !hideForPov;
  }
  rig.leftLeg.visible = !hideForPov;
  rig.rightLeg.visible = !hideForPov;
}

export function animateClimberRig(
  rig: ClimberRig,
  anim: AnimState,
  time: number,
  speedRatio: number,
  squash: number,
  hitFlash: number
): void {
  const invSq = 1 / Math.sqrt(Math.max(0.6, squash));
  rig.bodyPivot.scale.set(invSq, squash, invSq);

  if (hitFlash > 0) {
    rig.torsoMat.emissive.setHex(0xffffff);
    rig.torsoMat.emissiveIntensity = hitFlash * 2.5;
  } else {
    rig.torsoMat.emissive.setHex(0x000000);
    rig.torsoMat.emissiveIntensity = 0;
  }

  // Cape billow physics
  const capeBaseTilt =
    anim === 'fall'
      ? -1.15
      : anim === 'jump'
        ? -0.65
        : anim === 'run'
          ? -(0.28 + speedRatio * 0.52)
          : -0.14;
  rig.capePivot.rotation.x =
    capeBaseTilt + Math.sin(time * (4.5 + speedRatio * 7.5)) * (0.08 + speedRatio * 0.14);

  if (anim === 'run') {
    const stride = time * (9.5 + speedRatio * 3.5);
    const amp = 0.68 * Math.min(1, 0.35 + speedRatio * 0.75);
    rig.leftLeg.rotation.x = Math.sin(stride) * amp;
    rig.rightLeg.rotation.x = -Math.sin(stride) * amp;
    rig.leftArm.rotation.x = -Math.sin(stride) * amp * 0.9;
    rig.rightArm.rotation.x = Math.sin(stride) * amp * 0.9;
    rig.leftArm.rotation.z = -0.14;
    rig.rightArm.rotation.z = 0.14;
    rig.bodyPivot.position.y = Math.abs(Math.cos(stride)) * 0.055;
  } else if (anim === 'jump') {
    rig.leftLeg.rotation.x = -0.45;
    rig.rightLeg.rotation.x = 0.35;
    rig.leftArm.rotation.x = -2.1;
    rig.rightArm.rotation.x = -1.7;
    rig.leftArm.rotation.z = -0.35;
    rig.rightArm.rotation.z = 0.35;
    rig.bodyPivot.position.y = 0;
  } else if (anim === 'fall') {
    const flail = Math.sin(time * 14) * 0.25;
    rig.leftLeg.rotation.x = 0.28 + flail;
    rig.rightLeg.rotation.x = -0.2 - flail;
    rig.leftArm.rotation.x = -2.4 + flail;
    rig.rightArm.rotation.x = -2.4 - flail;
    rig.leftArm.rotation.z = -0.55;
    rig.rightArm.rotation.z = 0.55;
    rig.bodyPivot.position.y = 0;
  } else if (anim === 'dangle') {
    const sway = Math.sin(time * 5.2) * 0.18;
    rig.leftLeg.rotation.x = 0.35 + sway;
    rig.rightLeg.rotation.x = 0.22 - sway;
    rig.leftArm.rotation.x = -2.75;
    rig.rightArm.rotation.x = -2.75;
    rig.leftArm.rotation.z = -0.25;
    rig.rightArm.rotation.z = 0.25;
    rig.bodyPivot.position.y = 0;
  } else {
    const breath = Math.sin(time * 2.4) * 0.03;
    rig.leftLeg.rotation.x = 0;
    rig.rightLeg.rotation.x = 0;
    rig.leftArm.rotation.x = breath;
    rig.rightArm.rotation.x = -breath;
    rig.leftArm.rotation.z = -0.12;
    rig.rightArm.rotation.z = 0.12;
    rig.bodyPivot.position.y = Math.sin(time * 2.4) * 0.015;
  }
}

export function buildTowerSceneMeshes(
  world: TowerWorldData,
  maxAnisotropy: number
): BuiltWorldScene {
  const worldGroup = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // ============================================================================
  // 1. PROCEDURAL GRADIENT SKY DOME + SUN HALO + TWINKLING HIGH-ALTITUDE STARS
  // ============================================================================
  const skyUniforms = {
    uZenithColor: { value: new THREE.Color(0x1d4ed8) },
    uHorizonColor: { value: new THREE.Color(0xbae6fd) },
    uSunColor: { value: new THREE.Color(0xfffbeb) },
    uSunDir: { value: new THREE.Vector3(0.48, 0.52, -0.7).normalize() },
    uTime: { value: 0 },
    uStarAlpha: { value: 0 },
  };

  const skyDome = new THREE.Mesh(
    track(new THREE.SphereGeometry(460, 32, 24)),
    track(
      new THREE.ShaderMaterial({
        uniforms: skyUniforms,
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: `
          varying vec3 vWorldDir;
          void main() {
            vWorldDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec3 vWorldDir;
          uniform vec3 uZenithColor;
          uniform vec3 uHorizonColor;
          uniform vec3 uSunColor;
          uniform vec3 uSunDir;
          uniform float uTime;
          uniform float uStarAlpha;

          float hash(vec3 p) {
            p = fract(p * 0.3183099 + 0.1);
            p *= 17.0;
            return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
          }

          void main() {
            vec3 dir = normalize(vWorldDir);
            float h = clamp(dir.y * 0.85 + 0.18, 0.0, 1.0);
            vec3 sky = mix(uHorizonColor, uZenithColor, pow(h, 0.72));

            float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
            float sunHalo = pow(sunDot, 12.0) * 0.42;
            float sunDisc = smoothstep(0.9965, 0.9988, sunDot);
            sky += uSunColor * (sunHalo + sunDisc * 1.35);

            if (uStarAlpha > 0.01 && dir.y > 0.02) {
              vec3 starCell = floor(dir * 190.0);
              float rnd = hash(starCell);
              if (rnd > 0.992) {
                float twinkle = 0.55 + 0.45 * sin(uTime * 3.5 + rnd * 120.0);
                sky += vec3(0.9, 0.95, 1.0) * twinkle * uStarAlpha * smoothstep(0.02, 0.35, dir.y);
              }
            }

            gl_FragColor = vec4(sky, 1.0);
          }
        `,
      })
    )
  );
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  worldGroup.add(skyDome);

  // ============================================================================
  // 2. PROCEDURAL PBR SURFACE TEXTURES & MATERIALS
  // ============================================================================
  const timberTex = track(
    makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#9c6644';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 8; i++) {
        const y = (i * s) / 8;
        ctx.fillStyle = i % 2 === 0 ? '#a47148' : '#8b5e34';
        ctx.fillRect(0, y, s, s / 8 - 3);
        ctx.fillStyle = '#582f0e';
        ctx.fillRect(0, y + s / 8 - 3, s, 3);
      }
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      for (let i = 0; i < 40; i++) {
        ctx.fillRect((i * 47) % s, (i * 29) % s, 28, 2);
      }
    }, maxAnisotropy, 2)
  );

  const stoneTex = track(
    makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#64748b';
      ctx.fillRect(0, 0, s, s);
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          const shade = 96 + ((r * 11 + c * 17) % 28);
          ctx.fillStyle = `rgb(${shade}, ${shade + 8}, ${shade + 18})`;
          ctx.fillRect(c * 64 + 2, r * 64 + 2, 60, 60);
        }
      }
    }, maxAnisotropy, 2)
  );

  const steelTex = track(
    makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#334155';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 4;
      for (let i = -s; i < s * 2; i += 32) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + s, s);
        ctx.stroke();
      }
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(0, 0, s, 14);
      ctx.fillRect(0, s - 14, s, 14);
    }, maxAnisotropy, 1)
  );

  const mossTex = track(
    makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#3f6212';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#65a30d';
      for (let i = 0; i < 130; i++) {
        ctx.fillRect((i * 53) % s, (i * 97) % s, 16, 16);
      }
      ctx.strokeStyle = '#ecfccb';
      ctx.lineWidth = 3;
      ctx.strokeRect(4, 4, s - 8, s - 8);
    }, maxAnisotropy, 2)
  );

  const neonTex = track(
    makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 7;
      ctx.strokeRect(6, 6, s - 12, s - 12);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 2;
      for (let i = 32; i < s; i += 32) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, s);
        ctx.moveTo(0, i);
        ctx.lineTo(s, i);
        ctx.stroke();
      }
    }, maxAnisotropy, 1)
  );

  const obsidianTex = track(
    makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#1c1917';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, 48);
      ctx.lineTo(95, 110);
      ctx.lineTo(180, 72);
      ctx.lineTo(256, 150);
      ctx.moveTo(60, 256);
      ctx.lineTo(130, 175);
      ctx.lineTo(210, 220);
      ctx.stroke();
    }, maxAnisotropy, 1)
  );

  const goldTex = track(
    makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 10;
      ctx.strokeRect(8, 8, s - 16, s - 16);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.strokeRect(32, 32, s - 64, s - 64);
    }, maxAnisotropy, 1)
  );

  const materials: Record<PlatformDef['style'], THREE.MeshStandardMaterial> = {
    timber: track(new THREE.MeshStandardMaterial({ map: timberTex, roughness: 0.76, metalness: 0.06 })),
    stone: track(new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.84, metalness: 0.08 })),
    steel: track(new THREE.MeshStandardMaterial({ map: steelTex, roughness: 0.32, metalness: 0.82 })),
    moss: track(new THREE.MeshStandardMaterial({ map: mossTex, roughness: 0.7, metalness: 0.05 })),
    neon: track(
      new THREE.MeshStandardMaterial({
        map: neonTex,
        emissive: 0x06b6d4,
        emissiveIntensity: 0.45,
        roughness: 0.22,
        metalness: 0.8,
      })
    ),
    obsidian: track(
      new THREE.MeshStandardMaterial({
        map: obsidianTex,
        emissive: 0xc2410c,
        emissiveIntensity: 0.52,
        roughness: 0.6,
        metalness: 0.28,
      })
    ),
    gold: track(
      new THREE.MeshStandardMaterial({
        map: goldTex,
        roughness: 0.18,
        metalness: 0.72,
      })
    ),
    spring: track(
      new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x059669,
        emissiveIntensity: 0.5,
        roughness: 0.25,
        metalness: 0.7,
      })
    ),
  };

  const trimDarkMat = track(
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.78 })
  );
  const lanternGlowMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    })
  );
  const foliageMat = track(
    new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.85, metalness: 0.02 })
  );
  const hazardMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0xe11d48,
      emissiveIntensity: 0.65,
      roughness: 0.28,
      metalness: 0.5,
    })
  );
  const goldAccentMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0xeab308,
      emissiveIntensity: 0.42,
      roughness: 0.18,
      metalness: 0.92,
    })
  );
  const guideChevronMat = track(
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    })
  );
  const glowTex = track(createSoftGlowTexture());
  const glowSpriteMat = track(
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  // Shared Geometries
  const unitBoxGeo = track(new THREE.BoxGeometry(1, 1, 1));
  const sweeperCylGeo = track(new THREE.CylinderGeometry(0.28, 0.36, 0.65, 12));
  const beaconBaseGeo = track(new THREE.CylinderGeometry(0.95, 1.25, 0.4, 8));
  const beaconCrystalGeo = track(new THREE.OctahedronGeometry(0.58, 0));
  const beaconRingGeo = track(new THREE.TorusGeometry(1.2, 0.09, 10, 28));
  const bounceSpringGeo = track(new THREE.TorusGeometry(1.15, 0.17, 10, 24));
  const bounceCapGeo = track(new THREE.CylinderGeometry(1.4, 1.5, 0.24, 20));
  const bushGeo = track(new THREE.DodecahedronGeometry(0.45, 0));
  const chevronGeo = track(new THREE.ConeGeometry(0.24, 0.45, 4));
  chevronGeo.rotateX(Math.PI / 2);

  const dynamicPlatforms: DynamicPlatformVisual[] = [];
  const checkpointVisuals = new Map<number, DynamicPlatformVisual>();

  for (let idx = 0; idx < world.platforms.length; idx++) {
    const p = world.platforms[idx];
    const platGroup = new THREE.Group();
    platGroup.position.set(p.x, p.y, p.z);

    // Primary slab
    const slab = new THREE.Mesh(unitBoxGeo, materials[p.style]);
    slab.scale.set(p.sx, p.sy, p.sz);
    slab.castShadow = true;
    slab.receiveShadow = true;
    platGroup.add(slab);

    // Architectural bevel collar / under-chassis
    const underTrim = new THREE.Mesh(unitBoxGeo, trimDarkMat);
    underTrim.scale.set(p.sx * 0.88, p.sy * 0.42, p.sz * 0.88);
    underTrim.position.y = -p.sy * 0.54;
    platGroup.add(underTrim);

    // Biome-specific corner embellishments on medium/wide platforms
    if (p.kind !== 'beam' && p.sx >= 3.2 && p.sz >= 3.2) {
      if (p.biomeIndex === 0 && (idx % 3 === 0 || p.checkpointIndex === 0)) {
        // Harbor Lantern Posts on outer corners
        const post = new THREE.Mesh(unitBoxGeo, trimDarkMat);
        post.scale.set(0.18, 1.35, 0.18);
        post.position.set(-p.sx * 0.42, p.sy * 0.5 + 0.68, -p.sz * 0.42);
        platGroup.add(post);

        const lantern = new THREE.Mesh(unitBoxGeo, lanternGlowMat);
        lantern.scale.set(0.28, 0.32, 0.28);
        lantern.position.set(-p.sx * 0.42, p.sy * 0.5 + 1.45, -p.sz * 0.42);
        platGroup.add(lantern);
      } else if (p.biomeIndex === 2 && idx % 2 === 0) {
        // Hanging Gardens Foliage Tufts
        const bush = new THREE.Mesh(bushGeo, foliageMat);
        bush.position.set(p.sx * 0.38, p.sy * 0.5 + 0.28, p.sz * 0.38);
        platGroup.add(bush);
      } else if (p.biomeIndex === 4) {
        // Volcanic Magma Under-Core
        const ember = new THREE.Mesh(unitBoxGeo, hazardMat);
        ember.scale.set(p.sx * 0.72, 0.16, p.sz * 0.72);
        ember.position.y = -p.sy * 0.76;
        platGroup.add(ember);
      } else if (p.biomeIndex === 5 && p.kind !== 'summit') {
        // Celestial Gold Corner Finials
        const finial = new THREE.Mesh(unitBoxGeo, goldAccentMat);
        finial.scale.set(0.26, 0.65, 0.26);
        finial.position.set(p.sx * 0.42, p.sy * 0.5 + 0.32, -p.sz * 0.42);
        platGroup.add(finial);
      }
    }

    // Glowing path-guide chevron on every 3rd platform (pointing toward next jump)
    if (p.kind !== 'summit' && idx % 3 === 0) {
      const chev = new THREE.Mesh(chevronGeo, guideChevronMat);
      chev.rotation.y = p.guideYaw;
      chev.position.set(
        Math.sin(p.guideYaw) * (p.sx * 0.36),
        p.sy * 0.5 + 0.26,
        Math.cos(p.guideYaw) * (p.sz * 0.36)
      );
      platGroup.add(chev);
    }

    const visual: DynamicPlatformVisual = { def: p, group: platGroup };

    if (p.kind === 'bounce') {
      const springRing = new THREE.Mesh(bounceSpringGeo, goldAccentMat);
      springRing.rotation.x = Math.PI / 2;
      springRing.position.y = p.sy * 0.5 + 0.16;
      platGroup.add(springRing);

      const cap = new THREE.Mesh(bounceCapGeo, materials.spring);
      cap.position.y = p.sy * 0.5 + 0.32;
      cap.castShadow = true;
      platGroup.add(cap);
      visual.bounceCap = cap;

      const halo = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), glowSpriteMat);
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = p.sy * 0.5 + 0.46;
      platGroup.add(halo);
      visual.haloMesh = halo;
    }

    if (p.sweeper) {
      const hub = new THREE.Mesh(sweeperCylGeo, trimDarkMat);
      hub.position.y = p.sy * 0.5 + 0.32;
      platGroup.add(hub);

      const pivot = new THREE.Group();
      pivot.position.y = p.sy * 0.5 + p.sweeper.heightOffset;
      const bar = new THREE.Mesh(unitBoxGeo, hazardMat);
      bar.scale.set(p.sweeper.length * 2, p.sweeper.thickness * 1.4, p.sweeper.thickness * 1.4);
      bar.castShadow = true;
      pivot.add(bar);

      const capL = new THREE.Mesh(unitBoxGeo, goldAccentMat);
      capL.scale.set(0.32, 0.44, 0.44);
      capL.position.x = p.sweeper.length;
      pivot.add(capL);

      const capR = capL.clone();
      capR.position.x = -p.sweeper.length;
      pivot.add(capR);

      platGroup.add(pivot);
      visual.sweeperPivot = pivot;
    }

    if (p.kind === 'checkpoint' && p.checkpointIndex && p.checkpointIndex > 0) {
      const beaconOffsetX = p.sx * 0.36;
      const beaconOffsetZ = -p.sz * 0.36;

      const plinth = new THREE.Mesh(beaconBaseGeo, trimDarkMat);
      plinth.position.set(beaconOffsetX, p.sy * 0.5 + 0.2, beaconOffsetZ);
      platGroup.add(plinth);

      const crystalMat = track(
        new THREE.MeshStandardMaterial({
          color: 0xf59e0b,
          emissive: 0xd97706,
          emissiveIntensity: 0.75,
          roughness: 0.15,
          metalness: 0.35,
        })
      );
      const crystal = new THREE.Mesh(beaconCrystalGeo, crystalMat);
      crystal.position.set(beaconOffsetX, p.sy * 0.5 + 1.55, beaconOffsetZ);
      platGroup.add(crystal);

      const ringMat = track(
        new THREE.MeshStandardMaterial({
          color: 0xfbbf24,
          emissive: 0xf59e0b,
          emissiveIntensity: 0.5,
          roughness: 0.22,
          metalness: 0.75,
        })
      );
      const ring = new THREE.Mesh(beaconRingGeo, ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, p.sy * 0.5 + 0.06, 0);
      platGroup.add(ring);

      visual.beaconCrystal = crystal;
      visual.beaconRing = ring;
      checkpointVisuals.set(p.checkpointIndex, visual);
    }

    if (p.kind === 'summit') {
      const archGeo = track(new THREE.TorusGeometry(4.6, 0.4, 12, 36, Math.PI));
      const arch = new THREE.Mesh(archGeo, goldAccentMat);
      arch.position.y = p.sy * 0.5;
      platGroup.add(arch);

      const pillarGeo = track(new THREE.CylinderGeometry(0.45, 0.55, 5.4, 10));
      const pL = new THREE.Mesh(pillarGeo, materials.gold);
      pL.position.set(-4.6, p.sy * 0.5 + 2.7, 0);
      platGroup.add(pL);
      const pR = pL.clone();
      pR.position.x = 4.6;
      platGroup.add(pR);

      const crownCrystal = new THREE.Mesh(
        track(new THREE.OctahedronGeometry(1.15, 0)),
        goldAccentMat
      );
      crownCrystal.position.set(0, p.sy * 0.5 + 3.9, 0);
      platGroup.add(crownCrystal);
      visual.beaconCrystal = crownCrystal;

      // Skyward Summit Light Beam
      const beamMat = track(
        new THREE.MeshBasicMaterial({
          color: 0xfef08a,
          transparent: true,
          opacity: 0.16,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      const beam = new THREE.Mesh(
        track(new THREE.CylinderGeometry(0.5, 2.2, 65, 16, 1, true)),
        beamMat
      );
      beam.position.y = p.sy * 0.5 + 32;
      platGroup.add(beam);
    }

    worldGroup.add(platGroup);
    if (
      p.kind === 'moving' ||
      p.kind === 'bounce' ||
      p.kind === 'checkpoint' ||
      p.kind === 'summit' ||
      p.sweeper
    ) {
      dynamicPlatforms.push(visual);
    }
  }

  // ============================================================================
  // 3. CENTRAL MEGA-SPIRE (Cleanly capped below Summit Altar at y = 353.5!)
  // ============================================================================
  const coreHeight = world.spireTopY + 14;
  const coreTower = new THREE.Mesh(
    track(new THREE.CylinderGeometry(world.spireRadius - 0.15, world.spireRadius + 0.4, coreHeight, 12)),
    track(
      new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.65,
        metalness: 0.52,
      })
    )
  );
  coreTower.position.set(0, coreHeight * 0.5 - 14, 0);
  coreTower.receiveShadow = true;
  worldGroup.add(coreTower);

  // External vertical steel rib columns on central spire (4 ribs)
  const ribGeo = track(new THREE.BoxGeometry(0.55, coreHeight, 0.55));
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const rib = new THREE.Mesh(ribGeo, trimDarkMat);
    rib.position.set(
      Math.cos(a) * (world.spireRadius + 0.15),
      coreHeight * 0.5 - 14,
      Math.sin(a) * (world.spireRadius + 0.15)
    );
    worldGroup.add(rib);
  }

  // Glowing Biome Divider Rings on Spire
  const bandGeo = track(new THREE.TorusGeometry(world.spireRadius + 0.65, 0.24, 8, 28));
  const bandMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.78,
      roughness: 0.22,
      metalness: 0.85,
    })
  );
  for (let h = 56; h <= 340; h += 58) {
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = h;
    worldGroup.add(band);
  }

  // ============================================================================
  // 4. ANIMATED SHIMMERING OCEAN SURFACE (onBeforeCompile wave shader)
  // ============================================================================
  const waterUniforms = { uTime: { value: 0 } };
  const seaMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x0c4a6e,
      roughness: 0.16,
      metalness: 0.62,
    })
  );
  seaMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = waterUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float wave = sin(position.x * 0.09 + uTime * 1.4) * 0.35 + cos(position.y * 0.08 + uTime * 1.1) * 0.35;
         transformed.z += wave;`
      );
  };
  const seaMesh = new THREE.Mesh(track(new THREE.CircleGeometry(650, 64, 0, Math.PI * 2)), seaMat);
  seaMesh.rotation.x = -Math.PI / 2;
  seaMesh.position.y = -12;
  seaMesh.receiveShadow = true;
  worldGroup.add(seaMesh);

  // Distant monumental horizon sea-cliffs (InstancedMesh)
  const cliffGeo = track(new THREE.CylinderGeometry(4, 15, 130, 7));
  const cliffMat = track(
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9, metalness: 0.06 })
  );
  const cliffCount = 26;
  const cliffsMesh = new THREE.InstancedMesh(cliffGeo, cliffMat, cliffCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < cliffCount; i++) {
    const a = (i / cliffCount) * Math.PI * 2;
    const dist = 78 + (i % 4) * 32;
    const scaleH = 0.75 + (i % 5) * 0.45;
    dummy.position.set(Math.cos(a) * dist, -12 + 46 * scaleH, Math.sin(a) * dist);
    dummy.rotation.y = i * 0.9;
    dummy.scale.set(1 + (i % 3) * 0.4, scaleH, 1 + (i % 2) * 0.4);
    dummy.updateMatrix();
    cliffsMesh.setMatrixAt(i, dummy.matrix);
  }
  cliffsMesh.instanceMatrix.needsUpdate = true;
  cliffsMesh.computeBoundingSphere();
  worldGroup.add(cliffsMesh);

  // ============================================================================
  // 5. DRIFTING CLOUDS & ATMOSPHERIC DUST MOTES
  // ============================================================================
  const cloudGeo = track(new THREE.DodecahedronGeometry(3.9, 1));
  const cloudMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.84,
    })
  );
  const cloudCount = 80;
  const cloudsMesh = new THREE.InstancedMesh(cloudGeo, cloudMat, cloudCount);
  cloudsMesh.frustumCulled = false;
  const cloudOffsets: BuiltWorldScene['cloudOffsets'] = [];
  for (let i = 0; i < cloudCount; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const r = 30 + (i % 6) * 14;
    const y = 30 + (i / cloudCount) * 345;
    const scale = 0.8 + (i % 4) * 0.45;
    cloudOffsets.push({
      x: Math.cos(a) * r,
      y,
      z: Math.sin(a) * r,
      speed: 0.45 + (i % 5) * 0.22,
      scale,
    });
    dummy.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
    dummy.scale.set(scale * 1.9, scale * 0.7, scale * 1.25);
    dummy.rotation.set(0, a, 0);
    dummy.updateMatrix();
    cloudsMesh.setMatrixAt(i, dummy.matrix);
  }
  cloudsMesh.instanceMatrix.needsUpdate = true;
  worldGroup.add(cloudsMesh);

  // Atmospheric Dust / Spark Motes distributed around the 360m spire
  const moteCount = 420;
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 6 + Math.random() * 24;
    motePos[i * 3] = Math.cos(a) * r;
    motePos[i * 3 + 1] = Math.random() * 370;
    motePos[i * 3 + 2] = Math.sin(a) * r;
  }
  const moteGeo = track(new THREE.BufferGeometry());
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const motesPoints = new THREE.Points(
    moteGeo,
    track(
      new THREE.PointsMaterial({
        color: 0xfef3c7,
        size: 0.24,
        transparent: true,
        opacity: 0.6,
        sizeAttenuation: true,
      })
    )
  );
  worldGroup.add(motesPoints);

  return {
    worldGroup,
    skyDome,
    skyUniforms,
    waterUniforms,
    motesPoints,
    dynamicPlatforms,
    checkpointVisuals,
    cloudsMesh,
    cloudOffsets,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

const _tmpVec = { x: 0, y: 0, z: 0 };
const _dummyObj = new THREE.Object3D();

export function updateWorldVisuals(
  built: BuiltWorldScene,
  worldTime: number,
  activeCheckpoint: number
): void {
  built.skyUniforms.uTime.value = worldTime;
  built.waterUniforms.uTime.value = worldTime;
  built.motesPoints.rotation.y = worldTime * 0.02;

  for (let i = 0; i < built.dynamicPlatforms.length; i++) {
    const dv = built.dynamicPlatforms[i];
    if (dv.def.kind === 'moving') {
      evaluatePlatformPos(dv.def, worldTime, _tmpVec);
      dv.group.position.set(_tmpVec.x, _tmpVec.y, _tmpVec.z);
    }
    if (dv.sweeperPivot && dv.def.sweeper) {
      dv.sweeperPivot.rotation.y = worldTime * dv.def.sweeper.speed + dv.def.sweeper.phase;
    }
    if (dv.bounceCap) {
      dv.bounceCap.position.y = dv.def.sy * 0.5 + 0.32 + Math.sin(worldTime * 4.5) * 0.04;
    }
    if (dv.beaconCrystal) {
      dv.beaconCrystal.rotation.y = worldTime * 1.5;
      dv.beaconCrystal.position.y =
        dv.def.sy * 0.5 +
        (dv.def.kind === 'summit' ? 3.9 : 1.55) +
        Math.sin(worldTime * 2.4) * 0.16;
    }
  }

  for (const [cpIdx, dv] of built.checkpointVisuals.entries()) {
    const unlocked = cpIdx <= activeCheckpoint;
    if (dv.beaconCrystal) {
      const mat = dv.beaconCrystal.material as THREE.MeshStandardMaterial;
      mat.color.setHex(unlocked ? 0x10b981 : 0xf59e0b);
      mat.emissive.setHex(unlocked ? 0x059669 : 0xd97706);
      mat.emissiveIntensity = unlocked ? 1.25 : 0.75;
    }
    if (dv.beaconRing) {
      const mat = dv.beaconRing.material as THREE.MeshStandardMaterial;
      mat.color.setHex(unlocked ? 0x34d399 : 0xfbbf24);
      mat.emissive.setHex(unlocked ? 0x10b981 : 0xf59e0b);
    }
  }

  for (let i = 0; i < built.cloudOffsets.length; i++) {
    const c = built.cloudOffsets[i];
    const driftAngle = worldTime * 0.015 * c.speed;
    const cosA = Math.cos(driftAngle);
    const sinA = Math.sin(driftAngle);
    _dummyObj.position.set(c.x * cosA - c.z * sinA, c.y, c.x * sinA + c.z * cosA);
    _dummyObj.scale.set(c.scale * 1.9, c.scale * 0.7, c.scale * 1.25);
    _dummyObj.rotation.set(0, driftAngle, 0);
    _dummyObj.updateMatrix();
    built.cloudsMesh.setMatrixAt(i, _dummyObj.matrix);
  }
  built.cloudsMesh.instanceMatrix.needsUpdate = true;
}
