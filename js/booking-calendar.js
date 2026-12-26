// js/booking-calendar.js
// ---------------------------------------------------------------------------
// ปฏิทินจองอุปกรณ์
//
// มุมมอง: "เดือน" (ค่าเริ่มต้น) = รางเลื่อนแนวนอน 12 เดือน เลื่อนซ้าย-ขวาได้
//         "ปี"               = ภาพรวม 12 เดือนย่อในจอเดียว
// ในตารางวันจะแสดง "สี" เท่านั้น (ไม่ใส่ชื่อ/ตัวเลขให้รก) — สีคือคนจอง
// กดวันที่ → แผงล่างแสดง "ใบงาน" เป็นการ์ด พร้อมตารางรวมทั้งวัน
//
// หลักการ 4 ข้อที่ยึดไว้ตลอดไฟล์นี้:
//
// 1) **ใช้ "ข้อความวันที่" (YYYY-MM-DD) เป็นตัวเชื่อมเสมอ ไม่ส่ง Date object ข้ามฟังก์ชัน**
//    new Date('2026-11-15') ถูกตีความเป็น UTC แล้ว toISOString() บนเครื่องที่เวลา
//    ท้องถิ่นติดลบจะเลื่อนเป็นวันก่อนหน้า → ปฏิทินเพี้ยน 1 วันแบบสุ่มตามเครื่องผู้ใช้
//
// 2) **สีของคนจองต้อง "ถาวร"** — ผูกกับตัวตนของคน ไม่ผูกกับลำดับที่เจอในเซสชัน
//    ลำดับความสำคัญ: hue ที่บันทึกไว้ในฐานข้อมูล (members.color_hue) → ถ้ายังไม่มี
//    จึงคำนวณจาก hash ของ id คนนั้น (ได้ค่าเดิมเสมอทุกเครื่องทุกเซสชัน)
//    เหตุผลที่ต้องเก็บใน DB: hash อย่างเดียวการันตีได้แค่ "ไม่เปลี่ยน" แต่การันตี
//    "ไม่ซ้ำกัน" ไม่ได้ — ถ้ามีสมาชิกสองคน hash ลงช่องใกล้กัน สีจะดูคล้ายกัน
//    การเก็บ hue ไว้จึงเป็นทางเดียวที่ให้ทั้งถาวรและแยกกันชัด
//
// 3) **ทุกข้อความที่มาจากข้อมูล (ชื่อคน ชื่องาน ชื่ออุปกรณ์) ผ่าน escapeHtml() ก่อนลง HTML**
//
// 4) **ยอดคงเหลือของวันหนึ่งต้องหัก "ทุกใบจอง" ของวันนั้นพร้อมกัน** เพราะวันเดียว
//    มีคนจองหลายคนได้ — ถ้าโชว์ทีละใบ ผู้ใช้จะคิดว่าของยังเหลือทั้งที่เต็มแล้ว
// ---------------------------------------------------------------------------

const BookingCalendar = (() => {
  const TH_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const TH_MONTHS_LONG = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  const TH_DOW_SHORT = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
  const TH_DOW_LONG = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

  // โหมดอังกฤษ (js/i18n.js): ชื่อเดือน/วันเป็นอังกฤษ และปีต้องเป็น ค.ศ. ไม่ใช่ พ.ศ.
  // ถ้า I18N ยังไม่โหลด (เช่นตอนรันชุดตรวจ) ให้ใช้ค่าไทยเดิมเสมอ — หน้าจอต้องไม่พัง
  const i18n = () => ((typeof window !== 'undefined' && window.I18N) || null);
  const EN_DOW_SHORT = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  function yy(ceYear) { const i = i18n(); return i ? i.yearOf(ceYear) : Number(ceYear) + 543; }
  function monLong(m) { const i = i18n(); return i ? i.monthLong(m) : (TH_MONTHS_LONG[m] || ''); }
  function monShort(m) { const i = i18n(); return i ? i.monthShort(m) : (TH_MONTHS_SHORT[m] || ''); }
  function dowLongOf(d) { const i = i18n(); return i ? i.dowLong(d) : (TH_DOW_LONG[d] || ''); }
  function dowShortList() { const i = i18n(); return (i && i.isEn()) ? EN_DOW_SHORT : TH_DOW_SHORT; }

  const STATUS_LABEL = {
    reserved: 'จองไว้',
    checked_out: 'จ่ายออกแล้ว',
    overdue: 'ค้างคืน',
    cancelled: 'ยกเลิก',
    completed: 'จบงานแล้ว',
  };

  // ---- สถานะของหน้า --------------------------------------------------------
  const state = {
    provider: null,
    view: 'month',                // month (ประตูหมุน 3 เดือน) | year (ภาพรวมย่อ)
    anchorISO: null,              // วันที่อ้างอิง (กำหนดว่าเดือนไหนอยู่กลางจอ)
    selectedISO: null,            // วันที่กำลังดูในแผงใบงาน
    personFilter: null,           // id คนที่กรองอยู่ (null = ดูทุกคน)
    loading: false,
    lastError: null,
    data: null,
    yearCache: new Map(),         // year -> payload
    hueById: new Map(),           // personId -> hue (จำไว้ทั้งเซสชันเพื่อความเร็วนิดหน่อย)
    knownPeople: [],
    unknownStockCount: 0,
  };

  // ---- ตัวช่วยเรื่องวันที่ (ไม่ใช้ toISOString เด็ดขาด) ----------------------
  function pad2(n) { return String(n).padStart(2, '0'); }

  function isoOf(year, month1, day) { return `${year}-${pad2(month1)}-${pad2(day)}`; }

  function splitISO(iso) {
    const p = String(iso || '').split('-').map(Number);
    return { y: p[0] || 1970, m: (p[1] || 1) - 1, d: p[2] || 1 };
  }

  function dateOf(iso) { const p = splitISO(iso); return new Date(p.y, p.m, p.d); }

  function toISO(date) { return isoOf(date.getFullYear(), date.getMonth() + 1, date.getDate()); }

  function todayISO() { return toISO(new Date()); }
  function bookingStatusLabel(booking, iso) {
    const status = String(booking?.status || 'reserved');
    const bookingDay = String(iso || booking?.day || booking?.bookingDate || '').slice(0, 10);
    if (status === 'reserved' && bookingDay && bookingDay <= todayISO()) return 'ออกกอง';
    return STATUS_LABEL[status] || status || 'จองไว้';
  }

  function addDays(iso, n) {
    const d = dateOf(iso);
    d.setDate(d.getDate() + n);
    return toISO(d);
  }

  function addMonths(iso, n) {
    const p = splitISO(iso);
    return toISO(new Date(p.y, p.m + n, 1));
  }

  function addYears(iso, n) {
    const p = splitISO(iso);
    return isoOf(p.y + n, p.m + 1, 1);
  }

  function dayDiff(fromISO, toISO) {
    return Math.round((dateOf(toISO) - dateOf(fromISO)) / 86400000);
  }

  // พ.ศ. = ค.ศ. + 543 (ไม่ใช้ Intl เพราะผลลัพธ์ขึ้นกับ locale ของเครื่องผู้ใช้)
  function thYear(iso) { return yy(splitISO(iso).y); }

  function thDateLong(iso) {
    const p = splitISO(iso);
    return `${dowLongOf(dateOf(iso).getDay())} ${p.d} ${monLong(p.m)} ${yy(p.y)}`;
  }

  function thDateShort(iso) {
    const p = splitISO(iso);
    return `${p.d} ${monShort(p.m)}`;
  }

  function monthLabel(year, month0) { return `${monLong(month0)} ${yy(year)}`; }

  // ---- สีของคนจอง (ถาวรต่อคน) ----------------------------------------------
  function hashString(text) {
    let h = 2166136261;
    const s = String(text == null ? '' : text);
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // มุมทอง 137.508° → hue ถัดไปห่างจาก hue ก่อนหน้าเสมอ
  function hueAt(index) { return Math.round((index * 137.508) % 360); }

  // hue สำรองเมื่อฐานข้อมูลยังไม่เก็บสีไว้ — คำนวณจาก id จึงได้ค่าเดิมเสมอ
  function hueFromKey(key) { return hueAt(hashString(key) % 360); }

  function hueOfPerson(person) {
    const id = String((person && (person.id || person.personId)) || person || '');
    const stored = Number(person && (person.hue ?? person.color_hue ?? person.member_hue));
    if (Number.isFinite(stored) && stored >= 0 && stored < 360) return Math.round(stored);
    if (!state.hueById.has(id)) state.hueById.set(id, hueFromKey(id));
    return state.hueById.get(id);
  }

  function cssOf(hue, sat, light) { return `hsl(${hue}, ${sat}%, ${light}%)`; }

  function colorOfPerson(person) { return cssOf(hueOfPerson(person), 62, 45); }

  function softColorOfPerson(person) { return cssOf(hueOfPerson(person), 72, 95); }

  function inkColorOfPerson(person) { return cssOf(hueOfPerson(person), 65, 27); }

  // หาข้อมูลคนจาก id (เพื่อดู hue ที่ provider ส่งมา)
  function personById(id) {
    const key = String(id || '');
    return state.knownPeople.find((p) => String(p.id) === key) || { id: key, name: key, hue: null };
  }

  function colorOf(personId) { return colorOfPerson(personById(personId)); }

  function shortName(fullName) {
    const s = String(fullName || '').trim();
    if (!s) return 'ไม่ระบุชื่อ';
    const head = s.split(/\s+/)[0];
    return head.length > 12 ? `${head.slice(0, 12)}…` : head;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ---- โหลดข้อมูล ----------------------------------------------------------
  function quarterRanges(year) {
    // โหลดทีละไตรมาส เพราะฟังก์ชันฝั่ง SQL จะจำกัดช่วงไม่เกิน 92 วัน
    return [
      [isoOf(year, 1, 1), isoOf(year, 3, 31)],
      [isoOf(year, 4, 1), isoOf(year, 6, 30)],
      [isoOf(year, 7, 1), isoOf(year, 9, 30)],
      [isoOf(year, 10, 1), isoOf(year, 12, 31)],
    ];
  }

  async function loadYear(year) {
    if (state.yearCache.has(year)) return state.yearCache.get(year);
    const provider = state.provider;
    const today = todayISO();
    const chunks = await Promise.all(
      quarterRanges(year).map(([from, to]) => provider.loadRange(from, to, today)),
    );

    const failed = chunks.find((c) => !c || c.ok !== true);
    if (failed) {
      return { ok: false, source: provider.id, error: (failed && failed.error) || { short: 'โหลดข้อมูลไม่สำเร็จ', detail: '', hint: '' } };
    }

    const days = {};
    const peopleById = new Map();
    let itemCount = 0;
    let unknownStockCount = 0;

    chunks.forEach((chunk) => {
      Object.keys(chunk.days || {}).forEach((iso) => { days[iso] = chunk.days[iso]; });
      (chunk.people || []).forEach((p) => {
        if (!peopleById.has(p.id)) {
          peopleById.set(p.id, {
            id: p.id,
            name: p.name,
            hue: Number.isFinite(Number(p.hue)) ? Number(p.hue) : null,
            count: 0,
          });
        }
        peopleById.get(p.id).count += Number(p.count || 0);
      });
      itemCount = Math.max(itemCount, Number(chunk.itemCount || 0));
      unknownStockCount = Math.max(unknownStockCount, Number(chunk.unknownStockCount || 0));
    });

    const people = [...peopleById.values()].sort(
      (a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name), 'th'),
    );

    const payload = { ok: true, source: provider.id, year, days, people, itemCount, unknownStockCount };
    state.yearCache.set(year, payload);
    return payload;
  }

  async function ensureData() {
    const year = splitISO(state.anchorISO).y;
    state.loading = true;
    state.lastError = null;
    renderAll();
    try {
      const payload = await loadYear(year);
      if (!payload.ok) {
        state.data = null;
        state.lastError = payload.error;
      } else {
        state.data = payload;
        state.knownPeople = payload.people;
        state.unknownStockCount = payload.unknownStockCount || 0;
      }
    } catch (err) {
      state.data = null;
      state.lastError = {
        short: 'ปฏิทินทำงานผิดพลาด',
        detail: String((err && err.message) || err),
        hint: 'ลองรีเฟรชหน้า หรือสลับกลับไปโหมดข้อมูลตัวอย่าง',
      };
    } finally {
      state.loading = false;
      renderAll();
      if (state.view === 'month') scrollToAnchorMonth(false);
    }
  }

  // ---- สรุปข้อมูลของหนึ่งวัน (นับรวมทุกใบจองของวันนั้น) --------------------
  function summarizeDay(day) {
    const bookings = (day && Array.isArray(day.bookings) ? day.bookings : [])
      .filter((b) => b && b.status !== 'cancelled');

    const itemMap = new Map();
    const personIds = [];
    let qtyTotal = 0;

    bookings.forEach((b) => {
      const pid = String(b.personId || b.member_id || '');
      if (pid && !personIds.includes(pid)) personIds.push(pid);
      (b.items || []).forEach((it) => {
        const key = `${it.itemType}:${it.itemId}`;
        if (!itemMap.has(key)) {
          itemMap.set(key, {
            itemType: it.itemType,
            itemId: it.itemId,
            itemName: it.itemName || `#${it.itemId}`,
            stock: it.stock === null || it.stock === undefined ? null : Number(it.stock),
            booked: 0,
            outCount: 0,
            lines: 0,
            people: [],
            jobs: [],
          });
        }
        const row = itemMap.get(key);
        const qty = Math.max(Number(it.quantity || 0) - Number(it.returnedQuantity || it.returned_quantity || 0), 0);
        row.booked += qty;
        row.lines += 1;
        qtyTotal += qty;
        if (pid && !row.people.includes(pid)) row.people.push(pid);
        const jobId = String(b.id || '');
        if (!row.jobs.some((job) => job.id === jobId)) {
          row.jobs.push({ id: jobId, name: b.jobName || 'ไม่ระบุชื่องาน', personName: b.personName || '' });
        }
        if (b.status === 'checked_out' || b.status === 'overdue') row.outCount += qty;
      });
    });

    const repairsByItem = day?.repairsByItem || state.data?.repairsByItem || {};
    const isUpcoming = !!day?.iso && String(day.iso).slice(0, 10) >= todayISO();
    const items = [...itemMap.values()].map((row) => {
      const repairs = (repairsByItem[`${row.itemType}:${row.itemId}`] || [])
        .filter((repair) => !repair.createdAt || String(repair.createdAt).slice(0, 10) <= String(day?.iso || ''));
      const shortage = isUpcoming && row.stock !== null ? Math.max(row.booked - row.stock, 0) : 0;
      return {
        ...row,
        available: row.stock === null ? null : Math.max(row.stock - row.booked, 0),
        stockUnknown: row.stock === null,
        soldOut: row.stock !== null && row.stock - row.booked <= 0,
        shortage,
        repairs,
        repairCount: repairs.length,
      };
    });

    return {
      iso: day ? day.iso : null,
      bookings,
      personIds,
      bookingCount: bookings.length,
      peopleCount: personIds.length,
      itemCount: items.length,
      qtyTotal,
      items,
      soldOutItems: items.filter((i) => i.soldOut),
      shortageItems: items.filter((i) => i.shortage > 0),
      unknownItems: items.filter((i) => i.stockUnknown),
      hasOverdue: bookings.some((b) => b.status === 'overdue'),
    };
  }

  function daySummary(iso) {
    const day = state.data && state.data.days ? state.data.days[iso] : null;
    return summarizeDay(day || { iso, bookings: [] });
  }

  function visibleBookings(summary) {
    if (!state.personFilter) return summary.bookings;
    return summary.bookings.filter((b) => String(b.personId) === state.personFilter);
  }

  // ---- จุดสีของช่องวัน (เหมือนแสตมป์กลมเล็ก มุมล่างของช่อง) ----------------
  // 1 คน = 1 จุด · หลายคนจองวันเดียวกัน = หลายจุดเรียงกัน (ไม่เกิน MAX_DOTS จุด
  // ถ้าเกินจะปิดท้ายด้วย "จุดโปร่ง" เพื่อบอกว่ายังมีอีก โดยไม่ต้องใส่ตัวเลขในช่อง)
  // · ว่าง = ไม่มีจุด
  const MAX_DOTS = 5;

  function personIdsOf(summary) {
    const ids = [];
    visibleBookings(summary).forEach((b) => {
      const pid = String(b.personId || '');
      if (pid && !ids.includes(pid)) ids.push(pid);
    });
    return ids;
  }

  // มุมมองปีช่องเล็กมาก ใส่หลายจุดไม่ไหว → ใช้จุดเดียวแบ่งสีเป็นเสี้ยววงกลม
  function conicStyle(ids) {
    if (ids.length === 1) return `background:${colorOf(ids[0])}`;
    const step = 100 / ids.length;
    const stops = ids.map((pid, i) => `${colorOf(pid)} ${(i * step).toFixed(2)}% ${((i + 1) * step).toFixed(2)}%`);
    return `background:conic-gradient(${stops.join(', ')})`;
  }

  function dayDotsHtml(summary, options = {}) {
    const ids = personIdsOf(summary);
    if (!ids.length) return '';

    if (options.single) {
      return `<span class="cal-dots"><i class="cal-dot" style="${escapeHtml(conicStyle(ids))}"></i></span>`;
    }

    const overflow = ids.length > MAX_DOTS;
    const shown = ids.slice(0, overflow ? MAX_DOTS - 1 : MAX_DOTS);
    const dots = shown.map((pid) => `<i class="cal-dot" style="background:${escapeHtml(colorOf(pid))}" title="${escapeHtml(personById(pid).name || pid)}"></i>`).join('');
    return `<span class="cal-dots">${dots}${overflow ? '<i class="cal-dot cal-dot-more" title="มีอีก"></i>' : ''}</span>`;
  }

  // ---- เรนเดอร์: แถบเครื่องมือ --------------------------------------------
  function rangeTitle() {
    const p = splitISO(state.anchorISO);
    if (state.view === 'year') return `ภาพรวมปี ${yy(p.y)}`;
    return monthLabel(p.y, p.m);
  }

  function renderToolbar() {
    const title = document.getElementById('calTitle');
    if (title) title.textContent = rangeTitle();

    [['calViewMonth', 'month'], ['calViewYear', 'year']].forEach(([id, v]) => {
      const btn = document.getElementById(id);
      if (btn) btn.classList.toggle('active', state.view === v);
    });

    const jump = document.getElementById('calJump');
    if (jump && document.activeElement !== jump) jump.value = state.anchorISO;

    const filterNote = document.getElementById('calFilterNote');
    if (filterNote) {
      if (state.personFilter) {
        const person = personById(state.personFilter);
        filterNote.innerHTML = `กำลังกรองเฉพาะ <strong style="color:${escapeHtml(colorOfPerson(person))}">${escapeHtml(person.name || 'คนที่เลือก')}</strong> <button type="button" class="btn btn-sm btn-link p-0 ms-1" data-cal-action="clear-filter">ดูทุกคน</button>`;
        filterNote.hidden = false;
      } else {
        filterNote.innerHTML = '';
        filterNote.hidden = true;
      }
    }
  }

  // ---- เรนเดอร์: ลูกศรเลื่อนข้างปฏิทิน (ให้เห็นชัด ๆ ว่าเลื่อนเดือนได้) -----
  // ป้ายบอกล่วงหน้าว่ากดแล้วจะไปเจออะไร — มุมมองเดือนบอกชื่อเดือน
  // มุมมองปีบอก พ.ศ. จึงไม่ต้องเดาว่าลูกศรจะพาไปที่ไหน
  function renderStageArrows() {
    const prev = document.getElementById('calPrevMonth');
    const next = document.getElementById('calNextMonth');
    if (!prev || !next) return;

    const hasData = !!state.data && state.data.ok === true && !state.loading;
    prev.hidden = !hasData;
    next.hidden = !hasData;
    if (!hasData) return;

    const p = splitISO(state.anchorISO);
    if (state.view === 'year') {
      prev.innerHTML = `<span class="cal-arrow">‹</span><span class="cal-arrow-label">${p.y + 542}<small>ปีก่อน</small></span>`;
      next.innerHTML = `<span class="cal-arrow-label">${p.y + 544}<small>ปีถัดไป</small></span><span class="cal-arrow">›</span>`;
      prev.setAttribute('aria-label', `ดูก่อนหน้า ปี ${p.y + 542}`);
      next.setAttribute('aria-label', `ดูถัดไป ปี ${p.y + 544}`);
      prev.title = `ภาพรวมปี ${p.y + 542} (←)`;
      next.title = `ภาพรวมปี ${p.y + 544} (→)`;
      return;
    }

    const prevP = splitISO(addMonths(state.anchorISO, -1));
    const nextP = splitISO(addMonths(state.anchorISO, 1));
    prev.innerHTML = `<span class="cal-arrow">‹</span><span class="cal-arrow-label">${escapeHtml(monShort(prevP.m))}<small>${yy(prevP.y)}</small></span>`;
    next.innerHTML = `<span class="cal-arrow-label">${escapeHtml(monShort(nextP.m))}<small>${yy(nextP.y)}</small></span><span class="cal-arrow">›</span>`;
    prev.setAttribute('aria-label', `เดือน${monLong(prevP.m)} ${yy(prevP.y)}`);
    next.setAttribute('aria-label', `เดือน${monLong(nextP.m)} ${yy(nextP.y)}`);
    prev.title = `${monthLabel(prevP.y, prevP.m)} (←)`;
    next.title = `${monthLabel(nextP.y, nextP.m)} (→)`;
  }

  // ---- เรนเดอร์: ป้ายสถานะแหล่งข้อมูล --------------------------------------
  function renderBanner() {
    const box = document.getElementById('calBanner');
    if (!box) return;
    const provider = state.provider;

    if (state.lastError) {
      box.className = 'cal-banner cal-banner-warn';
      box.innerHTML = `
        <div class="cal-banner-title">⚠️ ${escapeHtml(state.lastError.short || 'อ่านข้อมูลไม่สำเร็จ')}</div>
        ${state.lastError.detail ? `<div class="cal-banner-detail">${escapeHtml(state.lastError.detail)}</div>` : ''}
        ${state.lastError.hint ? `<div class="cal-banner-hint">${escapeHtml(state.lastError.hint)}</div>` : ''}`;
      box.hidden = false;
      return;
    }

    if (!provider || provider.isLive) { box.hidden = true; return; }

    box.className = 'cal-banner cal-banner-demo';
    box.innerHTML = `
      <div class="cal-banner-title">🎨 โหมดข้อมูลตัวอย่าง — ยังไม่ได้อ่านจากฐานข้อมูล</div>
      <div class="cal-banner-detail">ใบจองในปฏิทินนี้ถูกจำลองขึ้นเพื่อดูหน้าตาเท่านั้น (ชื่อคนและชื่องานไม่ใช่ข้อมูลจริง) แต่<strong>ชื่ออุปกรณ์และจำนวนสต็อกเป็นของจริง</strong>จากคลังของคุณ จึงเห็นได้ว่าการจองทับกันทำให้ของหมดหน้าตาเป็นยังไง · สีของคนจองถูกกำหนดตายตัวไว้ จึงไม่เปลี่ยนทุกครั้งที่รีเฟรช</div>
      <div class="cal-banner-hint">สลับเป็นข้อมูลจริงได้เมื่อรัน SQL สร้าง view สรุปปฏิทินแล้ว — ปุ่ม "ข้อมูลจริง" ด้านบน</div>`;
    box.hidden = false;
  }

  // ---- เรนเดอร์: แถบสถิติ ---------------------------------------------------
  function renderStats() {
    const box = document.getElementById('calStats');
    if (!box) return;
    if (!state.data || !state.data.ok) { box.innerHTML = ''; return; }

    const isos = Object.keys(state.data.days).sort();
    let bookingTotal = 0;
    let qtyTotal = 0;
    let soldOutDays = 0;
    let overdueCount = 0;
    let multiPeopleDays = 0;
    const busy = [];

    isos.forEach((iso) => {
      const s = daySummary(iso);
      bookingTotal += s.bookingCount;
      qtyTotal += s.qtyTotal;
      if (s.soldOutItems.length || s.shortageItems.length) soldOutDays += 1;
      if (s.hasOverdue) overdueCount += 1;
      if (s.peopleCount > 1) multiPeopleDays += 1;
      if (s.bookingCount) busy.push({ iso, count: s.bookingCount, soldOut: s.soldOutItems.length, shortage: s.shortageItems.length });
    });

    busy.sort((a, b) => b.shortage - a.shortage || b.soldOut - a.soldOut || b.count - a.count);
    const busiest = busy[0];

    const cards = [
      { label: `ใบจองปี ${thYear(state.anchorISO)}`, value: bookingTotal.toLocaleString('th-TH'), sub: `${isos.length} วันที่มีการจอง` },
      { label: 'ชิ้นที่ถูกจองรวม', value: qtyTotal.toLocaleString('th-TH'), sub: `คลังมี ${state.data.itemCount || 0} รายการ` },
      { label: 'วันที่มีของไม่พอ/เต็ม', value: soldOutDays.toLocaleString('th-TH'), sub: 'รวมวันที่มีงานซ่อมกระทบยอดจอง', tone: soldOutDays ? 'bad' : 'good' },
      { label: 'วันที่หลายคนจองตรงกัน', value: multiPeopleDays.toLocaleString('th-TH'), sub: overdueCount ? `มีของค้างคืน ${overdueCount} วัน` : 'ไม่มีของค้างคืน', tone: overdueCount ? 'warn' : 'good' },
    ];

    box.innerHTML = cards.map((c) => `
      <div class="col-6 col-lg-3">
        <div class="cal-stat ${c.tone ? `cal-stat-${c.tone}` : ''}">
          <div class="cal-stat-value">${escapeHtml(c.value)}</div>
          <div class="cal-stat-label">${escapeHtml(c.label)}</div>
          <div class="cal-stat-sub">${escapeHtml(c.sub)}</div>
        </div>
      </div>`).join('') + (busiest ? `
      <div class="col-12">
        <div class="cal-stat-note">วันที่แน่นที่สุดของปี <button type="button" class="btn btn-sm btn-link p-0" data-cal-action="select" data-iso="${escapeHtml(busiest.iso)}">${escapeHtml(thDateLong(busiest.iso))}</button> — ${busiest.count} ใบจอง${busiest.shortage ? ` · ขาด ${busiest.shortage} รายการ` : busiest.soldOut ? ` · ของหมด ${busiest.soldOut} รายการ` : ''}</div>
      </div>` : '');
  }

  // ---- เรนเดอร์: คำอธิบายสี (คลิกเพื่อกรอง) -------------------------------
  function renderLegend() {
    const box = document.getElementById('calLegend');
    if (!box) return;
    if (!state.data || !state.data.ok || !state.knownPeople.length) { box.innerHTML = ''; return; }

    box.innerHTML = `
      <div class="cal-legend-title">สี = คนจอง (สีผูกถาวรกับแต่ละคน ไม่เปลี่ยนตามการรีเฟรช) · คลิกชื่อเพื่อดูเฉพาะคนนั้น</div>
      <div class="cal-legend-list">
        ${state.knownPeople.map((p) => {
          const active = state.personFilter === p.id;
          const dim = state.personFilter && !active;
          return `<button type="button" class="cal-legend-chip ${active ? 'is-active' : ''} ${dim ? 'is-dim' : ''}"
            data-cal-action="filter" data-person="${escapeHtml(p.id)}"
            style="--pc:${escapeHtml(colorOfPerson(p))};--pc-soft:${escapeHtml(softColorOfPerson(p))};--pc-ink:${escapeHtml(inkColorOfPerson(p))}"
            title="กรองเฉพาะ ${escapeHtml(p.name)} (${p.count} ใบจองในปี ${escapeHtml(String(thYear(state.anchorISO)))})">
            <span class="cal-legend-dot"></span>
            <span class="cal-legend-name">${escapeHtml(p.name)}</span>
            <span class="cal-legend-count">${p.count}</span>
          </button>`;
        }).join('')}
      </div>
      <div class="cal-legend-key">
        <span class="cal-key-item"><span class="cal-key-swatch cal-key-free"></span>ว่าง</span>
        <span class="cal-key-item"><span class="cal-key-swatch cal-key-multi"></span>หลายคนจองวันเดียวกัน (ช่องแบ่งสี)</span>
        <span class="cal-key-item"><span class="cal-key-swatch cal-key-full"></span>กรอบ/พื้นแดง = ของไม่พอหรือถูกจองจนเต็ม · กดดูวันที่เพื่อเช็กยอดขาด/งานซ่อม</span>
        <span class="cal-key-item"><span class="cal-key-swatch cal-key-overdue"></span>กรอบแดงปรุ = มีของค้างคืน</span>
        <span class="cal-key-item"><span class="cal-key-swatch cal-key-today"></span>กรอบเหลือง = วันนี้</span>
      </div>`;
  }

  // ---- เรนเดอร์: ช่องวันหนึ่งช่อง (แสดงแค่สี + เลขวัน) ---------------------
  function dayCellClasses(iso, summary, extra) {
    const cls = ['cal-day', extra || ''];
    if (iso === todayISO()) cls.push('is-today');
    if (iso === state.selectedISO) cls.push('is-selected');
    if (!summary.bookingCount) cls.push('is-free');
    else if (summary.shortageItems?.length) cls.push('is-shortage', 'is-full');
    else if (summary.soldOutItems.length) cls.push('is-full');
    else cls.push('is-booked');
    if (summary.hasOverdue) cls.push('is-overdue');
    if (personIdsOf(summary).length > 1) cls.push('is-multi');
    if (state.personFilter && summary.bookingCount && !summary.personIds.includes(state.personFilter)) cls.push('is-dim');
    return cls.filter(Boolean).join(' ');
  }

  function dayCellHtml(iso, summary, extra) {
    const p = splitISO(iso);
    const titleParts = [thDateLong(iso)];
    if (!summary.bookingCount) titleParts.push('ว่าง — ยังไม่มีใบจอง');
    else {
      titleParts.push(`${summary.bookingCount} ใบจอง · ${summary.peopleCount} คน · ${summary.qtyTotal} ชิ้น`);
      summary.bookings.forEach((b) => titleParts.push(`${b.personName}: ${b.jobName}`));
      if (summary.shortageItems?.length) {
        summary.shortageItems.forEach((item) => {
          const repairNote = item.repairs.map((repair) => [repair.symptom, repair.note].filter(Boolean).join(' — ')).filter(Boolean).join('; ');
          titleParts.push(`⚠ ${item.itemName} ขาด ${item.shortage} ชิ้น${item.repairCount ? ` · ส่งซ่อม ${item.repairCount} ชิ้น${repairNote ? ` (${repairNote})` : ''}` : ''}`);
        });
      } else if (summary.soldOutItems.length) {
        titleParts.push(`⚠ ของหมด ${summary.soldOutItems.length} รายการ: ${summary.soldOutItems.map((i) => i.itemName).join(', ')}`);
      }
      if (summary.hasOverdue) titleParts.push('⧸ มีของค้างคืนยังไม่กลับคลัง');
    }
    const single = /mini/.test(String(extra || ''));
    const inert = /side/.test(String(extra || ''));   // ช่องวันของแผงข้าง — มองได้แต่กดไม่ได้
    return `<button type="button" class="${dayCellClasses(iso, summary, extra)}"
        data-cal-action="select" data-iso="${escapeHtml(iso)}"${inert ? ' tabindex="-1"' : ''}
        aria-label="${escapeHtml(titleParts.join(' — '))}"
        title="${escapeHtml(titleParts.join('\n'))}">
        <span class="cal-day-num">${p.d}</span>
        ${summary.shortageItems?.length ? '<span class="cal-shortage-mark" aria-hidden="true">!</span>' : ''}
        ${dayDotsHtml(summary, { single })}
      </button>`;
  }

  // ---- เรนเดอร์: มุมมองเดือน = ประตูหมุน (revolving door) 3 เดือน ------------
  //
  // เห็นจริง 3 แผง: เดือนก่อนหน้า (ซ้าย · เล็กกว่า · เอียง · ซ้อนหลัง)
  //                 เดือนปัจจุบัน (กลาง · ใหญ่สุด · หันหน้าตรง)
  //                 เดือนถัดไป   (ขวา · เล็กกว่า · เอียง · ซ้อนหลัง)
  // เลื่อนซ้าย/ขวา (ลาก · ปัด · ล้อเมาส์ · ลูกศร · คีย์บอร์ด) = หมุนไปเดือนถัดไป
  //
  // แต่เรนเดอร์ทั้งหมด 5 แผง (-2..+2) เพราะตอนหมุนต้องมีแผงใหม่ "เลื่อนเข้ามาจากนอกเวที"
  // ถ้าเรนเดอร์แค่ 3 แผง เดือนที่เข้ามาจะโผล่ปุ๊บไม่มีจังหวะหมุน
  // แผง ±2 จึงโปร่งใสเต็มที่ (opacity 0) — ผู้ใช้ยังเห็นแค่ 3 เดือนตามที่ขอ
  const CAROUSEL_SPAN = 2;

  // pos = ช่องสุดท้ายที่ยืน · slot = ช่องที่ยืนตอนเริ่มเฟรม (ใช้ทำแอนิเมชันหมุน)
  function monthPaneHtml(year, month0, opts) {
    const o = opts || {};
    const pos = Number.isFinite(Number(o.pos)) ? Number(o.pos) : 0;
    const slot = Number.isFinite(Number(o.slot)) ? Number(o.slot) : pos;
    const side = pos !== 0;              // แผงข้าง (ซ้าย/ขวา) = เล็กกว่า ซ้อนหลัง กดแล้วหมุนเข้ามา
    const waiting = Math.abs(pos) >= 2;  // แผงรอนอกเวที = โปร่งใสเต็มที่ ไม่รับคลิก
    const label = monthLabel(year, month0);
    const first = isoOf(year, month0 + 1, 1);
    const gridStart = addDays(first, -dateOf(first).getDay());
    const cells = [];

    for (let i = 0; i < dateOf(first).getDay(); i += 1) {
      cells.push('<span class="cal-day is-blank"></span>');
    }
    const daysInMonth = new Date(year, month0 + 1, 0).getDate();
    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = isoOf(year, month0 + 1, day);
      // ช่องวันของแผงข้างกดไม่ได้และ tab ไปไม่ถึง — กันเผลอเลือกวันของเดือนที่ไม่ได้ดูอยู่
      cells.push(dayCellHtml(iso, daySummary(iso), side ? 'cal-day-side' : ''));
    }
    while (cells.length % 7 !== 0) cells.push('<span class="cal-day is-blank"></span>');

    const bookedDays = Object.keys(state.data ? state.data.days : {})
      .filter((iso) => { const q = splitISO(iso); return q.y === year && q.m === month0; }).length;

    return `
      <section class="cal-pane${side ? ' cal-pane-side' : ' cal-pane-center'}${waiting ? ' cal-pane-waiting' : ''}"
        data-month="${month0}" data-year="${year}" data-pos="${pos}" data-slot="${slot}"
        ${side && !waiting ? `data-cal-action="rotate" data-dir="${pos < 0 ? -1 : 1}" title="หมุนไปดู${escapeHtml(label)}"` : ''}
        aria-label="${escapeHtml(label)}"${waiting ? ' aria-hidden="true"' : ''}>
        <header class="cal-pane-head">
          <span class="cal-pane-month">${escapeHtml(monLong(month0))}</span>
          <span class="cal-pane-year">${yy(year)}</span>
          <span class="cal-pane-count">${bookedDays ? `มีจอง ${bookedDays} วัน` : 'ว่างทั้งเดือน'}</span>
          ${side && !waiting ? `<button type="button" class="cal-pane-rotate" data-cal-action="rotate"
            data-dir="${pos < 0 ? -1 : 1}" aria-label="หมุนไปดู${escapeHtml(label)}">ดูเดือนนี้</button>` : ''}
        </header>
        <div class="cal-dow-row">
          ${dowShortList().map((d) => `<span>${escapeHtml(d)}</span>`).join('')}
        </div>
        <div class="cal-pane-grid">${cells.join('')}</div>
      </section>`;
  }

  // ทิศทางที่กำลังหมุน: -1 = ย้อน · 0 = ไม่หมุน (เรนเดอร์นิ่ง ๆ) · 1 = ถัดไป
  let spinDir = 0;
  let spinToken = 0;
  let spinTimer = null;

  function renderCarousel() {
    const base = splitISO(state.anchorISO);
    const centerISO = isoOf(base.y, base.m + 1, 1);
    const panes = [];
    for (let off = -CAROUSEL_SPAN; off <= CAROUSEL_SPAN; off += 1) {
      const p = splitISO(addMonths(centerISO, off));
      // ตอนเริ่มเฟรม ให้ทุกแผงยืน "เยื้องไปทางทิศที่หมุน" หนึ่งช่อง
      // แล้วเฟรมถัดไปค่อยเลื่อนเข้าช่องจริง → เห็นเป็นประตูหมุน
      // (เลื่อนไปเดือนถัดไป = ของเดิมต้องไหลไปทางซ้าย จึงเริ่มที่ช่องขวากว่า)
      let slot = off + spinDir;
      if (slot > CAROUSEL_SPAN) slot = CAROUSEL_SPAN;
      if (slot < -CAROUSEL_SPAN) slot = -CAROUSEL_SPAN;
      panes.push(monthPaneHtml(p.y, p.m, { pos: off, slot }));
    }
    return panes.join('');
  }

  // ---- เรนเดอร์: มุมมองปี (ภาพรวมย่อ 12 เดือน) -----------------------------
  function renderYear() {
    const year = splitISO(state.anchorISO).y;
    const blocks = [];

    for (let m = 0; m < 12; m += 1) {
      const first = isoOf(year, m + 1, 1);
      const daysInMonth = new Date(year, m + 1, 0).getDate();
      const cells = [];
      for (let i = 0; i < dateOf(first).getDay(); i += 1) cells.push('<span class="cal-day cal-day-mini is-blank"></span>');
      for (let day = 1; day <= daysInMonth; day += 1) {
        const iso = isoOf(year, m + 1, day);
        cells.push(dayCellHtml(iso, daySummary(iso), 'cal-day-mini'));
      }
      const bookedDays = Object.keys(state.data.days)
        .filter((iso) => { const q = splitISO(iso); return q.y === year && q.m === m; }).length;

      blocks.push(`
        <div class="cal-mini">
          <div class="cal-mini-head">
            <span class="cal-mini-month">${escapeHtml(monShort(m))}</span>
            <span class="cal-mini-year">${yy(year)}</span>
            <button type="button" class="cal-mini-open" data-cal-action="open-month" data-month="${m}" data-year="${year}"
              title="เปิดดู ${escapeHtml(monthLabel(year, m))} แบบเต็ม">${bookedDays ? `${bookedDays} วัน` : 'ว่าง'}</button>
          </div>
          <div class="cal-mini-dow">
            ${dowShortList().map((d) => `<span>${escapeHtml(d)}</span>`).join('')}
          </div>
          <div class="cal-mini-grid">${cells.join('')}</div>
        </div>`);
    }

    return `
      <div class="cal-year-hint">
        ภาพรวมทั้งปี ${yy(year)} — แต่ละช่องคือหนึ่งวัน สีคือคนจอง
        กดปุ่มเดือนมุมขวาบนของช่องเพื่อดูเดือนนั้นแบบเต็ม หรือกดวันที่เพื่อดูใบงาน
      </div>
      ${blocks.join('')}`;
  }

  function renderGrid() {
    const wrap = document.getElementById('calGrid');
    const track = document.getElementById('calTrack');
    const yearGrid = document.getElementById('calYearGrid');
    const loading = document.getElementById('calLoading');
    if (!wrap || !track || !yearGrid || !loading) return;

    const hasData = !!state.data && state.data.ok === true;

    loading.hidden = !(state.loading || !hasData);
    if (state.loading) loading.textContent = 'กำลังโหลดข้อมูลปฏิทิน…';
    else if (!hasData) {
      loading.textContent = state.lastError ? state.lastError.short : 'ยังไม่มีข้อมูล';
      loading.classList.add('cal-loading-error');
    } else loading.classList.remove('cal-loading-error');

    track.hidden = state.view !== 'month' || !hasData;
    yearGrid.hidden = state.view !== 'year' || !hasData;
    // ⚠ ต้องคง cal-stage-main ไว้เสมอ
    // เดิมบรรทัดนี้เขียน className ทับทั้งดุ้น ทำให้ cal-stage-main (ที่มีอยู่ใน booking.html)
    // หลุดออกตั้งแต่เรนเดอร์แรก → #calGrid กลายเป็น flex item ที่ไม่มี flex:1 1 auto
    // สมัยยังเป็นรางเลื่อน 12 แผง มันยังมี "ความกว้างจากเนื้อหา" อยู่ จึงไม่เห็นความผิดปกติ
    // แต่พอเปลี่ยนเป็นประตูหมุน แผงทุกใบลอย absolute → เนื้อหาไม่กินที่ → ความกว้างยุบเหลือ 0
    // แล้ว overflow:hidden ของเวทีก็ตัดทุกอย่างทิ้ง = ปฏิทินหายไปทั้งแผง
    wrap.className = `cal-grid-wrap cal-view-${state.view} cal-stage-main`;

    if (!hasData) { track.innerHTML = ''; yearGrid.innerHTML = ''; return; }
    if (state.view === 'month') {
      track.className = 'cal-carousel';
      track.innerHTML = renderCarousel();
      track.setAttribute('data-year', String(splitISO(state.anchorISO).y));
      track.setAttribute('data-spin-dir', String(spinDir));
      settleCarousel();
    } else {
      yearGrid.innerHTML = renderYear();
    }
  }

  // ---- จัดเวทีประตูหมุน -----------------------------------------------------
  //
  // เดิมมุมนี้เป็นการ "เลื่อนราง" (scrollLeft) แต่ตอนนี้เดือนปัจจุบันถูกตรึงกลางเวทีเสมอ
  // จึงไม่มีการเลื่อนรางให้ซิงก์อีก — คงชื่อฟังก์ชันเดิมไว้เพราะมีจุดเรียกอยู่หลายที่
  function scrollToAnchorMonth() { sizeStage(); }

  // แผงทุกใบลอยอยู่ (position:absolute) เวทีจึงไม่มีความสูงจากเนื้อหา
  // ต้องวัดความสูงของแผงกลางมาตั้งให้เวทีเอง ไม่งั้นเดือน 5 แถวกับ 6 แถวจะสูงไม่เท่ากัน
  // และของข้างล่าง (แผงใบงาน) จะกระโดดขึ้นลงทุกครั้งที่เปลี่ยนเดือน
  function sizeStage() {
    const root = document.getElementById('calTrack');
    if (!root || !root.style || typeof root.querySelector !== 'function') return;
    const center = root.querySelector('.cal-pane[data-pos="0"]');
    const h = center ? Number(center.offsetHeight) : 0;
    // +14 = ขอบบนของแผง (2px) + padding ล่างของเวที (10px) + เผื่อขอบแผง 2px
    // ใช้ min-height ไม่ใช่ height เพราะ bootstrap ตั้ง box-sizing: border-box ทั้งโปรเจกต์
    // (height แบบ border-box จะหัก padding ออก ทำให้แผงกลางถูกตัดปลายเดือน)
    // และถ้าวัดไม่ได้ (h = 0) จะไม่แตะเลย ให้ความสูงสำรองใน CSS ทำงานต่อ
    if (Number.isFinite(h) && h > 0) root.style.minHeight = `${h + 14}px`;
  }

  // จบจังหวะหมุน: ขยับทุกแผงจาก slot เริ่มต้นเข้าช่องจริง แล้ว CSS transition จะหมุนให้เอง
  function settleCarousel() {
    const token = (spinToken += 1);
    const run = () => {
      if (token !== spinToken) return;            // มีการเรนเดอร์ใหม่แทรก → ยกเลิกรอบนี้
      spinDir = 0;
      const root = document.getElementById('calTrack');
      if (!root) return;
      if (root.setAttribute) root.setAttribute('data-spin-dir', '0');
      const panes = typeof root.querySelectorAll === 'function' ? root.querySelectorAll('.cal-pane') : [];
      (panes || []).forEach((el) => {
        if (!el || typeof el.getAttribute !== 'function') return;
        const pos = el.getAttribute('data-pos');
        if (pos !== null && pos !== undefined) el.setAttribute('data-slot', pos);
      });
      sizeStage();
    };
    // ต้องรอให้เบราว์เซอร์ "วาดเฟรมเริ่มต้น" ก่อน (ทุกแผงยังยืนเยื้องอยู่)
    // ถ้าตั้ง data-slot ทันทีในเฟรมเดียวกัน มันจะวาดแค่เฟรมสุดท้าย = ไม่เห็นการหมุนเลย
    // ใช้ rAF ซ้อนสองชั้นเพราะชั้นเดียวยังอาจรวมกับการวาดครั้งแรก
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(run));
    } else {
      clearTimeout(spinTimer);
      spinTimer = setTimeout(run, 24);
    }
  }

  // ---- เรนเดอร์: แผงใบงาน ---------------------------------------------------
  // iso = วันที่การ์ดนี้โชว์อยู่ (ใบงานเดียวทับได้หลายวัน จึงต้องบอกว่าดูวันไหนอยู่)
  function jobCardHtml(b, iso) {
    const person = personById(b.personId);
    const dim = state.personFilter && String(b.personId) !== state.personFilter;
    const pieces = (b.items || []).reduce((sum, it) => sum + Math.max(Number(it.quantity || 0), 0), 0);
    const bid = escapeHtml(String(b.id || ''));
    const dayISO = escapeHtml(String(iso || state.selectedISO || ''));
    // ผู้ใช้ขอ: "กดที่การ์ดแล้วจะแสดงหน้าที่เป็นรายการเต็มของงานที่เลือก"
    // ทั้งใบกดได้ (data-cal-action ผูกที่ document อยู่แล้ว) และมีปุ่มจริงไว้ให้กดด้วยคีย์บอร์ด
    return `
      <article class="cal-job is-clickable ${dim ? 'is-dim' : ''}"
        data-cal-action="open-job" data-job="${bid}" data-iso="${dayISO}" title="กดเพื่อดูรายการเต็ม"
        style="--pc:${escapeHtml(colorOfPerson(person))};--pc-soft:${escapeHtml(softColorOfPerson(person))};--pc-ink:${escapeHtml(inkColorOfPerson(person))}">
        <header class="cal-job-head">
          <span class="cal-job-dot"></span>
          <span class="cal-job-person">${escapeHtml(b.personName || person.name || 'ไม่ระบุชื่อ')}</span>
          <span class="cal-status cal-status-${escapeHtml(String(b.status || 'reserved'))}">${escapeHtml(bookingStatusLabel(b, iso))}</span>
        </header>
        <div class="cal-job-title">${escapeHtml(b.jobName || 'ไม่ระบุชื่องาน')}${b.clientName ? ` <span class="cal-job-client">· ${escapeHtml(b.clientName)}</span>` : ''}</div>
        ${b.jobLocation ? `<div class="cal-job-loc">📍 ${escapeHtml(b.jobLocation)}</div>` : ''}
        <table class="cal-job-items">
          <tbody>
            ${(b.items || []).map((it) => {
              const qty = Math.max(Number(it.quantity || 0) - Number(it.returnedQuantity || it.returned_quantity || 0), 0);
              return `<tr>
                <td class="cal-job-item-name">${escapeHtml(it.itemName || `#${it.itemId}`)}</td>
                <td class="cal-job-item-qty">${qty} ชิ้น</td>
                <td class="cal-job-item-stock">${it.stock === null || it.stock === undefined ? '<span class="cal-unknown">ไม่ระบุจำนวน</span>' : `มี ${escapeHtml(String(it.stock))}`}</td>
              </tr>`;
            }).join('') || '<tr><td colspan="3" class="cal-empty-line">ไม่มีรายการในใบนี้</td></tr>'}
          </tbody>
        </table>
        <footer class="cal-job-foot">
          <span>${(b.items || []).length} รายการ · ${pieces} ชิ้น</span>
          <span class="cal-job-code">${escapeHtml(String(b.id || '').slice(-6).toUpperCase())}</span>
          <button type="button" class="cal-job-open" data-cal-action="open-job" data-job="${bid}" data-iso="${dayISO}"
            title="กดเพื่อดูรายการเต็ม">กดเพื่อดูรายการเต็ม <span aria-hidden="true">&rarr;</span></button>
        </footer>
        ${b.note ? `<div class="cal-job-note">📝 ${escapeHtml(b.note)}</div>` : ''}
      </article>`;
  }

  // ==========================================================================
  // แผ่นรายละเอียดใบงาน — "หน้าที่เป็นรายการเต็มของงานที่เลือก"
  //
  // ผู้ใช้ขอ: "ในหน้าจอเมือกดเลือกวันมันจะมีการ์ดสีแสดงรายการย่อยของแต่ละคน
  //           อยากให้กดที่การ์ดแล้วจะแสดงหน้าที่เป็นรายการเต็มของงานที่เลือก"
  //
  // การ์ดในแผงวันโชว์ได้แค่ชื่อ + จำนวนย่อ ๆ ใบหนึ่งที่มีของ 8 ชิ้นจึงอ่านไม่ออก
  // แผ่นนี้กางให้เต็ม: หัวใบงาน (วัน · คนจอง · สถานะ · สถานที่ · รหัสใบจอง · หมายเหตุ)
  // + ตารางทุกรายการแยก "จอง / คืนแล้ว / ยังไม่คืน" และเทียบกับทั้งคลังของวันนั้น
  // (มีในคลัง · ติดจองรวมทุกใบ · เหลือจริงวันนี้) + ยอดรวม + วันอื่นที่ใบงานนี้ทับ
  //
  // เป็น "หน้า" จริงในความหมายที่เปิดลิงก์ได้: เปิดแผ่นแล้วเขียน ?date=<วัน>&job=<รหัสใบจอง>
  // ลง URL จึงส่งต่อ/บุ๊กมาร์กแล้วเปิดเจอใบงานเดิมเลย (ปิดแผ่นจะลบเฉพาะ job ทิ้ง)
  // ใช้โครง .bk-backdrop/.bk-panel ชุดเดียวกับฟอร์มจอง จึงได้ทั้งล็อกการเลื่อน
  // ปิดด้วย Esc / กดพื้นหลัง และ i18n แปลตาม (MutationObserver เห็นตอนที่แทรกเข้า body)
  // ==========================================================================
  let jobSheetEl = null;
  let jobSheetCtx = null;                 // { id, iso }

  // หาใบงานจากข้อมูลที่โหลดอยู่ — ดูวันที่ระบุก่อน แล้วค่อยกวาดทั้งช่วง
  // (เปิดจากลิงก์ ?job= โดยไม่มี ?date= ก็ยังเจอ เพราะใบงานหนึ่งทับได้หลายวัน)
  function findBooking(bookingId, iso) {
    const id = String(bookingId || '');
    const days = state.data && state.data.days ? state.data.days : null;
    if (!id || !days) return null;
    const all = Object.keys(days).sort();
    const order = iso && days[iso] ? [iso].concat(all.filter((x) => x !== iso)) : all;
    for (let i = 0; i < order.length; i += 1) {
      const list = (days[order[i]] && days[order[i]].bookings) || [];
      const hit = list.find((b) => String(b.id) === id);
      if (hit) return { booking: hit, iso: order[i] };
    }
    return null;
  }

  // งานหลายวันที่เก็บเป็นหลาย bookings จะมี group_ref เดียวกัน.
  // ใบค้างคืนแบบเดิมยังใช้ id เดียวและถูกนับทับวันตาม provider เช่นเดิม.
  function jobRowsOf(bookingId) {
    const id = String(bookingId || '');
    const days = state.data && state.data.days ? state.data.days : null;
    if (!id || !days) return [];
    const base = findBooking(id, '');
    if (!base) return [];
    const ref = base.booking.groupRef || base.booking.group_ref || '';
    return Object.keys(days).sort().flatMap((date) => ((days[date] && days[date].bookings) || [])
      .filter((booking) => String(booking.id) === id
        || (ref && String(booking.groupRef || booking.group_ref || '') === String(ref)))
      .map((booking) => ({ date, booking })));
  }

  function jobDaysOf(bookingId) {
    return [...new Set(jobRowsOf(bookingId).map((row) => row.date))];
  }

  function findJobForDay(bookingId, iso) {
    const base = findBooking(bookingId, iso);
    if (!base) return null;
    const ref = base.booking.groupRef || base.booking.group_ref || '';
    if (!ref || !state.data?.days?.[iso]) return base;
    const sameDay = (state.data.days[iso].bookings || []).find((b) => String(b.groupRef || b.group_ref || '') === String(ref));
    return sameDay ? { booking: sameDay, iso } : base;
  }

  function canEditBooking(b, iso) {
    if (!state.provider?.isLive || String(b?.status || '') !== 'reserved' || String(iso || '') < todayISO()) return false;
    const A = typeof window !== 'undefined' ? window.AdminAuth : null;
    if (!A) return false;
    let member = null;
    let loggedIn = false;
    let role = '';
    try { loggedIn = !!A.isLoggedIn?.(); role = String(A.getRole?.() || ''); member = A.getMember?.(); } catch (_) { return false; }
    if (!loggedIn || !member?.id) return false;
    return role === 'admin' || String(member.id) === String(b.personId || '');
  }

  function jobDetailHtml(b, iso) {
    const person = personById(b.personId);
    const lines = b.items || [];
    const rows = lines.map((it) => `<tr>
      <td class="cal-js-name"><span data-i18n-skip>${escapeHtml(it.itemName || `${it.itemType} id ${it.itemId}`)}</span></td>
      <td class="cal-js-num">${Math.max(Number(it.quantity || 0), 0)}</td>
    </tr>`).join('');
    const days = jobDaysOf(b.id);
    const daysHtml = days.length > 1
      ? `<div class="cal-js-days">
           <span class="cal-js-days-label">ใบงานนี้ยังทับวันอื่นอีก</span>
           ${days.map((d) => `<button type="button" class="cal-js-day-chip${d === iso ? ' is-on' : ''}"
             data-job-day="${escapeHtml(d)}" title="${escapeHtml(thDateLong(d))}" data-i18n-skip>${escapeHtml(thDateShort(d))}</button>`).join('')}
         </div>`
      : '';

    return `
      <div class="cal-js-top" style="--pc:${escapeHtml(colorOfPerson(person))};--pc-soft:${escapeHtml(softColorOfPerson(person))};--pc-ink:${escapeHtml(inkColorOfPerson(person))}">
        <div class="cal-js-jobname" data-i18n-skip>${escapeHtml(b.jobName || 'ไม่ระบุชื่องาน')}</div>
        <dl class="cal-js-meta">
          <div><dt>วันที่</dt><dd>${escapeHtml(thDateLong(iso))}</dd></div>
          <div><dt>ผู้จอง</dt><dd><i class="cal-js-dot" style="background:${escapeHtml(colorOfPerson(person))}"></i>
            <span data-i18n-skip>${escapeHtml(b.personName || person.name || 'ไม่ระบุชื่อ')}</span>
            ${b.personCode ? `<span class="cal-js-code" data-i18n-skip>${escapeHtml(b.personCode)}</span>` : ''}</dd></div>
          <div><dt>ชื่องาน</dt><dd data-i18n-skip>${escapeHtml(b.jobName || 'ไม่ระบุชื่องาน')}</dd></div>
          <div><dt>ชื่อลูกค้า</dt><dd data-i18n-skip>${escapeHtml(b.clientName || 'ไม่ระบุชื่อลูกค้า')}</dd></div>
          <div><dt>สถานะ</dt><dd><span class="cal-status cal-status-${escapeHtml(String(b.status || 'reserved'))}">${escapeHtml(bookingStatusLabel(b, iso))}</span></dd></div>
          ${b.jobLocation ? `<div><dt>สถานที่</dt><dd data-i18n-skip>${escapeHtml(b.jobLocation)}</dd></div>` : ''}
          <div><dt>รหัสใบจอง</dt><dd class="cal-js-code" data-i18n-skip>${escapeHtml(String(b.id || ''))}</dd></div>
          ${b.note ? `<div class="cal-js-meta-wide"><dt>หมายเหตุ</dt><dd data-i18n-skip>${escapeHtml(b.note)}</dd></div>` : ''}
        </dl>
        ${daysHtml}
      </div>
      <div class="cal-js-list-title">รายการในใบงานนี้</div>
      <div class="table-responsive">
        <table class="table table-sm cal-js-table">
          <colgroup><col><col class="cal-js-qty-col"></colgroup>
          <thead><tr><th>รายการ</th><th class="cal-js-qty-head">จำนวนที่จอง</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="2" class="cal-empty-line">ไม่มีรายการในใบนี้</td></tr>'}</tbody>
        </table>
      </div>`;
  }

  // เขียน ?date=&job= ลง URL ตอนเปิด (และลบ job ตอนปิด) — พารามิเตอร์อื่นคงไว้ครบ
  function syncJobUrl() {
    if (typeof window === 'undefined' || !window.history || !window.history.replaceState) return;
    try {
      const qs = new URLSearchParams(window.location.search || '');
      if (jobSheetCtx) { qs.set('date', jobSheetCtx.iso); qs.set('job', jobSheetCtx.id); }
      else qs.delete('job');
      const q = qs.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${q ? `?${q}` : ''}${window.location.hash || ''}`);
    } catch (e) { /* file:// หรือเบราว์เซอร์เก่า — ข้ามเงียบ ๆ */ }
  }

  function renderJobSheet() {
    if (!jobSheetEl || !jobSheetCtx) return;
    const body = jobSheetEl.querySelector('[data-job-body]');
    if (!body) return;
    const hit = findBooking(jobSheetCtx.id, jobSheetCtx.iso);
    if (!hit) {
      body.innerHTML = '<div class="cal-empty-line">ไม่พบใบงานนี้ในข้อมูลที่โหลดอยู่</div>';
      return;
    }
    jobSheetCtx = { id: jobSheetCtx.id, iso: hit.iso };
    body.innerHTML = jobDetailHtml(hit.booking, hit.iso);
    const editButton = jobSheetEl.querySelector('[data-cal-action="edit-job"]');
    if (editButton) editButton.remove();
    const footer = jobSheetEl.querySelector('.bk-foot');
    if (footer && canEditBooking(hit.booking, hit.iso)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-link btn-sm cal-js-edit-link';
      button.textContent = '(แก้ไข)';
      button.setAttribute('data-cal-action', 'edit-job');
      button.setAttribute('data-job', String(hit.booking.id || ''));
      button.setAttribute('data-iso', String(hit.iso || ''));
      const close = footer.querySelector('[data-job-close]');
      if (typeof footer.insertBefore === 'function') footer.insertBefore(button, close || null);
      else footer.appendChild(button);
    }
  }

  function bindJobSheet() {
    if (!jobSheetEl || jobSheetEl.__jobBound) return;
    jobSheetEl.__jobBound = true;
    jobSheetEl.addEventListener('click', (ev) => {
      const t = ev.target;
      if (!t || typeof t.closest !== 'function') return;
      if (t.closest('[data-job-close]') || (t === jobSheetEl && jobSheetEl.dataset.backdropClose === '1')) {
        ev.preventDefault(); closeJob(); return;
      }
      const editBtn = t.closest('[data-cal-action="edit-job"]');
      if (editBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        openBookingEdit(editBtn.getAttribute('data-job'), editBtn.getAttribute('data-iso'));
        return;
      }
      // กดวันอื่นของใบงานเดียวกัน -> สลับทั้งแผ่นไปดูวันนั้น (ตัวเลข "วันนี้" เปลี่ยนตาม)
      const dayBtn = t.closest('[data-job-day]');
      if (dayBtn && jobSheetCtx) {
        ev.preventDefault();
        const iso = dayBtn.getAttribute('data-job-day');
        if (iso) {
          const dayHit = findJobForDay(jobSheetCtx.id, iso);
          if (dayHit) jobSheetCtx = { id: String(dayHit.booking.id), iso };
          renderJobSheet();
          syncJobUrl();
          if (state.selectedISO !== iso) { state.selectedISO = iso; renderAll(); }
        }
      }
    });
    jobSheetEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();      // ห้ามลามไปถึง document ไม่งั้นแผงวันข้างล่างจะปิดตาม
        closeJob();
      }
    });
  }

  function openJob(bookingId, iso) {
    const hit = findBooking(bookingId, iso);
    if (!hit) return false;
    jobSheetCtx = { id: String(hit.booking.id), iso: hit.iso };
    // ให้แผงข้างล่างตรงกับใบงานที่เปิด — ปิดแผ่นแล้วยังดูวันนั้นต่อได้
    if (state.selectedISO !== hit.iso) { state.selectedISO = hit.iso; renderAll(); }
    if (!jobSheetEl) {
      jobSheetEl = document.createElement('div');
      jobSheetEl.className = 'bk-backdrop cal-jobsheet';
      jobSheetEl.dataset.backdropClose = '1';
      jobSheetEl.innerHTML = `<div class="bk-panel" role="dialog" aria-modal="true" aria-labelledby="calJobSheetTitle">
        <div class="bk-head">
          <h3 id="calJobSheetTitle" data-job-title>รายการเต็มของใบงาน</h3>
          <button type="button" class="bk-x" data-job-close aria-label="ปิด">×</button>
        </div>
        <div class="bk-body cal-js-body" data-job-body></div>
        <div class="bk-foot">
          <span class="bk-foot-note">กด Esc เพื่อปิด</span>
          <button type="button" class="btn btn-outline-secondary btn-sm" data-job-close>ปิด</button>
        </div>
      </div>`;
      document.body.appendChild(jobSheetEl);
      bindJobSheet();
    }
    renderJobSheet();
    document.body.classList.add('bk-open');
    syncJobUrl();
    return true;
  }

  function closeJob() {
    if (!jobSheetEl) return;
    const el = jobSheetEl;
    jobSheetEl = null;
    jobSheetCtx = null;
    if (el.parentNode) el.parentNode.removeChild(el);
    // คลาสล็อกการเลื่อนใช้ร่วมกับฟอร์มจอง — ถ้าฟอร์มยังเปิดอยู่ห้ามปลด
    if (typeof document !== 'undefined' && !document.querySelector('.bk-backdrop')) {
      document.body.classList.remove('bk-open');
    }
    syncJobUrl();
  }

  // เปิดจากลิงก์ booking.html?date=2026-12-05&job=<id> (เรียกหลังข้อมูลโหลดเสร็จ)
  function openJobFromUrl() {
    if (typeof window === 'undefined' || !window.location) return false;
    let id = '';
    let iso = '';
    try {
      const qs = new URLSearchParams(window.location.search || '');
      id = String(qs.get('job') || '');
      iso = String(qs.get('date') || '');
    } catch (e) { return false; }
    if (!id) return false;
    return openJob(id, /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : (state.selectedISO || ''));
  }

  function dayTotalTableHtml(s) {
    if (!s.items.length) return '';
    const rows = s.items.slice().sort((a, b) => {
      if (!!a.shortage !== !!b.shortage) return a.shortage ? -1 : 1;
      if (a.soldOut !== b.soldOut) return a.soldOut ? -1 : 1;
      if (a.stockUnknown !== b.stockUnknown) return a.stockUnknown ? 1 : -1;
      const ra = a.available === null ? 9999 : a.available;
      const rb = b.available === null ? 9999 : b.available;
      return ra - rb || String(a.itemName).localeCompare(String(b.itemName), 'th');
    });
    return `
      <div class="cal-total">
        <div class="cal-total-title">รวมทุกใบจองของวันนั้น — ของเหลือเท่าไหร่</div>
        <div class="cal-total-note">วันนี้มี ${s.peopleCount} คนจอง ยอดด้านล่างหักของทุกใบแล้ว จึงเห็นจริงว่าเหลือให้คนอื่นอีกเท่าไหร่</div>
        <div class="table-responsive">
          <table class="table table-sm cal-total-table">
            <thead>
              <tr><th>รายการ</th><th class="text-end">มี</th><th class="text-end">ติดจอง</th><th class="text-end">เหลือ</th><th>สถานะ</th><th>ใครจอง</th></tr>
            </thead>
            <tbody>
              ${rows.map((r) => `<tr class="${r.shortage ? 'row-sold-out row-shortage' : ''} ${r.stockUnknown ? 'row-unknown' : ''}">
                <td>${escapeHtml(r.itemName)}</td>
                <td class="text-end">${r.stock === null ? '—' : escapeHtml(String(r.stock))}</td>
                <td class="text-end">${r.booked}</td>
                <td class="text-end"><strong>${r.available === null ? '—' : r.available}</strong></td>
                <td>${r.stockUnknown
                  ? '<span class="cal-tag cal-tag-unknown">ยังไม่ระบุจำนวน — จองไม่ได้</span>'
                  : r.shortage
                    ? `<span class="cal-tag cal-tag-shortage">ขาด ${r.shortage} ชิ้น</span>${r.repairCount ? `<div class="cal-shortage-reason">ส่งซ่อม ${r.repairCount} ชิ้น${r.repairs.map((repair) => [repair.symptom, repair.note].filter(Boolean).join(' — ')).filter(Boolean).map((text) => ` · ${escapeHtml(text)}`).join('')}</div>` : ''}`
                    : r.soldOut
                      ? '<span class="cal-tag cal-tag-full">หมดแล้ว</span>'
                      : r.available !== null && r.stock !== null && r.available <= Math.max(1, Math.floor(r.stock * 0.25))
                      ? '<span class="cal-tag cal-tag-tight">เหลือน้อย</span>'
                      : '<span class="cal-tag cal-tag-ok">ยังเหลือ</span>'}</td>
                <td class="cal-total-who">${r.people.map((pid) => `<i class="cal-who-dot" style="background:${escapeHtml(colorOf(pid))}" title="${escapeHtml(personById(pid).name || pid)}"></i>`).join('')}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // ---- ใครกดจองได้บ้าง (อ่านจาก AdminAuth — ไม่เดา ไม่เปิดให้กดแล้วพัง) -------
  function bookingCapability() {
    const A = typeof window !== 'undefined' ? window.AdminAuth : null;
    if (!A || typeof A.isLoggedIn !== 'function') {
      return { ready: false, isAdmin: false, reason: 'ยังโหลดระบบเข้าสู่ระบบไม่ได้', href: 'admin.html' };
    }
    let loggedIn = false;
    let role = '';
    let member = null;
    try { loggedIn = !!A.isLoggedIn(); } catch (e) { loggedIn = false; }
    try { role = String(A.getRole() || ''); } catch (e) { role = ''; }
    try { member = A.getMember ? A.getMember() : null; } catch (e) { member = null; }

    if (!loggedIn) return { ready: false, isAdmin: false, reason: 'ต้องเข้าสู่ระบบก่อนจองอุปกรณ์', href: 'admin.html' };
    if (!role) return { ready: false, isAdmin: false, reason: 'ยังไม่ทราบสิทธิ์ของบัญชีนี้', href: 'admin.html' };
    if (!member || !member.id) {
      return { ready: false, isAdmin: role === 'admin', reason: 'ไม่พบบัญชีของคุณในตาราง members — ให้ admin เพิ่มรายชื่อก่อน', href: 'admin.html' };
    }
    return { ready: true, isAdmin: role === 'admin', reason: '', href: '' };
  }

  function bookDayButtonHtml(iso) {
    const cap = bookingCapability();
    const demoMode = !state.provider || state.provider.id !== 'live';
    if (!cap.ready) {
      return `<a class="btn btn-outline-dark btn-sm" href="${escapeHtml(cap.href)}"
        title="${escapeHtml(cap.reason)}">จองของวันนี้ — ต้องเข้าสู่ระบบ</a>`;
    }
    const title = demoMode
      ? 'ปฏิทินด้านบนกำลังแสดงข้อมูลตัวอย่าง แต่ใบจองนี้จะบันทึกลงฐานข้อมูลจริง'
      : 'เปิดฟอร์มสร้างใบจองของวันนั้น';
    return `<button type="button" class="btn btn-dark btn-sm" data-cal-action="book-day" data-iso="${escapeHtml(iso)}"
      title="${escapeHtml(title)}">จองของวันนี้</button>`;
  }

  function shortageNoticeHtml(s) {
    const affected = (s.shortageItems || []);
    if (!affected.length) return '';
    return `<div class="cal-repair-shortage" role="alert">
      <strong>⚠ อุปกรณ์ในใบจองวันนี้มีไม่พอ — ขาดรวม ${affected.reduce((sum, item) => sum + item.shortage, 0)} ชิ้น</strong>
      ${state.data?.repairReadFailed ? '<div class="cal-shortage-reason">โหลดรายละเอียดงานซ่อมไม่สำเร็จ — ตรวจสาเหตุในหน้ารายการซ่อม</div>' : ''}
      <ul class="mb-0 mt-1">${affected.map((item) => {
        const reason = item.repairs.map((repair) => [repair.symptom, repair.note].filter(Boolean).join(' — ')).filter(Boolean).join('; ');
        const jobs = item.jobs.map((job) => job.name).filter(Boolean);
        return `<li><strong>${escapeHtml(item.itemName)}</strong> ขาด ${item.shortage} ชิ้น${item.repairCount
          ? ` · ส่งซ่อม/งดใช้ ${item.repairCount} ชิ้น${reason ? ` — ${escapeHtml(reason)}` : ''}`
          : ' · จำนวนพร้อมใช้น้อยกว่ายอดจอง'}${jobs.length ? `<div class="cal-shortage-jobs">ใบงานที่ใช้รายการนี้: ${jobs.map(escapeHtml).join(', ')}</div>` : ''}</li>`;
      }).join('')}</ul>
      <div class="cal-shortage-action">ควรประสานยืมอุปกรณ์หรือปรับใบจองก่อนถึงวันงาน</div>
    </div>`;
  }

  function selectedDayHtml(s) {
    const shown = visibleBookings(s);
    return `
      <div class="cal-detail-head">
        <div>
          <div class="cal-detail-date">${escapeHtml(thDateLong(s.iso))}</div>
          <div class="cal-detail-meta">
            ${s.bookingCount ? `${s.bookingCount} ใบงาน · ${s.peopleCount} คน · ${s.itemCount} รายการ · ${s.qtyTotal} ชิ้น` : 'ไม่มีใบจองวันนี้ — ของว่างทั้งหมด'}
          </div>
        </div>
        <div class="cal-detail-actions">
          ${bookDayButtonHtml(s.iso)}
          <a class="btn btn-outline-dark btn-sm" href="inventory.html">Inventory วันนี้</a>
          <button type="button" class="btn btn-outline-secondary btn-sm" data-cal-action="close-detail">ปิด</button>
        </div>
      </div>

      ${shortageNoticeHtml(s)}
      ${s.bookingCount && !shown.length ? '<div class="cal-empty-line">วันนี้ไม่มีใบงานของคนที่คุณกรองไว้</div>' : ''}
      <div class="cal-job-grid">${shown.map((b) => jobCardHtml(b, s.iso)).join('')}</div>
      ${s.bookingCount > shown.length && state.personFilter ? `<div class="cal-detail-more">วันนั้นมีอีก ${s.bookingCount - shown.length} ใบงานของคนอื่น — <button type="button" class="btn btn-sm btn-link p-0" data-cal-action="clear-filter">ดูทุกคน</button></div>` : ''}
      ${dayTotalTableHtml(s)}
      ${state.unknownStockCount ? `<div class="cal-unknown-note">ℹ️ คลังนี้มีอีก <strong>${state.unknownStockCount}</strong> รายการที่ยังไม่ระบุจำนวนในสต็อก → จองไม่ได้ ต้องให้ admin เติมจำนวนก่อน</div>` : ''}`;
  }

  function rangeSummaryHtml() {
    const isos = Object.keys(state.data.days).sort();
    const soldOutByDay = isos.map((iso) => ({ iso, s: daySummary(iso) }))
      .filter((x) => x.s.soldOutItems.length || x.s.shortageItems.length)
      .sort((a, b) => b.s.shortageItems.length - a.s.shortageItems.length || b.s.soldOutItems.length - a.s.soldOutItems.length)
      .slice(0, 8);

    const upcoming = isos.filter((iso) => dayDiff(todayISO(), iso) >= 0).slice(0, 12);

    return `
      <div class="cal-detail-head">
        <div>
          <div class="cal-detail-date">ภาพรวม ${escapeHtml(rangeTitle())}</div>
          <div class="cal-detail-meta">กดวันที่บนปฏิทินเพื่อดูใบงานของวันนั้น</div>
        </div>
      </div>

      <div class="cal-columns">
        <div class="cal-block">
          <div class="cal-block-title">🔴 วันที่ของไม่พอ/มีของหมด</div>
          ${soldOutByDay.length ? `<ul class="cal-list">${soldOutByDay.map((x) => `
            <li><button type="button" class="cal-link" data-cal-action="select" data-iso="${escapeHtml(x.iso)}">${escapeHtml(thDateShort(x.iso))}</button>
              <span class="cal-list-sub">${x.s.shortageItems.length ? escapeHtml(x.s.shortageItems.map((i) => `${i.itemName} ขาด ${i.shortage}${i.repairCount ? ` (ซ่อม ${i.repairCount})` : ''}`).join(' · ')) : `${x.s.soldOutItems.length} รายการหมด` } · ${x.s.bookingCount} ใบงาน</span></li>`).join('')}</ul>`
            : '<div class="cal-empty-line">ไม่มีวันไหนที่ยอดจองเกินของพร้อมใช้</div>'}
        </div>

        <div class="cal-block">
          <div class="cal-block-title">📅 วันถัดไปที่มีการจอง</div>
          ${upcoming.length ? `<div class="cal-day-chips">${upcoming.map((iso) => {
            const s = daySummary(iso);
            return `<button type="button" class="cal-day-chip ${s.shortageItems.length ? 'is-full is-shortage' : s.soldOutItems.length ? 'is-full' : ''}" data-cal-action="select" data-iso="${escapeHtml(iso)}"
              title="${escapeHtml(`${thDateLong(iso)} — ${s.bookingCount} ใบงาน${s.shortageItems.length ? ` · ของขาด ${s.shortageItems.map((i) => `${i.itemName} ${i.shortage} ชิ้น`).join(', ')}` : ''}`)}">
              <span class="cal-day-chip-date">${escapeHtml(thDateShort(iso))}</span>
              <span class="cal-day-chip-dots">${s.personIds.slice(0, 4).map((id) => `<i style="background:${escapeHtml(colorOf(id))}"></i>`).join('')}</span>
              <span class="cal-day-chip-count">${s.bookingCount}</span>
            </button>`;
          }).join('')}</div>` : '<div class="cal-empty-line">ยังไม่มีใบจองล่วงหน้า</div>'}
        </div>
      </div>`;
  }

  function renderDetail() {
    const box = document.getElementById('calDetail');
    if (!box) return;

    if (state.loading || !state.data || !state.data.ok) {
      box.innerHTML = '';
      box.hidden = true;
      return;
    }

    box.hidden = false;
    box.innerHTML = state.selectedISO ? selectedDayHtml(daySummary(state.selectedISO)) : rangeSummaryHtml();
  }

  // ---- เรนเดอร์ทั้งหมด ------------------------------------------------------
  function renderAll() {
    renderBanner();
    renderToolbar();
    renderStageArrows();
    renderStats();
    renderLegend();
    renderGrid();
    renderDetail();
  }

  // ---- การควบคุม ------------------------------------------------------------
  function setView(view) {
    if (!['month', 'year'].includes(view)) return;
    state.view = view;
    spinDir = 0;                            // สลับมุมมองไม่ใช่การหมุน ไม่ต้องมีแอนิเมชัน
    renderAll();
    if (view === 'month') scrollToAnchorMonth();
  }

  function step(direction) {
    if (state.view === 'year') {
      state.anchorISO = addYears(state.anchorISO, direction);
      ensureData();
      return;
    }
    const next = addMonths(state.anchorISO, direction);
    const yearChanged = splitISO(next).y !== splitISO(state.anchorISO).y;
    state.anchorISO = next;
    spinDir = direction > 0 ? 1 : -1;       // ให้ประตูหมุนไปทางเดียวกับที่กด
    if (yearChanged) ensureData();          // ข้ามปี → โหลดข้อมูลปีใหม่
    else renderAll();
  }

  function goToday() {
    state.anchorISO = todayISO();
    state.selectedISO = todayISO();
    spinDir = 0;                            // กระโดดข้ามหลายเดือน → หมุนทีละช่องจะดูมั่ว
    if (state.view === 'year') { ensureData(); return; }
    renderAll();
    scrollToAnchorMonth();
  }

  function goTo(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return;
    const yearChanged = splitISO(iso).y !== splitISO(state.anchorISO).y;
    state.anchorISO = iso;
    state.selectedISO = iso;
    spinDir = 0;
    if (yearChanged || state.view === 'year') ensureData();
    else { renderAll(); scrollToAnchorMonth(); }
  }

  function selectDay(iso) {
    state.selectedISO = iso;
    if (splitISO(iso).y !== splitISO(state.anchorISO).y) { state.anchorISO = iso; ensureData(); return; }
    renderAll();
    const detail = document.getElementById('calDetail');
    if (detail && typeof detail.scrollIntoView === 'function') {
      detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function closeDetail() {
    state.selectedISO = null;
    renderAll();
  }

  function setFilter(personId) {
    state.personFilter = state.personFilter === personId ? null : personId;
    renderAll();
  }

  function clearFilter() {
    state.personFilter = null;
    renderAll();
  }

  function openMonth(month, year) {
    state.view = 'month';
    state.anchorISO = isoOf(Number(year), Number(month) + 1, 1);
    if (splitISO(state.anchorISO).y !== (state.data && state.data.year)) ensureData();
    else { renderAll(); scrollToAnchorMonth(true); }
  }

  async function setProvider(provider) {
    if (!provider) return;
    state.provider = provider;
    state.yearCache.clear();
    state.data = null;
    state.lastError = null;
    state.hueById.clear();
    document.querySelectorAll('[data-cal-source]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-cal-source') === provider.id);
    });
    await ensureData();
  }

  // ---- ผูกเหตุการณ์ --------------------------------------------------------
  // เปิดฟอร์มสร้างใบจองจริงของวันนั้น แล้วให้ปฏิทินดึงข้อมูลใหม่เมื่อบันทึกเสร็จ
  function openBookingForm(iso) {
    const F = typeof window !== 'undefined' ? window.BookingForm : null;
    if (!F || typeof F.open !== 'function') {
      state.lastError = {
        short: 'ยังโหลดฟอร์มจองไม่ได้',
        detail: 'window.BookingForm ไม่มีอยู่ — js/booking-form.js ยังไม่ได้ถูกโหลดในหน้านี้',
        hint: 'ตรวจว่า booking.html มี <script src="js/booking-form.js"> อยู่ก่อน js/booking-calendar.js',
      };
      renderAll();
      return Promise.resolve(false);
    }
    const demoMode = !state.provider || state.provider.id !== 'live';
    return F.open({
      date: iso,
      demoContext: demoMode,
      onSaved: () => { refresh(); },
    });
  }

  function openBookingEdit(bookingId, iso) {
    const hit = findJobForDay(bookingId, iso || state.selectedISO);
    if (!hit || !canEditBooking(hit.booking, hit.iso)) return false;
    const F = typeof window !== 'undefined' ? window.BookingForm : null;
    if (!F || typeof F.open !== 'function') return false;
    const b = hit.booking;
    const items = (b.items || []).map((it) => ({
      itemType: it.itemType === 'accessory' ? 'accessory' : 'fixture',
      itemId: Number(it.itemId),
      itemName: it.itemName || `item ${it.itemId}`,
      quantity: Math.max(Number(it.quantity || 0), 1),
      note: it.note || '',
    }));
    const relatedRows = jobRowsOf(b.id).filter((row) => row.booking.status === 'reserved' && row.date >= todayISO());
    const editDates = relatedRows.length ? relatedRows.map((row) => row.date) : [hit.iso];
    const originalItemsByDate = relatedRows.map(({ date, booking }) => ({
      date,
      items: (booking.items || []).map((item) => ({
        itemType: item.itemType === 'accessory' ? 'accessory' : 'fixture',
        itemId: Number(item.itemId),
        quantity: Math.max(Number(item.quantity || 0), 0),
      })),
    }));
    closeJob();
    return F.open({
      editBookingId: String(b.id),
      editDates,
      originalItemsByDate,
      date: hit.iso,
      jobName: b.jobName || '',
      clientName: b.clientName || '',
      jobLocation: b.jobLocation || '',
      note: b.note || '',
      items,
      onSaved: () => { refresh(); },
    });
  }

  // ล้างแคชแล้วดึงข้อมูลปีนั้นใหม่ — เรียกหลังบันทึก/ยกเลิกใบจอง
  function refresh() {
    state.yearCache.clear();
    state.hueById.clear();
    if (state.provider && typeof state.provider.resetCache === 'function') state.provider.resetCache();
    return ensureData();
  }

  function bindEvents() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (event) => {
        if (event.key === 'lighting-gh-repair-change') refresh();
      });
      window.addEventListener('pageshow', (event) => {
        if (event.persisted) refresh();
      });
    }
    document.addEventListener('click', (event) => {
      const el = event.target.closest ? event.target.closest('[data-cal-action]') : null;
      if (!el) return;
      const action = el.getAttribute('data-cal-action');
      const iso = el.getAttribute('data-iso');
      if (action === 'select' && iso) { event.preventDefault(); selectDay(iso); }
      else if (action === 'open-month') { event.preventDefault(); openMonth(el.getAttribute('data-month'), el.getAttribute('data-year')); }
      else if (action === 'filter') { event.preventDefault(); setFilter(el.getAttribute('data-person')); }
      else if (action === 'clear-filter') { event.preventDefault(); clearFilter(); }
      else if (action === 'close-detail') { event.preventDefault(); closeDetail(); }
      else if (action === 'book-day' && iso) { event.preventDefault(); openBookingForm(iso); }
      // กดการ์ดใบงาน (หรือปุ่มบนการ์ด) -> เปิดแผ่นรายการเต็มของใบงานนั้น
      else if (action === 'open-job') {
        event.preventDefault();
        openJob(el.getAttribute('data-job'), el.getAttribute('data-iso') || state.selectedISO);
      }
      // กดแผงเดือนข้าง ๆ (ซ้าย/ขวา) = หมุนเดือนนั้นเข้ามาตรงกลาง
      else if (action === 'rotate') { event.preventDefault(); step(Number(el.getAttribute('data-dir')) === -1 ? -1 : 1); }
    });

    const on = (id, type, handler, opts) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener(type, handler, opts);
    };

    on('calViewMonth', 'click', () => setView('month'));
    on('calViewYear', 'click', () => setView('year'));
    on('calPrev', 'click', () => step(-1));
    on('calNext', 'click', () => step(1));
    // ลูกศรใหญ่ข้างปฏิทิน — ทำหน้าที่เดียวกับ ‹ › ในแถบเครื่องมือ แต่เห็นชัดกว่า
    on('calPrevMonth', 'click', () => step(-1));
    on('calNextMonth', 'click', () => step(1));
    on('calToday', 'click', () => goToday());
    on('calJump', 'change', (e) => goTo(e.target.value));

    // ---- วัดความสูงเวทีใหม่เมื่อขนาดจอหรือฟอนต์เปลี่ยน ----
    // แผงเดือนทุกใบลอย absolute เวทีจึงไม่มีความสูงจากเนื้อหา ต้องวัดจากแผงกลางเอง
    // แต่หมุนจอโทรศัพท์ / ย่อขยายหน้าต่าง / ฟอนต์ไทยโหลดเสร็จ ล้วนทำให้แผงสูงขึ้นหรือเตี้ยลง
    // ถ้าวัดครั้งเดียวตอนเรนเดอร์ เดือนที่มี 6 แถวจะถูกล้นแล้วโดน overflow:hidden ตัดแถวล่างหาย
    let sizeTimer = null;
    const scheduleSize = () => { clearTimeout(sizeTimer); sizeTimer = setTimeout(sizeStage, 120); };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', scheduleSize);
      window.addEventListener('orientationchange', scheduleSize);
    }
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready
      && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(() => sizeStage()).catch(() => { /* ไม่เป็นไร */ });
    }

    document.querySelectorAll('[data-cal-source]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const which = btn.getAttribute('data-cal-source');
        if (which === 'live' && typeof window !== 'undefined' && window.BookingLiveProvider) setProvider(window.BookingLiveProvider);
        else if (which === 'demo' && typeof window !== 'undefined' && window.BookingDemoProvider) setProvider(window.BookingDemoProvider);
      });
    });

    // เปลี่ยนเดือนด้วยปุ่มลูกศรซ้าย/ขวาเท่านั้น — ไม่ผูก drag หรือ wheel กับปฏิทิน.

    // ลูกศรซ้าย/ขวา เลื่อนเดือนได้ · T = วันนี้
    document.addEventListener('keydown', (event) => {
      const tag = String((event.target && event.target.tagName) || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      // แผ่นรายการเต็มของใบงานเปิดอยู่ -> Esc ปิด "แผ่น" ไม่ใช่ปิดแผงวันข้างล่าง
      // และห้าม ← → / t ไปหมุนเดือนหรือกระโดดวันข้างหลังขณะกำลังอ่านรายการอยู่
      if (jobSheetEl) {
        if (event.key === 'Escape') { event.preventDefault(); closeJob(); }
        return;
      }
      if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
      else if (event.key === 't' || event.key === 'T') goToday();
      else if (event.key === 'Escape') closeDetail();
    });
  }

  function init(options = {}) {
    const provider = options.provider || (typeof window !== 'undefined' ? window.BookingDemoProvider : null);
    state.provider = provider || null;
    state.view = ['month', 'year'].includes(options.view) ? options.view : 'month';
    state.anchorISO = /^\d{4}-\d{2}-\d{2}$/.test(String(options.today || '')) ? options.today : todayISO();
    state.selectedISO = null;
    bindEvents();
    document.querySelectorAll('[data-cal-source]').forEach((btn) => {
      btn.classList.toggle('active', state.provider && btn.getAttribute('data-cal-source') === state.provider.id);
    });
    const loading = ensureData();
    // เปิดใบงานจากลิงก์ ?job= — ต้องรอข้อมูลโหลดเสร็จก่อน ไม่งั้นหาใบงานไม่เจอ
    // (ไม่ return promise ใหม่ เพื่อคงค่าที่ init() เคยคืนไว้ให้เทสต์เดิม)
    if (loading && typeof loading.then === 'function') {
      loading.then(() => { openJobFromUrl(); }, () => { openJobFromUrl(); });
    } else openJobFromUrl();
    return loading;
  }

  return {
    init,
    setView,
    step,                       // หมุนประตูหมุนไป 1 เดือน (-1 ย้อน · 1 ถัดไป)
    setProvider,
    goTo,
    goToday,
    selectDay,
    closeDetail,
    openMonth,
    openBookingForm,
    openBookingEdit,
    refresh,
    openJob,                    // เปิดแผ่นรายการเต็มของใบงาน (id + วันที่ดูอยู่)
    closeJob,
    // เปิดให้เทสต์/หน้าเว็บถามได้ว่าแผ่นเปิดอยู่ไหม และกำลังดูใบไหนวันไหน
    _jobSheet: {
      isOpen: () => !!jobSheetEl,
      current: () => (jobSheetCtx ? { ...jobSheetCtx } : null),
      element: () => jobSheetEl,
    },
    // เปิดให้เทสต์เรียกดูได้
    _state: state,
    _helpers: {
      isoOf, toISO, addDays, addMonths, addYears, splitISO, dayDiff,
      thDateLong, thDateShort, thYear, monthLabel,
      hueAt, hueFromKey, hueOfPerson, colorOf, colorOfPerson, shortName, escapeHtml,
      summarizeDay, dayDotsHtml, conicStyle, personIdsOf, dayCellHtml, monthPaneHtml,
      rangeTitle, todayISO, renderStageArrows, renderYear, MAX_DOTS,
      renderCarousel, CAROUSEL_SPAN, sizeStage, settleCarousel,
      bookingCapability, bookDayButtonHtml, canEditBooking,
      jobCardHtml, jobDetailHtml, findBooking, findJobForDay, jobDaysOf, openJobFromUrl, shortageNoticeHtml,
    },
  };
})();

if (typeof window !== 'undefined') window.BookingCalendar = BookingCalendar;
