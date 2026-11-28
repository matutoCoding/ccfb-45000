/** 关键页面视觉截图（人工核对渲染效果用） */
import { chromium } from 'playwright-core';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
const page = await ctx.newPage();
page.on('dialog', (d) => d.accept().catch(() => {}));

await page.goto('http://localhost:5199/', { waitUntil: 'networkidle' });
await page.getByRole('button', { name: '生成演示数据' }).click();
await page.waitForTimeout(1200);

await page.getByRole('button', { name: '贴合预览' }).click();
await page.waitForTimeout(1500);
await page.locator('.card select').first().selectOption({ index: 2 });
await page.getByRole('button', { name: '放置并做曲率补偿' }).click();
await page.waitForTimeout(1800);
// 弯曲 45°
const ranges = page.locator('input[type=range]');
await ranges.nth(0).fill('45');
await ranges.nth(0).dispatchEvent('change');
await page.waitForTimeout(1500);
await page.screenshot({ path: 'scripts/shot-preview-healed.png' });

await page.getByRole('button', { name: /五年后/ }).click();
await page.waitForTimeout(1800);
await page.screenshot({ path: 'scripts/shot-preview-aged5y.png' });

await page.getByRole('button', { name: '转印稿' }).click();
await page.waitForTimeout(600);
await page.getByRole('button', { name: '生成转印稿（Worker 分页）' }).click();
await page.waitForTimeout(3000);
await page.screenshot({ path: 'scripts/shot-transfer.png' });

await page.getByRole('button', { name: '分次计划' }).click();
await page.waitForTimeout(500);
await page.getByRole('button', { name: '生成分次计划' }).click();
await page.waitForTimeout(800);
await page.screenshot({ path: 'scripts/shot-sessions.png' });

console.log('截图已保存到 scripts/shot-*.png');
await ctx.close();
await browser.close();
