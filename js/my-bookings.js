// js/my-bookings.js — ใบจองของบัญชีที่เข้าสู่ระบบ (แสดงใต้ชื่อในหน้า admin.html)
// การอ่านจำกัดด้วย RLS; การจบงานส่ง RPC ที่ตรวจว่าเป็นเจ้าของใบจองหรือ admin
const MyBookings = (() => {
  const mounted = new WeakMap();
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dateLabel = (iso) => {
    const I = window.I18N;
    if (I && I.formatDate) return I.formatDate(iso, 'shortYear');
    const d = new Date(`${iso}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
  };

  async function mount(host, memberId) {
    if (!host || !memberId) return;
    const token = {};
    mounted.set(host, token);
    host.innerHTML = '<div class="my-bookings small text-muted">กำลังโหลดใบจองของคุณ…</div>';
    const sb = window.sb;
    if (!sb || !sb.from) { host.textContent = 'ยังโหลดใบจองไม่ได้'; return; }
    try {
      const { data, error } = await sb.from('bookings')
        .select('id,booking_date,job_name,client_name,job_location,status,group_ref,note')
        .eq('member_id', String(memberId)).neq('status', 'cancelled').neq('status', 'completed').order('booking_date', { ascending: true }).limit(200);
      if (error) throw error;
      if (mounted.get(host) !== token || !host.isConnected) return;
      const bookings = Array.isArray(data) ? data : [];
      if (!bookings.length) { host.innerHTML = '<div class="my-bookings small text-muted">ยังไม่มีใบจอง</div>'; return; }
      const groups = new Map();
      bookings.forEach((b) => {
        const key = String(b.group_ref || b.id);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(b);
      });
      host.innerHTML = `<section class="my-bookings" aria-label="ใบจองของฉัน">
        <div class="my-bookings-title">ใบจองของฉัน</div>
        ${[...groups.values()].map((rows) => {
          const sorted = rows.slice().sort((a, b) => String(a.booking_date).localeCompare(String(b.booking_date)));
          const dateText = [...new Set(sorted.map((b) => String(b.booking_date).slice(0, 10)))].map(dateLabel).join(' · ');
          const representative = esc(sorted[0].id);
          return `<article class="my-booking-card">
            <div class="my-booking-main">
              <strong data-i18n-skip>${esc(sorted[0].job_name || 'ไม่ระบุชื่องาน')}</strong>
              ${sorted.at(-1).client_name ? `<span class="my-booking-client" data-i18n-skip>ลูกค้า: ${esc(sorted.at(-1).client_name)}</span>` : ''}
              <span class="my-booking-dates">${esc(dateText)}</span>
            </div>
            <button type="button" class="btn btn-sm btn-outline-success" data-my-booking-finish="${representative}">จบงาน</button>
          </article>`;
        }).join('')}
      </section>`;
      host.querySelectorAll('[data-my-booking-finish]').forEach((button) => button.addEventListener('click', async () => {
        const accepted = window.confirm('ยืนยันจบงานและบันทึกว่าคืนของครบทุกวันที่เลือกแล้ว?');
        if (!accepted) return;
        button.disabled = true;
        button.textContent = 'กำลังบันทึก…';
        try {
          const { error: rpcError } = await sb.rpc('finish_booking', { p_booking_id: button.getAttribute('data-my-booking-finish') });
          if (rpcError) throw rpcError;
          try { window.BookingLiveProvider?.resetCache?.(); } catch (_) {}
          try { window.BookingStore?.load?.({ force: true }); } catch (_) {}
          await mount(host, memberId);
        } catch (err) {
          button.disabled = false;
          button.textContent = 'จบงาน';
          window.alert(String(err?.message || err || 'บันทึกไม่สำเร็จ'));
        }
      }));
    } catch (err) {
      if (mounted.get(host) !== token || !host.isConnected) return;
      host.textContent = String(err?.message || 'โหลดใบจองไม่สำเร็จ');
    }
  }
  return { mount };
})();
if (typeof window !== 'undefined') window.MyBookings = MyBookings;
