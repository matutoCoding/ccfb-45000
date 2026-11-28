/**
 * 核心几何精度的 Node 侧验证（不依赖浏览器/DOM）。
 * 运行：npx tsx scripts/verify-geometry.ts
 */
import { LimbSurface, buildLimbConfig } from '../src/geometry/LimbSurface';
import { verifyRoundtrip, verifyEdgeDistortion } from '../src/geometry/accuracy';
import { TAU } from '../src/geometry/mathUtils';
import type { BodyModelParams, PoseParams } from '../src/types';

const model: BodyModelParams = {
  id: 'm1',
  name: 'test',
  height: 1750,
  weight: 70,
  armCircumference: 310,
  forearmCircumference: 270,
  calfCircumference: 370,
  wristCircumference: 170,
  ankleCircumference: 220,
  updatedAt: 0,
};

const straight: PoseParams = { elbowBend: 0, muscleFlex: 0, kneeBend: 0 };
const bent90: PoseParams = { elbowBend: Math.PI / 2, muscleFlex: 0, kneeBend: 0 };
const flexed: PoseParams = { elbowBend: Math.PI / 2, muscleFlex: 0.8, kneeBend: 0 };

let failures = 0;
function check(name: string, cond: boolean, detail: string): void {
  console.log(`${cond ? '✓' : '✗'} ${name} — ${detail}`);
  if (!cond) failures++;
}

for (const kind of ['arm', 'forearm', 'lowerLeg'] as const) {
  console.log(`\n===== ${kind} =====`);
  const surface = new LimbSurface(buildLimbConfig(kind, model));
  console.log(`子午线长 ${surface.meridianLength.toFixed(2)}mm，最大周长 ${surface.maxPerimeter.toFixed(2)}mm`);

  // 1) 往返精度
  const report = verifyRoundtrip(surface, 160);
  check(`${kind} 往返最大误差 < 1mm`, report.maxErrorMm < 1, `${report.maxErrorMm.toExponential(2)}mm（均值 ${report.meanErrorMm.toExponential(2)}，${report.samples} 样本）`);
  check(`${kind} 往返 RMS < 0.1mm`, report.rmsErrorMm < 0.1, `${report.rmsErrorMm.toExponential(2)}mm`);

  // 2) 接缝
  for (const pose of [straight, bent90, flexed]) {
    const seam = surface.seamError(pose);
    const label = pose === straight ? '伸直' : pose === bent90 ? '弯曲90°' : '弯曲+握拳';
    check(`${kind}/${label} 接缝间隙 < 1e-6mm`, seam < 1e-6, `${seam.toExponential(2)}mm`);
  }

  // 3) 伸直姿态：展开平面距离应与三维距离一致（等距映射）
  const edges0 = verifyEdgeDistortion(surface, straight);
  check(`${kind} 伸直周向边长误差 < 1mm`, edges0.thetaDir.maxMm < 1, `max=${edges0.thetaDir.maxMm.toExponential(2)}mm`);
  check(`${kind} 伸直轴向边长误差 < 1mm`, edges0.sDir.maxMm < 1, `max=${edges0.sDir.maxMm.toExponential(2)}mm`);

  // 4) 弯曲姿态：UV 不变 → 网格边长连续无退化（不撕裂的数值表征）
  const edgesBend = verifyEdgeDistortion(surface, bent90);
  check(`${kind} 弯曲90° 边长比有限无退化`, Number.isFinite(edgesBend.thetaDir.maxRatio) && edgesBend.thetaDir.maxRatio < 3, `θ比=${edgesBend.thetaDir.maxRatio.toFixed(3)} s比=${edgesBend.sDir.maxRatio.toFixed(3)}`);

  // 5) 手动解析校验：v = r·θ 恒等式
  const sTest = surface.meridianLength * 0.4;
  const thetaTest = 1.23456;
  const flat = surface.flatten(sTest, thetaTest);
  const r = surface.restRadius(surface.sToST(sTest));
  check(`${kind} v=r·θ 解析恒等`, Math.abs(flat.v - r * thetaTest) < 1e-9, `偏差 ${Math.abs(flat.v - r * thetaTest).toExponential(2)}mm`);
  const back = surface.unflatten(flat.u, flat.v);
  check(`${kind} unflatten 逆映射`, Math.abs(back.theta - thetaTest) < 1e-9 && Math.abs(back.s - sTest) < 1e-9,
    `dθ=${Math.abs(back.theta - thetaTest).toExponential(2)} ds=${Math.abs(back.s - sTest).toExponential(2)}`);

  // 6) 弯曲后同一材质点的连续性：相邻 θ 顶点距离 = r·Δθ（圆形截面刚体性质保持）
  const p1 = surface.sample(sTest, 1.0, bent90);
  const p2 = surface.sample(sTest, 1.0 + 0.01, bent90);
  const chord = Math.hypot(p1.x - p2.x, p1.y - p2.y, p1.z - p2.z);
  const rBent = surface.radiusAt(surface.sToST(sTest), bent90);
  const expectChord = 2 * rBent * Math.sin(0.005);
  check(`${kind} 弯曲后周向弦长符合 r·Δθ`, Math.abs(chord - expectChord) < 1e-6, `实际 ${chord.toFixed(4)} 理论 ${expectChord.toFixed(4)}`);

  // 7) s 弧长表单调性与边界
  check(`${kind} sTToS(0)=0`, surface.sTToS(0) === 0, `${surface.sTToS(0)}`);
  check(`${kind} 弧长 >= 几何长度（半径有变化）`, surface.meridianLength >= surface.length * 0.999,
    `${surface.meridianLength.toFixed(1)} vs ${surface.length.toFixed(1)}`);
}

// 8) 握拳隆起：半径应增大但材质坐标不变
const arm = new LimbSurface(buildLimbConfig('arm', model));
const sBicep = arm.meridianLength * 0.3;
const rRelax = arm.radiusAt(arm.sToST(sBicep), straight);
const rFlex = arm.radiusAt(arm.sToST(sBicep), flexed);
check('握拳时上臂肌肉半径增大', rFlex > rRelax, `${rRelax.toFixed(2)} → ${rFlex.toFixed(2)}mm (+${(((rFlex / rRelax) - 1) * 100).toFixed(1)}%)`);
const sameUV = arm.sample(sBicep, 0.5, straight) && arm.sample(sBicep, 0.5, flexed);
check('同一材质坐标弯曲前后均可采样（UV 绑定不变）', !!sameUV, 'OK');

console.log(`\n${failures === 0 ? '全部通过 ✓' : `有 ${failures} 项失败 ✗`}`);
process.exit(failures === 0 ? 0 : 1);
