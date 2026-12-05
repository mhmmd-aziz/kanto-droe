import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type {
  AgentId,
  OfficeEvent,
  OfficeRuntimeState,
  WorkerNodeId,
} from '../../shared/types';
import { MODEL_SPECS } from '../../shared/models';
import {
  AlertTriangle,
  Clock,
  Eye,
  EyeOff,
  Home,
  MessageSquare,
  Play,
  RotateCcw,
} from 'lucide-react';
import { buildVillaHouse } from './office3d/buildVillaHouse';

export type CameraFocusTarget =
  | 'overview'
  | 'floor_tiktok'
  | 'floor_shopee'
  | 'analisis'
  | 'editor'
  | 'upload'
  | 'manajer'
  | 'flow_pool';

interface Office3DCanvasProps {
  state: OfficeRuntimeState;
  latestEvent: OfficeEvent | null;
  selectedNode: CameraFocusTarget;
  selectedWorkerId: WorkerNodeId | null;
  onSelectNode: (target: CameraFocusTarget) => void;
  onSelectWorkerToChat: (workerId: WorkerNodeId) => void;
  onOpenLatestVideo?: (jobId?: string) => void;
  theme?: 'light' | 'dark';
}

interface ProjectedAnchor {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
}

const FLOOR2_Y = 3.8;

const WORKER_META: Record<
  WorkerNodeId,
  { shortName: string; role: AgentId | 'reminder'; floor: 'tiktok' | 'shopee'; accent: string }
> = {
  'tiktok-analisis': { shortName: 'Raka · Analisis', role: 'analisis', floor: 'tiktok', accent: '#0d9488' },
  'tiktok-editor': { shortName: 'Nadia · Editor', role: 'editor', floor: 'tiktok', accent: '#d94e28' },
  'tiktok-upload': { shortName: 'Bagas · Upload', role: 'upload', floor: 'tiktok', accent: '#16a34a' },
  'tiktok-manajer': { shortName: 'Sinta · Manajer', role: 'manajer', floor: 'tiktok', accent: '#d97706' },
  'shopee-analisis': { shortName: 'Damar · Analisis', role: 'analisis', floor: 'shopee', accent: '#0d9488' },
  'shopee-editor': { shortName: 'Tara · Editor', role: 'editor', floor: 'shopee', accent: '#d94e28' },
  'shopee-upload': { shortName: 'Fajar · Upload', role: 'upload', floor: 'shopee', accent: '#16a34a' },
  'shopee-manajer': { shortName: 'Laras · Manajer', role: 'manajer', floor: 'shopee', accent: '#d97706' },
  'reminder-floor1': { shortName: 'Kiki · Pengingat Lt.1', role: 'reminder', floor: 'tiktok', accent: '#e11d48' },
  'reminder-floor2': { shortName: 'Bima · Pengingat Lt.2', role: 'reminder', floor: 'shopee', accent: '#ea580c' },
};

const NODE_POSITIONS: Record<
  WorkerNodeId | 'mcp_rack' | 'flow_pool' | 'tiktok_gate' | 'shopee_gate',
  THREE.Vector3
> = {
  // Lantai 1 (y = 0) : 4 Pekerja TikTok
  'tiktok-analisis': new THREE.Vector3(-7.2, 0, 3.2),
  'tiktok-editor': new THREE.Vector3(-2.4, 0, 3.6),
  'tiktok-upload': new THREE.Vector3(2.4, 0, 3.6),
  'tiktok-manajer': new THREE.Vector3(7.2, 0, 3.2),
  tiktok_gate: new THREE.Vector3(2.4, 0, 5.6),
  'reminder-floor1': new THREE.Vector3(-4.0, 0, 1.5),

  // Lantai 2 (y = 3.8) : 4 Pekerja Shopee
  'shopee-analisis': new THREE.Vector3(-7.2, FLOOR2_Y, -4.3),
  'shopee-editor': new THREE.Vector3(-2.6, FLOOR2_Y, -4.3),
  'shopee-upload': new THREE.Vector3(2.6, FLOOR2_Y, -4.3),
  'shopee-manajer': new THREE.Vector3(7.2, FLOOR2_Y, -4.3),
  mcp_rack: new THREE.Vector3(-0.9, FLOOR2_Y, -6.8),
  flow_pool: new THREE.Vector3(1.1, FLOOR2_Y, -6.8),
  shopee_gate: new THREE.Vector3(8.8, FLOOR2_Y, -2.5),
  'reminder-floor2': new THREE.Vector3(0.0, FLOOR2_Y, -2.4),
};

const CAMERA_PRESETS: Record<
  CameraFocusTarget,
  { pos: [number, number, number]; target: [number, number, number]; label: string }
> = {
  overview: { pos: [8.5, 9.8, 29.8], target: [0, 2.0, 1.5], label: '2 Lantai (8 Agen)' },
  floor_tiktok: { pos: [0, 6.8, 17.5], target: [0, 1.0, 2.8], label: 'Lt.1 TikTok (4)' },
  floor_shopee: { pos: [0, 6.8, 10.6], target: [0, FLOOR2_Y + 0.9, -4.3], label: 'Lt.2 Shopee (4)' },
  analisis: { pos: [-8.6, 3.4, 9.2], target: [-7.2, 1.1, 3.2], label: 'Analisis' },
  editor: { pos: [-4.2, 6.2, 3.2], target: [-2.6, FLOOR2_Y + 1.0, -4.3], label: 'Editor' },
  upload: { pos: [4.2, 6.2, 3.2], target: [2.6, FLOOR2_Y + 1.0, -4.3], label: 'Upload' },
  manajer: { pos: [8.6, 3.4, 9.2], target: [7.2, 1.1, 3.2], label: 'Manajer' },
  flow_pool: { pos: [0, 6.4, 2.4], target: [0.1, FLOOR2_Y + 1.2, -6.8], label: 'MCP Pool' },
};

interface HumanStyle {
  skin: string;
  hair: string;
  hairStyle: 'short' | 'wavy' | 'bob' | 'executive';
  outfit: string;
  pants: string;
  shoes: string;
  glasses?: boolean;
  headphones?: boolean;
  tieColor?: string;
}

const WORKER_STYLES: Record<WorkerNodeId, HumanStyle> = {
  'tiktok-analisis': { skin: '#f3c6a5', hair: '#1e1b2e', hairStyle: 'short', outfit: '#0f766e', pants: '#1e293b', shoes: '#f4f2ed', glasses: true },
  'tiktok-editor': { skin: '#e8b490', hair: '#292524', hairStyle: 'bob', outfit: '#d94e28', pants: '#1c1917', shoes: '#f4f2ed', headphones: true },
  'tiktok-upload': { skin: '#f5cfa8', hair: '#3f2718', hairStyle: 'wavy', outfit: '#047857', pants: '#1e293b', shoes: '#d1fae5' },
  'tiktok-manajer': { skin: '#e5b088', hair: '#18181b', hairStyle: 'executive', outfit: '#1c1917', pants: '#18181b', shoes: '#d6d3d1', tieColor: '#e11d48', glasses: true },
  'shopee-analisis': { skin: '#f5cfa8', hair: '#292524', hairStyle: 'wavy', outfit: '#0d9488', pants: '#1e293b', shoes: '#f8fafc', glasses: true },
  'shopee-editor': { skin: '#e8b490', hair: '#18181b', hairStyle: 'short', outfit: '#d94e28', pants: '#18181b', shoes: '#fed7aa', headphones: true },
  'shopee-upload': { skin: '#f3c6a5', hair: '#3f2718', hairStyle: 'short', outfit: '#16a34a', pants: '#1e293b', shoes: '#e2e8f0' },
  'shopee-manajer': { skin: '#e5b088', hair: '#1e1b2e', hairStyle: 'bob', outfit: '#27272a', pants: '#18181b', shoes: '#f4f2ed', tieColor: '#f97316', glasses: true },
  'reminder-floor1': { skin: '#f3c6a5', hair: '#1e1b2e', hairStyle: 'bob', outfit: '#e11d48', pants: '#1e293b', shoes: '#ffffff' },
  'reminder-floor2': { skin: '#e8b490', hair: '#18181b', hairStyle: 'executive', outfit: '#ea580c', pants: '#1c1917', shoes: '#ffffff', glasses: true },
};

interface HumanRig {
  root: THREE.Group;
  upperBody: THREE.Group;
  headGroup: THREE.Group;
  leftUpperArm: THREE.Group;
  rightUpperArm: THREE.Group;
  leftForearm: THREE.Group;
  rightForearm: THREE.Group;
  leftThigh?: THREE.Group;
  rightThigh?: THREE.Group;
  leftEye: THREE.Mesh;
  rightEye: THREE.Mesh;
}

interface DeskWorkerRig extends HumanRig {
  workerId: WorkerNodeId;
  role: AgentId;
  floor: 'tiktok' | 'shopee';
  floorRing: THREE.Mesh;
  screenCanvas: HTMLCanvasElement;
  screenCtx: CanvasRenderingContext2D;
  screenTexture: THREE.CanvasTexture;
  baseColor: THREE.Color;
  handoffWaveTimer: number;
}

interface RoamingReminderRig {
  workerId: 'reminder-floor1' | 'reminder-floor2';
  rig: HumanRig;
  waypoints: Array<{ pos: THREE.Vector3; pauseSec: number; lookAt?: THREE.Vector3 }>;
  currentWp: number;
  pauseRemaining: number;
  speed: number;
  phaseOffset: number;
}

function buildHumanCharacter(
  style: HumanStyle,
  accentColor: THREE.Color,
  standing = false,
  withTablet = false
): HumanRig {
  const root = new THREE.Group();
  const skinMat = new THREE.MeshStandardMaterial({ color: style.skin, roughness: 0.55 });
  const hairMat = new THREE.MeshStandardMaterial({ color: style.hair, roughness: 0.72 });
  const outfitMat = new THREE.MeshStandardMaterial({ color: style.outfit, roughness: 0.65 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: style.pants, roughness: 0.75 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: style.shoes, roughness: 0.5 });

  let leftThigh: THREE.Group | undefined;
  let rightThigh: THREE.Group | undefined;

  if (standing) {
    const hips = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), pantsMat);
    hips.scale.set(1.1, 0.8, 0.9);
    hips.position.set(0, 0.88, 0);
    hips.castShadow = true;
    root.add(hips);

    const buildLeg = (side: -1 | 1) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.1, 0.84, 0);
      const legMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.6, 6, 10), pantsMat);
      legMesh.position.set(0, -0.37, 0);
      legMesh.castShadow = true;
      pivot.add(legMesh);
      const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.11, 6, 10), shoeMat);
      shoe.rotation.x = Math.PI / 2;
      shoe.scale.set(1.1, 1.0, 0.85);
      shoe.position.set(0, -0.77, -0.04);
      shoe.castShadow = true;
      pivot.add(shoe);
      root.add(pivot);
      return pivot;
    };

    leftThigh = buildLeg(-1);
    rightThigh = buildLeg(1);
  } else {
    const hips = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 10), pantsMat);
    hips.scale.set(1.12, 0.75, 0.95);
    hips.position.set(0, 0.58, 0.04);
    hips.castShadow = true;
    root.add(hips);

    [-0.12, 0.12].forEach((lx) => {
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.082, 0.26, 6, 10), pantsMat);
      thigh.rotation.x = Math.PI / 2;
      thigh.position.set(lx, 0.56, -0.18);
      thigh.castShadow = true;
      root.add(thigh);

      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.32, 6, 10), pantsMat);
      shin.position.set(lx, 0.31, -0.34);
      shin.castShadow = true;
      root.add(shin);

      const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.11, 6, 10), shoeMat);
      shoe.rotation.x = Math.PI / 2;
      shoe.scale.set(1.08, 1.0, 0.85);
      shoe.position.set(lx, 0.07, -0.39);
      shoe.castShadow = true;
      root.add(shoe);
    });
  }

  const upperBody = new THREE.Group();
  upperBody.position.set(0, standing ? 0.92 : 0.64, standing ? 0 : 0.04);
  root.add(upperBody);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.195, 0.33, 8, 14), outfitMat);
  torso.scale.set(1.08, 1.0, 0.78);
  torso.position.set(0, 0.28, 0);
  torso.castShadow = true;
  upperBody.add(torso);

  if (style.tieColor) {
    const shirt = new THREE.Mesh(
      new THREE.ConeGeometry(0.095, 0.16, 4),
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.5 })
    );
    shirt.rotation.x = Math.PI;
    shirt.position.set(0, 0.44, -0.125);
    upperBody.add(shirt);
    const tie = new THREE.Mesh(
      new THREE.BoxGeometry(0.048, 0.21, 0.025),
      new THREE.MeshStandardMaterial({ color: style.tieColor, roughness: 0.4 })
    );
    tie.position.set(0, 0.34, -0.155);
    upperBody.add(tie);
  } else {
    const collar = new THREE.Mesh(
      new THREE.TorusGeometry(0.105, 0.024, 8, 18),
      new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.45 })
    );
    collar.rotation.x = Math.PI / 2 - 0.12;
    collar.position.set(0, 0.51, -0.01);
    upperBody.add(collar);
  }

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 0.12, 12), skinMat);
  neck.position.set(0, 0.55, 0);
  upperBody.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.76, 0);
  upperBody.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 20, 20), skinMat);
  head.scale.set(0.95, 1.04, 0.96);
  head.castShadow = true;
  headGroup.add(head);

  const eyeMat = new THREE.MeshBasicMaterial({ color: '#0f172a' });
  const leftEye = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), eyeMat);
  leftEye.position.set(-0.07, 0.02, -0.185);
  const rightEye = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), eyeMat);
  rightEye.position.set(0.07, 0.02, -0.185);
  headGroup.add(leftEye, rightEye);

  const smile = new THREE.Mesh(
    new THREE.TorusGeometry(0.038, 0.008, 6, 12, Math.PI * 0.75),
    new THREE.MeshBasicMaterial({ color: '#9a3412' })
  );
  smile.rotation.z = Math.PI + Math.PI * 0.125;
  smile.position.set(0, -0.062, -0.188);
  headGroup.add(smile);

  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.222, 18, 16, 0, Math.PI * 2, 0, Math.PI * 0.62),
    hairMat
  );
  hairCap.rotation.x = 0.22;
  hairCap.position.set(0, 0.025, 0.015);
  hairCap.castShadow = true;
  headGroup.add(hairCap);

  if (style.hairStyle === 'wavy') {
    for (let i = 0; i < 4; i++) {
      const tuft = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 10), hairMat);
      tuft.position.set(-0.1 + i * 0.068, 0.2, -0.05 + (i % 2) * 0.03);
      headGroup.add(tuft);
    }
  } else if (style.hairStyle === 'bob') {
    const backHair = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.13, 6, 10), hairMat);
    backHair.position.set(0, -0.06, 0.085);
    headGroup.add(backHair);
  } else if (style.hairStyle === 'executive') {
    const quiff = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.065, 0.14), hairMat);
    quiff.position.set(0.02, 0.195, -0.07);
    quiff.rotation.z = -0.1;
    headGroup.add(quiff);
  }

  if (style.glasses) {
    const frameMat = new THREE.MeshStandardMaterial({ color: '#18181b', metalness: 0.65 });
    [-0.07, 0.07].forEach((gx) => {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.008, 6, 16), frameMat);
      rim.position.set(gx, 0.022, -0.205);
      headGroup.add(rim);
    });
  }

  if (style.headphones) {
    const hpMat = new THREE.MeshStandardMaterial({ color: '#18181b', metalness: 0.5 });
    const cupMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.35 });
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.232, 0.02, 6, 22, Math.PI), hpMat);
    band.position.set(0, 0.02, 0);
    headGroup.add(band);
    [-0.222, 0.222].forEach((hx) => {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.046, 12), cupMat);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(hx, 0, 0);
      headGroup.add(cup);
    });
  }

  const buildArm = (side: -1 | 1) => {
    const upperPivot = new THREE.Group();
    upperPivot.position.set(side * 0.24, 0.42, 0);
    const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.2, 6, 8), outfitMat);
    upperArm.position.set(0, -0.13, 0);
    upperArm.castShadow = true;
    upperPivot.add(upperArm);

    const forearmPivot = new THREE.Group();
    forearmPivot.position.set(0, -0.25, 0);
    upperPivot.add(forearmPivot);

    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.18, 6, 8), outfitMat);
    forearm.rotation.x = standing ? 0.55 : Math.PI / 2;
    forearm.position.set(0, standing ? -0.1 : 0, standing ? -0.06 : -0.11);
    forearm.castShadow = true;
    forearmPivot.add(forearm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), skinMat);
    hand.position.set(0, standing ? -0.19 : -0.01, standing ? -0.13 : -0.22);
    forearmPivot.add(hand);

    if (withTablet && side === 1) {
      const tablet = new THREE.Mesh(
        new RoundedBoxGeometry(0.22, 0.024, 0.3, 2, 0.01),
        new THREE.MeshStandardMaterial({ color: '#18181b', roughness: 0.25, metalness: 0.4 })
      );
      tablet.position.set(-0.08, -0.15, -0.21);
      tablet.rotation.x = -0.3;
      forearmPivot.add(tablet);
      const tabletScreen = new THREE.Mesh(
        new THREE.PlaneGeometry(0.18, 0.25),
        new THREE.MeshBasicMaterial({ color: accentColor })
      );
      tabletScreen.rotation.x = -Math.PI / 2 - 0.3;
      tabletScreen.position.set(-0.08, -0.135, -0.21);
      forearmPivot.add(tabletScreen);
    }

    upperBody.add(upperPivot);
    return { upperPivot, forearmPivot };
  };

  const left = buildArm(-1);
  const right = buildArm(1);

  return {
    root,
    upperBody,
    headGroup,
    leftUpperArm: left.upperPivot,
    rightUpperArm: right.upperPivot,
    leftForearm: left.forearmPivot,
    rightForearm: right.forearmPivot,
    leftThigh,
    rightThigh,
    leftEye,
    rightEye,
  };
}

function createSkyDome(): {
  mesh: THREE.Mesh;
  uniforms: {
    topColor: { value: THREE.Color };
    midColor: { value: THREE.Color };
    bottomColor: { value: THREE.Color };
  };
} {
  const uniforms = {
    topColor: { value: new THREE.Color('#0c1324') },
    midColor: { value: new THREE.Color('#1d2d4e') },
    bottomColor: { value: new THREE.Color('#3b2938') },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 bottomColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos + vec3(0.0, 12.0, 0.0)).y;
        vec3 col = mix(bottomColor, midColor, smoothstep(-0.06, 0.28, h));
        col = mix(col, topColor, smoothstep(0.28, 0.85, h));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(92, 32, 20), mat);
  return { mesh, uniforms };
}

function createFloorSignTexture(title: string, subtitle: string, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#18181b';
  ctx.fillRect(0, 0, 640, 128);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 14, 128);
  ctx.fillStyle = '#f4f2ed';
  ctx.font = 'bold 38px sans-serif';
  ctx.fillText(title, 34, 58);
  ctx.fillStyle = '#a1a1aa';
  ctx.font = '20px monospace';
  ctx.fillText(subtitle, 34, 98);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const Office3DCanvas: React.FC<Office3DCanvasProps> = ({
  state,
  latestEvent,
  selectedNode,
  selectedWorkerId,
  onSelectNode,
  onSelectWorkerToChat,
  onOpenLatestVideo,
  theme = 'dark',
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<OfficeRuntimeState>(state);
  stateRef.current = state;
  const themeRef = useRef<'light' | 'dark'>(theme);
  themeRef.current = theme;

  const onSelectNodeRef = useRef(onSelectNode);
  onSelectNodeRef.current = onSelectNode;
  const onSelectWorkerRef = useRef(onSelectWorkerToChat);
  onSelectWorkerRef.current = onSelectWorkerToChat;

  const [anchors, setAnchors] = useState<Record<string, ProjectedAnchor>>({});
  const [showLabels, setShowLabels] = useState(true);
  const [showRoof, setShowRoof] = useState(true);
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  const showRoofRef = useRef(true);
  showRoofRef.current = showRoof;

  const cameraTargetRef = useRef<{
    pos: THREE.Vector3;
    lookAt: THREE.Vector3;
    transitioning: boolean;
  }>({
    pos: new THREE.Vector3(...CAMERA_PRESETS.overview.pos),
    lookAt: new THREE.Vector3(...CAMERA_PRESETS.overview.target),
    transitioning: false,
  });

  const themeSyncFnRef = useRef<((mode: 'light' | 'dark') => void) | null>(null);
  const roofSyncFnRef = useRef<((visible: boolean) => void) | null>(null);
  const ticketHandoffFnRef = useRef<
    (
      from: keyof typeof NODE_POSITIONS,
      to: keyof typeof NODE_POSITIONS,
      colorHex: string
    ) => void
  | null>(null);
  const triggerResetWaveFnRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const preset = CAMERA_PRESETS[selectedNode] ?? CAMERA_PRESETS.overview;
    cameraTargetRef.current = {
      pos: new THREE.Vector3(...preset.pos),
      lookAt: new THREE.Vector3(...preset.target),
      transitioning: true,
    };
  }, [selectedNode]);

  useEffect(() => {
    themeSyncFnRef.current?.(theme);
  }, [theme]);

  useEffect(() => {
    roofSyncFnRef.current?.(showRoof);
  }, [showRoof]);

  useEffect(() => {
    if (!latestEvent) return;
    if (latestEvent.type === 'memory_reset') {
      triggerResetWaveFnRef.current?.();
    }
    const fromKey = (latestEvent.fromWorkerId ?? latestEvent.fromNode) as keyof typeof NODE_POSITIONS | undefined;
    const toKey = (latestEvent.toWorkerId ?? latestEvent.toNode) as keyof typeof NODE_POSITIONS | undefined;
    if (fromKey && toKey && NODE_POSITIONS[fromKey] && NODE_POSITIONS[toKey]) {
      ticketHandoffFnRef.current?.(fromKey, toKey, latestEvent.color || '#d94e28');
    }
  }, [latestEvent]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;

    const initialPreset = CAMERA_PRESETS[selectedNode] ?? CAMERA_PRESETS.overview;
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 150);
    camera.position.set(...initialPreset.pos);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    container.appendChild(renderer.domElement);

    // Real IBL Environment for crisp glass balconies, polished rims & metallic frames
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRenderTarget.texture;
    scene.environmentIntensity = 0.62;
    roomEnv.dispose();

    // Rich Sky Gradient Dome + Atmospheric Light Motes
    const skyDome = createSkyDome();
    scene.add(skyDome.mesh);

    const moteCount = 70;
    const motePositions = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePositions[i * 3] = (Math.random() - 0.5) * 32;
      motePositions[i * 3 + 1] = -1.5 + Math.random() * 10;
      motePositions[i * 3 + 2] = -6 + Math.random() * 24;
    }
    const moteGeom = new THREE.BufferGeometry();
    moteGeom.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    const moteMat = new THREE.PointsMaterial({
      color: '#fde68a',
      size: 0.14,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ambientMotes = new THREE.Points(moteGeom, moteMat);
    scene.add(ambientMotes);

    // Selective Post-Processing Bloom (high threshold 1.65 so only bright LEDs/lights glow, never white walls or stairs)
    const composer = new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.18, 0.35, 1.65);
    const outputPass = new OutputPass();
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 4.5;
    controls.maxDistance = 52;
    controls.target.set(...initialPreset.target);
    controls.addEventListener('start', () => {
      cameraTargetRef.current.transitioning = false;
    });

    const ambient = new THREE.AmbientLight('#f8fafc', 0.85);
    scene.add(ambient);
    const hemi = new THREE.HemisphereLight('#dbeafe', '#334155', 0.85);
    scene.add(hemi);
    const mainDir = new THREE.DirectionalLight('#fff2db', 1.85);
    mainDir.position.set(16, 26, 20);
    mainDir.castShadow = true;
    mainDir.shadow.mapSize.width = 2048;
    mainDir.shadow.mapSize.height = 2048;
    mainDir.shadow.camera.near = 2;
    mainDir.shadow.camera.far = 75;
    mainDir.shadow.camera.left = -24;
    mainDir.shadow.camera.right = 24;
    mainDir.shadow.camera.top = 24;
    mainDir.shadow.camera.bottom = -24;
    mainDir.shadow.bias = -0.0004;
    scene.add(mainDir);

    // Cool sky/studio rim directional light for sculpted 3D silhouettes
    const rimDir = new THREE.DirectionalLight('#7dd3fc', 0.65);
    rimDir.position.set(-18, 12, -16);
    scene.add(rimDir);

    const clickableObjects: Array<{
      mesh: THREE.Object3D;
      focusTarget?: CameraFocusTarget;
      workerId?: WorkerNodeId;
      label: string;
    }> = [];

    // =========================================================================
    // VILLA HOUSE ARCHITECTURE, CARPORT, GARDEN, INTERIOR & CANTILEVERED ROOF
    // =========================================================================
    const villaHouse = buildVillaHouse(scene, FLOOR2_Y);
    roofSyncFnRef.current = villaHouse.setRoofVisible;
    villaHouse.setRoofVisible(showRoofRef.current);

    // Lantai 1 TikTok Banner & Ring-Light Studio Prop (placed cleanly in open front walkway)
    const tiktokSign = new THREE.Mesh(
      new THREE.PlaneGeometry(5.2, 1.04),
      new THREE.MeshBasicMaterial({
        map: createFloorSignTexture('LANTAI 1 : TIKTOK', '4 PEKERJA : ANALISIS -> EDITOR -> UPLOAD -> MANAJER', '#e11d48'),
      })
    );
    tiktokSign.rotation.x = -Math.PI / 2;
    tiktokSign.position.set(-2.2, 0.028, 5.95);
    scene.add(tiktokSign);
    clickableObjects.push({ mesh: tiktokSign, focusTarget: 'floor_tiktok', label: 'Lantai 1 TikTok' });

    const shootGroup = new THREE.Group();
    shootGroup.position.copy(NODE_POSITIONS.tiktok_gate);
    const shootTable = new THREE.Mesh(
      new THREE.CylinderGeometry(0.68, 0.64, 0.075, 28),
      new THREE.MeshStandardMaterial({ color: '#ede7dc', roughness: 0.32 })
    );
    shootTable.position.y = 0.68;
    shootTable.castShadow = true;
    const shootLeg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.28, 0.66, 20),
      new THREE.MeshStandardMaterial({ color: '#27272a', metalness: 0.7, roughness: 0.28 })
    );
    shootLeg.position.y = 0.33;
    const tripodPole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.032, 1.38, 12),
      new THREE.MeshStandardMaterial({ color: '#18181b', metalness: 0.65 })
    );
    tripodPole.position.set(0.85, 1.08, 0.25);
    shootGroup.add(tripodPole);
    [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3].forEach((ang) => {
      const legPivot = new THREE.Group();
      legPivot.position.set(0.85, 0.44, 0.25);
      legPivot.rotation.y = ang;
      const tLeg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.018, 0.016, 0.52, 8),
        new THREE.MeshStandardMaterial({ color: '#27272a', metalness: 0.7 })
      );
      tLeg.rotation.z = 0.38;
      tLeg.position.set(-0.1, -0.22, 0);
      legPivot.add(tLeg);
      shootGroup.add(legPivot);
    });
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.3, 0.036, 12, 32),
      new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fffbeb', emissiveIntensity: 1.75 })
    );
    ring.position.set(0.85, 1.82, 0.25);
    const phoneRig = new THREE.Mesh(
      new RoundedBoxGeometry(0.11, 0.2, 0.022, 2, 0.01),
      new THREE.MeshStandardMaterial({ color: '#09090b', metalness: 0.5 })
    );
    phoneRig.position.set(0.85, 1.82, 0.25);
    shootGroup.add(shootTable, shootLeg, ring, phoneRig);
    scene.add(shootGroup);

    const shopeeBanner = new THREE.Mesh(
      new THREE.PlaneGeometry(5.4, 0.88),
      new THREE.MeshBasicMaterial({
        map: createFloorSignTexture('LANTAI 2 : SHOPEE', '4 PEKERJA : ANALISIS -> EDITOR -> UPLOAD -> MANAJER', '#f97316'),
      })
    );
    shopeeBanner.position.set(-5.7, FLOOR2_Y - 0.56, -0.13);
    scene.add(shopeeBanner);
    clickableObjects.push({ mesh: shopeeBanner, focusTarget: 'floor_shopee', label: 'Lantai 2 Shopee' });

    // Chamfered Glass-Front MCP Rack & Google Flow 7-Account Pool Tower (Lantai 2 Back Center)
    const mcpGroup = new THREE.Group();
    mcpGroup.position.copy(NODE_POSITIONS.mcp_rack);
    const mcpBody = new THREE.Mesh(
      new RoundedBoxGeometry(1.6, 2.5, 0.85, 3, 0.08),
      new THREE.MeshStandardMaterial({ color: '#18181b', roughness: 0.3, metalness: 0.72 })
    );
    mcpBody.position.y = 1.25;
    mcpBody.castShadow = true;
    const mcpGlassDoor = new THREE.Mesh(
      new RoundedBoxGeometry(1.42, 2.26, 0.04, 2, 0.02),
      new THREE.MeshPhysicalMaterial({
        color: '#0f172a',
        transparent: true,
        opacity: 0.42,
        roughness: 0.08,
        clearcoat: 1.0,
      })
    );
    mcpGlassDoor.position.set(0, 1.25, 0.44);
    mcpGroup.add(mcpBody, mcpGlassDoor);
    for (let i = 0; i < 4; i++) {
      const strip = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.036, 1.15, 4, 8),
        new THREE.MeshStandardMaterial({
          color: i % 2 === 0 ? '#14b8a6' : '#22c55e',
          emissive: i % 2 === 0 ? '#0d9488' : '#16a34a',
          emissiveIntensity: 1.45,
        })
      );
      strip.rotation.z = Math.PI / 2;
      strip.position.set(0, 0.52 + i * 0.48, 0.4);
      mcpGroup.add(strip);
    }
    scene.add(mcpGroup);
    clickableObjects.push({ mesh: mcpBody, focusTarget: 'flow_pool', label: 'MCP & Flow Pool' });

    const flowGroup = new THREE.Group();
    flowGroup.position.copy(NODE_POSITIONS.flow_pool);
    const flowFrame = new THREE.Mesh(
      new RoundedBoxGeometry(2.1, 2.5, 0.88, 3, 0.09),
      new THREE.MeshStandardMaterial({ color: '#18181b', roughness: 0.28, metalness: 0.74 })
    );
    flowFrame.position.y = 1.25;
    flowFrame.castShadow = true;
    const flowCrownHalo = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.022, 8, 28),
      new THREE.MeshStandardMaterial({ color: '#4ade80', emissive: '#22c55e', emissiveIntensity: 1.4 })
    );
    flowCrownHalo.rotation.x = Math.PI / 2;
    flowCrownHalo.position.set(0, 2.68, 0);
    flowGroup.add(flowFrame, flowCrownHalo);
    const flowBladeMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < 8; i++) {
      const blade = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.065, 1.55, 4, 8),
        new THREE.MeshStandardMaterial({ color: '#22c55e', emissive: '#16a34a', emissiveIntensity: 1.2 })
      );
      blade.position.set(-0.77 + i * 0.22, 1.25, 0.43);
      flowGroup.add(blade);
      flowBladeMeshes.push(blade);
    }
    scene.add(flowGroup);
    clickableObjects.push({ mesh: flowFrame, focusTarget: 'flow_pool', label: 'Google Flow Pool' });

    // =========================================================================
    // 8 DESK WORKERS (4 LANTAI 1 TIKTOK + 4 LANTAI 2 SHOPEE)
    // =========================================================================
    const deskRigs: Record<string, DeskWorkerRig> = {};

    const createWorkstation = (
      workerId: WorkerNodeId,
      pos: THREE.Vector3,
      rotY: number
    ) => {
      const meta = WORKER_META[workerId];
      const role = meta.role as AgentId;
      const group = new THREE.Group();
      group.position.copy(pos);
      group.rotation.y = rotY;
      const baseColor = new THREE.Color(meta.accent);

      const floorRing = new THREE.Mesh(
        new THREE.RingGeometry(1.25, 1.35, 36),
        new THREE.MeshBasicMaterial({
          color: baseColor,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.28,
        })
      );
      floorRing.rotation.x = -Math.PI / 2;
      floorRing.position.y = 0.025;
      group.add(floorRing);

      const deskTop = new THREE.Mesh(
        new RoundedBoxGeometry(2.26, 0.08, 1.08, 3, 0.036),
        new THREE.MeshStandardMaterial({ color: '#e9e3d8', roughness: 0.32, metalness: 0.05 })
      );
      deskTop.position.set(0, 0.78, 0.1);
      deskTop.castShadow = true;
      deskTop.receiveShadow = true;
      group.add(deskTop);

      const deskEdge = new THREE.Mesh(
        new RoundedBoxGeometry(2.28, 0.024, 1.09, 2, 0.012),
        new THREE.MeshStandardMaterial({ color: baseColor, emissive: baseColor, emissiveIntensity: 0.65 })
      );
      deskEdge.position.set(0, 0.742, 0.1);
      group.add(deskEdge);

      const metalMat = new THREE.MeshStandardMaterial({ color: '#27272a', metalness: 0.72, roughness: 0.28 });
      [-0.96, 0.96].forEach((lx) => {
        [-0.25, 0.44].forEach((lz) => {
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.022, 0.74, 10), metalMat);
          leg.position.set(lx, 0.37, lz);
          leg.castShadow = true;
          group.add(leg);
        });
        const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, 0.68, 4, 8), metalMat);
        foot.rotation.x = Math.PI / 2;
        foot.position.set(lx, 0.026, 0.1);
        group.add(foot);
      });

      // Desk mat, rounded keyboard, wireless mouse & studio coffee mug
      const deskMat = new THREE.Mesh(
        new RoundedBoxGeometry(0.92, 0.01, 0.38, 2, 0.004),
        new THREE.MeshStandardMaterial({ color: '#262626', roughness: 0.85 })
      );
      deskMat.position.set(0.05, 0.822, 0.32);
      group.add(deskMat);

      const keyboard = new THREE.Mesh(
        new RoundedBoxGeometry(0.48, 0.022, 0.16, 2, 0.008),
        new THREE.MeshStandardMaterial({ color: '#18181b', roughness: 0.4 })
      );
      keyboard.position.set(-0.04, 0.835, 0.32);
      group.add(keyboard);

      const mouse = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.03, 0.05, 4, 8),
        new THREE.MeshStandardMaterial({ color: '#27272a', roughness: 0.3 })
      );
      mouse.rotation.x = Math.PI / 2;
      mouse.scale.set(1, 1, 0.65);
      mouse.position.set(0.32, 0.835, 0.32);
      group.add(mouse);

      const mug = new THREE.Mesh(
        new THREE.CylinderGeometry(0.042, 0.036, 0.095, 14),
        new THREE.MeshStandardMaterial({ color: baseColor, roughness: 0.35 })
      );
      mug.position.set(0.72, 0.865, 0.25);
      mug.castShadow = true;
      group.add(mug);

      const screenCanvas = document.createElement('canvas');
      screenCanvas.width = 512;
      screenCanvas.height = 256;
      const screenCtx = screenCanvas.getContext('2d')!;
      const screenTexture = new THREE.CanvasTexture(screenCanvas);
      screenTexture.colorSpace = THREE.SRGBColorSpace;

      const monitorW = role === 'editor' ? 1.65 : 1.42;
      const monitorBezel = new THREE.Mesh(
        new RoundedBoxGeometry(monitorW + 0.09, 0.81, 0.055, 3, 0.024),
        new THREE.MeshStandardMaterial({ color: '#18181b', metalness: 0.7, roughness: 0.26 })
      );
      monitorBezel.position.set(0, 1.35, -0.2);
      monitorBezel.castShadow = true;
      group.add(monitorBezel);

      const monitorStand = new THREE.Mesh(
        new THREE.CylinderGeometry(0.038, 0.045, 0.28, 12),
        new THREE.MeshStandardMaterial({ color: '#71717a', metalness: 0.78, roughness: 0.25 })
      );
      monitorStand.position.set(0, 0.94, -0.22);
      const monitorBase = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.2, 0.025, 20),
        new THREE.MeshStandardMaterial({ color: '#3f3f46', metalness: 0.75, roughness: 0.28 })
      );
      monitorBase.position.set(0, 0.828, -0.2);
      group.add(monitorStand, monitorBase);

      const screenPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(monitorW, 0.72),
        new THREE.MeshBasicMaterial({ map: screenTexture })
      );
      screenPlane.position.set(0, 1.35, -0.168);
      group.add(screenPlane);

      // Sculpted Ergonomic Swivel Chair (rounded cushion, curved backrest, armrests & 5-star caster base)
      const chairMat = new THREE.MeshStandardMaterial({ color: '#27272a', roughness: 0.55 });
      const chairSeat = new THREE.Mesh(new RoundedBoxGeometry(0.54, 0.09, 0.5, 3, 0.042), chairMat);
      chairSeat.position.set(0, 0.48, 0.84);
      chairSeat.castShadow = true;
      const chairBack = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.62, 0.09, 3, 0.042), chairMat);
      chairBack.position.set(0, 0.84, 1.07);
      chairBack.rotation.x = -0.08;
      chairBack.castShadow = true;
      [-0.27, 0.27].forEach((ax) => {
        const armRest = new THREE.Mesh(new RoundedBoxGeometry(0.055, 0.04, 0.3, 2, 0.018), metalMat);
        armRest.position.set(ax, 0.65, 0.86);
        group.add(armRest);
      });
      const chairPole = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.4, 12), metalMat);
      chairPole.position.set(0, 0.27, 0.84);
      group.add(chairSeat, chairBack, chairPole);
      for (let w = 0; w < 5; w++) {
        const a = (w / 5) * Math.PI * 2;
        const spoke = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.24, 3, 6), metalMat);
        spoke.rotation.z = Math.PI / 2;
        spoke.rotation.y = a;
        spoke.position.set(Math.cos(a) * 0.13, 0.06, 0.84 + Math.sin(a) * 0.13);
        const caster = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), metalMat);
        caster.position.set(Math.cos(a) * 0.25, 0.032, 0.84 + Math.sin(a) * 0.25);
        group.add(spoke, caster);
      }

      const human = buildHumanCharacter(WORKER_STYLES[workerId], baseColor, false);
      human.root.position.set(0, 0, 0.82);
      group.add(human.root);

      scene.add(group);
      clickableObjects.push({ mesh: deskTop, focusTarget: role, workerId, label: meta.shortName });
      clickableObjects.push({ mesh: monitorBezel, focusTarget: role, workerId, label: meta.shortName });
      clickableObjects.push({ mesh: human.headGroup, focusTarget: role, workerId, label: meta.shortName });

      deskRigs[workerId] = {
        ...human,
        workerId,
        role,
        floor: meta.floor,
        floorRing,
        screenCanvas,
        screenCtx,
        screenTexture,
        baseColor,
        handoffWaveTimer: 0,
      };
    };

    // 4 Pekerja Lantai 1 (TikTok)
    createWorkstation('tiktok-analisis', NODE_POSITIONS['tiktok-analisis'], 0.14);
    createWorkstation('tiktok-editor', NODE_POSITIONS['tiktok-editor'], 0.05);
    createWorkstation('tiktok-upload', NODE_POSITIONS['tiktok-upload'], -0.05);
    createWorkstation('tiktok-manajer', NODE_POSITIONS['tiktok-manajer'], -0.14);

    // 4 Pekerja Lantai 2 (Shopee)
    createWorkstation('shopee-analisis', NODE_POSITIONS['shopee-analisis'], 0.12);
    createWorkstation('shopee-editor', NODE_POSITIONS['shopee-editor'], 0.04);
    createWorkstation('shopee-upload', NODE_POSITIONS['shopee-upload'], -0.04);
    createWorkstation('shopee-manajer', NODE_POSITIONS['shopee-manajer'], -0.12);

    // =========================================================================
    // 2 WALKING REMINDER STAFF (ORANG JALAN-JALAN PENGINGAT & BISA NGOBROL)
    // =========================================================================
    const roamingReminders: RoamingReminderRig[] = [];

    const addReminderWalker = (
      workerId: 'reminder-floor1' | 'reminder-floor2',
      waypoints: RoamingReminderRig['waypoints'],
      speed: number,
      phaseOffset: number
    ) => {
      const meta = WORKER_META[workerId];
      const rig = buildHumanCharacter(WORKER_STYLES[workerId], new THREE.Color(meta.accent), true, true);
      rig.root.position.copy(waypoints[0].pos);
      scene.add(rig.root);
      clickableObjects.push({ mesh: rig.headGroup, workerId, label: meta.shortName });
      clickableObjects.push({ mesh: rig.upperBody, workerId, label: meta.shortName });
      roamingReminders.push({
        workerId,
        rig,
        waypoints,
        currentWp: 0,
        pauseRemaining: 1.5,
        speed,
        phaseOffset,
      });
    };

    // Kiki: Patrols Floor 1 TikTok studio & lounge without climbing up into Floor 2 worker labels
    addReminderWalker(
      'reminder-floor1',
      [
        { pos: new THREE.Vector3(-5.8, 0, 1.5), pauseSec: 2.2, lookAt: NODE_POSITIONS['tiktok-analisis'] },
        { pos: new THREE.Vector3(-2.4, 0, 1.5), pauseSec: 2.0, lookAt: NODE_POSITIONS['tiktok-editor'] },
        { pos: new THREE.Vector3(0.0, 0, 1.15), pauseSec: 1.3 },
        { pos: new THREE.Vector3(2.4, 0, 1.5), pauseSec: 2.0, lookAt: NODE_POSITIONS['tiktok-upload'] },
        { pos: new THREE.Vector3(5.8, 0, 1.5), pauseSec: 2.2, lookAt: NODE_POSITIONS['tiktok-manajer'] },
      ],
      1.3,
      0
    );

    // Bima: Patrols Floor 2 front balcony corridor in front of Shopee stations cleanly
    addReminderWalker(
      'reminder-floor2',
      [
        { pos: new THREE.Vector3(-6.2, FLOOR2_Y, -1.25), pauseSec: 2.2, lookAt: NODE_POSITIONS['shopee-analisis'] },
        { pos: new THREE.Vector3(-2.6, FLOOR2_Y, -1.25), pauseSec: 2.0, lookAt: NODE_POSITIONS['shopee-editor'] },
        { pos: new THREE.Vector3(0.0, FLOOR2_Y, -2.35), pauseSec: 1.8, lookAt: NODE_POSITIONS.flow_pool },
        { pos: new THREE.Vector3(2.6, FLOOR2_Y, -1.25), pauseSec: 2.0, lookAt: NODE_POSITIONS['shopee-upload'] },
        { pos: new THREE.Vector3(6.2, FLOOR2_Y, -1.25), pauseSec: 2.2, lookAt: NODE_POSITIONS['shopee-manajer'] },
      ],
      1.2,
      2.1
    );

    // =========================================================================
    // SMOOTH PHYSICAL 3D TICKET BATON HANDOFF (Queued Arcs)
    // =========================================================================
    const ticketGroup = new THREE.Group();
    const ticketCard = new THREE.Mesh(
      new RoundedBoxGeometry(0.42, 0.28, 0.08, 3, 0.03),
      new THREE.MeshStandardMaterial({ color: '#fb923c', emissive: '#ea580c', emissiveIntensity: 1.5 })
    );
    const ticketHalo = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.022, 8, 28),
      new THREE.MeshStandardMaterial({ color: '#fef08a', emissive: '#facc15', emissiveIntensity: 1.4 })
    );
    ticketGroup.add(ticketCard, ticketHalo);
    ticketGroup.visible = false;
    scene.add(ticketGroup);

    const ticketTrail: THREE.Mesh[] = [];
    for (let i = 0; i < 8; i++) {
      const bead = new THREE.Mesh(
        new THREE.SphereGeometry(0.06 - i * 0.005, 8, 8),
        new THREE.MeshBasicMaterial({ color: '#fb923c', transparent: true, opacity: 0.7 - i * 0.075 })
      );
      bead.visible = false;
      scene.add(bead);
      ticketTrail.push(bead);
    }

    interface QueuedHandoff {
      fromKey: keyof typeof NODE_POSITIONS;
      toKey: keyof typeof NODE_POSITIONS;
      start: THREE.Vector3;
      control: THREE.Vector3;
      end: THREE.Vector3;
      colorHex: string;
    }
    const ticketQueue: QueuedHandoff[] = [];
    const ticketAnim = {
      active: false,
      start: new THREE.Vector3(),
      control: new THREE.Vector3(),
      end: new THREE.Vector3(),
      progress: 0,
      holdTimer: 0,
      history: [] as THREE.Vector3[],
    };

    const startNextTicketSegment = (seg: QueuedHandoff) => {
      (ticketCard.material as THREE.MeshStandardMaterial).color.set(seg.colorHex);
      (ticketCard.material as THREE.MeshStandardMaterial).emissive.set(seg.colorHex);
      ticketAnim.active = true;
      ticketAnim.start.copy(seg.start);
      ticketAnim.control.copy(seg.control);
      ticketAnim.end.copy(seg.end);
      ticketAnim.progress = 0;
      ticketAnim.holdTimer = 0.35;
      ticketAnim.history = [];
      ticketGroup.visible = true;
      ticketGroup.position.copy(seg.start);
      if (seg.fromKey in deskRigs) deskRigs[seg.fromKey].handoffWaveTimer = 0.75;
      if (seg.toKey in deskRigs) deskRigs[seg.toKey].handoffWaveTimer = 0.9;
    };

    ticketHandoffFnRef.current = (fromKey, toKey, colorHex) => {
      const startBase = NODE_POSITIONS[fromKey] ?? NODE_POSITIONS.mcp_rack;
      const endBase = NODE_POSITIONS[toKey] ?? NODE_POSITIONS['tiktok-manajer'];
      const start = startBase.clone().add(new THREE.Vector3(0, 1.35, 0.1));
      const end = endBase.clone().add(new THREE.Vector3(0, 1.35, 0.1));
      const control = start.clone().lerp(end, 0.5);
      control.y = Math.max(start.y, end.y) + 1.45;
      const seg: QueuedHandoff = { fromKey, toKey, start, control, end, colorHex };
      if (!ticketAnim.active) {
        startNextTicketSegment(seg);
      } else if (ticketQueue.length < 14) {
        ticketQueue.push(seg);
      }
    };

    const resetWaveMat = new THREE.MeshBasicMaterial({
      color: '#d94e28',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
    });
    const resetWave = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.72, 64), resetWaveMat);
    resetWave.rotation.x = -Math.PI / 2;
    scene.add(resetWave);
    let resetWaveActive = false;
    let resetWaveProgress = 0;
    triggerResetWaveFnRef.current = () => {
      resetWaveActive = true;
      resetWaveProgress = 0;
      const isShopee = stateRef.current.activeFloor === 'shopee';
      resetWave.position.set(0, isShopee ? FLOOR2_Y + 0.15 : 0.15, isShopee ? -4.3 : 3.2);
    };

    const applySceneTheme = (mode: 'light' | 'dark') => {
      const isLight = mode === 'light';
      const fogHex = isLight ? '#d4e2f0' : '#121b2e';
      skyDome.uniforms.topColor.value.set(isLight ? '#6ba7df' : '#0a1020');
      skyDome.uniforms.midColor.value.set(isLight ? '#bed8f0' : '#162542');
      skyDome.uniforms.bottomColor.value.set(isLight ? '#f4ebdc' : '#382436');
      scene.fog = new THREE.FogExp2(fogHex, isLight ? 0.004 : 0.006);
      scene.environmentIntensity = isLight ? 0.42 : 0.36;
      villaHouse.setTheme(mode);
      ambient.intensity = isLight ? 0.48 : 0.32;
      hemi.intensity = isLight ? 0.62 : 0.44;
      mainDir.intensity = isLight ? 1.28 : 1.02;
      mainDir.color.set(isLight ? '#fffaf0' : '#ffd8b0');
      rimDir.intensity = isLight ? 0.35 : 0.68;
      renderer.toneMappingExposure = isLight ? 0.95 : 1.05;
      bloomPass.strength = isLight ? 0.06 : 0.19;
      moteMat.opacity = isLight ? 0.16 : 0.48;
    };
    themeSyncFnRef.current = applySceneTheme;
    applySceneTheme(themeRef.current);

    const drawMonitorScreen = (rig: DeskWorkerRig, timeSec: number) => {
      const ctx = rig.screenCtx;
      const agent = stateRef.current.agents[rig.role];
      const floorActive =
        stateRef.current.activeFloor === null || stateRef.current.activeFloor === rig.floor;
      const working = floorActive && agent.status !== 'idle';

      ctx.fillStyle = '#141413';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = rig.floor === 'tiktok' ? '#e11d48' : '#ea580c';
      ctx.fillRect(0, 0, 512, 34);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 17px sans-serif';
      ctx.fillText(
        `${WORKER_META[rig.workerId].shortName.toUpperCase()} : ${working ? agent.status.toUpperCase() : 'STANDBY'}`,
        14,
        23
      );

      ctx.fillStyle = '#a1a1aa';
      ctx.font = '14px monospace';
      ctx.fillText(`Model: ${MODEL_SPECS[agent.modelId]?.name ?? agent.modelId}`, 14, 58);

      if (rig.role === 'analisis') {
        for (let i = 0; i < 8; i++) {
          const h = 28 + Math.abs(Math.sin(timeSec * 2 + i * 0.8 + (rig.floor === 'shopee' ? 1 : 0))) * 92;
          ctx.fillStyle = '#0d9488';
          ctx.fillRect(24 + i * 58, 218 - h, 36, h);
        }
      } else if (rig.role === 'editor') {
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 4; c++) {
            const idx = r * 4 + c;
            const px = 20 + c * 118;
            const py = 74 + r * 54;
            const lit = working && Math.floor(timeSec * 4) % 12 === idx;
            ctx.fillStyle = lit ? '#d94e28' : '#262320';
            ctx.fillRect(px, py, 106, 44);
            ctx.strokeStyle = '#57534e';
            ctx.strokeRect(px, py, 106, 44);
            ctx.fillStyle = '#f4f2ed';
            ctx.font = '12px monospace';
            ctx.fillText(`P${idx + 1}`, px + 10, py + 26);
          }
        }
      } else if (rig.role === 'upload') {
        const list = stateRef.current.uploadAccounts.filter((a) => a.platform === rig.floor);
        list.forEach((acc, i) => {
          ctx.fillStyle = '#262320';
          ctx.fillRect(16, 86 + i * 54, 476, 36);
          ctx.fillStyle = acc.status === 'waiting_jitter' ? '#f59e0b' : '#16a34a';
          ctx.fillRect(16, 86 + i * 54, Math.min(476, 110 + acc.uploadedToday * 40), 36);
          ctx.fillStyle = '#f4f2ed';
          ctx.font = '15px monospace';
          ctx.fillText(`${acc.handle} (${acc.uploadedToday} post)`, 26, 110 + i * 54);
        });
      } else {
        ctx.fillStyle = '#f59e0b';
        ctx.font = 'bold 34px sans-serif';
        ctx.fillText(
          `${stateRef.current.metrics.videosCompleted} / ${stateRef.current.config.targetVideosPerDay} VIDEO`,
          16,
          115
        );
        ctx.fillStyle = '#f4f2ed';
        ctx.font = '16px monospace';
        ctx.fillText(
          `Reset: ${stateRef.current.metrics.memoryResetsCount}x | Token: ${(
            stateRef.current.metrics.tokensTotal / 1000
          ).toFixed(1)}k`,
          16,
          155
        );
      }
      rig.screenTexture.needsUpdate = true;
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableObjects.map((o) => o.mesh), true);
      if (hits.length > 0) {
        const hitObj = clickableObjects.find(
          (o) => o.mesh === hits[0].object || o.mesh.children.includes(hits[0].object)
        );
        if (hitObj) {
          if (hitObj.workerId) onSelectWorkerRef.current(hitObj.workerId);
          if (hitObj.focusTarget) onSelectNodeRef.current(hitObj.focusTarget);
        }
      }
    };
    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableObjects.map((o) => o.mesh), true);
      const hitObj =
        hits.length > 0
          ? clickableObjects.find(
              (o) => o.mesh === hits[0].object || o.mesh.children.includes(hits[0].object)
            )
          : null;
      setHoverLabel(hitObj?.label ?? null);
      renderer.domElement.style.cursor = hitObj ? 'pointer' : 'grab';
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);
    renderer.domElement.addEventListener('pointermove', handlePointerMove);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, entry.contentRect.width);
        const h = Math.max(100, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        composer.setSize(w, h);
        bloomPass.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    let frameId = 0;
    let lastTime = performance.now();
    let lastScreenUpdate = 0;
    let lastLabelUpdate = 0;
    const tempVec = new THREE.Vector3();

    const animate = (now: number) => {
      frameId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const t = now / 1000;

      if (cameraTargetRef.current.transitioning) {
        camera.position.lerp(cameraTargetRef.current.pos, 0.08);
        controls.target.lerp(cameraTargetRef.current.lookAt, 0.08);
        if (
          camera.position.distanceTo(cameraTargetRef.current.pos) < 0.05 &&
          controls.target.distanceTo(cameraTargetRef.current.lookAt) < 0.05
        ) {
          cameraTargetRef.current.transitioning = false;
        }
      }
      controls.update();

      // Animate all 8 Desk Workers
      Object.values(deskRigs).forEach((rig, idx) => {
        const agent = stateRef.current.agents[rig.role];
        const floorMatch =
          stateRef.current.activeFloor === null || stateRef.current.activeFloor === rig.floor;
        const isActive = floorMatch && agent.status !== 'idle';

        rig.upperBody.position.y = 0.64 + Math.sin(t * 2.0 + idx) * 0.01;
        const blink = (t + idx * 1.1) % 4.3;
        const eyeScale = blink > 4.15 ? 0.15 : 1.0;
        rig.leftEye.scale.y = eyeScale;
        rig.rightEye.scale.y = eyeScale;

        if (rig.handoffWaveTimer > 0) {
          rig.handoffWaveTimer = Math.max(0, rig.handoffWaveTimer - dt);
          rig.rightUpperArm.rotation.x = -1.15;
          rig.rightForearm.rotation.x = -0.3 + Math.sin(t * 14) * 0.25;
          rig.upperBody.rotation.x = -0.05;
        } else if (isActive) {
          rig.upperBody.rotation.x = 0.08;
          rig.headGroup.rotation.y = Math.sin(t * 2.5 + idx) * 0.14;
          rig.leftUpperArm.rotation.x = -0.24 + Math.sin(t * 14 + idx) * 0.08;
          rig.rightUpperArm.rotation.x = -0.24 + Math.cos(t * 14 + idx) * 0.08;
          rig.leftForearm.rotation.x = -0.22 + Math.sin(t * 18 + idx) * 0.18;
          rig.rightForearm.rotation.x = -0.22 + Math.cos(t * 18 + idx) * 0.18;
        } else {
          rig.upperBody.rotation.x = 0.02;
          rig.headGroup.rotation.y = Math.sin(t * 0.65 + idx * 1.3) * 0.09;
          rig.leftUpperArm.rotation.x = -0.15;
          rig.rightUpperArm.rotation.x = -0.15;
          rig.leftForearm.rotation.x = -0.12;
          rig.rightForearm.rotation.x = -0.12;
        }

        const ringMat = rig.floorRing.material as THREE.MeshBasicMaterial;
        ringMat.opacity = isActive ? 0.65 : 0.22;
      });

      // Animate 2 Walking Reminder Staff
      roamingReminders.forEach((rw) => {
        if (rw.pauseRemaining > 0) {
          rw.pauseRemaining -= dt;
          const cur = rw.waypoints[rw.currentWp];
          if (cur.lookAt) {
            const dx = cur.lookAt.x - rw.rig.root.position.x;
            const dz = cur.lookAt.z - rw.rig.root.position.z;
            const targetAngle = Math.atan2(-dx, -dz);
            rw.rig.root.rotation.y += (targetAngle - rw.rig.root.rotation.y) * 0.08;
          }
          if (rw.rig.leftThigh) rw.rig.leftThigh.rotation.x *= 0.85;
          if (rw.rig.rightThigh) rw.rig.rightThigh.rotation.x *= 0.85;
          rw.rig.leftUpperArm.rotation.x = -0.2;
          rw.rig.rightUpperArm.rotation.x = -0.45;
          rw.rig.headGroup.rotation.x = 0.08 + Math.sin(t * 2 + rw.phaseOffset) * 0.05;
          if (rw.pauseRemaining <= 0) {
            rw.currentWp = (rw.currentWp + 1) % rw.waypoints.length;
          }
          return;
        }

        const targetWp = rw.waypoints[rw.currentWp];
        const pos = rw.rig.root.position;
        const delta = targetWp.pos.clone().sub(pos);
        const dist = delta.length();
        if (dist < 0.08) {
          pos.copy(targetWp.pos);
          rw.pauseRemaining = targetWp.pauseSec;
          return;
        }
        const stepDist = Math.min(dist, rw.speed * dt);
        delta.normalize();
        pos.addScaledVector(delta, stepDist);

        const targetYaw = Math.atan2(-delta.x, -delta.z);
        let diff = targetYaw - rw.rig.root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        rw.rig.root.rotation.y += diff * 0.14;

        const walkCycle = t * 6.5 + rw.phaseOffset;
        const swing = Math.sin(walkCycle) * 0.55;
        if (rw.rig.leftThigh) rw.rig.leftThigh.rotation.x = swing;
        if (rw.rig.rightThigh) rw.rig.rightThigh.rotation.x = -swing;
        rw.rig.leftUpperArm.rotation.x = -swing * 0.55;
        rw.rig.rightUpperArm.rotation.x = -0.35 + swing * 0.25;
        rw.rig.upperBody.position.y = 0.92 + Math.abs(Math.sin(walkCycle)) * 0.03;
      });

      // Animate Smooth Ticket Queue
      if (ticketAnim.active) {
        if (ticketAnim.progress < 1) {
          ticketAnim.progress = Math.min(1, ticketAnim.progress + dt * 1.2);
          const p = ticketAnim.progress;
          const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
          const inv = 1 - e;
          const nextPos = new THREE.Vector3()
            .addScaledVector(ticketAnim.start, inv * inv)
            .addScaledVector(ticketAnim.control, 2 * inv * e)
            .addScaledVector(ticketAnim.end, e * e);
          ticketGroup.position.copy(nextPos);
          ticketGroup.rotation.y += dt * 4.5;
          ticketHalo.lookAt(camera.position);

          ticketAnim.history.unshift(nextPos.clone());
          if (ticketAnim.history.length > ticketTrail.length) ticketAnim.history.pop();
          ticketTrail.forEach((bead, idx) => {
            const hp = ticketAnim.history[idx];
            if (hp) {
              bead.visible = true;
              bead.position.copy(hp);
            }
          });
        } else if (ticketQueue.length > 0) {
          startNextTicketSegment(ticketQueue.shift()!);
        } else {
          ticketAnim.holdTimer -= dt;
          ticketGroup.position.y = ticketAnim.end.y + Math.sin(t * 4) * 0.05;
          ticketGroup.rotation.y += dt * 1.6;
          ticketTrail.forEach((b) => {
            b.visible = false;
          });
          if (ticketAnim.holdTimer <= 0 && !stateRef.current.isRunningBatch) {
            ticketAnim.active = false;
            ticketGroup.visible = false;
          }
        }
      }

      // Google Flow Pool Blades
      const flowAccs = stateRef.current.flowAccounts;
      flowBladeMeshes.forEach((blade, i) => {
        const mat = blade.material as THREE.MeshStandardMaterial;
        const acc = flowAccs[i];
        if (!acc) {
          mat.color.set('#3f3f46');
          mat.emissive.set('#18181b');
          return;
        }
        if (acc.status === 'active') {
          mat.color.set('#22c55e');
          mat.emissive.set('#16a34a');
          mat.emissiveIntensity = 0.6;
        } else if (acc.status === 'rate_limited' || acc.status === 'cooldown') {
          mat.color.set('#f59e0b');
          mat.emissive.set('#d97706');
          mat.emissiveIntensity = 0.75;
        } else {
          mat.color.set('#ef4444');
          mat.emissive.set('#991b1b');
          mat.emissiveIntensity = 0.4;
        }
      });

      if (resetWaveActive) {
        resetWaveProgress += dt * 1.1;
        const s = 1 + resetWaveProgress * 16;
        resetWave.scale.set(s, s, 1);
        resetWaveMat.opacity = Math.max(0, 0.8 * (1 - resetWaveProgress));
        if (resetWaveProgress >= 1) {
          resetWaveActive = false;
          resetWaveMat.opacity = 0;
        }
      }

      villaHouse.update(t);
      ambientMotes.rotation.y = t * 0.022;
      ambientMotes.position.y = Math.sin(t * 0.45) * 0.18;

      if (now - lastScreenUpdate > 150) {
        lastScreenUpdate = now;
        Object.values(deskRigs).forEach((rig) => drawMonitorScreen(rig, t));
      }

      if (now - lastLabelUpdate > 36) {
        lastLabelUpdate = now;
        const w = container.clientWidth;
        const h = container.clientHeight;
        const nextAnchors: Record<string, ProjectedAnchor> = {};

        const pushAnchor = (id: string, pos: THREE.Vector3) => {
          tempVec.copy(pos).project(camera);
          nextAnchors[id] = {
            id,
            x: (tempVec.x * 0.5 + 0.5) * w,
            y: (-tempVec.y * 0.5 + 0.5) * h,
            w,
            h,
            visible: tempVec.z < 1 && tempVec.z > -1,
          };
        };

        Object.values(deskRigs).forEach((rig) => {
          pushAnchor(rig.workerId, NODE_POSITIONS[rig.workerId].clone().add(new THREE.Vector3(0, 2.05, 0.35)));
        });
        roamingReminders.forEach((rw) => {
          pushAnchor(rw.workerId, rw.rig.root.position.clone().add(new THREE.Vector3(0, 1.25, 0)));
        });
        pushAnchor('flow_pool', new THREE.Vector3(0.1, FLOOR2_Y + 3.45, -6.8));

        setAnchors(nextAnchors);
      }

      composer.render();
    };

    frameId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      controls.dispose();
      villaHouse.dispose();
      moteGeom.dispose();
      moteMat.dispose();
      skyDome.mesh.geometry.dispose();
      (skyDome.mesh.material as THREE.Material).dispose();
      envRenderTarget.dispose();
      pmremGenerator.dispose();
      bloomPass.dispose();
      composer.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const totalFlowRemaining = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status === 'active' ? Math.max(0, a.dailyLimit - a.usedToday) : 0),
    0
  );
  const totalFlowCapacity = state.flowAccounts.reduce(
    (sum, a) => sum + (a.status !== 'disabled' ? a.dailyLimit : 0),
    0
  );
  const latestCompletedJob = state.jobs.find((j) => j.status === 'completed');
  const activeJob =
    state.jobs.find((j) => j.id === state.activeJobId) ??
    (state.isRunningBatch ? state.jobs[0] : undefined);
  const liveJobPct = activeJob?.progressPercent ?? 0;
  const liveBatchPct = state.batchProgressPercent ?? liveJobPct;
  const activeReminders = state.reminders.filter((r) => !r.dismissed);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#ece9e1] dark:bg-[#111110] select-none">
      <div ref={mountRef} className="w-full h-full" />

      {/* 8 Worker Station Labels + 2 Walking Reminder Speech Bubbles */}
      {showLabels && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {(Object.keys(WORKER_META) as WorkerNodeId[])
            .filter((id) => WORKER_META[id].role !== 'reminder')
            .map((wId) => {
              const anc = anchors[wId];
              if (!anc || !anc.visible) return null;
              const meta = WORKER_META[wId];
              if (selectedNode === 'floor_tiktok' && meta.floor !== 'tiktok') return null;
              if (selectedNode === 'floor_shopee' && meta.floor !== 'shopee') return null;
              if (anc.y < 64 || anc.y > anc.h - 28 || anc.x < 44 || anc.x > anc.w - 44) return null;
              const role = meta.role as AgentId;
              const agent = state.agents[role];
              const isFloorActive =
                state.activeFloor === null || state.activeFloor === meta.floor;
              const isWorking = isFloorActive && agent.status !== 'idle';
              const isSelected = selectedWorkerId === wId;

              return (
                <button
                  key={wId}
                  type="button"
                  onClick={() => onSelectWorkerToChat(wId)}
                  style={{
                    left: `${anc.x}px`,
                    top: `${anc.y}px`,
                    transform: 'translate(-50%, -100%)',
                  }}
                  className={`pointer-events-auto absolute rounded-md px-2 py-1 border text-left shadow-sm transition-colors ${
                    isSelected
                      ? 'bg-white border-[#d94e28] text-[#141413] dark:bg-[#191816] dark:border-[#e05a34] dark:text-[#f4f2ed]'
                      : 'bg-white/95 border-[#e2ddd3] text-[#141413] hover:border-[#d94e28] dark:bg-[#191816] dark:border-[#2d2a26] dark:text-[#f4f2ed] dark:hover:border-[#e05a34]'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: isWorking ? '#d94e28' : meta.accent }}
                    />
                    <span className="text-[11px] font-semibold whitespace-nowrap">
                      {meta.shortName}
                    </span>
                    {isWorking && activeJob && typeof activeJob.progressPercent === 'number' && (
                      <span className="rounded bg-[#d94e28] px-1 py-0.2 text-[9px] font-mono font-bold tabular-nums text-white">
                        {activeJob.progressPercent}%
                      </span>
                    )}
                  </div>
                  {isWorking && (
                    <div className="mt-0.5 truncate max-w-[130px] text-[10px] text-[#57544e] dark:text-[#a39e94]">
                      {agent.currentTask}
                    </div>
                  )}
                </button>
              );
            })}

          {/* Walking Reminder Staff Compact Pills (Clickable to Chat!) */}
          {(['reminder-floor1', 'reminder-floor2'] as const).map((remWorkerId) => {
            const anc = anchors[remWorkerId];
            if (!anc || !anc.visible) return null;
            const floor = remWorkerId === 'reminder-floor1' ? 'tiktok' : 'shopee';
            if (selectedNode === 'floor_tiktok' && floor !== 'tiktok') return null;
            if (selectedNode === 'floor_shopee' && floor !== 'shopee') return null;
            if (anc.y < 64 || anc.y > anc.h - 32 || anc.x < 54 || anc.x > anc.w - 54) return null;
            const rem = activeReminders.find((r) => r.floor === floor) ?? activeReminders[0];
            const showSubtitle = selectedNode !== 'overview' && anc.w >= 760;

            return (
              <button
                key={remWorkerId}
                type="button"
                title={rem ? rem.title : 'Klik untuk ngobrol & cek laporan lantai'}
                onClick={() => onSelectWorkerToChat(remWorkerId)}
                style={{
                  left: `${anc.x}px`,
                  top: `${anc.y}px`,
                  transform: 'translate(-50%, -100%)',
                }}
                className="pointer-events-auto absolute max-w-[160px] rounded-md border border-[#d94e28] bg-white/95 px-2 py-0.5 text-left shadow-sm hover:bg-[#f6f4ef] dark:bg-[#191816]/95 dark:text-[#f4f2ed] dark:hover:bg-[#22201d] transition"
              >
                <div className="flex items-center gap-1 text-[10.5px] font-semibold text-[#d94e28]">
                  <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{WORKER_META[remWorkerId].shortName}</span>
                </div>
                {showSubtitle && rem && (
                  <div className="truncate text-[10px] text-[#57544e] dark:text-[#a39e94]">
                    {rem.title}
                  </div>
                )}
              </button>
            );
          })}

          {anchors.flow_pool?.visible &&
            selectedNode !== 'floor_tiktok' &&
            anchors.flow_pool.y >= 64 &&
            anchors.flow_pool.y <= anchors.flow_pool.h - 24 && (
            <button
              type="button"
              onClick={() => onSelectNode('flow_pool')}
              style={{
                left: `${anchors.flow_pool.x}px`,
                top: `${anchors.flow_pool.y}px`,
                transform: 'translate(-50%, -100%)',
              }}
              className="pointer-events-auto absolute rounded-md px-2 py-0.5 border border-[#e2ddd3] bg-white/95 text-[10.5px] font-medium tabular-nums text-[#141413] shadow-sm dark:border-[#2d2a26] dark:bg-[#191816]/95 dark:text-[#f4f2ed]"
            >
              MCP Pool: {totalFlowRemaining}/{totalFlowCapacity}
            </button>
          )}
        </div>
      )}

      {/* Top-Left Camera Bar */}
      <div
        role="toolbar"
        aria-label="Kamera Ruangan 3D"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        className="absolute top-3 left-3 right-3 sm:right-auto z-10 flex flex-wrap items-center gap-1 rounded-lg border border-[#e2ddd3] bg-white/90 p-1 backdrop-blur-md shadow-sm dark:border-[#2d2a26] dark:bg-[#191816]/90"
      >
        {(Object.keys(CAMERA_PRESETS) as CameraFocusTarget[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => onSelectNode(key)}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
              selectedNode === key
                ? 'bg-[#d94e28] text-white'
                : 'text-[#57544e] hover:text-[#141413] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
            }`}
          >
            {CAMERA_PRESETS[key].label}
          </button>
        ))}
        <div className="h-4 w-px bg-[#e2ddd3] dark:bg-[#2d2a26] mx-0.5" />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setShowRoof((v) => !v);
          }}
          title={showRoof ? 'Sembunyikan atap rumah' : 'Tampilkan atap rumah penuh'}
          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
            showRoof
              ? 'text-[#57544e] hover:text-[#141413] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
              : 'bg-[#efece5] text-[#d94e28] dark:bg-[#2a2723] dark:text-[#e05a34]'
          }`}
        >
          <Home className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{showRoof ? 'Atap' : 'Buka Atap'}</span>
        </button>
        <button
          type="button"
          aria-label={showLabels ? 'Sembunyikan label 3D' : 'Tampilkan label 3D'}
          onClick={() => setShowLabels((v) => !v)}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[#57544e] hover:text-[#141413] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]"
        >
          {showLabels ? <Eye className="h-3.5 w-3.5" aria-hidden="true" /> : <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
      </div>

      {/* Bottom Operational Strip + Live Progress % + Chat Trigger + Video Result */}
      <div className="absolute bottom-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-lg border border-[#e2ddd3] bg-white p-1.5 shadow-sm dark:border-[#2d2a26] dark:bg-[#191816]">
          <span className="px-1.5 text-xs font-semibold text-[#57544e] dark:text-[#a39e94]">
            {state.activeFloor === 'tiktok'
              ? 'Aktif: Lt.1 TikTok'
              : state.activeFloor === 'shopee'
              ? 'Aktif: Lt.2 Shopee'
              : '8 Pekerja Siap'}
          </span>
          {state.isRunningBatch && (
            <span className="inline-flex items-center gap-1 rounded bg-[#d94e28] px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white">
              {liveBatchPct}%
              {(state.activeBatchTotal ?? 0) > 1 && (
                <span className="opacity-90">
                  ({Math.min((state.activeBatchProcessed ?? 0) + 1, state.activeBatchTotal ?? 1)}/{state.activeBatchTotal})
                </span>
              )}
            </span>
          )}
          {(['analisis', 'editor', 'upload', 'manajer'] as AgentId[]).map((id) => {
            const ag = state.agents[id];
            const active = ag.status !== 'idle';
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  const prefix = state.activeFloor ?? 'tiktok';
                  onSelectWorkerToChat(`${prefix}-${id}` as WorkerNodeId);
                }}
                className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition ${
                  active
                    ? 'bg-[#efece5] text-[#141413] dark:bg-[#2a2723] dark:text-[#f4f2ed]'
                    : 'text-[#57544e] hover:text-[#141413] dark:text-[#a39e94] dark:hover:text-[#f4f2ed]'
                }`}
              >
                <span>{ag.name.replace('Agen ', '')}</span>
                {ag.status === 'retrying' && <AlertTriangle className="h-3 w-3 text-amber-500" aria-hidden="true" />}
                {ag.status === 'waiting_delay' && <Clock className="h-3 w-3 text-amber-500" aria-hidden="true" />}
                {ag.status === 'resetting_memory' && (
                  <RotateCcw className="h-3 w-3 text-[#d94e28] animate-spin" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          {latestCompletedJob && onOpenLatestVideo && (
            <button
              type="button"
              onClick={() => onOpenLatestVideo(latestCompletedJob.id)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#d94e28] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#bf401e] transition"
            >
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
              Putar Video #{latestCompletedJob.cycleNumber}
            </button>
          )}

          {latestEvent && (
            <button
              type="button"
              onClick={() => {
                if (onOpenLatestVideo && (latestEvent.jobId || latestCompletedJob)) {
                  onOpenLatestVideo(latestEvent.jobId ?? latestCompletedJob?.id);
                }
              }}
              className="flex items-center gap-2 rounded-lg border border-[#e2ddd3] bg-white px-3 py-1.5 text-xs max-w-xs hover:border-[#b8b1a4] dark:border-[#2d2a26] dark:bg-[#191816] dark:hover:border-[#4b463f] transition text-left"
            >
              <span className="truncate text-[#141413] dark:text-[#f4f2ed]">{latestEvent.label}</span>
            </button>
          )}
        </div>
      </div>

      {hoverLabel && (
        <div className="pointer-events-none absolute top-14 left-3 rounded-md bg-white border border-[#e2ddd3] px-2.5 py-1 text-xs text-[#57544e] shadow-sm dark:bg-[#191816] dark:border-[#2d2a26] dark:text-[#a39e94]">
          Klik untuk fokus & ngobrol: <span className="font-semibold text-[#141413] dark:text-[#f4f2ed]">{hoverLabel}</span>
        </div>
      )}
    </div>
  );
};
