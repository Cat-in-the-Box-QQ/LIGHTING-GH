// js/booking-history.js — ประวัติใบจองแบบอ่านอย่างเดียว (RLS จำกัด crew ให้เห็นเฉพาะของตัวเอง)
const BookingHistory = (() => {
  const STATUS = {
    reserved: 'จองไว้', checked_out: 'จ่ายของแล้ว', overdue: 'ค้างคืน',
    cancelled: 'ยกเลิก', completed: 'จบงานแล้ว',
  };
  const tr = (v) => window.I18N?.translate ? window.I18N.translate(v) : v;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
  const dateLabel = (value) => {
    const iso = String(value || '').slice(0, 10);
    try { return window.I18N?.formatDate ? window.I18N.formatDate(iso, 'shortYear') : iso; }
    catch (_) { return iso; }
  };
  async function init() {
    const host = document.getElementById('bookingHistoryBody');
    if (!host) return;
    const refresh = document.getElementById('refreshBookingHistoryBtn');
    if (refresh && refresh.dataset.historyBound !== '1') {
      refresh.dataset.historyBound = '1';
      refresh.addEventListener('click', () => init());
    }
    const sb = window.sb;
    if (!sb?.from) { host.textContent = tr('ยังโหลดประวัติใบจองไม่ได้'); return; }
    host.textContent = tr('กำลังโหลดประวัติใบจอง…');
    try {
      const { data, error } = await sb.from('bookings')
        .select('id,booking_date,job_name,client_name,job_location,status,member_id,group_ref')
        .order('booking_date', { ascending: false }).limit(200);
      if (error) throw error;
      const rows = Array.isArray(data) ? data : [];
      if (!rows.length) {
        host.innerHTML = `<div class="booking-history-empty">${esc(tr('ยังไม่มีใบจอง'))}</div>`;
        return;
      }
      const groups = new Map();
      rows.forEach((b) => {
        const key = b.group_ref || b.id;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(b);
      });
      const sheets = [...groups.values()].map((items) => {
        items.sort((a, b) => String(a.booking_date).localeCompare(String(b.booking_date)));
        const first = items[0];
        const dates = items.map((x) => String(x.booking_date).slice(0, 10));
        return { ...first, dates, status: first.status };
      }).sort((a, b) => String(b.dates.at(-1)).localeCompare(String(a.dates.at(-1))));
      const viewerIsAdmin = window.AdminAuth?.getRole?.() === 'admin';
      const todayISO = window.BookingLiveProvider?.bizToday?.() || new Date().toISOString().slice(0, 10);
      const dateRangeText = (dates) => {
        const parts = [];
        let start = 0;
        while (start < dates.length) {
          let end = start;
          while (end + 1 < dates.length && Date.parse(`${dates[end + 1]}T00:00:00Z`) - Date.parse(`${dates[end]}T00:00:00Z`) === 86400000) end++;
          const day = (iso) => String(Number(iso.slice(8, 10)));
          const month = (iso) => iso.slice(5, 7);
          parts.push(end > start
            ? `${day(dates[start])}${month(dates[start]) === month(dates[end]) ? '' : `/${month(dates[start])}`}–${day(dates[end])}/${month(dates[end])}`
            : `${day(dates[start])}/${month(dates[start])}`);
          start = end + 1;
        }
        return parts.join(', ');
      };
      host.innerHTML = `<div class="booking-history-list">${sheets.map((b) => {
        const member = window.MemberStore?.getById?.(b.member_id);
        const memberLabel = member?.fullName || member?.code || '';
        return `
        <article class="booking-history-card">
          <div class="booking-history-date">${esc(dateRangeText(b.dates))}</div>
          <div class="booking-history-job"><strong data-i18n-skip>${esc(b.job_name || '(ไม่ระบุชื่องาน)')}</strong>
            ${b.client_name ? `<span data-i18n-skip>ลูกค้า: ${esc(b.client_name)}</span>` : ''}
            ${b.job_location ? `<span data-i18n-skip>${esc(b.job_location)}</span>` : ''}
            ${memberLabel ? `<span>${esc(memberLabel)}</span>` : ''}</div>
          <span class="booking-history-status">${esc(tr(STATUS[b.status] || b.status || '—'))}</span>
          ${viewerIsAdmin && (b.status === 'cancelled' || b.dates.at(-1) < todayISO) ? `<button type="button" class="btn btn-sm btn-outline-danger" data-history-delete="${esc(b.id)}" data-group="${esc(b.group_ref || '')}">ลบประวัติ</button>` : ''}
        </article>`;
      }).join('')}</div>`;
      host.querySelectorAll('[data-history-delete]').forEach((button) => button.addEventListener('click', async () => {
        const accepted = window.confirm('ลบประวัติใบจองนี้ถาวรใช่หรือไม่? การลบย้อนกลับไม่ได้');
        if (!accepted) return;
        button.disabled = true;
        const bookingId = button.getAttribute('data-history-delete') || '';
        try {
          const { data: deletedRows, error: deleteError } = await sb.rpc('delete_booking_history', { p_booking_id: bookingId });
          if (deleteError) throw deleteError;
          if (!Number(deletedRows || 0)) throw new Error('ไม่พบประวัติที่ลบ หรือไม่มีสิทธิ์ลบ');
          await init();
        } catch (deleteErr) {
          button.disabled = false;
          window.alert(tr(`ลบประวัติใบจองไม่สำเร็จ: ${String(deleteErr?.message || deleteErr || '')}`));
        }
      }));
    } catch (err) {
      host.textContent = tr(`โหลดประวัติใบจองไม่สำเร็จ: ${String(err?.message || err || '')}`);
    }
  }
  return { init };
})();
if (typeof window !== 'undefined') window.BookingHistory = BookingHistory;
