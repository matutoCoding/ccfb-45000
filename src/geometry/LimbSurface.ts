import { TAU, clamp, cosineInterp, gaussian, integrate, interpTable, invertMonotone, lerp } from './mathUtils';
import type { BodyModelParams, LimbKind, PoseParams } from '../types';

/** 曲面材质坐标点 */
export interface MaterialPoint {
  /** 轴向材质弧长 mm（静止姿态、沿轮廓的真实弧长） */
  s: number;
  /** 周向角 rad */
  theta: number;
}

/** 三维点 + 法向 */
export interface SurfaceSample {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

export interface LimbConfig {
  kind: LimbKind;
  length: number;
  /** 静止轮廓关键帧：[轴向分数, 半径mm] */
  profile: [number, number][];
  /** 弯曲关节所在轴向分数 */
  jointFraction: number;
  /** 弯曲中性半径 mm */
  bendRadius: number;
  /** 肌肉隆起关键帧：[轴向分数, 半宽(分数), 相对幅度] */
  muscles: [number, number, number][];
}

function radiusFromCircumference(c: number): number {
  return c / TAU;
}

/** 根据身高体重/围度生成肢体配置 */
export function buildLimbConfig(kind: LimbKind, p: BodyModelParams): LimbConfig {
  if (kind === 'lowerLeg') {
    const L = 0.246 * p.height;
    const rCalf = radiusFromCircumference(p.calfCircumference);
    const rAnkle = radiusFromCircumference(p.ankleCircumference);
    return {
      kind,
      length: L,
      profile: [
        [0.0, rCalf * 0.82],
        [0.12, rCalf * 0.95],
        [0.28, rCalf],
        [0.55, rCalf * 0.82],
        [0.8, lerp(rCalf, rAnkle, 0.7)],
        [1.0, rAnkle],
      ],
      jointFraction: 0,
      bendRadius: 85,
      muscles: [[0.28, 0.14, 0.14]],
    };
  }

  // arm（肩→腕整臂）与 forearm（肘→腕）
  const rUpper = radiusFromCircumference(p.armCircumference);
  const rFore = radiusFromCircumference(p.forearmCircumference);
  const rWrist = radiusFromCircumference(p.wristCircumference);
  const fullArm = kind === 'arm';
  const L = fullArm ? 0.332 * p.height : 0.146 * p.height;
  const profile: [number, number][] = fullArm
    ? [
        [0.0, rUpper * 1.06],
        [0.1, rUpper],
        [0.42, rUpper * 0.93],
        [0.5, lerp(rUpper, rFore, 0.5) * 0.86],
        [0.6, rFore],
        [0.85, rFore * 0.78],
        [1.0, rWrist],
      ]
    : [
        [0.0, lerp(rUpper, rFore, 0.5) * 0.9],
        [0.18, rFore],
        [0.65, rFore * 0.82],
        [1.0, rWrist],
      ];
  return {
    kind,
    length: L,
    profile,
    // 前臂关节在肘端：弯曲为整段刚体旋转；整臂的肘关节在中段走圆弧
    jointFraction: fullArm ? 0.5 : 0,
    bendRadius: 70,
    muscles: fullArm
      ? [
          [0.3, 0.11, 0.13],
          [0.63, 0.1, 0.09],
        ]
      : [[0.2, 0.16, 0.09]],
  };
}

/**
 * 参数化肢体曲面。
 *
 * 材质坐标 (s, θ)：
 *  - s 为静止姿态下沿子午线的真实弧长（mm）
 *  - 周向展开长度 v = r_rest(s)·θ（圆形截面的精确弧长）
 *
 * 弯曲/握拳只移动顶点，UV 永远绑定 (s, θ)，拓扑不变 → 贴图不撕裂。
 */
export class LimbSurface {
  readonly config: LimbConfig;
  readonly length: number;
  /** 材质坐标下的总子午线长度 */
  readonly meridianLength: number;
  /** 最大周长（用于展开图/画布尺寸） */
  readonly maxPerimeter: number;

  private readonly profileS: number[] = [];
  private readonly profileR: number[] = [];
  private readonly meridianS: number[] = [];
  private readonly meridianU: number[] = [];
  private readonly tableN = 480;

  constructor(config: LimbConfig) {
    this.config = config;
    this.length = config.length;
    for (const [f, r] of config.profile) {
      this.profileS.push(f * this.length);
      this.profileR.push(r);
    }
    // 子午线真实弧长表 u(sT) = ∫ sqrt(1+(dr/ds)^2) ds
    for (let i = 0; i <= this.tableN; i++) {
      const sT = (i / this.tableN) * this.length;
      this.meridianS.push(sT);
      const u = integrate((x) => Math.sqrt(1 + this.drRestDs(x) ** 2), 0, sT, 16);
      this.meridianU.push(u);
    }
    this.meridianLength = this.meridianU[this.meridianU.length - 1];
    let maxP = 0;
    for (let i = 0; i <= this.tableN; i++) {
      maxP = Math.max(maxP, TAU * this.restRadius((i / this.tableN) * this.length));
    }
    this.maxPerimeter = maxP;
  }

  /** 静止姿态半径（轮廓插值） */
  restRadius(sT: number): number {
    return interpTable(this.profileS, this.profileR, clamp(sT, 0, this.length));
  }

  private drRestDs(sT: number): number {
    const e = 0.5;
    return (this.restRadius(sT + e) - this.restRadius(sT - e)) / (2 * e);
  }

  /** 肌肉隆起带来的半径增益（握拳/绷紧） */
  private muscleBoost(sT: number, flex: number): number {
    let boost = 0;
    for (const [f, w, amp] of this.config.muscles) {
      boost += this.restRadius(sT) * amp * flex * gaussian(sT, f * this.length, w * this.length);
    }
    return boost;
  }

  /** 当前姿态下的半径 */
  radiusAt(sT: number, pose: PoseParams): number {
    const flex = pose.muscleFlex;
    return this.restRadius(sT) + this.muscleBoost(sT, flex);
  }

  /** 材质弧长 s → 几何轴向参数 sT */
  sToST(s: number): number {
    return invertMonotone(
      (x) => interpTable(this.meridianS, this.meridianU, x),
      clamp(s, 0, this.meridianLength),
      0,
      this.length,
      1e-8,
    );
  }

  /** 几何轴向参数 sT → 材质弧长 s */
  sTToS(sT: number): number {
    return interpTable(this.meridianS, this.meridianU, clamp(sT, 0, this.length));
  }

  private bendAngle(pose: PoseParams): number {
    return this.config.kind === 'lowerLeg' ? pose.kneeBend : pose.elbowBend;
  }

  /**
   * 中心线标架：返回 C(中心点)、切线 T、弯曲平面法向 N、副法向 B。
   * 弯曲 = 直段-圆弧-直段，切线连续，圆弧关于关节点居中。
   */
  private frame(sT: number, bend: number): { C: number[]; T: number[]; N: number[]; B: number[] } {
    const sB = this.config.jointFraction * this.length;

    // 关节位于端点（sB=0）：整段绕关节刚体旋转，无局部应变
    if (bend > 1e-9 && sB <= 0) {
      return {
        C: [sT * Math.sin(bend), sT * Math.cos(bend), 0],
        T: [Math.sin(bend), Math.cos(bend), 0],
        N: [Math.cos(bend), -Math.sin(bend), 0],
        B: [0, 0, 1],
      };
    }

    let rBend = this.config.bendRadius;
    // 保证圆弧不超出肢体两端
    const maxArc = 2 * Math.min(sB, this.length - sB);
    if (bend > 0) rBend = Math.min(rBend, maxArc / bend);
    const arcLen = rBend * bend;
    const sA = sB - arcLen / 2;
    const sE = sB + arcLen / 2;

    if (bend <= 1e-9 || sT <= sA) {
      return {
        C: [0, sT, 0],
        T: [0, 1, 0],
        N: [1, 0, 0],
        B: [0, 0, 1],
      };
    }
    if (sT >= sE) {
      const b = bend;
      const cEnd = [rBend * (1 - Math.cos(b)), sA + rBend * Math.sin(b), 0];
      const q = sT - sE;
      return {
        C: [cEnd[0] + q * Math.sin(b), cEnd[1] + q * Math.cos(b), 0],
        T: [Math.sin(b), Math.cos(b), 0],
        N: [Math.cos(b), -Math.sin(b), 0],
        B: [0, 0, 1],
      };
    }
    // 圆弧段
    const t = sT - sA;
    const beta = t / rBend;
    return {
      C: [rBend * (1 - Math.cos(beta)), sA + rBend * Math.sin(beta), 0],
      T: [Math.sin(beta), Math.cos(beta), 0],
      N: [Math.cos(beta), -Math.sin(beta), 0],
      B: [0, 0, 1],
    };
  }

  /** 材质坐标 → 三维表面点（含法向） */
  sample(s: number, theta: number, pose: PoseParams): SurfaceSample {
    const sT = this.sToST(s);
    const bend = this.bendAngle(pose);
    const { C, N, B } = this.frame(sT, bend);
    const r = this.radiusAt(sT, pose);
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const nx = ct * N[0] + st * B[0];
    const ny = ct * N[1] + st * B[1];
    const nz = ct * N[2] + st * B[2];
    return {
      x: C[0] + r * nx,
      y: C[1] + r * ny,
      z: C[2] + r * nz,
      nx,
      ny,
      nz,
    };
  }

  /** 展开：材质坐标 → 平面坐标 (u=轴向mm, v=周向mm)，周向为静止截面精确弧长 */
  flatten(s: number, theta: number): { u: number; v: number } {
    const sT = this.sToST(s);
    const r = this.restRadius(sT);
    return { u: s, v: r * theta };
  }

  /** 回贴：平面坐标 → 材质坐标（flatten 的精确逆映射） */
  unflatten(u: number, v: number): MaterialPoint {
    const sT = this.sToST(u);
    const r = this.restRadius(sT);
    return { s: u, theta: v / r };
  }

  /** s 处静止周长 mm */
  perimeterAt(s: number): number {
    return TAU * this.restRadius(this.sToST(s));
  }

  /** 弯曲后子午线相对伸长（用于显示皮肤拉伸百分比）；端点关节为刚体旋转，应变 0 */
  meridianStrain(s: number, pose: PoseParams): number {
    const sT = this.sToST(s);
    const bend = this.bendAngle(pose);
    if (bend <= 1e-9) return 0;
    const sB = this.config.jointFraction * this.length;
    if (sB <= 0 || sB >= this.length) return 0;
    let rBend = this.config.bendRadius;
    const maxArc = 2 * Math.min(sB, this.length - sB);
    rBend = Math.min(rBend, maxArc / bend);
    const arcLen = rBend * bend;
    const sA = sB - arcLen / 2;
    const sE = sB + arcLen / 2;
    if (sT <= sA || sT >= sE) return 0;
    // 中性层不变；表面纤维按距中性层距离线性应变，取截面平均幅度的一半作为展示值
    const r = this.radiusAt(sT, pose);
    return r / rBend / 2;
  }

  /**
   * 构建网格。UV 绑定材质坐标：u=s(mm), v=周向弧长(mm)，
   * 姿态变化时只更新 position，UV/索引不变。
   */
  buildGrid(sSeg = 180, thetaSeg = 128): {
    positions: Float32Array;
    uvs: Float32Array;
    indices: Uint32Array;
    sValues: Float32Array;
    thetaValues: Float32Array;
  } {
    const rows = sSeg + 1;
    const cols = thetaSeg + 1;
    const positions = new Float32Array(rows * cols * 3);
    const uvs = new Float32Array(rows * cols * 2);
    const sValues = new Float32Array(rows * cols);
    const thetaValues = new Float32Array(rows * cols);
    const indices = new Uint32Array(sSeg * thetaSeg * 6);

    for (let i = 0; i < rows; i++) {
      const sT = (i / sSeg) * this.length;
      const s = this.sTToS(sT);
      for (let j = 0; j < cols; j++) {
        const theta = (j / thetaSeg) * TAU;
        const idx = i * cols + j;
        sValues[idx] = s;
        thetaValues[idx] = theta;
        const { u, v } = this.flatten(s, theta);
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = v;
      }
    }
    let k = 0;
    for (let i = 0; i < sSeg; i++) {
      for (let j = 0; j < thetaSeg; j++) {
        const a = i * cols + j;
        const b = a + cols;
        indices[k++] = a;
        indices[k++] = b;
        indices[k++] = a + 1;
        indices[k++] = a + 1;
        indices[k++] = b;
        indices[k++] = b + 1;
      }
    }
    return { positions, uvs, indices, sValues, thetaValues };
  }

  /** 用当前姿态填充网格顶点位置（不改 UV/索引 → 不撕裂） */
  fillPositions(
    positions: Float32Array,
    sValues: Float32Array,
    thetaValues: Float32Array,
    pose: PoseParams,
  ): void {
    for (let i = 0; i < sValues.length; i++) {
      const p = this.sample(sValues[i], thetaValues[i], pose);
      positions[i * 3] = p.x;
      positions[i * 3 + 1] = p.y;
      positions[i * 3 + 2] = p.z;
    }
  }

  /** 接缝两端顶点的空间距离（理论上应为 0，验证用） */
  seamError(pose: PoseParams, sSeg = 90): number {
    let max = 0;
    for (let i = 0; i <= sSeg; i++) {
      const s = (i / sSeg) * this.meridianLength;
      const a = this.sample(s, 0, pose);
      const b = this.sample(s, TAU, pose);
      const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      max = Math.max(max, d);
    }
    return max;
  }
}

/** 围度测量值 → 半径（供 UI 显示） */
export function circumferenceToRadius(c: number): number {
  return radiusFromCircumference(c);
}

/** 轮廓关键帧之间用余弦插值生成平滑半径序列（导出给 Worker 用） */
export function profileRadiusAt(config: LimbConfig, sT: number): number {
  const xs = config.profile.map(([f]) => f * config.length);
  const ys = config.profile.map(([, r]) => r);
  return interpTable(xs, ys, clamp(sT, 0, config.length));
}

export { cosineInterp };
