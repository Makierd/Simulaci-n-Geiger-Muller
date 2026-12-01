import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { createNotebook } from "./cuaderno.js";

const $ = (selector) => document.querySelector(selector);

const host = $("#scene");
const modeElement = $("#mode");
const readoutElement = $("#readout");
const unitElement = $("#unit");
const sampleTypeSelect = $("#experimentSampleType");
const slotSelect = $("#experimentSlotSelect");
const insertButton = $("#insertSample");
const sampleStatus = $("#sampleStatus");
const runStatus = $("#runStatus");

const controlOverlay = $("#controlOverlay");
const closeControlsButton = $("#closeControls");
const experimenterOverlay = $("#experimenterOverlay");
const openExperimenterButton = $("#openExperimenter");
const closeExperimenterButton = $("#closeExperimenter");

const requiredElements = {
  scene: host,
  mode: modeElement,
  readout: readoutElement,
  unit: unitElement,
  sampleType: sampleTypeSelect,
  slotSelect,
  insertSample: insertButton,
  sampleStatus,
  runStatus,
  controlOverlay,
  closeControls: closeControlsButton,
  experimenterOverlay,
  openExperimenter: openExperimenterButton,
  closeExperimenter: closeExperimenterButton
};

const missingElements = Object.entries(requiredElements)
  .filter(([, element]) => !element)
  .map(([name]) => name);

if (missingElements.length > 0) {
  throw new Error(
    `Faltan elementos en index.html: ${missingElements.join(", ")}`
  );
}

// -----------------------------------------------------------------------------
// Fuentes didácticas: se modela solo la radiación indicada para cada muestra.
// Son fuentes ideales para la simulación, no una descripción completa de sus
// emisiones o de la geometría de una fuente de laboratorio real.
// -----------------------------------------------------------------------------

const SECONDS_PER_YEAR = 365.25 * 24 * 60 * 60;

// -----------------------------------------------------------------------------
// CALIBRACIÓN CON TU EXPERIMENTO FÍSICO  <-- EDITA AQUÍ
// Pon las condiciones en las que mediste tus cuentas reales.
// -----------------------------------------------------------------------------
const calibration = {
  counts: [65, 70, 80],     // lecturas reales (cuentas totales, con fondo)
  timeSeconds: 30,          // tiempo usado en el laboratorio
  shelf: 2,                 // SUPUESTO: estante usado (1 = el más cercano al tubo)
  sourceKey: "Cs137_2015"   // pastilla usada
};

// Años transcurridos desde la fecha impresa en la pastilla hasta hoy.
const yearsSince = (year, month) =>
  (Date.now() - new Date(year, month - 1, 15).getTime()) /
  (365.25 * 24 * 60 * 60 * 1000);

// Pastillas Spectrum Techniques: 0.25 µCi (9250 Bq) en la fecha de la etiqueta.
function cesiumPellet(label, year, month) {
  return {
    name: `Cesio-137 (${label})`,
    shortName: "Cs",
    radiation: "Beta / Gamma (β/γ)",
    activityBq: 9250,
    halfLifeSeconds: 30.1 * SECONDS_PER_YEAR,
    ageAtStartSeconds: yearsSince(year, month) * SECONDS_PER_YEAR,
    yields: { alpha: 0, beta: 0.95, gamma: 0.85 },
    color: "#8b70b5"
  };
}

const sources = {
  Am241: {
    name: "Americio-241",
    shortName: "Am",
    radiation: "Alfa (α)",
    activityBq: 37000,
    halfLifeSeconds: 432.2 * SECONDS_PER_YEAR,
    yields: { alpha: 1, beta: 0, gamma: 0 },
    color: "#d89026"
  },
  Sr90: {
    name: "Estroncio-90",
    shortName: "Sr",
    radiation: "Beta (β)",
    activityBq: 3700,
    halfLifeSeconds: 28.8 * SECONDS_PER_YEAR,
    yields: { alpha: 0, beta: 1, gamma: 0 },
    color: "#568eb0"
  },
  Cs137_2015: cesiumPellet("Mar 2015", 2015, 3),
  Cs137_2013: cesiumPellet("Jun 2013", 2013, 6)
};

// El HTML original puede tener solo A/B. Lo configuramos desde aquí.
sampleTypeSelect.replaceChildren();

const sourcePlaceholder = document.createElement("option");
sourcePlaceholder.value = "";
sourcePlaceholder.textContent = "Selecciona una fuente";
sampleTypeSelect.append(sourcePlaceholder);

for (const [key, source] of Object.entries(sources)) {
  const option = document.createElement("option");
  option.value = key;
  option.textContent = `${source.name} · ${source.radiation}` +
    (key.startsWith("Cs137") ? "" : " · EXTRA, NO CALIBRADA");
  sampleTypeSelect.append(option);
}

// Indicador de alimentación.
let powerStatusElement = $("#powerStatus");

if (!powerStatusElement) {
  powerStatusElement = document.createElement("span");
  powerStatusElement.id = "powerStatus";
  powerStatusElement.className = "power-status";
  powerStatusElement.textContent =
    "Alimentación desconectada · pulsa el enchufe";
  $(".topbar")?.append(powerStatusElement);
}

// -----------------------------------------------------------------------------
// Configuración física didáctica del tubo
// -----------------------------------------------------------------------------

const tube = {
  voltageStart: 850,
  voltageRecommended: 900,
  voltageMaximum: 1000,
  deadTimeSeconds: 150e-6,
  plateauSlopePer100V: 0.10,
  effectiveAreaM2: 0.0008,
  backgroundCps: 0.3,
  alphaEfficiency: 0.8,
  betaEfficiency: 0.5,
  gammaEfficiency: 0.015,
  alphaRangeM: 0.04,
  betaRangeM: 2,
  gammaSensitivityCpsPerMrPerHour: 40,
  responseTimeSeconds: 2,
  // Conversión aproximada de mR/h a µSv/h para radiación gamma.
  microSvPerMrPerHour: 8.76
};

// Estante 1 = el de ARRIBA, a 2 cm del tubo; cada estante hacia abajo suma 1 cm
// (convención del manual de laboratorio de Spectrum Techniques).
const distanceForSampleLevel = (levelIndex) => (levelIndex + 2) * 0.01;

// -----------------------------------------------------------------------------
// Escena, habitación y cámara
// -----------------------------------------------------------------------------

const scene = new THREE.Scene();
scene.background = new THREE.Color("#b5b7b2");

const camera = new THREE.PerspectiveCamera(
  36,
  host.clientWidth / host.clientHeight,
  0.1,
  100
);
camera.position.set(5.2, 4.2, 8.5);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(host.clientWidth, host.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
host.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.target.set(0, 1.2, 0);
controls.minDistance = 5;
controls.maxDistance = 10.5;
controls.minPolarAngle = 0.08;
controls.maxPolarAngle = Math.PI * 0.48;

scene.add(new THREE.HemisphereLight("#ffffff", "#727572", 2.1));

const keyLight = new THREE.DirectionalLight("#fffdf4", 3);
keyLight.position.set(-4, 8, 6);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1536, 1536);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight("#dce8ee", 0.8);
fillLight.position.set(5, 4, -4);
scene.add(fillLight);

// -----------------------------------------------------------------------------
// Materiales y utilidades 3D
// -----------------------------------------------------------------------------

const material = {
  table: new THREE.MeshStandardMaterial({ color: "#e5e3dc", roughness: 0.85 }),
  body: new THREE.MeshStandardMaterial({ color: "#d8d8d0", roughness: 0.58 }),
  bodyShade: new THREE.MeshStandardMaterial({ color: "#c5c6bd", roughness: 0.68 }),
  teal: new THREE.MeshStandardMaterial({ color: "#73bdb3", roughness: 0.48 }),
  dark: new THREE.MeshStandardMaterial({ color: "#1b2020", roughness: 0.46 }),
  button: new THREE.MeshStandardMaterial({ color: "#202323", roughness: 0.42 }),
  metal: new THREE.MeshStandardMaterial({
    color: "#9da5a2",
    metalness: 0.55,
    roughness: 0.3
  }),
  cable: new THREE.MeshStandardMaterial({ color: "#111314", roughness: 0.82 }),
  sample: new THREE.MeshStandardMaterial({ color: "#d89026", roughness: 0.48 }),
  tray: new THREE.MeshStandardMaterial({ color: "#a7aaa4", roughness: 0.75 }),
  chalkboard: new THREE.MeshStandardMaterial({ color: "#25473e", roughness: 0.95 }),
  wall: new THREE.MeshStandardMaterial({ color: "#d8d2c3", roughness: 0.95 }),
  floor: new THREE.MeshStandardMaterial({ color: "#aaa99f", roughness: 0.92 }),
  windowGlass: new THREE.MeshStandardMaterial({
    color: "#a9c5c6",
    roughness: 0.3,
    metalness: 0.05
  }),
  trim: new THREE.MeshStandardMaterial({ color: "#eee9dc", roughness: 0.7 })
};

function addMesh(parent, geometry, mat, position, options = {}) {
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  if (options.rotation) {
    mesh.rotation.set(...options.rotation);
  }

  if (options.action) {
    mesh.userData.action = options.action;
  }

  parent.add(mesh);
  return mesh;
}

function makeText(text, width, height, color = "#3e7770", fontSize = 34) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;

  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = color;
  context.font = `700 ${fontSize}px Arial`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, 256, 64);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  return new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false
    })
  );
}

// -----------------------------------------------------------------------------
// Panel de lectura física en la esquina de la escena
// -----------------------------------------------------------------------------

host.style.position ||= "relative";

const physicsPanel = document.createElement("aside");
physicsPanel.setAttribute("aria-label", "Lecturas y datos del tubo");
physicsPanel.style.cssText = [
  "position:absolute",
  "top:12px",
  "right:12px",
  "z-index:2",
  "width:min(270px, calc(100% - 24px))",
  "padding:12px 14px",
  "border:1px solid rgba(75,111,103,.35)",
  "border-radius:10px",
  "background:rgba(248,248,242,.94)",
  "color:#293a36",
  "font:12px/1.45 Arial,sans-serif",
  "box-shadow:0 6px 20px rgba(0,0,0,.12)",
  "pointer-events:none"
].join(";");

physicsPanel.innerHTML = `
  <strong style="display:block;margin-bottom:6px;color:#24534c">
    TUBO GM · SIMULACIÓN
  </strong>
  <div>Gas: Ne/Ar + halógeno</div>
  <div>Ventana: mica · 1.8–2.2 mg/cm²</div>
  <div>Voltaje actual: <b id="physicsVoltage">80 V</b></div>
  <div>Distancia fuente–tubo: <b id="physicsDistance">2 cm</b></div>
  <div style="margin-top:7px">CPS: <b id="physicsCps">0.00</b></div>
  <div>CPM: <b id="physicsCpm">0.0</b></div>
  <div>Dosis gamma estimada: <b id="physicsDose">—</b></div>
  <div id="physicsWarning" style="margin-top:7px;color:#9a4935;font-weight:700"></div>
  <div style="margin-top:7px;color:#69736f;font-size:10px">
    Modelo didáctico; dosis solo orientativa para Cs-137.
  </div>
`;

host.append(physicsPanel);

const physicsVoltageElement = $("#physicsVoltage");
const physicsDistanceElement = $("#physicsDistance");
const physicsCpsElement = $("#physicsCps");
const physicsCpmElement = $("#physicsCpm");
const physicsDoseElement = $("#physicsDose");
const physicsWarningElement = $("#physicsWarning");

// -----------------------------------------------------------------------------
// Habitación 3D
// -----------------------------------------------------------------------------

const room = new THREE.Group();
scene.add(room);

addMesh(
  room,
  new THREE.BoxGeometry(24, 0.18, 22),
  material.floor,
  [0, -1.43, -1.5]
);
addMesh(
  room,
  new THREE.BoxGeometry(24, 8.2, 0.2),
  material.wall,
  [0, 2.65, -9.5]
);
addMesh(
  room,
  new THREE.BoxGeometry(0.2, 8.2, 18.5),
  material.wall,
  [-12, 2.65, 0]
);
addMesh(
  room,
  new THREE.BoxGeometry(0.2, 8.2, 18.5),
  material.wall,
  [12, 2.65, 0]
);
addMesh(
  room,
  new THREE.BoxGeometry(23.8, 0.22, 0.12),
  material.bodyShade,
  [0, -1.27, -9.34]
);

// Pizarrón y marco.
addMesh(
  room,
  new RoundedBoxGeometry(5.8, 2.5, 0.12, 5, 0.05),
  material.bodyShade,
  [-2.25, 3.05, -9.34]
);
addMesh(
  room,
  new THREE.BoxGeometry(5.55, 2.26, 0.035),
  material.chalkboard,
  [-2.25, 3.05, -9.255]
);

const chalkMaterial = new THREE.MeshStandardMaterial({
  color: "#d8ddcf",
  roughness: 0.9
});

for (const [x, y, width] of [
  [-2.45, 3.52, 3.8],
  [-2.85, 3.08, 2.7],
  [-2.05, 2.64, 4.5]
]) {
  addMesh(
    room,
    new THREE.BoxGeometry(width, 0.035, 0.012),
    chalkMaterial,
    [x, y, -9.225]
  );
}

// Ventana con marco y cuatro paneles.
addMesh(
  room,
  new RoundedBoxGeometry(3.35, 3.35, 0.12, 4, 0.04),
  material.trim,
  [5.25, 3.05, -9.34]
);

for (const x of [4.52, 5.98]) {
  for (const y of [2.35, 3.75]) {
    addMesh(
      room,
      new THREE.BoxGeometry(1.34, 1.28, 0.035),
      material.windowGlass,
      [x, y, -9.255]
    );
  }
}

addMesh(
  room,
  new THREE.BoxGeometry(0.09, 2.78, 0.07),
  material.trim,
  [5.25, 3.05, -9.19]
);
addMesh(
  room,
  new THREE.BoxGeometry(2.95, 0.09, 0.07),
  material.trim,
  [5.25, 3.05, -9.19]
);

// -----------------------------------------------------------------------------
// Mesa
// -----------------------------------------------------------------------------

addMesh(
  scene,
  new RoundedBoxGeometry(8, 0.16, 5, 5, 0.07),
  material.table,
  [0, 0.08, 0]
);

for (const x of [-3.4, 3.4]) {
  for (const z of [-2, 2]) {
    addMesh(
      scene,
      new THREE.BoxGeometry(0.16, 1.25, 0.16),
      material.bodyShade,
      [x, -0.62, z]
    );
  }
}

// -----------------------------------------------------------------------------
// Contador
// -----------------------------------------------------------------------------

const counter = new THREE.Group();
counter.position.set(-1.5, 0.16, 0.12);
scene.add(counter);

addMesh(
  counter,
  new RoundedBoxGeometry(3.35, 0.68, 1.9, 8, 0.1),
  material.body,
  [0, 0.39, 0]
);

const face = new THREE.Group();
face.position.set(0, 0.66, 0.86);
face.rotation.x = -0.25;
counter.add(face);

addMesh(
  face,
  new RoundedBoxGeometry(3.14, 0.92, 0.09, 6, 0.04),
  material.body,
  [0, 0, 0]
);
addMesh(
  face,
  new RoundedBoxGeometry(2.84, 0.53, 0.025, 5, 0.035),
  material.teal,
  [0, 0.22, 0.055]
);
addMesh(
  face,
  new RoundedBoxGeometry(1.63, 0.39, 0.035, 4, 0.02),
  material.dark,
  [-0.38, 0.22, 0.08]
);

// Pantalla roja 3D.
const instrumentDigits = document.createElement("canvas");
instrumentDigits.width = 512;
instrumentDigits.height = 160;

const instrumentContext = instrumentDigits.getContext("2d");
const instrumentTexture = new THREE.CanvasTexture(instrumentDigits);
instrumentTexture.colorSpace = THREE.SRGBColorSpace;

const instrumentDisplay = new THREE.Mesh(
  new THREE.PlaneGeometry(1.46, 0.34),
  new THREE.MeshBasicMaterial({
    map: instrumentTexture,
    transparent: true
  })
);
instrumentDisplay.position.set(-0.38, 0.22, 0.105);
face.add(instrumentDisplay);

const logo = makeText("SPECTECH", 0.92, 0.14, "#45877f", 34);
logo.position.set(-0.95, 0.44, 0.06);
face.add(logo);

const modelText = makeText("ST360 COUNTER", 0.95, 0.12, "#424a48", 26);
modelText.position.set(0.1, 0.44, 0.06);
face.add(modelText);

// Botones físicos del instrumento.
const buttonSpecs = [
  { action: "count", label: "COUNT", x: -1.18 },
  { action: "stop", label: "STOP", x: -0.72 },
  { action: "reset", label: "RESET", x: -0.26 },
  { action: "display", label: "DISPLAY SELECT", x: 0.48 },
  { action: "down", label: "DOWN", x: 0.96 },
  { action: "up", label: "UP", x: 1.43 }
];

for (const spec of buttonSpecs) {
  addMesh(
    face,
    new THREE.CylinderGeometry(0.085, 0.085, 0.07, 24),
    material.button,
    [spec.x, -0.19, 0.105],
    { rotation: [Math.PI / 2, 0, 0] }
  );

  const label = makeText(
    spec.label,
    spec.action === "display" ? 0.48 : 0.34,
    0.1,
    "#3b4744",
    24
  );
  label.position.set(spec.x, -0.34, 0.065);
  face.add(label);
}

function createIndicator(x) {
  const ledMaterial = new THREE.MeshStandardMaterial({
    color: "#410810",
    emissive: "#ff102b",
    emissiveIntensity: 0.08,
    roughness: 0.25
  });

  addMesh(
    face,
    new THREE.SphereGeometry(0.055, 20, 16),
    ledMaterial,
    [x, -0.075, 0.14]
  );

  const glow = new THREE.PointLight("#ff1735", 0, 0.55, 2);
  glow.position.set(x, -0.075, 0.23);
  face.add(glow);

  return { material: ledMaterial, glow };
}

const countIndicator = createIndicator(-1.18);
const stopIndicator = createIndicator(-0.72);

function setIndicator(indicator, on) {
  indicator.material.emissiveIntensity = on ? 3 : 0.08;
  indicator.material.color.set(on ? "#ff1a35" : "#410810");
  indicator.glow.intensity = on ? 0.8 : 0;
}

// Conectores traseros de señal y alimentación.
addMesh(
  counter,
  new THREE.CylinderGeometry(0.095, 0.095, 0.06, 24),
  material.metal,
  [0.9, 0.48, -0.98],
  { rotation: [Math.PI / 2, 0, 0] }
);
addMesh(
  counter,
  new THREE.CylinderGeometry(0.055, 0.055, 0.065, 24),
  material.dark,
  [0.9, 0.48, -1.02],
  { rotation: [Math.PI / 2, 0, 0] }
);
addMesh(
  counter,
  new RoundedBoxGeometry(0.34, 0.23, 0.06, 3, 0.025),
  material.dark,
  [1.18, 0.48, -0.98]
);
addMesh(
  counter,
  new RoundedBoxGeometry(0.24, 0.13, 0.025, 3, 0.015),
  material.metal,
  [1.18, 0.48, -1.02]
);

// -----------------------------------------------------------------------------
// Caja portamuestras
// -----------------------------------------------------------------------------

const rack = new THREE.Group();
rack.position.set(1.72, 0.16, 0.05);
scene.add(rack);

const rackWidth = 1.28;
const rackDepth = 0.92;
const rackHeight = 1.28;
const rackWall = 0.09;

addMesh(
  rack,
  new RoundedBoxGeometry(1.55, 0.14, 1.2, 5, 0.06),
  material.body,
  [0, 0.07, 0]
);
addMesh(
  rack,
  new THREE.BoxGeometry(rackWidth, rackHeight, rackWall),
  material.body,
  [0, 0.78, -rackDepth / 2]
);

for (const x of [-rackWidth / 2, rackWidth / 2]) {
  addMesh(
    rack,
    new THREE.BoxGeometry(rackWall, rackHeight, rackDepth),
    material.body,
    [x, 0.78, 0]
  );
}

const slotHeights = [];

for (let index = 0; index < 10; index++) {
  const y = 0.23 + index * 0.105;
  // unshift: el índice 0 (estante 1) queda arriba, junto a la sonda.
  slotHeights.unshift(y);

  const guideX = [
    -rackWidth / 2 + rackWall + 0.035,
    rackWidth / 2 - rackWall - 0.035
  ];

  for (const x of guideX) {
    addMesh(
      rack,
      new THREE.BoxGeometry(0.07, 0.018, 0.68),
      material.bodyShade,
      [x, y, 0.08]
    );
  }
}

addMesh(
  rack,
  new RoundedBoxGeometry(1.58, 0.14, 1.18, 5, 0.05),
  material.body,
  [0, 1.48, 0]
);
addMesh(
  rack,
  new THREE.CylinderGeometry(0.29, 0.29, 0.12, 32),
  material.bodyShade,
  [0, 1.6, -0.05]
);

// -----------------------------------------------------------------------------
// Sonda
// -----------------------------------------------------------------------------

const probe = new THREE.Group();
probe.position.set(1.72, 0.16, 0);
scene.add(probe);

addMesh(
  probe,
  new THREE.CylinderGeometry(0.235, 0.235, 0.98, 40),
  material.body,
  [0, 2.12, -0.05]
);
addMesh(
  probe,
  new THREE.CylinderGeometry(0.25, 0.25, 0.13, 32),
  material.dark,
  [0, 2.64, -0.05]
);
addMesh(
  probe,
  new THREE.CylinderGeometry(0.13, 0.13, 0.13, 24),
  material.metal,
  [0, 2.77, -0.05]
);
addMesh(
  probe,
  new THREE.CylinderGeometry(0.105, 0.105, 0.16, 24),
  material.dark,
  [0, 2.91, -0.05]
);
addMesh(
  probe,
  new THREE.CylinderGeometry(0.09, 0.09, 0.12, 20),
  material.metal,
  [0.22, 1.78, -0.05],
  { rotation: [0, 0, Math.PI / 2] }
);

// -----------------------------------------------------------------------------
// Portaobstáculos
// -----------------------------------------------------------------------------

const obstacleOptions = [
  { material: "Plomo", thickness: "0.250 in", color: "#71777a" },
  { material: "Plomo", thickness: "0.125 in", color: "#82888a" },
  { material: "Plomo", thickness: "0.064 in", color: "#969b9c" },
  { material: "Aluminio", thickness: "0.125 in", color: "#b9c1c1" },
  { material: "Aluminio", thickness: "0.063 in", color: "#c5cccc" },
  { material: "Aluminio", thickness: "0.025 in", color: "#d0d5d4" },
  { material: "Plástico", thickness: "0.040 in", color: "#d0a54b" },
  { material: "Plástico", thickness: "0.030 in", color: "#dfbd74" },
  { material: "Poliéster", thickness: "8 mil", color: "#7297a1" },
  { material: "Aluminio foil", thickness: "1 mil", color: "#d8d8d3" }
];

const obstacleStorage = new THREE.Group();
obstacleStorage.position.set(3.25, 0.16, 0.12);
scene.add(obstacleStorage);

const obstacleCaseMaterial = new THREE.MeshStandardMaterial({
  color: "#b8aa91",
  roughness: 0.78
});
const obstacleRailMaterial = new THREE.MeshStandardMaterial({
  color: "#a6aaa6",
  metalness: 0.35,
  roughness: 0.48
});

const obstacleCaseWidth = 1.3;
const obstacleCaseDepth = 1.05;
const obstacleCaseHeight = 1.5;

addMesh(
  obstacleStorage,
  new RoundedBoxGeometry(obstacleCaseWidth, 0.12, obstacleCaseDepth, 4, 0.035),
  obstacleCaseMaterial,
  [0, 0.06, 0]
);
addMesh(
  obstacleStorage,
  new RoundedBoxGeometry(obstacleCaseWidth, 0.12, obstacleCaseDepth, 4, 0.035),
  obstacleCaseMaterial,
  [0, 1.52, 0]
);

for (const x of [
  -obstacleCaseWidth / 2 + 0.045,
  obstacleCaseWidth / 2 - 0.045
]) {
  addMesh(
    obstacleStorage,
    new THREE.BoxGeometry(0.09, obstacleCaseHeight, obstacleCaseDepth),
    obstacleCaseMaterial,
    [x, 0.78, 0]
  );
}

// Láminas de reserva visibles en las ranuras.
for (let index = 0; index < obstacleOptions.length; index++) {
  const option = obstacleOptions[index];
  const y = 0.18 + index * 0.125;

  for (const x of [-0.53, 0.53]) {
    addMesh(
      obstacleStorage,
      new THREE.BoxGeometry(0.12, 0.022, 0.78),
      obstacleRailMaterial,
      [x, y, 0]
    );
  }

  const storedPlateMaterial = new THREE.MeshStandardMaterial({
    color: option.color,
    metalness: option.material.includes("Aluminio") ? 0.42 : 0.12,
    roughness: 0.5
  });

  addMesh(
    obstacleStorage,
    new THREE.BoxGeometry(0.86, 0.032, 0.7),
    storedPlateMaterial,
    [0, y + 0.022, 0]
  );
}

// Obstáculo de medición insertable. Su nivel no depende del de la fuente.
const measurementObstacle = new THREE.Group();
rack.add(measurementObstacle);
measurementObstacle.visible = false;

const measurementObstacleMaterial = new THREE.MeshStandardMaterial({
  color: obstacleOptions[0].color,
  metalness: 0.3,
  roughness: 0.48,
  side: THREE.DoubleSide
});

addMesh(
  measurementObstacle,
  new THREE.BoxGeometry(1.02, 0.035, 0.68),
  measurementObstacleMaterial,
  [0, 0, 0]
);

const measurementObstacleLabel = makeText(
  "Plomo · 0.250 in",
  0.78,
  0.08,
  "#263331",
  22
);
measurementObstacleLabel.rotation.x = -Math.PI / 2;
measurementObstacle.add(measurementObstacleLabel);

// -----------------------------------------------------------------------------
// Panel de experimentador: muestra y obstáculo
// -----------------------------------------------------------------------------

const obstacleControls = document.createElement("section");
obstacleControls.className = "obstacle-controls";
obstacleControls.style.cssText =
  "margin-top:16px;padding-top:12px;border-top:1px solid #b8c5c0;";

const obstacleTitle = document.createElement("h3");
obstacleTitle.textContent = "Portaobstáculos";
obstacleTitle.style.cssText = "margin:0 0 8px;font-size:13px;";

function styleLabel(label, extra = "") {
  label.style.cssText =
    "display:block;color:#50605c;font-size:11px;font-weight:bold;" + extra;
}

function styleSelect(select) {
  select.style.cssText =
    "display:block;width:100%;height:36px;margin-top:5px;padding:0 8px;" +
    "border:1px solid #a9b5b0;border-radius:5px;background:white;";
}

const obstacleMaterialLabel = document.createElement("label");
obstacleMaterialLabel.textContent = "Material y espesor";
styleLabel(obstacleMaterialLabel);

const obstacleSelect = document.createElement("select");
obstacleSelect.id = "obstacleSelect";
styleSelect(obstacleSelect);

obstacleOptions.forEach((option, index) => {
  const item = document.createElement("option");
  item.value = String(index);
  item.textContent = `${option.material} · ${option.thickness}`;
  obstacleSelect.prepend(item); // mismo orden que la caja (de arriba abajo)
});

obstacleSelect.selectedIndex = 0; // queda elegida la primera de arriba

const obstacleLevelLabel = document.createElement("label");
obstacleLevelLabel.textContent = "Estante del obstáculo";
styleLabel(obstacleLevelLabel, "margin-top:10px;");

const obstacleLevelSelect = document.createElement("select");
obstacleLevelSelect.id = "obstacleLevelSelect";
styleSelect(obstacleLevelSelect);

for (let index = 0; index < slotHeights.length; index++) {
  const option = document.createElement("option");
  option.value = String(index);
  option.textContent = `Estante ${index + 1}`;
  obstacleLevelSelect.append(option);
}

const obstacleButton = document.createElement("button");
obstacleButton.id = "toggleObstacle";
obstacleButton.type = "button";
obstacleButton.textContent = "INSERTAR OBSTÁCULO";
obstacleButton.style.cssText =
  "width:100%;min-height:42px;margin-top:10px;border:1px solid #529e94;" +
  "border-radius:6px;background:#d7e0dc;color:#344541;font-weight:800;" +
  "cursor:pointer;";

const obstacleStatus = document.createElement("p");
obstacleStatus.id = "obstacleStatus";
obstacleStatus.setAttribute("role", "status");
obstacleStatus.style.cssText =
  "margin:8px 0 0;color:#53625e;font-size:11px;line-height:1.4;";
obstacleStatus.textContent = "No hay obstáculo en la zona de medición.";

obstacleMaterialLabel.append(obstacleSelect);
obstacleControls.append(
  obstacleTitle,
  obstacleMaterialLabel,
  obstacleLevelLabel,
  obstacleLevelSelect,
  obstacleButton,
  obstacleStatus
);

const experimenterDialog =
  experimenterOverlay.querySelector(".experimenter-dialog") ||
  experimenterOverlay;
experimenterDialog.append(obstacleControls);

// Reemplazo del tubo: solo con el equipo desconectado o a 0 V.
const replaceTubeButton = document.createElement("button");
replaceTubeButton.type = "button";
replaceTubeButton.id = "replaceTube";
replaceTubeButton.textContent = "CAMBIAR TUBO GM";
replaceTubeButton.style.cssText = obstacleButton.style.cssText;
obstacleControls.append(replaceTubeButton);

replaceTubeButton.addEventListener("click", () => {
  if (state.powered && state.voltage > 0) {
    state.statusMessage =
      "No cambies el tubo con alto voltaje: baja a 0 V o desconecta.";
  } else {
    state.tubeDamage = 0;
    state.statusMessage = "Tubo GM reemplazado.";
  }
  obstacleStatus.textContent = state.statusMessage;
  updateDisplay();
});

// -----------------------------------------------------------------------------
// Cable de señal de la sonda
// -----------------------------------------------------------------------------

counter.updateWorldMatrix(true, true);
probe.updateWorldMatrix(true, true);

const detectorCableStart = counter.localToWorld(
  new THREE.Vector3(0.9, 0.48, -1.03)
);
const detectorCableEnd = probe.localToWorld(
  new THREE.Vector3(0.22, 1.78, -0.05)
);

const detectorCableCurve = new THREE.CatmullRomCurve3([
  detectorCableStart,
  new THREE.Vector3(-0.62, 0.42, -1.08),
  new THREE.Vector3(-0.45, 0.19, -1.3),
  new THREE.Vector3(0.35, 0.19, -1.32),
  new THREE.Vector3(1.35, 0.19, -1.0),
  new THREE.Vector3(2.5, 0.19, -0.72),
  new THREE.Vector3(2.55, 0.4, -0.5),
  new THREE.Vector3(2.55, 1.45, -0.32),
  new THREE.Vector3(2.42, 1.78, -0.15),
  detectorCableEnd
]);

addMesh(
  scene,
  new THREE.TubeGeometry(detectorCableCurve, 120, 0.028, 10, false),
  material.cable,
  [0, 0, 0]
);

// -----------------------------------------------------------------------------
// Tomacorriente y cable de alimentación
// -----------------------------------------------------------------------------

const outlet = new THREE.Group();
outlet.position.set(4.5, 1.1, -9.34);
scene.add(outlet);

addMesh(
  outlet,
  new RoundedBoxGeometry(0.72, 1.02, 0.12, 5, 0.04),
  material.trim,
  [0, 0, 0]
);

for (const x of [-0.105, 0.105]) {
  addMesh(
    outlet,
    new RoundedBoxGeometry(0.04, 0.16, 0.025, 2, 0.01),
    material.dark,
    [x, 0.12, 0.075]
  );
}

addMesh(
  outlet,
  new THREE.CircleGeometry(0.04, 20),
  material.dark,
  [0, -0.18, 0.078]
);

const outletLabel = makeText("AC POWER", 0.52, 0.09, "#59615d", 22);
outletLabel.position.set(0, 0.37, 0.078);
outlet.add(outletLabel);

const powerPlug = new THREE.Group();
scene.add(powerPlug);

const plugMaterial = new THREE.MeshStandardMaterial({
  color: "#252a29",
  roughness: 0.55
});

addMesh(
  powerPlug,
  new RoundedBoxGeometry(0.3, 0.19, 0.23, 4, 0.045),
  plugMaterial,
  [0, 0, 0]
);

for (const x of [-0.075, 0.075]) {
  addMesh(
    powerPlug,
    new THREE.CylinderGeometry(0.018, 0.018, 0.14, 12),
    material.metal,
    [x, 0, -0.15],
    { rotation: [-Math.PI / 2, 0, 0] }
  );
}

const powerCordStartLocal = new THREE.Vector3(0, 0, 0.12);
const unpluggedPlugPosition = new THREE.Vector3(2.45, 0.27, -1.75);
const pluggedPlugPosition = new THREE.Vector3(4.5, 1.1, -9.18);
let powerCordMesh = null;

function updatePowerCord(connected) {
  counter.updateWorldMatrix(true, true);
  powerPlug.position.copy(
    connected ? pluggedPlugPosition : unpluggedPlugPosition
  );
  powerPlug.updateWorldMatrix(true, true);

  const start = counter.localToWorld(
    new THREE.Vector3(1.18, 0.48, -1.03)
  );
  const end = powerPlug.localToWorld(powerCordStartLocal.clone());

  const points = connected
    ? [
        start,
        new THREE.Vector3(-0.35, 0.36, -1.15),
        new THREE.Vector3(-0.15, 0.19, -1.55),
        new THREE.Vector3(0.75, 0.19, -2.0),
        new THREE.Vector3(1.8, 0.19, -2.6),
        new THREE.Vector3(3.2, 0.19, -3.4),
        new THREE.Vector3(4.1, 0.19, -4.8),
        new THREE.Vector3(4.45, 0.35, -6.2),
        new THREE.Vector3(4.5, 0.75, -8.0),
        end
      ]
    : [
        start,
        new THREE.Vector3(-0.35, 0.36, -1.15),
        new THREE.Vector3(-0.15, 0.19, -1.55),
        new THREE.Vector3(0.75, 0.19, -2.0),
        new THREE.Vector3(1.8, 0.19, -2.6),
        new THREE.Vector3(2.4, 0.2, -2.35),
        end
      ];

  if (powerCordMesh) {
    scene.remove(powerCordMesh);
    powerCordMesh.geometry.dispose();
  }

  powerCordMesh = new THREE.Mesh(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(points),
      120,
      0.035,
      10,
      false
    ),
    material.cable
  );
  powerCordMesh.castShadow = true;
  powerCordMesh.receiveShadow = true;
  scene.add(powerCordMesh);
}

updatePowerCord(false);

// -----------------------------------------------------------------------------
// Bandeja y fuente didáctica
// -----------------------------------------------------------------------------

const tray = new THREE.Group();
rack.add(tray);

addMesh(
  tray,
  new THREE.BoxGeometry(0.88, 0.025, 0.59),
  material.tray,
  [0, 0, 0.09]
);

const sampleObject = new THREE.Group();
tray.add(sampleObject);

const sampleDisc = addMesh(
  sampleObject,
  new THREE.CylinderGeometry(0.085, 0.085, 0.022, 32),
  material.sample,
  [0, 0.027, 0.08]
);

addMesh(
  sampleObject,
  new THREE.CylinderGeometry(0.062, 0.062, 0.004, 32),
  material.bodyShade,
  [0, 0.04, 0.08]
);

const sampleLabel = makeText("Am", 0.16, 0.09, "#4a3a18", 58);
sampleLabel.rotation.x = -Math.PI / 2;
sampleLabel.position.set(0, 0.043, 0.08);
sampleObject.add(sampleLabel);

sampleObject.visible = false;
tray.visible = false;

// -----------------------------------------------------------------------------
// Estado y lecturas físicas
// -----------------------------------------------------------------------------

const state = {
  modeIndex: 0,
  selectedLevel: 0,
  sampleType: "",
  inserted: false,

  obstacleIndex: 0,
  obstacleLevel: 0,
  obstacleInserted: false,

  powered: false,
  running: false,
  elapsed: 0,
  timePreset: calibration.timeSeconds,
  showPreset: false,

  // 80 V es el punto inicial didáctico: está por debajo del arranque del tubo.
  voltage: 80,

  alarmPoint: 0,
  totalCounts: 0,
  instantaneousCps: 0,
  smoothedCpm: 0,
  sourceAgeSeconds: 0,
  tubeDamage: 0, // 0 = tubo sano, 1 = tubo destruido
  cableConnected: true,
  statusMessage: "Contador apagado: conecta el enchufe."
};

const modes = [
  { name: "COUNTS", unit: "cuentas acumuladas" },
  { name: "TIME", unit: "segundos" },
  { name: "RATE", unit: "CPS" },
  { name: "HIGH VOLTAGE", unit: "V" },
  { name: "ALARM POINT", unit: "cuentas" }
];

function voltageIsOperational() {
  return (
    state.voltage >= tube.voltageStart &&
    state.voltage <= tube.voltageMaximum
  );
}

function getVoltageResponse() {
  if (!voltageIsOperational()) return 0;

  // Pendiente aproximada de meseta: 10 % por cada 100 V,
  // normalizada a 100 % en 900 V.
  const response =
    1 +
    ((state.voltage - tube.voltageRecommended) / 100) *
      tube.plateauSlopePer100V;

  return Math.max(0, response);
}

function getSourceDistanceMeters() {
  return distanceForSampleLevel(state.selectedLevel);
}

function parseThicknessMeters(thickness) {
  const value = Number.parseFloat(thickness);

  if (!Number.isFinite(value)) return 0;

  if (thickness.includes("mil")) {
    // 1 mil = 0.001 pulgadas.
    return value * 0.001 * 0.0254;
  }

  if (thickness.includes("in")) {
    return value * 0.0254;
  }

  return 0;
}

function obstacleIsBetweenSourceAndTube() {
  if (!state.obstacleInserted || !state.inserted) return false;

  // El detector está por encima de todos los niveles. Una placa bloquea
  // el trayecto vertical si está al mismo nivel de la fuente o por encima.
  return state.obstacleLevel <= state.selectedLevel;
}

function getObstacleTransmission(radiation) {
  if (!obstacleIsBetweenSourceAndTube()) return 1;

  const option = obstacleOptions[state.obstacleIndex];
  const thicknessM = parseThicknessMeters(option.thickness);
  const name = option.material.toLowerCase();

  if (radiation === "alpha") {
    // Simplificación didáctica: cualquier lámina sólida bloquea alfa.
    return 0;
  }

  if (radiation === "beta") {
    // Aproximación por umbral de espesor basada en la descripción didáctica:
    // Al: alrededor de 3 mm; plástico/acrílico: alrededor de 5 mm.
    if (name.includes("plomo")) return 0;

    const stoppingThickness = name.includes("aluminio")
      ? 0.003
      : 0.005;

    return THREE.MathUtils.clamp(
      1 - thicknessM / stoppingThickness,
      0,
      1
    );
  }

  // Coeficientes aproximados en m^-1 para una comparación didáctica
  // alrededor de la energía gamma del Cs-137. Plomo usa el valor aportado.
  let attenuationCoefficient = 8.5;

  if (name.includes("plomo")) {
    attenuationCoefficient = 110;
  } else if (name.includes("aluminio")) {
    attenuationCoefficient = 20;
  }

  return Math.exp(-attenuationCoefficient * thicknessM);
}

function getCurrentActivity(source) {
  const decayConstant = Math.LN2 / source.halfLifeSeconds;

  return (
    source.activityBq *
    Math.exp(
      -decayConstant *
      ((source.ageAtStartSeconds || 0) + state.sourceAgeSeconds)
    )
  );
}

// Tasa teórica sin calibrar para una fuente a cierta distancia.
function getModelCps(source, distanceM, transmission) {
  // Fracción de la emisión que llega a la ventana circular del tubo
  // (ángulo sólido de un disco visto desde una fuente puntual en su eje).
  const windowRadiusM = Math.sqrt(tube.effectiveAreaM2 / Math.PI);
  const fraction =
    0.5 * (1 - distanceM / Math.hypot(distanceM, windowRadiusM));

  const alpha =
    source.yields.alpha * tube.alphaEfficiency *
    (distanceM < tube.alphaRangeM ? transmission("alpha") : 0);
  const beta =
    source.yields.beta * tube.betaEfficiency *
    Math.max(0, 1 - distanceM / tube.betaRangeM) *
    transmission("beta");
  const gamma =
    source.yields.gamma * tube.gammaEfficiency * transmission("gamma");

  return getCurrentActivity(source) * fraction * (alpha + beta + gamma);
}

// Factor que ajusta el modelo teórico a tus lecturas experimentales. Reúne todo
// lo que el modelo no calcula (ventana, autoabsorción, posición real, etc.).
const calibrationFactor = (() => {
  const meanCounts =
    calibration.counts.reduce((sum, n) => sum + n, 0) /
    calibration.counts.length;
  const measuredCps = meanCounts / calibration.timeSeconds;
  // Se deshace la corrección por tiempo muerto y se resta el fondo.
  const trueCps = measuredCps / (1 - measuredCps * tube.deadTimeSeconds);
  const netCps = Math.max(0, trueCps - tube.backgroundCps);

  return netCps / getModelCps(
    sources[calibration.sourceKey],
    distanceForSampleLevel(calibration.shelf - 1),
    () => 1
  );
})();

function getIsotopeCps() {
  if (!state.inserted || !state.sampleType) return 0;

  const source = sources[state.sampleType];
  if (!source) return 0;

  return calibrationFactor * getModelCps(
    source,
    getSourceDistanceMeters(),
    getObstacleTransmission
  );
}

function getRealCps() {
  if (!state.powered || !state.cableConnected || state.tubeDamage >= 1) {
    return 0;
  }
  if (state.voltage < tube.voltageStart) return 0;

  // Sobre el máximo, la respuesta de meseta ya no crece: lo que se añade son
  // pulsos falsos por descarga continua.
  const plateauVoltage = Math.min(state.voltage, tube.voltageMaximum);
  const response =
    1 +
    ((plateauVoltage - tube.voltageRecommended) / 100) *
      tube.plateauSlopePer100V;

  const dischargeCps = state.voltage > tube.voltageMaximum
    ? 20 * Math.exp((state.voltage - tube.voltageMaximum) / 40)
    : 0;

  // Un tubo ya dañado produce pulsos falsos incluso a voltaje correcto.
  const damageNoiseCps = 15 * state.tubeDamage;

  return (
    (tube.backgroundCps + getIsotopeCps()) * response +
    dischargeCps +
    damageNoiseCps
  );
}

// Daño acumulativo e irreversible por sobrevoltaje (modelo didáctico):
// a 1020 V tarda unos 100 s en destruirse; a 1200 V, unos 10 s.
function updateTubeDamage(seconds) {
  if (
    !state.powered ||
    state.voltage <= tube.voltageMaximum ||
    state.tubeDamage >= 1
  ) return;

  const excess = state.voltage - tube.voltageMaximum;
  state.tubeDamage = Math.min(1, state.tubeDamage + seconds * excess / 2000);

  state.statusMessage = state.tubeDamage >= 1
    ? "TUBO DESTRUIDO por sobrevoltaje: ya no detecta."
    : `¡PELIGRO! Descarga continua: daño del tubo ${Math.round(state.tubeDamage * 100)} %.`;

  updateDisplay();
}

function getEffectiveCps() {
  const realCps = getRealCps();

  // Aproximación no paralizable de tiempo muerto.
  return realCps / (1 + realCps * tube.deadTimeSeconds);
}

// Generador de Poisson: Knuth para tasas bajas y aproximación normal
// para mantener el cálculo eficiente a tasas altas.
function samplePoisson(lambda) {
  if (!Number.isFinite(lambda) || lambda <= 0) return 0;

  if (lambda > 30) {
    const u1 = Math.max(Number.EPSILON, Math.random());
    const u2 = Math.random();
    const normal =
      Math.sqrt(-2 * Math.log(u1)) *
      Math.cos(2 * Math.PI * u2);

    return Math.max(
      0,
      Math.round(lambda + Math.sqrt(lambda) * normal)
    );
  }

  const limit = Math.exp(-lambda);
  let product = 1;
  let count = 0;

  do {
    count++;
    product *= Math.random();
  } while (product > limit);

  return count - 1;
}

function getDoseEstimateMicroSvPerHour() {
  if (!state.inserted || !state.sampleType.startsWith("Cs137")) return null;

  // La sensibilidad de la ficha es para Cs-137.
  // Se convierte la tasa suavizada a una dosis ambiental aproximada.
  const cps = state.smoothedCpm / 60;
  const milliRoentgenPerHour =
    cps / tube.gammaSensitivityCpsPerMrPerHour;

  return milliRoentgenPerHour * tube.microSvPerMrPerHour;
}

function updatePhysicsPanel() {
  physicsVoltageElement.textContent = `${state.voltage} V`;
  physicsDistanceElement.textContent =
    `${(getSourceDistanceMeters() * 100).toFixed(0)} cm`;
  physicsCpsElement.textContent = (state.smoothedCpm / 60).toFixed(2);
  physicsCpmElement.textContent = state.smoothedCpm.toFixed(1);

  const dose = getDoseEstimateMicroSvPerHour();
  physicsDoseElement.textContent =
    dose === null ? "— (Cs-137)" : `${dose.toFixed(3)} µSv/h`;

  if (state.tubeDamage >= 1) {
    physicsWarningElement.textContent =
      "TUBO DESTRUIDO. Baja el voltaje a 0 V o desconecta, y cámbialo.";
  } else if (!state.powered) {
    physicsWarningElement.textContent = "Alimentación desconectada.";
  } else if (state.voltage < tube.voltageStart) {
    physicsWarningElement.textContent =
      "Sin detección: el tubo no alcanza su voltaje de arranque.";
  } else if (state.voltage > tube.voltageMaximum) {
    physicsWarningElement.textContent =
      `¡SOBREVOLTAJE! El tubo se está dañando (${Math.round(state.tubeDamage * 100)} %).`;
  } else if (state.tubeDamage > 0) {
    physicsWarningElement.textContent =
      `Tubo dañado (${Math.round(state.tubeDamage * 100)} %): lecturas no confiables.`;
  } else if (state.voltage === tube.voltageRecommended) {
    physicsWarningElement.textContent =
      "Tubo en su voltaje recomendado.";
  } else {
    physicsWarningElement.textContent = "";
  }
}

// -----------------------------------------------------------------------------
// Obstáculo: posición, atenuación y controles
// -----------------------------------------------------------------------------

function positionMeasurementObstacle() {
  const level = THREE.MathUtils.clamp(
    state.obstacleLevel,
    0,
    slotHeights.length - 1
  );

  measurementObstacle.position.set(
    0,
    slotHeights[level] + 0.062,
    0.08
  );
}

function updateObstacleLabel(option) {
  const replacement = makeText(
    `${option.material} · ${option.thickness}`,
    0.78,
    0.08,
    "#263331",
    22
  );

  const previousTexture = measurementObstacleLabel.material.map;
  measurementObstacleLabel.material.map = replacement.material.map;
  measurementObstacleLabel.material.needsUpdate = true;

  replacement.material.map = null;
  replacement.material.dispose();
  replacement.geometry.dispose();
  previousTexture?.dispose();

  measurementObstacleMaterial.color.set(option.color);
}

function updateObstacleStatus() {
  if (!state.obstacleInserted) {
    obstacleStatus.textContent =
      "No hay obstáculo en la zona de medición.";
    return;
  }

  const option = obstacleOptions[state.obstacleIndex];
  obstacleStatus.textContent =
    `${option.material} · ${option.thickness} · estante ${state.obstacleLevel + 1}.`;
}

function toggleObstacle() {
  if (state.obstacleInserted) {
    state.obstacleInserted = false;
    measurementObstacle.visible = false;
    obstacleButton.textContent = "INSERTAR OBSTÁCULO";
    updateObstacleStatus();
    return;
  }

  state.obstacleIndex = Number(obstacleSelect.value);
  state.obstacleLevel = Number(obstacleLevelSelect.value);

  updateObstacleLabel(obstacleOptions[state.obstacleIndex]);
  positionMeasurementObstacle();

  state.obstacleInserted = true;
  measurementObstacle.visible = true;
  obstacleButton.textContent = "RETIRAR OBSTÁCULO";
  updateObstacleStatus();
}

obstacleButton.addEventListener("click", toggleObstacle);

obstacleSelect.addEventListener("change", () => {
  state.obstacleIndex = Number(obstacleSelect.value);

  if (state.obstacleInserted) {
    updateObstacleLabel(obstacleOptions[state.obstacleIndex]);
    updateObstacleStatus();
  }
});

obstacleLevelSelect.addEventListener("change", () => {
  state.obstacleLevel = Number(obstacleLevelSelect.value);

  if (state.obstacleInserted) {
    positionMeasurementObstacle();
    updateObstacleStatus();
  }
});

// -----------------------------------------------------------------------------
// Estado de la fuente y actualización de pantalla
// -----------------------------------------------------------------------------

function updateSampleLabel(sourceKey) {
  const source = sources[sourceKey];
  if (!source) return;

  const canvas = sampleLabel.material.map.image;
  const context = canvas.getContext("2d");

  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#263331";
  context.font = "700 68px Arial";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(source.shortName, canvas.width / 2, canvas.height / 2, 460);

  sampleLabel.material.map.needsUpdate = true;
  material.sample.color.set(source.color);
}

function setSample() {
  if (state.inserted) {
    state.inserted = false;
    state.sampleType = "";
    sampleObject.visible = false;
    tray.visible = false;
    state.statusMessage = "Fuente retirada.";
    insertButton.textContent = insertLabel;
    updateDisplay();
    return;
  }

  const sourceKey = sampleTypeSelect.value;

  if (!sources[sourceKey]) {
    sampleStatus.textContent = "Selecciona una fuente radiactiva.";
    return;
  }

  state.selectedLevel = Number(slotSelect.value);
  state.sampleType = sourceKey;
  state.inserted = true;
  insertButton.textContent = "RETIRAR FUENTE";
  updateSampleLabel(sourceKey);
  moveTrayToSelectedLevel();
  tray.visible = true;
  sampleObject.visible = true;

  state.statusMessage =
    `${sources[sourceKey].name} colocada · ` +
    `${sources[sourceKey].radiation} idealizada.`;

  updateDisplay();
}

// Opciones de los diez niveles de la muestra.
for (let index = 1; index <= 10; index++) {
  const option = document.createElement("option");
  option.value = String(index - 1);
  option.textContent = `Estante ${index} · ${index + 1} cm`;
  slotSelect.append(option);
}

slotSelect.value = String(calibration.shelf - 1);
state.selectedLevel = calibration.shelf - 1;
const insertLabel = insertButton.textContent;
insertButton.addEventListener("click", setSample);

slotSelect.addEventListener("change", () => {
  state.selectedLevel = Number(slotSelect.value);

  if (state.inserted) {
    moveTrayToSelectedLevel();
  }

  updateDisplay();
});

// -----------------------------------------------------------------------------
// Modos de pantalla
// -----------------------------------------------------------------------------

function formatDigits(value) {
  return String(Math.floor(Math.max(0, value)))
    .padStart(6, "0")
    .slice(-6);
}

function getDisplayValue() {
  if (!state.powered) return "------";

  switch (modes[state.modeIndex].name) {
    case "COUNTS":
      return formatDigits(state.totalCounts);

    case "TIME":
      // Tiempo transcurrido; con UP/DOWN se muestra el preset.
      return formatDigits(state.showPreset ? state.timePreset : state.elapsed);

    case "RATE":
      return formatDigits(state.smoothedCpm / 60);

    case "HIGH VOLTAGE":
      return formatDigits(state.voltage);

    case "ALARM POINT":
      return formatDigits(state.alarmPoint);

    default:
      return "------";
  }
}

function updateDisplay() {
  const mode = modes[state.modeIndex];
  const value = getDisplayValue();

  modeElement.textContent = state.powered ? mode.name : "POWER OFF";
  readoutElement.textContent = value;

  if (!state.powered) {
    unitElement.textContent = "conecta el enchufe";
  } else if (mode.name === "TIME") {
    unitElement.textContent = state.showPreset
      ? "s · preset (0 = sin límite)"
      : `s transcurridos · preset ${state.timePreset} s`;
  } else {
    unitElement.textContent = mode.unit;
  }

  instrumentContext.clearRect(
    0,
    0,
    instrumentDigits.width,
    instrumentDigits.height
  );
  instrumentContext.fillStyle = state.powered ? "#ff4058" : "#56383a";
  instrumentContext.shadowColor = "#ff4058";
  instrumentContext.shadowBlur = state.powered ? 10 : 0;
  instrumentContext.font = "700 112px 'Courier New', monospace";
  instrumentContext.textAlign = "center";
  instrumentContext.textBaseline = "middle";
  instrumentContext.fillText(value, 256, 84);
  instrumentContext.shadowBlur = 0;
  instrumentTexture.needsUpdate = true;

  if (state.inserted && sources[state.sampleType]) {
    const source = sources[state.sampleType];
    sampleStatus.textContent =
      `${source.name} · ${source.radiation} · ` +
      `estante ${state.selectedLevel + 1} (${state.selectedLevel + 2} cm)`;
  } else {
    sampleStatus.textContent = "No hay fuente en la caja.";
  }

  runStatus.textContent = state.statusMessage;

  setIndicator(countIndicator, state.powered && state.running);
  setIndicator(stopIndicator, state.powered && !state.running);

  powerStatusElement.textContent = state.powered
    ? "Alimentación conectada · contador encendido"
    : "Alimentación desconectada · pulsa el enchufe";
  powerStatusElement.style.color = state.powered ? "#28714a" : "#a33a32";
  powerStatusElement.style.fontWeight = "700";

  updatePhysicsPanel();
}

// -----------------------------------------------------------------------------
// Muestra: bandeja y nivel independiente del obstáculo
// -----------------------------------------------------------------------------

function moveTrayToSelectedLevel() {
  tray.position.set(0, slotHeights[state.selectedLevel], 0);
}

// -----------------------------------------------------------------------------
// Acciones del contador
// -----------------------------------------------------------------------------

function performAction(action) {
  if (!state.powered) {
    state.statusMessage =
      "Contador apagado: conecta el enchufe a la toma de corriente.";
    updateDisplay();
    return;
  }

  switch (action) {
    case "count":
      if (state.running) return;

      // Tras completar el preset, COUNT empieza de cero.
      // Después de STOP, continúa la medición donde quedó.
      notebook.started(
        state.elapsed === 0 || state.elapsed >= state.timePreset
      );
      if (state.timePreset > 0 && state.elapsed >= state.timePreset) {
        state.elapsed = 0;
        state.totalCounts = 0;
        state.smoothedCpm = 0;
      }
      state.running = true;
      state.showPreset = false;
      if (state.voltage < tube.voltageStart) {
        reportError("Iniciaste un conteo sin el voltaje necesario en el tubo.");
      }

      if (state.voltage < tube.voltageStart) {
        state.statusMessage =
          "Midiendo, pero el tubo está por debajo del voltaje de arranque.";
      } else if (state.voltage > tube.voltageMaximum) {
        state.statusMessage =
          "Midiendo, pero el voltaje está fuera del rango operativo.";
      } else {
        state.statusMessage = state.inserted
          ? "Medición iniciada."
          : "Medición de fondo iniciada (sin fuente).";
      }
      break;

    case "stop":
      notebook.cancel();
      state.running = false;
      state.statusMessage = "Medición detenida.";
      break;

    case "reset":
      if (state.running) {
        state.statusMessage = "Pulsa STOP antes de RESET.";
        break;
      }
      notebook.discard();
      state.elapsed = 0;
      state.totalCounts = 0;
      state.instantaneousCps = 0;
      state.smoothedCpm = 0;
      state.showPreset = false;
      state.statusMessage = "Cuentas y tiempo en cero.";
      break;

    case "display":
      state.modeIndex = (state.modeIndex + 1) % modes.length;
      state.showPreset = false;
      break;

    case "up":
      adjustSelectedMode(1);
      break;

    case "down":
      adjustSelectedMode(-1);
      break;

    default:
      return;
  }

  updateDisplay();
}

function adjustSelectedMode(direction) {
  const modeName = modes[state.modeIndex].name;

  if (modeName === "TIME") {
    state.showPreset = true;
    state.timePreset = THREE.MathUtils.clamp(
      state.timePreset + direction,
      0,
      900000
    );
    state.statusMessage =
      `Tiempo preseleccionado: ${state.timePreset} segundos.`;
    return;
  }

  if (modeName === "ALARM POINT") {
    state.alarmPoint = THREE.MathUtils.clamp(
      state.alarmPoint + direction * 10,
      0,
      9999
    );
    state.statusMessage = `Punto de alarma: ${state.alarmPoint}.`;
    return;
  }

  if (modeName === "HIGH VOLTAGE") {
    state.voltage = THREE.MathUtils.clamp(
      state.voltage + direction * 20,
      0,
      1200
    );

    if (
      state.voltage > tube.voltageMaximum &&
      state.voltage - direction * 20 <= tube.voltageMaximum
    ) {
      reportError("Superaste el voltaje máximo del tubo (1000 V).");
    }

    if (state.voltage < tube.voltageStart) {
      state.statusMessage =
        `${state.voltage} V: el tubo aún no alcanza el voltaje de arranque.`;
    } else if (state.voltage > tube.voltageMaximum) {
      state.statusMessage =
        `${state.voltage} V: fuera del rango operativo especificado.`;
    } else if (state.voltage === tube.voltageRecommended) {
      state.statusMessage =
        `${state.voltage} V: voltaje recomendado del tubo.`;
    } else {
      state.statusMessage =
        `${state.voltage} V: dentro del rango operativo del tubo.`;
    }

    updateDisplay();
    return;
  }

  state.statusMessage =
    "Este modo es de lectura; UP/DOWN no modifica ese valor.";
}

// -----------------------------------------------------------------------------
// Errores de manipulación del estudiante
// -----------------------------------------------------------------------------

const errorSection = document.createElement("section");
errorSection.style.cssText =
  "margin-top:16px;padding-top:12px;border-top:1px solid #b8c5c0;font-size:11px;";
errorSection.innerHTML = `
  <h3 style="margin:0 0 8px;font-size:13px;">Tubo detector</h3>
  <button type="button" id="toggleCable">DESCONECTAR CABLE DEL TUBO</button>
  <button type="button" id="touchWindow">LIMPIAR VENTANA DEL TUBO CON EL DEDO</button>
  <h3 style="margin:12px 0 4px;font-size:13px;">Errores cometidos: <span id="errorCount">0</span></h3>
  <ol id="errorList" style="margin:0;padding-left:18px;max-height:110px;overflow:auto"></ol>`;
experimenterDialog.append(errorSection);

const cableButton = $("#toggleCable");
const windowButton = $("#touchWindow");
cableButton.style.cssText = obstacleButton.style.cssText;
windowButton.style.cssText = obstacleButton.style.cssText;

// Aviso emergente visible aunque los paneles estén cerrados.
const toast = document.createElement("div");
toast.setAttribute("role", "alert");
toast.hidden = true;
toast.style.cssText =
  "position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:100;" +
  "width:min(460px,calc(100% - 32px));padding:12px 16px;border-radius:8px;" +
  "background:#a33a32;color:white;font:700 13px/1.4 Arial;pointer-events:none;";
document.body.append(toast);
let toastTimer = null;

function reportError(text) {
  const item = document.createElement("li");
  item.textContent = `${new Date().toLocaleTimeString("es-PA")} · ${text}`;
  $("#errorList").prepend(item);
  $("#errorCount").textContent = $("#errorList").children.length;

  toast.textContent = `⚠ ${text}`;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 5000);
}

function highVoltageApplied() {
  return state.powered && state.voltage > 0;
}

cableButton.addEventListener("click", () => {
  if (highVoltageApplied()) {
    state.tubeDamage = Math.min(1, state.tubeDamage + 0.4);
    reportError(
      "Manipulaste el cable del tubo con alto voltaje: riesgo de descarga " +
      "eléctrica y tubo dañado. Primero baja a 0 V o apaga."
    );
  }
  state.cableConnected = !state.cableConnected;
  cableButton.textContent = state.cableConnected
    ? "DESCONECTAR CABLE DEL TUBO"
    : "CONECTAR CABLE DEL TUBO";
  state.statusMessage = state.cableConnected
    ? "Cable del tubo conectado."
    : "Cable del tubo desconectado.";
  updateDisplay();
});

windowButton.addEventListener("click", () => {
  if (state.tubeDamage >= 1) return;
  state.tubeDamage = 1;
  state.statusMessage = "Ventana de mica rota: el tubo ya no detecta.";
  reportError(
    "Tocaste la ventana de mica del tubo y se rompió. Nunca se toca; " +
    "hay que cambiar el tubo."
  );
  updateDisplay();
});

// Qué pasa al desconectar la alimentación.
function handlePowerLoss() {
  if (state.running) {
    reportError(
      "Desconectaste el equipo durante el conteo: se perdió la medición."
    );
  } else if (state.voltage > 0) {
    reportError("Apagaste el equipo sin bajar antes el alto voltaje a 0 V.");
  }
  if (state.inserted) {
    reportError("Apagaste el equipo y dejaste la fuente radiactiva sin guardar.");
  }

  // Sin energía se pierden las cuentas y hay que volver a ajustar el voltaje.
  state.running = false;
  state.voltage = 0;
  state.totalCounts = 0;
  state.elapsed = 0;
  state.instantaneousCps = 0;
  state.smoothedCpm = 0;
  state.timePreset = calibration.timeSeconds;
  notebook.discard();
}

// -----------------------------------------------------------------------------
// Cuaderno de datos
// -----------------------------------------------------------------------------

// Densidades aproximadas (g/cm³) para el espesor másico.
const densities = {
  "Plomo": 11.34, "Aluminio": 2.7, "Aluminio foil": 2.7,
  "Plástico": 1.2, "Poliéster": 1.39
};

const notebook = createNotebook({
  getConditions() {
    const option = obstacleIsBetweenSourceAndTube()
      ? obstacleOptions[state.obstacleIndex]
      : null;
    return {
      source: state.inserted ? sources[state.sampleType].name : "Sin fuente (fondo)",
      shelf: state.selectedLevel + 1,
      distance: state.selectedLevel + 2,
      voltage: state.voltage,
      obstacle: option ? `${option.material} · ${option.thickness}` : "Sin obstáculo",
      areal: option
        ? Number((parseThicknessMeters(option.thickness) * 100 *
            densities[option.material] * 1000).toFixed(1))
        : 0,
      time: state.timePreset,
      damage: state.tubeDamage * 100
    };
  },
  startRun: () => performAction("count"),
  stepVoltage(step) {
    const previous = state.voltage;
    state.voltage = THREE.MathUtils.clamp(previous + step, 0, 1200);
    if (previous <= tube.voltageMaximum && state.voltage > tube.voltageMaximum) {
      reportError("La serie automática superó el voltaje máximo del tubo.");
    }
  }
});

// Conecta los controles HTML ya existentes.
document.querySelectorAll("[data-action]").forEach((button) => {
  button.addEventListener("click", () => {
    performAction(button.dataset.action);
  });
});

// -----------------------------------------------------------------------------
// Resaltado y transiciones de cámara
// -----------------------------------------------------------------------------

function createHighlight(object, color) {
  const helper = new THREE.BoxHelper(object, color);
  helper.material = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: 1,
    depthTest: false
  });
  helper.visible = false;
  scene.add(helper);
  return helper;
}

const counterHighlight = createHighlight(counter, "#55fff0");
const rackHighlight = createHighlight(rack, "#ffd75e");
const obstacleHighlight = createHighlight(obstacleStorage, "#9bd5ff");

let savedCameraView = null;
let cameraTransition = null;
let activeOverlay = null;
let activeHighlight = null;

function startCameraTransition(position, target, onComplete) {
  cameraTransition = {
    fromPosition: camera.position.clone(),
    fromTarget: controls.target.clone(),
    toPosition: position.clone(),
    toTarget: target.clone(),
    startedAt: performance.now(),
    duration: 750,
    onComplete
  };

  controls.enabled = false;
}

function updateCameraTransition() {
  if (!cameraTransition) return;

  const transition = cameraTransition;
  const progress = Math.min(
    (performance.now() - transition.startedAt) / transition.duration,
    1
  );
  const eased = progress * progress * (3 - 2 * progress);

  camera.position.lerpVectors(
    transition.fromPosition,
    transition.toPosition,
    eased
  );
  controls.target.lerpVectors(
    transition.fromTarget,
    transition.toTarget,
    eased
  );

  if (progress >= 1) {
    cameraTransition = null;
    transition.onComplete?.();
  }
}

function openFocusedPanel(overlay, object, localTarget, distance, highlight) {
  if (activeOverlay || cameraTransition) return;

  savedCameraView = {
    position: camera.position.clone(),
    target: controls.target.clone()
  };

  activeOverlay = overlay;
  activeHighlight = highlight;
  activeHighlight.visible = true;

  object.updateWorldMatrix(true, true);

  const target = object.localToWorld(localTarget.clone());
  const normal = new THREE.Vector3(0, 0, 1)
    .applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion()))
    .normalize();

  const position = target
    .clone()
    .addScaledVector(normal, distance)
    .add(new THREE.Vector3(0, 0.25, 0));

  startCameraTransition(position, target, () => {
    overlay.hidden = false;
  });
}

function openControls() {
  openFocusedPanel(
    controlOverlay,
    face,
    new THREE.Vector3(0, 0.08, 0.04),
    4.1,
    counterHighlight
  );
}

function openExperimenter() {
  openFocusedPanel(
    experimenterOverlay,
    rack,
    new THREE.Vector3(0, 0.85, 0.25),
    3.5,
    rackHighlight
  );
}

function openObstacleStorage() {
  openFocusedPanel(
    experimenterOverlay,
    obstacleStorage,
    new THREE.Vector3(0, 0.8, 0.15),
    4.5,
    obstacleHighlight
  );
}

function closeActivePanel() {
  if (!activeOverlay) return;

  activeOverlay.hidden = true;

  if (activeHighlight) {
    activeHighlight.visible = false;
  }

  activeOverlay = null;
  activeHighlight = null;

  if (!savedCameraView) {
    controls.enabled = true;
    return;
  }

  const previousView = savedCameraView;
  savedCameraView = null;

  startCameraTransition(
    previousView.position,
    previousView.target,
    () => {
      controls.enabled = true;
    }
  );
}

closeControlsButton.addEventListener("click", closeActivePanel);
closeExperimenterButton.addEventListener("click", closeActivePanel);
openExperimenterButton.addEventListener("click", openExperimenter);

controlOverlay.addEventListener("click", (event) => {
  if (event.target === controlOverlay) {
    closeActivePanel();
  }
});

experimenterOverlay.addEventListener("click", (event) => {
  if (event.target === experimenterOverlay) {
    closeActivePanel();
  }
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeActivePanel();
  }
});

// -----------------------------------------------------------------------------
// Interacción con enchufe, contador, caja y portaobstáculos
// -----------------------------------------------------------------------------

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pointerStart = null;

renderer.domElement.addEventListener("pointerdown", (event) => {
  pointerStart = { x: event.clientX, y: event.clientY };
});

renderer.domElement.addEventListener("pointercancel", () => {
  pointerStart = null;
});

renderer.domElement.addEventListener("pointerup", (event) => {
  if (!pointerStart) return;

  const distanceMoved = Math.hypot(
    event.clientX - pointerStart.x,
    event.clientY - pointerStart.y
  );
  pointerStart = null;

  if (distanceMoved > 6 || activeOverlay || cameraTransition) return;

  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  const plugHit = raycaster.intersectObject(powerPlug, true)[0];

  if (plugHit) {
    state.powered = !state.powered;

    if (!state.powered) {
      handlePowerLoss();
      state.statusMessage = "Cable desconectado · contador apagado.";
    } else {
      state.statusMessage = "Contador encendido y listo.";
    }

    updatePowerCord(state.powered);
    updateDisplay();
    return;
  }

  const hits = [
    { type: "counter", hit: raycaster.intersectObject(counter, true)[0] },
    { type: "rack", hit: raycaster.intersectObject(rack, true)[0] },
    { type: "obstacle", hit: raycaster.intersectObject(obstacleStorage, true)[0] }
  ]
    .filter((item) => item.hit)
    .sort((a, b) => a.hit.distance - b.hit.distance);

  const nearest = hits[0];
  if (!nearest) return;

  if (nearest.type === "counter") {
    openControls();
  } else if (nearest.type === "rack") {
    openExperimenter();
  } else {
    openObstacleStorage();
  }
});

// -----------------------------------------------------------------------------
// Simulación temporal y renderizado
// -----------------------------------------------------------------------------

let previousTime = performance.now();

function animate(now) {
  requestAnimationFrame(animate);

  const delta = Math.max(0, (now - previousTime) / 1000);
  previousTime = now;

  state.sourceAgeSeconds += delta;
  const speed = notebook.speed();
  updateTubeDamage(Math.min(delta, 0.5) * (state.running ? speed : 1));

  if (state.powered && state.running) {
    if (notebook.watch()) {
      reportError(
        "Cambiaste la fuente, el estante, el obstáculo o los ajustes durante " +
        "el conteo: esa medición no es válida."
      );
    }

    // Nunca se cuenta más allá del tiempo preseleccionado.
    const step = state.timePreset > 0
      ? Math.min(delta * speed, Math.max(0, state.timePreset - state.elapsed))
      : delta * speed;
    state.elapsed += step;

    const effectiveCps = getEffectiveCps();
    const frameCounts = samplePoisson(effectiveCps * step);

    state.totalCounts += frameCounts;
    state.instantaneousCps = frameCounts / Math.max(step, 1e-6);

    const instantaneousCpm = state.instantaneousCps * 60;
    const filterAlpha =
      1 - Math.exp(-step / tube.responseTimeSeconds);

    state.smoothedCpm =
      filterAlpha * instantaneousCpm +
      (1 - filterAlpha) * state.smoothedCpm;

    if (state.timePreset > 0 && state.elapsed >= state.timePreset - 1e-6) {
      state.elapsed = state.timePreset;
      state.running = false;
      state.statusMessage =
        "Tiempo seleccionado completado · medición detenida.";
      state.elapsed = state.timePreset;
      notebook.completed(state.totalCounts);
    }

    updateDisplay();
  } else {
    state.instantaneousCps = 0;
    updatePhysicsPanel();
  }

  updateCameraTransition();

  if (activeHighlight) {
    activeHighlight.update();
  }

  if (controls.enabled) {
    controls.update();
  }

  renderer.render(scene, camera);
}

window.addEventListener("resize", () => {
  const width = host.clientWidth;
  const height = host.clientHeight;

  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
});

// Estado inicial.
moveTrayToSelectedLevel();
positionMeasurementObstacle();
updateDisplay();
requestAnimationFrame(animate);
// -----------------------------------------------------------------------------
// Scroll del panel del experimentador (también con zoom o pantallas bajas)
// -----------------------------------------------------------------------------

function fitExperimenterDialog() {
  if (experimenterDialog === experimenterOverlay) {
    experimenterOverlay.style.overflowY = "auto";
    return;
  }

  // El panel queda entre la barra superior y el borde inferior de la ventana.
  const barBottom = $(".topbar")?.getBoundingClientRect().bottom || 0;

  Object.assign(experimenterDialog.style, {
    position: "fixed",
    top: `${Math.max(0, barBottom) + 8}px`,
    bottom: "8px",
    left: "50%",
    transform: "translateX(-50%)",
    margin: "0",
    width: "min(575px, calc(100% - 16px))",
    height: "auto",
    maxHeight: "none",
    boxSizing: "border-box",
    overflowY: "auto",
    overscrollBehavior: "contain"
  });
}

new ResizeObserver(fitExperimenterDialog).observe(experimenterOverlay);
window.addEventListener("resize", fitExperimenterDialog);
fitExperimenterDialog();
