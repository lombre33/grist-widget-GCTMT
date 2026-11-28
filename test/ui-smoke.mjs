// Essai de bout en bout dans un navigateur : la probe contre un faux Grist, puis la console qui reçoit la fiche.
// Demande Playwright et un serveur de démonstration déjà lancé : DEMO=1 PROBE_SECRET=x node console/server.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { installMock, makeScenario } from './mock-grist.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const base = process.env.GC_URL || 'http://localhost:8787';
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 700, height: 400 } });
const page = await ctx.newPage();
const problems = [];
page.on('console', m => { if (['error', 'warning'].includes(m.type())) problems.push(m.text()); });
page.on('pageerror', e => problems.push(e.message));
const scenario = makeScenario({ owner: true });
await installMock(page, scenario);
await page.addInitScript(() => localStorage.setItem('gc_lang', 'fr'));
await page.goto(`${base}/probe/index.html?console=${base}&key=${process.env.PROBE_SECRET || 'x'}&account=inventaire@dsi.gouv.fr`);

await page.locator('.p-tab').nth(1).click();
await page.getByText('Activer l’inventaire').click();
await page.waitForFunction(() => window.__applied.length === 3);
await page.getByText('Règles en place').waitFor();
scenario.invited = 'viewers';
await page.getByRole('button', { name: /J’ai invité le compte/ }).click();
await page.getByText('Inventaire actif').waitFor();
console.log('probe : installation de bout en bout ok');

const consolePage = await ctx.newPage();
await consolePage.setViewportSize({ width: 1360, height: 860 });
await consolePage.goto(`${base}/`);
await consolePage.getByText('Candidatures stages').first().waitFor();
assert.ok(await consolePage.getByText('docTest99').count() + await consolePage.getByText('Candidatures stages').count() > 0);
console.log('console : la fiche de la probe est visible');
assert.deepEqual(problems, []);
await browser.close();
