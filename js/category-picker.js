// js/category-picker.js
// ---------------------------------------------------------------------------
// ช่อง "หมวดหมู่" ในฟอร์มแก้ไขอุปกรณ์ + แผงจัดการหมวดที่ admin เพิ่ม/แก้/ลบได้เอง
//
// ผู้ใช้ขอว่า: "แอดมินเพิ่มเองจัดการได้เอง + −" และ "ย้ายหมวดให้จากสิทธิ์แก้ไขแอดมิน"
// ไฟล์นี้คือส่วนของหน้าจอ — ตัวข้อมูลและกติกาอยู่ที่ js/item-groups.js
// และตาราง public.item_categories (ดู migration-2026-12-03g-item-categories.sql)
//
// ใช้ซ้ำ 2 ที่: ฟอร์มแก้ fixture (js/inline-fixture-editor.js)
//               และฟอร์มแก้ accessory (js/inline-accessory-editor.js)
//
// หลักสำคัญ:
//   · ช่องหมวดเว้นเป็น "(อัตโนมัติ)" ได้ = ไม่เขียน category_key ทับ
//     ระบบจะเดาหมวดจากชนิดของให้เอง (ข้อมูลเดิมทั้ง 138 แถวจึงไม่ต้องถูกแก้)
//   · ปุ่มจัดการหมวดโผล่เฉพาะ admin — และถึงจะโผล่ RLS ฝั่งฐานข้อมูลก็ตรวจซ้ำอยู่ดี
//   · ลบหมวดแล้วของไม่หาย: category_key ที่ชี้ไปหมวดที่ไม่มีแล้วจะถูกเมิน
//     แล้วถอยกลับไปใช้หมวดที่ระบบเดาให้ (ดูคำอธิบาย 3 ชั้นใน item-groups.js)
//   · เพิ่ม/แก้/ลบเสร็จแล้ว refreshAll() จะวาดช่องเลือกและแผงจัดการทุกจุดบนหน้าใหม่
//     จึงเห็นผลทันทีโดยไม่ต้องรีโหลด
// ---------------------------------------------------------------------------
window.CategoryPicker = (function () {
  'use strict';

  function ig() {
    return (typeof window !== 'undefined' && window.ItemGroups) || null;
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function canManage() {
    const g = ig();
    try { return !!(g && g.canManage()); } catch (e) { return false; }
  }

  // ---- ช่องเลือกหมวดในฟอร์ม ---------------------------------------------------
  // currentKey ว่าง = "อัตโนมัติ" (ไม่เขียน category_key ทับของเดิม)
  function fieldHtml(currentKey, options) {
    const opts = options || {};
    const g = ig();
    const name = opts.name || 'categoryKey';
    const cur = String(currentKey === null || currentKey === undefined ? '' : currentKey).trim();
    const list = g ? g.list() : [];
    const autoLabel = opts.autoLabel || 'อัตโนมัติ (ระบบเดาจากชนิดให้)';

    const rows = [`<option value="">${esc(autoLabel)}</option>`];
    list.forEach((c) => {
      // ชื่อหมวดมาจากฐานข้อมูลและมีสองภาษาอยู่แล้ว -> ใช้ label() ที่เลือกภาษาให้
      // ห้ามส่งเข้าพจนานุกรม i18n เพราะ admin ตั้งชื่อหมวดใหม่ได้ตลอดเวลา
      const shown = g.label(c.key) || c.labelTh;
      const alt = g.currentLang && g.currentLang() === 'en' ? c.labelTh : (c.labelEn || '');
      rows.push(`<option value="${esc(c.key)}"${c.key === cur ? ' selected' : ''} data-i18n-skip title="${esc(alt)}">${esc(shown)}</option>`);
    });
    // ของชิ้นนี้เคยถูกย้ายไปหมวดที่ admin ลบไปแล้ว — ต้องโชว์ให้เห็นตรง ๆ
    // ไม่งั้นช่องจะค้างเป็น "อัตโนมัติ" ทั้งที่ในฐานข้อมูลยังมีค่าเก่าอยู่
    if (cur && !list.some((c) => c.key === cur)) {
      rows.splice(1, 0, `<option value="${esc(cur)}" selected>${esc(cur)} (หมวดนี้ถูกลบแล้ว — เลือกใหม่หรือบันทึกเพื่อล้าง)</option>`);
    }

    const manageBtn = canManage()
      ? `<button type="button" class="btn btn-outline-secondary btn-sm catpick-toggle" data-catpick="toggle"
                 aria-expanded="false" title="เพิ่ม / แก้ชื่อ / เลื่อนลำดับ / ลบหมวดหมู่">+ − จัดการหมวด</button>`
      : '';

    return `<div class="col-md-4">
      <label class="form-label small mb-0">หมวดหมู่</label>
      <div class="catpick-field">
        <select class="form-select" name="${esc(name)}" data-catpick-select data-catpick-current="${esc(cur)}">${rows.join('')}</select>
        ${manageBtn}
      </div>
      <div class="small text-muted mt-1">หมวดที่แสดงในใบจองและบนการ์ด — เลือก "อัตโนมัติ" ระบบจะเดาจากชนิดให้</div>
    </div>`;
  }

  // ---- แผงจัดการหมวด (admin เท่านั้น) -----------------------------------------
  function managerHtml(id) {
    if (!canManage()) return '';
    const g = ig();
    if (!g) return '';
    const list = g.list();
    const rows = list.map((c, i) => `<li class="catpick-row" data-catpick-key="${esc(c.key)}">
        <span class="catpick-order">${i + 1}</span>
        <input class="form-control form-control-sm catpick-in" data-catpick="th" value="${esc(c.labelTh)}" aria-label="ชื่อหมวดภาษาไทย" maxlength="40">
        <input class="form-control form-control-sm catpick-in" data-catpick="en" value="${esc(c.labelEn)}" aria-label="ชื่อหมวดภาษาอังกฤษ" maxlength="60" placeholder="English name">
        <code class="catpick-key">${esc(c.key)}</code>
        <span class="catpick-btns">
          <button type="button" class="btn btn-outline-secondary btn-sm" data-catpick="up" title="เลื่อนขึ้น"${i === 0 ? ' disabled' : ''}>↑</button>
          <button type="button" class="btn btn-outline-secondary btn-sm" data-catpick="down" title="เลื่อนลง"${i === list.length - 1 ? ' disabled' : ''}>↓</button>
          <button type="button" class="btn btn-outline-danger btn-sm" data-catpick="del" title="ลบหมวด (ของในหมวดนี้ไม่หาย แค่กลับไปใช้หมวดที่ระบบเดาให้)"${c.key === 'other' ? ' disabled' : ''}>−</button>
        </span>
      </li>`).join('');

    const err = g.lastError && g.lastError();
    return `<div class="catpick-manager" id="${esc(id || 'catpickManager')}" data-catpick-manager hidden>
      <div class="catpick-head">
        <strong>จัดการหมวดหมู่</strong>
        <span class="catpick-sub">เพิ่ม แก้ชื่อ เลื่อนลำดับ และลบได้เอง — มีผลทั้งเว็บทันที ไม่ต้องแก้โค้ด</span>
      </div>
      ${err ? `<div class="catpick-warn">ยังอ่านหมวดจากฐานข้อมูลไม่ได้ (${esc(err)}) — ข้างล่างนี้คือหมวดตั้งต้น บันทึกไม่ได้จนกว่าจะเชื่อมต่อได้</div>` : ''}
      <ul class="catpick-list">${rows}</ul>
      <div class="catpick-add">
        <input class="form-control form-control-sm catpick-in" data-catpick="new-th" placeholder="ชื่อหมวดใหม่ (ไทย) เช่น เสียง" aria-label="ชื่อหมวดใหม่ ภาษาไทย" maxlength="40">
        <input class="form-control form-control-sm catpick-in" data-catpick="new-en" placeholder="English name เช่น Sound" aria-label="ชื่อหมวดใหม่ ภาษาอังกฤษ" maxlength="60">
        <button type="button" class="btn btn-dark btn-sm" data-catpick="add">+ เพิ่มหมวด</button>
      </div>
      <div class="small text-muted catpick-note">หมวด "อื่น ๆ" ลบไม่ได้ เพราะเป็นที่รองของที่จับหมวดไม่ได้ — ถ้าลบ ของที่ไม่รู้จักจะไปกองรวมในหมวดไฟ</div>
      <div class="catpick-msg small" data-catpick="msg" role="status"></div>
    </div>`;
  }

  function setMsg(root, text, good) {
    if (!root) return;
    const el = root.querySelector('[data-catpick="msg"]');
    if (!el) return;
    el.textContent = text || '';
    el.className = `catpick-msg small ${text ? (good === false ? 'text-danger' : 'text-success') : ''}`;
  }

  // วาดช่องเลือกและแผงจัดการทุกจุดบนหน้าใหม่จากหมวดปัจจุบัน
  // (เรียกหลังเพิ่ม/แก้/ลบหมวด — ผู้ใช้เห็นผลทันทีโดยไม่ต้องรีโหลดหน้า)
  function refreshAll(root) {
    const scope = root || (typeof document !== 'undefined' ? document : null);
    if (!scope || typeof scope.querySelectorAll !== 'function') return;
    scope.querySelectorAll('[data-catpick-select]').forEach((sel) => {
      const cur = sel.getAttribute('data-catpick-current') || sel.value || '';
      const wrap = document.createElement('div');
      wrap.innerHTML = fieldHtml(cur, { name: sel.getAttribute('name') || 'categoryKey' });
      const fresh = wrap.querySelector('select');
      if (!fresh) return;
      fresh.value = cur;
      sel.parentNode.replaceChild(fresh, sel);
    });
    scope.querySelectorAll('[data-catpick-manager]').forEach((panel) => {
      const open = !panel.hidden;
      const wrap = document.createElement('div');
      wrap.innerHTML = managerHtml(panel.id);
      const fresh = wrap.querySelector('[data-catpick-manager]');
      if (!fresh) { panel.hidden = true; return; }
      fresh.hidden = !open;
      panel.parentNode.replaceChild(fresh, panel);
    });
    // บอกทั้งหน้าว่าหมวดเปลี่ยนแล้ว — การ์ด ตัวกรอง และแท็บใบจองที่วาดไปแล้ว
    // จะได้วาดใหม่ตรงกัน (แต่ละหน้าผูก listener เอง ดู equipment.html)
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try { window.dispatchEvent(new CustomEvent('itemgroups:changed')); } catch (e) { /* เบราว์เซอร์เก่า */ }
    }
  }

  // ผูกปุ่มในแผงจัดการ — เรียกครั้งเดียวต่อฟอร์ม (bind ที่ root ที่มีทั้ง select และแผง)
  function bind(root) {
    if (!root || typeof root.addEventListener !== 'function') return null;
    if (root.__catpickBound) return null;      // กันผูกซ้ำ (คลิกครั้งเดียวกลายเป็นสองครั้ง)
    root.__catpickBound = true;

    root.addEventListener('click', async (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest('[data-catpick]') : null;
      if (!btn) return;
      const action = btn.getAttribute('data-catpick');

      if (action === 'toggle') {
        ev.preventDefault();
        const host = root.querySelector('[data-catpick-manager]') || document.querySelector('[data-catpick-manager]');
        if (!host) return;
        host.hidden = !host.hidden;
        btn.setAttribute('aria-expanded', host.hidden ? 'false' : 'true');
        if (!host.hidden) host.scrollIntoView({ block: 'nearest' });
        return;
      }

      if (!canManage()) return;                 // ไม่ใช่ admin -> ไม่ทำอะไรเลย
      const g = ig();
      if (!g) return;

      const row = btn.closest('[data-catpick-key]');
      const key = row ? row.getAttribute('data-catpick-key') : '';
      const panel = root.querySelector('[data-catpick-manager]') || document.querySelector('[data-catpick-manager]');

      if (action === 'up' || action === 'down') {
        ev.preventDefault();
        const res = await g.reorder(key, action);
        refreshAll();
        setMsg(root.querySelector('[data-catpick-manager]') || panel,
          res.ok ? `เลื่อนหมวด "${g.label(key, 'th')}" แล้ว` : (res.error && res.error.short) || 'เลื่อนไม่ได้', res.ok);
        return;
      }

      if (action === 'del') {
        ev.preventDefault();
        const label = g.label(key, 'th');
        if (typeof window !== 'undefined' && window.confirm) {
          const yes = window.confirm(`ลบหมวด "${label}" ?\n\nของที่อยู่ในหมวดนี้จะไม่หาย — จะกลับไปใช้หมวดที่ระบบเดาให้จากชนิดของมัน\n(ถ้าอยากย้ายไปหมวดอื่น ให้แก้ที่การ์ดของชิ้นนั้นแทน)`);
          if (!yes) return;
        }
        const res = await g.remove(key);
        refreshAll();
        setMsg(root.querySelector('[data-catpick-manager]') || panel,
          res.ok ? `ลบหมวด "${label}" แล้ว` : (res.error && res.error.short) || 'ลบไม่ได้', res.ok);
        return;
      }

      if (action === 'add') {
        ev.preventDefault();
        const host = root.querySelector('[data-catpick-manager]') || panel;
        if (!host) return;
        const th = host.querySelector('[data-catpick="new-th"]');
        const en = host.querySelector('[data-catpick="new-en"]');
        const res = await g.create({ labelTh: th ? th.value : '', labelEn: en ? en.value : '' });
        if (res.ok) { if (th) th.value = ''; if (en) en.value = ''; }
        refreshAll();
        setMsg(root.querySelector('[data-catpick-manager]') || host,
          res.ok ? `เพิ่มหมวด "${res.category && res.category.labelTh}" แล้ว`
                 : (res.error && res.error.short) || 'เพิ่มไม่ได้', res.ok);
        return;
      }
    });

    // แก้ชื่อแล้วกด Enter / เดินออกจากช่อง -> บันทึกชื่อนั้นให้เลย
    root.addEventListener('change', async (ev) => {
      const input = ev.target && ev.target.closest ? ev.target.closest('[data-catpick="th"],[data-catpick="en"]') : null;
      if (!input || !canManage()) return;
      const g = ig();
      if (!g) return;
      const row = input.closest('[data-catpick-key]');
      if (!row) return;
      const key = row.getAttribute('data-catpick-key');
      const th = row.querySelector('[data-catpick="th"]');
      const en = row.querySelector('[data-catpick="en"]');
      const res = await g.rename(key, { labelTh: th ? th.value : '', labelEn: en ? en.value : '' });
      refreshAll();
      setMsg(root.querySelector('[data-catpick-manager]'),
        res.ok ? `บันทึกชื่อหมวด "${g.label(key, 'th')}" แล้ว` : (res.error && res.error.short) || 'บันทึกไม่ได้', res.ok);
    });

    return { refreshAll };
  }

  // อ่านค่าจากฟอร์ม — คืน '' เมื่อเลือก "อัตโนมัติ" (แปลว่าอย่าเขียน category_key ทับ)
  function valueFrom(form) {
    const el = form && form.elements ? form.elements.categoryKey : null;
    if (!el) return null;                      // ฟอร์มนี้ไม่มีช่องหมวด (ไม่ได้โหลดไฟล์นี้) -> อย่าแตะคอลัมน์
    return String(el.value || '').trim();
  }

  return { fieldHtml, managerHtml, bind, refreshAll, valueFrom, canManage, esc };
})();
