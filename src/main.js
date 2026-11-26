import * as THREE from 'three';
import './style.css';

document.querySelector('#app').innerHTML = `
  <canvas id="game"></canvas>
  <div id="crosshair"></div>
  <div id="hud">
    <div class="team"><span>AZUL</span><b id="blue-score">0</b></div>
    <div id="timer">01:30</div>
    <div class="team enemy"><b id="red-score">0</b><span>VERMELHO</span></div>
  </div>
  <div id="status"></div>
  <div id="health">+ <b id="hp">100</b></div>
  <div id="ammo"><b id="ammo-count">30</b><span>/ 90</span></div>
  <canvas id="minimap" width="180" height="180"></canvas>
  <div id="damage"></div>
  <div id="menu">
    <div class="panel">
      <small>OPERAÇÃO NOTURNA</small>
      <h1>Tactical Arena</h1>
      <p>Elimine a equipe vermelha antes que o tempo acabe.</p>
      <button id="play">INICIAR MISSÃO</button>
      <div class="controls">
        <span><kbd>WASD</kbd> Movimentar</span>
        <span><kbd>MOUSE</kbd> Mirar</span>
        <span><kbd>SHIFT</kbd> Correr</span>
        <span><kbd>R</kbd> Recarregar</span>
        <span><kbd>ESPAÇO</kbd> Pular</span>
      </div>
    </div>
  </div>
`;

const canvas = document.querySelector('#game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x090f19);
scene.fog = new THREE.Fog(0x090f19, 25, 72);

const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, 100);
camera.rotation.order = 'YXZ';
scene.add(new THREE.HemisphereLight(0x91add1, 0x101722, 1.7));

const sun = new THREE.DirectionalLight(0xe0efff, 2.2);
sun.position.set(-18, 30, 12);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun);

const world = new THREE.Group();
scene.add(world);
const colliders = [];

function wall(x, y, z, sx, sy, sz, color = 0x35414d) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(sx, sy, sz),
    new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0.08 })
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  world.add(mesh);
  colliders.push({ x, z, sx, sz });
  return mesh;
}

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(70, 70),
  new THREE.MeshStandardMaterial({ color: 0x171d25, roughness: 0.95 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
world.add(ground);

wall(0, 2, -34, 70, 4, 1, 0x202935);
wall(0, 2, 34, 70, 4, 1, 0x202935);
wall(-34, 2, 0, 1, 4, 68, 0x202935);
wall(34, 2, 0, 1, 4, 68, 0x202935);

[
  [-18,-18,12,3,3],[18,-18,12,3,3],[-18,18,12,3,3],[18,18,12,3,3],
  [0,-10,4,3,16],[0,12,4,3,14],[-9,0,10,3,4],[10,0,12,3,4],
  [-26,5,8,3,4],[26,-5,8,3,4]
].forEach((v, i) => wall(v[0], 1.5, v[1], v[2], v[3], v[4], i % 3 ? 0x3a4652 : 0x4b5966));

for (const [x, z, color] of [[-27,-27,0x4a9cff],[27,27,0xff6259]]) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(2.2, 2.6, 32),
    new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x, 0.03, z);
  world.add(ring);
}

const player = { position: new THREE.Vector3(27, 1.7, 27), velocityY: 0, hp: 100 };
camera.position.copy(player.position);
const keys = {};
let yaw = -2.35;
let pitch = 0;
let ammo = 30;
let reserve = 90;
let reloading = false;
let started = false;
let roundTime = 90;
let blueScore = 0;
let redScore = 0;
let lastTime = performance.now();
const enemies = [];
const tracers = [];

function blocked(x, z, radius = 0.55) {
  if (Math.abs(x) > 32 || Math.abs(z) > 32) return true;
  return colliders.some(c =>
    Math.abs(x - c.x) < c.sx / 2 + radius &&
    Math.abs(z - c.z) < c.sz / 2 + radius
  );
}

function makeEnemy(index) {
  const enemy = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.45, 1.1, 4, 8),
    new THREE.MeshStandardMaterial({ color: 0xb44e4b, roughness: 0.7 })
  );
  body.position.y = 1.05;
  body.castShadow = true;
  enemy.add(body);
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.34, 12, 8),
    new THREE.MeshStandardMaterial({ color: 0xd1a28f })
  );
  head.position.y = 2.02;
  head.castShadow = true;
  enemy.add(head);
  const a = index * Math.PI * 0.4;
  enemy.position.set(-27 + Math.cos(a) * 4, 0, -27 + Math.sin(a) * 4);
  enemy.userData = { hp: 100, cooldown: 0.5 + Math.random(), strafe: Math.random() > 0.5 ? 1 : -1 };
  scene.add(enemy);
  enemies.push(enemy);
}
for (let i = 0; i < 5; i++) makeEnemy(i);

function tracer(from, to, enemy = false) {
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([from, to]),
    new THREE.LineBasicMaterial({ color: enemy ? 0xff5c52 : 0xffdc7c, transparent: true, opacity: 0.9 })
  );
  line.userData.life = 0.07;
  scene.add(line);
  tracers.push(line);
}

const raycaster = new THREE.Raycaster();
function shoot() {
  if (!started) return;
  if (reloading) return;
  if (ammo <= 0) { reload(); return; }
  ammo--;
  document.querySelector('#ammo-count').textContent = ammo;
  const from = camera.position.clone();
  const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  raycaster.set(from, direction);
  const targets = enemies.flatMap(e => e.children);
  const hit = raycaster.intersectObjects(targets, false)[0];
  const to = hit ? hit.point : from.clone().add(direction.multiplyScalar(60));
  tracer(from.clone().add(direction.clone().multiplyScalar(0.5)), to);
  if (hit) {
    const enemy = enemies.find(e => e.children.includes(hit.object));
    if (enemy) {
      enemy.userData.hp -= 34;
      enemy.children[0].material.emissive.setHex(0x712222);
      setTimeout(() => enemy.children[0].material.emissive.setHex(0), 60);
      if (enemy.userData.hp <= 0) {
        scene.remove(enemy);
        enemies.splice(enemies.indexOf(enemy), 1);
        if (!enemies.length) endRound(true);
      }
    }
  }
  document.querySelector('#crosshair').classList.add('kick');
  setTimeout(() => document.querySelector('#crosshair').classList.remove('kick'), 70);
}

function reload() {
  if (reloading || ammo === 30 || reserve === 0) return;
  reloading = true;
  document.querySelector('#status').textContent = 'RECARREGANDO';
  setTimeout(() => {
    const taken = Math.min(30 - ammo, reserve);
    ammo += taken;
    reserve -= taken;
    reloading = false;
    document.querySelector('#ammo-count').textContent = ammo;
    document.querySelector('#status').textContent = '';
  }, 1100);
}

function endRound(won) {
  if (!started) return;
  started = false;
  if (won) blueScore++; else redScore++;
  document.querySelector('#blue-score').textContent = blueScore;
  document.querySelector('#red-score').textContent = redScore;
  document.querySelector('#status').textContent = won ? 'EQUIPE AZUL VENCEU' : 'EQUIPE VERMELHA VENCEU';
  setTimeout(resetRound, 2600);
}

function resetRound() {
  enemies.splice(0).forEach(e => scene.remove(e));
  for (let i = 0; i < 5; i++) makeEnemy(i);
  player.position.set(27, 1.7, 27);
  player.hp = 100;
  ammo = 30;
  reserve = 90;
  roundTime = 90;
  yaw = -2.35;
  pitch = 0;
  camera.position.copy(player.position);
  document.querySelector('#hp').textContent = '100';
  document.querySelector('#ammo-count').textContent = '30';
  document.querySelector('#status').textContent = 'INICIANDO RODADA';
  setTimeout(() => {
    document.querySelector('#status').textContent = '';
    started = true;
  }, 1000);
}

function updatePlayer(dt) {
  const speed = (keys.ShiftLeft || keys.ShiftRight ? 7.2 : 4.8) * dt;
  const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const move = new THREE.Vector3();
  if (keys.KeyW) move.add(forward);
  if (keys.KeyS) move.sub(forward);
  if (keys.KeyD) move.add(right);
  if (keys.KeyA) move.sub(right);
  if (move.lengthSq()) {
    move.normalize().multiplyScalar(speed);
    if (!blocked(player.position.x + move.x, player.position.z)) player.position.x += move.x;
    if (!blocked(player.position.x, player.position.z + move.z)) player.position.z += move.z;
  }
  if (keys.Space && player.position.y <= 1.71) player.velocityY = 5;
  player.velocityY -= 11 * dt;
  player.position.y += player.velocityY * dt;
  if (player.position.y < 1.7) { player.position.y = 1.7; player.velocityY = 0; }
  camera.position.copy(player.position);
  camera.rotation.set(pitch, yaw, 0);
}

function updateEnemies(dt) {
  for (const enemy of enemies) {
    const data = enemy.userData;
    const delta = player.position.clone().sub(enemy.position);
    delta.y = 0;
    const distance = delta.length();
    const toward = delta.normalize();
    enemy.lookAt(player.position.x, enemy.position.y, player.position.z);

    if (distance > 6) {
      const move = toward.clone().multiplyScalar((2.1 + data.strafe * 0.25) * dt);
      if (!blocked(enemy.position.x + move.x, enemy.position.z + move.z, 0.65)) enemy.position.add(move);
      else {
        const side = new THREE.Vector3(-toward.z, 0, toward.x).multiplyScalar(data.strafe * 1.8 * dt);
        if (!blocked(enemy.position.x + side.x, enemy.position.z + side.z, 0.65)) enemy.position.add(side);
      }
    }
    data.cooldown -= dt;
    if (distance < 25 && data.cooldown <= 0) {
      data.cooldown = 0.8 + Math.random() * 0.7;
      const hit = Math.random() < Math.min(0.72, 0.38 + (25 - distance) / 40);
      const origin = enemy.position.clone().add(new THREE.Vector3(0, 1.7, 0));
      const target = player.position.clone();
      if (!hit) target.add(new THREE.Vector3((Math.random()-.5)*3, (Math.random()-.5)*1.5, (Math.random()-.5)*3));
      tracer(origin, target, true);
      if (hit) {
        player.hp -= 7 + Math.floor(Math.random() * 5);
        document.querySelector('#hp').textContent = Math.max(0, player.hp);
        const damage = document.querySelector('#damage');
        damage.classList.remove('show');
        void damage.offsetWidth;
        damage.classList.add('show');
        if (player.hp <= 0) endRound(false);
      }
    }
  }
}

const map = document.querySelector('#minimap');
const mapCtx = map.getContext('2d');
function drawMap() {
  mapCtx.clearRect(0, 0, 180, 180);
  mapCtx.fillStyle = '#101720';
  mapCtx.fillRect(0, 0, 180, 180);
  mapCtx.fillStyle = '#46525e';
  colliders.forEach(c => mapCtx.fillRect(90+c.x*2.35-c.sx*1.17, 90+c.z*2.35-c.sz*1.17, c.sx*2.35, c.sz*2.35));
  mapCtx.fillStyle = '#ff6259';
  enemies.forEach(e => { mapCtx.beginPath(); mapCtx.arc(90+e.position.x*2.35, 90+e.position.z*2.35, 3, 0, 6.28); mapCtx.fill(); });
  mapCtx.fillStyle = '#68baff';
  mapCtx.beginPath();
  mapCtx.arc(90+player.position.x*2.35, 90+player.position.z*2.35, 4, 0, 6.28);
  mapCtx.fill();
}

function animate(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  if (started) {
    updatePlayer(dt);
    updateEnemies(dt);
    roundTime -= dt;
    if (roundTime <= 0) endRound(false);
    const sec = Math.max(0, Math.ceil(roundTime));
    document.querySelector('#timer').textContent = `${String(Math.floor(sec/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`;
  }
  for (let i = tracers.length-1; i >= 0; i--) {
    tracers[i].userData.life -= dt;
    if (tracers[i].userData.life <= 0) { scene.remove(tracers[i]); tracers.splice(i,1); }
  }
  drawMap();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

document.addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'KeyR') reload(); });
document.addEventListener('keyup', e => { keys[e.code] = false; });
document.addEventListener('mousemove', e => {
  if (document.pointerLockElement !== canvas) return;
  yaw -= e.movementX * 0.0022;
  pitch -= e.movementY * 0.0022;
  pitch = Math.max(-1.45, Math.min(1.45, pitch));
});
document.addEventListener('mousedown', e => { if (e.button === 0) shoot(); });
canvas.addEventListener('click', () => started && canvas.requestPointerLock());

document.querySelector('#play').addEventListener('click', () => {
  document.querySelector('#menu').classList.add('hidden');
  started = true;
  canvas.requestPointerLock();
});
document.addEventListener('pointerlockchange', () => {
  if (started && document.pointerLockElement !== canvas) {
    document.querySelector('#menu').classList.remove('hidden');
    document.querySelector('#play').textContent = 'RETOMAR MISSÃO';
  }
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
