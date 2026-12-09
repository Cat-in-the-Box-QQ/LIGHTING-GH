// inventory.js - ตารางสถานะสต็อก "ของวันนี้" + แผงกรองแบบติ๊ก
//
// รอบ 13: ผู้ใช้ขอให้ตัวกรอง "เหมือน ๆ กันทุกหน้า" หน้านี้จึงเลิกใช้ dropdown
// "ทุกกลุ่ม" (ที่เลือกได้ทีละค่า และซ้อนความหมายกับชนิดข้อมูลของหน้าคลัง)
// แล้วใช้ js/facet-filter.js ตัวเดียวกับหน้าคลังแทน — กติกาเดียวกันทุกจุด:
// ติ๊กได้หลายตัว · OR ในกลุ่ม / AND ข้ามกลุ่ม · นับจำนวนข้างทุกตัวเลือก ·
// สิ่งที่ติ๊กไว้โผล่เป็นแถบ chip กด ✕ ปิดทีละตัวได้ · ล้างทั้งหมดปุ่มเดียว
//
// สิ่งที่หน้านี้มีคนเดียวคือกลุ่ม "สถานะวันนี้" ซึ่งอ่านจากระบบจองจริง
// (มีของติดจอง · จ่ายออกแล้ว · ยังว่างครบ · ยังไม่ระบุจำนวน) —
// ค่าพวกนี้เปลี่ยนตามวัน จึงคำนวณใหม่ทุกครั้งที่วาด ไม่ใช่คอลัมน์ในฐานข้อมูล

document.addEventListener('DOMContentLoaded', async () => {
  // BookingStore.load() ไม่ throw — ถ้ายังไม่ได้รัน SQL ของระบบจอง
  // ตารางนี้จะถอยกลับไปใช้คอลัมน์ reserved/in_use เดิม (ซึ่งยังเป็น 0 ทุกแถว)
  // ItemGroups.ready() ต้องรอก่อนวาดแผงกรอง ไม่งั้นชื่อหมวดจะได้ค่าตั้งต้นแล้วไม่ยอมเปลี่ยน
  // (ready() ไม่ reject เด็ดขาด — อ่านตารางไม่ได้ก็ใช้หมวดตั้งต้น 6 หมวด หน้าเว็บไม่พัง)
  await Promise.all([DB.load(), AccessoryStore.load(), BookingStore.load(),
    (window.ItemGroups ? window.ItemGroups.ready() : Promise.resolve(null))]);

  const accessories = AccessoryStore.getAll();
  const openRepairsByFixture = new Map();
  let repairReadError = '';
  if (window.sb) {
    const { data, error } = await window.sb.from('repair_records').select('fixture_id').neq('status', 'repaired');
    if (error) repairReadError = error.message || String(error);
    else (data || []).forEach((row) => {
      const id = Number(row.fixture_id);
      if (id > 0) openRepairsByFixture.set(id, (openRepairsByFixture.get(id) || 0) + 1);
    });
  } else repairReadError = 'Supabase client unavailable';
  const tomorrowBookedByKey = new Map();
  let tomorrowAvailabilityReady = false;
  let tomorrowAvailabilityError = '';
  try {
    if (window.BookingLiveProvider) {
      const today = await BookingLiveProvider.bizToday();
      const tomorrowDate = new Date(`${today}T00:00:00Z`);
      tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
      const tomorrowISO = tomorrowDate.toISOString().slice(0, 10);
      const result = await BookingLiveProvider.availabilityForDay(tomorrowISO);
      if (result.ok) {
        result.rows.forEach((item) => tomorrowBookedByKey.set(`${item.itemType}:${item.itemId}`, item.booked));
        tomorrowAvailabilityReady = true;
      } else tomorrowAvailabilityError = result.error || '';
    }
  } catch (error) {
    tomorrowAvailabilityError = String(error?.message || error || '');
  }

  const tbody = document.getElementById('inventoryBody');
  const searchInput = document.getElementById('inventorySearch');
  const resultEl = document.getElementById('inventoryResult');
  const bookingStatusEl = document.getElementById('inventoryBookingStatus');
  const expanded = new Set();

  let facet = null;
  let rows = [];

  // ---- สถานะของวันนี้ -------------------------------------------------------
  function bookingOf(f) {
    return (typeof BookingStore !== 'undefined') ? BookingStore.get('fixture', f.id) : null;
  }

  // ยอดจริงจากระบบจอง (view v_item_availability) — ก้อนเดียวกับที่ trigger ใช้ตัดสินว่าจองเกินไหม
  // คอลัมน์ f.reserved / f.inUse ของเดิมเป็นค่ากรอกมือและยังเป็น 0 ทุกแถว จึงใช้เป็นทางถอยเท่านั้น
  function numbersOf(f) {
    const available = getStockCount(f);
    const booking = bookingOf(f);
    const reserved = booking ? booking.reserved : Number(f.reserved || 0);
    const inUse = booking ? booking.outCount : Number(f.inUse || 0);
    const damaged = Number(openRepairsByFixture.get(Number(f.id)) || 0);
    const netStock = Math.max(available - damaged, 0);
    const bookingAlreadyExcludesRepairs = booking && booking.stock !== null && booking.stock !== undefined
      && Number(booking.stock) === netStock;
    const remaining = (booking && booking.available !== null && booking.available !== undefined)
      ? Math.max(Number(booking.available) - (bookingAlreadyExcludesRepairs ? 0 : damaged), 0)
      : Math.max(available - reserved - inUse - damaged, 0);
    const unknown = booking ? !!booking.stockUnknown : !String(f.stock || '').trim();
    return { available, reserved, inUse, damaged, remaining, unknown };
  }

  // สถานะหนึ่งค่าต่อแถว — ใช้ทั้งวาดตารางและนับในแผงกรอง
  function todayStateOf(f) {
    const n = numbersOf(f);
    if (n.unknown) return 'unknown';     // ยังไม่ระบุจำนวน -> จองไม่ได้อยู่แล้ว
    if (n.inUse > 0) return 'out';       // จ่ายออกจากคลังแล้ววันนี้
    if (n.reserved > 0) return 'booked'; // มีคนจองไว้แต่ยังไม่ได้จ่ายออก
    return 'free';                       // ยังว่างครบ
  }

  // ---- accessories ที่ผูกกับอุปกรณ์แต่ละตัว (แถวที่กางออก) --------------------
  function accessoryRecordsForFixture(fixture) {
    const byName = new Map();

    const directNames = Array.isArray(fixture.accessories) ? fixture.accessories : [];
    directNames.forEach((name) => {
      const key = String(name).trim().toLowerCase();
      if (!key) return;
      if (!byName.has(key)) {
        const match = accessories.find((a) => String(a.name || '').trim().toLowerCase() === key);
        byName.set(key, match || {
          id: `virtual-${fixture.id}-${key}`,
          name,
          brand: fixture.brand,
          category: 'Accessory',
          stock: null,
          compatibleWith: [fixture.id]
        });
      }
    });

    accessories.forEach((acc) => {
      if ((acc.compatibleWith || []).includes(Number(fixture.id))) {
        const key = String(acc.name || '').trim().toLowerCase();
        if (!byName.has(key)) byName.set(key, acc);
      }
    });

    return [...byName.values()].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }

  // ---- แผงกรอง ---------------------------------------------------------------
  // สร้างแถวครั้งเดียวพร้อมแนบค่าที่ตัวกรองต้องอ่าน (_todayState / _accCount)
  // เพราะ js/search.js ไม่รู้จัก BookingStore — ให้หน้านี้แนบมาให้แล้วอ่านเป็นค่าธรรมดา
  function buildRows() {
    return visibleItems(DB.getAll().filter((item) => inferItemType(item) !== 'accessory'), false)
      .map((f) => {
        const accList = accessoryRecordsForFixture(f);
        return { ...f, _todayState: todayStateOf(f), _accCount: accList.length, _accList: accList };
      });
  }

  function facetSpec() {
    const ig = window.ItemGroups;
    const uniq = (arr) => [...new Set(arr.filter(Boolean))];
    return [
      {
        key: 'today', param: 'today', label: 'สถานะวันนี้', labelEn: 'Today',
        // ลำดับที่เขียนไว้คือลำดับที่ตั้งใจให้ผู้ใช้เห็น ไม่ใช่เรียงตามจำนวน
        order: 'spec',
        // เรียงตาม "เรื่องที่ต้องดูก่อน" — ของที่จ่ายออกแล้วกับที่ยังไม่ระบุจำนวนสำคัญสุด
        values: [
          { value: 'out', label: 'จ่ายออกจากคลังแล้ว', labelEn: 'Checked out' },
          { value: 'booked', label: 'มีของติดจอง', labelEn: 'Reserved' },
          { value: 'free', label: 'ยังว่างครบ', labelEn: 'Fully available' },
          { value: 'unknown', label: 'ยังไม่ระบุจำนวน', labelEn: 'Stock not recorded' },
        ],
      },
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
        key: 'hasAcc', param: 'acc', label: 'อุปกรณ์เสริมที่ผูกอยู่', labelEn: 'Linked accessories',
        values: [{ value: 'yes', label: 'มีอุปกรณ์เสริมผูกอยู่', labelEn: 'Has linked accessories' }],
      },
      {
        key: 'noStockRecord', param: 'nostock', label: 'ข้อมูลไม่ครบ', labelEn: 'Missing data',
        values: [{ value: 'yes', label: 'ยังไม่ระบุจำนวน', labelEn: 'Stock not recorded' }],
      },
    ];
  }

  function createFacet() {
    return FacetFilter.create({
      panel: document.getElementById('facetPanel'),
      pills: document.getElementById('facetPills'),
      searchInput,
      facets: facetSpec,
      items: () => rows,
      // แถวถูกกรองของซ่อนตามสิทธิ์ไว้ก่อนแล้ว (visibleItems) จึงส่ง includeHidden = true
      filter: (items, state, ignoreKey) => filterFixtures(items, filtersFromFacetState(state, { includeHidden: true }), ignoreKey),
      valuesOf: (item, key) => facetValueOf(item, key),
      onChange: () => { render(); syncSearchClear(); },
      onRender: () => syncSearchClear(),
    });
  }

  // ปุ่ม ✕ ในช่องค้น โผล่เฉพาะตอนมีข้อความ (ไม่งั้นเป็นปุ่มเปล่าให้กดพลาด)
  function syncSearchClear() {
    const btn = document.getElementById('inventorySearchClear');
    if (!btn || !searchInput) return;
    btn.hidden = !searchInput.value;
  }

  // ---- บอกให้รู้ว่าเลข Reserved/In Use/Remaining มาจากไหน ----------------------
  // ถ้ายังไม่ได้รัน SQL ของระบบจอง ตารางจะถอยไปใช้คอลัมน์กรอกมือเดิม (เป็น 0 ทุกแถว)
  // ซึ่งถ้าไม่บอกไว้ ผู้ใช้จะเข้าใจผิดว่า "ไม่มีคนจองเลย"
  function renderBookingStatus() {
    if (!bookingStatusEl) return;
    const st = (typeof BookingStore !== 'undefined') ? BookingStore.status() : null;
    if (st && st.isSupabase) {
      const c = BookingStore.counts();
      bookingStatusEl.className = 'small mb-3 text-muted';
      bookingStatusEl.textContent = 'ยอดจองอ่านจากระบบจองจริง'
        + ` — วันนี้มีของติดจอง ${c.withBooking} รายการ`
        + (tomorrowAvailabilityReady ? ' · คอลัมน์ติดจองพรุ่งนี้เป็นยอดของวันถัดไป' : ' · ไม่สามารถอ่านยอดติดจองพรุ่งนี้ได้')
        + (repairReadError ? ' · อ่านข้อมูลรายการซ่อมไม่ได้' : '')
        + (c.unknownStock ? ` · ยังมี ${c.unknownStock} รายการที่ไม่ระบุจำนวน (จองไม่ได้)` : '');
    } else {
      bookingStatusEl.className = 'small mb-3 text-warning';
      bookingStatusEl.textContent = '⚠️ ยังอ่านยอดจองจากระบบจองไม่ได้ — คอลัมน์ ติดจอง/จ่ายออก/เหลือ'
        + ' จะแสดงค่าที่กรอกมือไว้เดิม (ส่วนใหญ่เป็น 0) ไม่ใช่ยอดจองจริง'
        + (st && st.error ? ` (${st.error})` : '');
    }
  }

  // ---- วาดตาราง ---------------------------------------------------------------
  function render() {
    const filters = filtersFromFacetState(facet ? facet.raw() : null, { includeHidden: true });
    const visibleRows = filterFixtures(rows, filters);

    if (resultEl) {
      resultEl.textContent = visibleRows.length === rows.length
        ? `ทั้งหมด ${rows.length} รายการ`
        : `พบ ${visibleRows.length} จาก ${rows.length} รายการ`;
    }

    tbody.innerHTML = '';

    if (!visibleRows.length) {
      // ต้องบอกตรง ๆ ว่าไม่เจอ — ปล่อยให้ตารางว่างทำให้ดูเหมือนหน้าพัง
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="8"><div class="alert alert-warning mb-0">ไม่พบข้อมูลตามตัวกรองที่เลือก</div></td>';
      tbody.appendChild(tr);
      return;
    }

    visibleRows.forEach((f) => {
      const n = numbersOf(f);
      const accList = f._accList || accessoryRecordsForFixture(f);
      const hasAccessories = accList.length > 0;
      const isOpen = expanded.has(Number(f.id));

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>
          ${hasAccessories ? `<button class="btn btn-sm btn-outline-dark inventory-toggle" data-id="${f.id}">${isOpen ? '▾' : '▸'}</button>` : ''}
        </td>
        <td>${f.brand || '-'}</td>
        <td>
          <div><strong>${f.model}</strong></div>
          <div class="small text-muted"><span data-i18n-skip>${typeNameLabel(f.category) || '-'}</span> · ${itemCategoryLabel(f)}${f.stockNote ? ` · ${f.stockNote}` : ''}</div>
        </td>
        <td>${n.available}</td>
        <td>${n.reserved}</td>
        <td>${n.damaged}</td>
        <td>${tomorrowAvailabilityReady ? (tomorrowBookedByKey.get(`fixture:${f.id}`) || 0) : '—'}</td>
        <td class="fw-bold">${n.remaining}</td>
      `;
      tbody.appendChild(tr);

      if (hasAccessories) {
        const detailTr = document.createElement('tr');
        detailTr.className = 'inventory-detail-row';
        detailTr.style.display = isOpen ? '' : 'none';
        detailTr.innerHTML = `
          <td colspan="8">
            <div class="inventory-accessory-box">
              <div class="small text-muted mb-2"><strong>Accessories ของ ${f.brand} ${f.model}</strong></div>
              <ul class="inventory-accessory-list mb-0">
                ${accList.map((acc) => {
                  // accessory บางแถวเป็น "virtual" (มาจากชื่อใน fixture.accessories ไม่มี id จริง)
                  // BookingStore.get() จะคืน null ให้เอง จึงขึ้นแค่ข้อความเปล่า ไม่พัง
                  const accBooking = bookingLineHtml('accessory', acc.id);
                  return `
                  <li>
                    <strong>${acc.name}</strong>
                    <span class="text-muted">${acc.brand ? ` · ${acc.brand}` : ''}${acc.category ? ` · <span data-i18n-skip>${typeNameLabel(acc.category)}</span>` : ''}${acc.stock ? ` · จำนวน ${acc.stock}` : ''}</span>
                    ${accBooking ? `<span class="ms-2">${accBooking}</span>` : ''}
                  </li>
                `;
                }).join('')}
              </ul>
            </div>
          </td>
        `;
        tbody.appendChild(detailTr);
      }
    });

    tbody.querySelectorAll('.inventory-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.id);
        if (expanded.has(id)) expanded.delete(id);
        else expanded.add(id);
        render();
      });
    });
  }

  // ---- ประกอบหน้า --------------------------------------------------------------
  rows = buildRows();
  facet = createFacet();
  facet.readUrl(location.search);

  // admin เพิ่ม/แก้ชื่อ/ลบหมวดจากหน้าอื่น -> วาดแผงกรองและตารางใหม่ให้ตรงกันทันที
  window.addEventListener('itemgroups:changed', () => { facet.render(); render(); });

  // ปุ่มเปิด/ซ่อนแผงบนมือถือ — ให้ js/facet-filter.js จัดการป้ายเอง (รวมตัวเลขตัวกรองที่ติ๊กไว้)
  const mobileFilterPanel = document.getElementById('inventoryFiltersPanel');
  if (mobileFilterPanel) {
    facet.bindMobileToggle(document.getElementById('mobileFilterToggle'), mobileFilterPanel);
  }

  const searchClear = document.getElementById('inventorySearchClear');
  if (searchClear) {
    searchClear.addEventListener('click', () => {
      searchInput.value = '';
      facet.setState({ q: '' });
      searchInput.focus();
    });
  }

  const resetBtn = document.getElementById('inventoryReset');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      facet.reset();
      render();
      if (mobileFilterPanel) {
        mobileFilterPanel.classList.remove('is-open');
        const tgl = document.getElementById('mobileFilterToggle');
        if (tgl && tgl.__setLabel) tgl.__setLabel(false);
      }
    });
  }

  renderBookingStatus();
  render();
});
