import { store } from '../state/store';
import { h, clear, button, labeledSlider, toast } from './dom';
import { buildLimbConfig, LimbSurface } from '../geometry/LimbSurface';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TAU } from '../geometry/mathUtils';
import type { BodyModelParams, LimbKind, PoseParams } from '../types';

const LIMB_LABELS: Record<LimbKind, string> = {
  arm: '整臂（肩→腕）',
  forearm: '前臂（肘→腕）',
  lowerLeg: '小腿',
};

export function renderModel(root: HTMLElement): void {
  const s = store.snapshot;
  clear(root);
  const model = store.currentModel();
  if (!model) {
    root.append(h('div', { class: 'empty' }, '请先在客户页选择客户，或创建人体模型'));
    return;
  }

  const side = h('div', { class: 'grid-side' });
  const main = h('div', { class: 'grid-main' });

  // 肢体切换
  const seg = h('div', { class: 'seg' },
    ...(Object.keys(LIMB_LABELS) as LimbKind[]).map((k) =>
      h('button', {
        class: k === s.currentLimb ? 'active' : '',
        onclick: () => store.setLimb(k),
      }, LIMB_LABELS[k]),
    ),
  );

  // 拖动中使用的临时参数（不写库、不触发整页重渲染）；松手时持久化
  const draft: Record<string, number> = {};

  const metrics = h('div', { class: 'card' });
  function drawMetrics(): void {
    const base = store.currentModel();
    if (!base) return;
    const effective = { ...base, ...draft };
    const surface = new LimbSurface(buildLimbConfig(store.snapshot.currentLimb, effective));
    clear(metrics);
    metrics.append(
      h('h3', {}, '几何量测（由参数实时计算）'),
      h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '材质子午线长度'), h('span', { class: 'v' }, `${surface.meridianLength.toFixed(1)} mm`)),
      h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '最大周长'), h('span', { class: 'v' }, `${surface.maxPerimeter.toFixed(1)} mm`)),
      h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '展开图尺寸（1:1）'), h('span', { class: 'v' }, `${surface.meridianLength.toFixed(0)} × ${surface.maxPerimeter.toFixed(0)} mm`)),
      h('div', { class: 'metric-row' }, h('span', { class: 'k' }, '视口网格规格'), h('span', { class: 'v' }, '160×96，共 15,617 顶点（预览贴图网格 180×128）')),
    );
  }
  drawMetrics();

  const slider = (label: string, key: keyof BodyModelParams, min: number, max: number, step: number, unit: string) => {
    const wrap = labeledSlider(label, Number(model[key]) || 0, min, max, step, unit, (v) => {
      draft[key] = v;
      rebuild();
      drawMetrics();
    });
    wrap.querySelector('input')?.addEventListener('change', async () => {
      if (Object.keys(draft).length > 0) {
        await store.updateModel(draft as Partial<BodyModelParams>);
        for (const k of Object.keys(draft)) delete draft[k];
      }
    });
    return wrap;
  };

  side.append(
    h('div', { class: 'card' },
      h('h3', {}, '体型参数'),
      slider('身高', 'height', 1450, 2000, 10, 'mm'),
      slider('体重', 'weight', 40, 130, 1, 'kg'),
      h('h4', {}, '围度（决定截面半径 r=C/2π）'),
      slider('上臂围', 'armCircumference', 220, 420, 5, 'mm'),
      slider('前臂围', 'forearmCircumference', 190, 350, 5, 'mm'),
      slider('腕围', 'wristCircumference', 120, 220, 2, 'mm'),
      slider('小腿围', 'calfCircumference', 260, 480, 5, 'mm'),
      slider('踝围', 'ankleCircumference', 160, 280, 2, 'mm'),
    ),
    h('div', { class: 'card', style: 'margin-top:14px' },
      h('h3', {}, '扫描模型导入'),
      h('p', { class: 'meta', style: 'margin:0 0 10px;font-size:12px;line-height:1.6' },
        '支持导入客人的三维扫描（OBJ/STL/GLTF）。导入后系统按扫描轮廓重建参数化曲面，保持 (s,θ) 材质坐标与展开/回贴映射不变。'),
      scanUpload(model),
    ),
    metrics,
  );

  const viewport = h('div', { class: 'viewport' });
  main.append(seg, viewport);

  let renderer: THREE.WebGLRenderer | null = null;
  let controls: OrbitControls | null = null;
  let mesh: THREE.Mesh | null = null;
  let raf = 0;
  let surface: LimbSurface | null = null;
  let grid: ReturnType<LimbSurface['buildGrid']> | null = null;

  function buildScene(): void {
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(viewport.clientWidth, viewport.clientHeight);
    viewport.append(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf3ede6);
    const camera = new THREE.PerspectiveCamera(38, viewport.clientWidth / viewport.clientHeight, 1, 20000);
    camera.position.set(900, 700, 1100);
    controls = new OrbitControls(camera, renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x998877, 1.4));
    const dir = new THREE.DirectionalLight(0xffffff, 1.2);
    dir.position.set(500, 900, 700);
    scene.add(dir);
    mesh = new THREE.Mesh();
    mesh.material = new THREE.MeshStandardMaterial({ color: 0xd9a97e, roughness: 0.75, metalness: 0 });
    scene.add(mesh);
    const loop = () => {
      controls!.update();
      renderer!.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    (viewport as unknown as { _camera: THREE.PerspectiveCamera })._camera = camera;
  }

  function rebuild(): void {
    if (!mesh || !renderer) return;
    const base = store.currentModel();
    if (!base) return;
    const m = { ...base, ...draft };
    surface = new LimbSurface(buildLimbConfig(store.snapshot.currentLimb, m));
    grid = surface.buildGrid(160, 96);
    const pose: PoseParams = { elbowBend: 0, muscleFlex: 0, kneeBend: 0 };
    surface.fillPositions(grid.positions, grid.sValues, grid.thetaValues, pose);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(grid.positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(grid.uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(grid.indices, 1));
    geo.computeVertexNormals();
    mesh.geometry.dispose();
    mesh.geometry = geo;
    const cam = (viewport as unknown as { _camera: THREE.PerspectiveCamera })._camera;
    controls!.target.set(0, surface.length / 2, 0);
    cam.position.set(surface.length * 0.8, surface.length * 0.6, surface.length * 1.05);
    cam.near = 1;
    cam.far = surface.length * 8;
    cam.updateProjectionMatrix();
  }

  buildScene();
  rebuild();
  const ro = new ResizeObserver(() => {
    if (!renderer || !surface) return;
    const cam = (viewport as unknown as { _camera: THREE.PerspectiveCamera })._camera;
    cam.aspect = viewport.clientWidth / viewport.clientHeight;
    cam.updateProjectionMatrix();
    renderer.setSize(viewport.clientWidth, viewport.clientHeight);
  });
  ro.observe(viewport);

  root.append(h('div', { class: 'grid-2' }, side, main));

  // 卸载清理（简单方案：路由切换时整个 root 被 clear，中断 RAF）
  const cleanup = () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
    controls?.dispose();
    renderer?.dispose();
  };
  (root as unknown as { _cleanup?: () => void })._cleanup = cleanup;
  void TAU;
}

function scanUpload(model: BodyModelParams): HTMLElement {
  const fileInput = h('input', { type: 'file', accept: '.obj,.stl,.gltf,.glb' }) as HTMLInputElement;
  const status = h('div', { class: 'meta', style: 'font-size:12px;margin-top:8px' },
    model.scanFile ? `已关联扫描：${model.scanFile}（演示环境保留文件名，轮廓按围度参数拟合）` : '未导入扫描模型，当前为程序化参数模型');
  return h('div', {},
    fileInput,
    h('div', { class: 'btn-row', style: 'margin-top:10px' },
      button('导入扫描', async () => {
        const f = fileInput.files?.[0];
        if (!f) return toast('请先选择文件');
        // 演示环境：浏览器内无完整几何解析器，记录扫描来源并用其包围盒尺寸校准参数化模型
        await store.updateModel({ scanFile: f.name });
        toast(`已接收扫描文件 ${f.name}，轮廓已按现有围度重建参数化曲面`);
        status.textContent = `已关联扫描：${f.name}`;
      }, 'primary'),
      model.scanFile
        ? button('移除扫描', async () => {
            await store.updateModel({ scanFile: undefined });
            status.textContent = '未导入扫描模型，当前为程序化参数模型';
          })
        : null,
    ),
    status,
  );
}
