// Escritório 3D da Apex (módulo ES).
// Cada diretor tem uma sala de vidro com néon ao longo de um corredor; o CEO
// fica no fundo, com o telão do conselho. As salas mostram as tarefas e as
// decisões reais do app. three.js (r170) é carregado da cópia local em
// vendor/three só quando a vista é aberta pela primeira vez.
// Estado ao vivo (v0.12.0): balão em cima de quem está gerando com IA, alerta
// "!" quando um PR espera o seu merge e diretores livres andando pela sala.
import {
  officeModel, officeSummary, MOOD_LABELS, ROOM, CORRIDOR, liveActivity, liveSummaryText
} from "./office-core.js";

const container = document.querySelector("#officeCanvas");
const panel = document.querySelector("#officePanel");
const info = document.querySelector("#officeInfo") ?? panel;
const statusBox = document.querySelector("#officeStatus");

let THREE = null;
let scene, camera, renderer, controls, raycaster, clock;
let rooms = new Map();      // role -> { data, group, screen, avatar, light, ring, neon, hit, sign }
let hitBoxes = [];
let summaryScreen = null;
let visible = false;
let started = false;
let failed = false;
let selected = null;
let flight = null;          // { fromPos, toPos, fromTarget, toTarget, t }
let live = liveActivity();  // o que cada diretor está fazendo agora
let liveBox = null;         // selo "AO VIVO" por cima da cena

const HOME = { pos: [0, 17, -18], target: [0, 0, 14] };
const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
));
const hex = color => `#${color.toString(16).padStart(6, "0")}`;

function setStatus(text) {
  if (!statusBox) return;
  statusBox.textContent = text;
  statusBox.hidden = !text;
}

// ---------------------------------------------------------------------------
// Texturas de texto (placas, monitores e telão)
// ---------------------------------------------------------------------------
function canvasTexture(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function redraw(texture, draw) {
  const canvas = texture.image;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  draw(ctx, canvas.width, canvas.height);
  texture.needsUpdate = true;
}

function clip(text, max) {
  const value = String(text ?? "");
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function drawSign(data) {
  return (ctx, w, h) => {
    ctx.fillStyle = "rgba(10,4,20,0.85)";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = hex(data.color);
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, w - 12, h - 12);
    ctx.shadowColor = hex(data.color);
    ctx.shadowBlur = 24;
    ctx.fillStyle = hex(data.color);
    ctx.font = "800 120px 'DM Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(data.role, w / 2, h * 0.42);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#f1e9ff";
    ctx.font = "600 34px 'DM Sans', sans-serif";
    ctx.fillText(clip(data.name, 34), w / 2, h * 0.8);
  };
}

function drawMonitor(data) {
  return (ctx, w, h) => {
    const s = data.stats;
    ctx.fillStyle = "#0b0718";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = hex(data.color);
    ctx.font = "800 44px 'DM Sans', sans-serif";
    ctx.fillText(data.role, 28, 62);
    ctx.fillStyle = s.mood === "attention" ? "#ff6b6b" : "#b9a8e0";
    ctx.font = "600 24px 'DM Sans', sans-serif";
    ctx.fillText(MOOD_LABELS[s.mood], 140, 60);

    const tiles = [["Abertas", s.openTasks], ["Em curso", s.inProgress], ["Decisões", s.pendingDecisions]];
    tiles.forEach(([label, value], i) => {
      const x = 28 + i * 160;
      ctx.fillStyle = "rgba(255,255,255,0.06)";
      ctx.fillRect(x, 88, 148, 92);
      ctx.fillStyle = i === 2 && value > 0 ? "#ff6b6b" : "#ffffff";
      ctx.font = "800 46px 'DM Sans', sans-serif";
      ctx.fillText(String(value), x + 14, 146);
      ctx.fillStyle = "#9c8cc4";
      ctx.font = "500 18px 'DM Sans', sans-serif";
      ctx.fillText(label, x + 14, 172);
    });

    ctx.font = "500 22px 'DM Sans', sans-serif";
    if (!s.topTasks.length) {
      ctx.fillStyle = "#7d6fa6";
      ctx.fillText("Sem tarefas abertas", 28, 236);
    }
    s.topTasks.forEach((task, i) => {
      const y = 232 + i * 34;
      ctx.fillStyle = task.status === "Em curso" ? hex(data.color) : "#6f6390";
      ctx.fillRect(28, y - 16, 10, 10);
      ctx.fillStyle = "#e6dcff";
      ctx.fillText(clip(task.title, 34), 48, y - 4);
    });

    // gráfico decorativo, cresce com as tarefas concluídas
    const base = h - 26;
    for (let i = 0; i < 14; i++) {
      const value = 10 + ((i * 37 + s.done * 13 + s.openTasks * 7) % 46);
      ctx.fillStyle = `${hex(data.color)}${i % 2 ? "aa" : "66"}`;
      ctx.fillRect(28 + i * 33, base - value, 22, value);
    }
  };
}

function drawSummary(summary) {
  return (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, "#1a0833");
    gradient.addColorStop(1, "#0a0418");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#ff4fd8";
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.textAlign = "center";
    ctx.shadowColor = "#ff4fd8";
    ctx.shadowBlur = 30;
    ctx.fillStyle = "#ff8be6";
    ctx.font = "800 92px 'DM Sans', sans-serif";
    ctx.fillText("APEX VIRTUAL GROUP", w / 2, 130);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#cdbdf2";
    ctx.font = "600 34px 'DM Sans', sans-serif";
    ctx.fillText("CONSELHO DE ADMINISTRAÇÃO · AO VIVO", w / 2, 186);
    const tiles = [
      ["Tarefas abertas", summary.openTasks],
      ["Em curso", summary.inProgress],
      ["Decisões pendentes", summary.pendingDecisions],
      ["Projetos", summary.projects]
    ];
    tiles.forEach(([label, value], i) => {
      const x = 90 + i * ((w - 180) / 4);
      const tw = (w - 180) / 4 - 30;
      ctx.fillStyle = "rgba(255,255,255,0.06)";
      ctx.fillRect(x, 240, tw, 200);
      ctx.fillStyle = i === 2 && value > 0 ? "#ff6b6b" : "#ffffff";
      ctx.font = "800 110px 'DM Sans', sans-serif";
      ctx.fillText(String(value), x + tw / 2, 370);
      ctx.fillStyle = "#a998d6";
      ctx.font = "600 30px 'DM Sans', sans-serif";
      ctx.fillText(label, x + tw / 2, 420);
    });
  };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Balão do diretor: o que ele está fazendo ou o PR que espera o seu merge.
function drawBubble(text, color) {
  return (ctx, w, h) => {
    if (!text) return;
    ctx.font = "700 44px 'DM Sans', sans-serif";
    const bw = Math.min(w - 24, ctx.measureText(text).width + 64);
    const x = (w - bw) / 2;
    ctx.shadowColor = color;
    ctx.shadowBlur = 22;
    ctx.fillStyle = "#f5f0ff";
    roundRect(ctx, x, 14, bw, 88, 26);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = 6;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(w / 2 - 14, 100);
    ctx.lineTo(w / 2 + 14, 100);
    ctx.lineTo(w / 2, 122);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = "#1a1030";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(clip(text, 30), w / 2, 60);
  };
}

function drawAlert(ctx, w, h) {
  ctx.shadowColor = "#ff3b3b";
  ctx.shadowBlur = 26;
  ctx.fillStyle = "#ff3b3b";
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w / 2 - 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#ffffff";
  ctx.font = "800 96px 'DM Sans', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("!", w / 2, h / 2 + 4);
}

// Texto e cor do balão de um diretor, a partir do estado ao vivo.
function bubbleFor(role, color) {
  const slot = live.byRole[role];
  if (!slot) return { text: "", color };
  if (slot.busy) return { text: slot.busy, color };
  if (slot.merges.length) {
    const text = slot.merges.length === 1 ? `PR #${slot.merges[0].number} espera o seu merge` : `${slot.merges.length} PRs esperam o seu merge`;
    return { text, color: "#ff3b3b" };
  }
  return { text: "", color };
}

// ---------------------------------------------------------------------------
// Construção da cena
// ---------------------------------------------------------------------------
function neonMaterial(color) {
  return new THREE.MeshBasicMaterial({ color, toneMapped: false });
}

function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  return mesh;
}

const shared = {};
function materials() {
  shared.floor = new THREE.MeshStandardMaterial({ color: 0x3a2860, roughness: 0.3, metalness: 0.25 });
  shared.glass = new THREE.MeshStandardMaterial({
    color: 0xd9c8ff, transparent: true, opacity: 0.14, roughness: 0.05, metalness: 0.1,
    side: THREE.DoubleSide, depthWrite: false
  });
  shared.desk = new THREE.MeshStandardMaterial({ color: 0xece6f5, roughness: 0.5 });
  shared.dark = new THREE.MeshStandardMaterial({ color: 0x1d1830, roughness: 0.6 });
  shared.metal = new THREE.MeshStandardMaterial({ color: 0x9a94ad, roughness: 0.3, metalness: 0.8 });
  shared.skin = new THREE.MeshStandardMaterial({ color: 0xf0c7a8, roughness: 0.7 });
  shared.hair = new THREE.MeshStandardMaterial({ color: 0x3a2a24, roughness: 0.8 });
  shared.panelLight = neonMaterial(0xcdb6ff);
}

function makeAvatar(color) {
  const avatar = new THREE.Group();
  const suit = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.45), roughness: 0.7 });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.5, 4, 12), suit);
  body.position.y = 0.95;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 20, 16), shared.skin);
  head.position.y = 1.55;
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.21, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), shared.hair);
  hair.position.y = 1.58;
  const legs = box(0.42, 0.16, 0.55, shared.dark, 0, 0.55, -0.22);
  const armL = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.4, 4, 8), suit);
  armL.position.set(-0.3, 1.0, -0.22);
  armL.rotation.x = Math.PI / 2.4;
  const armR = armL.clone();
  armR.position.x = 0.3;
  avatar.add(body, head, hair, legs, armL, armR);
  avatar.userData = { head, armL, armR, body, hair, legs, walking: false };
  return avatar;
}

function buildRoom(data) {
  const group = new THREE.Group();
  group.position.set(data.x, 0, data.z);
  group.rotation.y = { east: Math.PI / 2, west: -Math.PI / 2, south: Math.PI, north: 0 }[data.door];

  // Em coordenadas locais a porta fica no lado +Z e a parede do fundo em -Z.
  const w = data.door === "east" || data.door === "west" ? data.d : data.w;
  const d = data.door === "east" || data.door === "west" ? data.w : data.d;
  const H = 3;
  const neon = neonMaterial(data.color);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.1, d - 0.1), shared.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.01;
  group.add(floor);

  // Paredes de vidro, com abertura de 2 m na porta.
  const wall = (len, x, z, rot) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, H), shared.glass);
    mesh.position.set(x, H / 2, z);
    mesh.rotation.y = rot;
    group.add(mesh);
  };
  wall(w, 0, -d / 2, 0);
  wall(d, -w / 2, 0, Math.PI / 2);
  wall(d, w / 2, 0, Math.PI / 2);
  const side = (w - 2) / 2;
  wall(side, -w / 2 + side / 2, d / 2, 0);
  wall(side, w / 2 - side / 2, d / 2, 0);

  // Contorno em néon (rodapé e topo), na cor do diretor.
  const strips = new THREE.Group();
  for (const y of [0.03, H]) {
    strips.add(box(w, 0.04, 0.04, neon, 0, y, -d / 2));
    strips.add(box(0.04, 0.04, d, neon, -w / 2, y, 0));
    strips.add(box(0.04, 0.04, d, neon, w / 2, y, 0));
    strips.add(box(side, 0.04, 0.04, neon, -w / 2 + side / 2, y, d / 2));
    strips.add(box(side, 0.04, 0.04, neon, w / 2 - side / 2, y, d / 2));
  }
  for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2]) strips.add(box(0.05, H, 0.05, neon, x, H / 2, z));
  group.add(strips);

  // Mesa, monitor e cadeira, de frente para a porta (na sala do CEO, de lado,
  // para não tapar o telão).
  const station = new THREE.Group();
  station.position.x = data.role === "CEO" ? -6.5 : 0;
  group.add(station);
  const deskZ = -d / 2 + 1.7;
  station.add(box(2.4, 0.07, 1.1, shared.desk, 0, 0.76, deskZ));
  for (const x of [-1.1, 1.1]) station.add(box(0.06, 0.74, 1.0, shared.desk, x, 0.38, deskZ));
  station.add(box(0.5, 0.02, 0.18, shared.dark, 0, 0.8, deskZ + 0.25));       // teclado
  station.add(box(0.06, 0.36, 0.06, shared.metal, 0, 0.98, deskZ - 0.3));     // suporte
  station.add(box(1.36, 0.8, 0.05, shared.dark, 0, 1.55, deskZ - 0.33));      // moldura
  const screenTexture = canvasTexture(512, 300, drawMonitor(data));
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(1.28, 0.74),
    new THREE.MeshBasicMaterial({ map: screenTexture, toneMapped: false })
  );
  screen.position.set(0, 1.55, deskZ - 0.3);
  station.add(screen);
  station.add(box(0.5, 0.08, 0.5, shared.dark, 0, 0.5, deskZ + 0.85));        // assento
  station.add(box(0.5, 0.6, 0.06, shared.dark, 0, 0.85, deskZ + 1.1));        // encosto
  station.add(box(0.06, 0.46, 0.06, shared.metal, 0, 0.25, deskZ + 0.85));

  const avatar = makeAvatar(data.color);
  avatar.position.set(0, 0, deskZ + 0.85);
  avatar.rotation.y = Math.PI; // de frente para o monitor (costas para a porta)
  avatar.userData.seat = { z: deskZ + 0.85, walkZ: deskZ + 2.6 };
  station.add(avatar);

  // Balão e alerta do estado ao vivo, sempre visíveis por cima da cena.
  const bubbleTexture = canvasTexture(1024, 128, drawBubble("", hex(data.color)));
  // sizeAttenuation: false = mesmo tamanho na tela, de perto ou de longe.
  const bubble = new THREE.Sprite(new THREE.SpriteMaterial({ map: bubbleTexture, depthTest: false, transparent: true, toneMapped: false, sizeAttenuation: false }));
  bubble.scale.set(0.36, 0.045, 1);
  bubble.position.set(0, 2.55, deskZ + 0.85);
  bubble.renderOrder = 10;
  bubble.visible = false;
  station.add(bubble);
  const alert = new THREE.Sprite(new THREE.SpriteMaterial({ map: canvasTexture(128, 128, drawAlert), depthTest: false, transparent: true, toneMapped: false, sizeAttenuation: false }));
  alert.scale.set(0.04, 0.04, 1);
  alert.position.set(0.9, 1.9, deskZ + 0.85);
  alert.renderOrder = 11;
  alert.visible = false;
  station.add(alert);

  // Anel no chão: pulsa em vermelho quando há decisão à espera do fundador.
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.9, 1.05, 48),
    new THREE.MeshBasicMaterial({ color: 0xff3b5c, transparent: true, opacity: 0, toneMapped: false })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, 0.02, deskZ + 0.6);
  station.add(ring);

  // Placa do diretor, por fora, por cima da porta.
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 1.1),
    new THREE.MeshBasicMaterial({ map: canvasTexture(512, 216, drawSign(data)), transparent: true, toneMapped: false })
  );
  sign.position.set(0, H + 0.75, d / 2 + 0.02);
  group.add(sign);

  const light = new THREE.PointLight(data.color, 6, 9, 1.6);
  light.position.set(0, 2.6, 0);
  group.add(light);

  // Volume invisível para tocar na sala.
  const hit = new THREE.Mesh(new THREE.BoxGeometry(w, H + 1.6, d), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = (H + 1.6) / 2;
  hit.userData.role = data.role;
  group.add(hit);
  hitBoxes.push(hit);

  // Escrivaninha extra e telão do conselho na sala do CEO.
  if (data.role === "CEO") {
    const table = box(5, 0.08, 1.6, shared.desk, 0, 0.76, 1.2);
    group.add(table);
    for (const x of [-2.3, 2.3]) group.add(box(0.08, 0.74, 1.4, shared.desk, x, 0.38, 1.2));
    for (const x of [-1.8, -0.6, 0.6, 1.8]) for (const z of [0.1, 2.3]) group.add(box(0.5, 0.5, 0.5, shared.dark, x, 0.25, z));
    summaryScreen = canvasTexture(1600, 520, drawSummary(officeSummary(window.apexGetState?.() ?? {})));
    const tv = new THREE.Mesh(
      new THREE.PlaneGeometry(9, 2.9),
      new THREE.MeshBasicMaterial({ map: summaryScreen, toneMapped: false })
    );
    tv.position.set(0, 2.1, -d / 2 + 0.05);
    group.add(tv);
  }

  scene.add(group);
  rooms.set(data.role, {
    data, group, screen: screenTexture, avatar, light, ring, neon, hit, sign,
    bubble, bubbleTexture, bubbleText: "", alert
  });
}

function buildCorridor() {
  const length = 4 * ROOM + 4;
  const zStart = -ROOM / 2 - 4;
  const zMid = zStart + length / 2;

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 90), new THREE.MeshStandardMaterial({ color: 0x0c0716, roughness: 0.9 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, 14);
  scene.add(ground);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(CORRIDOR, length), new THREE.MeshStandardMaterial({ color: 0x2a1a48, roughness: 0.18, metalness: 0.5 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0.005, zMid);
  scene.add(floor);

  const red = neonMaterial(0xff2d55);
  const pink = neonMaterial(0xff4fd8);
  for (const x of [-CORRIDOR / 2 + 0.15, CORRIDOR / 2 - 0.15]) {
    scene.add(box(0.05, 0.02, length, red, x, 0.02, zMid));     // linhas no chão
    scene.add(box(0.07, 0.07, length, pink, x * 0.8, 3.4, zMid)); // néon no teto
  }
  for (let z = zStart + 2; z < zStart + length; z += 4) {
    scene.add(box(0.9, 0.03, 0.22, shared.panelLight, 0, 3.45, z)); // painéis de luz
  }
}

function init() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x12071f);
  scene.fog = new THREE.Fog(0x12071f, 40, 120);

  const { width, height } = container.getBoundingClientRect();
  camera = new THREE.PerspectiveCamera(45, Math.max(width, 1) / Math.max(height, 1), 0.1, 200);
  camera.position.copy(framed(new THREE.Vector3(...HOME.pos), new THREE.Vector3(...HOME.target)));

  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setSize(Math.max(width, 1), Math.max(height, 1));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  scene.add(new THREE.AmbientLight(0x9a7ae0, 1.5));
  scene.add(new THREE.HemisphereLight(0xe0c8ff, 0x24103e, 1.2));
  const key = new THREE.DirectionalLight(0xffe6ff, 1.4);
  key.position.set(-10, 20, -10);
  scene.add(key);

  materials();
  buildCorridor();
  for (const data of officeModel(window.apexGetState?.() ?? {}, window.APEX_AGENTS ?? [])) buildRoom(data);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...HOME.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI / 2.15;
  controls.minDistance = 4;
  controls.maxDistance = 60;
  controls.update();

  raycaster = new THREE.Raycaster();
  clock = new THREE.Clock();

  // Toque curto seleciona uma sala; arrastar gira a câmara.
  let down = null;
  renderer.domElement.addEventListener("pointerdown", event => { down = { x: event.clientX, y: event.clientY }; });
  renderer.domElement.addEventListener("pointerup", event => {
    if (!down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(hitBoxes, false)[0];
    if (hit) select(hit.object.userData.role);
  });

  liveBox = document.createElement("div");
  liveBox.className = "office-live";
  container.appendChild(liveBox);

  new ResizeObserver(resize).observe(container);
  refresh();
  renderPanel();
}

function resize() {
  if (!renderer) return;
  const { width, height } = container.getBoundingClientRect();
  if (!width || !height) return;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}

// ---------------------------------------------------------------------------
// Dados, seleção e animação
// ---------------------------------------------------------------------------
function computeLive(state) {
  return liveActivity({
    decisions: state.decisions ?? [],
    runs: window.apexBridgeRuns ?? {},
    prStates: window.apexPrStates ?? {},
    radarRunning: Boolean(window.apexRadarRunning),
    chatRole: window.apexChatRole ?? null
  });
}

function refreshLive(state = window.apexGetState?.() ?? {}) {
  if (!scene) return;
  live = computeLive(state);
  for (const [role, room] of rooms) {
    const { text, color } = bubbleFor(role, hex(room.data.color));
    if (text !== room.bubbleText) {
      room.bubbleText = text;
      redraw(room.bubbleTexture, drawBubble(text, color));
    }
    room.bubble.visible = Boolean(text);
    room.alert.visible = live.byRole[role]?.merges.length > 0;
  }
  if (liveBox) {
    liveBox.textContent = liveSummaryText(live.summary);
    liveBox.dataset.kind = live.summary.merges ? "merge" : live.summary.busy ? "busy" : "idle";
  }
}

function refresh() {
  if (!scene) return;
  const state = window.apexGetState?.() ?? {};
  refreshLive(state);
  for (const data of officeModel(state, window.APEX_AGENTS ?? [])) {
    const room = rooms.get(data.role);
    if (!room) continue;
    room.data = data;
    redraw(room.screen, drawMonitor(data));
  }
  if (summaryScreen) redraw(summaryScreen, drawSummary(officeSummary(state)));
  renderPanel();
}

// Em telas em pé (retrato) a câmara recua para caber o mesmo enquadramento.
function framed(position, target) {
  const factor = Math.min(1.6, Math.max(1, 1.05 / Math.max(camera.aspect, 0.3)));
  return target.clone().add(position.clone().sub(target).multiplyScalar(factor));
}

function fly(toPos, toTarget) {
  toPos = framed(toPos, toTarget);
  if (reducedMotion) {
    camera.position.copy(toPos);
    controls.target.copy(toTarget);
    controls.update();
    return;
  }
  flight = { fromPos: camera.position.clone(), toPos, fromTarget: controls.target.clone(), toTarget, t: 0 };
}

function announce(role) {
  window.dispatchEvent(new CustomEvent("apex:office-room", { detail: { role } }));
}

function select(role) {
  selected = role;
  announce(role);
  const room = rooms.get(role);
  if (!room) return;
  const center = new THREE.Vector3(room.data.x, 1.2, room.data.z);
  const outward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), room.group.rotation.y);
  const distance = role === "CEO" ? 9 : 5.5;
  const target = center.clone().add(outward.clone().multiplyScalar(role === "CEO" ? -1 : -0.8));
  fly(center.clone().add(outward.multiplyScalar(distance)).add(new THREE.Vector3(0, role === "CEO" ? 7 : 5.5, 0)), target);
  renderPanel();
}

function goHome() {
  selected = null;
  announce(null);
  fly(new THREE.Vector3(...HOME.pos), new THREE.Vector3(...HOME.target));
  renderPanel();
}

function renderPanel() {
  if (!info) return;
  const room = selected && rooms.get(selected);
  if (!room) {
    const list = [...rooms.values()].map(({ data }) => {
      const slot = live.byRole[data.role] ?? { busy: null, merges: [] };
      const badge = slot.merges.length ? `<i class="office-badge merge">PR</i>` : slot.busy ? `<i class="office-badge busy">IA</i>` : "";
      const status = slot.busy ? slot.busy : MOOD_LABELS[data.stats.mood];
      return `
      <button class="office-chip" data-office-room="${escapeHtml(data.role)}" style="--chip:${hex(data.color)}">
        <b>${escapeHtml(data.role)}${badge}</b><span>${escapeHtml(status)}</span>
      </button>`;
    }).join("");
    info.innerHTML = `
      <div class="eyebrow">ESCRITÓRIO</div>
      <h2>Toque numa sala</h2>
      <p class="muted">Arraste para girar, use dois dedos para aproximar. Cada sala mostra as tarefas e decisões do diretor.</p>
      <div class="office-chips">${list}</div>`;
    return;
  }
  const { data } = room;
  const s = data.stats;
  const slot = live.byRole[data.role] ?? { busy: null, merges: [] };
  const merges = slot.merges.map(item => `<li><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">PR #${escapeHtml(item.number)}</a> ${escapeHtml(clip(item.title, 60))}</li>`).join("");
  const now = slot.busy || merges ? `
    <div class="office-now">
      <h3>Agora</h3>
      ${slot.busy ? `<p class="office-busy">⌨ ${escapeHtml(slot.busy)}</p>` : ""}
      ${merges ? `<p class="office-merge">Espera o seu merge:</p><ul class="office-tasks">${merges}</ul>` : ""}
    </div>` : "";
  const tasks = s.topTasks.map(task => `<li><span class="tag">${escapeHtml(task.status)}</span> ${escapeHtml(task.title)}</li>`).join("")
    || "<li class='muted'>Sem tarefas abertas.</li>";
  info.innerHTML = `
    <div class="eyebrow" style="color:${hex(data.color)}">${escapeHtml(data.role)} · ${escapeHtml(MOOD_LABELS[s.mood])}</div>
    <h2>${escapeHtml(data.name)}</h2>
    <p class="muted">${escapeHtml(data.desc)}</p>
    <div class="office-stats">
      <div><b>${s.openTasks}</b><span>Tarefas abertas</span></div>
      <div><b>${s.inProgress}</b><span>Em curso</span></div>
      <div class="${s.pendingDecisions ? "alert" : ""}"><b>${s.pendingDecisions}</b><span>Decisões pendentes</span></div>
      <div><b>${s.projects}</b><span>Projetos</span></div>
    </div>
    ${now}
    <h3>Próximas tarefas</h3>
    <ul class="office-tasks">${tasks}</ul>
    <div class="office-actions">
      <button class="primary-btn small-btn" data-office-go="tasks">Ver tarefas</button>
      ${s.pendingDecisions ? '<button class="secondary-btn small-btn" data-office-go="decisions">Ver decisões</button>' : ""}
      <button class="secondary-btn small-btn" data-office-home>Visão geral</button>
    </div>`;
}

panel?.addEventListener("click", event => {
  const target = event.target.closest("button");
  if (!target) return;
  if (target.dataset.officeRoom) select(target.dataset.officeRoom);
  else if (target.dataset.officeGo) window.showView?.(target.dataset.officeGo);
  else if ("officeHome" in target.dataset) goHome();
});

// Sentado na cadeira ou de pé (andando). Só mexe quando a pose muda.
function setPose(avatar, walking) {
  const data = avatar.userData;
  if (data.walking === walking) return;
  data.walking = walking;
  if (walking) {
    data.legs.rotation.x = Math.PI / 2;
    data.legs.position.set(0, 0.32, 0);
    data.head.position.y = 1.8;
    data.hair.position.y = 1.83;
    data.armL.position.set(-0.3, 1.25, 0);
    data.armR.position.set(0.3, 1.25, 0);
  } else {
    data.legs.rotation.x = 0;
    data.legs.position.set(0, 0.55, -0.22);
    data.head.position.y = 1.55;
    data.hair.position.y = 1.58;
    data.armL.position.set(-0.3, 1.0, -0.22);
    data.armR.position.set(0.3, 1.0, -0.22);
    data.armL.rotation.x = Math.PI / 2.4;
    data.armR.rotation.x = Math.PI / 2.4;
    data.body.position.y = 0.95;
    avatar.position.set(0, 0, data.seat.z);
    avatar.rotation.y = Math.PI;
  }
}

function animate() {
  if (!visible || !renderer) return;
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const time = clock.elapsedTime;

  if (flight) {
    flight.t = Math.min(1, flight.t + dt / 1.1);
    const k = flight.t < 0.5 ? 2 * flight.t * flight.t : 1 - (-2 * flight.t + 2) ** 2 / 2;
    camera.position.lerpVectors(flight.fromPos, flight.toPos, k);
    controls.target.lerpVectors(flight.fromTarget, flight.toTarget, k);
    if (flight.t >= 1) flight = null;
  }

  for (const [role, room] of rooms) {
    const { mood } = room.data.stats;
    const slot = live.byRole[role] ?? { busy: null, merges: [] };
    const busy = Boolean(slot.busy);
    const waiting = slot.merges.length > 0 || mood === "attention";
    const avatar = room.avatar;
    const { head, armL, armR, body } = avatar.userData;
    const phase = role.charCodeAt(1) * 0.7;
    // Livre de verdade (sem tarefas, sem IA, sem PR): levanta e anda pela sala.
    const walking = !reducedMotion && mood === "idle" && !busy && !waiting;
    setPose(avatar, walking);
    if (walking) {
      const angle = time * 0.35 + phase;
      avatar.position.x = Math.sin(angle) * 1.8;
      avatar.position.z = avatar.userData.seat.walkZ;
      avatar.rotation.y = Math.cos(angle) >= 0 ? Math.PI / 2 : -Math.PI / 2;
      armL.rotation.x = Math.sin(time * 6 + phase) * 0.5;
      armR.rotation.x = -Math.sin(time * 6 + phase) * 0.5;
      head.rotation.y = 0;
      body.position.y = 1.2 + Math.abs(Math.sin(time * 6 + phase)) * 0.03;
    } else if (!reducedMotion) {
      // gerando com IA ou trabalhando: digita; na fila: olha o monitor
      const typing = busy || mood === "working" || mood === "attention";
      const speed = busy ? 20 : 14;
      armL.rotation.x = Math.PI / 2.4 + (typing ? Math.sin(time * speed + phase) * 0.14 : 0);
      armR.rotation.x = Math.PI / 2.4 + (typing ? Math.sin(time * speed + phase + 1.6) * 0.14 : 0);
      head.rotation.y = Math.sin(time * (mood === "idle" ? 0.5 : 1.2) + phase) * (mood === "idle" ? 0.35 : 0.15);
      body.position.y = 0.95 + Math.sin(time * 2 + phase) * 0.01;
    }
    // Anel no chão: vermelho quando algo espera por você; na cor do diretor
    // quando ele está gerando com IA.
    const wave = 0.5 + 0.5 * Math.sin(time * 4);
    room.ring.material.color.setHex(waiting ? 0xff3b5c : room.data.color);
    room.ring.material.opacity = waiting ? 0.45 + 0.4 * Math.sin(time * 4) : busy ? 0.35 + 0.45 * wave : 0;
    room.light.intensity = (mood === "idle" && !busy ? 3 : 6) + (waiting ? 4 * Math.max(0, Math.sin(time * 4)) : 0) + (busy ? 3 * wave : 0);
    if (room.alert.visible && !reducedMotion) room.alert.position.y = 1.9 + Math.sin(time * 3) * 0.08;
    room.sign.visible = role !== selected;
    const highlight = role === selected ? 1 : 0.75;
    room.neon.color.setHex(room.data.color).multiplyScalar(highlight);
  }

  controls.update();
  renderer.render(scene, camera);
}

let OrbitControls = null;

async function start() {
  if (started || failed) return;
  started = true;
  setStatus("Carregando o escritório…");
  try {
    const canvas = document.createElement("canvas");
    if (!(canvas.getContext("webgl2") || canvas.getContext("webgl"))) throw new Error("WebGL indisponível");
    THREE = await import("three");
    ({ OrbitControls } = await import("./vendor/three/OrbitControls.js"));
    init();
    setStatus("");
    if (visible) animate();
  } catch (error) {
    failed = true;
    console.error("Apex: não foi possível abrir o Escritório 3D.", error);
    setStatus("Este dispositivo não conseguiu abrir o Escritório 3D. As outras vistas continuam funcionando.");
  }
}

window.addEventListener("apex:view", event => {
  const wasVisible = visible;
  visible = event.detail?.view === "office";
  if (!visible) return;
  if (!started) start();
  else if (!wasVisible && renderer) {
    resize();
    refresh();
    clock.getDelta();
    animate();
  }
});

window.addEventListener("apex:rendered", refresh);
window.addEventListener("apex:state-saved", refresh);
window.addEventListener("apex:live", () => {
  refreshLive();
  renderPanel();
});

window.apexOffice = Object.freeze({ select: role => select(role), home: () => goHome() });
