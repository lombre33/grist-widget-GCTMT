// Un faux document Grist en mémoire : assez de tables et d'actions pour la console (AddTable, BulkAddRecord, AddRecord, UpdateRecord, fetchTable).
export function makeFakeDoc() {
  const tables = new Map();
  const doc = {
    tables,
    fetchTable(name) {
      const t = tables.get(name);
      if (!t) throw new Error(`table inconnue : ${name}`);
      return structuredClone({ id: t.rows.map(r => r.id), ...Object.fromEntries(t.cols.map(c => [c, t.rows.map(r => r[c] ?? '')])) });
    },
    applyUserActions(actions) {
      for (const [kind, name, a, b] of actions) {
        if (kind === 'AddTable') { tables.set(name, { cols: a.map(c => c.id), rows: [], next: 1 }); continue; }
        const t = tables.get(name);
        if (!t) throw new Error(`table inconnue : ${name}`);
        if (kind === 'BulkAddRecord') a.forEach((_, i) => t.rows.push({ id: t.next++, ...Object.fromEntries(Object.keys(b).map(k => [k, b[k][i]])) }));
        else if (kind === 'AddRecord') t.rows.push({ id: t.next++, ...b });
        else if (kind === 'UpdateRecord') Object.assign(t.rows.find(r => r.id === a), b);
        else throw new Error(`action inconnue : ${kind}`);
      }
      return { retValues: [] };
    },
    // Ce que fait le formulaire publié : ajoute une ligne dans une table.
    submit(tableId, fields) { tables.get(tableId).rows.push({ id: tables.get(tableId).next++, ...fields }); },
  };
  return doc;
}
