document.addEventListener('DOMContentLoaded', async () => {
  await Promise.all([DB.load(), AdminAuth.ready]);

  const list = document.getElementById('repairList');
  const empty = document.getElementById('repairEmpty');
  const statusEl = document.getElementById('repairStatus');
  const fixtureOptions = document.getElementById('repairFixtureOptions');
  const fixtureSearch = document.getElementById('repairFixtureSearch');
  const fixtureIdInput = document.getElementById('repairFixtureId');
  const selectedLabel = document.getElementById('repairSelectedFixture');
  const form = document.getElementById('repairAddForm');
  const formError = document.getElementById('repairFormError');
  const formView = document.getElementById('repairFormView');
  const pickerView = document.getElementById('repairPickerView');
  const formActions = document.getElementById('repairFormActions');
  const pickerActions = document.getElementById('repairPickerActions');
  const pickerConfirm = document.getElementById('repairPickerConfirm');
  const modalClose = document.getElementById('repairModalClose');
  const modalTitle = document.getElementById('repairAddTitle');
  const modalSubtitle = document.querySelector('#repairAddModal .modal-header .small');
  const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('repairAddModal'));
  const fixtures = DB.getAll().filter((item) => inferItemType(item) !== 'accessory');
  let records = [];
  let filter = 'open';
  let selectedFixture = null;
  let pendingFixture = null;
  let pickerHistoryState = false;
  const repairRole = AdminAuth?.getRole?.() || null;
  const canManageRepairs = repairRole === 'admin' || repairRole === 'booking';
  const addRepairButton = document.getElementById('openRepairAdd');
  if (addRepairButton) addRepairButton.classList.toggle('d-none', !canManageRepairs);

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fixtureLabel = (item) => `${item.brand || ''} ${item.model || ''}`.trim();

  function report(message, isError = false) {
    statusEl.className = `small mb-3 ${isError ? 'text-danger' : 'text-success'}`;
    statusEl.textContent = message;
    clearTimeout(window.__repairStatusTimer);
    window.__repairStatusTimer = setTimeout(() => { statusEl.textContent = ''; }, 4000);
  }

  function renderFixtureOptions() {
    const q = String(fixtureSearch.value || '').trim().toLowerCase();
    const shown = fixtures.filter((item) => !q || `${item.brand} ${item.model} ${item.id}`.toLowerCase().includes(q));
    fixtureOptions.innerHTML = shown.length ? shown.map((item) => `
      <label class="repair-fixture-option ${pendingFixture?.id === item.id ? 'selected' : ''}">
        <input type="radio" name="repairFixtureChoice" value="${item.id}" ${pendingFixture?.id === item.id ? 'checked' : ''}>
        <span class="repair-fixture-option-image"><img src="${esc(item.image || 'images/placeholder.svg')}" alt="" onerror="this.onerror=null;this.src='images/placeholder.svg'"></span>
        <span class="repair-fixture-option-copy"><strong>${esc(fixtureLabel(item))}</strong><small>ID ${Number(item.id)} · ${esc(item.category || 'ไฟ')}</small></span>
      </label>`).join('') : '<div class="text-muted small p-3">ไม่พบรายการไฟ</div>';
    fixtureOptions.querySelectorAll('input[name="repairFixtureChoice"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        pendingFixture = fixtures.find((item) => Number(item.id) === Number(radio.value)) || null;
        fixtureOptions.querySelectorAll('.repair-fixture-option').forEach((option) => {
          option.classList.toggle('selected', option.querySelector('input')?.checked === true);
        });
        pickerConfirm.disabled = !pendingFixture;
      });
    });
  }

  function showPicker() {
    if (!pickerHistoryState) {
      history.pushState({ ...(history.state || {}), repairPicker: true }, '', location.href);
      pickerHistoryState = true;
    }
    pendingFixture = selectedFixture;
    renderFixtureOptions();
    pickerConfirm.disabled = !pendingFixture;
    formView.classList.add('d-none');
    formActions.classList.add('d-none');
    pickerView.classList.remove('d-none');
    pickerActions.classList.remove('d-none');
    modalTitle.textContent = 'เลือกอุปกรณ์ไฟ';
    modalSubtitle.textContent = 'ค้นหาแล้วเลือกจากรายการจริง จากนั้นกดตกลง';
    setTimeout(() => {
      fixtureSearch.focus({ preventScroll: true });
      fixtureSearch.scrollIntoView({ block: 'nearest' });
    }, 60);
  }

  function returnToRepairForm(commitSelection, fromPopstate = false) {
    const popPickerHistory = pickerHistoryState && !fromPopstate;
    pickerHistoryState = false;
    if (commitSelection && pendingFixture) {
      selectedFixture = pendingFixture;
      fixtureIdInput.value = String(selectedFixture.id);
      selectedLabel.textContent = `${fixtureLabel(selectedFixture)} (ID ${selectedFixture.id})`;
      if (!document.getElementById('repairFixtureCode').value) {
        document.getElementById('repairFixtureCode').value = String(selectedFixture.id);
      }
    }
    pendingFixture = selectedFixture;
    pickerView.classList.add('d-none');
    pickerActions.classList.add('d-none');
    formView.classList.remove('d-none');
    formActions.classList.remove('d-none');
    modalTitle.textContent = 'เพิ่มรายการของเสีย';
    modalSubtitle.textContent = 'เลือกไฟที่เสีย แล้วกรอกรหัสและอาการเสีย';
    if (popPickerHistory) history.back();
  }

  window.addEventListener('popstate', () => {
    if (!pickerView.classList.contains('d-none')) returnToRepairForm(false, true);
  });

  async function loadRecords() {
    if (!window.sb) throw new Error((window.SB_DIAG && window.SB_DIAG.error) || 'Supabase client ไม่พร้อมใช้งาน');
    const { data, error } = await window.sb.from('repair_records').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    records = Array.isArray(data) ? data : [];
  }

  async function businessToday() {
    try {
      const { data, error } = await window.sb.rpc('biz_today');
      if (!error && data) return String(data).slice(0, 10);
    } catch (e) { /* fall through to Bangkok-local date */ }
    const date = new Date(Date.now() + 7 * 60 * 60 * 1000);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  }

  async function previewRepairImpact(payload) {
    const fixtureId = Number(payload.fixture_id);
    const [fixtureResult, repairResult, bookingResult, today] = await Promise.all([
      window.sb.from('fixtures').select('stock_count').eq('id', fixtureId).maybeSingle(),
      window.sb.from('repair_records').select('fixture_code').eq('fixture_id', fixtureId).neq('status', 'repaired'),
      window.sb.from('bookings')
        .select('id,booking_date,job_name,status,booking_items!inner(item_type,item_id,quantity,returned_quantity)')
        .eq('booking_items.item_type', 'fixture')
        .eq('booking_items.item_id', fixtureId)
        .neq('status', 'cancelled'),
      businessToday(),
    ]);
    for (const result of [fixtureResult, repairResult, bookingResult]) {
      if (result.error) throw new Error(result.error.message || String(result.error));
    }
    const openRepairs = Array.isArray(repairResult.data) ? repairResult.data : [];
    if (openRepairs.some((row) => String(row.fixture_code || '').trim().toLowerCase() === payload.fixture_code.toLowerCase())) {
      throw new Error('รหัสไฟนี้มีรายการรอซ่อมอยู่แล้ว — ตรวจรายการซ่อมเดิมก่อน');
    }
    const stockCount = fixtureResult.data?.stock_count;
    if (stockCount === null || stockCount === undefined || !Number.isFinite(Number(stockCount))) return [];
    const bookings = (Array.isArray(bookingResult.data) ? bookingResult.data : []).map((booking) => ({
      ...booking,
      lines: (Array.isArray(booking.booking_items) ? booking.booking_items : [booking.booking_items])
        .filter((line) => line && line.item_type === 'fixture' && Number(line.item_id) === fixtureId)
        .map((line) => Math.max(Number(line.quantity || 0) - Number(line.returned_quantity || 0), 0))
        .reduce((sum, qty) => sum + qty, 0),
    })).filter((booking) => booking.lines > 0);
    const dates = [...new Set(bookings
      .filter((booking) => booking.booking_date >= today && booking.status !== 'cancelled')
      .map((booking) => String(booking.booking_date).slice(0, 10)))].sort();
    const currentBookable = Math.max(Number(stockCount) - openRepairs.length, 0);
    const afterBookable = Math.max(currentBookable - 1, 0);
    return dates.map((date) => {
      const demandRows = bookings.filter((booking) => (
        booking.status === 'overdue' ? booking.booking_date <= date : booking.booking_date === date
      ));
      const demand = demandRows.reduce((sum, booking) => sum + booking.lines, 0);
      const shortBefore = Math.max(demand - currentBookable, 0);
      const shortAfter = Math.max(demand - afterBookable, 0);
      return { date, demand, availableAfterRepair: afterBookable, addedShortage: Math.max(shortAfter - shortBefore, 0), shortageAfter: shortAfter, jobs: demandRows.map((booking) => booking.job_name || 'ไม่ระบุชื่องาน') };
    }).filter((impact) => impact.shortageAfter > 0 && impact.addedShortage > 0);
  }

  function formatDate(value) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  function renderRecords() {
    const shown = records.filter((row) => filter === 'all' || (filter === 'done' ? row.status === 'repaired' : row.status !== 'repaired'));
    list.innerHTML = shown.map((row) => {
      const fixture = fixtures.find((item) => Number(item.id) === Number(row.fixture_id));
      const repaired = row.status === 'repaired';
      const name = row.fixture_name || (fixture ? fixtureLabel(fixture) : `ไฟ ID ${row.fixture_id || '-'}`);
      const image = fixture?.image || 'images/placeholder.svg';
      return `<div class="col-md-6 col-xl-4">
        <article class="repair-card ${repaired ? 'is-repaired' : ''}">
          <div class="repair-card-image"><img src="${esc(image)}" alt="${esc(name)}" onerror="this.onerror=null;this.src='images/placeholder.svg'"></div>
          <div class="repair-card-content">
            <div class="d-flex justify-content-between align-items-start gap-2">
              <div><div class="small text-muted">รหัสไฟที่เสีย</div><h2 class="h5 mb-1">${esc(row.fixture_code || '-')}</h2></div>
              <span class="badge ${repaired ? 'text-bg-success' : 'text-bg-danger'}">${repaired ? 'ซ่อมเสร็จ' : 'รอซ่อม'}</span>
            </div>
            <div class="small fw-semibold mb-2">${esc(name)}</div>
            <div class="repair-symptom"><strong>อาการเสีย</strong><p class="mb-0">${esc(row.symptom || '-')}</p></div>
            ${row.note ? `<div class="repair-note"><strong>หมายเหตุ</strong><p class="mb-0">${esc(row.note)}</p></div>` : ''}
            <div class="small text-muted mt-3">แจ้งเมื่อ ${esc(formatDate(row.created_at))}${repaired && row.repaired_at ? ` · ซ่อมเสร็จ ${esc(formatDate(row.repaired_at))}` : ''}</div>
            ${!repaired && canManageRepairs ? `<button class="btn btn-success w-100 mt-3 repair-done-btn" type="button" data-id="${Number(row.id)}">ยืนยันซ่อมเสร็จ</button>` : ''}
          </div>
        </article>
      </div>`;
    }).join('');
    empty.classList.toggle('d-none', shown.length > 0);
    list.querySelectorAll('.repair-done-btn').forEach((button) => {
      button.addEventListener('click', async () => {
        if (!window.confirm('ยืนยันว่าอุปกรณ์นี้ซ่อมเสร็จแล้ว?')) return;
        button.disabled = true;
        const { error } = await window.sb.from('repair_records').update({ status: 'repaired', repaired_at: new Date().toISOString() }).eq('id', button.dataset.id);
        if (error) {
          button.disabled = false;
          report(`ยืนยันซ่อมไม่สำเร็จ: ${error.message || error}`, true);
          return;
        }
        try { window.localStorage.setItem('lighting-gh-repair-change', String(Date.now())); } catch (e) { /* storage may be disabled */ }
        await refresh();
        report('บันทึกสถานะซ่อมเสร็จแล้ว');
      });
    });
  }

  async function refresh() {
    await loadRecords();
    renderRecords();
  }

  fixtureSearch.addEventListener('input', renderFixtureOptions);
  document.querySelectorAll('.repair-filter').forEach((button) => {
    button.addEventListener('click', () => {
      filter = button.dataset.status;
      document.querySelectorAll('.repair-filter').forEach((item) => {
        item.classList.toggle('active', item === button);
        item.classList.toggle('btn-dark', item === button);
        item.classList.toggle('btn-outline-secondary', item !== button);
      });
      renderRecords();
    });
  });

  document.getElementById('openFixturePicker').addEventListener('click', showPicker);
  pickerConfirm.addEventListener('click', () => returnToRepairForm(true));
  document.getElementById('repairPickerBack').addEventListener('click', () => returnToRepairForm(false));
  modalClose.addEventListener('click', () => {
    if (!pickerView.classList.contains('d-none')) returnToRepairForm(false);
    else modal.hide();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !pickerView.classList.contains('d-none')) {
      event.preventDefault();
      event.stopPropagation();
      returnToRepairForm(false);
    }
  }, true);

  document.getElementById('openRepairAdd').addEventListener('click', () => {
    document.getElementById('repairSaveBtn').disabled = false;
    form.reset();
    selectedFixture = null;
    pendingFixture = null;
    fixtureSearch.value = '';
    fixtureIdInput.value = '';
    selectedLabel.textContent = 'ยังไม่ได้เลือกไฟ';
    formError.textContent = '';
    returnToRepairForm(false);
    renderFixtureOptions();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    formError.textContent = '';
    if (!selectedFixture) {
      formError.textContent = 'กรุณาเลือกรายการไฟก่อน';
      return;
    }
    const payload = {
      fixture_id: Number(selectedFixture.id),
      fixture_name: fixtureLabel(selectedFixture),
      fixture_code: document.getElementById('repairFixtureCode').value.trim(),
      symptom: document.getElementById('repairSymptom').value.trim(),
      note: document.getElementById('repairNote').value.trim() || null,
      status: 'open',
    };
    if (!payload.fixture_code || !payload.symptom) {
      formError.textContent = 'กรุณากรอกรหัสไฟและอาการเสีย';
      return;
    }
    const saveButton = document.getElementById('repairSaveBtn');
    saveButton.disabled = true;
    let impacts;
    try {
      impacts = await previewRepairImpact(payload);
    } catch (err) {
      saveButton.disabled = false;
      formError.textContent = `ตรวจใบจองที่อาจได้รับผลกระทบไม่ได้ จึงยังไม่บันทึกงานซ่อม: ${err.message || err}`;
      return;
    }
    if (impacts.length) {
      const dateLabel = (iso) => {
        const [year, month, day] = iso.split('-').map(Number);
        return new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day, 12)));
      };
      const list = impacts.slice(0, 12).map((impact) => (
        `• ${dateLabel(impact.date)} — ${impact.jobs.slice(0, 3).join(', ')}${impact.jobs.length > 3 ? ` และอีก ${impact.jobs.length - 3} งาน` : ''}\n  จอง ${impact.demand} ชิ้น · หลังส่งซ่อมจะขาดเพิ่ม ${impact.addedShortage} ชิ้น (รวมขาด ${impact.shortageAfter})`
      )).join('\n');
      const more = impacts.length > 12 ? `\n…และอีก ${impacts.length - 12} วัน` : '';
      const accepted = window.confirm(
        `⚠️ การส่ง ${payload.fixture_name} รหัส ${payload.fixture_code} ซ่อม จะทำให้ของพร้อมใช้ลดลง 1 ชิ้น\n\nใบจองที่อาจได้รับผลกระทบ:\n${list}${more}\n\nบันทึกงานซ่อมต่อหรือไม่? หากบันทึก ปฏิทินจะแสดงวันเสี่ยงเป็นสีแดงเพื่อให้เตรียมยืมของหรือปรับใบจอง`,
      );
      if (!accepted) { saveButton.disabled = false; return; }
    }
    try {
      const { error } = await window.sb.from('repair_records').insert(payload);
      if (error) {
        saveButton.disabled = false;
        formError.textContent = `บันทึกไม่สำเร็จ: ${error.message || error}`;
        return;
      }
      modal.hide();
      try { window.localStorage.setItem('lighting-gh-repair-change', String(Date.now())); } catch (e) { /* storage may be disabled */ }
      await refresh();
      report('เพิ่มรายการของเสียแล้ว');
    } catch (err) {
      saveButton.disabled = false;
      formError.textContent = `บันทึกไม่สำเร็จ: ${err.message || err}`;
    }
  });

  renderFixtureOptions();
  try {
    await refresh();
  } catch (error) {
    report(`โหลดรายการซ่อมไม่ได้: ${error.message || error}`, true);
    empty.classList.remove('d-none');
  }
});
