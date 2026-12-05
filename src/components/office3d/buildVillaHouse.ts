import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export interface VillaHouseController {
  root: THREE.Group;
  roofGroup: THREE.Group;
  setTheme: (mode: 'light' | 'dark') => void;
  setRoofVisible: (visible: boolean) => void;
  update: (timeSec: number) => void;
  dispose: () => void;
}

/**
 * Create a subtle tiled stone courtyard texture for driveway & exterior patio pavers.
 */
function createStoneTileTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isDark ? '#32302d' : '#e4e0d8';
  ctx.fillRect(0, 0, 512, 512);

  const cols = 4;
  const rows = 4;
  const cellW = 512 / cols;
  const cellH = 512 / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const shade = ((r * 3 + c * 5) % 4) * (isDark ? 4 : 4);
      const base = isDark ? 50 + shade : 220 + shade;
      ctx.fillStyle = `rgb(${base + 3}, ${base + 1}, ${base - 4})`;
      ctx.fillRect(c * cellW + 3, r * cellH + 3, cellW - 6, cellH - 6);
    }
  }

  ctx.strokeStyle = isDark ? '#22201d' : '#ccc6bb';
  ctx.lineWidth = 4;
  for (let i = 0; i <= cols; i++) {
    ctx.beginPath();
    ctx.moveTo(i * cellW, 0);
    ctx.lineTo(i * cellW, 512);
    ctx.stroke();
  }
  for (let j = 0; j <= rows; j++) {
    ctx.beginPath();
    ctx.moveTo(0, j * cellH);
    ctx.lineTo(512, j * cellH);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(7, 5);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Create warm architectural wood flooring planks texture for residential living areas.
 */
function createWoodFloorTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = isDark ? '#3c2e24' : '#caa984';
  ctx.fillRect(0, 0, 512, 512);

  const plankH = 32;
  for (let y = 0; y < 512; y += plankH) {
    const toneOffset = ((y / plankH) * 7) % 12;
    if (isDark) {
      ctx.fillStyle = `rgb(${62 + toneOffset}, ${47 + Math.floor(toneOffset * 0.7)}, ${36 + Math.floor(toneOffset * 0.5)})`;
    } else {
      ctx.fillStyle = `rgb(${202 + toneOffset}, ${168 + Math.floor(toneOffset * 0.8)}, ${134 + Math.floor(toneOffset * 0.6)})`;
    }
    ctx.fillRect(0, y + 1, 512, plankH - 2);
    ctx.fillStyle = isDark ? 'rgba(18, 12, 8, 0.42)' : 'rgba(110, 78, 48, 0.2)';
    ctx.fillRect(0, y, 512, 2);

    const seamX = ((y / plankH) * 173 + 64) % 512;
    ctx.fillRect(seamX, y, 2, plankH);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Create glowing house nameplate plaque texture ("KANTOR AI · 08").
 */
function createHousePlaqueTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#181a1f';
  ctx.fillRect(0, 0, 512, 192);
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, 492, 172);

  ctx.fillStyle = '#fef3c7';
  ctx.font = 'bold 44px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('KANTOR AI · 08', 256, 78);

  ctx.fillStyle = '#fbbf24';
  ctx.font = '600 22px Inter, sans-serif';
  ctx.fillText('VILLA STUDIO OTOMATIS', 256, 132);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface HouseMaterialBank {
  stucco: THREE.MeshStandardMaterial;
  charcoalTrim: THREE.MeshStandardMaterial;
  darkSlate: THREE.MeshStandardMaterial;
  woodAccent: THREE.MeshStandardMaterial;
  roofTile: THREE.MeshStandardMaterial;
  soffitWarm: THREE.MeshStandardMaterial;
  glassBalcony: THREE.MeshPhysicalMaterial;
  windowGlass: THREE.MeshPhysicalMaterial;
  poolWater: THREE.MeshPhysicalMaterial;
  ledWarm: THREE.MeshStandardMaterial;
  sconceGlow: THREE.MeshStandardMaterial;
  courtyardTile: THREE.MeshStandardMaterial;
  lawn: THREE.MeshStandardMaterial;
  floor1Wood: THREE.MeshStandardMaterial;
  floor2Wood: THREE.MeshStandardMaterial;
  stairTread: THREE.MeshStandardMaterial;
  hedge: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial;
  trunk: THREE.MeshStandardMaterial;
  tileTexLight: THREE.CanvasTexture;
  tileTexDark: THREE.CanvasTexture;
  woodTexLight: THREE.CanvasTexture;
  woodTexDark: THREE.CanvasTexture;
  plaqueTex: THREE.CanvasTexture;
}

function createMaterialBank(): HouseMaterialBank {
  const tileTexLight = createStoneTileTexture(false);
  const tileTexDark = createStoneTileTexture(true);
  const woodTexLight = createWoodFloorTexture(false);
  const woodTexDark = createWoodFloorTexture(true);
  const plaqueTex = createHousePlaqueTexture();

  return {
    stucco: new THREE.MeshStandardMaterial({ color: '#f3efe6', roughness: 0.68, metalness: 0.03 }),
    charcoalTrim: new THREE.MeshStandardMaterial({ color: '#272a30', roughness: 0.38, metalness: 0.45 }),
    darkSlate: new THREE.MeshStandardMaterial({ color: '#1f2227', roughness: 0.58, metalness: 0.18 }),
    woodAccent: new THREE.MeshStandardMaterial({ color: '#9c6b43', roughness: 0.52, metalness: 0.05 }),
    roofTile: new THREE.MeshStandardMaterial({ color: '#242934', roughness: 0.52, metalness: 0.3 }),
    soffitWarm: new THREE.MeshStandardMaterial({ color: '#e6dcc9', roughness: 0.55 }),
    glassBalcony: new THREE.MeshPhysicalMaterial({
      color: '#bae6fd',
      transparent: true,
      opacity: 0.28,
      roughness: 0.06,
      metalness: 0.12,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      reflectivity: 0.9,
      envMapIntensity: 1.35,
    }),
    windowGlass: new THREE.MeshPhysicalMaterial({
      color: '#93c5fd',
      emissive: '#1e3a5f',
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.36,
      roughness: 0.06,
      metalness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.4,
    }),
    poolWater: new THREE.MeshPhysicalMaterial({
      color: '#0e7490',
      emissive: '#083344',
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.82,
      roughness: 0.08,
      metalness: 0.1,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.6,
    }),
    ledWarm: new THREE.MeshStandardMaterial({
      color: '#fff7de',
      emissive: '#ffb84d',
      emissiveIntensity: 1.85,
      roughness: 0.18,
    }),
    sconceGlow: new THREE.MeshStandardMaterial({
      color: '#fff8eb',
      emissive: '#ffc46b',
      emissiveIntensity: 1.95,
      roughness: 0.2,
    }),
    courtyardTile: new THREE.MeshStandardMaterial({ map: tileTexLight, roughness: 0.58 }),
    lawn: new THREE.MeshStandardMaterial({ color: '#2b4d2b', roughness: 0.86 }),
    floor1Wood: new THREE.MeshStandardMaterial({ map: woodTexLight, roughness: 0.5 }),
    floor2Wood: new THREE.MeshStandardMaterial({ map: woodTexLight, roughness: 0.48 }),
    stairTread: new THREE.MeshStandardMaterial({ color: '#e8e3d9', roughness: 0.48 }),
    hedge: new THREE.MeshStandardMaterial({ color: '#2e5c2e', roughness: 0.82 }),
    foliage: new THREE.MeshStandardMaterial({ color: '#3e7837', roughness: 0.75 }),
    trunk: new THREE.MeshStandardMaterial({ color: '#614835', roughness: 0.88 }),
    tileTexLight,
    tileTexDark,
    woodTexLight,
    woodTexDark,
    plaqueTex,
  };
}

function addBox(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  opts?: { castShadow?: boolean; receiveShadow?: boolean }
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = opts?.castShadow ?? true;
  mesh.receiveShadow = opts?.receiveShadow ?? true;
  parent.add(mesh);
  return mesh;
}

/**
 * Beveled rounded architectural block to eliminate stiff sharp 90-degree edges.
 */
function addRoundedBox(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  radius: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  opts?: { castShadow?: boolean; receiveShadow?: boolean; segments?: number }
): THREE.Mesh {
  const safeR = Math.min(radius, w * 0.45, h * 0.45, d * 0.45);
  const mesh = new THREE.Mesh(
    new RoundedBoxGeometry(w, h, d, opts?.segments ?? 3, safeR),
    mat
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = opts?.castShadow ?? true;
  mesh.receiveShadow = opts?.receiveShadow ?? true;
  parent.add(mesh);
  return mesh;
}

/**
 * Architectural exterior wall sconce with chamfered frame and warm glowing diffuser.
 */
function buildWallSconce(
  mats: HouseMaterialBank,
  x: number,
  y: number,
  z: number,
  facing: 'front' | 'left' | 'right'
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  if (facing === 'left') g.rotation.y = -Math.PI / 2;
  if (facing === 'right') g.rotation.y = Math.PI / 2;

  addRoundedBox(g, 0.16, 0.88, 0.06, 0.025, mats.charcoalTrim, 0, 0, 0, {
    castShadow: false,
    receiveShadow: false,
  });
  addRoundedBox(g, 0.085, 0.72, 0.075, 0.02, mats.sconceGlow, 0, 0, 0.04, {
    castShadow: false,
    receiveShadow: false,
  });
  return g;
}

/**
 * Curved organic tropical palm tree using TubeGeometry trunk + arched leaf fronds + uplight.
 */
function buildPalmTree(
  mats: HouseMaterialBank,
  height: number,
  scale = 1,
  bendSign = 1
): { group: THREE.Group; crown: THREE.Group } {
  const palm = new THREE.Group();

  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.18 * bendSign * scale, height * 0.35, 0.08 * scale),
    new THREE.Vector3(0.05 * bendSign * scale, height * 0.72, -0.05 * scale),
    new THREE.Vector3(0.16 * bendSign * scale, height, 0.02 * scale),
  ]);
  const trunk = new THREE.Mesh(
    new THREE.TubeGeometry(trunkCurve, 14, 0.14 * scale, 9, false),
    mats.trunk
  );
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  palm.add(trunk);

  const crown = new THREE.Group();
  crown.position.copy(trunkCurve.getPoint(1));
  palm.add(crown);

  const frondCount = 10;
  for (let i = 0; i < frondCount; i++) {
    const angle = (i / frondCount) * Math.PI * 2;
    const frondPivot = new THREE.Group();
    frondPivot.rotation.y = angle;

    // Curved arched spine + organic tapered leaf cluster
    const spineCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.25 * scale, 0.75 * scale),
      new THREE.Vector3(0, 0.05 * scale, 1.45 * scale),
      new THREE.Vector3(0, -0.38 * scale, 1.95 * scale),
    ]);
    const frond = new THREE.Mesh(
      new THREE.TubeGeometry(spineCurve, 10, 0.05 * scale, 6, false),
      mats.foliage
    );
    frond.scale.set(3.2, 0.32, 1.0);
    frond.castShadow = true;
    frondPivot.add(frond);

    const tipBlade = new THREE.Mesh(
      new THREE.ConeGeometry(0.24 * scale, 1.65 * scale, 5),
      i % 2 === 0 ? mats.foliage : mats.hedge
    );
    tipBlade.rotation.x = Math.PI / 2 + 0.22;
    tipBlade.scale.set(0.95, 1, 0.14);
    tipBlade.position.set(0, 0.05 * scale, 1.0 * scale);
    tipBlade.castShadow = true;
    frondPivot.add(tipBlade);

    crown.add(frondPivot);
  }

  // Warm garden ground uplight spot at tree base
  const uplight = new THREE.Mesh(
    new THREE.CylinderGeometry(0.15, 0.18, 0.06, 14),
    mats.ledWarm
  );
  uplight.position.set(0.32 * scale, 0.03, 0.28 * scale);
  palm.add(uplight);

  return { group: palm, crown };
}

/**
 * Organic multi-clustered garden shrub using rounded overlapping lobes.
 */
function buildGardenShrub(mats: HouseMaterialBank, radius: number, variant = 0): THREE.Group {
  const g = new THREE.Group();
  const lobes: Array<[number, number, number, number, number]> = [
    [0, radius * 0.62, 0, radius, 0.84],
    [-radius * 0.52, radius * 0.48, radius * 0.22, radius * 0.68, 0.78],
    [radius * 0.48, radius * 0.44, -radius * 0.2, radius * 0.64, 0.75],
    [radius * 0.1, radius * 0.76, -radius * 0.25, radius * 0.56, 0.9],
  ];
  lobes.forEach(([lx, ly, lz, lr, sy], idx) => {
    const mat = idx % 2 === variant % 2 ? mats.hedge : mats.foliage;
    const m = new THREE.Mesh(new THREE.SphereGeometry(lr, 14, 12), mat);
    m.scale.set(1.08, sy, 1.04);
    m.position.set(lx, ly, lz);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  });
  return g;
}

/**
 * Slender architectural cypress / ornamental hedge cluster for retaining-wall planters.
 */
function buildCypressPlanterRow(
  parent: THREE.Group,
  mats: HouseMaterialBank,
  startX: number,
  endX: number,
  y: number,
  z: number
): void {
  addRoundedBox(
    parent,
    endX - startX + 0.74,
    0.26,
    0.58,
    0.06,
    mats.darkSlate,
    (startX + endX) / 2,
    y + 0.13,
    z
  );
  const count = 8;
  for (let i = 0; i < count; i++) {
    const frac = i / Math.max(1, count - 1);
    const x = startX + frac * (endX - startX);
    const h = 0.74 + ((i * 3) % 3) * 0.14;
    const mat = i % 2 === 0 ? mats.hedge : mats.foliage;

    const cluster = new THREE.Group();
    cluster.position.set(x, y + 0.24, z);
    const main = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, h * 0.45, 6, 12), mat);
    main.position.y = h * 0.45;
    main.castShadow = true;
    const sub = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), i % 2 === 0 ? mats.foliage : mats.hedge);
    sub.position.set((i % 2 === 0 ? 1 : -1) * 0.14, 0.22, 0.08);
    sub.castShadow = true;
    cluster.add(main, sub);
    parent.add(cluster);
  }
}

/**
 * Indoor potted tropical leaf plant in sculpted LatheGeometry ceramic planter.
 */
function buildIndoorPlant(mats: HouseMaterialBank, scale = 1): THREE.Group {
  const g = new THREE.Group();
  const potMat = new THREE.MeshStandardMaterial({ color: '#ece7dc', roughness: 0.35, metalness: 0.05 });
  const soilMat = new THREE.MeshStandardMaterial({ color: '#29211b', roughness: 0.95 });

  const potPoints = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.18 * scale, 0),
    new THREE.Vector2(0.27 * scale, 0.24 * scale),
    new THREE.Vector2(0.28 * scale, 0.44 * scale),
    new THREE.Vector2(0.24 * scale, 0.48 * scale),
  ];
  const pot = new THREE.Mesh(new THREE.LatheGeometry(potPoints, 18), potMat);
  pot.castShadow = true;
  pot.receiveShadow = true;
  g.add(pot);

  const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * scale, 0.24 * scale, 0.04, 14), soilMat);
  soil.position.y = 0.45 * scale;
  g.add(soil);

  const leafOffsets: Array<[number, number, number, number]> = [
    [0, 0.96, 0, 0.28],
    [-0.2, 0.82, 0.15, 0.56],
    [0.21, 0.8, -0.15, -0.54],
    [0.14, 0.88, 0.2, 0.46],
    [-0.16, 0.77, -0.18, -0.45],
  ];
  leafOffsets.forEach(([lx, ly, lz, tilt], idx) => {
    const stemCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.44 * scale, 0),
      new THREE.Vector3(lx * 0.45 * scale, (ly - 0.15) * scale, lz * 0.45 * scale),
      new THREE.Vector3(lx * scale, ly * scale, lz * scale),
    ]);
    const stem = new THREE.Mesh(
      new THREE.TubeGeometry(stemCurve, 6, 0.018 * scale, 6, false),
      mats.foliage
    );
    g.add(stem);

    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.22 * scale, 12, 10), mats.foliage);
    leaf.scale.set(0.85, 0.16, 1.38);
    leaf.position.set(lx * scale, ly * scale, lz * scale);
    leaf.rotation.set(tilt * 0.6, idx * 1.15, tilt * 0.4);
    leaf.castShadow = true;
    g.add(leaf);
  });

  return g;
}

/**
 * Sculpted rounded white luxury sports coupe with curved aero cabin & machined alloy rims.
 */
function buildWhiteSportsCar(): THREE.Group {
  const car = new THREE.Group();
  const bodyWhite = new THREE.MeshPhysicalMaterial({
    color: '#fafaf9',
    roughness: 0.18,
    metalness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.45,
  });
  const cabinGlass = new THREE.MeshPhysicalMaterial({
    color: '#0f172a',
    roughness: 0.05,
    metalness: 0.4,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.9,
    envMapIntensity: 1.6,
  });
  const blackTrim = new THREE.MeshStandardMaterial({ color: '#141519', roughness: 0.4, metalness: 0.45 });
  const tireMat = new THREE.MeshStandardMaterial({ color: '#18181b', roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: '#e4e4e7', roughness: 0.2, metalness: 0.9 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.35, metalness: 0.4 });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#fef9c3',
    emissiveIntensity: 2.0,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: '#ef4444',
    emissive: '#dc2626',
    emissiveIntensity: 1.6,
  });

  // Sculpted lower widebody chassis with soft rounded fillets
  addRoundedBox(car, 1.94, 0.46, 4.38, 0.16, bodyWhite, 0, 0.49, 0, { segments: 4 });
  // Gently sloped hood & trunk aero deck
  const hood = addRoundedBox(car, 1.78, 0.2, 1.75, 0.09, bodyWhite, 0, 0.69, 1.15, { segments: 3 });
  hood.rotation.x = 0.09;
  const rearDeck = addRoundedBox(car, 1.78, 0.2, 1.15, 0.09, bodyWhite, 0, 0.72, -1.5, { segments: 3 });
  rearDeck.rotation.x = -0.06;

  // Sleek aerodynamic fastback glass greenhouse & roof dome
  addRoundedBox(car, 1.54, 0.46, 2.08, 0.18, cabinGlass, 0, 0.94, -0.26, { segments: 4 });
  addRoundedBox(car, 1.44, 0.1, 1.45, 0.05, bodyWhite, 0, 1.15, -0.35, { segments: 3 });

  // Front grille + contoured lower carbon splitter
  addRoundedBox(car, 1.16, 0.24, 0.08, 0.04, blackTrim, 0, 0.42, 2.18, { castShadow: false });
  addRoundedBox(car, 1.96, 0.07, 0.24, 0.03, blackTrim, 0, 0.25, 2.13, { castShadow: false });

  // Twin curved LED headlights + sleek continuous red rear lightbar
  [-0.68, 0.68].forEach((hx) => {
    const lens = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.18, 4, 8), headlightMat);
    lens.rotation.z = Math.PI / 2 - (hx < 0 ? -0.12 : 0.12);
    lens.position.set(hx, 0.54, 2.16);
    car.add(lens);
  });
  addRoundedBox(car, 1.52, 0.065, 0.06, 0.025, taillightMat, 0, 0.63, -2.18, { castShadow: false });

  // Aerodynamic side mirrors
  [-1.0, 1.0].forEach((mx) => {
    addRoundedBox(car, 0.2, 0.09, 0.14, 0.04, blackTrim, mx, 0.84, 0.38);
  });

  // 4 alloy wheels with brake caliper detail
  const wheelCoords: Array<[number, number]> = [
    [-0.94, 1.34],
    [0.94, 1.34],
    [-0.94, -1.34],
    [0.94, -1.34],
  ];
  wheelCoords.forEach(([wx, wz]) => {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.26, 22), tireMat);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(wx, 0.35, wz);
    wheel.castShadow = true;
    car.add(wheel);

    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.275, 16), rimMat);
    rim.rotation.z = Math.PI / 2;
    rim.position.set(wx, 0.35, wz);
    car.add(rim);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.285, 12), caliperMat);
    hub.rotation.z = Math.PI / 2;
    hub.position.set(wx, 0.35, wz);
    car.add(hub);
  });

  return car;
}

/**
 * Elevated exterior stone courtyard, dark slate carport, curved sports car, reflection water feature,
 * illuminated wide front steps, and curved palm landscaping.
 */
function buildGroundCourtyardAndCarport(
  parent: THREE.Group,
  mats: HouseMaterialBank
): {
  carportLight: THREE.PointLight;
  palmCrowns: THREE.Group[];
  waterRippleRing: THREE.Mesh;
} {
  const groundY = -2.55;
  const palmCrowns: THREE.Group[] = [];

  // Lush surrounding lawn base extending cleanly to fog horizon
  const lawnMesh = new THREE.Mesh(new THREE.CylinderGeometry(36, 36, 0.2, 48), mats.lawn);
  lawnMesh.position.set(0, groundY - 0.1, 4);
  lawnMesh.receiveShadow = true;
  parent.add(lawnMesh);

  // Tiled stone driveway & front arrival apron
  addRoundedBox(parent, 29.0, 0.14, 24.5, 0.06, mats.courtyardTile, 0, groundY + 0.02, 7.6, {
    castShadow: false,
    receiveShadow: true,
  });

  // Garage / Carport enclosure under Floor 1 Left Wing
  addRoundedBox(parent, 0.9, 2.38, 6.6, 0.08, mats.darkSlate, -10.35, -1.36, 4.4);
  addRoundedBox(parent, 0.65, 2.38, 6.2, 0.08, mats.darkSlate, -1.3, -1.36, 4.5);
  addBox(parent, 8.6, 2.38, 0.35, mats.darkSlate, -5.8, -1.36, 1.55);
  addRoundedBox(parent, 1.7, 2.05, 0.08, 0.03, mats.sconceGlow, -5.8, -1.48, 1.76, { castShadow: false });
  addBox(parent, 0.08, 2.05, 0.12, mats.charcoalTrim, -5.8, -1.48, 1.78, { castShadow: false });

  addBox(parent, 21.6, 2.38, 9.9, mats.darkSlate, 0, -1.36, -3.4);
  addBox(parent, 11.4, 2.38, 6.2, mats.darkSlate, 5.1, -1.36, 4.5);

  // Beveled dark-charcoal lower veranda fascia beam across Floor 1 edge
  addRoundedBox(parent, 16.5, 0.44, 0.56, 0.06, mats.charcoalTrim, -2.75, -0.34, 7.82);

  // Carport recessed warm ceiling soffit & downlights
  addBox(parent, 8.2, 0.12, 5.8, mats.charcoalTrim, -5.8, -0.22, 4.6, { castShadow: false });
  [-7.5, -5.8, -4.1].forEach((lx) => {
    const downlight = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.05, 16), mats.ledWarm);
    downlight.position.set(lx, -0.29, 4.6);
    parent.add(downlight);
  });
  parent.add(buildWallSconce(mats, -10.35, -1.2, 7.72, 'front'));

  // Warm carport illumination light
  const carportLight = new THREE.PointLight('#ffd699', 2.4, 17, 1.5);
  carportLight.position.set(-5.2, -0.65, 6.8);
  parent.add(carportLight);

  // Sculpted white luxury sports coupe emerging from carport
  const sportsCar = buildWhiteSportsCar();
  sportsCar.position.set(-5.2, groundY + 0.08, 7.6);
  sportsCar.rotation.y = 0.06;
  parent.add(sportsCar);

  // Crisp beveled white stucco retaining wall + cypress hedge + house plaque
  addRoundedBox(parent, 6.45, 2.25, 0.46, 0.06, mats.stucco, 2.2, -1.42, 7.85);
  addRoundedBox(parent, 0.44, 1.5, 4.2, 0.06, mats.stucco, 5.3, -1.8, 9.9);
  addRoundedBox(parent, 0.08, 1.35, 0.08, 0.03, mats.ledWarm, -0.8, -1.85, 8.1, { castShadow: false });

  const plaque = new THREE.Mesh(
    new THREE.PlaneGeometry(1.45, 0.54),
    new THREE.MeshBasicMaterial({ map: mats.plaqueTex })
  );
  plaque.position.set(2.4, -1.15, 8.11);
  parent.add(plaque);

  buildCypressPlanterRow(parent, mats, -0.5, 4.7, -0.14, 7.85);

  // Decorative Shallow Reflection Water Basin along the front right garden wall (clear of stairs & driveway)
  addRoundedBox(parent, 4.6, 0.24, 1.85, 0.06, mats.darkSlate, 2.35, groundY + 0.14, 9.25, { castShadow: false });
  const waterSurface = new THREE.Mesh(new THREE.BoxGeometry(4.32, 0.05, 1.58), mats.poolWater);
  waterSurface.position.set(2.35, groundY + 0.24, 9.25);
  waterSurface.receiveShadow = true;
  parent.add(waterSurface);
  addBox(parent, 4.1, 0.03, 0.05, mats.ledWarm, 2.35, groundY + 0.18, 8.5, { castShadow: false });

  const waterRippleRing = new THREE.Mesh(
    new THREE.RingGeometry(0.18, 0.22, 28),
    new THREE.MeshBasicMaterial({ color: '#bae6fd', side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
  );
  waterRippleRing.rotation.x = -Math.PI / 2;
  waterRippleRing.position.set(2.35, groundY + 0.275, 9.25);
  parent.add(waterRippleRing);

  // Grand Wide Illuminated Exterior Steps on the Right with beveled stone treads
  const numSteps = 11;
  const startZ = 15.6;
  const endZ = 7.7;
  const stepWidth = 4.7;
  const stepCenterX = 7.95;

  for (let i = 0; i < numSteps; i++) {
    const frac = (i + 1) / numSteps;
    const prevFrac = i / numSteps;
    const stepTopY = groundY + frac * (0 - groundY);
    const stepH = stepTopY - groundY;
    const stepZ = startZ - prevFrac * (startZ - endZ);
    const treadDepth = (startZ - endZ) / numSteps + 0.16;

    addBox(
      parent,
      stepWidth - 0.04,
      Math.max(0.08, stepH - 0.07),
      treadDepth - 0.06,
      mats.darkSlate,
      stepCenterX,
      groundY + (stepH - 0.07) / 2,
      stepZ - 0.03
    );
    addRoundedBox(
      parent,
      stepWidth,
      0.09,
      treadDepth + 0.04,
      0.03,
      mats.stairTread,
      stepCenterX,
      stepTopY - 0.045,
      stepZ + 0.02
    );
    addBox(parent, stepWidth - 0.2, 0.04, 0.055, mats.ledWarm, stepCenterX, stepTopY - 0.095, stepZ + treadDepth / 2 + 0.01, {
      castShadow: false,
      receiveShadow: false,
    });
  }

  // Right flank wing wall & minimalist round handrail
  addRoundedBox(parent, 0.55, 2.2, 8.4, 0.06, mats.stucco, 10.6, -1.45, 11.7);
  addRoundedBox(parent, 1.85, 0.9, 8.8, 0.08, mats.darkSlate, 11.75, groundY + 0.45, 12.2);
  addRoundedBox(parent, 1.85, 0.14, 8.9, 0.05, mats.stucco, 11.75, groundY + 0.96, 12.2);

  const railLength = Math.hypot(0 - groundY, startZ - endZ);
  const railPitch = Math.atan2(0 - groundY, startZ - endZ);
  const stairRail = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.032, railLength, 10),
    mats.charcoalTrim
  );
  stairRail.position.set(10.22, -0.45, (startZ + endZ) / 2);
  stairRail.rotation.x = Math.PI / 2 - railPitch;
  parent.add(stairRail);

  // Curved tropical palms + organic shrub groupings
  const palmConfigs: Array<[number, number, number, number, number, number]> = [
    [12.2, groundY + 0.98, 15.1, 3.6, 1.05, -1],
    [12.3, groundY + 0.98, 9.6, 4.3, 1.15, 1],
    [-12.6, groundY + 0.08, 14.5, 3.5, 1.0, 1],
  ];
  palmConfigs.forEach(([px, py, pz, h, sc, bend]) => {
    const { group, crown } = buildPalmTree(mats, h, sc, bend);
    group.position.set(px, py, pz);
    parent.add(group);
    palmCrowns.push(crown);
  });

  [
    [11.7, groundY + 1.0, 13.4, 0.44, 0],
    [11.7, groundY + 1.0, 12.1, 0.36, 1],
    [11.7, groundY + 1.0, 10.9, 0.42, 2],
    [-12.1, groundY + 0.08, 11.5, 0.5, 0],
    [-12.2, groundY + 0.08, 12.9, 0.4, 1],
    [-11.8, groundY + 0.08, 9.5, 0.46, 2],
  ].forEach(([sx, sy, sz, sr, vr]) => {
    const shrub = buildGardenShrub(mats, sr, vr);
    shrub.position.set(sx, sy, sz);
    parent.add(shrub);
  });

  return { carportLight, palmCrowns, waterRippleRing };
}

/**
 * 2-story Villa structure, beveled piers, warm wood louvers, physical clear glass balconies,
 * and toggleable cantilevered hip roof with continuous warm perimeter LED soffit.
 */
function buildVillaStructureAndRoof(
  parent: THREE.Group,
  mats: HouseMaterialBank,
  floor2Y: number
): { roofGroup: THREE.Group; shopeeBannerAnchorZ: number } {
  // Floor 1 interior warm hardwood floor + smooth beveled perimeter step
  addBox(parent, 21.6, 0.34, 16.0, mats.floor1Wood, 0, -0.17, -0.3, {
    castShadow: false,
    receiveShadow: true,
  });
  addRoundedBox(parent, 21.8, 0.24, 0.28, 0.04, mats.stucco, 0, -0.12, 7.72, { castShadow: true, receiveShadow: true });

  // Back wall + acoustic timber slat paneling accents
  addBox(parent, 21.8, 7.65, 0.28, mats.stucco, 0, 3.82, -8.38, { castShadow: true, receiveShadow: true });
  [-6.5, 6.5].forEach((wx) => {
    addRoundedBox(parent, 7.6, 3.3, 0.07, 0.03, mats.woodAccent, wx, 1.7, -8.2, { castShadow: false });
    for (let s = -3.4; s <= 3.4; s += 0.34) {
      addBox(parent, 0.08, 3.24, 0.04, mats.darkSlate, wx + s, 1.7, -8.15, { castShadow: false });
    }
  });

  // Floor 2 framed panoramic windows along back wall
  [-6.6, 6.6].forEach((wx) => {
    addRoundedBox(parent, 4.65, 2.02, 0.14, 0.04, mats.charcoalTrim, wx, floor2Y + 1.85, -8.22);
    addBox(parent, 4.35, 1.78, 0.06, mats.windowGlass, wx, floor2Y + 1.85, -8.17, { castShadow: false });
  });

  // Side Window-Bay Cutaway Walls with timber louvers + physical glass
  ([-10.88, 10.88] as const).forEach((sx) => {
    const facing = sx < 0 ? 'left' : 'right';
    const sconceOffset = sx < 0 ? -0.18 : 0.18;

    addRoundedBox(parent, 0.3, 7.65, 2.8, 0.06, mats.stucco, sx, 3.82, -7.0);
    addRoundedBox(parent, 0.34, floor2Y + 0.1, 1.4, 0.06, mats.stucco, sx, floor2Y + floor2Y * 0.49, -0.95);
    addRoundedBox(parent, 0.3, 3.76, 2.6, 0.06, mats.stucco, sx, 1.88, 6.4);

    // Timber louver slats on side exterior bays
    for (let zOff = -5.4; zOff <= 4.4; zOff += 0.65) {
      addRoundedBox(parent, 0.08, 2.75, 0.12, 0.02, mats.woodAccent, sx + (sx < 0 ? -0.12 : 0.12), 1.92, zOff, {
        castShadow: false,
      });
    }

    addBox(parent, 0.24, 0.55, 11.4, mats.stucco, sx, 3.55, -0.4);
    addBox(parent, 0.24, 0.55, 11.4, mats.stucco, sx, 0.28, -0.4);
    addBox(parent, 0.14, 2.75, 10.9, mats.windowGlass, sx, 1.92, -0.4, { castShadow: false });

    addBox(parent, 0.24, 0.55, 5.2, mats.stucco, sx, floor2Y + 3.55, -4.1);
    addBox(parent, 0.24, 0.55, 5.2, mats.stucco, sx, floor2Y + 0.28, -4.1);
    addBox(parent, 0.14, 2.75, 4.9, mats.windowGlass, sx, floor2Y + 1.92, -4.1, { castShadow: false });

    parent.add(buildWallSconce(mats, sx + sconceOffset, 1.95, 6.4, facing));
    parent.add(buildWallSconce(mats, sx + sconceOffset, 1.95, -6.9, facing));
    parent.add(buildWallSconce(mats, sx + sconceOffset, floor2Y + 1.85, -0.95, facing));
    parent.add(buildWallSconce(mats, sx + sconceOffset, floor2Y + 1.85, -6.9, facing));
  });

  // Floor 1 beveled charcoal columns between worker sightlines
  [-10.52, -3.45, 5.55, 10.52].forEach((cx) => {
    addRoundedBox(parent, 0.5, 3.76, 0.5, 0.08, mats.charcoalTrim, cx, 1.88, 7.58);
  });
  [-10.48, -3.45, 5.55].forEach((wx) => {
    parent.add(buildWallSconce(mats, wx, 1.92, 7.86, 'front'));
  });

  // Clear Glass Balcony Railings on Floor 1 Terrace + rounded brushed top rail
  addBox(parent, 15.85, 0.88, 0.06, mats.glassBalcony, -2.55, 0.44, 7.56, { castShadow: false });
  addRoundedBox(parent, 16.0, 0.055, 0.11, 0.02, mats.charcoalTrim, -2.55, 0.9, 7.56, { castShadow: false });

  // Rounded terrace edge planter box + shrubs
  addRoundedBox(parent, 4.45, 0.34, 0.5, 0.06, mats.darkSlate, -8.1, 0.17, 7.18);
  [-9.7, -8.65, -7.55, -6.5].forEach((px, idx) => {
    const shrub = buildGardenShrub(mats, 0.27 + (idx % 2) * 0.05, idx);
    shrub.position.set(px, 0.34, 7.18);
    parent.add(shrub);
  });

  // Floor 1 beveled header beam + continuous cove LED accent
  addRoundedBox(parent, 21.8, 0.38, 0.56, 0.06, mats.charcoalTrim, 0, 3.72, 7.62);
  addBox(parent, 21.4, 0.04, 0.06, mats.ledWarm, 0, 3.51, 7.56, { castShadow: false });

  // Left Wing Roof Garden Deck
  addRoundedBox(parent, 2.35, 0.28, 9.7, 0.06, mats.charcoalTrim, -10.05, 3.74, 3.05);
  addRoundedBox(parent, 2.45, 0.14, 9.8, 0.04, mats.stucco, -10.05, 3.9, 3.05);
  addRoundedBox(parent, 1.35, 0.24, 8.2, 0.06, mats.darkSlate, -10.08, 4.06, 3.05);
  [0.0, 1.5, 3.0, 4.6, 6.2].forEach((lz, idx) => {
    const terraceBush = buildGardenShrub(mats, 0.32 + (idx % 2) * 0.06, idx);
    terraceBush.position.set(-10.08, 4.18, lz);
    parent.add(terraceBush);
  });

  // Right Wing Pergola Side Header over stairs
  addRoundedBox(parent, 2.35, 0.28, 9.7, 0.06, mats.charcoalTrim, 10.05, 3.74, 3.05);

  // Floor 2 Penthouse Suite
  addBox(parent, 20.8, 0.28, 6.7, mats.floor2Wood, 0, floor2Y - 0.14, -4.95);
  addBox(parent, 9.25, 0.28, 1.35, mats.floor2Wood, -5.78, floor2Y - 0.14, -0.95);
  addBox(parent, 9.25, 0.28, 1.35, mats.floor2Wood, 5.78, floor2Y - 0.14, -0.95);

  addRoundedBox(parent, 9.3, 0.34, 0.22, 0.05, mats.stucco, -5.8, floor2Y - 0.15, -0.26);
  addRoundedBox(parent, 9.3, 0.34, 0.22, 0.05, mats.stucco, 5.8, floor2Y - 0.15, -0.26);

  // Floor 2 beveled architectural columns
  [
    [-9.85, -0.45],
    [-4.25, -0.45],
    [4.25, -0.45],
    [9.85, -0.45],
  ].forEach(([px, pz]) => {
    addRoundedBox(parent, 0.42, floor2Y * 2, 0.42, 0.07, mats.charcoalTrim, px, floor2Y, pz);
  });

  // Floor 2 Clear Glass Balustrades
  addBox(parent, 8.9, 0.88, 0.06, mats.glassBalcony, -5.78, floor2Y + 0.44, -0.36, { castShadow: false });
  addRoundedBox(parent, 8.95, 0.05, 0.1, 0.02, mats.charcoalTrim, -5.78, floor2Y + 0.9, -0.36, { castShadow: false });
  addBox(parent, 8.9, 0.88, 0.06, mats.glassBalcony, 5.78, floor2Y + 0.44, -0.36, { castShadow: false });
  addRoundedBox(parent, 8.95, 0.05, 0.1, 0.02, mats.charcoalTrim, 5.78, floor2Y + 0.9, -0.36, { castShadow: false });

  // Central Interior Floating Wood Staircase with rounded treads
  for (let s = 0; s < 10; s++) {
    const frac = (s + 1) / 10;
    addRoundedBox(
      parent,
      1.52,
      0.1,
      0.34,
      0.03,
      mats.woodAccent,
      0,
      frac * floor2Y - 0.12,
      0.95 - frac * 2.65
    );
  }

  // Toggleable Cantilevered Hip Roof with Beveled Fascia & Warm Soffit Cove LEDs
  const roofGroup = new THREE.Group();
  const roofBaseY = floor2Y + 3.82;

  addBox(roofGroup, 22.8, 0.14, 10.2, mats.soffitWarm, 0, roofBaseY, -3.9);
  addRoundedBox(roofGroup, 23.4, 0.34, 10.7, 0.07, mats.charcoalTrim, 0, roofBaseY + 0.18, -3.9);

  addBox(roofGroup, 22.4, 0.06, 0.09, mats.ledWarm, 0, roofBaseY - 0.06, 1.05, { castShadow: false });
  addBox(roofGroup, 0.09, 0.06, 9.7, mats.ledWarm, -11.15, roofBaseY - 0.06, -3.8, { castShadow: false });
  addBox(roofGroup, 0.09, 0.06, 9.7, mats.ledWarm, 11.15, roofBaseY - 0.06, -3.8, { castShadow: false });

  [-7.2, -2.6, 2.6, 7.2].forEach((lx) => {
    const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.04, 16), mats.ledWarm);
    puck.position.set(lx, roofBaseY - 0.07, -1.6);
    roofGroup.add(puck);
  });

  const mainHip = new THREE.Mesh(new THREE.ConeGeometry(1.0, 1.85, 4), mats.roofTile);
  mainHip.rotation.y = Math.PI / 4;
  mainHip.scale.set(16.6, 1.0, 7.6);
  mainHip.position.set(0, roofBaseY + 1.24, -3.9);
  mainHip.castShadow = true;
  mainHip.receiveShadow = true;
  roofGroup.add(mainHip);

  const leftHip = new THREE.Mesh(new THREE.ConeGeometry(1.0, 1.25, 4), mats.roofTile);
  leftHip.rotation.y = Math.PI / 4;
  leftHip.scale.set(4.6, 1.0, 4.2);
  leftHip.position.set(-6.8, roofBaseY + 0.92, -3.5);
  leftHip.castShadow = true;
  roofGroup.add(leftHip);

  addRoundedBox(roofGroup, 0.55, 0.1, 0.55, 0.03, mats.charcoalTrim, 0, roofBaseY + 2.17, -3.9, { castShadow: false });
  parent.add(roofGroup);

  return { roofGroup, shopeeBannerAnchorZ: -0.14 };
}

/**
 * Plush curved lounge sofa, sculpted circular coffee table, bell-dome pendant lamps,
 * and indoor plants creating an inviting studio-villa atmosphere.
 */
function buildInteriorHomeDetails(
  parent: THREE.Group,
  mats: HouseMaterialBank,
  floor2Y: number
): { floor1WarmLight: THREE.PointLight; floor2WarmLight: THREE.PointLight } {
  const sofaCream = new THREE.MeshStandardMaterial({ color: '#ede7dc', roughness: 0.82 });
  const cushionAccent = new THREE.MeshStandardMaterial({ color: '#d94e28', roughness: 0.78 });
  const cushionSage = new THREE.MeshStandardMaterial({ color: '#6b8e78', roughness: 0.78 });
  const rugMat = new THREE.MeshStandardMaterial({ color: '#d6cdbd', roughness: 0.94 });
  const walnutMat = new THREE.MeshStandardMaterial({ color: '#6b4932', roughness: 0.44 });
  const lampShadeMat = new THREE.MeshStandardMaterial({
    color: '#fff6e0',
    emissive: '#fbbf24',
    emissiveIntensity: 1.45,
    roughness: 0.35,
  });

  // --- FLOOR 1 LEFT REAR: Plush Curved L-Lounge ---
  const loungeRug = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.35, 0.03, 32), rugMat);
  loungeRug.scale.set(1.15, 1, 0.78);
  loungeRug.position.set(-6.5, 0.015, -5.2);
  loungeRug.receiveShadow = true;
  parent.add(loungeRug);

  // Soft beveled L-sofa cushions & rounded backrests
  addRoundedBox(parent, 3.3, 0.38, 1.0, 0.12, sofaCream, -6.6, 0.22, -6.45);
  addRoundedBox(parent, 3.3, 0.52, 0.28, 0.1, sofaCream, -6.6, 0.58, -6.85);
  addRoundedBox(parent, 1.05, 0.38, 1.85, 0.12, sofaCream, -7.75, 0.22, -5.15);
  addRoundedBox(parent, 0.28, 0.52, 1.85, 0.1, sofaCream, -8.18, 0.58, -5.15);

  // Cozy beveled throw pillows
  const p1 = addRoundedBox(parent, 0.38, 0.36, 0.16, 0.06, cushionAccent, -7.4, 0.54, -6.52);
  p1.rotation.set(-0.22, 0.18, 0.1);
  const p2 = addRoundedBox(parent, 0.38, 0.36, 0.16, 0.06, cushionSage, -5.6, 0.54, -6.52);
  p2.rotation.set(-0.22, -0.18, -0.08);

  // Round organic walnut coffee table with sleek drum base
  const coffeeTop = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.72, 0.07, 24), walnutMat);
  coffeeTop.scale.set(1.2, 1, 0.78);
  coffeeTop.position.set(-6.1, 0.38, -4.85);
  coffeeTop.castShadow = true;
  parent.add(coffeeTop);
  const coffeeBase = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.34, 20), mats.charcoalTrim);
  coffeeBase.position.set(-6.1, 0.18, -4.85);
  parent.add(coffeeBase);

  // Floor lamp with sculpted shade
  const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 1.75, 12), mats.charcoalTrim);
  lampPole.position.set(-8.8, 0.88, -6.6);
  parent.add(lampPole);
  const lampShade = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 0.36, 20), lampShadeMat);
  lampShade.position.set(-8.8, 1.78, -6.6);
  parent.add(lampShade);

  // --- FLOOR 1 RIGHT REAR: Pantry Island & Credenza ---
  const pantryRug = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 0.03, 32), rugMat);
  pantryRug.scale.set(1.1, 1, 0.76);
  pantryRug.position.set(6.5, 0.015, -5.3);
  pantryRug.receiveShadow = true;
  parent.add(pantryRug);

  addRoundedBox(parent, 3.6, 0.85, 0.65, 0.06, walnutMat, 6.4, 0.43, -7.65);
  addRoundedBox(parent, 3.4, 0.07, 0.32, 0.025, walnutMat, 6.4, 1.95, -7.95);
  addRoundedBox(parent, 3.4, 0.07, 0.32, 0.025, walnutMat, 6.4, 2.55, -7.95);
  addRoundedBox(parent, 0.22, 0.32, 0.16, 0.02, cushionAccent, 5.5, 2.15, -7.95);
  addRoundedBox(parent, 0.16, 0.28, 0.16, 0.02, cushionSage, 5.75, 2.13, -7.95);
  addRoundedBox(parent, 1.15, 0.85, 0.05, 0.02, sofaCream, 7.2, 2.38, -8.12);

  addRoundedBox(parent, 2.5, 0.92, 0.95, 0.08, walnutMat, 6.4, 0.46, -5.2);
  addRoundedBox(parent, 2.6, 0.08, 1.06, 0.035, mats.stucco, 6.4, 0.96, -5.2);
  [5.75, 7.05].forEach((bx) => {
    const stoolPost = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.62, 12), mats.charcoalTrim);
    stoolPost.position.set(bx, 0.31, -4.35);
    parent.add(stoolPost);
    const stoolFoot = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.014, 8, 18), mats.charcoalTrim);
    stoolFoot.rotation.x = Math.PI / 2;
    stoolFoot.position.set(bx, 0.22, -4.35);
    parent.add(stoolFoot);
    const stoolTop = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.08, 20), sofaCream);
    stoolTop.position.set(bx, 0.65, -4.35);
    parent.add(stoolTop);
  });

  // Sculpted Lathe bell-dome pendant lamps hanging from Floor 2 underside
  const bellPoints = [
    new THREE.Vector2(0.02, 0.26),
    new THREE.Vector2(0.14, 0.2),
    new THREE.Vector2(0.27, 0.06),
    new THREE.Vector2(0.3, 0),
  ];
  [-6.1, 6.4].forEach((px) => {
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.82, 8), mats.charcoalTrim);
    cord.position.set(px, floor2Y - 0.68, -5.1);
    parent.add(cord);
    const dome = new THREE.Mesh(new THREE.LatheGeometry(bellPoints, 22), mats.charcoalTrim);
    dome.position.set(px, floor2Y - 1.24, -5.1);
    parent.add(dome);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), lampShadeMat);
    bulb.position.set(px, floor2Y - 1.21, -5.1);
    parent.add(bulb);
  });

  // Interior warm architectural wash lights (illuminates Floor 1 cozy living room & Floor 2 penthouse)
  const floor1WarmLight = new THREE.PointLight('#ffd8a8', 3.2, 22, 1.5);
  floor1WarmLight.position.set(0, floor2Y - 0.65, 1.5);
  parent.add(floor1WarmLight);

  const floor2WarmLight = new THREE.PointLight('#ffe0b2', 2.8, 20, 1.5);
  floor2WarmLight.position.set(0, floor2Y + 3.1, -3.5);
  parent.add(floor2WarmLight);

  // Indoor ceramic potted tropical plants
  const indoorPositions: Array<[number, number, number, number]> = [
    [-9.8, 0, -7.2, 1.15],
    [9.8, 0, -7.2, 1.15],
    [-9.5, floor2Y, -7.3, 0.95],
    [9.5, floor2Y, -7.3, 0.95],
  ];
  indoorPositions.forEach(([ix, iy, iz, sc]) => {
    const plant = buildIndoorPlant(mats, sc);
    plant.position.set(ix, iy, iz);
    parent.add(plant);
  });

  return { floor1WarmLight, floor2WarmLight };
}

/**
 * Build complete multi-story modern luxury villa office shell, curved architecture,
 * sculpted sports car, reflection pool, curved palm landscaping, and dynamic dusk/day lighting.
 */
export function buildVillaHouse(scene: THREE.Scene, floor2Y: number): VillaHouseController {
  const root = new THREE.Group();
  const mats = createMaterialBank();

  const { carportLight, palmCrowns, waterRippleRing } = buildGroundCourtyardAndCarport(root, mats);
  const { roofGroup } = buildVillaStructureAndRoof(root, mats, floor2Y);
  const { floor1WarmLight, floor2WarmLight } = buildInteriorHomeDetails(root, mats, floor2Y);

  scene.add(root);

  const setTheme = (mode: 'light' | 'dark') => {
    const isLight = mode === 'light';
    mats.stucco.color.set(isLight ? '#eee9de' : '#d8d1c5');
    mats.charcoalTrim.color.set(isLight ? '#2a2d34' : '#252a34');
    mats.darkSlate.color.set(isLight ? '#2c3037' : '#1b1f26');
    mats.roofTile.color.set(isLight ? '#242934' : '#3a4254');
    mats.soffitWarm.color.set(isLight ? '#e2d8c7' : '#c4b8a2');
    mats.stairTread.color.set(isLight ? '#e4dfd4' : '#d2cbc0');
    mats.lawn.color.set(isLight ? '#345c34' : '#182b1b');
    mats.windowGlass.emissiveIntensity = isLight ? 0.14 : 0.4;
    mats.poolWater.emissiveIntensity = isLight ? 0.12 : 0.36;
    mats.courtyardTile.map = isLight ? mats.tileTexLight : mats.tileTexDark;
    mats.courtyardTile.needsUpdate = true;
    mats.floor1Wood.map = isLight ? mats.woodTexLight : mats.woodTexDark;
    mats.floor1Wood.needsUpdate = true;
    mats.floor2Wood.map = isLight ? mats.woodTexLight : mats.woodTexDark;
    mats.floor2Wood.needsUpdate = true;
    mats.ledWarm.emissiveIntensity = isLight ? 1.5 : 2.9;
    mats.sconceGlow.emissiveIntensity = isLight ? 1.6 : 3.0;
    carportLight.intensity = isLight ? 1.0 : 2.3;
    floor1WarmLight.intensity = isLight ? 1.2 : 2.4;
    floor2WarmLight.intensity = isLight ? 1.0 : 2.1;
  };

  const setRoofVisible = (visible: boolean) => {
    roofGroup.visible = visible;
  };

  const update = (timeSec: number) => {
    // Subtle tropical breeze on palm fronds
    palmCrowns.forEach((crown, idx) => {
      crown.rotation.z = Math.sin(timeSec * 0.9 + idx * 1.4) * 0.035;
      crown.rotation.x = Math.cos(timeSec * 0.7 + idx) * 0.025;
    });

    // Gentle reflection pool ripple pulse
    const ripplePhase = (timeSec * 0.45) % 1;
    const rippleScale = 1 + ripplePhase * 2.2;
    waterRippleRing.scale.set(rippleScale, rippleScale, 1);
    (waterRippleRing.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.42 * (1 - ripplePhase));
  };

  const dispose = () => {
    mats.tileTexLight.dispose();
    mats.tileTexDark.dispose();
    mats.woodTexLight.dispose();
    mats.woodTexDark.dispose();
    mats.plaqueTex.dispose();
  };

  return { root, roofGroup, setTheme, setRoofVisible, update, dispose };
}
