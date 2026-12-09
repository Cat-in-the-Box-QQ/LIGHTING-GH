document.addEventListener('DOMContentLoaded', async () => {
  // BookingStore.load() ไม่ throw — อ่าน view ไม่ได้ก็แค่ไม่มีบรรทัดยอดจองบนการ์ด
  await Promise.all([DB.load(), AccessoryStore.load(), AdminAuth.ready, BookingStore.load()]);

  let accessories = AccessoryStore.getAll();
  let page = 1;
  const htmlEsc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function accessoryImageSrc(item) {
    const raw = String(item?.image || '').trim();
    if (!raw) return 'images/placeholder.svg';
    if (/^(https?:)?\/\//i.test(raw) || /^(data:image\/|blob:)/i.test(raw)) return raw;
    return raw.replace(/^\/+/, '');
  }
  const listEl = document.getElementById('accessoryGrid');
  const resultEl = document.getElementById('accessoryResult');
  const adminInfoEl = document.getElementById('accessoryAdminInfo');
  const actionStatusEl = document.getElementById('accessoryActionStatus');
  const searchEl = document.getElementById('accessorySearch');
  const sortEl = document.getElementById('accessorySort');
  const pageSizeEl = document.getElementById('accessoryPageSize');
  const paginationEl = document.getElementById('accessoryPagination');
  const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('accessoryModal'));
  const editorModal = bootstrap.Modal.getOrCreateInstance(document.getElementById('accessoryEditorModal'));

  // รอบ 13: dropdown "ทุกหมวด" ถูกแทนด้วยแผงติ๊ก (js/facet-filter.js) ตัวเดียวกับหน้าคลัง
  // — ผู้ใช้ขอให้ตัวกรองเหมือนกันทุกหน้า ตัวเลือกจึงต้องโชว์จำนวนของจริงและติ๊กได้หลายค่า
  let facet = null;

  // แถวที่ส่งเข้าตัวกรอง: แนบชื่อรุ่นที่ใช้ด้วยกันไว้ให้ค้นเจอด้วย
  // (เดิมค้นได้จากชื่อ fixture ในช่องค้น แต่ตัวกรองไม่รู้ว่าของชิ้นนั้นใช้กับอะไร)
  function facetRows() {
    const fixtures = DB.getAll().filter((fixture) => inferItemType(fixture) !== 'accessory');
    return visibleItems(accessories, adminUnlocked()).map((item) => {
      const linkedById = fixtureNames(item.compatibleWith || []);
      const itemName = String(item.name || '').trim().toLowerCase();
      const linkedByLegacyName = fixtures.filter((fixture) => Array.isArray(fixture.accessories)
        && fixture.accessories.some((name) => String(name || '').trim().toLowerCase() === itemName));
      const linked = [...new Map([...linkedById, ...linkedByLegacyName].map((fixture) => [Number(fixture.id), fixture])).values()];
      return {
        ...item,
        _compatibleText: linked.map((fixture) => `${fixture.brand || ''} ${fixture.model || ''}`.trim()).join(' '),
      };
    });
  }

  function facetSpec() {
    const ig = window.ItemGroups;
    const rows = facetRows();
    const uniq = (arr) => [...new Set(arr.filter(Boolean))];
    return [
      {
        key: 'categoryKey', param: 'cat', label: 'หมวดหมู่', labelEn: 'Category',
        // เรียงตามลำดับที่ admin ตั้งไว้ในตารางหมวดหมู่ (sort_order) = ไฟ · อุปกรณ์ไฟ · กริป · ริก · กล้อง · อื่น ๆ
        // ไม่ใช่เรียงตามจำนวนของ — ผู้ใช้ขอตรง ๆ ว่า "อุปกรณ์ไฟเรียงถัดจากไฟ"
        // และตรงกับที่ฟอร์มจองใช้อยู่แล้ว (groupCatalogue() เรียงตาม sort_order)
        order: 'spec',
        values: (ig ? ig.list() : []).map((c) => ({ value: c.key, label: ig.label(c.key) })),
        maxShown: 8,
      },
      {
        key: 'category', param: 'ptype', label: 'ประเภท', labelEn: 'Type',
        values: typeNameLabelList(uniq(rows.flatMap((it) => splitTagParts(it.category))).sort((a, b) => a.localeCompare(b))),
        maxShown: 8,
      },
      {
        key: 'brand', param: 'brand', label: 'แบรนด์', labelEn: 'Brand',
        values: uniq(rows.map((it) => it.brand)).sort((a, b) => a.localeCompare(b))
          .map((v) => ({ value: v, label: v })),
        maxShown: 8,
      },
      {
        key: 'inStock', param: 'stock', label: 'จำนวนในคลัง', labelEn: 'Stock',
        values: [{ value: 'yes', label: 'ระบุจำนวนไว้แล้ว', labelEn: 'Stock recorded' }],
      },
      {
        // อุปกรณ์เสริม 70 จาก 72 รายการยังไม่ระบุจำนวน -> จองไม่ได้
        // กลุ่มนี้มีไว้ตามหาของที่ต้องไปกรอกข้อมูลเพิ่มให้เจอในคลิกเดียว
        key: 'noStockRecord', param: 'nostock', label: 'ข้อมูลไม่ครบ', labelEn: 'Missing data',
        values: [{ value: 'yes', label: 'ยังไม่ระบุจำนวน', labelEn: 'Stock not recorded' }],
      },
    ];
  }

  function createFacet() {
    return FacetFilter.create({
      panel: document.getElementById('facetPanel'),
      pills: document.getElementById('facetPills'),
      searchInput: searchEl,
      facets: facetSpec,
      items: facetRows,
      // visibleItems() กรองของซ่อนตามสิทธิ์ admin ให้แล้ว จึงส่ง includeHidden = true
      filter: (items, state, ignoreKey) => filterFixtures(items, filtersFromFacetState(state, { includeHidden: true }), ignoreKey),
      valuesOf: (item, key) => facetValueOf(item, key),
      onChange: () => { page = 1; render(); syncSearchClear(); },
      onRender: () => syncSearchClear(),
    });
  }

  // ปุ่ม ✕ ในช่องค้น โผล่เฉพาะตอนมีข้อความ (ไม่งั้นเป็นปุ่มเปล่าให้กดพลาด)
  function syncSearchClear() {
    const btn = document.getElementById('accessorySearchClear');
    if (!btn || !searchEl) return;
    btn.hidden = !searchEl.value;
  }

  function flashStatus(message, ok = true) {
    actionStatusEl.className = `small inline-status mb-3 ${ok ? 'text-success' : 'text-danger'}`;
    actionStatusEl.textContent = message;
    clearTimeout(window.__accessoryStatusTimer);
    window.__accessoryStatusTimer = setTimeout(() => {
      actionStatusEl.textContent = '';
    }, 3000);
  }

  async function reloadData() {
    await Promise.all([DB.load(), AccessoryStore.load()]);
    accessories = AccessoryStore.getAll();
    // ตัวเลือกในแผงกรองมาจากข้อมูลจริง (แบรนด์/ชนิด) จึงต้องวาดใหม่หลังข้อมูลเปลี่ยน
    // ไม่งั้นของที่เพิ่งเพิ่มจะไม่มีให้เลือกกรองจนกว่าจะรีโหลดหน้า
    if (facet) facet.render();
  }

  function currentPageSize() {
    const value = pageSizeEl?.value || '12';
    return value === 'all' ? null : Number(value);
  }

  function fixtureNames(ids) {
    return (ids || []).map((id) => DB.getById(id)).filter(Boolean);
  }

  function fixtureLinks(ids) {
    const linked = fixtureNames(ids);
    if (!linked.length) return 'ยังไม่ระบุ';
    return linked.map((item) => `<a class="accessory-fixture-link" href="/fixture.html?id=${encodeURIComponent(item.id)}">${htmlEsc(`${item.brand} ${item.model}`)}</a>`).join(', ');
  }

  function adminUnlocked() {
    return typeof AdminAuth !== 'undefined' && AdminAuth.isUnlocked();
  }

  function sortAccessories(items) {
    const sortBy = sortEl.value;
    const arr = [...items];
    if (sortBy === 'name_desc') {
      arr.sort((a, b) => String(b.name || '').localeCompare(String(a.name || '')));
    } else if (sortBy === 'brand_asc') {
      arr.sort((a, b) => String(a.brand || '').localeCompare(String(b.brand || '')) || String(a.name || '').localeCompare(String(b.name || '')));
    } else if (sortBy === 'brand_desc') {
      arr.sort((a, b) => String(b.brand || '').localeCompare(String(a.brand || '')) || String(a.name || '').localeCompare(String(b.name || '')));
    } else if (sortBy === 'stock_desc') {
      arr.sort((a, b) => getStockCount(b) - getStockCount(a) || String(a.name || '').localeCompare(String(b.name || '')));
    } else if (sortBy === 'stock_asc') {
      arr.sort((a, b) => getStockCount(a) - getStockCount(b) || String(a.name || '').localeCompare(String(b.name || '')));
    } else {
      arr.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    }
    return arr;
  }

  function renderPagination(totalPages) {
    paginationEl.innerHTML = '';
    const pageSize = currentPageSize();
    if (!pageSize || totalPages <= 1) return;

    for (let i = 1; i <= totalPages; i++) {
      const li = document.createElement('li');
      li.className = 'page-item' + (i === page ? ' active' : '');
      li.innerHTML = `<a class="page-link" href="#">${i}</a>`;
      li.addEventListener('click', (e) => {
        e.preventDefault();
        page = i;
        render();
      });
      paginationEl.appendChild(li);
    }
  }

  async function openAccessoryEditor(accessoryId) {
    const accessory = AccessoryStore.getById(accessoryId);
    if (!accessory) return;

    document.getElementById('accessoryEditorTitle').textContent = `แก้ไขอุปกรณ์เสริม · ${accessory.name}`;
    document.getElementById('accessoryEditorBody').innerHTML = accessoryEditorHtml(accessory, 'modalAccessoryEditor');

    bindAccessoryEditor('modalAccessoryEditor', Number(accessoryId), async ({ item }) => {
      await reloadData();
      render();
      editorModal.hide();
      if (item) {
        showDetail(item.id);
        flashStatus(`บันทึก ${item.name} แล้ว`);
      }
    }, {
      onCancel: () => editorModal.hide(),
    });

    editorModal.show();
  }

  async function toggleAccessoryHidden(accessoryId) {
    const current = AccessoryStore.getById(accessoryId);
    if (!current) return;
    const nextHidden = !current.hidden;
    try {
      await AccessoryStore.update(accessoryId, { hidden: nextHidden });
    } catch (err) {
      flashStatus(describeSaveError(err), false);
      return;
    }
    await reloadData();
    render();
    modal.hide();
    flashStatus(nextHidden ? `ซ่อน ${current.name} แล้ว` : `ยกเลิกซ่อน ${current.name} แล้ว`);
  }

  async function deleteAccessory(accessoryId) {
    const current = AccessoryStore.getById(accessoryId);
    if (!current) return;
    if (!window.confirm(`ลบ Accessory “${current.name}” ใช่หรือไม่?`)) return;
    try {
      await deleteAccessoryAndRelations(accessoryId);
    } catch (err) {
      flashStatus(describeSaveError(err), false);
      return;
    }
    await reloadData();
    render();
    editorModal.hide();
    modal.hide();
    flashStatus(`ลบ ${current.name} แล้ว`);
  }

  async function addAccessoryToSet(id, qty = 1) {
    const acc = AccessoryStore.getById(id);
    if (!acc) return;
    // เก็บ accessory ในชุดด้วย key ขึ้นต้น a เพื่อไม่ให้ชน id ของ fixture
    addFixtureToCurrentSet(`a${id}`, qty);
    flashStatus(`เพิ่ม ${acc.name} จำนวน ${qty} เข้าชุดแล้ว`);
  }

  function renderAdminArea(accessoryId) {
    const area = document.getElementById('accessoryAdminArea');
    if (!area) return;
    area.innerHTML = '';

    if (adminUnlocked()) {
      const accessory = AccessoryStore.getById(accessoryId);
      area.innerHTML = `
        <div class="d-flex gap-2 flex-wrap justify-content-end w-100">
          <button type="button" id="accessoryEditBtn" class="btn btn-outline-danger btn-sm">แก้ไข</button>
          <button type="button" id="accessoryHideBtn" class="btn btn-outline-warning btn-sm">${accessory.hidden ? 'ยกเลิกซ่อน' : 'ซ่อน'}</button>
          <button type="button" id="accessoryDeleteBtn" class="btn btn-outline-danger btn-sm">ลบ</button>
        </div>`;

      document.getElementById('accessoryEditBtn').addEventListener('click', () => openAccessoryEditor(Number(accessoryId)));
      document.getElementById('accessoryHideBtn').addEventListener('click', () => toggleAccessoryHidden(Number(accessoryId)));
      document.getElementById('accessoryDeleteBtn').addEventListener('click', () => deleteAccessory(Number(accessoryId)));
    }
  }

  function showDetail(id) {
    const item = AccessoryStore.getById(id);
    if (!item) return;
    const compatible = fixtureNames(item.compatibleWith || []);
    const compatibleLinks = fixtureLinks(item.compatibleWith || []);
    document.getElementById('accessoryTitle').textContent = item.name;
    document.getElementById('accessoryBody').innerHTML = `
      <div class="row g-3 align-items-start">
        <div class="col-md-5">
          <img src="${htmlEsc(accessoryImageSrc(item))}" class="img-fluid rounded accessory-detail-image" alt="${htmlEsc(item.name)}" onerror="this.onerror=null;this.src='images/placeholder.svg'">
        </div>
        <div class="col-md-7">
          <div class="spec-row"><span>แบรนด์</span><span>${htmlEsc(item.brand || '-')}</span></div>
      <div class="spec-row"><span>ประเภท</span><span>${item.category ? badgesHtmlFromCommaList(item.category) : '-'}</span></div>
      <div class="spec-row"><span>สถานะ</span><span>${item.hidden ? 'ถูกซ่อน' : 'แสดง'}</span></div>
      <div class="spec-row"><span>จำนวนในคลัง</span><span>${htmlEsc(item.stock || '-')}</span></div>
      ${hasSetOption(item) ? `<div class="spec-row"><span>จำนวนต่อชุด</span><span>${getUnitsPerSet(item)} ชิ้น</span></div>` : ''}
      ${item.stockNote ? `<div class="spec-row"><span>หมายเหตุ</span><span>${htmlEsc(item.stockNote)}</span></div>` : ''}
      <div class="filter-panel mt-3">
        <h6 class="mb-2">ใช้กับอุปกรณ์</h6>
        ${compatible.length
          ? `<ul class="mb-0 small">${compatibleLinks}</ul>`
          : `<div class="text-muted small">ยังไม่ระบุอุปกรณ์ที่ใช้ร่วมกัน</div>`}
          </div>
        </div>
      </div>`;
    renderAdminArea(id);

    // ผูกปุ่ม + และ + ชุด ใน footer ของ popup accessory
    const accQty = document.getElementById('accessoryDetailQtyInput');
    const accAddBtn = document.getElementById('accessoryDetailAddBtn');
    const accAddSetBtn = document.getElementById('accessoryDetailAddSetBtn');
    const acc = AccessoryStore.getById(id);

    if (accQty) accQty.value = 1;

    if (accAddBtn) {
      accAddBtn.onclick = () => addAccessoryToSet(id, Math.max(Number(accQty && accQty.value) || 1, 1));
    }

    if (accAddSetBtn) {
      const showSet = hasSetOption(acc);
      accAddSetBtn.style.display = showSet ? 'inline-flex' : 'none';
      accAddSetBtn.onclick = () => {
        const setUnits = getUnitsPerSet(acc) || 1;
        const setCount = Math.max(Number(accQty && accQty.value) || 1, 1);
        addAccessoryToSet(id, setUnits * setCount);
        flashStatus(`เพิ่ม ${acc.name} จำนวน ${setCount} ชุดแล้ว`);
      };
    }

    modal.show();
  }

  function render() {
    // ช่องค้นต้องเจอชื่อรุ่นที่ใช้ด้วยกันด้วย (เช่นค้น "600d" แล้วเจอสายที่ต่อกับโคมรุ่นนั้น)
    // filterFixtures() อ่าน f.compatibleText อยู่แล้ว จึงแนบค่าที่คำนวณไว้เข้าไปให้
    const q = (facet ? facet.raw().q : (searchEl.value || '')).trim();
    const filters = filtersFromFacetState(facet ? facet.raw() : null, { includeHidden: true });
    // Defer q filtering to the full text below so linked fixture names are included too.
    filters.q = '';
    let filtered = filterFixtures(facetRows(), filters)
      .filter((item) => {
        if (!q) return true;
        const hay = `${item.name} ${item.brand || ''} ${item.category || ''} ${item._compatibleText || ''}`.toLowerCase();
        return hay.includes(q.toLowerCase());
      });

    filtered = sortAccessories(filtered);

    // บอกด้วยว่ากรองจากกี่รายการ — ถ้าเขียนแค่ "พบ 2 รายการ" ผู้ใช้จะไม่รู้ว่า
    // ตัวกรองค้างอยู่ แล้วนึกว่าของในคลังหายไปจริง ๆ
    const allCount = facetRows().length;
    resultEl.textContent = filtered.length === allCount
      ? `ทั้งหมด ${allCount} รายการ`
      : `พบ ${filtered.length} จาก ${allCount} รายการ`;
    adminInfoEl.textContent = adminUnlocked()
      ? 'โหมดผู้ดูแลระบบ (admin) ทำงานอยู่: มีปุ่มแก้ไข / ซ่อน / ลบ ในกล่องรายละเอียด'
      : 'หากต้องการแก้ไขอุปกรณ์เสริม ให้ปลดล็อกผู้ดูแลระบบผ่านหน้าเข้าสู่ระบบก่อน';
    listEl.innerHTML = '';

    if (!filtered.length) {
      listEl.innerHTML = '<div class="col-12"><div class="alert alert-warning">ไม่พบอุปกรณ์เสริมตามคำค้น</div></div>';
      renderPagination(1);
      return;
    }

    const pageSize = currentPageSize();
    const totalPages = pageSize ? Math.max(Math.ceil(filtered.length / pageSize), 1) : 1;
    if (page > totalPages) page = totalPages;
    const start = pageSize ? (page - 1) * pageSize : 0;
    const pageItems = pageSize ? filtered.slice(start, start + pageSize) : filtered;

    pageItems.forEach((item) => {
      const compatibleLinks = fixtureLinks(item.compatibleWith || []);
      const col = document.createElement('div');
      col.className = 'col-6 col-lg-4';
      // จำนวนที่มีไปโชว์เด่น ๆ ที่มุมขวาล่างแทนบรรทัดกลางการ์ด
      // ถ้าไม่รู้จำนวน (stock ว่าง) ให้บอกตรง ๆ ว่ายังไม่ระบุ — ดีกว่าปล่อยว่าง
      // เพราะจะแยกไม่ออกว่า "หมด" หรือ "ยังไม่ได้กรอก"
      const stockPill = stockPillHtml(item);
      const bookingLine = bookingLineHtml('accessory', item.id);
      const bookLink = bookLinkHtml('accessory', item.id);
      col.innerHTML = `
        <div class="filter-panel h-100 accessory-card" id="accessory-card-${Number(item.id)}" role="button" data-id="${Number(item.id)}">
          <img class="accessory-card-image" src="${htmlEsc(accessoryImageSrc(item))}" alt="${htmlEsc(item.name || 'อุปกรณ์เสริม')}" loading="lazy" onerror="this.onerror=null;this.src='images/placeholder.svg'">
          <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
            <strong>${item.name}</strong>
            <div class="d-flex gap-1 flex-wrap">
              <span class="badge bg-light text-dark border" data-i18n-skip>${typeNameLabel('accessory')}</span>
              ${item.hidden ? `<span class="badge bg-danger">ถูกซ่อน</span>` : ''}
            </div>
          </div>
          <div class="small text-muted mb-1">${item.brand || '-'}</div>
          <div class="d-flex flex-wrap gap-1 mb-2">${item.category ? badgesHtmlFromCommaList(item.category, 'badge-type', { short: true }) : ''}</div>
          ${stockPill || bookingLine ? '' : `<div class="small text-muted mb-2">ยังไม่ระบุจำนวน</div>`}
          <div class="small"><strong>ใช้กับ:</strong> ${compatibleLinks}</div>
          ${adminUnlocked() ? `<div class="small text-danger mt-2">ผู้ดูแลระบบ: คลิกเพื่อแก้ไข / ซ่อน / ลบ</div>` : ''}
          ${stockPill ? `<div class="card-stock-row">${stockPill}</div>` : ''}
          ${bookingLine ? `<div class="card-booking-row">${bookingLine}</div>` : ''}
          ${bookLink ? `<div class="card-book-row">${bookLink}</div>` : ''}
        </div>`;
      listEl.appendChild(col);
    });

    listEl.querySelectorAll('.accessory-card').forEach((card) => {
      card.addEventListener('click', (ev) => {
        if (ev.target.closest('a')) return;
        showDetail(card.dataset.id);
      });
    });

    // ลิงก์ "จอง" ต้องไม่เปิด modal รายละเอียดของการ์ดไปด้วย
    bindBookLinks(listEl);

    renderPagination(totalPages);
  }

  // ช่องค้นถูกจัดการโดยแผงกรองแล้ว (มี debounce 220ms ของตัวเอง) — ผูกแค่ตัวเรียงลำดับกับจำนวนต่อหน้า
  [sortEl, pageSizeEl].forEach((el) => {
    if (!el) return;
    el.addEventListener('input', () => { page = 1; render(); });
    el.addEventListener('change', () => { page = 1; render(); });
  });

  // สร้างตัวกรองก่อน แล้วค่อยอ่าน query string (ลิงก์ ?q= / ?cat= / ?ptype= / ?brand= ใช้ได้)
  facet = createFacet();
  facet.readUrl(location.search);

  // admin เพิ่ม/แก้ชื่อ/ลบหมวดจากการ์ด -> วาดแผงกรองและการ์ดใหม่ให้ตรงกันทันที
  window.addEventListener('itemgroups:changed', () => { facet.render(); render(); });

  // ปุ่มเปิด/ซ่อนแผงบนมือถือ — ให้ js/facet-filter.js จัดการป้ายเอง (รวมตัวเลขตัวกรองที่ติ๊กไว้)
  const mobileFilterPanel = document.getElementById('accessoryFiltersPanel');
  if (mobileFilterPanel) {
    facet.bindMobileToggle(document.getElementById('mobileFilterToggle'), mobileFilterPanel);
  }

  const searchClear = document.getElementById('accessorySearchClear');
  if (searchClear) {
    searchClear.addEventListener('click', () => {
      searchEl.value = '';
      facet.setState({ q: '' });
      searchEl.focus();
    });
  }

  const resetBtn = document.getElementById('accessoryReset');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      facet.reset();
      page = 1;
      render();
      if (mobileFilterPanel) {
        mobileFilterPanel.classList.remove('is-open');
        const tgl = document.getElementById('mobileFilterToggle');
        if (tgl && tgl.__setLabel) tgl.__setLabel(false);
      }
    });
  }

  render();
  const targetItemId = new URLSearchParams(window.location.search || '').get('item');
  if (targetItemId) {
    const requested = AccessoryStore.getById(targetItemId);
    if (requested) {
      const ordered = sortAccessories(visibleItems(accessories, adminUnlocked()));
      const targetIndex = ordered.findIndex((item) => Number(item.id) === Number(requested.id));
      const pageSize = currentPageSize();
      if (targetIndex >= 0 && pageSize) page = Math.floor(targetIndex / pageSize) + 1;
      render();
      requestAnimationFrame(() => {
        const card = document.getElementById(`accessory-card-${Number(requested.id)}`);
        if (card) {
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          card.classList.add('accessory-card-target');
          setTimeout(() => card.classList.remove('accessory-card-target'), 2200);
        }
        // Open the exact accessory details, so the destination is clearly the requested item.
        showDetail(requested.id);
      });
    }
  }
});
