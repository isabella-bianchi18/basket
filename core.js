// Basket core: the list's rules, with no screen and no storage. ui.js draws it and saves it.
// One list of items; the array order is the display order (needed and checked-off items share it).
(function (root) {
  'use strict';
  const VERSION = 1;

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  // Text as she typed it, minus spaces at the ends and runs of spaces.
  function clean(s) { return String(s == null ? '' : s).trim().replace(/\s+/g, ' '); }
  // For comparing names: case and extra spaces don't count.
  function norm(s) { return clean(s).toLowerCase(); }
  // Every bit of typed text goes through this before it is put into the page (SPEC G-35).
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function newDb() { return { version: VERSION, items: [], stores: [], cats: [], recipes: [], meta: { tab: 'all' } }; }

  // Accepts whatever was saved (or nothing) and returns a well-formed list. Bad rows are dropped, not fatal.
  function sanitize(raw) {
    const db = newDb();
    if (!raw || typeof raw !== 'object') return db;
    const seen = new Set();
    const okId = id => typeof id === 'string' && id && !seen.has(id);
    (Array.isArray(raw.stores) ? raw.stores : []).forEach(s => {
      if (!s || !okId(s.id) || !clean(s.name)) return;
      seen.add(s.id); db.stores.push({ id: s.id, name: clean(s.name) });
    });
    (Array.isArray(raw.cats) ? raw.cats : []).forEach(c => {
      if (!c || !okId(c.id) || !clean(c.name)) return;
      seen.add(c.id); db.cats.push({ id: c.id, name: clean(c.name) });
    });
    const storeIds = new Set(db.stores.map(s => s.id)), catIds = new Set(db.cats.map(c => c.id));
    (Array.isArray(raw.items) ? raw.items : []).forEach(it => {
      if (!it || !clean(it.name)) return;
      const id = okId(it.id) ? it.id : uid();
      seen.add(id);
      const stores = [...new Set(Array.isArray(it.stores) ? it.stores : [])].filter(x => storeIds.has(x));
      db.items.push({ id, name: clean(it.name), qty: clean(it.qty), notes: clean(it.notes), checked: it.checked === true,
        stores, cat: catIds.has(it.cat) ? it.cat : null });
    });
    (Array.isArray(raw.recipes) ? raw.recipes : []).forEach(r => {
      if (!r || !clean(r.name)) return;
      const id = okId(r.id) ? r.id : uid();
      seen.add(id);
      db.recipes.push({ id, name: clean(r.name), ings: cleanIngs(r.ings) });
    });
    const tab = raw.meta && raw.meta.tab;
    db.meta.tab = tab === 'all' || storeIds.has(tab) ? tab : 'all';
    return db;
  }

  function indexOf(db, id) { return db.items.findIndex(x => x.id === id); }
  function find(db, id) { return db.items.find(x => x.id === id) || null; }

  // G-19: new items go to the top of Needed. An empty name adds nothing.
  function addItem(db, f) {
    const name = clean(f && f.name);
    if (!name) return null;
    // G-20: adding in a store tab tags that store; adding in All stores starts with no store.
    // f.everyStore (the add row in All stores, G-20): tag every current store.
    const stores = f.tab === 'all' && f.everyStore ? db.stores.map(s => s.id)
      : f.tab && f.tab !== 'all' && db.stores.some(s => s.id === f.tab) ? [f.tab] : [];
    const cat = f.cat && db.cats.some(c => c.id === f.cat) ? f.cat : null; // the add row's "Aisle" chip
    const it = { id: uid(), name, qty: clean(f.qty), notes: clean(f.notes), checked: false, stores, cat };
    db.items.unshift(it);
    return it;
  }

  // G-24: checking off moves an item to the top of Checked off; bringing it back moves it to the top of Needed.
  function setChecked(db, id, on) {
    const i = indexOf(db, id);
    if (i < 0) return false;
    const it = db.items[i];
    on = !!on;
    if (it.checked === on) return false;
    db.items.splice(i, 1);
    it.checked = on;
    if (on) it.qty = ''; // ticking an item off clears its quantity (next time she adds the amount she needs then)
    if (on) { const fc = db.items.findIndex(x => x.checked); db.items.splice(fc < 0 ? db.items.length : fc, 0, it); }
    else db.items.unshift(it);
    return true;
  }

  // How long a toast (and its Undo) stays up, and the window for taking back a mistaken tick.
  const UNDO_MS = 5000;
  // DECISION 14:07: a tap on the tick circle. Ticking off clears the qty; unticking the same item within UNDO_MS
  // puts it back. `last` is what the previous tick remembered (kept by the screen, not saved); returns the new one.
  function toggleChecked(db, id, last, now) {
    const it = find(db, id); if (!it) return { changed: false, last };
    const was = { id, qty: it.qty, index: indexOf(db, id), at: now };
    if (!setChecked(db, id, !it.checked)) return { changed: false, last };
    if (it.checked) return { changed: true, last: was };
    // a mis-tap undone in time: exactly as it was, qty and place in the list included. Any later way back
    // (a late untick, a hint, re-adding it) finds the qty already cleared by the tick.
    if (last && last.id === id && now - last.at < UNDO_MS && !it.qty) {
      it.qty = last.qty;
      db.items.splice(indexOf(db, id), 1); db.items.splice(Math.min(last.index, db.items.length), 0, it);
    }
    return { changed: true, last: null };
  }

  // G-25: the edit popup. An empty name can't be saved (returns false and changes nothing).
  function updateItem(db, id, f) {
    const it = find(db, id), name = clean(f && f.name);
    if (!it || !name) return false;
    renameInRecipes(db, it.name, name);
    it.name = name; it.qty = clean(f.qty); it.notes = clean(f.notes);
    // one tick box per store; only stores that exist, kept in tab order
    if (f.cat !== undefined) it.cat = f.cat && db.cats.some(c => c.id === f.cat) ? f.cat : null;
    if (Array.isArray(f.stores)) it.stores = db.stores.filter(s => f.stores.indexOf(s.id) >= 0).map(s => s.id);
    return true;
  }

  // G-27: delete straight away; the returned note is what Undo needs to put it back exactly where it was.
  function deleteItem(db, id) {
    const i = indexOf(db, id);
    if (i < 0) return null;
    const it = db.items.splice(i, 1)[0];
    return { item: JSON.parse(JSON.stringify(it)), index: i };
  }
  function restoreItem(db, note) {
    if (!note || !note.item || find(db, note.item.id)) return false;
    db.items.splice(Math.min(note.index, db.items.length), 0, note.item);
    return true;
  }

  // ---- stores (G-6 to G-14): a store is a tag on items; All stores shows every item ----
  function storeById(db, id) { return db.stores.find(s => s.id === id) || null; }
  // Returns the new store, or { problem } when the name is empty or already used.
  function addStore(db, name) {
    name = clean(name);
    if (!name) return { problem: 'The name is missing.' };
    if (db.stores.some(s => norm(s.name) === norm(name))) return { problem: 'There is already a store called ' + name + '.' };
    const s = { id: uid(), name };
    db.stores.push(s);
    return s;
  }
  function renameStore(db, id, name) {
    const s = storeById(db, id); name = clean(name);
    if (!s) return { problem: 'That store is gone.' };
    if (!name) return { problem: 'The name is missing.' };
    if (db.stores.some(x => x !== s && norm(x.name) === norm(name))) return { problem: 'There is already a store called ' + name + '.' };
    s.name = name;
    return s;
  }
  // G-12: deleting a store only removes the tag; its items stay on the list. The note is for Undo.
  function deleteStore(db, id) {
    const index = db.stores.findIndex(s => s.id === id);
    if (index < 0) return null;
    const store = db.stores.splice(index, 1)[0], tagged = [];
    db.items.forEach(it => { const k = it.stores.indexOf(id); if (k >= 0) { it.stores.splice(k, 1); tagged.push(it.id); } });
    const wasTab = db.meta.tab === id;
    if (wasTab) db.meta.tab = 'all';
    return { store, index, tagged, wasTab };
  }
  function restoreStore(db, note) {
    if (!note || storeById(db, note.store.id)) return false;
    db.stores.splice(Math.min(note.index, db.stores.length), 0, note.store);
    const order = db.stores.map(s => s.id);
    note.tagged.forEach(iid => { const it = find(db, iid); if (it && it.stores.indexOf(note.store.id) < 0) { it.stores.push(note.store.id); it.stores.sort((a, b) => order.indexOf(a) - order.indexOf(b)); } });
    if (note.wasTab) db.meta.tab = note.store.id;
    return true;
  }
  // Move a store one place left (-1) or right (+1) in the tab row.
  function moveStore(db, id, dir) {
    const i = db.stores.findIndex(s => s.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= db.stores.length) return false;
    const s = db.stores.splice(i, 1)[0]; db.stores.splice(j, 0, s);
    return true;
  }
  function setTab(db, tab) { db.meta.tab = tab === 'all' || storeById(db, tab) ? tab : 'all'; return db.meta.tab; }
  function inTab(it, tab) { return tab === 'all' || it.stores.indexOf(tab) >= 0; }
  // G-10: how many items are still needed in each tab.
  function counts(db) {
    const n = { all: 0 };
    db.stores.forEach(s => { n[s.id] = 0; });
    db.items.forEach(it => { if (it.checked) return; n.all++; it.stores.forEach(s => { if (s in n) n[s]++; }); });
    return n;
  }

  // ---- categories (G-17): her own aisle names, in one aisle order she sets; never guessed ----
  function catById(db, id) { return db.cats.find(c => c.id === id) || null; }
  // Returns the category with that name (an existing one if the name is already used), or { problem }.
  function addCat(db, name) {
    name = clean(name);
    if (!name) return { problem: 'The category name is missing.' };
    const same = db.cats.find(c => norm(c.name) === norm(name));
    if (same) return same;
    const c = { id: uid(), name };
    db.cats.push(c);
    return c;
  }
  function renameCat(db, id, name) {
    const c = catById(db, id); name = clean(name);
    if (!c) return { problem: 'That category is gone.' };
    if (!name) return { problem: 'The category name is missing.' };
    if (db.cats.some(x => x !== c && norm(x.name) === norm(name))) return { problem: 'There is already a category called ' + name + '.' };
    c.name = name;
    return c;
  }
  // Deleting a category keeps its items; they just have no category any more. The note is for Undo.
  function deleteCat(db, id) {
    const index = db.cats.findIndex(c => c.id === id);
    if (index < 0) return null;
    const cat = db.cats.splice(index, 1)[0], items = [];
    db.items.forEach(it => { if (it.cat === id) { it.cat = null; items.push(it.id); } });
    return { cat, index, items };
  }
  function restoreCat(db, note) {
    if (!note || catById(db, note.cat.id)) return false;
    db.cats.splice(Math.min(note.index, db.cats.length), 0, note.cat);
    note.items.forEach(iid => { const it = find(db, iid); if (it && !it.cat) it.cat = note.cat.id; });
    return true;
  }
  // Drag and drop in the aisle order: put a category right before or right after another one (by id).
  function moveCatTo(db, id, to) {
    const ref = to && (to.before || to.after);
    if (!ref || ref === id) return false;
    const i = db.cats.findIndex(c => c.id === id);
    if (i < 0 || !catById(db, ref)) return false;
    const c = db.cats.splice(i, 1)[0], j = db.cats.findIndex(x => x.id === ref);
    db.cats.splice(to.before ? j : j + 1, 0, c);
    return true;
  }
  // Move a category one place up (-1) or down (+1) in the aisle order (the keyboard way).
  function moveCat(db, id, dir) {
    const i = db.cats.findIndex(c => c.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= db.cats.length) return false;
    const c = db.cats.splice(i, 1)[0]; db.cats.splice(j, 0, c);
    return true;
  }
  // Needed items in aisle order: items with no category first (no heading), then one group per category that has any.
  function groups(db, needed) {
    const out = [{ cat: null, items: needed.filter(it => !it.cat || !catById(db, it.cat)) }];
    db.cats.forEach(c => out.push({ cat: c, items: needed.filter(it => it.cat === c.id) }));
    return out.filter(g => g.items.length);
  }

  // Add the store of a store tab to an item, keeping its other stores (in tab order). No-op in All stores.
  function tagStore(db, it, tab) {
    if (!tab || tab === 'all' || !storeById(db, tab) || it.stores.indexOf(tab) >= 0) return;
    it.stores = db.stores.filter(s => s.id === tab || it.stores.indexOf(s.id) >= 0).map(s => s.id);
  }

  // ---- duplicate hints (G-34): while typing a new name, show items already on the one list ----
  function hintAction(db, it, tab) {
    const store = tab !== 'all' && storeById(db, tab);
    if (it.checked) return 'back';
    if (store && it.stores.indexOf(tab) < 0) return 'tag';
    return 'here';
  }
  function hints(db, text, tab) {
    const q = norm(text);
    if (q.length < 2) return [];
    const exact = [], part = [];
    db.items.forEach(it => { const n = norm(it.name); if (n === q) exact.push(it); else if (n.indexOf(q) >= 0) part.push(it); });
    return exact.concat(part).slice(0, 4).map(it => ({ id: it.id, name: it.name, stores: it.stores.slice(), checked: it.checked, action: hintAction(db, it, tab) }));
  }
  // Tapping a hint instead of adding a second copy. Returns the message to show.
  function applyHint(db, id, tab) {
    const it = find(db, id);
    if (!it) return null;
    const store = tab !== 'all' && storeById(db, tab), action = hintAction(db, it, tab);
    tagStore(db, it, tab);
    if (action === 'back') { setChecked(db, id, false); return '↩ ' + it.name + ' is back on the list' + (store ? ' for ' + store.name : ''); }
    if (action === 'tag') return it.name + ' added to ' + store.name;
    return it.name + ' is already on the list';
  }

  // G-28/G-30 (old bug 1): drag to reorder works on ids, never on positions in a filtered view, so the item
  // under her finger is the one that moves, and it lands right before (or right after) the item she dropped it by.
  function moveItem(db, id, to) {
    const ref = to && (to.before || to.after);
    if (!ref || ref === id) return false;
    const i = indexOf(db, id);
    if (i < 0 || indexOf(db, ref) < 0) return false;
    const it = db.items.splice(i, 1)[0];
    const j = indexOf(db, ref);
    db.items.splice(to.before ? j : j + 1, 0, it);
    return true;
  }

  // Dropping an item under another category heading files it there (cat null = no category), at the drop place.
  function dropItem(db, id, to, cat) {
    const it = find(db, id); if (!it) return false;
    const newCat = cat && catById(db, cat) ? cat : null, moved = moveItem(db, id, to);
    if (it.cat === newCat) return moved;
    it.cat = newCat;
    return true;
  }

  // What the list screen shows (G-16), for one tab (G-8, G-9).
  // ---- recipes (G-36 to G-46): a name and ingredients (each a name and an optional qty), shared by all stores ----
  function recipeById(db, id) { return db.recipes.find(r => r.id === id) || null; }
  // Clean ingredient rows: drop empty names; the same name twice (ignoring case and spaces) is kept once (G-41).
  function cleanIngs(ings) {
    const seen = new Set(), out = [];
    (Array.isArray(ings) ? ings : []).forEach(g => {
      const name = clean(g && g.name);
      if (!name || seen.has(norm(name))) return;
      seen.add(norm(name)); out.push({ name, qty: clean(g.qty) });
    });
    return out;
  }
  function recipeProblem(db, name, ings, id) {
    if (!clean(name)) return 'The recipe name is missing.';
    if (db.recipes.some(r => r.id !== id && norm(r.name) === norm(name))) return 'There is already a recipe called ' + clean(name) + '.';
    if (!cleanIngs(ings).length) return 'Add at least one ingredient.';
    return null;
  }
  // G-40: saving a recipe never touches the list.
  function addRecipe(db, f) {
    const p = recipeProblem(db, f && f.name, f && f.ings);
    if (p) return { problem: p };
    const r = { id: uid(), name: clean(f.name), ings: cleanIngs(f.ings) };
    db.recipes.push(r);
    return r;
  }
  function updateRecipe(db, id, f) {
    const r = recipeById(db, id);
    if (!r) return { problem: 'That recipe is gone.' };
    const p = recipeProblem(db, f && f.name, f && f.ings, id);
    if (p) return { problem: p };
    r.name = clean(f.name); r.ings = cleanIngs(f.ings);
    return r;
  }
  // G-46: deleting a recipe never changes the list; the note is for Undo.
  function deleteRecipe(db, id) {
    const index = db.recipes.findIndex(r => r.id === id);
    if (index < 0) return null;
    return { recipe: db.recipes.splice(index, 1)[0], index };
  }
  // Reorder recipes: drop before/after another (drag), or one place up/down (keyboard).
  function moveRecipeTo(db, id, to) { return moveInList(db.recipes, id, to); }
  function moveRecipe(db, id, dir) {
    const i = db.recipes.findIndex(r => r.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= db.recipes.length) return false;
    db.recipes.splice(j, 0, db.recipes.splice(i, 1)[0]);
    return true;
  }
  // Move the element with this id right before / after another one in the same array (by id).
  function moveInList(list, id, to) {
    const ref = to && (to.before || to.after);
    if (!ref || ref === id) return false;
    const i = list.findIndex(x => x.id === id);
    if (i < 0 || !list.some(x => x.id === ref)) return false;
    const x = list.splice(i, 1)[0], j = list.findIndex(y => y.id === ref);
    list.splice(to.before ? j : j + 1, 0, x);
    return true;
  }
  function restoreRecipe(db, note) {
    if (!note || recipeById(db, note.recipe.id)) return false;
    db.recipes.splice(Math.min(note.index, db.recipes.length), 0, note.recipe);
    return true;
  }

  // The list item an ingredient stands for: same name, ignoring case and spaces (a needed one first).
  function itemForName(db, name) {
    const k = norm(name), all = db.items.filter(it => norm(it.name) === k);
    return all.find(it => !it.checked) || all[0] || null;
  }
  // G-42: each ingredient's status in the tab she's on.
  function recipeStatus(db, id, tab) {
    const r = recipeById(db, id); if (!r) return [];
    const store = tab && tab !== 'all' && storeById(db, tab);
    return r.ings.map(g => {
      const it = itemForName(db, g.name);
      const state = !it ? 'none' : it.checked ? 'got' : store && it.stores.indexOf(tab) < 0 ? 'nothere' : 'in';
      return { name: g.name, qty: g.qty, state, notes: it ? it.notes : '' };
    });
  }
  // G-43/G-44: "Add all" to the tab she's on. Missing ingredients become new items (with the recipe's qty, tagged with
  // that store); checked-off ones come back; needed ones only get the store tag if they lack it.
  // DECISION 14:07: an item's qty plus a recipe's qty. Plain numbers in the same unit add up ("1 lb" + "1 lb" = "2 lb",
  // "12" + "6" = "18"); anything else keeps both ("2" + "1 lb" = "2 + 1 lb"). An empty side takes the other.
  // shortcut: whole and decimal numbers only, "lb" and "lbs" count as different units; upgrade if she uses fractions or plurals.
  function mergeQty(have, add) {
    have = clean(have); add = clean(add);
    if (!add) return have;
    if (!have) return add;
    const p = /^(\d+(?:\.\d+)?)\s*(.*)$/, x = have.match(p), y = add.match(p);
    if (x && y && norm(x[2]) === norm(y[2])) {
      const sum = String(Math.round((+x[1] + +y[1]) * 1000) / 1000);
      return x[2] ? sum + ' ' + x[2] : sum;
    }
    return have + ' + ' + add;
  }
  // One ingredient onto the list, by the Add all rules: missing → a new item with the recipe's qty, tagged with the
  // tab's store; checked off → back, tagged, with the recipe's qty; needed → tagged, qtys merged. Counts go into n.
  function addIng(db, g, tab, n) {
    const it = itemForName(db, g.name), tag = x => tagStore(db, x, tab);
    if (!it) { addItem(db, { name: g.name, qty: g.qty, tab }); n.added++; return 'added'; }
    if (it.checked) { tag(it); setChecked(db, it.id, false); if (clean(g.qty)) it.qty = clean(g.qty); n.back++; return 'back'; }
    tag(it); n.already++;
    const q = mergeQty(it.qty, g.qty);
    if (q !== it.qty) { n.changed.unshift(it.name + ' ' + (it.qty || 'no qty') + ' → ' + q); it.qty = q; }
    return 'already';
  }
  // Build 4: the "+" on one ingredient line does exactly what Add all does for that one line, including a line
  // already on the list here: its qty is raised by the same rules (release 39 fix; 38 left such a line alone).
  function addOne(db, id, i, tab) {
    const r = recipeById(db, id), g = r && r.ings[+i]; if (!g) return null;
    const st = recipeStatus(db, id, tab)[+i], wasHere = st && st.state === 'in';
    const n = { added: 0, back: 0, already: 0, changed: [] };
    n.how = addIng(db, g, tab, n);
    const it = itemForName(db, g.name), shown = (it.qty ? it.qty + ' ' : '') + it.name;
    n.message = n.how === 'added' ? '🛒 Added ' + shown : n.how === 'back' ? '🛒 Brought back ' + shown
      : wasHere ? '🛒 ' + (n.changed.length ? n.changed.join(', ') : it.name + ' is already on the list')
      : '🛒 ' + it.name + ' added to this store' + (n.changed.length ? '. ' + n.changed.join(', ') : '');
    return n;
  }
  // `skip`: names of lines she just added with their own "+" in this visit to the recipe (Isabella, Build 4).
  // Add all leaves those alone, so a line added with + isn't added again or its qty doubled.
  function addAll(db, id, tab, skip) {
    const r = recipeById(db, id); if (!r) return null;
    const n = { added: 0, back: 0, already: 0, skipped: 0, changed: [] }, sk = (skip || []).map(norm);
    r.ings.slice().reverse().forEach(g => { // reversed, so they end up at the top in recipe order
      if (sk.indexOf(norm(g.name)) >= 0) n.skipped++; else addIng(db, g, tab, n);
    });
    const parts = [];
    if (n.added) parts.push('added ' + n.added);
    if (n.back) parts.push('brought back ' + n.back);
    if (n.already) parts.push(n.already + ' already on the list');
    if (n.skipped) parts.push(n.skipped + ' just added with +');
    n.message = '🍳 ' + r.name + ': ' + parts.join(', ') + (n.changed.length ? '. ' + n.changed.join(', ') : '');
    return n;
  }
  // G-45: renaming a list item renames that ingredient in every recipe, so the link isn't lost.
  function renameInRecipes(db, oldName, newName) {
    if (norm(oldName) === norm(newName)) return;
    db.recipes.forEach(r => {
      r.ings.forEach(g => { if (norm(g.name) === norm(oldName)) g.name = newName; });
      r.ings = cleanIngs(r.ings);
    });
  }

  // ---- import from the old tracker (G-47 to G-53) ----
  // Reads the tracker's backup file, its Gist file (or the Gist's API reply), or its saved phone data. Only
  // `groceries` and `recipes` are read; everything else (settings, the GitHub token) is never looked at or kept.
  function readTracker(text) {
    let raw;
    try { raw = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { return { problem: "That isn't a tracker file (it isn't readable data)." }; }
    if (raw && raw.files && typeof raw.files === 'object') { // the Gist API reply wraps the file
      const f = raw.files['productivity_data.json'] || Object.values(raw.files)[0];
      try { raw = JSON.parse(f && f.content); } catch (e) { return { problem: "That Gist doesn't hold the tracker's data." }; }
    }
    if (!raw || typeof raw !== 'object' || (!Array.isArray(raw.groceries) && !Array.isArray(raw.recipes))) return { problem: 'No grocery list or recipes found in it.' };
    const byName = new Map(), items = [];
    let merged = 0;
    (Array.isArray(raw.groceries) ? raw.groceries : []).forEach(g => {
      const name = clean(g && g.name); if (!name) return;
      const notes = clean(g.notes), k = norm(name), had = byName.get(k);
      if (!had) { const it = { name, notes, checked: g.checked === true }; byName.set(k, it); items.push(it); return; }
      merged++; // G-50: the same name twice becomes one item, keeping all notes, and Needed if any copy was
      if (notes && norm(had.notes).split('; ').indexOf(norm(notes)) < 0) had.notes = had.notes ? had.notes + '; ' + notes : notes;
      if (g.checked !== true) had.checked = false;
    });
    const rnames = new Set(), recipes = [];
    (Array.isArray(raw.recipes) ? raw.recipes : []).forEach(r => {
      const name = clean(r && r.name); if (!name || rnames.has(norm(name))) return;
      const ings = cleanIngs((Array.isArray(r.items) ? r.items : Array.isArray(r.ings) ? r.ings : []).map(x => typeof x === 'string' ? { name: x } : x));
      if (!ings.length) return;
      rnames.add(norm(name)); recipes.push({ name, ings });
    });
    return { items, recipes, merged };
  }
  // G-52: what an import would do, before anything is saved. Names already in Basket are skipped.
  function importPlan(db, read) {
    const haveI = new Set(db.items.map(x => norm(x.name))), haveR = new Set(db.recipes.map(r => norm(r.name)));
    const items = read.items.filter(x => !haveI.has(norm(x.name))), recipes = read.recipes.filter(r => !haveR.has(norm(r.name)));
    return { items, recipes, merged: read.merged, skippedItems: read.items.length - items.length, skippedRecipes: read.recipes.length - recipes.length };
  }
  // G-49: imported items come in with no store (All stores), in their old order, after what's already there.
  // G-51: ingredients that aren't on the old list stay in the recipe only.
  function applyImport(db, plan) {
    plan.items.forEach(x => db.items.push({ id: uid(), name: x.name, qty: '', notes: x.notes, checked: x.checked, stores: [], cat: null }));
    // keep Needed above Checked off, as the list always shows them
    db.items = db.items.filter(x => !x.checked).concat(db.items.filter(x => x.checked));
    plan.recipes.forEach(r => db.recipes.push({ id: uid(), name: r.name, ings: r.ings.map(g => ({ name: g.name, qty: g.qty })) }));
    return { items: plan.items.length, recipes: plan.recipes.length };
  }

  // ---- backup and restore (G-4) ----
  function makeBackup(db, now) { return { app: 'Basket', version: VERSION, savedAt: (now || new Date()).toISOString(), data: JSON.parse(JSON.stringify(db)) }; }
  // Returns { db, savedAt } for a Basket backup file, or { problem }.
  function readBackup(text) {
    let raw;
    try { raw = JSON.parse(text); } catch (e) { return { problem: "That isn't a Basket backup (it isn't readable data)." }; }
    if (!raw || raw.app !== 'Basket' || !raw.data || typeof raw.data !== 'object') return { problem: "That isn't a Basket backup. (A tracker backup goes in Import from the tracker.)" };
    return { db: sanitize(raw.data), savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : '' };
  }

  // G-31: search matches the name or the notes, ignoring case and extra spaces.
  function matches(it, query) { const q = norm(query); return !q || norm(it.name).indexOf(q) >= 0 || norm(it.notes).indexOf(q) >= 0; }
  function view(db, tab, query) {
    tab = tab || 'all';
    const rows = db.items.filter(it => inTab(it, tab) && matches(it, query)), needed = rows.filter(x => !x.checked);
    return { needed, groups: groups(db, needed), checked: rows.filter(x => x.checked) };
  }

  const api = { VERSION, uid, clean, norm, esc, newDb, sanitize, find, addItem, setChecked, UNDO_MS, toggleChecked, updateItem, deleteItem, restoreItem, moveItem, dropItem, storeById, addStore, renameStore, deleteStore, restoreStore, moveStore, setTab, inTab, counts, hints, applyHint, catById, addCat, renameCat, deleteCat, restoreCat, moveCat, moveCatTo, groups, matches, view,
    recipeById, cleanIngs, addRecipe, updateRecipe, deleteRecipe, restoreRecipe, moveRecipeTo, moveRecipe, recipeStatus, mergeQty, addOne, addAll, readTracker, importPlan, applyImport, makeBackup, readBackup };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BasketCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
