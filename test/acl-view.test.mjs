import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePermissions, groupRules } from '../console/public/acl-view.js';

test('droits : +R-UD, +CRUDS, all, none', () => {
  assert.deepEqual(parsePermissions('+R-UD'), { R: '+', U: '-', D: '-' });
  assert.deepEqual(parsePermissions('-R'), { R: '-' });
  assert.deepEqual(parsePermissions('+CRUDS'), { C: '+', R: '+', U: '+', D: '+', S: '+' });
  assert.deepEqual(parsePermissions('none'), { R: '-', U: '-', C: '-', D: '-', S: '-' });
  assert.deepEqual(parsePermissions(''), {});
});

test('règles : un bloc par ressource, dans l’ordre de Grist (colonnes, tables, défaut, spéciales)', () => {
  const groups = groupRules([
    { table: '*SPECIAL', columns: 'AccessRules', formula: "user.Email == 'x@a.fr'", permissions: '+R', memo: 'm' },
    { table: '*', columns: '*', formula: '', permissions: '+CRUDS' },
    { table: 'Notes', columns: 'Titre', formula: 'True', permissions: '+R' },
    { table: 'Notes', columns: '*', formula: 'user.Access != OWNER', permissions: '-U' },
    { table: 'Notes', columns: '*', formula: '', permissions: '+R' },
  ]);
  assert.deepEqual(groups.map(g => g.kind), ['columns', 'table', 'default', 'special']);
  assert.equal(groups[1].rules.length, 2);
  assert.equal(groups[1].rules[1].everyone, true, 'condition vide : tous les autres');
  assert.equal(groups[3].special, 'accessRules');
  assert.equal(groups[3].rules[0].memo, 'm');
});
