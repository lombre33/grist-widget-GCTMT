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
        // Un formulaire : une section « form » sur une page ; publier = une ligne _grist_Shares, reliée à la page, et shareOptions sur la section.
        if (kind === 'CreateViewSection') {
          const t = meta('_grist_Views_section', ['parentKey', 'shareOptions', 'tableRef', 'parentId']);
          const pg = meta('_grist_Pages', ['viewRef', 'shareRef']);
          const id = t.next++; const viewRef = id + 100;
          t.rows.push({ id, parentKey: b, shareOptions: '', tableRef: name, parentId: viewRef });
          pg.rows.push({ id: pg.next++, viewRef, shareRef: 0 });
          results.push({ sectionRef: id, viewRef }); continue;
        }
        if (kind === 'UpdateRecord' && name === '_grist_Views') { meta('_grist_Views', ['name']); continue; }
        // Retirer une page : ses sections et sa ligne de _grist_Pages partent avec elle (les données restent dans la table).
        if (kind === 'RemoveRecord' && name === '_grist_Views') {
          const sec = tables.get('_grist_Views_section'); if (sec) sec.rows = sec.rows.filter(r => r.parentId !== a);
          const pg = tables.get('_grist_Pages'); if (pg) pg.rows = pg.rows.filter(r => r.viewRef !== a);
          continue;
        }
        if (kind === 'AddRecord' && name === '_grist_Shares') {
          const sh = meta('_grist_Shares', ['linkId', 'options']); const id = sh.next++; sh.rows.push({ id, ...b }); results.push(id); continue;
        }
        const t = tables.get(name);
        if (!t) throw new Error(`table inconnue : ${name}`);
        if (kind === 'BulkAddRecord') a.forEach((_, i) => t.rows.push({ id: t.next++, ...Object.fromEntries(Object.keys(b).map(k => [k, b[k][i]])) }));
        else if (kind === 'AddRecord') t.rows.push({ id: t.next++, ...b });
        else if (kind === 'UpdateRecord') Object.assign(t.rows.find(r => r.id === a), b);
        else if (kind === 'BulkRemoveRecord') t.rows = t.rows.filter(r => !a.includes(r.id));
        else throw new Error(`action inconnue : ${kind}`);
      }
      return { retValues: results };
    },
    // Ce que fait le formulaire publié : ajoute une ligne dans une table.
    submit(tableId, fields) { tables.get(tableId).rows.push({ id: tables.get(tableId).next++, ...fields }); },
  };
  return doc;
}
