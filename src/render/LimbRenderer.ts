import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { LimbSurface } from '../geometry/LimbSurface';
import type { InkStage, PoseParams } from '../types';

const VERT = /* glsl */ `
  varying vec2 vUvMm;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vUvMm = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosW = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUvMm;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  uniform sampler2D uInkAtlas;
  uniform vec2 uAtlasSizeMm;   // 图集覆盖的 (s 总长, 最大周长) mm
  uniform vec3 uSkinColor;
  uniform vec3 uLightDir;
  uniform float uInkGain;       // 墨水整体强度
  uniform float uStage;         // 0 fresh / 1 healed / 2 aged

  void main() {
    vec2 uvAtlas = vec2(vUvMm.x / uAtlasSizeMm.x, vUvMm.y / uAtlasSizeMm.y);
    vec4 ink = texture2D(uInkAtlas, uvAtlas);

    vec3 N = normalize(vNormalW);
    vec3 L = normalize(uLightDir);
    float diff = 0.55 + 0.45 * max(dot(N, L), 0.0);
    float rim = pow(1.0 - max(dot(N, normalize(cameraPosition - vPosW)), 0.0), 3.0);

    vec3 skin = uSkinColor * diff + rim * vec3(0.06, 0.03, 0.02);
    // 新鲜纹身：局部泛红；愈合/五年：色素位于皮下，做轻微散射感
    vec3 underTint = mix(vec3(0.18, 0.05, 0.05), vec3(0.05, 0.07, 0.09), step(0.5, uStage));
    float alpha = clamp(ink.a * uInkGain, 0.0, 1.0);
    // 纹理采样值本身已在 0..1（SRGBColorSpace 自动解码）
    vec3 inkCol = ink.rgb;
    vec3 col = mix(skin, mix(underTint, inkCol, 0.85), alpha);
    // 皮下散射：五年晕色更柔
    col += underTint * alpha * (0.12 + 0.1 * uStage);
    gl_FragColor = vec4(col, 1.0);
  }
`;

export interface RendererHandles {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  atlas: THREE.CanvasTexture;
  atlasCanvas: HTMLCanvasElement;
  updatePose: (pose: PoseParams) => void;
  setInkStage: (stage: InkStage) => void;
  dispose: () => void;
}

export function createLimbRenderer(
  container: HTMLElement,
  surface: LimbSurface,
  pose: PoseParams,
): RendererHandles {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf3ede6);

  const camera = new THREE.PerspectiveCamera(38, container.clientWidth / container.clientHeight, 1, 20000);
  camera.position.set(surface.length * 0.9, surface.length * 0.55, surface.length * 1.15);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, surface.length / 2, 0);
  controls.enableDamping = true;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a6a, 1.2));
  const dir = new THREE.DirectionalLight(0xffffff, 1.4);
  dir.position.set(400, 800, 600);
  scene.add(dir);

  // 材质空间图集：横向 s 全长，纵向最大周长
  const atlasW = 2048;
  const atlasH = Math.min(2048, Math.max(512, Math.round((atlasW * surface.maxPerimeter) / surface.meridianLength)));
  const atlasCanvas = document.createElement('canvas');
  atlasCanvas.width = atlasW;
  atlasCanvas.height = atlasH;
  const actx = atlasCanvas.getContext('2d')!;
  actx.clearRect(0, 0, atlasW, atlasH);
  const atlas = new THREE.CanvasTexture(atlasCanvas);
  atlas.flipY = false;
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.wrapS = THREE.ClampToEdgeWrapping;
  atlas.wrapT = THREE.RepeatWrapping;
  atlas.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const grid = surface.buildGrid();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(grid.positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(grid.uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(grid.indices, 1));
  geometry.computeVertexNormals();

  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uInkAtlas: { value: atlas },
      uAtlasSizeMm: { value: new THREE.Vector2(surface.meridianLength, surface.maxPerimeter) },
      uSkinColor: { value: new THREE.Color(0xd9a97e) },
      uLightDir: { value: new THREE.Vector3(0.4, 0.8, 0.5).normalize() },
      uInkGain: { value: 0.95 },
      uStage: { value: 1 },
    },
  });

  const mesh = new THREE.Mesh(geometry, material);
  scene.add(mesh);

  surface.fillPositions(grid.positions, grid.sValues, grid.thetaValues, pose);
  geometry.attributes.position.needsUpdate = true;
  geometry.computeVertexNormals();

  const updatePose = (p: PoseParams) => {
    surface.fillPositions(grid.positions, grid.sValues, grid.thetaValues, p);
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
  };

  const setInkStage = (stage: InkStage) => {
    material.uniforms.uStage.value = stage === 'fresh' ? 0 : stage === 'healed' ? 1 : 2;
    material.uniforms.uInkGain.value = stage === 'aged5y' ? 0.7 : 0.95;
  };

  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);

  let raf = 0;
  const loop = () => {
    controls.update();
    renderer.render(scene, camera);
    raf = requestAnimationFrame(loop);
  };
  loop();

  const dispose = () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
    controls.dispose();
    geometry.dispose();
    material.dispose();
    atlas.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };

  return {
    renderer,
    scene,
    camera,
    controls,
    mesh,
    material,
    atlas,
    atlasCanvas,
    updatePose,
    setInkStage,
    dispose,
  };
}

/** 把一张已变形的位图绘制进图集的指定材质坐标区域 */
export function paintIntoAtlas(
  atlasCanvas: HTMLCanvasElement,
  surface: LimbSurface,
  bitmap: ImageBitmap,
  region: { s0: number; sLength: number; vCenter: number; vHeight: number },
): void {
  const ctx = atlasCanvas.getContext('2d')!;
  const sx = (region.s0 / surface.meridianLength) * atlasCanvas.width;
  const sw = (region.sLength / surface.meridianLength) * atlasCanvas.width;
  const sy = (region.vCenter / surface.maxPerimeter) * atlasCanvas.height;
  const sh = (region.vHeight / surface.maxPerimeter) * atlasCanvas.height;
  ctx.drawImage(bitmap, sx, sy - sh / 2, sw, sh);
}

export function clearAtlas(atlasCanvas: HTMLCanvasElement): void {
  atlasCanvas.getContext('2d')!.clearRect(0, 0, atlasCanvas.width, atlasCanvas.height);
}
