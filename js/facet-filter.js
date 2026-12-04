// js/facet-filter.js
// ---------------------------------------------------------------------------
// ตัวกรองแบบ "ติกรายการ" (facet + checkbox + นับจำนวน + แถบตัวกรองที่เลือกไว้)
//
// ผู้ใช้ขอ (รอบ 13): "เอาชนิดข้อมูลออก ใช้ประเภทแทน · ปรับให้ใช้ตัวค้นหาใช้งานง่าย
// กว่านี้ หรือแบบติกรายการ" — จึงเปลี่ยนจาก dropdown ทีละค่า 12 ตัวเรียงกัน
// เป็นกลุ่ม checkbox ที่
//   · เห็นทุกตัวเลือกพร้อมจำนวนของจริงก่อนติ๊ก  -> ไม่เสียเวลาเลือกแล้วเจอหน้าว่าง
//   · ติ๊กได้หลายตัวพร้อมกัน                     -> ใน facet เดียวกัน = OR, ข้าม facet = AND
//   · ตัวที่ติ๊กอยู่โผล่เป็นป้าย ✕ เหนือตาราง     -> เห็นทันทีว่ากำลังกรองอะไร
//                                                     และกดลบทีละตัวได้โดยไม่ต้องเปิดแผง
//
// ไฟล์นี้ "ไม่รู้จัก" ข้อมูลอุปกรณ์เลย — เป็นแค่กลไกวาด/เก็บสถานะ/นับ
// หน้าเว็บส่ง 3 ฟังก์ชันเข้ามา (ดู create()):
//   filter(items, state, ignoreKey)  -> รายการที่ผ่านตัวกรอง (ข้าม ignoreKey ไว้)
//   valuesOf(item, key)              -> ค่าของ item ต่อหนึ่ง facet (เป็นชุด)
//   facets()                         -> โครง facet ที่จะวาด (อ่านใหม่ทุกรอบ)
// จึงใช้ซ้ำได้ทั้งหน้าคลัง หน้า inventory และหน้าอื่น
//
// กติกาสำคัญ:
//   · นับจำนวนจาก "ผลของ facet อื่นทั้งหมด" ไม่ใช่จากคลังทั้งก้อน
//     ไม่งั้นตัวเลขจะบอกว่ามี 22 รายการทั้งที่ติ๊กอย่างอื่นไว้แล้วหาไม่เจอสักตัว
//   · ตัวเลือกที่นับได้ 0 ยังโชว์อยู่ (เป็นสีจาง) ไม่ซ่อน — ผู้ใช้จะได้เห็นว่า
//     หมวด/แบรนด์นั้นมีอยู่จริงแค่ตอนนี้ไม่มีของตรงเงื่อนไข
//   · ทุกครั้งที่สถานะเปลี่ยนจะเขียนลง URL ด้วย history.replaceState
//     จึงแชร์ลิงก์ "ผลการค้นนี้" ให้คนอื่นได้ และกด back ไม่หลุด
// ---------------------------------------------------------------------------
window.FacetFilter = (function () {
  'use strict';

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ---- ภาษา ---------------------------------------------------------------
  // ป้ายในแผงกรองเลือกภาษาเองตรงนี้ "ไม่ผ่านพจนานุกรม i18n" ด้วยเหตุผลเดียวกับ
  // ชื่อหมวดหมู่ใน js/item-groups.js คือตัวเลือกจำนวนมากเป็น "ข้อมูล"
  // (แบรนด์ · ประเภท · ชื่อหมวดที่ admin ตั้งเอง) ซึ่งพจนานุกรมไม่มีทางตามทัน
  // และคำสั้น ๆ อย่าง "มี" / "ไม่มี" ถ้าปล่อยให้พจนานุกรมแปล จะได้คำที่อ่านไม่รู้เรื่อง
  // ในบริบทนี้ (เคยได้ "has" / "None" แทน "Yes" / "No")
  // ทุก node ที่วาดจึงติด data-i18n-skip ไว้เสมอ
  function isEn() {
    const I = (typeof window !== 'undefined') ? window.I18N : null;
    try { if (I && typeof I.isEn === 'function') return !!I.isEn(); } catch (e) { /* ใช้ไทย */ }
    return false;
  }

  // { label, labelEn } -> ป้ายตามภาษาที่กำลังแสดง (ไม่มี labelEn ก็ใช้ label เดิม
  // ซึ่งเป็นกรณีของข้อมูลอย่างชื่อแบรนด์/ชื่อประเภท ที่ไม่ต้องแปล)
  function pickLabel(obj) {
    if (obj === null || obj === undefined) return '';
    if (typeof obj === 'string') return obj;
    if (isEn() && obj.labelEn) return String(obj.labelEn);
    return obj.label === undefined ? '' : String(obj.label);
  }

  // ข้อความของตัวแผงเอง (ไม่ใช่ข้อมูล) — มีสองภาษาให้เรียบร้อย
  const TEXT = {
    th: { more: (n) => `แสดงอีก ${n} ตัวเลือก`, less: 'ซ่อนตัวเลือก', clearAll: 'ล้างทั้งหมด', search: 'ค้น',
      openFilters: 'เปิดค้นหา / กรอง', hideFilters: 'ซ่อนค้นหา / กรอง' },
    en: { more: (n) => `Show ${n} more`, less: 'Show less', clearAll: 'Clear all', search: 'Search',
      openFilters: 'Open search / filter', hideFilters: 'Hide search / filter' },
  };
  function T() { return isEn() ? TEXT.en : TEXT.th; }

  // ---- ที่เก็บชั่วคราวของแท็บ (sessionStorage) -----------------------------
  // ผู้ใช้รายงาน (รอบ 16): "กดติ๊กเลือกไฟเพื่อดูแล้วมันรีเซ็ต · กด show more แล้วมันหายไป ·
  // เปลี่ยนภาษาก็เป็น" — ต้นเหตุคือทุกครั้งที่สถานะเปลี่ยน แผงถูกวาดใหม่ทั้งแผง
  // (panel.innerHTML = ...) จึง "ลืม" ว่าผู้ใช้กางกลุ่มไหน / กดแสดงตัวเลือกเพิ่มไว้ตรงไหน
  // และการสลับภาษามันรีโหลดหน้า ทั้งที่ของที่ติ๊กไว้ควรจะอยู่ครบ
  //
  // เลือก sessionStorage ไม่ใช่ localStorage เพราะ
  //   · อยู่ครบเมื่อรีโหลด (รวมรีโหลดเพราะสลับภาษา) แต่หายไปเมื่อปิดแท็บ
  //     → ไม่กลายเป็น "ตัวกรองค้าง" ให้คนถัดไปงง
  //   · แยกตามแท็บ จึงไม่ตีกันตอนเปิดสองหน้าเทียบกัน
  // ทุกการอ่าน/เขียนครอบ try-catch เสมอ — โหมด private ของบางเบราว์เซอร์
  // หรือเปิดจาก file:// จะโยน error ถ้าแตะ sessionStorage (ห้ามทำให้หน้าพัง)
  function storeGet(key) {
    try {
      const raw = window.sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function storeSet(key, value) {
    try { window.sessionStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* เต็ม/ถูกบล็อก — ช่างมัน */ }
  }

  // "หน้านี้ถูกรีโหลดมา" (ไม่ใช่เปิดลิงก์ใหม่) — ใช้ตัดสินว่าจะคืนตัวกรองที่จำไว้หรือไม่
  // ถ้าคืนทุกครั้ง การกดเมนู "อุปกรณ์" จากหน้าอื่นจะเจอตัวกรองเก่าค้าง ซึ่งน่างงกว่าเริ่มใหม่
  function isReload() {
    try {
      const perf = window.performance;
      if (!perf) return false;
      if (typeof perf.getEntriesByType === 'function') {
        const nav = perf.getEntriesByType('navigation')[0];
        if (nav && nav.type) return nav.type === 'reload';
      }
      if (perf.navigation && perf.navigation.type !== undefined) return perf.navigation.type === 1;
    } catch (e) { /* เบราว์เซอร์เก่า */ }
    return false;
  }

  function asList(v) {
    if (Array.isArray(v)) return v.map((x) => String(x)).filter(Boolean);
    if (v === '' || v === null || v === undefined) return [];
    return [String(v)];
  }

  // สถานะเปล่า — facets/nums เก็บเป็น "ชุดของค่าที่ติ๊ก" ไม่ใช่ค่าเดี่ยว
  function emptyState(spec) {
    const st = { q: '', facets: {}, nums: {} };
    (spec || []).forEach((f) => {
      if (f.type === 'number') st.nums[f.key] = '';
      else st.facets[f.key] = [];
    });
    return st;
  }

  function cloneState(st) {
    return {
      q: st.q || '',
      facets: Object.keys(st.facets || {}).reduce((o, k) => { o[k] = (st.facets[k] || []).slice(); return o; }, {}),
      nums: Object.keys(st.nums || {}).reduce((o, k) => { o[k] = st.nums[k] || ''; return o; }, {}),
    };
  }

  // จำนวน facet ที่กำลังติ๊กอยู่ (ใช้โชว์เป็นจุดนับบนหัวกลุ่ม)
  function activeCount(st) {
    let n = st.q ? 1 : 0;
    Object.keys(st.facets || {}).forEach((k) => { n += (st.facets[k] || []).length; });
    Object.keys(st.nums || {}).forEach((k) => { if (String(st.nums[k] || '').trim()) n += 1; });
    return n;
  }

  function isEmpty(st) { return activeCount(st) === 0; }

  // ---- URL <-> state -------------------------------------------------------
  // ใช้ชื่อพารามิเตอร์สั้น ๆ ต่อ facet: cat= · type= · brand= · ip= · wireless= · color=
  // หลายค่าคั่นด้วย "," (ค่าที่มี comma ในตัวจึงใช้ไม่ได้ — ชื่อแบรนด์/หมวดไม่มี comma อยู่แล้ว)
  function toQuery(st, spec) {
    const p = new URLSearchParams();
    if (st.q) p.set('q', st.q);
    (spec || []).forEach((f) => {
      const param = f.param || f.key;
      if (f.type === 'number') {
        const v = String(st.nums[f.key] || '').trim();
        if (v) p.set(param, v);
        return;
      }
      const vals = (st.facets[f.key] || []).filter(Boolean);
      if (vals.length) p.set(param, vals.join(','));
    });
    const s = p.toString();
    return s ? `?${s}` : '';
  }

  function fromQuery(search, spec, fallbackState) {
    const st = fallbackState || emptyState(spec);
    const p = new URLSearchParams(search || '');
    if (p.has('q')) st.q = p.get('q') || '';
    (spec || []).forEach((f) => {
      const param = f.param || f.key;
      if (!p.has(param)) return;
      const raw = String(p.get(param) || '').trim();
      if (f.type === 'number') { st.nums[f.key] = raw; return; }
      st.facets[f.key] = raw ? raw.split(',').map((v) => v.trim()).filter(Boolean) : [];
    });
    return st;
  }

  // legacy: ลิงก์เก่า ?type=stand / ?type=controller ยังต้องมีที่ไป
  // ชนิดข้อมูลถูกถอดออกจากหน้าจอแล้ว จึงแปลเป็น "หมวดหมู่" ที่ใกล้ที่สุดให้
  const LEGACY_TYPE_TO_CATEGORY = {
    stand: 'support',
    grip: 'grip',
    controller: 'light',
    power: 'light',
    accessory: 'light',
    fixture: 'light',
  };

  function applyLegacyParams(search, st, spec) {
    const p = new URLSearchParams(search || '');
    const t = String(p.get('type') || '').trim().toLowerCase();
    if (!t) return st;
    const hasCategoryFacet = (spec || []).some((f) => f.key === 'categoryKey');
    if (!hasCategoryFacet) return st;
    const key = LEGACY_TYPE_TO_CATEGORY[t];
    if (!key) return st;
    const cur = st.facets.categoryKey || [];
    if (!cur.includes(key)) cur.push(key);
    st.facets.categoryKey = cur;
    return st;
  }

  // ---- วาดแผง facet ---------------------------------------------------------
  function countOptions(opts, spec, state, facet) {
    // นับจากผลของ facet "อื่น" ทั้งหมด — ตัวเองต้องถูกข้าม
    let base;
    try { base = opts.filter(opts.items(), state, facet.key); } catch (e) { base = []; }
    const tally = new Map();
    (base || []).forEach((item) => {
      let vals = [];
      try { vals = opts.valuesOf(item, facet.key) || []; } catch (e) { vals = []; }
      vals.forEach((v) => { const k = String(v); tally.set(k, (tally.get(k) || 0) + 1); });
    });
    return tally;
  }

  // ---- ลำดับตัวเลือกต้อง "นิ่ง" ไม่ขยับเองตอนติ๊ก ------------------------------
  // ผู้ใช้รายงานตรง ๆ ว่า "เมื่อติ๊กแล้วมันไม่อยู่กับที่ ย้ายตำแหน่งเอง"
  // เดิมเรียงตาม "จำนวนที่เหลืออยู่ตอนนี้" ซึ่งเปลี่ยนทุกครั้งที่ติ๊ก -> ทั้งกลุ่มสลับที่กัน
  // (แถมตัวที่ติ๊กยังถูกยกขึ้นมาแทรกหัวแถวอีก) เล็งจะกดช่องเดิมแต่ได้ช่องอื่นแทน
  // ตอนนี้ลำดับจึง "ไม่ขึ้นกับสิ่งที่กำลังติ๊กอยู่เลย" โดยมี 2 โหมด:
  //   · order: 'spec' -> ใช้ลำดับที่หน้าเว็บเรียงมาให้ตรง ๆ
  //       หมวดหมู่ = sort_order ที่ admin ตั้งไว้ (ไฟ · อุปกรณ์ไฟ · กริป · ริก · กล้อง · อื่น ๆ)
  //       ซึ่งตรงกับที่ฟอร์มจองใช้อยู่แล้ว และกลุ่มที่เขียนตัวเลือกเองเป็นข้อความ
  //       (สถานะวันนี้ · ไร้สาย · สี) ก็เรียงตามที่ตั้งใจเขียนไว้ ไม่ถูกนับจนกลับหัว
  //   · ค่าเริ่มต้น   -> เรียงตาม "ความนิยมจากทั้งคลัง" คือนับจากของทั้งหมดโดยไม่สนตัวกรอง
  //       ของที่ใช้บ่อยยังอยู่บนสุดเหมือนเดิม (แบรนด์ 21 ตัว / ประเภท 20 ตัว จำเป็นต้องมีตัวช่วย)
  //       แต่ตำแหน่งจะเหมือนเดิมเสมอไม่ว่ากำลังกรองอะไรอยู่
  // ตัวเลขข้างตัวเลือกยังเป็น "เหลือกี่ชิ้นถ้าติ๊กตัวนี้" แบบสด ๆ เหมือนเดิม — ที่นิ่งคือตำแหน่ง
  function rankValues(opts, spec, facet, values) {
    const rows = values.map((o, i) => ({ ...o, i }));
    if (facet.order === 'spec') return rows.map((r, rank) => ({ ...r, rank }));
    // นับจากทั้งคลัง (สถานะเปล่า) — ตัวเลขนี้ไม่เปลี่ยนตามของที่ติ๊ก จึงใช้เป็นลำดับที่นิ่งได้
    const tallyAll = countOptions(opts, spec, emptyState(spec), facet);
    const nameOf = (r) => String(r.label === undefined || r.label === null || r.label === '' ? r.value : r.label);
    return rows
      .map((r) => ({ ...r, all: tallyAll.get(String(r.value)) || 0 }))
      .sort((a, b) => (b.all - a.all) || nameOf(a).localeCompare(nameOf(b)) || a.i - b.i)
      .map((r, rank) => ({ ...r, rank }));
  }

  function optionHtml(facet, opt, count, checked) {
    const zero = count === 0;
    return `<label class="facet-opt${zero ? ' is-zero' : ''}${checked ? ' is-on' : ''}">
        <input type="checkbox" data-facet="${esc(facet.key)}" value="${esc(opt.value)}"${checked ? ' checked' : ''}>
        <span class="facet-opt-name" data-i18n-skip>${esc(pickLabel(opt))}</span>
        <b class="facet-opt-n" data-i18n-skip>${count}</b>
      </label>`;
  }

  function facetHtml(opts, spec, state, facet) {
    if (facet.type === 'number') {
      const v = String(state.nums[facet.key] || '');
      return `<div class="facet facet-num" data-facet-box="${esc(facet.key)}">
        <label class="facet-num-label" data-i18n-skip for="facetNum-${esc(facet.key)}">${esc(pickLabel(facet))}</label>
        <div class="facet-num-row">
          <input type="number" class="form-control form-control-sm" id="facetNum-${esc(facet.key)}"
                 data-facet-num="${esc(facet.key)}" value="${esc(v)}" min="0" step="any"
                 placeholder="${esc(isEn() && facet.placeholderEn ? facet.placeholderEn : (facet.placeholder || ''))}">
          <span class="facet-num-unit" data-i18n-skip>${esc(facet.unit || '')}</span>
        </div>
      </div>`;
    }

    const values = (typeof facet.values === 'function' ? facet.values() : facet.values) || [];
    if (!values.length) return '';
    const selected = asList(state.facets[facet.key]);
    const tally = countOptions(opts, spec, state, facet);

    // ลำดับนิ่งจาก rankValues() แล้วค่อยเติม "จำนวนแบบสด" เข้าไปโชว์ข้างชื่อ
    const rows = rankValues(opts, spec, facet, values)
      .map((r) => ({ ...r, n: tally.get(String(r.value)) || 0 }));

    const limit = Number(facet.maxShown) || 8;
    const head = rows.slice(0, limit);
    const more = rows.slice(limit);
    // เดิม "ยกตัวที่ติ๊กไว้ขึ้นหัวแถว" เพื่อให้มองเห็น — ผลคือตัวเลือกกระโดดทุกครั้งที่ติ๊ก
    // ตอนนี้ปล่อยให้ทุกตัวอยู่ที่เดิม แต่ถ้ามียังติ๊กอยู่นอก 8 อันดับแรก จะกางกล่อง
    // "แสดงตัวเลือกเพิ่ม" ให้ตั้งแต่แรกแทน (เฉพาะตอนที่ยังไม่มีหน้าตาจำไว้ —
    // ถ้าผู้ใช้เคยหุบกล่องเองด้วยมือ restoreUi() จะเคารพอย่างเดิม และยังมีแถบ chip
    // ข้างบนที่กด ✕ ปิดทีละตัวได้เสมอ จึงไม่มีทางตัน)
    const moreOpen = more.some((r) => selected.includes(String(r.value)));

    const body = head.map((r) => optionHtml(facet, r, r.n, selected.includes(String(r.value)))).join('');
    const moreHtml = more.length
      ? `<div class="facet-more-box" data-facet-more="${esc(facet.key)}"${moreOpen ? '' : ' hidden'}>
           ${more.map((r) => optionHtml(facet, r, r.n, selected.includes(String(r.value)))).join('')}
         </div>
         <button type="button" class="facet-more" data-facet-toggle-more="${esc(facet.key)}"
                 data-more-label="${esc(T().more(more.length))}" aria-expanded="${moreOpen ? 'true' : 'false'}"
                 data-i18n-skip>${esc(moreOpen ? T().less : T().more(more.length))}</button>`
      : '';

    const selBadge = selected.length ? `<span class="facet-sel" data-i18n-skip>${selected.length}</span>` : '';
    // กลุ่มที่มีของติ๊กอยู่ต้องกางออกเสมอ — ไม่งั้นผู้ใช้เห็นป้ายแต่หาต้นทางไม่เจอ
    const open = selected.length || facet.open !== false ? ' open' : '';
    return `<details class="facet" data-facet-box="${esc(facet.key)}"${open}>
        <summary><span class="facet-name" data-i18n-skip>${esc(pickLabel(facet))}</span>${selBadge}
          <span class="facet-total" data-i18n-skip title="${esc(isEn() ? 'options with matches / all options' : 'ตัวเลือกที่มีของ / ทั้งหมด')}">${rows.reduce((a, r) => a + (r.n > 0 ? 1 : 0), 0)}/${rows.length}</span>
        </summary>
        <div class="facet-body">${body}${moreHtml}</div>
      </details>`;
  }

  function pillsHtml(opts, spec, state) {
    const pills = [];
    const t = T();
    if (state.q) {
      pills.push(`<button type="button" class="fpill" data-pill-clear="q">
        <span class="fpill-k" data-i18n-skip>${esc(t.search)}</span><span class="fpill-v" data-i18n-skip>${esc(state.q)}</span>
        <span class="fpill-x" aria-hidden="true">✕</span></button>`);
    }
    (spec || []).forEach((facet) => {
      if (facet.type === 'number') {
        const v = String(state.nums[facet.key] || '').trim();
        if (!v) return;
        pills.push(`<button type="button" class="fpill" data-pill-clear="num:${esc(facet.key)}">
          <span class="fpill-k" data-i18n-skip>${esc(pickLabel(facet))}</span>
          <span class="fpill-v" data-i18n-skip>≤ ${esc(v)}${esc(facet.unit ? ' ' + facet.unit : '')}</span>
          <span class="fpill-x" aria-hidden="true">✕</span></button>`);
        return;
      }
      const values = (typeof facet.values === 'function' ? facet.values() : facet.values) || [];
      const labelOf = (v) => {
        const hit = values.find((o) => String(o.value) === String(v));
        return hit ? pickLabel(hit) : v;
      };
      asList(state.facets[facet.key]).forEach((v) => {
        pills.push(`<button type="button" class="fpill" data-pill-clear="facet:${esc(facet.key)}:${esc(v)}">
          <span class="fpill-k" data-i18n-skip>${esc(pickLabel(facet))}</span><span class="fpill-v" data-i18n-skip>${esc(labelOf(v))}</span>
          <span class="fpill-x" aria-hidden="true">✕</span></button>`);
      });
    });
    if (!pills.length) return '';
    return `${pills.join('')}<button type="button" class="fpill fpill-all" data-pill-clear="all" data-i18n-skip>${esc(t.clearAll)}</button>`;
  }

  // ---- ตัวสร้าง ------------------------------------------------------------
  function create(opts) {
    const o = opts || {};
    const specFn = () => (typeof o.facets === 'function' ? o.facets() : o.facets) || [];
    let spec = specFn();
    let state = emptyState(spec);

    const panel = o.panel || null;
    const pills = o.pills || null;
    const searchInput = o.searchInput || null;

    // กุญแจแยกตามหน้า (path) — ตัวกรองของหน้าสถานะสต็อกต้องไม่ไปโผล่หน้าอุปกรณ์
    function pageKey() {
      try { return window.location.pathname || 'page'; } catch (e) { return 'page'; }
    }
    const stateKey = o.stateKey || `facet-state:${pageKey()}`;
    const uiKey = o.uiKey || `facet-ui:${pageKey()}`;

    function loadUi() {
      const hit = storeGet(uiKey);
      return hit && (hit.open || hit.more) ? hit : null;
    }

    function saveUi(ui) {
      if (!ui) return;
      storeSet(uiKey, { open: ui.open || {}, more: ui.more || {} });
    }

    // จำตัวกรองของหน้านี้ไว้ — ถ้ารีโหลด (รวมกดสลับภาษา ซึ่งรีโหลดหน้า)
    // แล้ว URL ไม่พาพารามิเตอร์กลับมา ก็ยังคืนของที่ติ๊กไว้ได้
    function saveState() {
      storeSet(stateKey, { state: cloneState(state), at: Date.now() });
    }

    function loadSavedState() {
      const hit = storeGet(stateKey);
      if (!hit || !hit.state) return null;
      // เก่าเกิน 1 วัน = ไม่ใช่ "รีโหลดเพื่อดูต่อ" แล้ว ถือว่าเป็นเศษค้าง ไม่ต้องคืน
      if (typeof hit.at === 'number' && Date.now() - hit.at > 24 * 60 * 60 * 1000) return null;
      return hit.state;
    }

    function emit() {
      if (typeof o.onChange === 'function') o.onChange(cloneState(state), state);
      // บอกทั้งหน้าว่าตัวกรองเปลี่ยน — ชิ้นส่วนที่อยู่นอกแผง (เช่นปุ่มเปิดแผงบนมือถือ
      // ที่โชว์จำนวนตัวกรองค้างไว้) จะได้ตามไปอัปเดตเองโดยไม่ต้องรู้จักกันตรง ๆ
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        try { window.dispatchEvent(new CustomEvent('facet:changed', { detail: cloneState(state) })); } catch (e) { /* เบราว์เซอร์เก่า */ }
      }
    }

    function syncUrl() {
      if (o.url === false) return;
      if (typeof window === 'undefined' || !window.history || !window.history.replaceState) return;
      try {
        const qs = toQuery(state, spec);
        const url = `${window.location.pathname}${qs}${window.location.hash || ''}`;
        window.history.replaceState(null, '', url);
      } catch (e) { /* file:// หรือเบราว์เซอร์เก่า — ข้ามไปเงียบ ๆ */ }
    }

    // จำว่าผู้ใช้กางกลุ่มไหน / กด "แสดงตัวเลือกเพิ่ม" ของกลุ่มไหนไว้
    // อ่านจาก DOM จริงก่อนวาดใหม่ จึงตรงตามที่ตาเห็นเสมอ (รวมกลุ่มที่ผู้ใช้ปิดเองด้วยมือ)
    function captureUi() {
      if (!panel) return null;
      const boxes = panel.querySelectorAll('[data-facet-box]');
      // แผงยังไม่เคยถูกวาด (ครั้งแรก) -> ไม่มีอะไรให้จำ ต้องคืน null
      // เพื่อ render() จะได้ไปอ่าน "หน้าตาที่จำไว้" จาก sessionStorage แทน
      // (เคสจริง: กดสลับภาษาแล้วหน้ารีโหลด ผู้ใช้กางกลุ่มไหนไว้ต้องกลับมาอย่างนั้น)
      if (!boxes.length) return null;
      const open = {};
      const more = {};
      boxes.forEach((box) => {
        const k = box.getAttribute('data-facet-box');
        if (!k) return;
        if (box.tagName === 'DETAILS') open[k] = !!box.open;
        const mb = box.querySelector('[data-facet-more]');
        if (mb) more[k] = !mb.hidden;
      });
      // โฟกัสค้างอยู่ตรงไหน — วาดใหม่แล้วต้องคืนให้ ไม่งั้นกด Tab ต่อไม่ได้
      let focus = null;
      try {
        const doc = panel.ownerDocument;
        const ae = doc && doc.activeElement;
        if (ae && doc && ae !== doc.body && panel.contains(ae) && ae.getAttribute) {
          const fk = ae.getAttribute('data-facet') || ae.getAttribute('data-facet-num');
          if (fk) focus = { key: fk, value: ae.value === undefined ? '' : String(ae.value) };
        }
      } catch (e) { /* ไม่คืนโฟกัสก็ไม่ใช่เรื่องใหญ่ */ }
      return { open, more, focus };
    }

    function restoreUi(ui) {
      if (!panel || !ui) return;
      Object.keys(ui.open || {}).forEach((k) => {
        const box = panel.querySelector(`[data-facet-box="${k}"]`);
        if (box && box.tagName === 'DETAILS') box.open = !!ui.open[k];
      });
      Object.keys(ui.more || {}).forEach((k) => {
        const mb = panel.querySelector(`[data-facet-more="${k}"]`);
        if (!mb) return;
        const want = !!ui.more[k];
        mb.hidden = !want;
        const btn = panel.querySelector(`[data-facet-toggle-more="${k}"]`);
        if (btn) {
          btn.setAttribute('aria-expanded', want ? 'true' : 'false');
          btn.textContent = want ? T().less : (btn.getAttribute('data-more-label') || T().more(0));
        }
      });
      if (ui.focus && ui.focus.key) {
        const list = panel.querySelectorAll(`[data-facet="${ui.focus.key}"], [data-facet-num="${ui.focus.key}"]`);
        for (let i = 0; i < list.length; i += 1) {
          if (String(list[i].value === undefined ? '' : list[i].value) === String(ui.focus.value || '')) {
            try { list[i].focus(); } catch (e) { /* ช่างมัน */ }
            break;
          }
        }
      }
    }

    function render() {
      // จำหน้าตาเดิมก่อนวาดใหม่ — ไม่งั้นทุกครั้งที่ติ๊ก กล่องที่กางไว้จะหุบกลับ
      // (ผู้ใช้รายงานตรง ๆ ว่า "กด show more แล้วมันหายไป")
      const ui = captureUi() || loadUi();
      spec = specFn();
      // facet ที่หายจาก spec (เช่น admin ลบหมวด) ต้องถูกล้างออกจากสถานะด้วย
      // ไม่งั้นจะกรองด้วยค่าที่ไม่มีอยู่จริง = หน้าว่างถาวรและไม่มีทางแก้
      const keys = new Set(spec.map((f) => f.key));
      Object.keys(state.facets).forEach((k) => { if (!keys.has(k)) delete state.facets[k]; });
      Object.keys(state.nums).forEach((k) => { if (!keys.has(k)) delete state.nums[k]; });
      spec.forEach((f) => {
        if (f.type === 'number') { if (state.nums[f.key] === undefined) state.nums[f.key] = ''; return; }
        if (!state.facets[f.key]) state.facets[f.key] = [];
        // ★ ตัด "ค่าที่ติ๊กไว้แต่ตัวเลือกหายไป" ออกด้วย — ไม่ใช่แค่ facet ที่หายไปทั้งกลุ่ม
        //   เคสจริง: admin ลบหมวดที่กำลังติ๊กกรองอยู่ -> ค่าเก่ายังค้างใน state
        //   แต่ไม่มี checkbox ให้กดปิดแล้ว -> หน้าว่างถาวร (0 รายการ) และผู้ใช้แก้เองไม่ได้
        //   ตัดเงียบ ๆ ดีกว่าปล่อยให้ค้าง เพราะอีกทางคือจอขาวที่ไม่มีทางออก
        const allowed = new Set(((typeof f.values === 'function' ? f.values() : f.values) || [])
          .map((o) => String(o.value)));
        state.facets[f.key] = state.facets[f.key].filter((v) => allowed.has(String(v)));
      });

      if (panel) {
        panel.innerHTML = spec.map((f) => facetHtml(o, spec, state, f)).join('');
        restoreUi(ui);
        saveUi(ui);
      }
      if (pills) {
        pills.innerHTML = pillsHtml(o, spec, state);
        pills.hidden = isEmpty(state);
      }
      if (searchInput && searchInput.value !== (state.q || '')) searchInput.value = state.q || '';
      if (o.onRender) o.onRender(cloneState(state), state);
    }

    function commit() { render(); syncUrl(); saveState(); emit(); }

    // ---- ผูกเหตุการณ์ (delegate — ผูกครั้งเดียว ไม่ต้องผูกใหม่ทุกครั้งที่วาด) ----
    if (panel && !panel.__facetBound) {
      panel.__facetBound = true;

      panel.addEventListener('change', (ev) => {
        const box = ev.target && ev.target.closest ? ev.target.closest('[data-facet]') : null;
        const num = ev.target && ev.target.closest ? ev.target.closest('[data-facet-num]') : null;
        if (box) {
          const key = box.getAttribute('data-facet');
          const val = String(box.value);
          const cur = (state.facets[key] || []).slice();
          const at = cur.indexOf(val);
          if (box.checked && at < 0) cur.push(val);
          if (!box.checked && at >= 0) cur.splice(at, 1);
          state.facets[key] = cur;
          commit();
          return;
        }
        if (num) {
          state.nums[num.getAttribute('data-facet-num')] = num.value;
          commit();
        }
      });

      // ช่องตัวเลข: พิมพ์แล้วไม่ต้องรอ blur — หน่วงไว้ 350ms กันคำนวณทุกตัวอักษร
      let numTimer = null;
      panel.addEventListener('input', (ev) => {
        const num = ev.target && ev.target.closest ? ev.target.closest('[data-facet-num]') : null;
        if (!num) return;
        const key = num.getAttribute('data-facet-num');
        const val = num.value;
        clearTimeout(numTimer);
        numTimer = setTimeout(() => {
          state.nums[key] = val;
          // วาดใหม่ทั้งแผงจะทำให้ช่องที่กำลังพิมพ์อยู่หลุดโฟกัส
          // จึงอัปเดตเฉพาะแถบป้าย + บอกหน้าเว็บพอ ไม่แตะแผง
          if (pills) { pills.innerHTML = pillsHtml(o, spec, state); pills.hidden = isEmpty(state); }
          syncUrl(); emit();
        }, 350);
      });

      panel.addEventListener('click', (ev) => {
        const more = ev.target && ev.target.closest ? ev.target.closest('[data-facet-toggle-more]') : null;
        if (!more) return;
        ev.preventDefault();
        const key = more.getAttribute('data-facet-toggle-more');
        const box = panel.querySelector(`[data-facet-more="${key}"]`);
        if (!box) return;
        box.hidden = !box.hidden;
        more.setAttribute('aria-expanded', box.hidden ? 'false' : 'true');
        more.textContent = box.hidden
          ? more.getAttribute('data-more-label') || T().more(0)
          : T().less;
      });
    }

    if (pills && !pills.__facetBound) {
      pills.__facetBound = true;
      pills.addEventListener('click', (ev) => {
        const btn = ev.target && ev.target.closest ? ev.target.closest('[data-pill-clear]') : null;
        if (!btn) return;
        ev.preventDefault();
        const raw = btn.getAttribute('data-pill-clear') || '';
        if (raw === 'all') { state = emptyState(spec); commit(); return; }
        if (raw === 'q') { state.q = ''; commit(); return; }
        if (raw.indexOf('num:') === 0) { state.nums[raw.slice(4)] = ''; commit(); return; }
        if (raw.indexOf('facet:') === 0) {
          const rest = raw.slice(6);
          const i = rest.indexOf(':');
          if (i < 0) return;
          const key = rest.slice(0, i);
          const val = rest.slice(i + 1);
          state.facets[key] = (state.facets[key] || []).filter((v) => String(v) !== val);
          commit();
        }
      });
    }

    if (searchInput && !searchInput.__facetBound) {
      searchInput.__facetBound = true;
      let qTimer = null;
      const apply = () => { state.q = searchInput.value.trim(); commit(); };
      searchInput.addEventListener('input', () => {
        clearTimeout(qTimer);
        qTimer = setTimeout(apply, 220);      // พิมพ์ต่อเนื่องไม่ต้องกรองทุกตัวอักษร
      });
      searchInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(qTimer); apply(); }
      });
    }

    // ---- API ที่หน้าเว็บเรียก -------------------------------------------------
    const api = {
      get state() { return cloneState(state); },
      get spec() { return spec; },
      raw: () => state,
      render,
      commit,
      reset() { state = emptyState(spec); commit(); },
      setState(patch) {
        const next = cloneState(state);
        if (!patch) return;
        if (typeof patch.q === 'string') next.q = patch.q;
        if (patch.facets) Object.keys(patch.facets).forEach((k) => { next.facets[k] = asList(patch.facets[k]); });
        if (patch.nums) Object.keys(patch.nums).forEach((k) => { next.nums[k] = patch.nums[k] === undefined ? '' : String(patch.nums[k]); });
        state = next;
        commit();
      },
      toggle(key, value, on) {
        const cur = (state.facets[key] || []).map(String);
        const v = String(value);
        const want = on === undefined ? !cur.includes(v) : !!on;
        state.facets[key] = want ? [...new Set([...cur, v])] : cur.filter((x) => x !== v);
        commit();
      },
      // อ่าน query string ครั้งแรกตอนโหลดหน้า (รวมลิงก์เก่า ?type= / ?brand= / ?cat=)
      readUrl(search) {
        const s = typeof search === 'string' ? search : (window.location ? window.location.search : '');
        spec = specFn();
        state = fromQuery(s, spec, emptyState(spec));
        applyLegacyParams(s, state, spec);
        // URL ไม่พาตัวกรองกลับมา + หน้านี้เป็น "รีโหลด" (ไม่ใช่เปิดลิงก์ใหม่)
        //   -> คืนของที่ติ๊กไว้จาก sessionStorage
        // เหตุผล: ปุ่มสลับภาษา TH/EN รีโหลดหน้า ผู้ใช้รายงานว่าติ๊กไว้แล้วหายหมด
        if (isEmpty(state) && isReload()) {
          const saved = loadSavedState();
          if (saved) {
            const merged = emptyState(spec);
            merged.q = String(saved.q || '');
            spec.forEach((f) => {
              if (f.type === 'number') merged.nums[f.key] = String((saved.nums || {})[f.key] || '');
              else merged.facets[f.key] = asList((saved.facets || {})[f.key]);
            });
            state = merged;
          }
        }
        render();
        syncUrl();
        saveState();
        return cloneState(state);
      },
      activeCount: () => activeCount(state),
      isEmpty: () => isEmpty(state),
      // ปุ่มเปิด/ซ่อนแผงกรองบนมือถือ + ตัวเลขบอกจำนวนตัวกรองที่ติ๊กค้างไว้
      // เก็บไว้ที่นี่เพราะทุกหน้าต้องใช้เหมือนกันเป๊ะ — เดิมแต่ละหน้าคัดลอกไปเขียนเอง
      // แล้วป้ายดันไปผ่านพจนานุกรม i18n ซึ่งแปล "เปิดค้นหา / กรอง (2)" ไม่ได้เลย
      bindMobileToggle(button, panelEl) {
        if (!button || !panelEl) return null;
        const setLabel = (open) => {
          const n = activeCount(state);
          button.textContent = `${open ? T().hideFilters : T().openFilters}${n ? ` (${n})` : ''}`;
        };
        if (!button.__facetBound) {
          button.__facetBound = true;
          button.addEventListener('click', () => setLabel(!panelEl.classList.toggle('is-open')));
          // ป้ายตัวกรองเปลี่ยน -> ตัวเลขบนปุ่มต้องตาม (มือถือไม่เปิดแผงก็ไม่รู้ตัวว่ากรองอยู่)
          if (typeof window !== 'undefined') {
            window.addEventListener('facet:changed', () => setLabel(panelEl.classList.contains('is-open')));
          }
        }
        setLabel(panelEl.classList.contains('is-open'));
        button.__setLabel = setLabel;
        return setLabel;
      },
      toQuery: () => toQuery(state, spec),
      _internals: { esc, asList, emptyState, cloneState, toQuery, fromQuery, applyLegacyParams,
        countOptions, facetHtml, pillsHtml, activeCount, LEGACY_TYPE_TO_CATEGORY },
    };
    return api;
  }

  return { create, esc, asList, emptyState, toQuery, fromQuery, applyLegacyParams,
    pickLabel, isEn, LEGACY_TYPE_TO_CATEGORY,
    // ส่งออกไว้ให้ชุดตรวจจำลอง sessionStorage/การรีโหลดได้ (หน้าเว็บไม่ได้เรียกใช้)
    // ตั้งชื่อคนละตัวกับ _internals ของ instance เพื่อไม่ให้สับสนกัน
    _store: { storeGet, storeSet, isReload } };
})();
