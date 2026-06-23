import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// ---------------------------------------------------------------------------
// CALIBRATION KNOBS — tune these to match your physical pyramid
// ---------------------------------------------------------------------------
const CONFIG = {
  ringRadius: 4,     // how far each camera sits from the model
  ringHeight: 1.5,   // camera height (look-down angle onto the model)
  fov: 45,           // camera field of view
  quadSize: 0.55,    // size of each face image in the composite (0..1)
  quadOffset: 0.5,   // distance of each face from screen center
  rtSize: 1024,      // render-target resolution per face
  apexUp: true,      // true = pyramid point UP; false = point DOWN
  lockVerticalTilt: false, // true = turntable only (no up/down tilt)
  explodeSpread: 1.0,      // multiplies each part's own offset from center (amplifies natural layering)
  explodeGap: 0.3,         // minimum uniform outward push so central/coincident parts still clear
  explodeSpeed: 0.1,       // easing per frame toward the explode target (0..1)
  spinSpeed: 0.6,          // hands-free turntable speed, radians/second
  spinSpeedStep: 0.15,     // how much Arrow Up/Down nudges the turntable speed
  spinSpeedMax: 3.0,       // clamp for turntable speed magnitude
  snapDuration: 0.6,       // seconds for a snap-to-view animation
};

// ---------------------------------------------------------------------------
// Renderer — square canvas, centered, pure black
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
document.getElementById('app').appendChild(renderer.domElement);

function squareSize() { return Math.min(window.innerWidth, window.innerHeight); }
function resize() {
  const s = squareSize();
  renderer.setSize(s, s);
}
resize();
window.addEventListener('resize', resize);

// ---------------------------------------------------------------------------
// The ONE real scene (rendered four times per frame, from four angles)
// ---------------------------------------------------------------------------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000); // black = required for the illusion

// Lights
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const key = new THREE.DirectionalLight(0xffffff, 1.4);
key.position.set(3, 6, 4);
scene.add(key);
const fill = new THREE.DirectionalLight(0x88aaff, 0.5);
fill.position.set(-4, 2, -3);
scene.add(fill);

// Pivot group — OrbitControls input gets applied here so the OBJECT rotates
const pivot = new THREE.Group();
scene.add(pivot);

// Load your model, or fall back to a TorusKnot so it runs out of the box
const loader = new GLTFLoader();
loader.load(
  '/Clippy.glb',
  (gltf) => { frameAndAdd(gltf.scene); },
  undefined,
  () => {
    // No model.glb found → use a placeholder so you can test immediately
    const geo = new THREE.TorusKnotGeometry(0.7, 0.25, 200, 32);
    const mat = new THREE.MeshStandardMaterial({ color: 0x33ddff, metalness: 0.3, roughness: 0.2 });
    frameAndAdd(new THREE.Mesh(geo, mat));
  }
);

// Auto-center + auto-scale any model so it fits the view nicely
function frameAndAdd(obj) {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const scale = 2 / maxDim;            // normalize to ~2 units tall
  obj.scale.setScalar(scale);
  obj.position.sub(center.multiplyScalar(scale)); // recenter on origin
  pivot.add(obj);
  buildExplodeData(obj);
}

// ---------------------------------------------------------------------------
// Exploded view — press "E" to disassemble the model into its parts.
//   Each mesh moves outward from the model center along a fixed model-local
//   direction, so the explosion rotates together with the object and stays
//   coherent across all four pyramid faces. Assemblies (separate meshes)
//   explode; a single-mesh model has nothing to separate and stays put.
// ---------------------------------------------------------------------------
const explodeParts = []; // { mesh, originalPos, dirWorld, parentInv }
let explodeTarget = 0;   // 0 = assembled, 1 = fully exploded
let explodeAmount = 0;   // smoothed world-space displacement actually applied

function buildExplodeData(root) {
  pivot.updateMatrixWorld(true);
  const modelCenter = new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3());

  root.traverse((node) => {
    if (!node.isMesh) return;
    const partCenter = new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3());
    const offset = partCenter.sub(modelCenter); // world-space vector from model center
    const offsetLen = offset.length();
    const dirWorld = offsetLen < 1e-6
      ? new THREE.Vector3()
      : offset.multiplyScalar(1 / offsetLen); // unit outward direction
    explodeParts.push({
      mesh: node,
      originalPos: node.position.clone(),
      dirWorld,    // unit outward direction (model-local, rotates with the object)
      offsetLen,   // how far this part already sits from the model center
      parentInv: node.parent.matrixWorld.clone().invert(),
    });
  });
}

const _explodeA = new THREE.Vector3();
const _explodeB = new THREE.Vector3();
function applyExplode(factor) {
  for (const p of explodeParts) {
    // Per-part travel: parts already far from center move proportionally more
    // (clear layering), and the gap term guarantees even central parts (e.g.
    // Clippy's clip) pull clear instead of staying embedded in their neighbors.
    const dist = factor * (p.offsetLen * CONFIG.explodeSpread + CONFIG.explodeGap);
    // Convert the world-space displacement into the mesh's parent-local frame.
    // Transforming two points and subtracting cancels translation while
    // preserving the parent's rotation and scale.
    _explodeA.set(0, 0, 0).applyMatrix4(p.parentInv);
    _explodeB.copy(p.dirWorld).multiplyScalar(dist).applyMatrix4(p.parentInv).sub(_explodeA);
    p.mesh.position.copy(p.originalPos).add(_explodeB);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'e' || e.key === 'E') {
    explodeTarget = explodeTarget > 0.5 ? 0 : 1; // toggle assembled <-> exploded
  } else if (e.key === 't' || e.key === 'T' || e.code === 'Space') {
    e.preventDefault();
    spinning = !spinning; // flick to start / fist to stop
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    CONFIG.spinSpeed = Math.min(CONFIG.spinSpeed + CONFIG.spinSpeedStep, CONFIG.spinSpeedMax);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    CONFIG.spinSpeed = Math.max(CONFIG.spinSpeed - CONFIG.spinSpeedStep, -CONFIG.spinSpeedMax);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    snapToView(snapIndex + 1); // swipe right -> next canonical view
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    snapToView(snapIndex - 1); // swipe left -> previous canonical view
  } else if (e.key >= '1' && e.key <= '4') {
    snapToView(Number(e.key) - 1); // 1=front 2=iso 3=top 4=back
  }
});

// ---------------------------------------------------------------------------
// Four fixed cameras on a ring, 90° apart: front / right / back / left
// ---------------------------------------------------------------------------
function makeCam() {
  const c = new THREE.PerspectiveCamera(CONFIG.fov, 1, 0.1, 100); // aspect 1 (square)
  return c;
}
const camFront = makeCam(), camRight = makeCam(), camBack = makeCam(), camLeft = makeCam();

function placeCameras() {
  const r = CONFIG.ringRadius, h = CONFIG.ringHeight;
  const ring = [
    { cam: camFront, ang: 0 },
    { cam: camRight, ang: Math.PI / 2 },
    { cam: camBack,  ang: Math.PI },
    { cam: camLeft,  ang: -Math.PI / 2 },
  ];
  for (const { cam, ang } of ring) {
    cam.position.set(Math.sin(ang) * r, h, Math.cos(ang) * r);
    cam.lookAt(0, 0, 0);
  }
}
placeCameras();

// ---------------------------------------------------------------------------
// One render target per face (each holds that camera's image as a texture)
// ---------------------------------------------------------------------------
function makeRT() { return new THREE.WebGLRenderTarget(CONFIG.rtSize, CONFIG.rtSize); }
const rtFront = makeRT(), rtRight = makeRT(), rtBack = makeRT(), rtLeft = makeRT();

// ---------------------------------------------------------------------------
// Compositor: a flat scene that pastes the 4 textures into 4 rotated quads
// ---------------------------------------------------------------------------
const composScene = new THREE.Scene();
composScene.background = new THREE.Color(0x000000);
const composCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10);
composCam.position.z = 1;

const quadGeo = new THREE.PlaneGeometry(CONFIG.quadSize, CONFIG.quadSize);

// Map each face to a screen quadrant + the rotation that points its base outward.
// Flip the whole set by 180° when the pyramid apex points DOWN.
const flip = CONFIG.apexUp ? 0 : Math.PI;
const off = CONFIG.quadOffset;
const faces = [
  { rt: rtBack,  pos: [ 0,  off], rot: 0            }, // TOP    quadrant
  { rt: rtFront, pos: [ 0, -off], rot: Math.PI       }, // BOTTOM quadrant
  { rt: rtLeft,  pos: [-off,  0], rot: Math.PI / 2    }, // LEFT   quadrant
  { rt: rtRight, pos: [ off,  0], rot: -Math.PI / 2   }, // RIGHT  quadrant
];

for (const f of faces) {
  const mat = new THREE.MeshBasicMaterial({ map: f.rt.texture });
  const quad = new THREE.Mesh(quadGeo, mat);
  quad.position.set(f.pos[0], f.pos[1], 0);
  quad.rotation.z = f.rot + flip;
  composScene.add(quad);
}

// ---------------------------------------------------------------------------
// OrbitControls → drives a dummy camera; we copy its angles onto the pivot
// ---------------------------------------------------------------------------
const controlCam = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
controlCam.position.set(0, 0, 5);
const controls = new OrbitControls(controlCam, renderer.domElement);
controls.enablePan = false;
controls.enableZoom = true;          // wheel zoom -> we map it to ring radius
controls.rotateSpeed = 0.8;
controls.enableDamping = true;
controls.dampingFactor = 0.08;

// Zoom limits (these become the ring-radius limits)
controls.minDistance = 2;
controls.maxDistance = 12;

// Turntable-only mode: lock the vertical (polar) angle to the equator
if (CONFIG.lockVerticalTilt) {
  controls.minPolarAngle = Math.PI / 2;
  controls.maxPolarAngle = Math.PI / 2;
}

// ---------------------------------------------------------------------------
// Hands-free turntable (kiosk mode): a continuous auto-spin layered ON TOP of
// any manual orbit, so dragging still works while it spins. Space/T toggles it;
// Arrow Up/Down set the speed (negative = reverse). Frame-rate independent.
// ---------------------------------------------------------------------------
let spinning = false;
let spinAngle = 0;            // accumulated auto-spin, added to the orbit azimuth
const clock = new THREE.Clock();

// ---------------------------------------------------------------------------
// Snap-to-view (canonical poses): swipe / arrow keys jump between preset
// orientations. We animate the ORBIT angles (azimuth/polar) toward the target
// so manual orbit, turntable spin, and snapping all share one source of truth.
//   pol is measured from straight-up: PI/2 = level, ~0 = looking straight down.
// ---------------------------------------------------------------------------
const SNAP_VIEWS = [
  { name: 'front', az: 0,           pol: Math.PI / 2 },
  { name: 'iso',   az: Math.PI / 4, pol: Math.PI / 3 },
  { name: 'top',   az: 0,           pol: 0.05 },
  { name: 'back',  az: Math.PI,     pol: Math.PI / 2 },
];
let snapIndex = 0;
let snapping = false;
let snapT = 0;
let snapFrom = { az: 0, pol: Math.PI / 2 };

function snapToView(i) {
  snapIndex = ((i % SNAP_VIEWS.length) + SNAP_VIEWS.length) % SNAP_VIEWS.length;
  // Start from the CURRENT visible orientation (orbit azimuth + any spin) and
  // fold the spin into the orbit so there's no jump when we zero spinAngle.
  snapFrom = { az: controls.getAzimuthalAngle() + spinAngle, pol: controls.getPolarAngle() };
  spinning = false;
  spinAngle = 0;
  snapT = 0;
  snapping = true;
}

// Shortest-path angular interpolation (handles the +/-PI wrap on azimuth).
function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

// Position the orbit's dummy camera so getAzimuthalAngle/getPolarAngle == az/pol.
function setOrbitAngles(az, pol) {
  const r = controlCam.position.distanceTo(controls.target);
  const sinPol = Math.sin(pol);
  controlCam.position.set(
    controls.target.x + r * sinPol * Math.sin(az),
    controls.target.y + r * Math.cos(pol),
    controls.target.z + r * sinPol * Math.cos(az),
  );
}

// ---------------------------------------------------------------------------
// Render loop
//   1. Read OrbitControls angles and apply them to the OBJECT (pivot).
//   2. Map the orbit "zoom" distance onto the camera ring radius.
//   3. Render the scene once per face into its render target.
//   4. Composite the four textures to the screen.
// ---------------------------------------------------------------------------
function render() {
  requestAnimationFrame(render);
  const dt = clock.getDelta();

  // Snap-to-view: ease the orbit angles toward the chosen canonical pose.
  // Done BEFORE controls.update() so the new camera position takes effect.
  if (snapping) {
    snapT = Math.min(1, snapT + dt / CONFIG.snapDuration);
    const k = snapT * snapT * (3 - 2 * snapT); // smoothstep ease in/out
    const view = SNAP_VIEWS[snapIndex];
    setOrbitAngles(lerpAngle(snapFrom.az, view.az, k), THREE.MathUtils.lerp(snapFrom.pol, view.pol, k));
    if (snapT >= 1) snapping = false;
  }

  controls.update();

  // Hands-free turntable: accumulate auto-spin (frame-rate independent) and
  // layer it on top of any manual orbit so dragging still works while spinning.
  if (spinning) spinAngle += CONFIG.spinSpeed * dt;

  // 1) Drag rotates the model. Copy the orbit angles onto the pivot so all
  //    four cameras observe the exact same rotation (keeps faces in sync).
  pivot.rotation.y = controls.getAzimuthalAngle() + spinAngle;
  pivot.rotation.x = CONFIG.lockVerticalTilt
    ? 0
    : controls.getPolarAngle() - Math.PI / 2;

  // 2) Wheel zoom changes the orbit distance -> remap to the camera ring.
  CONFIG.ringRadius = controlCam.position.distanceTo(controls.target);
  placeCameras();

  // 2.5) Exploded view: ease toward the target amount and displace the parts.
  explodeAmount += (explodeTarget - explodeAmount) * CONFIG.explodeSpeed;
  if (explodeParts.length) applyExplode(explodeAmount);

  // 3) Render each viewing angle into its own texture.
  renderer.setRenderTarget(rtFront); renderer.render(scene, camFront);
  renderer.setRenderTarget(rtRight); renderer.render(scene, camRight);
  renderer.setRenderTarget(rtBack);  renderer.render(scene, camBack);
  renderer.setRenderTarget(rtLeft);  renderer.render(scene, camLeft);

  // 4) Paste the four textures into the four quadrants on screen.
  renderer.setRenderTarget(null);
  renderer.render(composScene, composCam);
}
render();