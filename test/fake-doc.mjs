// Un faux document Grist en mémoire : assez de tables et d'actions pour la console (AddTable, BulkAddRecord, AddRecord, UpdateRecord, fetchTable).
export function makeFakeDoc() {
  const tables = new Map();
  const meta = (name, cols = []) => { if (!tables.has(name)) tables.set(name, { cols, rows: [], next: 1 }); return tables.get(name); };
  const doc = {
    tables,
    fetchTable(name) {
      const t = tables.get(name);
      if (!t) throw new Error(`table inconnue : ${name}`);
      return structuredClone({ id: t.rows.map(r => r.id), ...Object.fromEntries(t.cols.map(c => [c, t.rows.map(r => r[c] ?? '')])) });
    },
    applyUserActions(actions) {
      const results = [];
      for (const [kind, name, a, b] of actions) {
        if (kind === 'AddTable') {
          tables.set(name, { cols: a.map(c => c.id), rows: [], next: 1 });
          meta('_grist_Tables', ['tableId']).rows.push({ id: tables.get('_grist_Tables').next++, tableId: name });
          continue;
        }
        // Un formulaire : une section « form » ; publier crée une ligne dans _grist_Shares et la relie à la section.
        if (kind === 'CreateViewSection') {
          const t = meta('_grist_Views_section', ['parentKey', 'shareOptions', 'shareRef']);
          const id = t.next++; t.rows.push({ id, parentKey: b, shareOptions: '', shareRef: 0 }); results.push({ sectionRef: id }); continue;
        }
        if (kind === 'UpdateRecord' && name === '_grist_Views_section' && b.shareOptions && JSON.parse(b.shareOptions).publish) {
          const sh = meta('_grist_Shares', ['linkId', 'options']); const shareId = sh.next++;
          sh.rows.push({ id: shareId, linkId: `link${shareId}`, options: '{"publish":true}' });
          Object.assign(meta('_grist_Views_section').rows.find(r => r.id === a), { ...b, shareRef: shareId }); continue;
        }
        const t = tables.get(name);
        if (!t) throw new Error(`table inconnue : ${name}`);
        if (kind === 'BulkAddRecord') a.forEach((_, i) => t.rows.push({ id: t.next++, ...Object.fromEntries(Object.keys(b).map(k => [k, b[k][i]])) }));
        else if (kind === 'AddRecord') t.rows.push({ id: t.next++, ...b });
        else if (kind === 'UpdateRecord') Object.assign(t.rows.find(r => r.id === a), b);
        else throw new Error(`action inconnue : ${kind}`);
      }
      return { retValues: results };
    },
    // Ce que fait le formulaire publié : ajoute une ligne dans une table.
    submit(tableId, fields) { tables.get(tableId).rows.push({ id: tables.get(tableId).next++, ...fields }); },
  };
  return doc;
}
