import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('D:/MinMaxH3/tools/browser-qa/node_modules/playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const logs = path.join(root, 'runtime/logs');
const account = JSON.parse(await fs.readFile(path.join(logs, 'qa-account.json'), 'utf8'));
const base = 'http://127.0.0.1:13000';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--disable-gpu'] });
const context = await browser.newContext({ storageState: path.join(logs, 'qa-browser-state.json'), viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if(message.type() === 'error') errors.push(message.text()); });
try {
  await page.goto(`${base}/zh/workspace/${account.projectId}/local-production`, { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: '编辑成片', exact: true }).click();
  await page.getByRole('button', { name: '导出视频', exact: true }).waitFor();
  await page.locator('video').first().waitFor();
  await page.screenshot({ path: path.join(logs, 'editor-desktop.png'), fullPage: true });
  const submitted = page.waitForResponse(response => response.url().endsWith('/editor/render') && response.request().method() === 'POST');
  const started = Date.now();
  await page.getByRole('button', { name: '导出视频', exact: true }).click();
  const response = await submitted;
  if(!response.ok()) throw new Error(await response.text());
  const taskId = (await response.json()).taskId;
  let completed = false;
  for(let attempt = 0; attempt < 600; attempt++) {
    const response = await context.request.get(`${base}/api/tasks/${taskId}`);
    if(!response.ok()) throw new Error(await response.text());
    const { task } = await response.json();
    if(task.status === 'failed') throw new Error(task.errorMessage);
    if(task.status === 'completed') { completed = true; break; }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  if(!completed) throw new Error('Editor render timed out');
  const download = page.getByRole('link', { name: '下载导出视频', exact: true });
  await download.waitFor({ timeout: 15000 });
  const href = new URL(await download.getAttribute('href'), base).href;
  const video = await context.request.get(href);
  if(!video.ok()) throw new Error(`Export is not downloadable: HTTP ${video.status()}`);
  const sample = path.join(root, 'data/local-production/validation/editor-export.mp4');
  await fs.writeFile(sample, await video.body());
  await page.screenshot({ path: path.join(logs, 'editor-export-complete.png'), fullPage: true });
  const report = { browser: 'Playwright / installed Edge', taskId, elapsedSeconds: (Date.now() - started) / 1000, outputUrl: href, file: sample, errors };
  await fs.writeFile(path.join(logs, 'editor-validation.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { await browser.close(); }
