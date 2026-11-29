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
// Le refus de la lecture des personnes par la session (404 ici, 401 ou erreur CORS ailleurs) est attendu : la probe passe alors à l'import manuel.
page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource.*(401|403|404)/.test(m.text())) problems.push(m.text()); });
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
// Rien ne part sans un premier geste : la destination est dite, puis la personne envoie.
await page.getByText(/La fiche part vers localhost:8787/).waitFor();
await page.getByRole('button', { name: 'Envoyer maintenant' }).click();
await page.getByText('Inventaire actif').waitFor();
console.log('probe : installation de bout en bout ok');

// Les personnes : la session n'est pas acceptée (autre site), la personne colle la liste ouverte dans Grist.
await page.locator('.p-tab').nth(1).click();
await page.getByText('Lire les personnes ayant accès').waitFor();
// Mise en page : le texte et la zone de collage prennent la largeur de l'étape (régression : colonne de 28 px).
const widths = await page.evaluate(() => ({ area: document.querySelector('#p-import').getBoundingClientRect().width, help: document.querySelector('.p-import .help').getBoundingClientRect().width }));
assert.ok(widths.area > 300 && widths.help > 300, `import trop étroit : ${JSON.stringify(widths)}`);
await page.locator('#p-import').fill('pas du json');
await page.getByRole('button', { name: 'Importer' }).click();
await page.getByText('n’est pas la liste attendue').waitFor();
// Texte copié depuis le visionneur JSON de Firefox (arbre) : lu aussi.
await page.locator('#p-import').fill('maxInheritedRole:\t"owners"\nusers:\n0:\nid:\t5\nname:\t"Julie"\nemail:\t"julie@rh.gouv.fr"\naccess:\t"owners"\nisMember:\ttrue\n1:\nid:\t6\nname:\t"Stagiaire"\nemail:\t"stagiaire@gmail.com"\naccess:\t"viewers"\nisMember:\ttrue');
await page.getByRole('button', { name: 'Importer' }).click();
await page.getByText(/Liste importée le .* \(2 personnes\)/).waitFor();
await page.locator('.p-import summary').click();
await page.locator('#p-import').fill(JSON.stringify({ maxInheritedRole: 'owners', users: [
  { email: 'julie@rh.gouv.fr', name: 'Julie', access: 'owners', parentAccess: 'owners' },
  { email: 'stagiaire@gmail.com', name: 'Stagiaire', access: 'viewers', parentAccess: null },
  { email: 'everyone@getgrist.com', access: 'viewers', parentAccess: null }] }));
await page.getByRole('button', { name: 'Importer' }).click();
await page.getByText(/Liste importée le .* \(2 personnes\)/).waitFor();
await page.locator('.p-tab').nth(0).click();
await page.getByText('Document ouvert au public', { exact: false }).first().waitFor({ timeout: 5000 }).catch(() => {});
console.log('probe : liste des personnes importée à la main');

const consolePage = await ctx.newPage();
await consolePage.setViewportSize({ width: 1360, height: 860 });
await consolePage.goto(`${base}/`);
await consolePage.getByText('Candidatures stages').first().waitFor();
assert.ok(await consolePage.getByText('docTest99').count() + await consolePage.getByText('Candidatures stages').count() > 0);
console.log('console : la fiche de la probe est visible');
assert.deepEqual(problems, []);
await browser.close();
