// three.js 场景管理器：负责相机、光照、皮肤材质、网格更新。
// 与 React 解耦：React 只提供参数、姿态、图稿，场景负责渲染。

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { BodyParams } from '../core/anatomy.ts';
import { deriveLimb, surfaceNormal } from '../core/anatomy.ts';
import { buildSurfaceMesh } from '../core/mesh.ts';
import { deformSurfaceParam, type PoseState } from '../core/deform.ts';
import { inkLook, type InkState } from '../core/ink.ts';

export interface SkinMaterialOptions {
  skinTint: string;
  ink?: InkState;
  showWireframe?: boolean;
  showStretch?: boolean;
}

export interface ViewerOptions {
  params: BodyParams;
  pose: PoseState;
  uSpanDeg: number;
  vFrom: number;
  vTo: number;
  skin: SkinMaterialOptions;
  /** 是否显示展开网格线 */
  showMesh?: boolean;
  /** 额外叠加：旧纹身图（dataURL） */
  overlayTexture?: string | null;
  /** 叠加位置（参数域） */
  overlayRect?: { u0: number; u1: number; v0: number; v1: number } | null;
  /** 叠加层不透明度（覆盖全默认墨水透明度） */
  overlayOpacity?: number;
  /** 叠加层色调（用于旧纹身褪色感） */
  overlayTint?: string;
}

export class LimbViewer {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private mesh: THREE.Mesh | null = null;
  private wire: THREE.LineSegments | null = null;
  private overlay: THREE.Mesh | null = null;
  private overlayMat: THREE.MeshStandardMaterial | null = null;
  private overlayTex: THREE.Texture | null = null;
  private raf = 0;
  private ro: ResizeObserver;
  private disposed = false;
  private nu = 0;
  private nv = 0;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';

    this.scene = new THREE.Scene();
    this.scene.background = null;

    this.camera = new THREE.PerspectiveCamera(38, 1, 5, 5000);
    this.camera.position.set(-420, -640, 760);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 200;
    this.controls.maxDistance = 2200;
    this.controls.target.set(0, -280, 0);

    // 灯光：主光 + 侧补光 + 顶轮廓光，营造工作室布光
    const key = new THREE.DirectionalLight(0xffe9d0, 2.1);
    key.position.set(-1, -0.6, 1.2);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xa9c4e0, 0.9);
    fill.position.set(1.2, 0.3, 0.5);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffc98a, 1.1);
    rim.position.set(0.4, 0.8, -1.2);
    this.scene.add(rim);

    const hemi = new THREE.HemisphereLight(0x9ab0c8, 0x1a1410, 0.7);
    this.scene.add(hemi);

    const amb = new THREE.AmbientLight(0xffffff, 0.25);
    this.scene.add(amb);

    // 地面阴影盘（伪投影）
    const grid = new THREE.GridHelper(2400, 24, 0x3a322c, 0x251f1a);
    grid.position.y = -1400;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.35;
    this.scene.add(grid);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    this.animate();
  }

  private resize(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  /** 更新模型（参数 / 姿态 / 补片范围） */
  update(opts: ViewerOptions): void {
    const params = opts.params;
    const d = deriveLimb(params);
    const def = {
      u0: -(opts.uSpanDeg * Math.PI) / 360,
      u1: (opts.uSpanDeg * Math.PI) / 360,
      v0: opts.vFrom,
      v1: opts.vTo,
      nu: params.kind === 'arm' ? 97 : 105,
      nv: 129,
    };
    this.nu = def.nu;
    this.nv = def.nv;

    const restMesh = buildSurfaceMesh(d, def);
    const posed = deformSurfaceParam(d, opts.pose, def.nu, def.nv, def.u0, def.u1, def.v0, def.v1);

    if (!this.mesh) {
      this.buildMesh(def.nu, def.nv, opts);
    }
    this.applyGeometry(posed.pos, posed.nrm, restMesh.tri, opts);
    this.updateSkin(opts);

    if (opts.showMesh !== false) {
      this.updateWire(posed.pos, restMesh.tri);
    } else if (this.wire) {
      this.wire.visible = false;
    }

    this.updateOverlay(opts, posed.pos, restMesh.tri, new Float32Array(restMesh.par), d);
    this.controls.target.set(0, -d.length * 0.5, 0);
    this.frameCamera(d.length);
  }

  private framingDone = false;
  private frameCamera(len: number): void {
    if (this.framingDone) return;
    this.framingDone = true;
    this.camera.position.set(-len * 0.75, -len * 0.95, len * 1.35);
    this.controls.target.set(0, -len * 0.5, 0);
    this.controls.update();
  }

  private buildMesh(nu: number, nv: number, opts: ViewerOptions): void {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(nu * nv * 3);
    const nrm = new Float32Array(nu * nv * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(0), 1));

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(opts.skin.skinTint),
      roughness: 0.72,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    // 轻微边缘光遮蔽（近似）：用顶点色以外的方案
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  private applyGeometry(pos: Float32Array, nrm: Float32Array, tri: Uint32Array, opts: ViewerOptions): void {
    if (!this.mesh) return;
    const geo = this.mesh.geometry;
    const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
    (posAttr.array as Float32Array).set(pos as unknown as ArrayLike<number>);
    posAttr.needsUpdate = true;
    const nrmAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
    (nrmAttr.array as Float32Array).set(nrm as unknown as ArrayLike<number>);
    nrmAttr.needsUpdate = true;

    const idx = geo.getIndex();
    if (!idx || (idx.array as Uint32Array).length !== tri.length) {
      geo.setIndex(new THREE.BufferAttribute(tri.slice(), 1));
    } else {
      (idx.array as Uint32Array).set(tri as unknown as ArrayLike<number>);
      idx.needsUpdate = true;
    }
    geo.computeBoundingSphere();
    void opts;
  }

  private updateSkin(opts: ViewerOptions): void {
    if (!this.mesh) return;
    const mat = this.mesh.material as THREE.MeshStandardMaterial;
    mat.color.set(opts.skin.skinTint);
    mat.wireframe = opts.skin.showWireframe ?? false;
    mat.roughness = opts.skin.ink && opts.skin.ink.ageYears < 0.1 ? 0.55 : 0.72;
  }

  private updateWire(pos: Float32Array, tri: Uint32Array): void {
    if (!this.wire) {
      const geo = new THREE.BufferGeometry();
      this.wire = new THREE.LineSegments(
        geo,
        new THREE.LineBasicMaterial({ color: 0x4a4038, transparent: true, opacity: 0.35 }),
      );
      this.scene.add(this.wire);
    }
    this.wire.visible = true;
    // 只画每隔若干行的轮廓线，避免太密
    const edges: number[] = [];
    const nu = this.nu;
    const nv = this.nv;
    const stepU = Math.max(1, Math.floor(nu / 12));
    const stepV = Math.max(1, Math.floor(nv / 24));
    for (let j = 0; j < nv - 1; j += stepV) {
      for (let i = 0; i < nu - 1; i++) {
        const a = j * nu + i;
        const b = a + 1;
        edges.push(pos[a * 3], pos[a * 3 + 1], pos[a * 3 + 2], pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]);
      }
    }
    for (let i = 0; i < nu; i += stepU) {
      for (let j = 0; j < nv - 1; j += 1) {
        const a = j * nu + i;
        const b = a + nu;
        edges.push(pos[a * 3], pos[a * 3 + 1], pos[a * 3 + 2], pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]);
      }
    }
    const geo = this.wire.geometry;
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(edges), 3));
    geo.computeBoundingSphere();
    void tri;
  }

  private updateOverlay(
    opts: ViewerOptions,
    pos: Float32Array,
    tri: Uint32Array,
    par: Float32Array,
    d: ReturnType<typeof deriveLimb>,
  ): void {
    if (!opts.overlayTexture || !opts.overlayRect) {
      if (this.overlay) this.overlay.visible = false;
      return;
    }
    // 叠加一个"贴片"网格：截取参数域矩形内的三角形
    if (!this.overlay) {
      const geo = new THREE.BufferGeometry();
      const mat = new THREE.MeshStandardMaterial({
        transparent: true,
        roughness: 0.6,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.overlay = new THREE.Mesh(geo, mat);
      this.overlayMat = mat;
      this.overlay.renderOrder = 2;
      this.scene.add(this.overlay);
    }
    if (opts.overlayTexture !== this.lastOverlayUrl) {
      this.lastOverlayUrl = opts.overlayTexture;
      if (this.overlayTex) this.overlayTex.dispose();
      const tex = new THREE.TextureLoader().load(opts.overlayTexture);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      this.overlayTex = tex;
      if (this.overlayMat) {
        this.overlayMat.map = tex;
        this.overlayMat.needsUpdate = true;
      }
    }
    if (this.overlayMat) {
      if (opts.overlayOpacity !== undefined) {
        this.overlayMat.opacity = opts.overlayOpacity;
      } else if (opts.skin.ink) {
        const look = inkLook(opts.skin.ink);
        this.overlayMat.opacity = Math.min(1, look.alpha + 0.1);
      }
      this.overlayMat.color.set(opts.overlayTint ?? '#ffffff');
    }

    const rect = opts.overlayRect;
    const uv: number[] = [];
    const ppos: number[] = [];
    const idx: number[] = [];
    const map = new Map<number, number>();
    const nu = this.nu;
    const nv = this.nv;
    for (let t = 0; t < tri.length; t += 3) {
      const ids = [tri[t], tri[t + 1], tri[t + 2]];
      const us = ids.map((id) => par[id * 2]);
      const vs = ids.map((id) => par[id * 2 + 1]);
      const cu = (us[0] + us[1] + us[2]) / 3;
      const cv = (vs[0] + vs[1] + vs[2]) / 3;
      if (cu < rect.u0 || cu > rect.u1 || cv < rect.v0 || cv > rect.v1) continue;
      for (const id of ids) {
        let ni = map.get(id);
        if (ni === undefined) {
          ni = ppos.length / 3;
          map.set(id, ni);
          ppos.push(pos[id * 3], pos[id * 3 + 1], pos[id * 3 + 2]);
          // UV：参数域矩形映射到 [0,1]，注意 y 翻转
          const uu = (par[id * 2] - rect.u0) / (rect.u1 - rect.u0);
          const vv = (par[id * 2 + 1] - rect.v0) / (rect.v1 - rect.v0);
          uv.push(uu, 1 - vv);
        }
        idx.push(ni);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ppos), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.overlay.geometry.dispose();
    this.overlay.geometry = geo;
    this.overlay.visible = true;
    void nu;
    void nv;
    void d;
    void surfaceNormal;
  }

  private lastOverlayUrl: string | null = null;

  setShowMesh(v: boolean): void {
    if (this.wire) this.wire.visible = v;
  }

  screenshot(): string {
    return this.renderer.domElement.toDataURL('image/png');
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.mesh?.geometry.dispose();
    (this.mesh?.material as THREE.Material | undefined)?.dispose();
    this.overlay?.geometry.dispose();
    this.overlayMat?.dispose();
    this.overlayTex?.dispose();
    this.wire?.geometry.dispose();
    (this.wire?.material as THREE.Material | undefined)?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.scene.clear();
  }
}
