function isAdminUnlocked() {
  return typeof AdminAuth !== 'undefined' && AdminAuth.isUnlocked();
}

// เวอร์ชันเดิมใช้ window.prompt ให้กรอก PIN แต่ระบบ login เปลี่ยนเป็น
// Supabase email + password แล้ว จึงพาไปหน้า admin แทน
async function promptAdminUnlock() {
  if (isAdminUnlocked()) return true;
  if (window.confirm('ต้องเข้าสู่ระบบ Admin ก่อนแก้ไขข้อมูล\nตกลงเพื่อไปหน้า Admin?')) {
    window.location.href = 'admin.html';
  }
  return false;
}

// แสดง error จากการบันทึกลง Supabase ให้ผู้ใช้เห็นแทนที่จะเงียบหาย
function describeSaveError(err) {
  const msg = (err && err.message) || String(err || '');
  if (/Failed to fetch|NetworkError|fetch failed/i.test(msg)) {
    return 'บันทึกไม่สำเร็จ: เชื่อมต่อ Supabase ไม่ได้ (ตรวจเน็ตแล้วลองใหม่)';
  }
  if (/row-level security|42501|permission denied/i.test(msg)) {
    return 'บันทึกไม่สำเร็จ: RLS ใน Supabase ไม่อนุญาตให้เขียนข้อมูล (ต้องเพิ่ม policy)';
  }
  if (/does not exist|42P01|42703/i.test(msg)) {
    return 'บันทึกไม่สำเร็จ: ตารางหรือคอลัมน์ใน Supabase ไม่ครบ (ดู supabase/schema.sql)';
  }
  return 'บันทึกไม่สำเร็จ: ' + msg;
}

function editorEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// รายการ type ที่เลือกได้ — อ่านจาก js/item-groups.js เพื่อให้เพิ่มกลุ่มใหม่ได้
// ที่ไฟล์เดียว ถ้าหน้านั้นไม่ได้โหลด item-groups.js ก็ใช้รายการตายตัวแทน
// ค่าที่บันทึกลงคอลัมน์ fixtures.type เป็นตัวพิมพ์เล็กเสมอ (fixture/stand/grip/…)
// เพราะ js/search.js เทียบ type ด้วยคำตัวพิมพ์เล็ก
const FIXTURE_TYPE_FALLBACK = [
  { key: 'fixture' }, { key: 'stand' }, { key: 'grip' },
  { key: 'controller' }, { key: 'power' }, { key: 'accessory' },
];

// ช่องหมวดหมู่ + แผงจัดการหมวดมาจาก js/category-picker.js (ใช้ร่วมกับฟอร์มแก้ accessory)
// ถ้าหน้านั้นไม่ได้โหลดไฟล์นั้นไว้ ก็คืนสตริงว่าง — ฟอร์มยังบันทึกได้เหมือนเดิม
// แค่ไม่มีช่องให้เลือกหมวด (และ patch จะไม่มี categoryKey จึงไม่เขียนคอลัมน์นั้นทับ)
function catFieldHtml(currentKey) {
  const CP = (typeof window !== 'undefined' && window.CategoryPicker) || null;
  return CP ? CP.fieldHtml(currentKey, { name: 'categoryKey' }) : '';
}

function catManagerHtml(formId) {
  const CP = (typeof window !== 'undefined' && window.CategoryPicker) || null;
  return CP ? CP.managerHtml(`${formId}-catmgr`) : '';
}

function fixtureTypeOptionsHtml(currentType) {
  const ig = (typeof window !== 'undefined' && window.ItemGroups) || null;
  // ป้ายเลือกตามภาษาจอ: ItemGroups.label() (ไทย/อังกฤษ) หรือ typeNameLabel() ตอนไม่มีโมดูลนั้น
  // ค่าที่บันทึกจริงยังเป็น key ตัวพิมพ์เล็กเหมือนเดิม (fixtures.type)
  const list = ig
    ? ig.list().map((c) => ({ key: c.key, label: ig.label(c.key) }))
    : FIXTURE_TYPE_FALLBACK.map((o) => ({ key: o.key, label: typeof typeNameLabel === 'function' ? typeNameLabel(o.key) : o.key }));
  const current = String(currentType || '').trim().toLowerCase();
  const opts = list.map((o) => `<option value="${editorEscape(o.key)}" data-i18n-skip${o.key === current ? ' selected' : ''}>${editorEscape(o.label)} (${editorEscape(o.key)})</option>`);
  // ของเก่าที่ type เป็นคำอื่น (เช่นพิมพ์เองไว้ก่อนมีช่องนี้) ต้องไม่หายตอนเปิดฟอร์ม
  if (current && !list.some((o) => o.key === current)) {
    opts.unshift(`<option value="${editorEscape(current)}" selected>${editorEscape(current)}</option>`);
  }
  return opts.join('');
}

function fixtureFieldReferenceHtml(fixtureId, fieldName) {
  if (typeof VerificationStore === 'undefined' || !fixtureId || !fieldName) return '';
  const sources = VerificationStore.getFieldSources(fixtureId, fieldName) || [];
  if (!sources.length) return '';
  const links = sources
    .map((source) => `<a href="${source.url}" target="_blank" rel="noopener">${source.title}</a>`)
    .join(' · ');
  return `<div class="field-reference-row small text-muted">อ้างอิง: ${links}</div>`;
}

function specRowHtml(label, value, fixtureId = null, fieldName = null) {
  const reference = fixtureId && fieldName ? fixtureFieldReferenceHtml(fixtureId, fieldName) : '';
  return `<div class="spec-row"><span>${label}</span><span>${value}</span></div>${reference}`;
}

function fixtureVerificationHtml(fixtureId) {
  if (typeof VerificationStore === 'undefined') return '';
  const log = VerificationStore.getLogByFixtureId(fixtureId);
  if (!log) return '<div class="small text-muted">ไม่มีข้อมูล verification</div>';

  const statusColor = log.verificationStatus === 'verified'
    ? 'text-success'
    : (log.verificationStatus === 'partially_verified' ? 'text-warning' : 'text-danger');

  const sources = (log.sourceIds || []).map((id) => {
    const source = VerificationStore.getSourceById(id);
    if (!source) return `<li>${id}</li>`;
    return `<li><a href="${source.url}" target="_blank" rel="noopener">${source.title}</a></li>`;
  }).join('');

  const changes = (log.changes || []).slice(0, 8).map((change) => `
    <li><strong>${change.field}</strong>: <code>${change.old}</code> → <code>${change.new}</code></li>
  `).join('');

  return `
    <div class="filter-panel mt-3 print-hidden">
      <h6 class="mb-2">สถานะการตรวจสอบข้อมูล</h6>
      <div class="small ${statusColor} mb-2"><strong>${log.verificationStatus}</strong></div>
      <div class="small text-muted mb-2">${log.notes || '-'}</div>
      <div class="small mb-2"><strong>ตรวจสอบเมื่อ:</strong> ${log.verificationDate || '-'} · ${log.verifiedBy || '-'}</div>
      <div class="small mb-1"><strong>แหล่งอ้างอิง</strong></div>
      ${sources ? `<ul class="small mb-2">${sources}</ul>` : `<div class="small text-muted mb-2">ไม่มีแหล่งอ้างอิง</div>`}
      <div class="small mb-1"><strong>รายการเปลี่ยนแปลง</strong></div>
      ${changes ? `<ul class="small mb-0">${changes}</ul>` : `<div class="small text-muted">ไม่มีรายการเปลี่ยนแปลง</div>`}
    </div>`;
}

function fixtureEditorHtml(fixture = {}, formId = 'fixtureEditorForm', options = {}) {
  const isCreate = !!options.isCreate;
  const title = options.title || (isCreate ? 'เพิ่มอุปกรณ์ใหม่' : 'แก้ไขข้อมูลอุปกรณ์');
  const submitLabel = options.submitLabel || (isCreate ? 'เพิ่มรายการ' : 'บันทึก');

  return `
    <div class="editor-form-shell print-hidden">
      <h5 class="mb-3">${editorEscape(title)}</h5>
      <form id="${formId}">
        <div class="row g-3">
          <div class="col-md-6"><label class="form-label small mb-0">แบรนด์ (brand)</label><input class="form-control" name="brand" value="${editorEscape(fixture.brand)}"></div>
          <div class="col-md-6"><label class="form-label small mb-0">ชื่อรุ่น (model)</label><input class="form-control" name="model" value="${editorEscape(fixture.model || (isCreate ? 'รายการใหม่' : ''))}"></div>
          <div class="col-md-4"><label class="form-label small mb-0">ประเภท (category)</label><input class="form-control" name="category" value="${editorEscape(fixture.category)}"></div>
          <div class="col-md-4">
            <label class="form-label small mb-0">ชนิด (type)</label>
            <select class="form-select" name="type">${fixtureTypeOptionsHtml(fixture.type)}</select>
            <div class="small text-muted mt-1">ชนิดของชิ้นนี้ — ใช้เดาหมวดให้อัตโนมัติตอนยังไม่ได้เลือกหมวดเอง</div>
          </div>
          ${catFieldHtml(fixture.categoryKey)}
          <div class="col-md-4"><label class="form-label small mb-0">กำลังไฟ หน่วย W (power)</label><input type="number" step="0.01" class="form-control" name="power" value="${editorEscape(fixture.power ?? '')}"></div>
          <div class="col-md-4"><label class="form-label small mb-0">น้ำหนัก หน่วย kg (weight)</label><input type="number" step="0.001" class="form-control" name="weight" value="${editorEscape(fixture.weight ?? '')}"></div>
          <div class="col-md-6"><label class="form-label small mb-0">ค่า Lux (lux)</label><input class="form-control" name="lux" value="${editorEscape(fixture.lux)}"></div>
          <div class="col-md-6"><label class="form-label small mb-0">ค่า Lumens (lumens)</label><input class="form-control" name="lumens" value="${editorEscape(fixture.lumens ?? '')}"></div>
          <div class="col-md-6"><label class="form-label small mb-0">มุมลำแสง (beam)</label><input class="form-control" name="beam" value="${editorEscape(fixture.beam)}"></div>
          <div class="col-md-6"><label class="form-label small mb-0">ไร้สาย (wireless)</label><input class="form-control" name="wireless" value="${editorEscape(fixture.wireless)}"></div>
          <div class="col-md-6"><label class="form-label small mb-0">แบตเตอรี่ (battery)</label><input class="form-control" name="battery" value="${editorEscape(fixture.battery)}"></div>
          <div class="col-md-3">
            <label class="form-label small mb-0">ความจุแบตเตอรี่ หน่วย Wh (batteryWh)</label>
            <input type="number" step="0.1" min="0" class="form-control" name="batteryWh" value="${editorEscape(fixture.batteryWh ?? '')}">
            <div class="small text-muted mt-1">ความจุแบตเตอรี่ ไม่ใช่วัตต์ที่กิน${options.isCreate ? '' : ` · ระบบเดาให้: ${editorEscape(typeof getBatteryWh === 'function' ? (getBatteryWh(fixture) || '-') : '-')}`}</div>
          </div>
          <div class="col-md-6"><label class="form-label small mb-0">แสงขาว (whiteLight)</label><input class="form-control" name="whiteLight" value="${editorEscape(fixture.whiteLight)}"></div>
          <div class="col-md-6"><label class="form-label small mb-0">แสงสี (color)</label><input class="form-control" name="color" value="${editorEscape(fixture.color)}"></div>
          <div class="col-md-3">
            <label class="form-label small mb-0">สีของป้ายกำกับ (colorTagStyle)</label>
            <select class="form-select" name="colorTagStyle">
              <option value="" ${!fixture.colorTagStyle ? 'selected' : ''}>อัตโนมัติ</option>
              <option value="black" ${fixture.colorTagStyle === 'black' ? 'selected' : ''}>สีดำ</option>
              <option value="rainbow" ${fixture.colorTagStyle === 'rainbow' ? 'selected' : ''}>สีรุ้ง</option>
            </select>
          </div>
          <div class="col-md-3"><label class="form-label small mb-0">ค่า IP (ip)</label><input class="form-control" name="ip" value="${editorEscape(fixture.ip)}"></div>
          <div class="col-md-3"><label class="form-label small mb-0">หน้าในไฟล์ PDF (pdfPage)</label><input type="number" class="form-control" name="pdfPage" value="${editorEscape(fixture.pdfPage ?? '')}"></div>
          <div class="col-md-4"><label class="form-label small mb-0">จำนวนในคลัง (stockCount)</label><input type="number" class="form-control" name="stockCount" value="${editorEscape(fixture.stockCount ?? '')}"></div>
          <div class="col-md-4"><label class="form-label small mb-0">จำนวนชิ้นต่อชุด (unitsPerSet)</label><input type="number" class="form-control" name="unitsPerSet" value="${editorEscape(fixture.unitsPerSet ?? '')}"></div>
          <div class="col-md-4"><label class="form-label small mb-0">จำนวนชุดในคลัง (setCountInStock)</label><input type="number" class="form-control" name="setCountInStock" value="${editorEscape(fixture.setCountInStock ?? '')}"></div>
          <div class="col-md-4"><label class="form-label small mb-0">ติดจอง (reserved)</label><input type="number" class="form-control" name="reserved" value="${editorEscape(fixture.reserved ?? 0)}"></div>
          <div class="col-md-4"><label class="form-label small mb-0">ใช้อยู่ (inUse)</label><input type="number" class="form-control" name="inUse" value="${editorEscape(fixture.inUse ?? 0)}"></div>
          <div class="col-md-4"><label class="form-label small mb-0">หมายเหตุเรื่องจำนวน (stockNote)</label><input class="form-control" name="stockNote" value="${editorEscape(fixture.stockNote)}"></div>
          <div class="col-md-12"><label class="form-label small mb-0">ขนาด (dimensions)</label><input class="form-control" name="dimensions" value="${editorEscape(fixture.dimensions)}"></div>
          <div class="col-md-12"><label class="form-label small mb-0">อุปกรณ์เสริม (accessories)</label><textarea class="form-control" name="accessories" rows="3">${editorEscape(Array.isArray(fixture.accessories) ? fixture.accessories.join(', ') : '')}</textarea></div>
          <div class="col-md-12"><label class="form-label small mb-0">รูป (image)</label><input class="form-control" name="image" value="${editorEscape(fixture.image || (isCreate ? 'images/page-014.jpg' : ''))}"></div>
        </div>
        ${catManagerHtml(formId)}
        <div class="d-flex gap-2 flex-wrap mt-3 align-items-center">
          <button class="btn btn-dark btn-sm" type="submit">${editorEscape(submitLabel)}</button>
          <button class="btn btn-outline-secondary btn-sm" type="button" id="${formId}-cancel">ปิด</button>
          <span id="${formId}-status" class="small text-success"></span>
        </div>
      </form>
    </div>`;
}

function normalizeFixturePatchFromForm(form) {
  const patch = {
    brand: form.elements.brand.value.trim() || null,
    model: form.elements.model.value.trim() || null,
    category: form.elements.category.value.trim() || null,
    // type เป็นตัวกำหนดว่าของชิ้นนี้อยู่กลุ่มไหนบนหน้าจอ (ไฟ / ขาตั้ง / กริป / …)
    // แต่ item_type ที่ส่งลง booking_items ยังเป็น 'fixture' เสมอ เพราะมันหมายถึง
    // "แถวมาจากตาราง fixtures" — ดู supabase/migration-2026-12-03f-item-subtype.sql
    type: form.elements.type.value.trim().toLowerCase() || 'fixture',
    power: form.elements.power.value === '' ? null : Number(form.elements.power.value),
    weight: form.elements.weight.value === '' ? null : Number(form.elements.weight.value),
    lux: form.elements.lux.value.trim() || null,
    lumens: form.elements.lumens.value.trim() === '' ? null : form.elements.lumens.value.trim(),
    beam: form.elements.beam.value.trim() || null,
    wireless: form.elements.wireless.value.trim() || null,
    battery: form.elements.battery.value.trim() || null,
    batteryWh: form.elements.batteryWh.value === '' ? null : Number(form.elements.batteryWh.value),
    whiteLight: form.elements.whiteLight.value.trim() || null,
    color: form.elements.color.value.trim() || null,
    colorTagStyle: form.elements.colorTagStyle.value.trim() || null,
    ip: form.elements.ip.value.trim() || null,
    pdfPage: form.elements.pdfPage.value === '' ? null : Number(form.elements.pdfPage.value),
    stockCount: form.elements.stockCount.value === '' ? null : Number(form.elements.stockCount.value),
    unitsPerSet: form.elements.unitsPerSet.value === '' ? null : Number(form.elements.unitsPerSet.value),
    setCountInStock: form.elements.setCountInStock.value === '' ? null : Number(form.elements.setCountInStock.value),
    stockNote: form.elements.stockNote.value.trim() || null,
    dimensions: form.elements.dimensions.value.trim() || null,
    image: form.elements.image.value.trim() || null,
    accessories: form.elements.accessories.value.split(',').map((item) => item.trim()).filter(Boolean),
  };

  // หมวดหมู่ที่ admin ย้ายให้รายชิ้น — valueFrom คืน null ถ้าฟอร์มนี้ไม่มีช่องหมวด
  // (จะได้ไม่เขียน category_key = null ทับค่าเดิม) และคืน '' เมื่อเลือก "อัตโนมัติ"
  const catVal = (typeof window !== 'undefined' && window.CategoryPicker)
    ? window.CategoryPicker.valueFrom(form) : null;
  if (catVal !== null) patch.categoryKey = catVal || null;

  if (patch.unitsPerSet && patch.setCountInStock) {
    patch.stockCount = patch.unitsPerSet * patch.setCountInStock;
    patch.stockNote = `${patch.setCountInStock} sets of ${patch.unitsPerSet}`;
  }

  if (patch.stockCount != null) {
    patch.stock = `${patch.stockCount} Piece${patch.stockCount === 1 ? '' : 's'}${patch.stockNote ? ` (${patch.stockNote})` : ''}`;
  }

  const reserved = Math.max(Number(form.elements.reserved.value) || 0, 0);
  const inUse = Math.max(Number(form.elements.inUse.value) || 0, 0);
  patch.reserved = reserved;
  patch.inUse = inUse;
  patch.remaining = Math.max((Number(patch.stockCount) || 0) - reserved - inUse, 0);

  return { patch, reserved, inUse };
}

async function removeFixtureFromAccessoryCompatibility(fixtureId) {
  if (typeof AccessoryStore === 'undefined') return;
  const affected = AccessoryStore.getAll().filter((accessory) => {
    const compatibleWith = Array.isArray(accessory.compatibleWith) ? accessory.compatibleWith.map(Number) : [];
    return compatibleWith.includes(Number(fixtureId));
  });
  for (const accessory of affected) {
    const compatibleWith = Array.isArray(accessory.compatibleWith) ? accessory.compatibleWith.map(Number) : [];
    await AccessoryStore.update(accessory.id, {
      compatibleWith: compatibleWith.filter((id) => Number(id) !== Number(fixtureId)),
    });
  }
}

async function deleteFixtureAndRelations(fixtureId) {
  const current = DB.getById(fixtureId);
  if (!current) return false;
  await removeFixtureFromAccessoryCompatibility(fixtureId);
  return await DB.remove(fixtureId);
}

function bindFixtureEditor(formId, fixtureId, onSaved, options = {}) {
  const form = document.getElementById(formId);
  const status = document.getElementById(`${formId}-status`);
  const cancelBtn = document.getElementById(`${formId}-cancel`);
  const isCreate = !!options.isCreate || fixtureId == null;

  function recalc() {
    const unitsPerSet = Math.max(Number(form.elements.unitsPerSet.value) || 0, 0);
    const setCount = Math.max(Number(form.elements.setCountInStock.value) || 0, 0);
    if (unitsPerSet > 0 && setCount > 0) {
      form.elements.stockCount.value = unitsPerSet * setCount;
    }
  }

  ['unitsPerSet', 'setCountInStock'].forEach((name) => {
    form.elements[name]?.addEventListener('input', recalc);
  });

  // ปุ่ม + − ในแผงจัดการหมวด (โผล่เฉพาะ admin) — แก้หมวดแล้วช่องเลือกทุกจุดบนหน้า
  // จะถูกวาดใหม่ทันที จึงเห็นผลโดยไม่ต้องรีโหลด
  if (typeof window !== 'undefined' && window.CategoryPicker) {
    window.CategoryPicker.bind(form);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    if (status) { status.className = 'small text-muted'; status.textContent = 'กำลังบันทึก...'; }

    try {
      const { patch, reserved, inUse } = normalizeFixturePatchFromForm(form);

      let savedItem;
      if (isCreate) {
        savedItem = await DB.create(patch);
        await DB.updateInventory(savedItem.id, { reserved, inUse });
        savedItem = DB.getById(savedItem.id) || savedItem;
        if (status) { status.className = 'small text-success'; status.textContent = 'เพิ่มรายการแล้ว'; }
        if (typeof onSaved === 'function') await onSaved({ action: 'created', item: savedItem });
        return;
      }

      await DB.update(fixtureId, patch);
      await DB.updateInventory(fixtureId, { reserved, inUse });
      savedItem = DB.getById(fixtureId);
      if (status) { status.className = 'small text-success'; status.textContent = 'บันทึกแล้ว'; }
      if (typeof onSaved === 'function') await onSaved({ action: 'saved', item: savedItem });
    } catch (err) {
      console.error('บันทึกข้อมูลอุปกรณ์ไม่สำเร็จ:', err);
      if (status) {
        status.className = 'small text-danger';
        status.textContent = describeSaveError(err);
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  cancelBtn?.addEventListener('click', () => {
    if (typeof options.onCancel === 'function') options.onCancel();
  });

  return {
    close() {
      if (typeof options.onCancel === 'function') options.onCancel();
    }
  };
}
