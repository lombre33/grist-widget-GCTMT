// Où la version locale garde ses fichiers : dans le profil de la personne, jamais dans le dépôt.
//  Windows : %APPDATA%\gctmt · macOS : ~/Library/Application Support/gctmt · Linux : $XDG_CONFIG_HOME/gctmt (sinon ~/.config/gctmt).
// GCTMT_HOME remplace ce dossier (essais). Le dossier est créé en 0700, les fichiers écrits en 0600 (lisibles par la seule personne), par renommage (jamais à moitié écrits).
import { readFile, writeFile, mkdir, rename, chmod, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export function configDir(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.GCTMT_HOME) return path.resolve(env.GCTMT_HOME);
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'gctmt');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'gctmt');
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'gctmt');
}

export function createStore(dir) {
  const file = name => path.join(dir, name);
  async function read(name, fallback) {
    try { return JSON.parse(await readFile(file(name), 'utf8')); } catch { return fallback; }
  }
  async function write(name, value) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700).catch(() => {});
    const tmp = `${file(name)}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    await rename(tmp, file(name));
    await chmod(file(name), 0o600).catch(() => {});
  }
  const remove = name => rm(file(name), { force: true });
  return { dir, read, write, remove, path: file };
}

// La clé ne revient jamais vers la page : seulement ses 4 derniers caractères, pour la reconnaître.
export const keyHint = key => (key ? `…${String(key).slice(-4)}` : null);
