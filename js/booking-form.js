// js/booking-form.js
// ---------------------------------------------------------------------------
// ฟอร์มสร้างใบจองจริง — บันทึกลงตาราง bookings / booking_items ผ่าน
// public.create_booking() (RPC ฝั่ง Supabase)
//
// กฎที่ฟอร์มนี้บังคับ (ตรงกับ trigger ฝั่ง SQL ทุกข้อ — บังคับสองชั้น ไม่ใช่
// เพื่อแทนกัน แต่เพื่อให้ผู้ใช้เห็นเหตุผลก่อนกดบันทึก):
//   * ต้อง sign in และมีแถวในตาราง members
//   * ต้องระบุชื่องาน
//   * ต้องมีอย่างน้อย 1 รายการ และแต่ละรายการ ≥ 1 ชิ้น
//   * จองเกินจำนวนที่มีไม่ได้ — เพดานคือ "เหลือวันนั้น" จากฐานข้อมูล
//   * ของที่ยังไม่ระบุจำนวน (stock = null) จองไม่ได้เลย (ต่างจาก "หมด")
//   * crew จองย้อนหลังไม่ได้ (admin เท่านั้น)
//   * crew จองในชื่อตัวเองเท่านั้น — ฟอร์มไม่เปิดให้เลือกผู้จอง
//
// ฟอร์มนี้ "ไม่เขียน" stock / stock_count เด็ดขาด — ยอดคงเหลือคำนวณจากใบจองเสมอ
// ---------------------------------------------------------------------------

const BookingForm = (() => {
  const MAX_QTY_PER_LINE = 999;

  let overlayEl = null;
  let st = null;          // สถานะของฟอร์มที่เปิดอยู่
  let resolveClosed = null;
  let closedPromise = null;
  const uiHistoryLayers = [];
  let suppressUiPopstate = 0;
  let uiToken = 0;

  function pushUiHistory(layer) {
    try {
      if (!window.history || typeof window.history.pushState !== 'function') return;
      window.history.pushState({ ...(window.history.state || {}), __bookingUi: layer, __bookingUiToken: ++uiToken }, '');
      uiHistoryLayers.push(layer);
    } catch (e) { /* history API can be unavailable in embedded previews */ }
  }

  function removeUiHistory(layer, fromPopstate = false) {
    const index = uiHistoryLayers.lastIndexOf(layer);
    if (index < 0) return;
    uiHistoryLayers.splice(index, 1);
    if (!fromPopstate) {
      suppressUiPopstate++;
      try { window.history.back(); } catch (e) { suppressUiPopstate--; }
    }
  }

  function clearUiHistory(fromPopstate = false) {
    const count = uiHistoryLayers.length;
    uiHistoryLayers.length = 0;
    if (!count || fromPopstate) return;
    suppressUiPopstate++;
    try { window.history.go(-count); } catch (e) { suppressUiPopstate--; }
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('popstate', () => {
      if (suppressUiPopstate) { suppressUiPopstate--; return; }
      const layer = uiHistoryLayers.pop();
      if (!layer || !st) return;
      if (layer === 'filters' && st.mobileFiltersOpen) st.mobileFiltersOpen = false;
      else if (layer === 'catalogue' && st.pickerOpen) st.pickerOpen = false;
      else if (layer === 'form') { close({ saved: false }, true); return; }
      render();
    });
  }

  // ---- ตัวช่วยเล็ก ๆ -------------------------------------------------------
  function esc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function num(v, fallback) {
    const n = Number(v);
    return Number.isFinite(n) ? n : (fallback === undefined ? 0 : fallback);
  }

  function shiftISO(iso, days) {
    const p = String(iso || '').split('-').map(Number);
    if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return iso;
    const ms = Date.UTC(p[0], p[1] - 1, p[2]) + days * 86400000;
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }

  // true เมื่อ admin เปิด booking.html?as=member เพื่อดูหน้าจองแบบที่สมาชิกเห็น
  function memberView() {
    try { return !!(typeof window !== 'undefined' && window.BookingMemberView); } catch (e) { return false; }
  }

  const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
    'กรกฎาคม', 'สิงหาคม', ' กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

  function thDateLong(iso) {
    const p = String(iso || '').split('-').map(Number);
    if (p.length !== 3 || p.some((n) => !Number.isFinite(n))) return iso || '';
    // โหมดอังกฤษต้องได้ "Thu 13 November 2026" (ค.ศ.) ไม่ใช่ พ.ศ.
    const I = (typeof window !== 'undefined' && window.I18N) || null;
    if (I) return I.formatDate(iso, 'long');
    return `${p[2]} ${THAI_MONTHS[p[1] - 1]} ${p[0] + 543}`;
  }

  function key(type, id) { return `${type}:${id}`; }

  function auth() { return typeof window !== 'undefined' ? window.AdminAuth : null; }
  function live() { return typeof window !== 'undefined' ? window.BookingLiveProvider : null; }

  function currentPerson() {
    const A = auth();
    if (!A) return null;
    let member = null;
    try { member = typeof A.getMember === 'function' ? A.getMember() : null; } catch (e) { member = null; }
    let role = '';
    try { role = typeof A.getRole === 'function' ? String(A.getRole() || '') : ''; } catch (e) { role = ''; }
    return {
      loggedIn: (() => { try { return !!A.isLoggedIn(); } catch (e) { return false; } })(),
      role,
      // โหมด "ดูแบบสมาชิก" (booking.html?as=member): admin ขอดูหน้าจองอย่างที่ crew เห็น
      // จึงต้องตัดสิทธิ์จองย้อนหลังออกด้วย ไม่งั้นจะไม่ใช่สิ่งที่สมาชิกเจอจริง
      isAdmin: role === 'admin' && !memberView(),
      id: member && member.id ? String(member.id) : '',
      name: (member && (member.full_name || member.fullName)) || (A.getMemberName ? A.getMemberName() : '') || '',
      code: (member && member.code) || (A.getMemberCode ? A.getMemberCode() : '') || '',
      hue: member && member.color_hue !== null && member.color_hue !== undefined ? num(member.color_hue, null) : null,
    };
  }

  // ---- สถานะของใบจองที่กำลังกรอก -------------------------------------------
  function newState(opts) {
    const o = opts || {};
    const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
    const date = validDate(o.date) ? String(o.date) : '';
    const editDates = [...new Set((Array.isArray(o.editDates) ? o.editDates : [])
      .filter(validDate).map(String))].sort();
    const initialDates = o.editBookingId && editDates.length ? editDates : (date ? [date] : []);
    return {
      date,
      dates: initialDates,
      draftDates: [...initialDates],
      calendarMonth: /^\d{4}-\d{2}-\d{2}$/.test(String(o.date || '')) ? `${String(o.date).slice(0, 7)}-01` : '',
      calendarOpen: false,
      editBookingId: o.editBookingId ? String(o.editBookingId) : '',
      jobName: String(o.jobName || ''),
      clientName: String(o.clientName || ''),
      jobLocation: String(o.jobLocation || ''),
      note: String(o.note || ''),
      lines: new Map(),        // "fixture:12" -> {itemType,itemId,itemName,quantity,note}
      originalItems: new Map(), // ค่ารองรับการแก้ใบจองรุ่นเดิม
      originalItemsByDate: new Map((Array.isArray(o.originalItemsByDate) ? o.originalItemsByDate : [])
        .filter((row) => validDate(row.date))
        .map((row) => [String(row.date), new Map((row.items || []).map((item) => [
          key(item.itemType === 'accessory' ? 'accessory' : 'fixture', Number(item.itemId)),
          Math.max(num(item.quantity, 0), 0),
        ]))])),
      catalogue: [],           // ทั้งคลัง
      byKey: new Map(),
      avail: new Map(),        // "fixture:12" -> minimum stock across selected dates
      dailyAvailability: new Map(), // ISO date -> Map(item key -> availability row)
      availOk: false,
      availError: null,
      loading: false,
      saving: false,
      message: null,           // {kind:'error'|'ok'|'info', text}
      query: '',
      pickerOpen: false,
      selectedPickerGroups: new Set(),
      selectedPickerBrands: new Set(),
      mobileFiltersOpen: false,
      mobileFilterFabPosition: null,
      tab: 'fixture',
      savedBookingId: null,
      // ปฏิทินที่เรียกฟอร์มมาอาจกำลังแสดงข้อมูลตัวอย่างอยู่ — ต้องบอกให้ชัด
      // ว่าใบจองนี้จะลงฐานข้อมูลจริง ไม่ใช่ลงข้อมูลตัวอย่าง
      demoContext: !!o.demoContext,
      onSaved: typeof o.onSaved === 'function' ? o.onSaved : null,
      onClose: typeof o.onClose === 'function' ? o.onClose : null,
    };
  }

  // ---- โหลดข้อมูลที่ต้องใช้ -------------------------------------------------
  async function loadAll() {
    const P = live();
    st.loading = true;
    render();

    if (!P) {
      st.loading = false;
      st.message = { kind: 'error', text: 'ยังโหลด js/booking-live.js ไม่ได้ — ฟอร์มจองใช้งานไม่ได้' };
      render();
      return;
    }

    try {
      const g = ig();
      // ช่องแรกคือหมวด (ไม่ต้องใช้ค่า จึงเว้นชื่อไว้) — โหลดคู่ไปกับคลังเพื่อให้
      // แท็บขึ้นเป็นหมวดที่ admin ตั้งไว้ทันที ไม่ใช่ค่าตั้งต้นแล้วค่อยกระโดดเปลี่ยน
      // item-groups.js.ready() ไม่ reject เด็ดขาด จึงไม่มีทางทำให้ฟอร์มเปิดไม่ขึ้น
      const [, catalogue, today] = await Promise.all([
        g ? g.ready() : Promise.resolve(null),
        P.catalogue(true),
        P.bizToday ? P.bizToday() : Promise.resolve(st.date),
      ]);

      st.catalogue = Array.isArray(catalogue) ? catalogue : [];
      // The stock view intentionally contains no presentation fields. Enrich cards from the
      // public catalog tables when available; availability remains sourced from the view/RPC.
      if (window.sb && typeof window.sb.from === 'function') {
        const enrich = async (table, type, fields, idField) => {
          try {
            const { data, error } = await window.sb.from(table).select(fields);
            if (error) return;
            const byId = new Map((data || []).map((row) => [String(row.id), row]));
            st.catalogue.filter((item) => item.itemType === type).forEach((item) => {
              const row = byId.get(String(item.itemId));
              if (row) {
                item.brand = row.brand || row.name || '';
                item.image = row.image || '';
                item.model = row.model || row.name || item.itemName;
              }
            });
          } catch (e) { /* presentation enrichment is optional */ }
        };
        await Promise.all([
          enrich('fixtures', 'fixture', 'id,brand,model,image'),
          enrich('accessories', 'accessory', 'id,name,image'),
        ]);
      }
      if (!st.selectedPickerGroups.size) {
        st.tab = resolveTab();
        if (st.tab) st.selectedPickerGroups.add(st.tab);
      }
      st.byKey = new Map(st.catalogue.map((c) => [key(c.itemType, c.itemId), c]));
      st.today = /^\d{4}-\d{2}-\d{2}$/.test(String(today || '')) ? String(today) : '';
      if (!st.date) st.date = st.today || '';
      if (!st.dates.length && st.date) st.dates = [st.date];
      if (st.today && st.dates.some((d) => d < st.today)) {
        st.dates = st.dates.filter((d) => d >= st.today);
        if (!st.dates.length && st.today) st.dates = [st.today];
        st.date = st.dates[0];
        st.message = { kind: 'error', text: `จองย้อนหลังไม่ได้ — วันนี้คือ ${thDateLong(st.today)}` };
      }
      if (!st.draftDates.length) st.draftDates = [...st.dates];
      if (!st.calendarMonth && (st.date || st.today)) st.calendarMonth = `${(st.date || st.today).slice(0, 7)}-01`;

      // เติม "ชื่อจริง" ให้รายการที่ติดมากับลิงก์จากหน้าอื่น
      // (กด จอง บนการ์ด = booking.html?book=fixture-12 · กด จองชุดนี้ ใน Set Builder)
      // ตอนนั้นยังไม่ได้โหลดคลัง จึงรู้แค่ชนิดกับ id และต้องใส่ชื่อชั่วคราวเป็น
      // "fixture id 12" ไว้ก่อน — พอโหลดคลังเสร็จแล้วต้องเติมชื่อจริงให้ทันที
      // ไม่งั้นใบจองจะโชว์เป็น id และชื่อที่ส่งเข้า create_booking() ก็เป็น id ไปด้วย
      // (ฝั่ง SQL เอา item_name ไปใช้ในข้อความ error เช่น "จองเกินจำนวนที่มี — fixture id 12 …"
      //  ผู้ใช้จึงเจอ id แทนชื่อทั้งบนจอและในข้อความปฏิเสธ)
      st.lines.forEach((line) => {
        const c = st.byKey.get(key(line.itemType, line.itemId));
        if (c && c.itemName) line.itemName = c.itemName;
      });

      // รายการที่ถูกส่งมาจากหน้าอื่น (เช่นกด "จอง" ที่การ์ดอุปกรณ์) ต้องมีอยู่จริงในคลัง
      // ถ้าไม่มี (ของถูกลบ/ซ่อน) จะไม่เดา — แจ้งตรง ๆ ให้ผู้ใช้เลือกใหม่
      const unknown = [...st.lines.values()].filter((l) => !st.byKey.has(key(l.itemType, l.itemId)));
      if (unknown.length) {
        st.message = {
          kind: 'info',
          text: `มี ${unknown.length} รายการที่ไม่พบในคลังตอนนี้ (${unknown.map((u) => `${u.itemType} id ${u.itemId}`).join(', ')}) — ถูกลบออกจากระบบแล้ว จึงนำออกจากใบจอง`,
        };
        unknown.forEach((u) => st.lines.delete(key(u.itemType, u.itemId)));
      }

      await loadAvailability();
    } catch (err) {
      st.message = {
        kind: 'error',
        text: String((err && err.message) || err || 'โหลดข้อมูลคลังไม่สำเร็จ'),
      };
    } finally {
      st.loading = false;
      render();
    }
  }

  async function loadAvailability() {
    const P = live();
    const dates = [...new Set((st.dates && st.dates.length ? st.dates : [st.date]).filter(Boolean))].sort();
    if (!P || !dates.length) { st.availOk = false; return; }
    const results = await Promise.all(dates.map((d) => P.availabilityForDay(d)));
    const failed = results.find((r) => !r || !r.ok);
    if (failed) {
      st.availOk = false;
      st.avail = new Map();
      st.availError = (failed && failed.error && failed.error.short) || 'ตรวจยอดคงเหลือของวันที่เลือกไม่ได้';
      return;
    }
    const perDay = results.map((r) => new Map((r.rows || []).map((row) => [key(row.itemType, row.itemId), row])));
    st.dailyAvailability = new Map(dates.map((date, index) => [date, perDay[index]]));
    const merged = new Map();
    perDay[0].forEach((first, k) => {
      const rows = perDay.map((m) => m.get(k)).filter(Boolean);
      if (!rows.length) return;
      const unknown = rows.some((r) => r.stockUnknown || r.available === null || r.available === undefined);
      merged.set(k, { ...first, available: unknown ? null : Math.min(...rows.map((r) => num(r.available, 0))),
        stockUnknown: unknown, booked: Math.max(...rows.map((r) => num(r.booked, 0))) });
    });
    st.avail = merged;
    st.availOk = true;
    st.availError = null;
    // จำนวนเดียวกันต้องผ่านทุกวันที่เลือก จึงใช้ยอดเหลือน้อยที่สุดจากวันเหล่านั้น
    st.lines.forEach((line, k) => {
      // Editing a saved series must keep its items visible while dates are adjusted;
      // the per-day shortage warning and validate() report any new date without stock.
      if (st.editBookingId) return;
      const max = maxQtyFor(line.itemType, line.itemId);
      if (max !== null && line.quantity > max) line.quantity = Math.max(max, 0);
      if (line.quantity < 1) st.lines.delete(k);
    });
  }

  // ---- แกนบริสุทธิ์ (ไม่แตะ state) — ชุดตรวจเรียกตรงได้ -----------------------
  // เพดานที่จองได้ของหนึ่งรายการ
  //   null = ยังไม่ระบุจำนวนในสต็อก -> จองไม่ได้เลย (ต่างจาก 0 = ถูกจองเต็ม)
  //   เลข  = จำนวนที่จองได้สูงสุด
  function maxQty(stock, availRow, hasAvail) {
    if (hasAvail && availRow) {
      if (availRow.stockUnknown || availRow.available === null || availRow.available === undefined) return null;
      return Math.min(Math.max(num(availRow.available, 0), 0), MAX_QTY_PER_LINE);
    }
    // ยังอ่านยอดรายวันไม่ได้ -> ถอยไปใช้จำนวนสต็อกทั้งคลัง (ฝั่ง server ยังตรวจซ้ำอยู่ดี)
    if (stock === null || stock === undefined) return null;
    return Math.min(Math.max(num(stock, 0), 0), MAX_QTY_PER_LINE);
  }

  function stockText(stock, availRow) {
    if (stock === null || stock === undefined) {
      return { cls: 'is-unknown', text: 'ยังไม่ระบุจำนวน — จองไม่ได้' };
    }
    if (availRow) {
      const booked = num(availRow.booked, 0);
      const avail = num(availRow.available, 0);
      return {
        cls: avail <= 0 ? 'is-out' : (avail <= 2 ? 'is-tight' : 'is-ok'),
        text: booked > 0 ? `มี ${stock} · ติดจอง ${booked} · เหลือ ${avail}` : `มี ${stock} · เหลือ ${avail}`,
      };
    }
    return { cls: 'is-ok', text: `มี ${stock}` };
  }

  // จำนวนที่รับได้จริงหลังผู้ใช้พิมพ์/กดปุ่ม — เกินเพดานเมื่อไรตีกลับที่เพดาน
  function clampQty(qty, max) {
    const n = num(qty, 0);
    if (n < 1) return 0;                 // 0 = เอาออกจากใบจอง
    if (max === null) return 0;          // ของไม่ระบุจำนวน -> มีไว้ในใบจองไม่ได้เลย
    return Math.min(n, max, MAX_QTY_PER_LINE);
  }

  // ---- ตัวห่อที่อ่านจาก state ของฟอร์มที่เปิดอยู่ ------------------------------
  function originalQtyForDate(date, itemKey) {
    const byItem = st.originalItemsByDate?.get(date);
    if (byItem?.has(itemKey)) return num(byItem.get(itemKey), 0);
    // Backward-compatible fallback for callers that open an edit without group metadata.
    return date === st.date ? num(st.originalItems.get(itemKey), 0) : 0;
  }

  function maxQtyFor(itemType, itemId) {
    const k = key(itemType, itemId);
    const a = st.avail.get(k);
    const c = st.byKey.get(k);
    const max = maxQty(c ? c.stock : null, st.availOk ? a : null, st.availOk);
    if (max === null || !st.editBookingId || !st.availOk || !st.dailyAvailability.size) return max;
    const dates = [...new Set(st.dates || [])].filter(Boolean);
    if (!dates.length) return Math.min(max + num(st.originalItems.get(k), 0), MAX_QTY_PER_LINE);
    const limits = dates.map((date) => {
      const row = st.dailyAvailability.get(date)?.get(k);
      if (!row || row.stockUnknown || row.available === null || row.available === undefined) return null;
      return num(row.available, 0) + originalQtyForDate(date, k);
    });
    if (limits.some((limit) => limit === null)) return null;
    return Math.min(...limits, MAX_QTY_PER_LINE);
  }

  function stockLabelFor(itemType, itemId) {
    const k = key(itemType, itemId);
    const a = st.availOk ? st.avail.get(k) : null;
    const c = st.byKey.get(k);
    return stockText(a ? a.stock : (c ? c.stock : null), a);
  }

  // ---- เพิ่ม/แก้รายการ -------------------------------------------------------
  function addLine(itemType, itemId, qty) {
    const k = key(itemType, itemId);
    const c = st.byKey.get(k);
    if (!c) {
      st.message = { kind: 'error', text: `ไม่พบ ${itemType} id ${itemId} ในคลัง — เลือกรายการจากรายชื่อด้านล่าง` };
      render();
      return false;
    }
    const max = maxQtyFor(itemType, itemId);
    if (max === null) {
      st.message = { kind: 'error', text: `${c.itemName} ยังไม่ระบุจำนวนในสต็อก จึงจองไม่ได้ — ให้ admin เติมจำนวนก่อน` };
      render();
      return false;
    }
    if (max <= 0) {
      st.message = { kind: 'error', text: `${c.itemName} ถูกจองเต็มจำนวนแล้วในวันที่ ${thDateLong(st.date)}` };
      render();
      return false;
    }
    const existing = st.lines.get(k);
    const want = num(qty, 1);
    const next = Math.min(Math.max(existing ? existing.quantity + want : want, 1), max);
    if (existing && existing.quantity >= max) {
      st.message = { kind: 'info', text: `${c.itemName} จองได้สูงสุด ${max} ชิ้นในวันที่ ${thDateLong(st.date)} แล้ว` };
      render();
      return false;
    }
    st.lines.set(k, {
      itemType: c.itemType,
      itemId: c.itemId,
      itemName: c.itemName,
      quantity: next,
      note: existing ? existing.note : '',
    });
    st.message = null;
    render();
    return true;
  }

  function setQty(itemType, itemId, qty) {
    const k = key(itemType, itemId);
    const line = st.lines.get(k);
    if (!line) return;
    const next = clampQty(qty, maxQtyFor(itemType, itemId));
    if (next < 1) st.lines.delete(k);
    else line.quantity = next;
    st.message = null;
    render();
  }

  function removeLine(itemType, itemId) {
    st.lines.delete(key(itemType, itemId));
    st.message = null;
    render();
  }

  // ---- บันทึก ---------------------------------------------------------------
  function validate() {
    const person = currentPerson();
    if (!person || !person.loggedIn) return 'ต้องเข้าสู่ระบบก่อนจองอุปกรณ์';
    if (!person.id) return 'ไม่พบบัญชีของคุณในตาราง members — ให้ admin เพิ่มรายชื่อก่อน';
    const dates = [...new Set((st.dates || []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
    if (!dates.length) return 'ต้องเลือกวันที่จอง';
    if (st.today && dates.some((d) => d < st.today)) {
      return `จองย้อนหลังไม่ได้ — วันนี้คือ ${thDateLong(st.today)}`;
    }
    if (dates.length > 45) return 'เลือกวันได้ไม่เกิน 45 วันต่อใบงาน';
    if (!st.jobName.trim()) return 'ต้องระบุชื่องาน';
    if (st.lines.size === 0) return 'ต้องเลือกอุปกรณ์อย่างน้อย 1 รายการ';

    const problems = [];
    st.lines.forEach((line) => {
      const max = maxQtyFor(line.itemType, line.itemId);
      if (max === null) problems.push(`${line.itemName} ยังไม่ระบุจำนวนในสต็อก จึงจองไม่ได้`);
      else if (line.quantity > max) problems.push(`${line.itemName} เหลือ ${max} ชิ้นในวันที่ ${thDateLong(st.date)} แต่ระบุมา ${line.quantity} ชิ้น`);
      else if (line.quantity < 1) problems.push(`${line.itemName} ต้องจองอย่างน้อย 1 ชิ้น`);
    });
    if (problems.length) return problems.join(' · ');
    return null;
  }

  async function submit() {
    if (st.saving) return;
    const problem = validate();
    if (problem) { st.message = { kind: 'error', text: problem }; render(); return; }

    const sb = typeof window !== 'undefined' ? window.sb : null;
    if (!sb || typeof sb.rpc !== 'function') {
      st.message = { kind: 'error', text: 'ยังเชื่อมต่อ Supabase ไม่ได้ — บันทึกใบจองไม่ได้' };
      render();
      return;
    }

    st.saving = true;
    st.message = { kind: 'info', text: 'กำลังบันทึกใบจอง…' };
    render();

    const payload = [...st.lines.values()].map((l) => ({
      item_type: l.itemType,
      item_id: l.itemId,
      item_name: l.itemName,     // ฝั่ง SQL ใช้ชื่อนี้ในข้อความ error เท่านั้น ไม่บันทึกทับคลัง
      quantity: l.quantity,
      note: l.note || '',
    }));

    try {
      if (st.editBookingId) {
        const bookingDates = [...new Set(st.dates || [st.date])].sort();
        const { data, error } = await sb.rpc('edit_booking_series', {
          p_booking_id: st.editBookingId,
          p_booking_dates: bookingDates,
          p_job_name: st.jobName.trim(),
          p_client_name: st.clientName.trim() || null,
          p_job_location: st.jobLocation.trim() || null,
          p_note: st.note.trim() || null,
          p_items: payload,
        });
        if (error) throw error;
        st.savedBookingId = String(data || st.editBookingId);
        st.saving = false;
        st.message = { kind: 'ok', text: 'บันทึกการแก้ไขแล้ว' };
        render();
        try { if (live()?.resetCache) live().resetCache(); } catch (_) {}
        try { window.BookingCalendar?.refresh?.(); } catch (_) {}
        try { window.BookingStore?.load?.({ force: true }); } catch (_) {}
        if (st.onSaved) { try { st.onSaved({ id: st.editBookingId, edited: true }); } catch (_) {} }
        return;
      }
      const bookingDates = [...new Set(st.dates || [st.date])].sort();
      const { data, error } = bookingDates.length > 1
        ? await sb.rpc('create_booking_series', {
          p_job_name: st.jobName.trim(),
          p_job_location: st.jobLocation.trim() || null,
          p_booking_dates: bookingDates,
          p_note: st.note.trim() || null,
          p_items: payload,
        })
        : await sb.rpc('create_booking', {
          p_job_name: st.jobName.trim(),
          p_job_location: st.jobLocation.trim() || null,
          p_booking_date: bookingDates[0],
          p_note: st.note.trim() || null,
          p_items: payload,
        });

      if (error) throw error;
      if (st.clientName.trim()) {
        const targetColumn = bookingDates.length > 1 ? 'group_ref' : 'id';
        const { error: clientError } = await sb.from('bookings')
          .update({ client_name: st.clientName.trim() })
          .eq(targetColumn, String(data));
        if (clientError) throw clientError;
      }

      st.savedBookingId = data ? String(data) : '';
      st.saving = false;
      st.message = {
        kind: 'ok',
        text: `บันทึกใบจองแล้ว — ${bookingDates.map(thDateLong).join(', ')} · ${st.lines.size} รายการ · ${[...st.lines.values()].reduce((s, l) => s + l.quantity, 0)} ชิ้นต่อวันที่เลือก`,
      };
      render();

      // ล้างแคชทุกชั้น แล้วให้ปฏิทินดึงใหม่ — ไม่งั้นยอดเดิมจะค้างอยู่บนจอ
      try { if (live() && live().resetCache) live().resetCache(); } catch (e) { /* ไม่เป็นไร */ }
      try {
        if (window.BookingStore && window.BookingStore.load) window.BookingStore.load({ force: true });
      } catch (e) { /* ไม่เป็นไร */ }

      if (st.onSaved) {
        try { st.onSaved({ id: st.savedBookingId, date: st.date, lines: [...st.lines.values()] }); } catch (e) { /* ไม่เป็นไร */ }
      }
      setTimeout(() => { close({ saved: true }); }, 1400);
    } catch (err) {
      st.saving = false;
      // ข้อความ error จาก trigger ฝั่ง SQL เป็นภาษาไทยที่อธิบายเหตุผลอยู่แล้ว — โชว์ตามนั้น
      const raw = String((err && (err.message || err.msg)) || err || 'ไม่ทราบสาเหตุ');
      st.message = {
        kind: 'error',
        text: /permission denied|42501/i.test(raw)
          ? 'บัญชีนี้ไม่มีสิทธิ์สร้างใบจอง — ต้องเข้าสู่ระบบด้วยบัญชีทีมงาน (crew) หรือผู้ดูแลระบบ (admin) ที่มีอยู่ในตาราง members'
          : raw,
      };
      // ยอดอาจเปลี่ยนเพราะมีคนจองตัดหน้า → ดึงยอดคงเหลือใหม่ก่อนให้แก้
      await loadAvailability();
      render();
    }
  }

  // ---- หมวดหมู่: ไฟ · อุปกรณ์ไฟ · กริป · ริก · กล้อง · อื่น ๆ --------------------
  //
  // หมวดมาจากตาราง public.item_categories ซึ่ง **admin เพิ่ม/แก้ชื่อ/ลบ/เลื่อนลำดับได้เอง**
  // จากฟอร์มแก้ไขบนการ์ด (ดู js/item-groups.js และ migration-2026-12-03g)
  //
  // ทำไมต้องมีหมวดแยก ทั้งที่ฐานข้อมูลรับ item_type ได้แค่ 'fixture' | 'accessory':
  //   ค่าสองค่านั้นหมายถึง "แถวมาจากตารางไหน" (fixtures / accessories) ไม่ใช่ "ของชนิดไหน"
  //   ขาตั้ง กริป ริก กล้อง จึงยังจองด้วย item_type เดิมของตารางที่มันอยู่
  //   → trigger / view / policy ที่คำนวณจำนวนคงเหลือไม่ต้องแก้เลยสักตัว
  //   หมวดบนจอมีไว้เพื่อ "ไม่ให้ของต่างชนิดไปปนกับรายการไฟ" เท่านั้น
  //
  // ถ้าหน้าไหนยังไม่ได้โหลด js/item-groups.js ก็ถอยกลับไปใช้ 2 กลุ่มเดิมตาม item_type
  // — ฟอร์มยังจองได้เสมอ ไม่มีวันพัง
  function ig() {
    return (typeof window !== 'undefined' && window.ItemGroups) || null;
  }

  function groupOfRow(row) {
    const g = ig();
    if (!g) return row && row.itemType === 'accessory' ? 'accessory' : 'fixture';
    return g.groupOfItem(row);
  }

  // ป้ายหมวด — แปลตามภาษาที่กำลังแสดงอยู่ตรง ๆ ไม่ผ่านพจนานุกรม i18n
  // เพราะ admin เพิ่มหมวดใหม่ได้เองตลอดเวลา พจนานุกรมในโค้ดตามไม่ทันอยู่แล้ว
  // (ชื่ออังกฤษมาจากคอลัมน์ label_en ที่ admin กรอก)
  function groupLabel(groupKey) {
    const g = ig();
    if (!g) return groupKey === 'accessory' ? 'อุปกรณ์เสริม' : 'อุปกรณ์';
    return g.label(groupKey);
  }

  // หมวดที่มีของอยู่จริง เรียงตามลำดับที่ admin ตั้งไว้ในตาราง item_categories
  // หมวดที่ไม่มีของสักชิ้นจะไม่ถูกส่งคืน → ไม่มีแท็บเปล่าให้กดแล้วเจอ "ไม่พบรายการ"
  function groupsInCatalogue() {
    const g = ig();
    if (g) return g.groupCatalogue(st.catalogue).map((x) => ({ key: x.key, count: x.count }));
    const counts = new Map();
    st.catalogue.forEach((c) => {
      const k = c.itemType === 'accessory' ? 'accessory' : 'fixture';
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    return ['fixture', 'accessory'].filter((k) => counts.has(k)).map((k) => ({ key: k, count: counts.get(k) }));
  }

  // แท็บที่เลือกค้างไว้อาจกลายเป็นหมวดที่ไม่มีของเลย (เช่นโหลดคลังใหม่แล้วแถวถูกซ่อน
  // หรือ admin ลบหมวดนั้นทิ้ง) ก็เลื่อนไปหมวดแรกที่มีของ — คลังว่างก็ค้างไว้ที่หมวดตั้งต้น
  function resolveTab() {
    const groups = groupsInCatalogue();
    if (!groups.length) return st.tab || 'fixture';
    if (groups.some((g) => g.key === st.tab)) return st.tab;
    return groups[0].key;
  }

  // ---- มุมมอง ---------------------------------------------------------------
  function filteredCatalogue() {
    const q = st.query.trim().toLowerCase();
    const tab = resolveTab();
    return st.catalogue.filter((c) => {
      if (st.selectedPickerGroups.size && !st.selectedPickerGroups.has(groupOfRow(c))) return false;
      if (st.selectedPickerBrands.size && !st.selectedPickerBrands.has(String(c.brand || '').trim())) return false;
      if (!q) return true;
      return [c.itemName, c.brand, c.model].some((value) => String(value || '').toLowerCase().includes(q));
    });
  }

  function personBlock() {
    const p = currentPerson();
    if (!p || !p.loggedIn) {
      return `<div class="bk-who bk-who-anon">
        <div>ต้อง <strong>เข้าสู่ระบบ</strong> ก่อนจองอุปกรณ์ — ใบจองจะผูกกับชื่อของคุณอัตโนมัติ</div>
        <a class="btn btn-sm btn-dark" href="admin.html">ไปที่หน้าเข้าสู่ระบบ</a>
      </div>`;
    }
    if (!p.role) {
      return `<div class="bk-who bk-who-anon">
        <div>ยังไม่ทราบสิทธิ์ของบัญชีนี้ — <strong>สร้างใบจองไม่ได้</strong> จนกว่าผู้ดูแลระบบ (admin) จะตั้งสิทธิ์ให้</div>
        <a class="btn btn-sm btn-dark" href="admin.html">ไปที่หน้าเข้าสู่ระบบ</a>
      </div>`;
    }
    if (!p.id) {
      return `<div class="bk-who bk-who-anon">
        <div><strong>ไม่พบบัญชีของคุณในตาราง members</strong> — ให้ผู้ดูแลระบบ (admin) เพิ่มรายชื่อก่อน จึงจะสร้างใบจองได้</div>
        <a class="btn btn-sm btn-dark" href="admin.html">กลับไปหน้าเข้าสู่ระบบ</a>
      </div>`;
    }
    const dot = p.hue !== null && p.hue !== undefined
      ? `<i class="bk-who-dot" style="background:hsl(${num(p.hue, 0)},62%,45%)"></i>` : '';
    return `<div class="bk-who">
      ${dot}<span class="bk-who-name">${esc(p.name || '(ไม่ระบุชื่อ)')}</span>
      <span class="bk-who-code">${esc(p.code)}</span>
      <span class="bk-who-role">${esc(p.role)}</span>
      <span class="bk-who-note">${memberView()
        ? 'โหมดดูแบบสมาชิก — กำลังเห็นสิ่งที่สิทธิ์ทีมงาน (crew) เห็น (จองย้อนหลังไม่ได้)'
        : 'ผู้จองคือคุณ — เปลี่ยนแทนคนอื่นไม่ได้'}</span>
    </div>`;
  }

  function cartHtml() {
    if (st.lines.size === 0) {
      return `<div class="bk-cart-empty">ยังไม่ได้เลือกอุปกรณ์ — กด <strong>+</strong> จากรายชื่อด้านล่างเพื่อเพิ่มลงใบจอง</div>`;
    }
    const rows = [...st.lines.values()].map((l) => {
      const max = maxQtyFor(l.itemType, l.itemId);
      const s = stockLabelFor(l.itemType, l.itemId);
      const atMax = max !== null && l.quantity >= max;
      // ป้ายบอกชนิดใช้ "กลุ่ม" ไม่ใช่ item_type — ขาตั้งไฟต้องขึ้นว่าขาตั้งไฟ
      // ไม่ใช่ขึ้นว่า "อุปกรณ์" ปนไปกับไฟ (หาแถวในคลังไม่เจอ ก็ใช้แถวในใบจองแทน)
      const typeLabel = groupLabel(groupOfRow(st.byKey.get(key(l.itemType, l.itemId)) || l));
      return `<tr data-bk-line="${esc(key(l.itemType, l.itemId))}">
        <td class="bk-cart-name">
          <span class="bk-cart-type" data-i18n-skip>${esc(typeLabel)}</span>
          ${esc(l.itemName)}
          <span class="bk-stock ${esc(s.cls)}">${esc(s.text)}</span>
        </td>
        <td class="bk-cart-qty">
          <button type="button" class="bk-step" data-bk="dec" data-type="${esc(l.itemType)}" data-id="${esc(l.itemId)}" aria-label="ลด">−</button>
          <input type="number" class="bk-qty" value="${esc(l.quantity)}" min="1" max="${max === null ? MAX_QTY_PER_LINE : esc(max)}"
                 data-bk="qty" data-type="${esc(l.itemType)}" data-id="${esc(l.itemId)}" aria-label="จำนวน">
          <button type="button" class="bk-step" data-bk="inc" data-type="${esc(l.itemType)}" data-id="${esc(l.itemId)}"
                  ${atMax ? 'disabled' : ''} aria-label="เพิ่ม">+</button>
        </td>
        <td class="bk-cart-sum">${esc(l.quantity)} ชิ้น</td>
        <td class="bk-cart-del">
          <button type="button" class="bk-del" data-bk="del" data-type="${esc(l.itemType)}" data-id="${esc(l.itemId)}" aria-label="นำออก">✕</button>
        </td>
      </tr>`;
    }).join('');

    const totalQty = [...st.lines.values()].reduce((s, l) => s + l.quantity, 0);
    return `<table class="bk-cart">
      <thead><tr><th>รายการ</th><th>จำนวน</th><th>รวม</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th colspan="2">${st.lines.size} รายการ</th><th colspan="2">${esc(totalQty)} ชิ้น</th></tr></tfoot>
    </table>`;
  }

  function pickerFacetHtml() {
    const groupCounts = new Map();
    const brandCounts = new Map();
    st.catalogue.forEach((item) => {
      const group = groupOfRow(item);
      groupCounts.set(group, (groupCounts.get(group) || 0) + 1);
      const brand = String(item.brand || '').trim();
      if (brand) brandCounts.set(brand, (brandCounts.get(brand) || 0) + 1);
    });
    const checkGroup = (kind, value, label, count, selected) => `<label class="bk-facet-option"><input type="checkbox" data-picker-facet="${kind}" data-value="${esc(value)}" ${selected ? 'checked' : ''}><span>${esc(label)}</span><small>${count}</small></label>`;
    return `<div class="bk-facet-groups">
      <fieldset class="bk-facet-set"><legend>${window.I18N ? window.I18N.translate('ประเภทอุปกรณ์') : 'ประเภทอุปกรณ์'}</legend>${[...groupCounts].map(([value, count]) => checkGroup('group', value, groupLabel(value), count, st.selectedPickerGroups.has(value))).join('')}</fieldset>
      <fieldset class="bk-facet-set"><legend>${window.I18N ? window.I18N.translate('แบรนด์') : 'แบรนด์'}</legend><div class="bk-facet-brands">${[...brandCounts].sort(([a], [b]) => a.localeCompare(b)).map(([value, count]) => checkGroup('brand', value, value, count, st.selectedPickerBrands.has(value))).join('')}</div></fieldset>
    </div>`;
  }

  function pickerHtml() {
    const groups = groupsInCatalogue();
    const tab = resolveTab();
    const list = filteredCatalogue();

    const rows = list.slice(0, 400).map((c) => {
      const max = maxQtyFor(c.itemType, c.itemId);
      const s = stockLabelFor(c.itemType, c.itemId);
      const line = st.lines.get(key(c.itemType, c.itemId));
      const blocked = max === null || max <= 0;
      const generatedImage = c.itemType === 'fixture'
        ? `images/NEW%20PRODUCT/Fixture/${encodeURIComponent(`${c.brand || ''} ${c.model || c.itemName}`.trim())}.jpg`
        : 'images/placeholder.svg';
      const rawImage = String(c.image || '').trim();
      const image = /^(https?:|\/\/|data:image\/)/i.test(rawImage)
        ? rawImage
        : (rawImage && !/^[a-z][a-z0-9+.-]*:/i.test(rawImage) ? rawImage.replace(/^\/+/, '') : generatedImage);
      const availableRaw = max === null ? 'ยังไม่ระบุจำนวน' : `จองได้ ${max} ชิ้น`;
      const availableText = window.I18N ? window.I18N.translate(availableRaw) : availableRaw;
      return `<div class="bk-pick-row bk-pick-card${line ? ' is-picked' : ''}${blocked ? ' is-blocked' : ''}">
        <img class="bk-pick-image" src="${esc(image)}" alt="" loading="lazy">
        <strong class="bk-pick-name" title="${esc(c.itemName)}">${esc(c.itemName)}</strong>
        ${line ? `<span class="bk-pick-in visually-hidden">ในใบจอง ${esc(line.quantity)}</span>` : ''}
        <span class="bk-stock ${esc(s.cls)}">${esc(availableText)}</span>
        <span class="visually-hidden bk-stock-detail">${esc(s.text)}</span>
        <label class="bk-pick-quantity"><span>จำนวน</span>
          <input type="number" class="form-control form-control-sm" min="1" max="${max === null ? 0 : esc(max)}" value="${line ? esc(line.quantity) : '1'}" data-bk-pick-qty="${esc(c.itemType)}:${esc(c.itemId)}" ${blocked ? 'disabled' : ''}>
        </label>
        <button type="button" class="bk-add" data-bk="add" data-type="${esc(c.itemType)}" data-id="${esc(c.itemId)}"
                ${blocked ? 'disabled' : ''} title="${blocked ? (max === null ? 'ยังไม่ระบุจำนวนในสต็อก — จองไม่ได้' : 'ถูกจองเต็มแล้ววันนี้') : 'เพิ่มจำนวนลงใบจอง'}">เพิ่ม</button>
      </div>`;
    }).join('');

    return `<div class="bk-catalogue-backdrop${st.pickerOpen ? '' : ' is-hidden'}" role="presentation">
      <section class="bk-catalogue-modal" role="dialog" aria-modal="true" aria-label="เลือกรายการอุปกรณ์">
        <header class="bk-catalogue-head"><h4>${window.I18N ? window.I18N.translate('เพิ่มอุปกรณ์ในใบจอง') : 'เพิ่มอุปกรณ์ในใบจอง'}</h4><button type="button" class="btn-close" data-bk="picker-close" aria-label="ปิด"></button></header>
        <div class="bk-mobile-filter-popup${st.mobileFiltersOpen ? ' is-open' : ''}" data-bk-filter-popup>
          <div class="bk-picker-bar">
            <div class="btn-group btn-group-sm bk-tab-group" role="group" aria-label="ประเภทของ">
              ${groups.map((g) => `<button type="button" class="btn btn-outline-dark${g.key === tab ? ' active' : ''}" data-bk="tab" data-tab="${esc(g.key)}" data-i18n-skip>${esc(groupLabel(g.key))} (${esc(g.count)})</button>`).join('')}
            </div>
            <input type="search" class="form-control form-control-sm bk-search" placeholder="${esc(window.I18N ? window.I18N.translate('ค้นหาชื่อหรือแบรนด์…') : 'ค้นหาชื่อหรือแบรนด์…')}" value="${esc(st.query)}" data-bk="search" aria-label="${esc(window.I18N ? window.I18N.translate('ค้นหาชื่อหรือแบรนด์') : 'ค้นหาชื่อหรือแบรนด์')}">
          </div>
          ${pickerFacetHtml()}
          <button type="button" class="btn btn-dark bk-mobile-filter-done" data-bk="mobile-filter-close">${window.I18N ? window.I18N.translate('แสดงผลลัพธ์') : 'แสดงผลลัพธ์'}</button>
        </div>
        <button type="button" class="bk-filter-fab" data-bk="mobile-filter-toggle" aria-label="${esc(window.I18N ? window.I18N.translate('เปิดค้นหาและตัวกรอง') : 'เปิดค้นหาและตัวกรอง')}" aria-expanded="${st.mobileFiltersOpen}" ${st.mobileFilterFabPosition ? `style="left:${Math.round(st.mobileFilterFabPosition.left)}px;top:${Math.round(st.mobileFilterFabPosition.top)}px;right:auto;bottom:auto"` : ''}>⚙</button>
        <div class="bk-pick-list" data-bk="list">
          ${st.catalogue.length === 0
            ? `<div class="bk-pick-empty">ยังโหลดรายการจากคลังไม่ได้ — ต้องเข้าสู่ระบบก่อน</div>`
            : (list.length === 0 ? `<div class="bk-pick-empty">ไม่พบรายการที่ตรงกับ "${esc(st.query)}"</div>` : rows)}
        </div>
      </section>
    </div>`;
  }

  function messageHtml() {
    if (!st.message) return '';
    const m = st.message;
    const cls = m.kind === 'ok' ? 'bk-msg-ok' : (m.kind === 'info' ? 'bk-msg-info' : 'bk-msg-err');
    return `<div class="bk-msg ${cls}" role="status">${esc(m.text)}</div>`;
  }

  function formatSelectedDates(dates) {
    const sorted = [...new Set(dates || [])].sort();
    const parts = [];
    let i = 0;
    while (i < sorted.length) {
      let j = i;
      while (j + 1 < sorted.length && Date.parse(`${sorted[j + 1]}T00:00:00Z`) - Date.parse(`${sorted[j]}T00:00:00Z`) === 86400000) j++;
      const d = (iso) => String(Number(iso.slice(8, 10)));
      const m = (iso) => String(Number(iso.slice(5, 7)));
      parts.push(j > i ? `${d(sorted[i])}${m(sorted[i]) === m(sorted[j]) ? '' : `/${m(sorted[i])}`}–${d(sorted[j])}/${m(sorted[j])}` : `${d(sorted[i])}/${m(sorted[i])}`);
      i = j + 1;
    }
    return parts.join(', ');
  }

  function shortageDetails() {
    const issues = [];
    if (!st.dailyAvailability) return issues;
    st.dailyAvailability.forEach((rows, date) => {
      st.lines.forEach((line) => {
        const row = rows.get(key(line.itemType, line.itemId));
        if (!row || row.stockUnknown || row.available === null || row.available === undefined) return;
        const availableIncludingOwnHold = num(row.available, 0)
          + (st.editBookingId ? originalQtyForDate(date, key(line.itemType, line.itemId)) : 0);
        const missing = line.quantity - availableIncludingOwnHold;
        if (missing > 0) {
          const item = st.byKey.get(key(line.itemType, line.itemId));
          issues.push({ date, name: (item && item.itemName) || line.itemName, missing });
        }
      });
    });
    return issues;
  }

  function unavailableDates() {
    return [...new Set(shortageDetails().map((issue) => issue.date))];
  }

  function shortageSummary() {
    const byItem = new Map();
    shortageDetails().forEach((issue) => {
      const k = issue.name;
      const current = byItem.get(k) || { name: issue.name, missing: 0, dates: [] };
      current.missing = Math.max(current.missing, issue.missing);
      current.dates.push(issue.date);
      byItem.set(k, current);
    });
    return [...byItem.values()];
  }

  function calendarPickerHtml(canEdit) {
    if (!st.calendarOpen) return '';
    const [year, month] = String(st.calendarMonth || st.date || st.today).slice(0, 7).split('-').map(Number);
    if (!year || !month) return '';
    const firstDay = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthLabel = window.I18N?.isEn?.()
      ? new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)))
      : `${THAI_MONTHS[month - 1]} ${year + 543}`;
    const weekdays = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
    const cells = [];
    for (let i = 0; i < firstDay; i++) cells.push('<span class="bk-date-empty" aria-hidden="true"></span>');
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const selected = st.draftDates.includes(iso);
      const originalDate = !!st.editBookingId && st.originalItemsByDate.has(iso);
      const conflict = unavailableDates().includes(iso);
      const disabled = !canEdit || (st.today && iso < st.today) || (selected && originalDate);
      cells.push(`<button type="button" class="bk-calendar-day${selected ? ' is-selected' : ''}${originalDate ? ' is-original' : ''}${conflict ? ' is-unavailable' : ''}" data-bk="calendar-day" data-date="${iso}"
        aria-pressed="${selected}" ${originalDate ? 'title="วันเดิมของใบงาน — เพิ่มวันได้โดยคงวันนี้ไว้"' : ''} ${disabled ? 'disabled' : ''}>${day}</button>`);
    }
    return `<div class="bk-calendar-popover" role="dialog" aria-label="เลือกวันที่จอง">
      <div class="bk-calendar-head">
        <button type="button" class="bk-calendar-nav" data-bk="calendar-prev" aria-label="เดือนก่อนหน้า">‹</button>
        <strong>${esc(monthLabel)}</strong>
        <button type="button" class="bk-calendar-nav" data-bk="calendar-next" aria-label="เดือนถัดไป">›</button>
      </div>
      <div class="bk-calendar-grid bk-calendar-weekdays">${weekdays.map((d) => `<span>${esc(window.I18N?.translate?.(d) || d)}</span>`).join('')}</div>
      <div class="bk-calendar-grid">${cells.join('')}</div>
      <div class="bk-calendar-footer">
        <span>${st.draftDates.length} วันที่เลือก</span>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-bk="calendar-cancel">ยกเลิก</button>
        <button type="button" class="btn btn-sm btn-dark" data-bk="calendar-confirm" ${st.draftDates.length ? '' : 'disabled'}>ยืนยันวันที่</button>
      </div>
    </div>`;
  }

  function shiftCalendarMonth(delta) {
    const [year, month] = String(st.calendarMonth || st.date || st.today).slice(0, 7).split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1 + delta, 1));
    st.calendarMonth = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`;
  }

  function availabilityWarningHtml() {
    const dates = unavailableDates();
    if (!dates.length) return '';
    const i18n = window.I18N;
    const prefix = i18n ? i18n.translate('อุปกรณ์ในใบจองมีจำนวนไม่พอในวันที่') : 'อุปกรณ์ในใบจองมีจำนวนไม่พอในวันที่';
    const suffix = i18n ? i18n.translate('วันที่ไม่พร้อมถูกทำเครื่องหมายสีแดงในปฏิทิน') : 'วันที่ไม่พร้อมถูกทำเครื่องหมายสีแดงในปฏิทิน';
    const items = shortageSummary().map((issue) => {
      const raw = `${issue.name} — ขาด ${issue.missing} ชิ้น (${[...new Set(issue.dates)].map(thDateLong).join(', ')})`;
      return `<li>${esc(i18n ? i18n.translate(raw) : raw)}</li>`;
    }).join('');
    return `<div class="bk-msg bk-msg-err" role="alert" data-i18n-skip><div>${esc(prefix)} ${dates.map(thDateLong).join(', ')} — ${esc(suffix)}</div><ul class="mb-0">${items}</ul></div>`;
  }

  function publishAvailabilityWarning() {
    const dates = unavailableDates();
    const i18n = window.I18N;
    const details = shortageSummary().map((issue) => {
      const raw = `${issue.name}: ขาด ${issue.missing} ชิ้น (${[...new Set(issue.dates)].map(thDateLong).join(', ')})`;
      return i18n ? i18n.translate(raw) : raw;
    }).join(' | ');
    const text = dates.length
      ? `${i18n ? i18n.translate('แจ้งเตือน: ใบจองมีอุปกรณ์ไม่พอในวันที่') : 'แจ้งเตือน: ใบจองมีอุปกรณ์ไม่พอในวันที่'} ${dates.map(thDateLong).join(', ')} — ${details}`
      : '';
    try { window.dispatchEvent(new CustomEvent('booking:availability-warning', { detail: { text } })); } catch (e) { /* optional page-level notice */ }
  }

  function bodyHtml() {
    const p = currentPerson();
    const canEdit = !!(p && p.loggedIn && p.id);
    const totalQty = [...st.lines.values()].reduce((s, l) => s + l.quantity, 0);

    if (st.loading) {
      return `<div class="bk-loading">กำลังโหลดรายการจากคลัง…</div>`;
    }

    return `${personBlock()}
      ${availabilityWarningHtml()}
      ${st.demoContext ? `<div class="bk-msg bk-msg-info">ℹ️ ปฏิทินข้างบนกำลังแสดง <strong>ข้อมูลตัวอย่าง</strong> — แต่ใบจองนี้และยอดคงเหลือในฟอร์มนี้มาจาก <strong>ฐานข้อมูลจริง</strong> (สลับปุ่มมุมขวาบนเป็น "ข้อมูลจริง" เพื่อเห็นยอดตรงกัน)</div>` : ''}
      ${!st.availOk && st.availError ? `<div class="bk-msg bk-msg-info">⚠️ ${esc(st.availError)} — ฟอร์มจะยึดจำนวนสต็อกทั้งคลังเป็นเพดานชั่วคราว และฐานข้อมูลจะตรวจซ้ำอีกครั้งตอนบันทึก</div>` : ''}
      <div class="bk-fields">
        <div class="bk-field bk-date-field">
          <span class="bk-label">วันที่ใช้งาน <em>(เลือกได้หลายวันในปฏิทินเดียว)</em></span>
          <button type="button" class="bk-date-select form-control form-control-sm" data-bk="calendar-open" ${canEdit ? '' : 'disabled'}>
            <span>${st.dates.length ? esc(formatSelectedDates(st.dates)) : 'เลือกวันที่จอง'}</span>
            <span class="bk-date-select-count">${st.dates.length} วัน</span>
          </button>
          ${calendarPickerHtml(canEdit)}
          <span class="bk-hint">${st.editBookingId ? 'วันเดิมของใบงานยังคงอยู่ — เลือกวันเพิ่มได้ แล้วกดยืนยันวันที่ครั้งเดียว' : 'เลือกวันติดกันหรือเว้นช่วงได้ เช่น 1, 2, 3, 7, 8, 10 แล้วกดยืนยันวันที่ครั้งเดียว'}</span>
        </div>
        <label class="bk-field">
          <span class="bk-label">ชื่องาน <em>(จำเป็น)</em></span>
          <input type="text" class="form-control form-control-sm" data-bk="job" value="${esc(st.jobName)}"
                 maxlength="160" placeholder="เช่น ถ่ายโฆษณา A — สตูดิโอ 2" ${canEdit ? '' : 'disabled'}>
        </label>
        <label class="bk-field${st.editBookingId ? ' bk-field-wide bk-client-edit' : ''}">
          <span class="bk-label">ชื่อลูกค้า${st.editBookingId ? ' <em>(แก้ไขได้ — ใช้แทนชื่อเดิมทั้งใบงาน)</em>' : ''}</span>
          <input type="text" class="form-control form-control-sm" data-bk="client" value="${esc(st.clientName)}"
                 maxlength="160" placeholder="เช่น บริษัท / ผู้ว่าจ้าง" ${canEdit ? '' : 'disabled'}>
          ${st.editBookingId ? '<span class="bk-hint">บันทึกแล้ว ชื่อลูกค้าจะเปลี่ยนทุกวันในใบงานเดียวกัน</span>' : ''}
        </label>
        <label class="bk-field">
          <span class="bk-label">สถานที่ / โลเคชัน</span>
          <input type="text" class="form-control form-control-sm" data-bk="loc" value="${esc(st.jobLocation)}"
                 maxlength="160" placeholder="เช่น กรุงเทพ / ต่างจังหวัด" ${canEdit ? '' : 'disabled'}>
        </label>
        <label class="bk-field bk-field-wide">
          <span class="bk-label">หมายเหตุ</span>
          <textarea class="form-control form-control-sm" data-bk="note" rows="2" maxlength="500"
                    placeholder="เช่น รับของวันก่อน 18:00" ${canEdit ? '' : 'disabled'}>${esc(st.note)}</textarea>
        </label>
      </div>

      <div class="bk-cols">
        <div class="bk-col-cart">
          <div class="bk-sec-title">รายการในใบจอง <span class="bk-badge">${st.lines.size} รายการ · ${esc(totalQty)} ชิ้น</span></div>
          ${cartHtml()}
        </div>
        <div class="bk-col-pick">
          <button type="button" class="btn btn-outline-dark" data-bk="picker-open">＋ ${window.I18N ? window.I18N.translate('เพิ่มอุปกรณ์') : 'เพิ่มอุปกรณ์'}</button>
          <span class="bk-badge">${window.I18N ? window.I18N.translate('ในคลัง') : 'ในคลัง'} ${st.catalogue.length} ${window.I18N ? window.I18N.translate('รายการ') : 'รายการ'}</span>
        </div>
      </div>

      ${pickerHtml()}
      ${messageHtml()}`;
  }

  function footHtml() {
    const p = currentPerson();
    const canEdit = !!(p && p.loggedIn && p.id);
    return `<div class="bk-foot">
      <span class="bk-foot-note">${canEdit
        ? (st.editBookingId ? 'แก้ไขรายการในชุดใบงานเดิม · เพิ่มวันได้โดยคงรายการและกลุ่มเดิม' : `บันทึกแล้วจะโผล่บนปฏิทิน ${st.dates.length} วันที่เลือกทันที`)
        : 'เข้าสู่ระบบก่อนจึงจะบันทึกได้'}</span>
      <button type="button" class="btn btn-sm btn-outline-dark" data-bk="close">ยกเลิก</button>
      <button type="button" class="btn btn-sm btn-dark" data-bk="submit"
              ${canEdit && !st.saving && !st.loading ? '' : 'disabled'}>
        ${st.saving ? 'กำลังบันทึก…' : (st.editBookingId ? 'บันทึกการแก้ไข' : 'บันทึกใบจอง')}
      </button>
    </div>`;
  }

  function render() {
    if (!overlayEl || !st) return;
    const body = overlayEl.querySelector('[data-bk-body]');
    const foot = overlayEl.querySelector('[data-bk-foot]');
    const title = overlayEl.querySelector('[data-bk-title]');
    if (title) title.textContent = st.editBookingId ? 'แก้ไขใบจองอุปกรณ์' : (st.savedBookingId ? 'บันทึกใบจองแล้ว' : 'สร้างใบจองอุปกรณ์');
    if (body) body.innerHTML = bodyHtml();
    if (foot) foot.innerHTML = footHtml();
    publishAvailabilityWarning();
  }

  // ---- ผูกเหตุการณ์ (delegate ทั้งแผง จึงไม่ต้องผูกใหม่ทุกครั้งที่ render) ----
  function bind() {
    overlayEl.addEventListener('error', (ev) => {
      const image = ev.target;
      if (image && image.matches && image.matches('.bk-pick-image') && !image.dataset.fallbackApplied) {
        image.dataset.fallbackApplied = '1';
        image.src = 'images/placeholder.svg';
      }
    }, true);

    overlayEl.addEventListener('change', (ev) => {
      const input = ev.target;
      if (!input || !input.matches || !input.matches('[data-picker-facet]')) return;
      const facet = input.getAttribute('data-picker-facet');
      const value = String(input.getAttribute('data-value') || '');
      const selected = facet === 'brand' ? st.selectedPickerBrands : st.selectedPickerGroups;
      if (input.checked) selected.add(value); else selected.delete(value);
      render();
    });

    let dragState = null;
    overlayEl.addEventListener('pointerdown', (ev) => {
      const fab = ev.target && ev.target.closest && ev.target.closest('.bk-filter-fab');
      if (!fab) return;
      dragState = { fab, pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY, rect: fab.getBoundingClientRect(), moved: false };
      try { fab.setPointerCapture(ev.pointerId); } catch (e) { /* touch/mouse fallback */ }
    });
    overlayEl.addEventListener('pointermove', (ev) => {
      if (!dragState || ev.pointerId !== dragState.pointerId) return;
      const dx = ev.clientX - dragState.x;
      const dy = ev.clientY - dragState.y;
      if (Math.abs(dx) + Math.abs(dy) > 5) dragState.moved = true;
      if (!dragState.moved) return;
      ev.preventDefault();
      const left = Math.max(8, Math.min(window.innerWidth - dragState.rect.width - 8, dragState.rect.left + dx));
      const top = Math.max(8, Math.min(window.innerHeight - dragState.rect.height - 8, dragState.rect.top + dy));
      dragState.fab.style.left = `${left}px`;
      dragState.fab.style.top = `${top}px`;
      dragState.fab.style.right = 'auto';
      dragState.fab.style.bottom = 'auto';
      st.mobileFilterFabPosition = { left, top };
    });
    const finishFabDrag = (ev) => {
      if (!dragState || ev.pointerId !== dragState.pointerId) return;
      if (dragState.moved) dragState.fab.dataset.dragged = '1';
      dragState = null;
    };
    overlayEl.addEventListener('pointerup', finishFabDrag);
    overlayEl.addEventListener('pointercancel', finishFabDrag);

    overlayEl.addEventListener('click', async (ev) => {
      const t = ev.target;
      if (t && t.classList && t.classList.contains('bk-catalogue-backdrop')) {
        st.pickerOpen = false;
        render();
        return;
      }
      if (!t || typeof t.closest !== 'function') return;

      if (t.closest('[data-bk="close"]') || (t === overlayEl && overlayEl.dataset.backdropClose === '1')) {
        ev.preventDefault();
        close({ saved: false });
        return;
      }

      const el = t.closest('[data-bk]');
      if (!el) return;
      const action = el.getAttribute('data-bk');
      const type = el.getAttribute('data-type') || '';
      const id = Number(el.getAttribute('data-id'));

      if (action === 'picker-open') {
        ev.preventDefault();
        if (!st.pickerOpen) pushUiHistory('catalogue');
        st.pickerOpen = true; render();
      }
      else if (action === 'picker-close') {
        ev.preventDefault();
        if (st.pickerOpen) removeUiHistory('catalogue');
        st.pickerOpen = false; render();
      }
      else if (action === 'mobile-filter-toggle') {
        ev.preventDefault();
        if (el.dataset.dragged === '1') { el.dataset.dragged = '0'; return; }
        if (!st.mobileFiltersOpen) pushUiHistory('filters');
        else removeUiHistory('filters');
        st.mobileFiltersOpen = !st.mobileFiltersOpen;
        render();
      }
      else if (action === 'mobile-filter-close') {
        ev.preventDefault();
        if (st.mobileFiltersOpen) removeUiHistory('filters');
        st.mobileFiltersOpen = false; render();
      }
      else if (action === 'add') {
        ev.preventDefault();
        const pickKey = key(type, id);
        const qtyInput = [...overlayEl.querySelectorAll('[data-bk-pick-qty]')]
          .find((input) => input.getAttribute('data-bk-pick-qty') === pickKey);
        addLine(type, id, Math.max(1, num(qtyInput && qtyInput.value, 1)));
      }
      else if (action === 'inc') {
        ev.preventDefault();
        const line = st.lines.get(key(type, id));
        setQty(type, id, (line ? line.quantity : 0) + 1);
      } else if (action === 'dec') {
        ev.preventDefault();
        const line = st.lines.get(key(type, id));
        setQty(type, id, (line ? line.quantity : 1) - 1);
      } else if (action === 'del') { ev.preventDefault(); removeLine(type, id); }
      else if (action === 'calendar-open') {
        ev.preventDefault();
        const base = st.dates[0] || st.today || st.date;
        st.draftDates = [...st.dates];
        if (base) st.calendarMonth = `${base.slice(0, 7)}-01`;
        st.calendarOpen = true;
        st.message = null;
        render();
      } else if (action === 'calendar-prev' || action === 'calendar-next') {
        ev.preventDefault();
        shiftCalendarMonth(action === 'calendar-prev' ? -1 : 1);
        render();
      } else if (action === 'calendar-day') {
        ev.preventDefault();
        const date = String(el.getAttribute('data-date') || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        const person = currentPerson();
        if (st.today && date < st.today) {
          st.message = { kind: 'error', text: `จองย้อนหลังไม่ได้ — วันนี้คือ ${thDateLong(st.today)}` };
          render();
          return;
        }
        if (st.draftDates.includes(date)) {
          if (st.editBookingId && st.originalItemsByDate.has(date)) {
            st.message = { kind: 'info', text: 'วันเดิมของใบงานยังเลือกอยู่ — เพิ่มวันใหม่ได้โดยไม่ทำให้ใบเดิมหาย' };
          } else st.draftDates = st.draftDates.filter((d) => d !== date);
        } else if (st.draftDates.length >= 45) st.message = { kind: 'error', text: 'เลือกวันได้ไม่เกิน 45 วันต่อใบงาน' };
        else st.draftDates = [...st.draftDates, date].sort();
        render();
      } else if (action === 'calendar-cancel') {
        ev.preventDefault();
        st.draftDates = [...st.dates];
        st.calendarOpen = false;
        render();
      } else if (action === 'calendar-confirm') {
        ev.preventDefault();
        const dates = [...new Set(st.draftDates)].sort();
        const person = currentPerson();
        if (!dates.length) { st.message = { kind: 'error', text: 'ต้องเลือกวันที่จองอย่างน้อยหนึ่งวัน' }; render(); return; }
        if (st.today && dates.some((d) => d < st.today)) {
          st.message = { kind: 'error', text: `จองย้อนหลังไม่ได้ — วันนี้คือ ${thDateLong(st.today)}` };
          render();
          return;
        }
        if (dates.length > 45) { st.message = { kind: 'error', text: 'เลือกวันได้ไม่เกิน 45 วันต่อใบงาน' }; render(); return; }
        st.dates = dates;
        st.date = dates[0];
        st.calendarOpen = false;
        st.loading = true;
        st.message = null;
        render();
        await loadAvailability();
        st.loading = false;
        render();
      } else if (action === 'tab') {
        ev.preventDefault();
        const wanted = String(el.getAttribute('data-tab') || '');
        const g = ig();
        // รับเฉพาะกลุ่มที่มีจริง — ค่าแปลก ๆ (เช่น data-tab ที่ถูกแก้ใน DOM) ไม่ทำให้จอพัง
        const known = g ? g.isKnown(wanted) : (wanted === 'fixture' || wanted === 'accessory');
        st.tab = known ? wanted : resolveTab();
        st.selectedPickerGroups = known ? new Set([wanted]) : new Set(st.tab ? [st.tab] : []);
        render();
      } else if (action === 'submit') { ev.preventDefault(); submit(); }
    });

    overlayEl.addEventListener('input', (ev) => {
      const el = ev.target;
      if (!el || !el.getAttribute) return;
      const action = el.getAttribute('data-bk');
      if (action === 'search') {
        st.query = String(el.value || '');
        // คงตำแหน่ง cursor: อัปเดตเฉพาะรายการ ไม่ render ทั้งแผง
        const list = overlayEl.querySelector('[data-bk="list"]');
        if (list) {
          const tmp = document.createElement('div');
          tmp.innerHTML = pickerHtml();
          const next = tmp.querySelector('[data-bk="list"]');
          if (next) list.innerHTML = next.innerHTML;
        }
        return;
      }
      if (action === 'job') { st.jobName = String(el.value || ''); return; }
      if (action === 'client') { st.clientName = String(el.value || ''); return; }
      if (action === 'loc') { st.jobLocation = String(el.value || ''); return; }
      if (action === 'note') { st.note = String(el.value || ''); return; }
      if (action === 'qty') {
        const type = el.getAttribute('data-type');
        const id = Number(el.getAttribute('data-id'));
        const n = num(el.value, 0);
        const max = maxQtyFor(type, id);
        // พิมพ์เลขเองก็ต้องโดนเพดานเดียวกัน — เกินเมื่อไรตีกลับทันทีพร้อมบอกเหตุผล
        // (ต้องตั้งข้อความ "หลัง" setQty เพราะ setQty ล้างข้อความเก่าทิ้ง)
        if (max !== null && n > max) {
          const name = (st.byKey.get(key(type, id)) || {}).itemName || 'รายการนี้';
          setQty(type, id, max);
          st.message = {
            kind: 'error',
            text: max <= 0
              ? `${name} ถูกจองเต็มจำนวนแล้วในวันที่ ${thDateLong(st.date)}`
              : `${name} เหลือ ${max} ชิ้นในวันที่ ${thDateLong(st.date)} — ตั้งได้ไม่เกินนี้`,
          };
          render();
        } else {
          setQty(type, id, n);
        }
      }
    });

    overlayEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        if (st.mobileFiltersOpen) { removeUiHistory('filters'); st.mobileFiltersOpen = false; render(); }
        else if (st.pickerOpen) { removeUiHistory('catalogue'); st.pickerOpen = false; render(); }
        else close({ saved: false });
      }
      // Enter ในช่องกรอก = บันทึก (ยกเว้น textarea)
      if (ev.key === 'Enter' && ev.target && ev.target.tagName !== 'TEXTAREA'
          && ev.target.getAttribute && ['job', 'loc'].includes(ev.target.getAttribute('data-bk'))) {
        ev.preventDefault();
        submit();
      }
    });
  }

  // ---- เปิด/ปิด -------------------------------------------------------------
  // Promise ที่ resolve ตอนฟอร์มถูกปิด (คืน {saved, bookingId})
  // open() เอง resolve ตอน "โหลดข้อมูลเสร็จและพร้อมกรอก" — คนเรียก await ได้เลย
  // (ได้ผลเป็น { closed } เพื่อไม่ให้ await open() ค้างไปถึงตอนปิด)
  function whenClosed() {
    if (!closedPromise) {
      closedPromise = new Promise((resolve) => { resolveClosed = resolve; });
    }
    return closedPromise;
  }

  async function open(opts) {
    if (overlayEl && st) {
      // เปิดซ้ำ = เติมรายการต่อจากที่มี (ใช้ตอนกด "จองชุดนี้" หลายชุด)
      (opts && opts.items ? opts.items : []).forEach((it) => {
        const type = it.itemType === 'accessory' ? 'accessory' : 'fixture';
        const id = Number(it.itemId);
        // เปิดซ้ำแปลว่าคลังโหลดเสร็จแล้ว จึงหยิบชื่อจริงมาใช้ได้ทันที
        // (ลิงก์จากการ์ดส่งมาได้แค่ชนิดกับ id — ดูคำอธิบายใน loadAll())
        const known = st.byKey.get(key(type, id));
        const quantity = Math.max(num(it.quantity, 1), 1);
        st.lines.set(key(type, id), {
          itemType: type,
          itemId: id,
          itemName: (known && known.itemName) || it.itemName || `${type} id ${id}`,
          quantity,
          note: it.note || '',
        });
        if (st.editBookingId) st.originalItems.set(key(type, id), quantity);
      });
      if (opts && opts.date) st.date = String(opts.date);
      render();
      return { closed: whenClosed(), reopened: true };
    }

    st = newState(opts || {});
    (opts && opts.items ? opts.items : []).forEach((it) => {
      const type = it.itemType === 'accessory' ? 'accessory' : 'fixture';
      const id = Number(it.itemId);
      if (!Number.isFinite(id)) return;
      const quantity = Math.max(num(it.quantity, 1), 1);
      st.lines.set(key(type, id), {
        itemType: type,
        itemId: id,
        // ชื่อชั่วคราว — loadAll() จะเติมชื่อจริงจากคลังให้ทันทีที่โหลดเสร็จ
        itemName: it.itemName || `${type} id ${id}`,
        quantity,
        note: it.note || '',
      });
      if (st.editBookingId) st.originalItems.set(key(type, id), quantity);
    });

    overlayEl = document.createElement('div');
    overlayEl.className = `bk-backdrop${st.editBookingId ? ' bk-edit-mode' : ''}`;
    overlayEl.dataset.backdropClose = '1';
    overlayEl.innerHTML = `<div class="bk-panel" role="dialog" aria-modal="true" aria-labelledby="bkFormTitle">
      <div class="bk-head">
        <h3 id="bkFormTitle" data-bk-title>สร้างใบจองอุปกรณ์</h3>
        <button type="button" class="bk-x" data-bk="close" aria-label="ปิดฟอร์ม">×</button>
      </div>
      <div class="bk-body" data-bk-body></div>
      <div data-bk-foot></div>
    </div>`;
    document.body.appendChild(overlayEl);
    document.body.classList.add('bk-open');
    pushUiHistory('form');
    bind();
    render();
    const closed = whenClosed();
    await loadAll();
    // คืน object ไม่ใช่ promise ตรง ๆ — ถ้าคืน promise ของ "ตอนปิด" ผู้เรียกที่
    // await open() จะค้างจนกว่าผู้ใช้จะกดปิด ซึ่งไม่ใช่สิ่งที่คนเรียกอยากได้
    return { closed, reopened: false };
  }

  function close(result, fromPopstate = false) {
    if (!overlayEl) return;
    clearUiHistory(fromPopstate);
    const cb = st && st.onClose;
    const saved = !!(result && result.saved);
    const el = overlayEl;
    overlayEl = null;
    const state = st;
    st = null;
    const done = resolveClosed;
    resolveClosed = null;
    closedPromise = null;
    el.parentNode.removeChild(el);
    document.body.classList.remove('bk-open');
    if (cb && state) { try { cb({ saved, bookingId: state.savedBookingId || '' }); } catch (e) { /* ไม่เป็นไร */ } }
    if (done) done({ saved, bookingId: (state && state.savedBookingId) || '' });
  }

  function isOpen() { return !!overlayEl; }

  // อ่านรายการจาก URL: booking.html?book=fixture-12,accessory-3*4&date=2026-11-20
  //   fixture-12 / f-12 / f12 / 12      = อุปกรณ์ id 12 จำนวน 1
  //   accessory-3 / a-3 / a3            = อุปกรณ์เสริม id 3 จำนวน 1
  //   ต่อท้ายด้วย *N                     = ระบุจำนวน เช่น fixture-12*3
  // ใช้ให้หน้าอื่น (การ์ดอุปกรณ์ / Set Builder) ลิงก์มาเปิดฟอร์มพร้อมรายการที่ตั้งไว้
  const BOOK_TOKEN = /^(fixture|accessory|f|a)?[-:]?(\d+)(?:\*(\d+))?$/i;

  function itemsFromParam(raw) {
    return String(raw || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((token) => {
        const m = BOOK_TOKEN.exec(token);
        if (!m) return null;
        const kind = String(m[1] || '').toLowerCase();
        const id = Number(m[2]);
        if (!Number.isFinite(id) || id < 1) return null;
        const qty = m[3] ? Number(m[3]) : 1;
        return {
          itemType: kind === 'accessory' || kind === 'a' ? 'accessory' : 'fixture',
          itemId: id,
          quantity: Number.isFinite(qty) && qty > 0 ? Math.min(qty, MAX_QTY_PER_LINE) : 1,
        };
      })
      .filter(Boolean);
  }

  return {
    open,
    close,
    isOpen,
    whenClosed,
    itemsFromParam,
    thDateLong,
    shiftISO,
    // แกนบริสุทธิ์ — เปิดให้ชุดตรวจเรียกได้โดยไม่ต้องเปิดฟอร์ม/จำลอง DOM
    _internals: {
      maxQty, stockText, clampQty, itemsFromParam, esc, num, key, MAX_QTY_PER_LINE,
      // กลุ่มของ — ชุดตรวจใช้ตรวจว่าขาตั้งไฟ/กริปไม่ไปปนกับรายการไฟ
      groupOfRow, groupLabel, groupsInCatalogue, resolveTab,
    },
  };
})();

if (typeof window !== 'undefined') window.BookingForm = BookingForm;
