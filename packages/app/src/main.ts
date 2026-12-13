// The page: one 3D view the character will stand in. Metres, Y up (glTF's units and axes). The renderer only draws —
// every value it shows will come from the core (docs/DESIGN.md §2).
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GridHelper, PerspectiveCamera, Scene, WebGPURenderer } from "three/webgpu";

const scene = new Scene();

// A 10 m floor in 1 m squares: room for a walk cycle's travel and a creature's body.
const grid = new GridHelper(10, 10, 0x8a9099, 0x3a3f46);
scene.add(grid);

// Framed for a standing adult: the eye at head height, looking at the chest.
const camera = new PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.05, 100);
camera.position.set(2.5, 1.6, 3.5);

const renderer = new WebGPURenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x1d2024);
document.body.append(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1, 0);
controls.update();

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// setAnimationLoop initialises the renderer before its first frame (WebGPU, or WebGL2 where the browser has none); if
// that fails there is nothing to draw with, so the page says so instead of staying blank.
renderer
  .setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
  })
  .catch((error: unknown) => {
    console.error(error);
    document.body.textContent = `The 3D view could not start: ${error instanceof Error ? error.message : String(error)}`;
    document.body.style.color = "#e8e8e8";
    document.body.style.font = "16px system-ui";
  });
