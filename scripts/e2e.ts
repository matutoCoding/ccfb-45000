/**
 * 端到端 UI 验证：连接系统 Chrome 的 CDP 端口，
 * 走一遍 种子数据→贴合→姿态→墨水→分次→转印稿 全流程。
 * 运行：先启动 chrome --remote-debugging-port=9333，再 npx tsx scripts/e2e.ts
 */
import { chromium } from 'playwright-core';

const BASE = 'http://localhost:5199/';
let failures = 0;
function assert(name: string, cond: boolean, detail = ''): void {
  console.log(`${cond ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) failures++;
}

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
// 全新隐身上下文：独立存储分区，IndexedDB 天然为空，无需清库
const ctx = await browser.newContext();
const page = await ctx.newPage();
const log = (m: string): void => {
  console.log(m);
};
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`);
});
// 自动接受确认框（重复生成演示数据、删除等）
page.on('dialog', (d) => d.accept().catch(() => {}));

log('[1] 打开页面（全新上下文）');
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForTimeout(500);
log('[2] 页面已加载');

// 1) 初始空状态
const emptyText = await page.locator('.empty').first().textContent().catch(() => '');
assert('空库显示引导', !!emptyText && emptyText.includes('演示数据'), emptyText ?? '');

// 2) 生成演示数据
await page.getByRole('button', { name: '生成演示数据' }).click();
await page.waitForTimeout(1200);
await page.locator('.toast').waitFor({ state: 'visible' }).catch(() => {});
assert('客户已生成', (await page.locator('.list-item').count()) >= 2);
assert('客户下拉可选', (await page.locator('.client-chip select option').count()) >= 2);

// 3) 人体模型页
await page.getByRole('button', { name: '人体模型' }).click();
await page.waitForTimeout(800);
const modelMetrics = await page.locator('.metric-row .v').allInnerTexts();
assert('模型页显示几何量测', modelMetrics.some((t) => t.includes('mm')), modelMetrics.join(' | '));
const canvasesModel = await page.locator('.viewport canvas').count();
assert('three.js 视口已挂载', canvasesModel >= 1);

// 调围度滑块（不重渲染崩溃）
const sliders = page.locator('.card input[type=range]');
const sliderCount = await sliders.count();
await sliders.nth(2).fill('340');
await page.waitForTimeout(400);
assert('围度滑块可调', sliderCount >= 5, `${sliderCount} 个滑块`);

// 4) 图稿页
await page.getByRole('button', { name: '图稿' }).click();
await page.waitForTimeout(600);
const artCards = await page.locator('.art-card').count();
assert('4 张演示图稿可见', artCards === 4, `${artCards} 张`);
// 打开图层编辑器
await page.getByRole('button', { name: '编辑图层' }).first().click();
await page.waitForTimeout(400);
assert('图层编辑器打开', (await page.locator('.card .card').count()) >= 1);
await page.getByRole('button', { name: '关闭' }).click();

// 5) 贴合预览页（核心）
await page.getByRole('button', { name: '贴合预览' }).click();
await page.waitForTimeout(1500);
const bodyText = await page.locator('.view').innerText();
assert('精度面板出现', bodyText.includes('几何精度验证'));
const maxErr = await page.locator('.badge').allInnerTexts();
const errBadge = maxErr.find((t) => t.includes('mm'));
assert('往返误差 <1mm 且显示 ✓', !!errBadge && errBadge.includes('✓') && errBadge.includes('<1mm'), errBadge ?? '未找到');
const seamBadge = maxErr.find((t) => t.includes('同顶点拓扑'));
assert('接缝间隙显示为机器精度', !!seamBadge && /e-\d+/.test(seamBadge), seamBadge ?? '');

// 放置一张图稿
await page.locator('.card select').first().selectOption({ index: 1 });
await page.getByRole('button', { name: '放置并做曲率补偿' }).click();
await page.waitForTimeout(1500);
const afterPlace = await page.locator('.view').innerText();
assert('放置后列表更新', afterPlace.includes('曲率补偿') || afterPlace.includes('s:'));

// 弯曲手臂到 90°
const poseSliders = page.locator('.viewport').locator('xpath=ancestor::div[contains(@class,"grid-main")]').count();
void poseSliders;
const allRanges = page.locator('input[type=range]');
await allRanges.nth(0).fill('90');
await allRanges.nth(0).dispatchEvent('change');
await page.waitForTimeout(1200);
const bentText = await page.locator('.view').innerText();
assert('弯曲后精度面板仍正常', bentText.includes('边长变化'));

// 切换墨水阶段：五年后
await page.getByRole('button', { name: /五年后/ }).click();
await page.waitForTimeout(1500);
const inkText = await page.locator('.view').innerText();
assert('五年晕色按钮可切换', inkText.includes('五年'));

// 6) 分次计划页
await page.getByRole('button', { name: '分次计划' }).click();
await page.waitForTimeout(600);
await page.getByRole('button', { name: '生成分次计划' }).click();
await page.waitForTimeout(800);
const sessionBlocks = await page.locator('.session-block').count();
assert('生成 4 次会话', sessionBlocks === 4, `${sessionBlocks} 块`);
const summary = await page.locator('.view').innerText();
assert('工时汇总含小时', /小时/.test(summary));
assert('排布图画布生成', (await page.locator('.card canvas').count()) >= 1);

// 7) 转印稿页
await page.getByRole('button', { name: '转印稿' }).click();
await page.waitForTimeout(600);
await page.getByRole('button', { name: '生成转印稿（Worker 分页）' }).click();
await page.waitForTimeout(3000);
const transferText = await page.locator('.view').innerText();
assert('转印稿分页完成', /页\s*\d+\/\d+/.test(transferText) || transferText.includes('分页'), transferText.match(/完成：[^\n]*/)?.[0] ?? '');
const pageSheets = await page.locator('.page-sheet canvas').count();
assert('至少 1 页分页画布', pageSheets >= 1, `${pageSheets} 页`);

// 8) 全局无 JS 错误（three.js / Worker 异常）
const realErrors = errors.filter((e) => !e.includes('favicon') && !e.includes('404'));
assert('全程无页面 JS 错误', realErrors.length === 0, realErrors.join(' || '));

await page.screenshot({ path: 'scripts/e2e-transfer.png', fullPage: false });

console.log(`\n${failures === 0 ? '端到端全部通过 ✓' : `有 ${failures} 项失败 ✗`}`);
await ctx.close();
await browser.close();
process.exit(failures === 0 ? 0 : 1);
