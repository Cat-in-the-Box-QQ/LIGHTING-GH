if (typeof editorEscape === 'undefined') {
  function editorEscape(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}

// ช่องหมวดหมู่ + แผงจัดการหมวดมาจาก js/category-picker.js (ตัวเดียวกับที่ฟอร์มแก้
// fixture ใช้) ถ้าหน้านั้นไม่ได้โหลดไฟล์นั้นไว้ก็คืนสตริงว่าง — ฟอร์มยังบันทึกได้เหมือนเดิม
// ตั้งชื่อฟังก์ชันให้ไม่ชนกับฝั่ง inline-fixture-editor.js เพราะสองไฟล์นี้ถูกโหลดใน scope
// เดียวกันหลายหน้า (ประกาศชื่อซ้ำ = ไฟล์หลังทับไฟล์หน้าโดยไม่ตั้งใจ)
function acCatFieldHtml(currentKey) {
  const CP = (typeof window !== 'undefined' && window.CategoryPicker) || null;
  return CP ? CP.fieldHtml(currentKey, { name: 'categoryKey' }) : '';
}

function acCatManagerHtml(formId) {
  const CP = (typeof window !== 'undefined' && window.CategoryPicker) || null;
  return CP ? CP.managerHtml(`${formId}-catmgr`) : '';
}

function accessoryEditorHtml(accessory = {}, formId = 'accessoryEditorForm', options = {}) {
  const isCreate = !!options.isCreate;
  const title = options.title || (isCreate ? 'เพิ่มอุปกรณ์เสริมใหม่' : 'แก้ไขอุปกรณ์เสริม');
  const submitLabel = options.submitLabel || (isCreate ? 'เพิ่มรายการ' : 'บันทึก');
  const compatible = Array.isArray(accessory.compatibleWith) ? accessory.compatibleWith.join(', ') : '';

  return `
    <div class="editor-form-shell print-hidden">
      <h5 class="mb-3">${editorEscape(title)}</h5>
      <form id="${formId}">
        <div class="row g-3">
          <div class="col-md-6"><label class="form-label small mb-0">ชื่อ (name)</label><input class="form-control" name="name" value="${editorEscape(accessory.name || (isCreate ? 'อุปกรณ์เสริมรายการใหม่' : ''))}"></div>
          <div class="col-md-6"><label class="form-label small mb-0">แบรนด์ (brand)</label><input class="form-control" name="brand" value="${editorEscape(accessory.brand)}"></div>
          ${acCatFieldHtml(accessory.categoryKey)}
          <div class="col-md-4"><label class="form-label small mb-0">จำนวนในคลัง (stock)</label><input class="form-control" name="stock" value="${editorEscape(accessory.stock)}"></div>
          <div class="col-md-4"><label class="form-label small mb-0">จำนวนต่อชุด (unitsPerSet)</label><input type="number" min="1" step="1" class="form-control" name="unitsPerSet" value="${editorEscape(accessory.unitsPerSet ?? '')}" placeholder="เช่น 4"></div>
          <div class="col-md-4"><label class="form-label small mb-0">หน้าในไฟล์ PDF (pdfPage)</label><input type="number" class="form-control" name="pdfPage" value="${editorEscape(accessory.pdfPage ?? '')}"></div>
          <div class="col-md-12"><label class="form-label small mb-0">รหัสอุปกรณ์ที่ใช้ร่วมกัน (compatibleWith)</label><input class="form-control" name="compatibleWith" value="${editorEscape(compatible)}"><div class="small text-muted mt-1">ใส่รหัสของอุปกรณ์ คั่นด้วยจุลภาค เช่น 28,29,30</div></div>
          <div class="col-md-12"><label class="form-label small mb-0">หมายเหตุ (stockNote)</label><textarea class="form-control" name="stockNote" rows="2" placeholder="หมายเหตุเพิ่มเติมเกี่ยวกับจำนวนหรือการจัดชุด">${editorEscape(accessory.stockNote || '')}</textarea></div>
          <div class="col-md-12"><label class="form-label small mb-0">รูป (image)</label><input class="form-control" name="image" value="${editorEscape(accessory.image)}"></div>
        </div>
        ${acCatManagerHtml(formId)}
        <div class="d-flex gap-2 flex-wrap mt-3 align-items-center">
          <button class="btn btn-dark btn-sm" type="submit">${editorEscape(submitLabel)}</button>
          <button class="btn btn-outline-secondary btn-sm" type="button" id="${formId}-cancel">ปิด</button>
          <span id="${formId}-status" class="small text-success"></span>
        </div>
      </form>
    </div>`;
}

async function syncAccessoryNameAcrossFixtures(oldName, newName, compatibleIds) {
  const updatedFixtures = DB.getAll().map((fixture) => {
    let accessories = Array.isArray(fixture.accessories) ? [...fixture.accessories] : [];
    if (oldName) accessories = accessories.filter((item) => item !== oldName);
    if (newName && compatibleIds.includes(Number(fixture.id))) accessories.push(newName);
    accessories = [...new Set(accessories)];
    return {
      ...fixture,
      accessories,
      compatibleText: accessories.join(' '),
    };
  });

  await DB.replaceAll(updatedFixtures);
}

async function deleteAccessoryAndRelations(accessoryId) {
  const current = AccessoryStore.getById(accessoryId);
  if (!current) return false;
  await syncAccessoryNameAcrossFixtures(current.name || null, null, []);
  return await AccessoryStore.remove(accessoryId);
}

function bindAccessoryEditor(formId, accessoryId, onSaved, options = {}) {
  const form = document.getElementById(formId);
  const status = document.getElementById(`${formId}-status`);
  const cancelBtn = document.getElementById(`${formId}-cancel`);
  const isCreate = !!options.isCreate || accessoryId == null;

  // ปุ่ม + − ในแผงจัดการหมวด (โผล่เฉพาะ admin)
  if (typeof window !== 'undefined' && window.CategoryPicker) {
    window.CategoryPicker.bind(form);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    try {
      const oldItem = isCreate ? null : AccessoryStore.getById(accessoryId);
      const patch = {
        name: form.elements.name.value.trim() || null,
        brand: form.elements.brand.value.trim() || null,
        category: form.elements.category ? (form.elements.category.value.trim() || null) : (oldItem?.category || 'Accessory'),
        stock: form.elements.stock.value.trim() || null,
        unitsPerSet: form.elements.unitsPerSet.value.trim() === '' ? null : Math.max(1, Number(form.elements.unitsPerSet.value.trim()) || 1),
        stockNote: form.elements.stockNote.value.trim() || null,
        pdfPage: form.elements.pdfPage.value.trim() === '' ? null : Number(form.elements.pdfPage.value.trim()),
        image: form.elements.image.value.trim() || null,
        compatibleWith: form.elements.compatibleWith.value
          .split(',')
          .map((item) => Number(item.trim()))
          .filter(Boolean),
      };
      // หมวดหมู่ที่ admin ย้ายให้รายชิ้น — valueFrom คืน null ถ้าฟอร์มนี้ไม่มีช่องหมวด
      // (จะได้ไม่เขียน category_key = null ทับค่าเดิม) และคืน '' เมื่อเลือก "อัตโนมัติ"
      const catVal = (typeof window !== 'undefined' && window.CategoryPicker)
        ? window.CategoryPicker.valueFrom(form) : null;
      if (catVal !== null) patch.categoryKey = catVal || null;

      let savedItem;
      if (isCreate) {
        savedItem = await AccessoryStore.create(patch);
        await syncAccessoryNameAcrossFixtures(null, savedItem?.name || null, savedItem?.compatibleWith || []);
        status.textContent = 'เพิ่มรายการแล้ว';
        if (typeof onSaved === 'function') onSaved({ action: 'created', item: savedItem });
        return;
      }

      savedItem = await AccessoryStore.update(accessoryId, patch);
      await syncAccessoryNameAcrossFixtures(oldItem?.name || null, savedItem?.name || null, savedItem?.compatibleWith || []);
      status.textContent = 'บันทึกแล้ว';
      if (typeof onSaved === 'function') onSaved({ action: 'saved', item: savedItem });
    } catch (err) {
      console.error(err);
      status.className = 'small text-danger';
      status.textContent = (typeof describeSaveError === 'function')
        ? describeSaveError(err)
        : 'บันทึกไม่สำเร็จ';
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
