// Basket screens: draws the list from core.js, handles taps, and saves on the phone (IndexedDB).
(function () {
  'use strict';
  const C = window.BasketCore, esc = C.esc;
  const S = { db: null, store: null };
  const $ = id => document.getElementById(id);

  // ---------- saving on the phone (SPEC G-3) ----------
  // The whole list is one record in IndexedDB. Every change is written straight away; if a write is already
  // running, the newest copy is written as soon as it finishes, so the last change always lands.
  const Store = {
    idb: null, busy: false, again: false,
    open() {
      return new Promise(res => {
        let req;
        try { req = indexedDB.open('basket', 1); } catch (e) { res(null); return; }
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => res(req.result);
        req.onerror = () => res(null);
        req.onblocked = () => res(null);
      });
    },
    async load() {
      this.idb = await this.open();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      if (!this.idb) { try { return JSON.parse(localStorage.getItem('basket.db') || 'null'); } catch (e) { return null; } }
      return new Promise(res => {
        const r = this.idb.transaction('kv', 'readonly').objectStore('kv').get('db');
        r.onsuccess = () => res(r.result || null);
        r.onerror = () => res(null);
      });
    },
    write(data) {
      if (!this.idb) { try { localStorage.setItem('basket.db', JSON.stringify(data)); } catch (e) { /* full */ } return Promise.resolve(); }
      return new Promise(res => {
        const tx = this.idb.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(data, 'db');
        tx.oncomplete = res; tx.onerror = res; tx.onabort = res;
      });
    },
    async save() {
      if (this.busy) { this.again = true; return; }
      this.busy = true;
      do { this.again = false; await this.write(JSON.parse(JSON.stringify(S.db))); } while (this.again);
      this.busy = false;
    }
  };
  function commit() { render(); Store.save(); }

  // ---------- drawing ----------
  function itemHtml(it) {
    const qty = it.qty ? '<span class="qty-tag">' + esc(it.qty) + ' ×</span> ' : '';
    return '<div class="item' + (it.checked ? ' done' : '') + '" data-id="' + esc(it.id) + '">' +
      '<button class="check" type="button" data-ck aria-label="' + (it.checked ? 'Bring back ' : 'Check off ') + esc(it.name) + '">' + (it.checked ? '✓' : '○') + '</button>' +
      '<div class="body"><div class="name">' + qty + esc(it.name) + '</div>' +
      (it.notes ? '<div class="notes">' + esc(it.notes) + '</div>' : '') + chipsHtml(it) + '</div>' +
      '<button class="del" type="button" data-del aria-label="Delete ' + esc(it.name) + '">🗑️</button></div>';
  }
  // G-8: store chips only in All stores, in the order the store tabs are in.
  function chipsHtml(it) {
    if (S.db.meta.tab !== 'all' || !it.stores.length) return '';
    const ch = S.db.stores.filter(s => it.stores.indexOf(s.id) >= 0).map(s => '<span class="chip">' + esc(s.name) + '</span>');
    return '<div class="chips">' + ch.join('') + '</div>';
  }
  function tabsHtml() {
    const n = C.counts(S.db), tab = S.db.meta.tab;
    const one = (id, name) => '<button class="tab' + (tab === id ? ' on' : '') + (id !== 'all' ? ' st' : '') + '" type="button" data-tab="' + esc(id) + '"' +
      (tab === id && id !== 'all' ? ' aria-label="' + esc(name) + ', tap to rename, move or delete"' : '') + '>' + esc(name) + '<span class="n">' + n[id] + '</span></button>';
    return '<div class="tabwrap" id="tabwrap"><nav class="tabs" id="tabs" aria-label="Stores">' + one('all', 'All stores') + S.db.stores.map(s => one(s.id, s.name)).join('') +
      '<button class="tab new" type="button" data-newstore>+ Store</button></nav></div>';
  }
  // A soft fade at whichever edge of the tab row has tabs hidden past it; none when everything fits.
  function updateFades() {
    const row = $('tabs'), wrap = $('tabwrap'); if (!row || !wrap) return;
    const max = row.scrollWidth - row.clientWidth;
    wrap.classList.toggle('fade-l', max > 1 && row.scrollLeft > 1);
    wrap.classList.toggle('fade-r', max > 1 && row.scrollLeft < max - 1);
  }
  // Mouse wheel over the tab row scrolls it sideways (an up/down wheel too), but only when the row overflows
  // and still has room to move that way; otherwise the page scrolls as usual.
  function onTabWheel(e) {
    const row = e.currentTarget, max = row.scrollWidth - row.clientWidth;
    if (max <= 1 || e.ctrlKey) return;
    let d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (e.deltaMode === 1) d *= 16; else if (e.deltaMode === 2) d *= row.clientWidth;
    if (!d || (d < 0 && row.scrollLeft <= 0) || (d > 0 && row.scrollLeft >= max - 1)) return;
    e.preventDefault();
    row.scrollLeft = Math.max(0, Math.min(max, row.scrollLeft + d));
  }
  function listHtml() {
    const tab = S.db.meta.tab, store = C.storeById(S.db, tab);
    const v = C.view(S.db, tab, S.search);
    if (!S.db.items.length) return '<p class="empty">No items yet. Add some above!</p>' +
      (!S.db.recipes.length ? '<button class="btn soft" type="button" data-import>📥 Import from the tracker</button>' : ''); // G-47: offered while the app is empty
    if (S.search && C.clean(S.search) && !v.needed.length && !v.checked.length) return '<p class="empty">No matches.</p>';
    if (store && !v.needed.length && !v.checked.length) return '<p class="empty">Nothing for ' + esc(store.name) + ' yet. Add some above, or tick ' + esc(store.name) + ' on an item.</p>';
    let list = '<div class="sec">Needed</div>' + (v.needed.length ? v.groups.map(g =>
      (g.cat ? '<div class="cat" data-cat="' + esc(g.cat.id) + '">' + esc(g.cat.name) + '</div>' : '') + g.items.map(itemHtml).join('')).join('') : '<p class="empty">Nothing needed right now.</p>');
    if (v.checked.length) list += '<div class="divider"><span>— checked off —</span></div>' + v.checked.map(itemHtml).join('');
    return list;
  }
  // The add row's "Aisle" chip: shows the category the next new item will get (none = "Aisle").
  function aisleBtnHtml() {
    const c = S.addCat && C.catById(S.db, S.addCat);
    if (!c) S.addCat = null;
    return '<button type="button" class="aislebtn' + (c ? ' on' : '') + '" id="f_aisle" data-addaisle aria-label="Aisle for the new item: ' + (c ? esc(c.name) : 'none') + '">🏷 <span>' + (c ? esc(c.name) : 'Aisle') + '</span></button>';
  }
  // Opens the same chip picker as the edit popup; Done keeps whatever is typed in the add row.
  function openAddAisle() {
    openSheet('<h2>Aisle for the new item</h2><div class="field"><span id="a_catlbl">Category (aisle)</span>' + catPicker('a_cat', S.addCat) + '</div>' +
      '<p class="prob" id="e_prob"></p><div class="btns"><button class="btn pri" type="button" data-aisledone>Done</button></div>');
  }
  function aisleDone() {
    if (!$('a_cat_new').hidden && C.clean($('e_newcat').value) && !pickAdd('a_cat')) return;
    S.addCat = $('a_cat').dataset.value || null;
    closeSheet();
    $('f_aisle').outerHTML = aisleBtnHtml();
    $('f_name').focus();
  }

  // G-31/G-32: 🔍 opens a search box for the current tab; ✕, Esc or switching tab closes and clears it.
  function searchHtml() {
    if (S.search == null) return '';
    return '<div class="search" role="search"><input id="q" type="search" value="' + esc(S.search) + '" placeholder="Search this list" aria-label="Search items and notes" enterkeyhint="search" autocomplete="off">' +
      '<button type="button" class="icon-btn" data-qclose aria-label="Close search">✕</button></div>';
  }
  function render() {
    const tab = S.db.meta.tab, store = C.storeById(S.db, tab);
    const anyHere = S.db.items.some(it => C.inTab(it, tab));
    $('app').innerHTML =
      '<header class="hdr"><h1><span aria-hidden="true">🧺</span> <span class="word">Basket</span></h1><div class="hbtns">' +
        // header buttons: an icon with a short label under it, so three fit even on a 320 px phone
        (anyHere || S.search != null ? '<button class="hb" type="button" data-search title="Search" aria-label="Search" aria-pressed="' + (S.search != null) + '"><i aria-hidden="true">🔍</i><span>Search</span></button>' : '') +
        '<button class="hb" type="button" data-recipes title="Recipes" aria-label="Recipes"><i aria-hidden="true">📖</i><span>Recipes</span></button>' +
        '<button class="hb" type="button" data-aisles title="Aisle order (categories)" aria-label="Aisles: aisle order of categories"><i aria-hidden="true">🗂️</i><span>Aisles</span></button>' +
        '<button class="hb" type="button" data-settings title="Settings" aria-label="Settings"><i aria-hidden="true">🛠</i><span>Settings</span></button></div></header>' + tabsHtml() + searchHtml() + '<main>' +
      '<form class="add" id="addf" autocomplete="off">' +
        '<div class="add-row"><input id="f_name" type="text" placeholder="' + (store ? 'Add to ' + esc(store.name) : 'Item name') + '" aria-label="Item name" autocapitalize="sentences" enterkeyhint="go">' +
        '<button class="plus" type="submit" aria-label="Add">+</button></div><div id="hints" class="hints"></div>' +
        '<div class="add-more"><input id="f_qty" class="qty" type="text" placeholder="Qty" aria-label="Quantity (optional)" enterkeyhint="go">' +
        '<input id="f_notes" type="text" placeholder="Notes" aria-label="Notes (optional)" enterkeyhint="go">' + aisleBtnHtml() + '</div>' +
      '</form><div id="list">' + listHtml() + '</div></main>';
    // keep the selected tab in view in the sideways tab row (without moving the page)
    const row = $('tabs'), on = row && row.querySelector('.tab.on');
    if (on) {
      if (S.tabScroll != null) row.scrollLeft = S.tabScroll;
      const l = on.offsetLeft - row.offsetLeft, r = l + on.offsetWidth;
      if (l < row.scrollLeft + 18) row.scrollLeft = Math.max(0, l - 18);
      else if (r > row.scrollLeft + row.clientWidth - 18) row.scrollLeft = r - row.clientWidth + 18;
      row.addEventListener('scroll', () => { S.tabScroll = row.scrollLeft; updateFades(); }, { passive: true });
      row.addEventListener('wheel', onTabWheel, { passive: false });
    }
    updateFades();
  }

  // G-34: items already on the list that match what's being typed. Tapping one uses it instead of adding a copy.
  function drawHints() {
    const box = $('hints'); if (!box) return;
    const tab = S.db.meta.tab, store = C.storeById(S.db, tab);
    const hs = C.hints(S.db, $('f_name').value, tab);
    const what = { back: '↩ Bring back', tag: '+ Add to ' + (store ? store.name : ''), here: 'Already on the list' };
    box.innerHTML = hs.map(h => {
      const where = S.db.stores.filter(s => h.stores.indexOf(s.id) >= 0).map(s => s.name).join(', ');
      return '<button type="button" class="hint ' + h.action + '" data-hint="' + esc(h.id) + '"><span class="h-name">' + esc(h.name) +
        (where ? ' <small>' + esc(where) + '</small>' : '') + (h.checked ? ' <small>checked off</small>' : '') + '</span><span class="h-do">' + esc(what[h.action]) + '</span></button>';
    }).join('');
  }
  document.addEventListener('input', e => {
    if (e.target.id === 'f_name') drawHints();
    if (e.target.id === 'q') { S.search = e.target.value; $('list').innerHTML = listHtml(); } // only the list redraws, so typing keeps focus
    if (e.target.id === 'ri_name') drawIngHints();
  });
  // Enter in the ingredient boxes adds the ingredient (it doesn't save the recipe)
  document.addEventListener('keydown', e => {
    if ((e.target.id === 'ri_name' || e.target.id === 'ri_qty') && e.key === 'Enter') { e.preventDefault(); if (e.target.id === 'ri_qty') $('ri_name').focus(); else addIng(); }
  });
  function closeSearch() { if (S.search == null) return; S.search = null; render(); }
  document.addEventListener('keydown', e => { if (e.target.id === 'q' && e.key === 'Escape') { e.stopPropagation(); closeSearch(); } }, true);

  // ---------- category chip picker (used wherever a category is picked) ----------
  // A radio group of pill chips: "No category", the categories in aisle order, then "+ New" (adds one inline and selects it).
  // One chip is selected; only it is in the Tab order, and the arrow keys move the selection (WAI-ARIA radio group).
  function catPicker(id, selected) {
    const sel = selected && C.catById(S.db, selected) ? selected : '';
    const chip = (val, name) => '<button type="button" class="pchip" role="radio" data-pick="' + esc(val) + '" aria-checked="' + (val === sel) + '" tabindex="' + (val === sel ? 0 : -1) + '">' + esc(name) + '</button>';
    return '<div class="cpick" id="' + id + '" role="radiogroup" aria-labelledby="' + id + 'lbl" data-value="' + esc(sel) + '">' +
      chip('', 'No category') + S.db.cats.map(c => chip(c.id, c.name)).join('') +
      '<button type="button" class="pchip new" data-picknew aria-label="New category">+ New</button>' +
      '<span class="pnew" id="' + id + '_new" hidden><input id="e_newcat" type="text" placeholder="New category, e.g. Produce" aria-label="New category name" enterkeyhint="done">' +
      '<button type="button" class="pchip add" data-pickadd>Add</button></span></div>';
  }
  function pickSet(box, val, focus) {
    box.dataset.value = val;
    box.querySelectorAll('[role=radio]').forEach(b => { const on = b.dataset.pick === val; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
  }
  // Add the category typed into "+ New" and select it. Returns false (with a message) when the name is empty.
  function pickAdd(id) {
    const box = $(id), c = C.addCat(S.db, $('e_newcat').value);
    if (c.problem) { $('e_prob').textContent = c.problem; $('e_newcat').focus(); return false; }
    Store.save();
    box.outerHTML = catPicker(id, c.id);
    $('e_prob').textContent = '';
    return true;
  }
  document.addEventListener('click', e => {
    const box = e.target.closest('.cpick'); if (!box) return;
    const r = e.target.closest('[data-pick]');
    if (r) { pickSet(box, r.dataset.pick, true); return; }
    if (e.target.closest('[data-picknew]')) { e.target.closest('[data-picknew]').hidden = true; $(box.id + '_new').hidden = false; $('e_newcat').focus(); return; }
    if (e.target.closest('[data-pickadd]')) { if (pickAdd(box.id)) $(box.id).querySelector('[aria-checked=true]').focus(); }
  });
  document.addEventListener('keydown', e => {
    const box = e.target.closest && e.target.closest('.cpick'); if (!box) return;
    if (e.target.id === 'e_newcat' && e.key === 'Enter') { e.preventDefault(); if (pickAdd(box.id)) $(box.id).querySelector('[aria-checked=true]').focus(); return; }
    if (e.target.getAttribute('role') !== 'radio') return;
    const rs = [...box.querySelectorAll('[role=radio]')], i = rs.indexOf(e.target);
    const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: rs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    pickSet(box, rs[(to + rs.length) % rs.length].dataset.pick, true);
  });

  // ---------- toast with Undo (G-27): one at a time, gone after about 5 seconds ----------
  let toastTimer = null;
  function toast(msg, undo) {
    const t = $('toasts');
    clearTimeout(toastTimer);
    t.innerHTML = '<div class="toast' + (undo ? '' : ' plain') + '"><span class="t-msg">' + esc(msg) + '</span>' + (undo ? '<button type="button" data-undo>Undo</button>' : '') + '</div>';
    const b = t.querySelector('[data-undo]');
    if (b) b.addEventListener('click', () => { clearTimeout(toastTimer); t.innerHTML = ''; undo(); });
    toastTimer = setTimeout(() => { t.innerHTML = ''; }, C.UNDO_MS);
  }

  // ---------- popup sheet ----------
  function openSheet(html) { const s = $('sheet'); s.innerHTML = '<div class="sheet" role="dialog" aria-modal="true">' + html + '</div>'; s.hidden = false; document.body.classList.add('sheet-open'); fitSheet(); }
  // Keep the dialog inside the part of the screen the keyboard leaves free, and the focused field in view.
  function fitSheet(vv) {
    vv = vv || window.visualViewport;
    const bg = $('sheet'); if (!vv || !bg) return;
    bg.style.setProperty('--vvh', vv.height + 'px');
    bg.style.setProperty('--vvt', vv.offsetTop + 'px');
    const f = document.activeElement;
    if (!bg.hidden && f && bg.contains(f) && /^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName)) f.scrollIntoView({ block: 'nearest' });
  }
  if (window.visualViewport) { visualViewport.addEventListener('resize', () => fitSheet()); visualViewport.addEventListener('scroll', () => fitSheet()); }
  document.addEventListener('focusin', e => { if (e.target.closest && e.target.closest('#sheet')) setTimeout(() => fitSheet(), 300); }); // after the keyboard has opened
  function closeSheet() { const s = $('sheet'); s.hidden = true; s.innerHTML = ''; S.editing = null; document.body.classList.remove('sheet-open'); }
  $('sheet').addEventListener('click', e => { if (e.target.id === 'sheet' || e.target.closest('[data-close]')) closeSheet(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('sheet').hidden) closeSheet(); });

  // G-25: tap a row to edit it.
  function openEdit(id) {
    const it = C.find(S.db, id); if (!it) return;
    S.editing = id;
    openSheet('<h2>Edit item</h2><form id="editf" autocomplete="off">' +
      '<label class="field"><span>Name</span><input id="e_name" type="text" value="' + esc(it.name) + '" enterkeyhint="done"></label>' +
      '<div class="add-more"><label class="field qty"><span>Qty</span><input id="e_qty" type="text" value="' + esc(it.qty) + '" enterkeyhint="done"></label>' +
      '<label class="field" style="flex:1;min-width:0"><span>Notes</span><input id="e_notes" type="text" value="' + esc(it.notes) + '" enterkeyhint="done"></label></div>' +
      '<div class="field"><span id="e_catlbl">Category (aisle)</span>' + catPicker('e_cat', it.cat) + '</div>' +
      (S.db.stores.length ? '<fieldset class="ticks"><legend>Stores</legend>' + S.db.stores.map(s =>
        '<label class="tick"><input type="checkbox" data-estore="' + esc(s.id) + '"' + (it.stores.indexOf(s.id) >= 0 ? ' checked' : '') + '><span>' + esc(s.name) + '</span></label>').join('') + '</fieldset>' : '') +
      '<p class="prob" id="e_prob"></p>' +
      '<div class="btns"><button class="btn" type="button" data-close>Cancel</button><button class="btn pri" type="submit">Save</button></div></form>');
  }
  function saveEdit() {
    const stores = [...document.querySelectorAll('#sheet [data-estore]')].filter(c => c.checked).map(c => c.dataset.estore);
    if (!C.clean($('e_name').value)) { $('e_prob').textContent = 'The name is missing.'; $('e_name').focus(); return; }
    // a name typed into "+ New" but not added yet still counts; an empty "+ New" box is ignored
    if (!$('e_cat_new').hidden && C.clean($('e_newcat').value)) pickAdd('e_cat');
    const cat = $('e_cat').dataset.value;
    if (!C.updateItem(S.db, S.editing, { name: $('e_name').value, qty: $('e_qty').value, notes: $('e_notes').value, stores, cat: cat || null })) { $('e_prob').textContent = 'The name is missing.'; $('e_name').focus(); return; }
    closeSheet(); commit();
  }

  // "+ Store": name a new store; its tab opens straight away.
  function openNewStore() {
    openSheet('<h2>New store</h2><form id="storef" autocomplete="off">' +
      '<label class="field"><span>Store name</span><input id="s_name" type="text" placeholder="e.g. Trader Joe\'s" enterkeyhint="done"></label>' +
      '<p class="prob" id="s_prob"></p>' +
      '<div class="btns"><button class="btn" type="button" data-close>Cancel</button><button class="btn pri" type="submit">Add store</button></div></form>');
    $('s_name').focus();
  }

  // G-12: rename, move or delete a store (tap its tab while it's selected).
  function openStore(id) {
    const s = C.storeById(S.db, id); if (!s) return;
    const i = S.db.stores.indexOf(s), last = S.db.stores.length - 1;
    S.storeEditing = id;
    openSheet('<h2>Store</h2><form id="renamef" autocomplete="off">' +
      '<label class="field"><span>Store name</span><input id="r_name" type="text" value="' + esc(s.name) + '" enterkeyhint="done"></label>' +
      '<p class="prob" id="r_prob"></p>' +
      '<div class="btns"><button class="btn" type="button" data-smove="-1"' + (i === 0 ? ' disabled' : '') + '>◀ Move left</button>' +
      '<button class="btn" type="button" data-smove="1"' + (i === last ? ' disabled' : '') + '>Move right ▶</button></div>' +
      '<div class="btns"><button class="btn danger" type="button" data-sdel>Delete store</button></div>' +
      '<div class="btns"><button class="btn" type="button" data-close>Cancel</button><button class="btn pri" type="submit">Save</button></div></form>');
  }
  function askDeleteStore(id) {
    const s = C.storeById(S.db, id); if (!s) return;
    const n = S.db.items.filter(it => it.stores.indexOf(id) >= 0).length;
    openSheet('<h2>Delete ' + esc(s.name) + '?</h2><p class="say">' + (n ? 'Its ' + n + (n === 1 ? ' item stays' : ' items stay') + ' in All stores.' : 'It has no items.') + '</p>' +
      '<div class="btns"><button class="btn" type="button" data-close>Cancel</button><button class="btn danger" type="button" data-sdelyes>Delete</button></div>');
    S.storeEditing = id;
  }

  // G-17: the aisle order, set once for every store (⚙️). Rename, move up/down, delete, add.
  // Drag a row (hold it on the phone) to reorder; the ⠿ handle also moves it with the ↑ ↓ keys.
  function openAisles(focusNew, focusCat) {
    const rows = S.db.cats.map(c => {
      const used = S.db.items.filter(it => it.cat === c.id).length;
      return '<div class="arow" data-cat="' + esc(c.id) + '"><button type="button" class="abtn handle" data-chandle aria-label="Move ' + esc(c.name) + ': drag, or use the up and down arrow keys" aria-describedby="a_help">⠿</button>' +
        '<span class="a-name">' + esc(c.name) + ' <small>' + used + '</small></span>' +
        '<button type="button" class="abtn" data-cren aria-label="Rename ' + esc(c.name) + '">✏️</button>' +
        '<button type="button" class="abtn" data-cdel aria-label="Delete ' + esc(c.name) + '">🗑️</button></div>';
    }).join('');
    openSheet('<h2>Aisle order</h2><p class="say" id="a_help">Categories show as headings in this order, in every store. Hold a row and drag it to move it. Items with no category stay at the top.</p>' +
      '<div class="alist aisles">' + (rows || '<p class="empty">No categories yet.</p>') + '</div>' +
      '<form id="catf" class="add-row" autocomplete="off" style="margin-top:12px"><input id="c_name" class="cin" type="text" placeholder="New category, e.g. Produce" aria-label="New category" enterkeyhint="done">' +
      '<button class="plus" type="submit" aria-label="Add category">+</button></form><p class="prob" id="c_prob"></p>' +
      '<div class="btns"><button class="btn pri" type="button" data-close>Done</button></div>');
    if (focusNew) $('c_name').focus();
    if (focusCat) { const h = document.querySelector('#sheet .arow[data-cat="' + focusCat + '"] [data-chandle]'); if (h) h.focus(); }
  }
  function openRenameCat(id) {
    const c = C.catById(S.db, id); if (!c) return;
    S.catEditing = id;
    openSheet('<h2>Rename category</h2><form id="crenf" autocomplete="off"><label class="field"><span>Category name</span><input id="cr_name" type="text" value="' + esc(c.name) + '" enterkeyhint="done"></label>' +
      '<p class="prob" id="cr_prob"></p><div class="btns"><button class="btn" type="button" data-aisles>Back</button><button class="btn pri" type="submit">Save</button></div></form>');
    $('cr_name').focus();
  }

  // ---------- settings ----------
  function openSettings() {
    // Aisle order is reached only from the 🗂️ Aisles header button (Isabella, 2026-12-01).
    openSheet('<h2>🛠 Settings</h2><div class="alist">' +
      '<button class="btn row" type="button" data-import>📥 Import from the tracker</button>' +
      '<button class="btn row" type="button" data-backup>💾 Save a backup</button>' +
      '<label class="btn row filebtn">♻️ Restore from backup<input id="bk_file" type="file" accept=".json,application/json,text/plain"></label></div>' +
      '<p class="say small">Basket keeps everything on this phone only. A backup file is your copy if the phone is lost or reset.</p>' +
      '<p class="prob" id="bk_prob"></p>' +
      '<div class="btns"><button class="btn pri" type="button" data-close>Done</button></div>');
  }
  // G-4: download the whole list as one file.
  function saveBackup() {
    const b = C.makeBackup(S.db, new Date()), name = 'basket-backup-' + b.savedAt.slice(0, 10) + '.json';
    const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('💾 Saved ' + name);
  }
  // Restore shows what's in the file and asks first, because it replaces everything; Undo puts it back.
  function askRestore(text) {
    const r = C.readBackup(text);
    if (r.problem) { $('bk_prob').textContent = r.problem; return; }
    S.restore = r.db;
    const d = r.savedAt ? new Date(r.savedAt) : null, when = d && !isNaN(d) ? d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'an unknown date';
    const n = (k, one, many) => k + ' ' + (k === 1 ? one : many);
    openSheet('<h2>♻️ Restore from backup?</h2><p class="say">This backup from ' + esc(when) + ' has ' + n(r.db.items.length, 'item', 'items') + ', ' +
      n(r.db.recipes.length, 'recipe', 'recipes') + ' and ' + n(r.db.stores.length, 'store', 'stores') + '.</p><p class="say"><b>It replaces everything in Basket now.</b> You can Undo for a few seconds after.</p>' +
      '<div class="btns"><button class="btn" type="button" data-close>Cancel</button><button class="btn danger" type="button" data-restore>Restore</button></div>');
  }
  document.addEventListener('change', e => {
    if (e.target.id !== 'bk_file' || !e.target.files[0]) return;
    const r = new FileReader();
    r.onload = () => askRestore(String(r.result));
    r.onerror = () => { $('bk_prob').textContent = "That file couldn't be read."; };
    r.readAsText(e.target.files[0]);
  });

  // ---------- import from the tracker (G-47 to G-53) ----------
  function trackerOnThisPhone() { try { return localStorage.getItem('pt_v3'); } catch (e) { return null; } }
  function openImport() {
    S.plan = null;
    openSheet('<h2>📥 Import from the tracker</h2><p class="say">Brings over your grocery list and recipes. Nothing in the tracker is changed, and its other data (including its GitHub settings) is never read into Basket.</p>' +
      '<div class="alist">' + (trackerOnThisPhone() ? '<button class="btn row pri" type="button" data-imlocal>Use the tracker\'s data on this phone</button>' : '') +
      '<label class="btn row filebtn">Choose the tracker\'s backup file<input id="im_file" type="file" accept=".json,application/json,text/plain"></label>' +
      '<label class="field"><span>…or paste the backup file or Gist file\'s text</span><textarea id="im_text" rows="3" placeholder="{ &quot;groceries&quot;: … }"></textarea></label>' +
      '<button class="btn row" type="button" data-imread>Read the pasted text</button></div>' +
      '<p class="prob" id="im_prob"></p><div class="btns"><button class="btn" type="button" data-close>Cancel</button></div>');
  }
  // G-52: read, then show what would come in; nothing is saved until Import is tapped.
  function readImport(text) {
    const read = C.readTracker(text);
    if (read.problem) { $('im_prob').textContent = read.problem; return; }
    S.plan = C.importPlan(S.db, read);
    const p = S.plan, ni = p.items.length, nr = p.recipes.length, nc = p.items.filter(x => x.checked).length;
    const line = t => '<li>' + esc(t) + '</li>';
    openSheet('<h2>📥 Ready to import</h2><ul class="sum">' +
      line(ni + (ni === 1 ? ' item' : ' items') + (nc ? ' (' + nc + ' checked off)' : '')) +
      line(nr + (nr === 1 ? ' recipe' : ' recipes')) +
      (p.merged ? line(p.merged + ' duplicate name' + (p.merged === 1 ? '' : 's') + ' merged into one') : '') +
      (p.skippedItems || p.skippedRecipes ? line('Already in Basket, skipped: ' + p.skippedItems + ' item' + (p.skippedItems === 1 ? '' : 's') + ', ' + p.skippedRecipes + ' recipe' + (p.skippedRecipes === 1 ? '' : 's')) : '') +
      '</ul><p class="say">' + (ni || nr ? 'Items come in with no store, so they show under All stores. You can tick stores on them afterwards.' : 'Nothing new to import.') + '</p>' +
      '<div class="btns"><button class="btn" type="button" data-close>Cancel</button>' + (ni || nr ? '<button class="btn pri" type="button" data-imgo>Import</button>' : '') + '</div>');
  }
  document.addEventListener('change', e => {
    if (e.target.id !== 'im_file' || !e.target.files[0]) return;
    const r = new FileReader();
    r.onload = () => readImport(String(r.result));
    r.onerror = () => { $('im_prob').textContent = "That file couldn't be read."; };
    r.readAsText(e.target.files[0]);
  });

  // ---------- recipes (G-36 to G-46) ----------
  // Hold a recipe row and drag it to reorder (or ↑ / ↓ on its ⠿ handle); a short tap still opens it.
  function openRecipes(focusRid) {
    const rows = S.db.recipes.map(r => '<div class="rrow" data-rid="' + esc(r.id) + '"><button type="button" class="abtn handle" data-rhandle aria-label="Move ' + esc(r.name) + ': drag, or use the up and down arrow keys">⠿</button>' +
      '<button type="button" class="r-open" data-ropen="' + esc(r.id) + '">🍳 ' + esc(r.name) +
      ' <small>' + r.ings.length + (r.ings.length === 1 ? ' item' : ' items') + '</small></button>' +
      '<button type="button" class="abtn" data-redit="' + esc(r.id) + '" aria-label="Edit ' + esc(r.name) + '">✏️</button>' +
      '<button type="button" class="abtn" data-rdel="' + esc(r.id) + '" aria-label="Delete ' + esc(r.name) + '">🗑️</button></div>').join('');
    openSheet('<h2>📖 Recipes</h2><div class="alist rlist">' + (rows || '<p class="empty">No recipes yet.</p>') + '</div>' +
      '<div class="btns"><button class="btn" type="button" data-rnew>+ New recipe</button><button class="btn pri" type="button" data-close>Done</button></div>');
    if (focusRid) { const h = document.querySelector('#sheet .rrow[data-rid="' + focusRid + '"] [data-rhandle]'); if (h) h.focus(); }
  }
  // G-42/G-43: a recipe's ingredients with their status in this tab, and "Add all" to this tab.
  // keep = redraw of the same visit (after a +, a drag or an Undo): the lines added with + are still remembered
  function viewRecipe(id, keep) {
    const r = C.recipeById(S.db, id); if (!r) return;
    if (!keep || S.viewing !== id) S.plusAdded = [];
    const store = C.storeById(S.db, S.db.meta.tab);
    const tagText = { in: 'in list', got: '✓ got it', nothere: store ? 'in list · not at ' + store.name : '', none: '' };
    // hold a row and drag it to reorder the ingredients (or ↑ / ↓ on its ⠿ handle); saved at once, and Add all follows it
    const rows = C.recipeStatus(S.db, id, S.db.meta.tab).map((s, i) => '<div class="vrow ' + s.state + '" data-i="' + i + '">' +
      '<button type="button" class="abtn handle" data-vhandle aria-label="Move ' + esc(s.name) + ': drag, or use the up and down arrow keys">⠿</button><div class="v-body"><div class="v-top"><span class="v-name">' +
      (s.qty ? '<span class="qty-tag">' + esc(s.qty) + '</span> ' : '') + esc(s.name) + '</span>' +
      (tagText[s.state] ? '<span class="v-tag">' + esc(tagText[s.state]) + '</span>' : '') + '</div>' +
      (s.notes ? '<div class="notes">' + esc(s.notes) + '</div>' : '') + '</div>' +
      // Build 4: "+" adds just this line by Add all's rules; on a line already on the list it raises the qty (release 39)
      '<button type="button" class="abtn vadd" data-vadd="' + i + '" aria-label="' + (s.state === 'in' ? 'Add more ' + esc(s.name) : 'Add ' + esc(s.name) + ' to list' + (store ? ' at ' + esc(store.name) : '')) + '">+</button>' +
      '</div>').join('');
    S.viewing = id;
    openSheet('<h2>🍳 ' + esc(r.name) + '</h2><div class="vlist">' + rows + '</div>' +
      '<div class="btns"><button class="btn pri" type="button" data-addall>🛒 Add all' + (store ? ' to ' + esc(store.name) : '') + '</button></div>' +
      '<div class="btns"><button class="btn" type="button" data-recipes>Back</button><button class="btn" type="button" data-redit="' + esc(r.id) + '">✏️ Edit</button></div>');
  }

  // The recipe being made or edited lives in S.rd until Save, so the popup can be redrawn as rows are added.
  function editRecipe(id) {
    const r = id && C.recipeById(S.db, id);
    S.rd = { id: r ? r.id : null, name: r ? r.name : '', ings: r ? r.ings.map(g => ({ name: g.name, qty: g.qty })) : [] };
    drawRecipe();
  }
  function syncRd() {
    if (!S.rd || !$('rd_name')) return;
    S.rd.name = $('rd_name').value;
    document.querySelectorAll('#sheet [data-ingqty]').forEach(i => { const g = S.rd.ings[+i.dataset.ingqty]; if (g) g.qty = i.value; });
  }
  // Move ingredient row i so it lands right before / after row `to` (drag), or one place (keyboard).
  function shiftAt(a, i, j) {
    i = +i; if (i < 0 || i >= a.length || j < 0 || j > a.length) return false;
    const g = a.splice(i, 1)[0]; a.splice(j > i ? j - 1 : j, 0, g);
    return true;
  }
  function moveIng(i, j) { syncRd(); return shiftAt(S.rd.ings, i, j); }
  // the same move in the recipe's view screen: straight into the saved recipe
  function moveViewIng(i, j) { const r = C.recipeById(S.db, S.viewing); if (r && shiftAt(r.ings, i, j)) Store.save(); }
  function drawRecipe(focusAdd, flash) {
    // hold an ingredient row and drag it to reorder (or ↑ / ↓ on its ⠿ handle); the qty box and ✕ keep working
    const rows = S.rd.ings.map((g, i) => '<div class="ing' + (i === flash ? ' flash' : '') + '" data-i="' + i + '">' +
      '<button type="button" class="abtn handle" data-ihandle aria-label="Move ' + esc(g.name) + ': drag, or use the up and down arrow keys">⠿</button><input class="i-qty" type="text" data-ingqty="' + i + '" value="' + esc(g.qty) + '" placeholder="Qty" aria-label="Quantity of ' + esc(g.name) + '">' +
      '<span class="i-name">' + esc(g.name) + '</span><button type="button" class="abtn" data-ingdel="' + i + '" aria-label="Remove ' + esc(g.name) + '">✕</button></div>').join('');
    openSheet('<h2>' + (S.rd.id ? 'Edit recipe' : 'New recipe') + '</h2><form id="recf" autocomplete="off">' +
      '<label class="field"><span>Recipe name</span><input id="rd_name" type="text" value="' + esc(S.rd.name) + '" placeholder="e.g. Tacos" enterkeyhint="done"></label>' +
      '<div class="field"><span>Ingredients</span><div class="ings">' + (rows || '<p class="empty">No ingredients yet.</p>') + '</div></div>' +
      '<div class="add-row ingadd"><input id="ri_qty" class="i-qty" type="text" placeholder="Qty" aria-label="Quantity (optional)" enterkeyhint="next">' +
      '<input id="ri_name" type="text" placeholder="Add ingredient" aria-label="Add ingredient" enterkeyhint="go">' +
      '<button class="plus" type="button" data-ingadd aria-label="Add ingredient">+</button></div><div id="ri_hints" class="hints"></div>' +
      '<p class="prob" id="rd_prob"></p>' +
      '<div class="btns"><button class="btn" type="button" data-recipes>Cancel</button><button class="btn pri" type="submit">Save</button></div></form>');
    if (focusAdd) $('ri_name').focus();
  }
  // G-39/G-41: add the typed ingredient; the same one twice highlights the row that's already there.
  function addIng(name) {
    syncRd();
    name = C.clean(name != null ? name : $('ri_name').value);
    const qty = $('ri_qty').value;
    if (!name) { $('ri_name').focus(); return; }
    const k = S.rd.ings.findIndex(g => C.norm(g.name) === C.norm(name));
    if (k >= 0) { drawRecipe(true, k); $('rd_prob').textContent = S.rd.ings[k].name + ' is already in this recipe.'; return; }
    S.rd.ings.push({ name, qty: C.clean(qty) });
    drawRecipe(true);
  }
  // suggestions from item names she has used before (list items and other recipes)
  function drawIngHints() {
    const box = $('ri_hints'), q = C.norm($('ri_name').value);
    if (!box) return;
    if (q.length < 2) { box.innerHTML = ''; return; }
    const have = new Set(S.rd.ings.map(g => C.norm(g.name))), seen = new Set(), out = [];
    S.db.items.map(x => x.name).concat(...S.db.recipes.map(r => r.ings.map(g => g.name))).forEach(n => {
      const k = C.norm(n); if (seen.has(k) || have.has(k) || k.indexOf(q) < 0) return; seen.add(k); out.push(n);
    });
    box.innerHTML = out.slice(0, 4).map(n => '<button type="button" class="hint tag" data-ingpick="' + esc(n) + '"><span class="h-name">' + esc(n) + '</span><span class="h-do">+ Add</span></button>').join('');
  }
  function saveRecipe() {
    syncRd();
    if (C.clean($('ri_name').value)) addIng(); // a typed ingredient not added yet still counts
    const f = { name: S.rd.name, ings: S.rd.ings };
    const r = S.rd.id ? C.updateRecipe(S.db, S.rd.id, f) : C.addRecipe(S.db, f);
    if (r.problem) { $('rd_prob').textContent = r.problem; return; }
    S.rd = null; Store.save(); openRecipes();
  }

  // ---------- drag and drop (G-28 to G-30, and the aisle order) ----------
  // Long-press (about 0.4 s; with a mouse, holding or starting to move also works), then move.
  // Two kinds: items in Needed (#list .item) and categories in the Aisle order popup (#sheet .arow).
  // Drops are written by id (core.moveItem / moveCatTo), so a store tab or a search hiding items can't move the wrong one.
  const HOLD_MS = 400, D = { el: null, timer: null };
  // Rows inside popups that can be dragged: their class, the data key holding their id, their keyboard handle,
  // and what a drop or a ↑ / ↓ does (each redraws its popup, which also swallows the click after a drag).
  const SHEET_KINDS = {
    cat: { cls: 'arow', key: 'cat', handle: '[data-chandle]',
      drop: (id, to) => { if (to && C.moveCatTo(S.db, id, to)) commit(); openAisles(); },
      step: (id, dir) => { if (C.moveCat(S.db, id, dir)) { commit(); openAisles(false, id); } } },
    recipe: { cls: 'rrow', key: 'rid', handle: '[data-rhandle]',
      drop: (id, to) => { if (to && C.moveRecipeTo(S.db, id, to)) Store.save(); openRecipes(); },
      step: (id, dir) => { if (C.moveRecipe(S.db, id, dir)) { Store.save(); openRecipes(id); } } },
    // ingredients live in the recipe being edited (S.rd) until Save; "id" here is the row's position
    ing: { cls: 'ing', key: 'i', handle: '[data-ihandle]',
      drop: (i, to) => { if (to) moveIng(i, to.before != null ? +to.before : +to.after + 1); drawRecipe(); },
      step: (i, dir) => {
        const j = +i + dir; if (j < 0 || j >= S.rd.ings.length) return;
        moveIng(i, dir > 0 ? j + 1 : j); drawRecipe();
        const h = document.querySelector('#sheet .ing[data-i="' + j + '"] [data-ihandle]'); if (h) h.focus();
      } },
    view: { cls: 'vrow', key: 'i', handle: '[data-vhandle]',
      drop: (i, to) => { if (to) moveViewIng(i, to.before != null ? +to.before : +to.after + 1); viewRecipe(S.viewing, true); },
      step: (i, dir) => {
        const r = C.recipeById(S.db, S.viewing), j = +i + dir; if (!r || j < 0 || j >= r.ings.length) return;
        moveViewIng(i, dir > 0 ? j + 1 : j); viewRecipe(S.viewing, true);
        const h = document.querySelector('#sheet .vrow[data-i="' + j + '"] [data-vhandle]'); if (h) h.focus();
      } }
  };
  const kindOf = el => Object.keys(SHEET_KINDS).find(k => el.classList.contains(SHEET_KINDS[k].cls)) || 'item';
  // What a drag can pass over: in a popup, the other rows of its kind; for an item, every Needed item AND the
  // category headings between them, so an item can be dropped under another heading (which changes its category).
  function dragGroup(el) {
    const k = SHEET_KINDS[kindOf(el)];
    if (k) {
      const out = [el];
      for (let p = el.previousElementSibling; p && p.classList.contains(k.cls); p = p.previousElementSibling) out.unshift(p);
      for (let n = el.nextElementSibling; n && n.classList.contains(k.cls); n = n.nextElementSibling) out.push(n);
      return out;
    }
    const out = [];
    for (let n = document.querySelector('#list .sec'); n && !n.classList.contains('divider'); n = n.nextElementSibling) if (n.classList.contains('item') || n.classList.contains('cat')) out.push(n);
    return out;
  }
  function dragStart(el, x, y) {
    D.timer = null;
    if (!el.isConnected || (kindOf(el) === 'item' && !$('sheet').hidden)) return;
    const r = el.getBoundingClientRect();
    D.el = el; D.kind = kindOf(el); D.group = dragGroup(el).filter(x => x !== el); D.off = y - r.top; D.moved = false;
    D.ph = document.createElement('div'); D.ph.className = 'ph'; D.ph.style.height = r.height + 'px';
    el.parentNode.insertBefore(D.ph, el);
    Object.assign(el.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', zIndex: 40 });
    el.classList.add('dragging');
    document.body.classList.add('is-dragging');
    if (navigator.vibrate) navigator.vibrate(25);
  }
  function dragMove(y) {
    if (!D.el) return;
    D.moved = true;
    D.el.style.top = (y - D.off) + 'px';
    const next = D.group.find(g => { const b = g.getBoundingClientRect(); return y < b.top + b.height / 2; });
    if (next) { if (D.ph.nextElementSibling !== next) next.parentNode.insertBefore(D.ph, next); }
    else if (D.group.length) { const last = D.group[D.group.length - 1]; if (last.nextElementSibling !== D.ph) last.after(D.ph); }
    const scroller = SHEET_KINDS[D.kind] ? document.querySelector('#sheet .sheet') : window;
    if (y < 70) scroller.scrollBy(0, -12); else if (y > innerHeight - 70) scroller.scrollBy(0, 12);
  }
  function dragEnd() {
    clearTimeout(D.timer); D.timer = null;
    const el = D.el; if (!el) return;
    D.el = null;
    const k = SHEET_KINDS[D.kind], cls = k ? k.cls : 'item', key = k ? k.key : 'id';
    const prev = D.ph.previousElementSibling, next = D.ph.nextElementSibling;
    const to = prev && prev.classList.contains(cls) && prev !== el ? { after: prev.dataset[key] } : next && next.classList.contains(cls) && next !== el ? { before: next.dataset[key] } : null;
    D.ph.remove(); el.removeAttribute('style'); el.classList.remove('dragging'); document.body.classList.remove('is-dragging');
    // G-29: the list (or popup) is redrawn as the drag ends, so the click the browser sends afterwards lands on nothing.
    if (k) { k.drop(el.dataset[key], to); return; }
    // the heading above the drop place is the item's category now (none above = no category)
    let h = null;
    for (let p = prev; p; p = p.previousElementSibling) if (p.classList.contains('cat')) { h = p.dataset.cat; break; }
    if (C.dropItem(S.db, el.dataset.id, to, h)) commit(); else render();
  }
  function dragTarget(e) {
    const row = e.target.closest('#sheet .arow, #sheet .rrow, #sheet .ing, #sheet .vrow');
    if (row) { // ✏️, 🗑️, ✕ and the qty box keep working; the handle and the recipe's name (a short tap opens it) start a drag
      if (e.target.closest('input')) return null;
      const b = e.target.closest('button');
      return !b || b.matches('[data-chandle],[data-rhandle],[data-ihandle],[data-vhandle],.r-open') ? row : null;
    }
    if (e.target.closest('button, input, select, textarea')) return null;
    const el = e.target.closest('#list .item');
    return el && !el.classList.contains('done') ? el : null;
  }
  // the keyboard way to move a category: ↑ / ↓ on its ⠿ handle
  document.addEventListener('keydown', e => {
    const dir = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!dir || !e.target.closest) return;
    const kn = Object.keys(SHEET_KINDS).find(n => e.target.closest(SHEET_KINDS[n].handle)); if (!kn) return;
    e.preventDefault();
    const k = SHEET_KINDS[kn];
    k.step(e.target.closest('.' + k.cls).dataset[k.key], dir);
  });
  document.addEventListener('touchstart', e => {
    const el = dragTarget(e); if (!el || e.touches.length > 1) return;
    const t = e.touches[0]; D.sx = t.clientX; D.sy = t.clientY;
    clearTimeout(D.timer); D.timer = setTimeout(() => dragStart(el, t.clientX, t.clientY), HOLD_MS);
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    const t = e.touches[0];
    if (D.el) { e.preventDefault(); dragMove(t.clientY); return; } // the page doesn't scroll while dragging
    if (D.timer && (Math.abs(t.clientX - D.sx) > 8 || Math.abs(t.clientY - D.sy) > 8)) { clearTimeout(D.timer); D.timer = null; } // a scroll, not a long-press
  }, { passive: false });
  document.addEventListener('touchend', () => { D.touchEndAt = Date.now(); dragEnd(); });
  document.addEventListener('touchcancel', () => { D.touchEndAt = Date.now(); dragEnd(); });
  document.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    if (Date.now() - (D.touchEndAt || 0) < 800) return; // the mouse events a phone sends after a touch are not a new press
    const el = dragTarget(e); if (!el) return;
    D.sx = e.clientX; D.sy = e.clientY; D.mouse = el;
    clearTimeout(D.timer); D.timer = setTimeout(() => dragStart(el, e.clientX, e.clientY), HOLD_MS);
  });
  document.addEventListener('mousemove', e => {
    if (D.el) { e.preventDefault(); dragMove(e.clientY); return; }
    if (D.timer && D.mouse && (Math.abs(e.clientY - D.sy) > 6)) { clearTimeout(D.timer); dragStart(D.mouse, D.sx, D.sy); dragMove(e.clientY); }
  });
  document.addEventListener('mouseup', () => { D.mouse = null; dragEnd(); });
  // The phone rule (with styles.css): no copy / share menu, no text selection and no zoom anywhere, except in
  // the fields she types into. A long-press on anything else (rows, headings, chips, popups) selects nothing.
  const inField = t => { const el = t && (t.nodeType === 3 ? t.parentElement : t); return !!(el && el.closest && el.closest('input, textarea, [contenteditable]')); };
  document.addEventListener('contextmenu', e => { if (!inField(e.target)) e.preventDefault(); });
  document.addEventListener('selectstart', e => { if (!inField(e.target)) e.preventDefault(); });
  // iPhone Safari ignores user-scalable=no for pinches; these stop the pinch there too. Double-tap zoom is
  // off through touch-action:pan-x pan-y in styles.css (a touchend blocker would also eat a fast second tick).
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(n => document.addEventListener(n, e => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

  // ---------- taps ----------
  document.addEventListener('submit', e => {
    if (e.target.id === 'editf') { e.preventDefault(); saveEdit(); return; }
    if (e.target.id === 'recf') { e.preventDefault(); saveRecipe(); return; }
    if (e.target.id === 'catf') {
      e.preventDefault();
      const before = S.db.cats.length, c = C.addCat(S.db, $('c_name').value);
      if (c.problem) { $('c_prob').textContent = c.problem; $('c_name').focus(); return; }
      if (S.db.cats.length === before) { $('c_prob').textContent = c.name + ' is already in the list.'; $('c_name').focus(); return; }
      commit(); openAisles(true);
      return;
    }
    if (e.target.id === 'crenf') {
      e.preventDefault();
      const r = C.renameCat(S.db, S.catEditing, $('cr_name').value);
      if (r.problem) { $('cr_prob').textContent = r.problem; $('cr_name').focus(); return; }
      commit(); openAisles();
      return;
    }
    if (e.target.id === 'renamef') {
      e.preventDefault();
      const r = C.renameStore(S.db, S.storeEditing, $('r_name').value);
      if (r.problem) { $('r_prob').textContent = r.problem; $('r_name').focus(); return; }
      closeSheet(); commit();
      return;
    }
    if (e.target.id === 'storef') {
      e.preventDefault();
      const s = C.addStore(S.db, $('s_name').value);
      if (s.problem) { $('s_prob').textContent = s.problem; $('s_name').focus(); return; }
      C.setTab(S.db, s.id); closeSheet(); commit();
      return;
    }
    if (e.target.id !== 'addf') return;
    e.preventDefault();
    const it = C.addItem(S.db, { name: $('f_name').value, qty: $('f_qty').value, notes: $('f_notes').value, tab: S.db.meta.tab, everyStore: true, cat: S.addCat });
    if (!it) { $('f_name').focus(); return; }
    S.addCat = null; // the add row clears its aisle after adding
    commit();
    $('f_name').focus(); // G-21: keep the keyboard up to add the next one
  });
  document.addEventListener('click', e => {
    const ck = e.target.closest('[data-ck]');
    if (ck) {
      // DECISION 14:07: ticking clears the qty; unticking it within the toast's few seconds puts it back
      const t = C.toggleChecked(S.db, ck.closest('.item').dataset.id, S.lastTick, Date.now());
      S.lastTick = t.last; if (t.changed) commit(); return;
    }
    if (e.target.closest('[data-aisles]')) { openAisles(); return; }
    if (e.target.closest('[data-recipes]')) { S.rd = null; openRecipes(); return; }
    if (e.target.closest('[data-settings]')) { openSettings(); return; }
    if (e.target.closest('[data-addaisle]')) { openAddAisle(); return; }
    if (e.target.closest('[data-aisledone]')) { aisleDone(); return; }
    if (e.target.closest('[data-import]')) { openImport(); return; }
    if (e.target.closest('[data-backup]')) { saveBackup(); return; }
    if (e.target.closest('[data-restore]')) {
      if (!S.restore) return;
      const before = JSON.stringify(S.db);
      S.db = S.restore; S.restore = null; S.search = null; closeSheet(); commit();
      toast('♻️ Restored the backup', () => { S.db = C.sanitize(JSON.parse(before)); commit(); });
      return;
    }
    if (e.target.closest('[data-imlocal]')) { readImport(trackerOnThisPhone()); return; }
    if (e.target.closest('[data-imread]')) { readImport($('im_text').value); return; }
    if (e.target.closest('[data-imgo]')) {
      if (!S.plan) return;
      const before = JSON.stringify(S.db), n = C.applyImport(S.db, S.plan);
      S.plan = null; closeSheet(); commit();
      toast('📥 Imported ' + n.items + (n.items === 1 ? ' item' : ' items') + ' and ' + n.recipes + (n.recipes === 1 ? ' recipe' : ' recipes'), () => { S.db = C.sanitize(JSON.parse(before)); commit(); });
      return;
    }
    if (e.target.closest('[data-rnew]')) { editRecipe(null); $('rd_name').focus(); return; }
    const ro = e.target.closest('[data-ropen]');
    if (ro) { viewRecipe(ro.dataset.ropen); return; }
    const re = e.target.closest('[data-redit]');
    if (re) { editRecipe(re.dataset.redit); return; }
    const va = e.target.closest('[data-vadd]');
    if (va) {
      const before = JSON.stringify(S.db.items), rid = S.viewing, i = va.dataset.vadd;
      const n = C.addOne(S.db, rid, i, S.db.meta.tab); if (!n) return;
      const name = C.recipeById(S.db, rid).ings[+i].name;
      S.plusAdded.push(name); // Add all skips it for the rest of this visit
      commit(); viewRecipe(rid, true);
      const h = document.querySelector('#sheet .vrow[data-i="' + i + '"] [data-vadd]'); if (h) h.focus(); // keep focus on the same +
      toast(n.message, () => {
        // one Undo takes back one +: drop only the last entry for this line, so earlier taps still count for Add all
        const k = S.plusAdded.lastIndexOf(name); if (k >= 0) S.plusAdded.splice(k, 1);
        S.db.items = JSON.parse(before); commit();
        if (S.viewing === rid && $('sheet').querySelector('[data-addall]')) viewRecipe(rid, true);
      });
      return;
    }
    if (e.target.closest('[data-addall]')) {
      const before = JSON.stringify(S.db.items); // Undo puts the whole list back: new items, ticks, store tags and qtys
      const n = C.addAll(S.db, S.viewing, S.db.meta.tab, S.plusAdded);
      if (n) { closeSheet(); commit(); toast(n.message, () => { S.db.items = JSON.parse(before); commit(); }); }
      return;
    }
    const rdl = e.target.closest('[data-rdel]');
    if (rdl) {
      const note = C.deleteRecipe(S.db, rdl.dataset.rdel);
      if (note) { Store.save(); openRecipes(); toast('🗑️ Deleted ' + note.recipe.name, () => { if (C.restoreRecipe(S.db, note)) { Store.save(); if ($('sheet').querySelector('[data-rnew]')) openRecipes(); } }); }
      return;
    }
    if (e.target.closest('[data-ingadd]')) { addIng(); return; }
    const ip = e.target.closest('[data-ingpick]');
    if (ip) { $('ri_name').value = ip.dataset.ingpick; addIng(); return; }
    const idl = e.target.closest('[data-ingdel]');
    if (idl) { syncRd(); S.rd.ings.splice(+idl.dataset.ingdel, 1); drawRecipe(); return; }
    if (e.target.closest('[data-search]')) { if (S.search == null) { S.search = ''; render(); $('q').focus(); } else closeSearch(); return; }
    if (e.target.closest('[data-qclose]')) { closeSearch(); return; }
    const crow = e.target.closest('.arow');
    if (crow) {
      const cid = crow.dataset.cat;
      if (e.target.closest('[data-cren]')) { openRenameCat(cid); return; }
      if (e.target.closest('[data-cdel]')) {
        const note = C.deleteCat(S.db, cid);
        if (note) { commit(); openAisles(); toast('🗑️ Deleted ' + note.cat.name, () => { if (C.restoreCat(S.db, note)) { commit(); if (!$('sheet').hidden && $('catf')) openAisles(); } }); }
        return;
      }
      return;
    }
    const hb = e.target.closest('[data-hint]');
    if (hb) {
      const msg = C.applyHint(S.db, hb.dataset.hint, S.db.meta.tab);
      if (msg) { commit(); toast(msg); }
      $('f_name').focus();
      return;
    }
    const tb = e.target.closest('[data-tab]');
    if (tb) {
      // tapping the store tab you're already on opens its settings (rename, move, delete)
      if (tb.dataset.tab === S.db.meta.tab && tb.dataset.tab !== 'all') { openStore(tb.dataset.tab); return; }
      S.search = null; // G-32: switching tab clears the search
      C.setTab(S.db, tb.dataset.tab); commit(); return;
    }
    const sm = e.target.closest('[data-smove]');
    if (sm) { if (C.moveStore(S.db, S.storeEditing, +sm.dataset.smove)) { commit(); openStore(S.storeEditing); } return; }
    if (e.target.closest('[data-sdel]')) { askDeleteStore(S.storeEditing); return; }
    if (e.target.closest('[data-sdelyes]')) {
      const note = C.deleteStore(S.db, S.storeEditing);
      closeSheet();
      if (note) { commit(); toast('🗑️ Deleted ' + note.store.name, () => { if (C.restoreStore(S.db, note)) commit(); }); }
      return;
    }
    if (e.target.closest('[data-newstore]')) { openNewStore(); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const note = C.deleteItem(S.db, del.closest('.item').dataset.id);
      if (note) { commit(); toast('🗑️ Removed ' + note.item.name, () => { if (C.restoreItem(S.db, note)) commit(); }); }
      return;
    }
    // a short tap anywhere on the row (its edges and padding too) opens edit; the tick circle and 🗑️ are handled above
    const row = e.target.closest('#list .item');
    if (row && !e.target.closest('button')) openEdit(row.dataset.id);
  });
  // A last save when the app is put away (the write is normally already done).
  window.addEventListener('resize', updateFades);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && S.db) Store.save(); });

  // G-1: offline support once it's on a web address (GitHub Pages). Opened from a file, there's nothing to register.
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});

  (async () => {
    S.db = C.sanitize(await Store.load());
    render();
    window.__basket = { S, C, render, Store, fitSheet, ready: true };
  })();
})();
