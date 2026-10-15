import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('D:/MinMaxH3/tools/browser-qa/node_modules/playwright-core');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const directory = path.join(root, 'runtime/logs');
const base = 'http://127.0.0.1:13000';
const accountFile = path.join(directory, 'qa-account.json');
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--disable-gpu'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const errors = [];
const failedRequests = [];
page.on('response', response => { if(response.status() >= 400) failedRequests.push({ url: response.url(), status: response.status() }); });
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if(message.type() === 'error') errors.push(message.text()); });
async function json(response) { if(!response.ok()) throw new Error(`${response.status()}: ${(await response.text()).slice(0,1000)}`); return response.json(); }
let account;
try { account = JSON.parse(await fs.readFile(accountFile, 'utf8')); } catch(error) { if(error.code !== 'ENOENT') throw error; }
try {
  if(!account) {
    account = { username: 'local-studio-demo', password: crypto.randomBytes(18).toString('base64url') };
    await json(await context.request.post(`${base}/api/auth/register`, { data: { name: account.username, password: account.password } }));
    await fs.writeFile(accountFile, JSON.stringify(account, null, 2));
  }
  const csrf = await json(await context.request.get(`${base}/api/auth/csrf`));
  await json(await context.request.post(`${base}/api/auth/callback/credentials`, { form: { username: account.username, password: account.password, csrfToken: csrf.csrfToken, callbackUrl: `${base}/zh/workspace`, json: 'true' } }));
  const session = await json(await context.request.get(`${base}/api/auth/session`));
  if(!session.user?.id) throw new Error('Local login did not produce a session');
  if(!account.projectId) {
    const created = await json(await context.request.post(`${base}/api/projects`, { data: { name: '本地漫剧验收样片', description: '全本地三镜头流程验收，可保留作操作示例' } }));
    account.projectId = created.project.id;
    const createdEpisode = await json(await context.request.post(`${base}/api/novel-promotion/${account.projectId}/episodes`, { data: { name: '屋顶的来信' } }));
    account.episodeId = createdEpisode.episode.id;
    await json(await context.request.patch(`${base}/api/novel-promotion/${account.projectId}/episodes/${account.episodeId}`, { data: { novelText: '傍晚，小林穿着蓝色外套站在城市屋顶。风吹动他的头发，他低头看着手中的信封。小林缓缓打开信，读到朋友的问候，脸上露出微笑。他把信收进口袋，抬头望向远处的晚霞。' } }));
    await fs.writeFile(accountFile, JSON.stringify(account, null, 2));
  }
  await page.goto(`${base}/zh/workspace/${account.projectId}/local-production`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: '本地漫剧生产', exact: true }).waitFor();
  await page.getByText('本地模型服务已连接', { exact: true }).waitFor({ timeout: 30000 });
  await page.getByRole('checkbox', { name: '选择屋顶的来信' }).check();
  if(!process.argv.includes('--no-plan')) {
    await page.getByRole('button', { name: '1. 生成分镜方案', exact: true }).click();
    const deadline = Date.now() + 5 * 60 * 1000;
    while(Date.now() < deadline) {
      const data = await json(await context.request.get(`${base}/api/novel-promotion/${account.projectId}/local-production`));
      const episode = data.episodes.find(item => item.id === account.episodeId);
      if(episode.task?.status === 'failed') throw new Error(episode.task.errorMessage);
      if(episode.task?.status === 'completed' && episode.plan) break;
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    await page.reload({ waitUntil: 'networkidle' });
  }
  await page.getByRole('button', { name: '编辑方案', exact: true }).click();
  await page.getByLabel('完整方案（可编辑）').waitFor();
  const plan = JSON.parse(await page.getByLabel('完整方案（可编辑）').inputValue());
  if(plan.shots.length !== 3) throw new Error('The local planner did not return three shots');
  await page.getByRole('button', { name: '保存方案与参考素材', exact: true }).click();
  await page.getByRole('button', { name: '保存方案与参考素材', exact: true }).waitFor();
  await page.screenshot({ path: path.join(directory, 'local-studio-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(directory, 'local-studio-mobile.png'), fullPage: true });
  const report = { browser: 'Playwright / installed Edge', reason: 'Browser plugin not available', flow: 'login -> local project -> local planning queue -> edit and save storyboard', url: page.url(), title: await page.title(), projectId: account.projectId, episodeId: account.episodeId, shots: plan.shots.length, errors };
  report.failedRequests = failedRequests;
  await fs.writeFile(path.join(directory, 'browser-qa.json'), JSON.stringify(report, null, 2));
  await context.storageState({ path: path.join(directory, 'qa-browser-state.json') });
  console.log(JSON.stringify(report));
} finally { await browser.close(); }
