import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  BIOMES,
  GAME_CONSTANTS,
  type PlayerNetState,
  type PlayerSlot,
} from '../shared/protocol';
import { soundSynth } from './audio';
import {
  createPlayerBody,
  findShadowGroundY,
  stepPlayerPhysics,
  type PlayerBody,
} from './physics';
import {
  animateClimberRig,
  buildTowerSceneMeshes,
  createClimberRig,
  createContactShadowTexture,
  setClimberPovVisibility,
  updateWorldVisuals,
} from './sceneBuilder';
import { buildTowerWorld, getBiomeForY } from './towerMap';

export type CameraMode = 'third' | 'pov' | 'wide';

export interface HudTelemetry {
  p1Altitude: number;
  p2Altitude: number;
  tensionPct: number;
  biomeIndex: number;
  biomeNameFa: string;
  biomeNameEn: string;
  elapsedMs: number;
  falls: number;
  partnerDist: number;
  speedMs: number;
  cameraMode: CameraMode;
  pointerLocked: boolean;
}

export interface ViewportActions {
  respawnToCheckpoint: (checkpointIndex: number) => void;
  applyPartnerPullImpulse: (dx: number, dy: number, dz: number) => void;
  updateRemotePartner: (state: PlayerNetState) => void;
  triggerPingRing: (x: number, y: number, z: number) => void;
  cycleCameraMode: () => void;
  sendLocalPing: () => void;
  setVirtualMove: (x: number, z: number, sprint: boolean) => void;
  setVirtualJump: (pressed: boolean) => void;
  triggerVirtualPull: () => void;
}

interface ParkourViewportProps {
  mode: 'preview' | 'online' | 'local';
  localSlot: PlayerSlot;
  partnerName: string;
  localName: string;
  matchStartTime: number;
  serverClockOffsetMs: number;
  activeCheckpoint: number;
  paused: boolean;
  won: boolean;
  onHudUpdate: (hud: HudTelemetry) => void;
  onSendLocalState?: (state: PlayerNetState) => void;
  onCheckpointUnlocked?: (index: number) => void;
  onPullPartner?: (dx: number, dy: number, dz: number) => void;
  onSummitTouch?: (onSummit: boolean) => void;
  onLocalWon?: (elapsedMs: number) => void;
  onPauseRequest?: () => void;
  onRespawnHotkey?: () => void;
  onPingBeacon?: (x: number, y: number, z: number) => void;
  actionsRef: React.MutableRefObject<ViewportActions | null>;
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _quatTwist = new THREE.Quaternion();
const _mat4 = new THREE.Matrix4();
const _scaleVec = new THREE.Vector3(1, 1, 1);
const _colorTmp = new THREE.Color();
const _skyTarget = new THREE.Color();
const _zenithTarget = new THREE.Color();
const _fogTarget = new THREE.Color();
const _projVec = new THREE.Vector3();

const CHAIN_LINK_COUNT = 18;
const PARTICLE_COUNT = 84;

const BIOME_ZENITH_HEX = [
  0x1d4ed8, // Harbor bright sky blue
  0x334155, // Foundry steel slate
  0x0f766e, // Gardens turquoise zenith
  0x0f172a, // Neon midnight
  0x2b0b18, // Volcano crimson night
  0x0b1536, // Celestial starry deep indigo
];

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  colorHex: number;
}

export const ParkourViewport: React.FC<ParkourViewportProps> = ({
  mode,
  localSlot,
  partnerName,
  localName,
  matchStartTime,
  serverClockOffsetMs,
  activeCheckpoint,
  paused,
  won,
  onHudUpdate,
  onSendLocalState,
  onCheckpointUnlocked,
  onPullPartner,
  onSummitTouch,
  onLocalWon,
  onPauseRequest,
  onRespawnHotkey,
  onPingBeacon,
  actionsRef,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const partnerBadgeRef = useRef<HTMLDivElement | null>(null);
  const contextLostRef = useRef<HTMLDivElement | null>(null);

  const propsRef = useRef({
    mode,
    localSlot,
    partnerName,
    localName,
    matchStartTime,
    serverClockOffsetMs,
    activeCheckpoint,
    paused,
    won,
    onHudUpdate,
    onSendLocalState,
    onCheckpointUnlocked,
    onPullPartner,
    onSummitTouch,
    onLocalWon,
    onPauseRequest,
    onRespawnHotkey,
    onPingBeacon,
  });
  propsRef.current = {
    mode,
    localSlot,
    partnerName,
    localName,
    matchStartTime,
    serverClockOffsetMs,
    activeCheckpoint,
    paused,
    won,
    onHudUpdate,
    onSendLocalState,
    onCheckpointUnlocked,
    onPullPartner,
    onSummitTouch,
    onLocalWon,
    onPauseRequest,
    onRespawnHotkey,
    onPingBeacon,
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      if (contextLostRef.current) contextLostRef.current.style.display = 'flex';
    };
    const onContextRestored = () => {
      if (contextLostRef.current) contextLostRef.current.style.display = 'none';
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BIOMES[0].skyHex);
    scene.fog = new THREE.FogExp2(BIOMES[0].fogHex, 0.0044);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTex = pmremGenerator.fromScene(roomEnv, 0.04).texture;
    scene.environment = envTex;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      64,
      container.clientWidth / Math.max(1, container.clientHeight),
      0.12,
      620
    );

    // Balanced 3-Point Outdoor Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xcbeeff, 0x3b4958, 0.78);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff3db, 1.95);
    keyLight.position.set(28, 55, 22);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 140;
    const dShadow = 36;
    keyLight.shadow.camera.left = -dShadow;
    keyLight.shadow.camera.right = dShadow;
    keyLight.shadow.camera.top = dShadow;
    keyLight.shadow.camera.bottom = -dShadow;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.6);
    rimLight.position.set(-24, 18, -32);
    scene.add(rimLight);
    scene.add(rimLight.target);

    // World & Meshes
    const worldData = buildTowerWorld();
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const builtWorld = buildTowerSceneMeshes(worldData, maxAniso);
    scene.add(builtWorld.worldGroup);

    // Climber Rigs
    const shadowTex = createContactShadowTexture();
    const rig1 = createClimberRig(1, shadowTex);
    const rig2 = createClimberRig(2, shadowTex);
    scene.add(rig1.group);
    scene.add(rig2.group);
    scene.add(rig1.shadowDisc);
    scene.add(rig2.shadowDisc);

    // 18-Link Catenary Chain
    const linkGeo = new THREE.TorusGeometry(0.15, 0.046, 8, 16);
    const linkMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.22,
      metalness: 0.9,
    });
    const chainMesh = new THREE.InstancedMesh(linkGeo, linkMat, CHAIN_LINK_COUNT);
    chainMesh.frustumCulled = false;
    chainMesh.castShadow = true;
    for (let i = 0; i < CHAIN_LINK_COUNT; i++) {
      chainMesh.setColorAt(i, new THREE.Color(0xe2e8f0));
    }
    if (chainMesh.instanceColor) chainMesh.instanceColor.needsUpdate = true;
    scene.add(chainMesh);

    // 3D Ping Beacon Ring (appears when you or partner presses G)
    const pingRingGeo = new THREE.TorusGeometry(1.1, 0.08, 10, 32);
    const pingRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
    });
    const pingRingMesh = new THREE.Mesh(pingRingGeo, pingRingMat);
    pingRingMesh.rotation.x = Math.PI / 2;
    pingRingMesh.visible = false;
    scene.add(pingRingMesh);

    const pingPillarGeo = new THREE.CylinderGeometry(0.16, 0.4, 18, 12, 1, true);
    const pingPillarMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const pingPillarMesh = new THREE.Mesh(pingPillarGeo, pingPillarMat);
    pingPillarMesh.position.y = 9;
    pingRingMesh.add(pingPillarMesh);

    let pingRingLife = 0;

    // Pooled Particles
    const particleGeo = new THREE.DodecahedronGeometry(0.13, 0);
    const particleMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const particleMesh = new THREE.InstancedMesh(particleGeo, particleMat, PARTICLE_COUNT);
    particleMesh.frustumCulled = false;
    const particles: ParticleSlot[] = Array.from({ length: PARTICLE_COUNT }, () => ({
      active: false,
      x: 0,
      y: -999,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 0,
      maxLife: 0.5,
      colorHex: 0xffffff,
    }));
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      particleMesh.setColorAt(i, new THREE.Color(0xffffff));
    }
    if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true;
    scene.add(particleMesh);

    function spawnBurst(
      x: number,
      y: number,
      z: number,
      count: number,
      colorHex: number,
      speed = 4.2
    ) {
      let spawned = 0;
      for (let i = 0; i < PARTICLE_COUNT && spawned < count; i++) {
        const slot = particles[i];
        if (!slot.active) {
          slot.active = true;
          slot.x = x + (Math.random() - 0.5) * 0.4;
          slot.y = y + 0.15;
          slot.z = z + (Math.random() - 0.5) * 0.4;
          const a = Math.random() * Math.PI * 2;
          const s = (0.35 + Math.random() * 0.65) * speed;
          slot.vx = Math.cos(a) * s;
          slot.vy = 1.6 + Math.random() * speed * 0.85;
          slot.vz = Math.sin(a) * s;
          slot.life = 0;
          slot.maxLife = 0.35 + Math.random() * 0.3;
          slot.colorHex = colorHex;
          spawned++;
        }
      }
    }

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Spawn cleanly on Start Harbor Pier (checkpoint 0 at z = 14.5, y = 0.75)
    const startCp = worldData.checkpoints[0];
    const body1: PlayerBody = createPlayerBody(startCp.x - 1.6, startCp.y + 0.1, startCp.z);
    const body2: PlayerBody = createPlayerBody(startCp.x + 1.6, startCp.y + 0.1, startCp.z);

    const remoteTarget = {
      x: startCp.x + 1.6,
      y: startCp.y + 0.1,
      z: startCp.z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: Math.PI,
      grounded: true,
      anim: 'idle' as PlayerBody['anim'],
      hasReceived: false,
      lastPacketAt: 0,
    };

    let cameraMode: CameraMode = 'third';
    let cameraYaw = 0;
    let cameraPitch = 0.34;
    let cameraDist = 9.0;
    const camPosSmooth = new THREE.Vector3(startCp.x, startCp.y + 5, startCp.z + 10);
    const camLookSmooth = new THREE.Vector3(startCp.x, startCp.y + 1.5, startCp.z);
    let shakeIntensity = 0;
    let currentFov = 64;
    let povBobPhase = 0;
    let fallsCount = 0;
    let highestYSeen = startCp.y;
    let localSentSeq = 0;
    let lastNetSendTime = 0;
    let lastHudEmitTime = 0;
    let lastSparkTime = 0;
    let prevSummitFlag = false;
    let pullCooldown = 0;
    let localStartMs = performance.now();
    let localWonTriggered = false;
    let lastWorldMode = propsRef.current.mode;

    const heldKeys = new Set<string>();
    let jumpJustPressedP1 = false;
    let jumpJustPressedP2 = false;
    let pullJustPressed = false;
    let isDraggingLook = false;
    let lastMouseX = 0;
    let lastMouseY = 0;

    // Multi-touch virtual input state (for Mobile edition)
    const virtualInput = {
      moveX: 0,
      moveZ: 0,
      sprint: false,
      jumpHeld: false,
    };
    let lookTouchId: number | null = null;
    let lastTouchX = 0;
    let lastTouchY = 0;

    const doCycleCameraMode = () => {
      cameraMode = cameraMode === 'third' ? 'pov' : cameraMode === 'pov' ? 'wide' : 'third';
      if (cameraMode === 'pov') {
        cameraPitch = THREE.MathUtils.clamp(cameraPitch, -1.25, 1.25);
      } else {
        cameraPitch = THREE.MathUtils.clamp(cameraPitch, -0.2, 1.1);
      }
    };

    const doTriggerPingRing = (x: number, y: number, z: number) => {
      pingRingMesh.position.set(x, y + 0.35, z);
      pingRingMesh.visible = true;
      pingRingLife = 2.4;
      soundSynth.playPing();
      spawnBurst(x, y + 0.6, z, 16, 0x38bdf8, 5.2);
    };

    actionsRef.current = {
      respawnToCheckpoint: (cpIndex: number) => {
        const cp = worldData.checkpoints[cpIndex] ?? worldData.checkpoints[0];
        body1.x = cp.x - 1.5;
        body1.y = cp.y + 0.15;
        body1.z = cp.z;
        body1.vx = body1.vy = body1.vz = 0;
        body1.yaw = Math.PI;
        body1.grounded = false;

        body2.x = cp.x + 1.5;
        body2.y = cp.y + 0.15;
        body2.z = cp.z;
        body2.vx = body2.vy = body2.vz = 0;
        body2.yaw = Math.PI;
        body2.grounded = false;

        remoteTarget.x = propsRef.current.localSlot === 1 ? body2.x : body1.x;
        remoteTarget.y = cp.y + 0.15;
        remoteTarget.z = cp.z;
        remoteTarget.vx = remoteTarget.vy = remoteTarget.vz = 0;

        spawnBurst(cp.x, cp.y + 0.5, cp.z, 20, 0x38bdf8, 5.0);
        soundSynth.playCheckpoint();
        if (cpIndex === 0) {
          localStartMs = performance.now();
          fallsCount = 0;
          highestYSeen = cp.y;
          localWonTriggered = false;
        }
      },
      applyPartnerPullImpulse: (dx: number, dy: number, dz: number) => {
        const localBody = propsRef.current.localSlot === 1 ? body1 : body2;
        localBody.vx += dx;
        localBody.vy = Math.max(localBody.vy + dy, dy);
        localBody.vz += dz;
        localBody.grounded = false;
        shakeIntensity = Math.max(shakeIntensity, 0.22);
        soundSynth.playPullYank();
        spawnBurst(localBody.x, localBody.y + 0.9, localBody.z, 10, 0xfbbf24, 3.6);
      },
      updateRemotePartner: (st: PlayerNetState) => {
        remoteTarget.x = st.x;
        remoteTarget.y = st.y;
        remoteTarget.z = st.z;
        remoteTarget.vx = st.vx;
        remoteTarget.vy = st.vy;
        remoteTarget.vz = st.vz;
        remoteTarget.yaw = st.yaw;
        remoteTarget.grounded = st.grounded;
        remoteTarget.anim = st.anim;
        remoteTarget.hasReceived = true;
        remoteTarget.lastPacketAt = performance.now();
      },
      triggerPingRing: doTriggerPingRing,
      cycleCameraMode: doCycleCameraMode,
      sendLocalPing: () => {
        const lb = propsRef.current.localSlot === 1 ? body1 : body2;
        doTriggerPingRing(lb.x, lb.y, lb.z);
        propsRef.current.onPingBeacon?.(lb.x, lb.y, lb.z);
      },
      setVirtualMove: (x: number, z: number, sprint: boolean) => {
        virtualInput.moveX = x;
        virtualInput.moveZ = z;
        virtualInput.sprint = sprint;
      },
      setVirtualJump: (pressed: boolean) => {
        if (pressed && !virtualInput.jumpHeld) {
          jumpJustPressedP1 = true;
        }
        virtualInput.jumpHeld = pressed;
      },
      triggerVirtualPull: () => {
        pullJustPressed = true;
      },
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA'
      ) {
        return;
      }
      soundSynth.unlock();
      if (!heldKeys.has(e.code)) {
        if (e.code === 'Space') jumpJustPressedP1 = true;
        if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'ControlRight') {
          jumpJustPressedP2 = true;
        }
        if (e.code === 'KeyE') pullJustPressed = true;
        if (e.code === 'KeyV' && propsRef.current.mode !== 'preview') {
          doCycleCameraMode();
        }
        if (e.code === 'KeyG' && propsRef.current.mode !== 'preview') {
          actionsRef.current?.sendLocalPing();
        }
        if (e.code === 'KeyR' && propsRef.current.mode !== 'preview') {
          propsRef.current.onRespawnHotkey?.();
        }
        if (e.code === 'Escape' && propsRef.current.mode !== 'preview') {
          if (document.pointerLockElement === renderer.domElement) {
            document.exitPointerLock();
          }
          propsRef.current.onPauseRequest?.();
        }
      }
      heldKeys.add(e.code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      heldKeys.delete(e.code);
    };

    const onWindowBlur = () => {
      heldKeys.clear();
      isDraggingLook = false;
      lookTouchId = null;
      virtualInput.moveX = 0;
      virtualInput.moveZ = 0;
      virtualInput.jumpHeld = false;
    };

    const onMouseDown = (e: MouseEvent) => {
      if (propsRef.current.mode === 'preview' || propsRef.current.paused || propsRef.current.won) {
        return;
      }
      soundSynth.unlock();
      const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches;
      if (e.button === 0 && !document.pointerLockElement) {
        isDraggingLook = true;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
        if (!isCoarsePointer && e.target === renderer.domElement) {
          renderer.domElement.requestPointerLock?.();
        }
      } else if (e.button === 2) {
        isDraggingLook = true;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
      }
    };

    const onMouseUp = () => {
      isDraggingLook = false;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (propsRef.current.mode === 'preview' || propsRef.current.paused) return;
      const minPitch = cameraMode === 'pov' ? -1.3 : -0.25;
      const maxPitch = cameraMode === 'pov' ? 1.3 : 1.15;
      const pitchSign = cameraMode === 'pov' ? -1 : 1;

      if (document.pointerLockElement === renderer.domElement) {
        cameraYaw -= e.movementX * 0.0028;
        cameraPitch = THREE.MathUtils.clamp(
          cameraPitch + pitchSign * e.movementY * 0.0025,
          minPitch,
          maxPitch
        );
      } else if (isDraggingLook) {
        const dx = e.clientX - lastMouseX;
        const dy = e.clientY - lastMouseY;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
        cameraYaw -= dx * 0.0055;
        cameraPitch = THREE.MathUtils.clamp(
          cameraPitch + pitchSign * dy * 0.0045,
          minPitch,
          maxPitch
        );
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (propsRef.current.mode === 'preview' || cameraMode === 'pov') return;
      cameraDist = THREE.MathUtils.clamp(cameraDist + e.deltaY * 0.006, 5.2, 16.5);
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    const onTouchStart = (e: TouchEvent) => {
      if (propsRef.current.mode === 'preview' || propsRef.current.paused || propsRef.current.won) {
        return;
      }
      if (e.target !== renderer.domElement) return;
      soundSynth.unlock();
      if (lookTouchId === null && e.changedTouches.length > 0) {
        const t = e.changedTouches[0];
        lookTouchId = t.identifier;
        lastTouchX = t.clientX;
        lastTouchY = t.clientY;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (lookTouchId === null || propsRef.current.mode === 'preview' || propsRef.current.paused) {
        return;
      }
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === lookTouchId) {
          const dx = t.clientX - lastTouchX;
          const dy = t.clientY - lastTouchY;
          lastTouchX = t.clientX;
          lastTouchY = t.clientY;

          const minPitch = cameraMode === 'pov' ? -1.3 : -0.25;
          const maxPitch = cameraMode === 'pov' ? 1.3 : 1.15;
          const pitchSign = cameraMode === 'pov' ? -1 : 1;

          cameraYaw -= dx * 0.0065;
          cameraPitch = THREE.MathUtils.clamp(
            cameraPitch + pitchSign * dy * 0.0052,
            minPitch,
            maxPitch
          );
          break;
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (lookTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === lookTouchId) {
          lookTouchId = null;
          break;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    renderer.domElement.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: true });
    renderer.domElement.addEventListener('contextmenu', onContextMenu);
    renderer.domElement.addEventListener('touchstart', onTouchStart, { passive: true });
    renderer.domElement.addEventListener('touchmove', onTouchMove, { passive: true });
    renderer.domElement.addEventListener('touchend', onTouchEnd, { passive: true });
    renderer.domElement.addEventListener('touchcancel', onTouchEnd, { passive: true });

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let frameId = 0;
    let disposed = false;
    let lastFrameMs = performance.now();
    let physicsAccumulator = 0;
    const FIXED_DT = 1 / 60;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed) return;
      const nowMs = performance.now();
      const rawDt = (nowMs - lastFrameMs) / 1000;
      lastFrameMs = nowMs;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

      const props = propsRef.current;

      if (props.mode !== lastWorldMode) {
        lastWorldMode = props.mode;
        if (props.mode !== 'preview') {
          actionsRef.current?.respawnToCheckpoint(0);
          cameraYaw = 0;
          cameraPitch = 0.34;
          cameraMode = 'third';
        }
      }

      const worldTime =
        props.mode === 'online' && props.matchStartTime > 0
          ? (Date.now() + props.serverClockOffsetMs - props.matchStartTime) / 1000
          : (nowMs - localStartMs) / 1000;

      updateWorldVisuals(builtWorld, worldTime, props.activeCheckpoint);

      const localBody = props.localSlot === 1 ? body1 : body2;
      const partnerBody = props.localSlot === 1 ? body2 : body1;
      const localRig = props.localSlot === 1 ? rig1 : rig2;
      const partnerRig = props.localSlot === 1 ? rig2 : rig1;

      if (props.paused || props.won || props.mode === 'preview') {
        virtualInput.moveX = 0;
        virtualInput.moveZ = 0;
        virtualInput.sprint = false;
        virtualInput.jumpHeld = false;
      }

      if (props.mode === 'preview') {
        setClimberPovVisibility(rig1, false);
        setClimberPovVisibility(rig2, false);

        const orbitAngle = nowMs * 0.00018;
        const altSweep = 28 + Math.sin(nowMs * 0.00009) * 24 + (nowMs * 0.0012) % 240;
        const camR = 30;
        camera.position.set(
          Math.cos(orbitAngle) * camR,
          altSweep + 9,
          Math.sin(orbitAngle) * camR
        );
        camera.lookAt(0, altSweep, 0);

        body1.x = startCp.x - 1.6;
        body1.y = startCp.y + 0.05;
        body1.z = startCp.z;
        body2.x = startCp.x + 1.6;
        body2.y = startCp.y + 0.05;
        body2.z = startCp.z;
      } else if (!props.paused) {
        if (heldKeys.has('KeyQ')) cameraYaw += 1.9 * dt;
        if (heldKeys.has('KeyC')) cameraYaw -= 1.9 * dt;

        if (pullCooldown > 0) pullCooldown = Math.max(0, pullCooldown - dt);

        physicsAccumulator += dt;
        if (physicsAccumulator > 0.1) physicsAccumulator = 0.1;

        while (physicsAccumulator >= FIXED_DT) {
          physicsAccumulator -= FIXED_DT;

          if (props.mode === 'online') {
            if (remoteTarget.hasReceived) {
              const packetAge = Math.min(0.12, (nowMs - remoteTarget.lastPacketAt) / 1000);
              const predX = remoteTarget.x + remoteTarget.vx * packetAge;
              const predY = remoteTarget.y + remoteTarget.vy * packetAge;
              const predZ = remoteTarget.z + remoteTarget.vz * packetAge;
              const k = 1 - Math.exp(-18 * FIXED_DT);
              partnerBody.x += (predX - partnerBody.x) * k;
              partnerBody.y += (predY - partnerBody.y) * k;
              partnerBody.z += (predZ - partnerBody.z) * k;
              partnerBody.vx = remoteTarget.vx;
              partnerBody.vy = remoteTarget.vy;
              partnerBody.vz = remoteTarget.vz;
              partnerBody.grounded = remoteTarget.grounded;
              partnerBody.anim = remoteTarget.anim;
              let yawDiff = remoteTarget.yaw - partnerBody.yaw;
              while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
              while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
              partnerBody.yaw += yawDiff * k;
            }

            const kbMoveX = (heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('KeyA') ? 1 : 0);
            const kbMoveZ = (heldKeys.has('KeyS') ? 1 : 0) - (heldKeys.has('KeyW') ? 1 : 0);
            const moveX = kbMoveX !== 0 ? kbMoveX : virtualInput.moveX;
            const moveZ = kbMoveZ !== 0 ? kbMoveZ : virtualInput.moveZ;

            const events = stepPlayerPhysics(
              localBody,
              {
                moveX,
                moveZ,
                cameraYaw,
                sprint: heldKeys.has('ShiftLeft') || virtualInput.sprint,
                jumpHeld: heldKeys.has('Space') || virtualInput.jumpHeld,
                jumpJustPressed: jumpJustPressedP1,
                anchorHeld: heldKeys.has('KeyS') || heldKeys.has('ControlLeft'),
              },
              partnerBody,
              worldData,
              worldTime,
              FIXED_DT,
              false
            );
            jumpJustPressedP1 = false;

            if (pullJustPressed && pullCooldown <= 0) {
              pullJustPressed = false;
              const pdx = localBody.x - partnerBody.x;
              const pdy = localBody.y - partnerBody.y;
              const pdz = localBody.z - partnerBody.z;
              const pdist = Math.hypot(pdx, pdy, pdz);
              if (pdist > 2.0 && pdist < GAME_CONSTANTS.CHAIN_MAX_LENGTH + 2.2) {
                pullCooldown = 0.65;
                const inv = 1 / Math.max(0.1, pdist);
                props.onPullPartner?.(
                  pdx * inv * 6.5,
                  Math.max(4.5, pdy * inv * 7.5),
                  pdz * inv * 6.5
                );
                soundSynth.playPullYank();
                shakeIntensity = Math.max(shakeIntensity, 0.14);
              }
            } else {
              pullJustPressed = false;
            }

            if (events.jumped) {
              soundSynth.playJump(false);
              spawnBurst(localBody.x, localBody.y, localBody.z, 6, 0xe2e8f0, 2.2);
            }
            if (events.mantled) {
              soundSynth.playMantle();
              spawnBurst(localBody.x, localBody.y, localBody.z, 8, 0xfef08a, 2.8);
            }
            if (events.bounced) {
              soundSynth.playJump(true);
              shakeIntensity = Math.max(shakeIntensity, 0.2);
              spawnBurst(localBody.x, localBody.y, localBody.z, 16, 0x10b981, 5.0);
            }
            if (events.landedSpeed > 0) {
              soundSynth.playLand(events.landedSpeed);
              if (events.landedSpeed > 13) shakeIntensity = Math.max(shakeIntensity, 0.22);
              spawnBurst(localBody.x, localBody.y, localBody.z, 7, 0xcbd5e1, 2.5);
            }
            if (events.sweeperHit) {
              soundSynth.playChainClink(1);
              shakeIntensity = Math.max(shakeIntensity, 0.35);
              spawnBurst(localBody.x, localBody.y + 0.8, localBody.z, 14, 0xf43f5e, 4.6);
            }
            if (events.chainClinkTension > 0.82) {
              soundSynth.playChainClink(events.chainClinkTension);
            }
            if (localBody.grounded && Math.hypot(localBody.vx, localBody.vz) > 2.2) {
              soundSynth.playFootstep();
            }
            if (
              events.unlockedCheckpointIndex !== null &&
              events.unlockedCheckpointIndex > props.activeCheckpoint
            ) {
              props.onCheckpointUnlocked?.(events.unlockedCheckpointIndex);
              soundSynth.playCheckpoint();
              spawnBurst(localBody.x, localBody.y + 1, localBody.z, 24, 0x34d399, 5.4);
            }
            if (events.onSummit !== prevSummitFlag) {
              prevSummitFlag = events.onSummit;
              props.onSummitTouch?.(events.onSummit);
            }

            if (localBody.y > highestYSeen) highestYSeen = localBody.y;
            if (localBody.y < -11.5) {
              localBody.x = startCp.x - 1.5;
              localBody.y = startCp.y + 0.4;
              localBody.z = startCp.z;
              localBody.vx = localBody.vy = localBody.vz = 0;
              fallsCount++;
            } else if (!localBody.grounded && highestYSeen - localBody.y > 18 && localBody.vy < -18) {
              highestYSeen = localBody.y;
              fallsCount++;
            }
          } else if (props.mode === 'local') {
            const kbP1X = (heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('KeyA') ? 1 : 0);
            const kbP1Z = (heldKeys.has('KeyS') ? 1 : 0) - (heldKeys.has('KeyW') ? 1 : 0);
            const p1X = kbP1X !== 0 ? kbP1X : virtualInput.moveX;
            const p1Z = kbP1Z !== 0 ? kbP1Z : virtualInput.moveZ;
            const p2X = (heldKeys.has('ArrowRight') ? 1 : 0) - (heldKeys.has('ArrowLeft') ? 1 : 0);
            const p2Z = (heldKeys.has('ArrowDown') ? 1 : 0) - (heldKeys.has('ArrowUp') ? 1 : 0);
            const p2Idle = p2X === 0 && p2Z === 0;

            const ev1 = stepPlayerPhysics(
              body1,
              {
                moveX: p1X,
                moveZ: p1Z,
                cameraYaw,
                sprint: heldKeys.has('ShiftLeft') || virtualInput.sprint,
                jumpHeld: heldKeys.has('Space') || virtualInput.jumpHeld,
                jumpJustPressed: jumpJustPressedP1,
                anchorHeld: heldKeys.has('ControlLeft'),
              },
              body2,
              worldData,
              worldTime,
              FIXED_DT,
              true,
              p2Idle ? 0.35 : 1.0
            );
            const ev2 = stepPlayerPhysics(
              body2,
              {
                moveX: p2X,
                moveZ: p2Z,
                cameraYaw,
                sprint: heldKeys.has('ShiftRight'),
                jumpHeld:
                  heldKeys.has('Enter') ||
                  heldKeys.has('NumpadEnter') ||
                  heldKeys.has('ControlRight'),
                jumpJustPressed: jumpJustPressedP2,
                anchorHeld: false,
              },
              body1,
              worldData,
              worldTime,
              FIXED_DT,
              true,
              p2Idle ? 1.7 : 1.0
            );
            jumpJustPressedP1 = false;
            jumpJustPressedP2 = false;
            pullJustPressed = false;

            if (ev1.jumped || ev2.jumped) soundSynth.playJump(false);
            if (ev1.mantled || ev2.mantled) soundSynth.playMantle();
            if (ev1.bounced || ev2.bounced) {
              soundSynth.playJump(true);
              shakeIntensity = Math.max(shakeIntensity, 0.2);
              spawnBurst(body1.x, body1.y, body1.z, 12, 0x10b981, 4.8);
            }
            if (ev1.landedSpeed > 0) soundSynth.playLand(ev1.landedSpeed);
            if (ev2.landedSpeed > 0) soundSynth.playLand(ev2.landedSpeed);
            if (ev1.sweeperHit || ev2.sweeperHit) {
              soundSynth.playChainClink(1);
              shakeIntensity = Math.max(shakeIntensity, 0.3);
            }

            const cpHit = Math.max(
              ev1.unlockedCheckpointIndex ?? 0,
              ev2.unlockedCheckpointIndex ?? 0
            );
            if (cpHit > props.activeCheckpoint) {
              props.onCheckpointUnlocked?.(cpHit);
              soundSynth.playCheckpoint();
              spawnBurst(body1.x, body1.y + 1, body1.z, 22, 0x34d399, 5.2);
            }

            if (ev1.onSummit && ev2.onSummit && !localWonTriggered) {
              localWonTriggered = true;
              soundSynth.playVictory();
              props.onLocalWon?.(nowMs - localStartMs);
            }

            if (body1.y < -11.5) {
              body1.x = startCp.x - 1.5;
              body1.y = startCp.y + 0.4;
              body1.z = startCp.z;
              body1.vx = body1.vy = body1.vz = 0;
              fallsCount++;
            }
            if (body2.y < -11.5) {
              body2.x = startCp.x + 1.5;
              body2.y = startCp.y + 0.4;
              body2.z = startCp.z;
              body2.vx = body2.vy = body2.vz = 0;
              fallsCount++;
            }
          }
        }

        if (props.mode === 'online' && nowMs - lastNetSendTime >= 33) {
          lastNetSendTime = nowMs;
          localSentSeq++;
          props.onSendLocalState?.({
            slot: props.localSlot,
            x: Math.round(localBody.x * 1000) / 1000,
            y: Math.round(localBody.y * 1000) / 1000,
            z: Math.round(localBody.z * 1000) / 1000,
            vx: Math.round(localBody.vx * 100) / 100,
            vy: Math.round(localBody.vy * 100) / 100,
            vz: Math.round(localBody.vz * 100) / 100,
            yaw: Math.round(localBody.yaw * 1000) / 1000,
            grounded: localBody.grounded,
            anim: localBody.anim,
            seq: localSentSeq,
            sentAt: Date.now(),
          });
        }

        // Camera Choreography (Third-Person / First-Person POV / Wide)
        const isPov = cameraMode === 'pov' && props.mode !== 'local';
        setClimberPovVisibility(localRig, isPov);
        setClimberPovVisibility(partnerRig, false);

        if (isPov) {
          // Face body toward camera look direction in POV mode
          localBody.yaw = cameraYaw + Math.PI;
          const horizSpd = Math.hypot(localBody.vx, localBody.vz);
          if (localBody.grounded && horizSpd > 1.0) {
            povBobPhase += dt * (8.5 + horizSpd * 0.45);
          }
          const bobY = localBody.grounded ? Math.sin(povBobPhase) * 0.045 : 0;

          const eyeX = localBody.x;
          const eyeY = localBody.y + 1.56 + bobY;
          const eyeZ = localBody.z;

          const cosP = Math.cos(cameraPitch);
          const lookDirX = -Math.sin(cameraYaw) * cosP;
          const lookDirY = Math.sin(cameraPitch);
          const lookDirZ = -Math.cos(cameraYaw) * cosP;

          camera.position.set(
            eyeX + (Math.random() - 0.5) * shakeIntensity * 0.6,
            eyeY + (Math.random() - 0.5) * shakeIntensity * 0.6,
            eyeZ + (Math.random() - 0.5) * shakeIntensity * 0.6
          );
          camera.lookAt(eyeX + lookDirX * 10, eyeY + lookDirY * 10, eyeZ + lookDirZ * 10);

          const speedMag = Math.hypot(localBody.vx, localBody.vy * 0.45, localBody.vz);
          const targetFov = 72 + Math.min(10, Math.max(0, speedMag - 6.0) * 0.9);
          currentFov += (targetFov - currentFov) * (1 - Math.exp(-9 * dt));
        } else {
          const focusX = props.mode === 'local' ? (body1.x + body2.x) * 0.5 : localBody.x;
          const focusY = props.mode === 'local' ? (body1.y + body2.y) * 0.5 : localBody.y;
          const focusZ = props.mode === 'local' ? (body1.z + body2.z) * 0.5 : localBody.z;

          const targetLookX = focusX;
          const targetLookY = focusY + 1.38;
          const targetLookZ = focusZ;

          const baseDist = cameraMode === 'wide' ? 14.2 : cameraDist;
          const distNow =
            props.mode === 'local'
              ? Math.max(baseDist, 8.0 + Math.hypot(body1.x - body2.x, body1.z - body2.z) * 0.65)
              : baseDist;

          const horizDist = Math.cos(cameraPitch) * distNow;
          const camTargetX = targetLookX + Math.sin(cameraYaw) * horizDist;
          const camTargetY = targetLookY + Math.sin(cameraPitch) * distNow;
          const camTargetZ = targetLookZ + Math.cos(cameraYaw) * horizDist;

          const camBlend = 1 - Math.exp(-13 * dt);
          camLookSmooth.x += (targetLookX - camLookSmooth.x) * camBlend;
          camLookSmooth.y += (targetLookY - camLookSmooth.y) * camBlend;
          camLookSmooth.z += (targetLookZ - camLookSmooth.z) * camBlend;

          camPosSmooth.x += (camTargetX - camPosSmooth.x) * camBlend;
          camPosSmooth.y += (camTargetY - camPosSmooth.y) * camBlend;
          camPosSmooth.z += (camTargetZ - camPosSmooth.z) * camBlend;

          if (shakeIntensity > 0.002) {
            camera.position.set(
              camPosSmooth.x + (Math.random() - 0.5) * shakeIntensity,
              camPosSmooth.y + (Math.random() - 0.5) * shakeIntensity,
              camPosSmooth.z + (Math.random() - 0.5) * shakeIntensity
            );
          } else {
            camera.position.copy(camPosSmooth);
          }
          camera.lookAt(camLookSmooth);

          const speedMag = Math.hypot(localBody.vx, localBody.vy * 0.45, localBody.vz);
          const baseFov = cameraMode === 'wide' ? 68 : 63;
          const targetFov = baseFov + Math.min(9, Math.max(0, speedMag - 6.5) * 0.85);
          currentFov += (targetFov - currentFov) * (1 - Math.exp(-8 * dt));
        }

        shakeIntensity *= Math.exp(-12 * dt);
        if (Math.abs(camera.fov - currentFov) > 0.05) {
          camera.fov = currentFov;
          camera.updateProjectionMatrix();
        }
      }

      // Update Ping Beacon Ring animation
      if (pingRingLife > 0) {
        pingRingLife = Math.max(0, pingRingLife - dt);
        const progress = 1 - pingRingLife / 2.4;
        pingRingMesh.scale.setScalar(1 + progress * 1.8);
        pingRingMat.opacity = Math.sin(Math.min(1, pingRingLife) * Math.PI * 0.5) * 0.85;
        pingPillarMat.opacity = pingRingMat.opacity * 0.25;
        if (pingRingLife <= 0) pingRingMesh.visible = false;
      }

      // Sync Climber Rigs & Drop Shadows
      rig1.group.position.set(body1.x, body1.y, body1.z);
      rig1.group.rotation.y = body1.yaw;
      animateClimberRig(
        rig1,
        body1.anim,
        worldTime,
        Math.hypot(body1.vx, body1.vz) / GAME_CONSTANTS.SPRINT_SPEED,
        body1.squash,
        body1.hitFlashTimer
      );

      rig2.group.position.set(body2.x, body2.y, body2.z);
      rig2.group.rotation.y = body2.yaw;
      animateClimberRig(
        rig2,
        body2.anim,
        worldTime + 1.1,
        Math.hypot(body2.vx, body2.vz) / GAME_CONSTANTS.SPRINT_SPEED,
        body2.squash,
        body2.hitFlashTimer
      );

      const s1Y = findShadowGroundY(body1.x, body1.y, body1.z, worldData, worldTime);
      if (s1Y !== null && body1.y - s1Y < 14) {
        const dropScale = Math.max(0.4, 1 - (body1.y - s1Y) * 0.055);
        rig1.shadowDisc.visible = true;
        rig1.shadowDisc.position.set(body1.x, s1Y + 0.025, body1.z);
        rig1.shadowDisc.scale.setScalar(dropScale);
        (rig1.shadowDisc.material as THREE.MeshBasicMaterial).opacity = 0.75 * dropScale;
      } else {
        rig1.shadowDisc.visible = false;
      }

      const s2Y = findShadowGroundY(body2.x, body2.y, body2.z, worldData, worldTime);
      if (s2Y !== null && body2.y - s2Y < 14) {
        const dropScale = Math.max(0.4, 1 - (body2.y - s2Y) * 0.055);
        rig2.shadowDisc.visible = true;
        rig2.shadowDisc.position.set(body2.x, s2Y + 0.025, body2.z);
        rig2.shadowDisc.scale.setScalar(dropScale);
        (rig2.shadowDisc.material as THREE.MeshBasicMaterial).opacity = 0.75 * dropScale;
      } else {
        rig2.shadowDisc.visible = false;
      }

      // 18-Link Catenary Chain + Tension Sparks
      _vA.set(body1.x, body1.y + 0.96, body1.z);
      _vB.set(body2.x, body2.y + 0.96, body2.z);
      const chainDist = _vA.distanceTo(_vB);
      const tensionNorm = THREE.MathUtils.clamp(
        (chainDist - GAME_CONSTANTS.CHAIN_SOFT_ZONE) /
          (GAME_CONSTANTS.CHAIN_MAX_LENGTH - GAME_CONSTANTS.CHAIN_SOFT_ZONE),
        0,
        1
      );
      const sagAmount = Math.max(
        0.02,
        (1 - Math.min(1, chainDist / GAME_CONSTANTS.CHAIN_MAX_LENGTH)) * 1.35
      );

      if (tensionNorm < 0.5) {
        _colorTmp.setHex(0xe2e8f0).lerp(_skyTarget.setHex(0xf59e0b), tensionNorm * 2);
      } else {
        _colorTmp.setHex(0xf59e0b).lerp(_skyTarget.setHex(0xef4444), (tensionNorm - 0.5) * 2);
      }

      if (tensionNorm > 0.86 && nowMs - lastSparkTime > 120) {
        lastSparkTime = nowMs;
        _vMid.lerpVectors(_vA, _vB, 0.5);
        spawnBurst(_vMid.x, _vMid.y, _vMid.z, 3, 0xfbbf24, 3.2);
      }

      for (let i = 0; i < CHAIN_LINK_COUNT; i++) {
        const t0 = i / CHAIN_LINK_COUNT;
        const t1 = (i + 1) / CHAIN_LINK_COUNT;
        const tm = (t0 + t1) * 0.5;
        const sag0 = 4 * t0 * (1 - t0) * sagAmount;
        const sag1 = 4 * t1 * (1 - t1) * sagAmount;

        _vMid.lerpVectors(_vA, _vB, tm);
        _vMid.y -= 4 * tm * (1 - tm) * sagAmount;

        _vDir.set(
          (_vB.x - _vA.x) / CHAIN_LINK_COUNT,
          (_vB.y - _vA.y) / CHAIN_LINK_COUNT - (sag1 - sag0),
          (_vB.z - _vA.z) / CHAIN_LINK_COUNT
        );
        if (_vDir.lengthSq() > 0.00001) _vDir.normalize();
        else _vDir.set(1, 0, 0);

        _quat.setFromUnitVectors(_vUp, _vDir);
        _quatTwist.setFromAxisAngle(_vUp, i % 2 === 0 ? 0 : Math.PI * 0.5);
        _quat.multiply(_quatTwist);

        const stretchScale = Math.max(0.7, Math.min(1.8, (chainDist / CHAIN_LINK_COUNT) * 3.4));
        _scaleVec.set(1, stretchScale, 1);
        _mat4.compose(_vMid, _quat, _scaleVec);
        chainMesh.setMatrixAt(i, _mat4);
        chainMesh.setColorAt(i, _colorTmp);
      }
      chainMesh.instanceMatrix.needsUpdate = true;
      if (chainMesh.instanceColor) chainMesh.instanceColor.needsUpdate = true;

      // Update Particles
      let anyParticleDirty = false;
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const p = particles[i];
        if (!p.active) continue;
        anyParticleDirty = true;
        p.life += dt;
        if (p.life >= p.maxLife) {
          p.active = false;
          _mat4.makeTranslation(0, -999, 0);
          particleMesh.setMatrixAt(i, _mat4);
          continue;
        }
        p.vy -= 12 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const s = Math.max(0.01, 1 - p.life / p.maxLife);
        _vMid.set(p.x, p.y, p.z);
        _scaleVec.setScalar(s);
        _quat.identity();
        _mat4.compose(_vMid, _quat, _scaleVec);
        particleMesh.setMatrixAt(i, _mat4);
        _colorTmp.setHex(p.colorHex);
        particleMesh.setColorAt(i, _colorTmp);
      }
      if (anyParticleDirty) {
        particleMesh.instanceMatrix.needsUpdate = true;
        if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true;
      }

      // Keep sky dome centered on camera & smoothly transition Sky Dome + Fog + Key Light
      builtWorld.skyDome.position.copy(camera.position);

      const trackY = props.mode === 'preview' ? camera.position.y - 9 : localBody.y;
      const trackX = props.mode === 'preview' ? 0 : localBody.x;
      const trackZ = props.mode === 'preview' ? 0 : localBody.z;
      keyLight.position.set(trackX + 28, trackY + 44, trackZ + 22);
      keyLight.target.position.set(trackX, trackY, trackZ);
      keyLight.target.updateMatrixWorld();

      const currentBiome = getBiomeForY(trackY);
      const bIdx = Math.max(0, BIOMES.indexOf(currentBiome));
      _skyTarget.set(currentBiome.skyHex);
      _zenithTarget.setHex(BIOME_ZENITH_HEX[bIdx] ?? 0x1d4ed8);
      _fogTarget.set(currentBiome.fogHex);

      const skyBlend = 1 - Math.exp(-2.5 * dt);
      (scene.background as THREE.Color).lerp(_skyTarget, skyBlend);
      (scene.fog as THREE.FogExp2).color.lerp(_fogTarget, skyBlend);
      builtWorld.skyUniforms.uHorizonColor.value.lerp(_skyTarget, skyBlend);
      builtWorld.skyUniforms.uZenithColor.value.lerp(_zenithTarget, skyBlend);
      const targetStarAlpha = THREE.MathUtils.clamp((trackY - 150) / 110, 0, 0.95);
      builtWorld.skyUniforms.uStarAlpha.value +=
        (targetStarAlpha - builtWorld.skyUniforms.uStarAlpha.value) * skyBlend;

      // Projected Partner Name Badge
      if (partnerBadgeRef.current) {
        if (props.mode === 'preview') {
          partnerBadgeRef.current.style.opacity = '0';
        } else {
          _projVec.set(partnerBody.x, partnerBody.y + 2.25, partnerBody.z);
          _projVec.project(camera);
          if (_projVec.z < 1 && _projVec.z > -1) {
            const sx = ((_projVec.x + 1) * 0.5) * container.clientWidth;
            const sy = ((-_projVec.y + 1) * 0.5) * container.clientHeight;
            partnerBadgeRef.current.style.opacity = '1';
            partnerBadgeRef.current.style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -100%)`;
          } else {
            partnerBadgeRef.current.style.opacity = '0';
          }
        }
      }

      if (props.mode !== 'preview' && nowMs - lastHudEmitTime > 80) {
        lastHudEmitTime = nowMs;
        const elapsedMs =
          props.mode === 'online' && props.matchStartTime > 0
            ? Math.max(0, Date.now() + props.serverClockOffsetMs - props.matchStartTime)
            : nowMs - localStartMs;
        props.onHudUpdate({
          p1Altitude: Math.max(0, Math.round(body1.y - 0.7)),
          p2Altitude: Math.max(0, Math.round(body2.y - 0.7)),
          tensionPct: Math.round(tensionNorm * 100),
          biomeIndex: bIdx,
          biomeNameFa: currentBiome.nameFa,
          biomeNameEn: currentBiome.nameEn,
          elapsedMs,
          falls: fallsCount,
          partnerDist: Math.round(chainDist * 10) / 10,
          speedMs: Math.round(Math.hypot(localBody.vx, localBody.vz) * 10) / 10,
          cameraMode,
          pointerLocked: document.pointerLockElement === renderer.domElement,
        });
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    if (isSoftwareGl) afterDraw(tick);
    else frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      actionsRef.current = null;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      renderer.domElement.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      renderer.domElement.removeEventListener('touchstart', onTouchStart);
      renderer.domElement.removeEventListener('touchmove', onTouchMove);
      renderer.domElement.removeEventListener('touchend', onTouchEnd);
      renderer.domElement.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      if (document.pointerLockElement === renderer.domElement) {
        document.exitPointerLock();
      }

      builtWorld.dispose();
      shadowTex.dispose();
      linkGeo.dispose();
      linkMat.dispose();
      pingRingGeo.dispose();
      pingRingMat.dispose();
      pingPillarGeo.dispose();
      pingPillarMat.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [actionsRef]);

  return (
    <div className="relative w-full h-full overflow-hidden">
      <div ref={containerRef} className="w-full h-full" />

      <div
        ref={partnerBadgeRef}
        className="pointer-events-none fixed top-0 left-0 z-10 px-2.5 py-0.5 rounded bg-[#0c1220]/90 border border-white/15 text-xs font-bold text-cyan-300 whitespace-nowrap transition-opacity duration-75"
        style={{ opacity: 0 }}
      >
        {mode === 'local' ? 'نفر دوم (P2)' : partnerName || 'هم‌تیمی'}
      </div>

      <div
        ref={contextLostRef}
        className="hidden fixed inset-0 z-50 items-center justify-center bg-[#090d16] text-slate-100 p-6 text-center"
      >
        <div className="max-w-sm space-y-2">
          <h2 className="text-lg font-bold">بازنشانی موتور گرافیکی سه بعدی</h2>
          <p className="text-sm text-slate-400">در حال بازیابی تصویر، لطفاً چند لحظه صبر کنید...</p>
        </div>
      </div>
    </div>
  );
};
