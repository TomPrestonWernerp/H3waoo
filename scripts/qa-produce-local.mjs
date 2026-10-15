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
const endpoint = `${base}/api/novel-promotion/${account.projectId}/local-production`;
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--disable-gpu'] });
const context = await browser.newContext({ storageState: path.join(logs, 'qa-browser-state.json'), viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
try {
  await page.goto(`${base}/zh/workspace/${account.projectId}/local-production`, { waitUntil: 'networkidle' });
  if(!process.argv.includes('--resume') && !process.argv.includes('--monitor')) {
    await page.getByRole('button', { name: '编辑方案', exact: true }).click();
    const editor = page.getByLabel('完整方案（可编辑）');
    const plan = JSON.parse(await editor.inputValue());
    plan.characters[0].description = 'A young Chinese man with short black hair, clear dark eyes, a blue zip-up coat and dark trousers. No sunglasses. Keep the same face and outfit in every shot.';
    plan.characters[0].voice = 'Dylan';
    plan.locations[0].description = 'An empty city rooftop with a low brick parapet at sunset, warm orange sky and purple distant skyline, clean comic line art.';
    const descriptions = [
      ['A young man in a blue coat stands on the rooftop holding a sealed white envelope in his hands, sunset city skyline behind him.', 'He looks down at the envelope, his short black hair moves gently in the breeze. Slow subtle camera push in.'],
      ['Medium close-up of the same young man in his blue coat, holding an opened white letter at chest height on the same sunset rooftop.', 'He carefully unfolds the letter, reads it and smiles gently. Keep the same face, hairstyle and blue coat. Slow camera movement.'],
      ['The same young man in his blue coat stands on the same rooftop, a folded letter near his coat pocket, warm sunset sky behind.', 'He puts the folded letter into his coat pocket, then raises his head toward the distant sunset and smiles. Gentle camera pull back.'],
    ];
    plan.shots.forEach((shot, index) => { shot.imagePrompt = descriptions[index][0]; shot.videoPrompt = descriptions[index][1]; shot.duration = 5; });
    await editor.fill(JSON.stringify(plan, null, 2));
    await page.getByLabel('小林角色参考图', { exact: true }).setInputFiles(path.join(root, 'data/local-production/validation/image-test.png'));
    await page.waitForFunction(() => document.querySelector('#local-plan-json')?.value.includes('references/'));
    await page.getByRole('button', { name: '保存方案与参考素材', exact: true }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent === '保存方案与参考素材' && !button.disabled));
  }
  let taskId;
  if(!process.argv.includes('--monitor')) {
    await page.getByRole('checkbox', { name: '选择屋顶的来信' }).check();
    await page.getByLabel('生成档位', { exact: true }).selectOption('quality');
    const submitted = page.waitForResponse(response => response.url() === endpoint && response.request().method() === 'POST');
    await page.getByRole('button', { name: '2. 按已保存方案批量生产 / 继续', exact: true }).click();
    const response = await submitted;
    if(!response.ok()) throw new Error(await response.text());
    taskId = (await response.json()).tasks[0].taskId;
  }
  const started = Date.now();
  let lastState = '';
  while(Date.now() - started < 90 * 60 * 1000) {
    const response = await context.request.get(endpoint);
    if(!response.ok()) throw new Error(`Status request failed: ${response.status()}`);
    const overview = await response.json();
    const episode = overview.episodes.find(item => item.id === account.episodeId);
    if(taskId && episode.task?.id !== taskId) { await new Promise(resolve => setTimeout(resolve, 1000)); continue; }
    const state = `${episode.task?.status}:${episode.task?.progress}`;
    if(state !== lastState) { console.log(state); lastState = state; }
    if(episode.task?.status === 'failed') throw new Error(episode.task.errorMessage);
    if(episode.task?.status === 'completed' && episode.outputUrl) {
      const report = { projectId: account.projectId, episodeId: account.episodeId, taskId: episode.task.id, elapsedSeconds: (Date.now() - started) / 1000, outputUrl: new URL(episode.outputUrl, base).href, quality: 'quality', shots: 3 };
      await fs.writeFile(path.join(logs, 'production-validation.json'), JSON.stringify(report, null, 2));
      await page.reload({ waitUntil: 'networkidle' });
      await page.screenshot({ path: path.join(logs, 'production-complete.png'), fullPage: true });
      console.log(JSON.stringify(report));
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 5000));
  }
} finally { await browser.close(); }
