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
        .select('id,booking_date,job_name,job_location,status,group_ref,note')
        .eq('member_id', String(memberId)).neq('status', 'cancelled').order('booking_date', { ascending: true }).limit(200);
      if (error) throw error;
      if (mounted.get(host) !== token || !host.isConnected) return;
      const bookings = Array.isArray(data) ? data : [];
      if (!bookings.length) { host.innerHTML = '<div class="my-bookings small text-muted">ยังไม่มีใบจอง</div>'; return; }
      const ids = bookings.map((b) => String(b.id));
      const [itemsRes, catalogue] = await Promise.all([
        sb.from('booking_items').select('booking_id,item_type,item_id,quantity,returned_quantity').in('booking_id', ids),
        window.BookingLiveProvider && window.BookingLiveProvider.catalogue
          ? window.BookingLiveProvider.catalogue(true).catch(() => []) : Promise.resolve([]),
      ]);
      if (itemsRes.error) throw itemsRes.error;
      if (mounted.get(host) !== token || !host.isConnected) return;
      const names = new Map((catalogue || []).map((i) => [`${i.itemType}:${i.itemId}`, i.itemName || i.name || `${i.itemType} #${i.itemId}`]));
      const items = new Map();
      (itemsRes.data || []).forEach((it) => {
        const k = String(it.booking_id);
        if (!items.has(k)) items.set(k, []);
        items.get(k).push(it);
      });
      const groups = new Map();
      bookings.forEach((b) => {
        const key = String(b.group_ref || b.id);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(b);
      });
      host.innerHTML = `<section class="my-bookings" aria-label="ใบจองของฉัน">
        <div class="my-bookings-title">ใบจองของฉัน <span>${bookings.length} วัน</span></div>
        ${[...groups.values()].map((rows) => {
          const sorted = rows.slice().sort((a, b) => String(a.booking_date).localeCompare(String(b.booking_date)));
          const allDone = sorted.every((b) => b.status === 'completed');
          const dateText = [...new Set(sorted.map((b) => String(b.booking_date).slice(0, 10)))].map(dateLabel).join(' · ');
          const lineItems = new Map();
          sorted.forEach((b) => (items.get(String(b.id)) || []).forEach((it) => {
            const k = `${it.item_type}:${it.item_id}`;
            if (!lineItems.has(k)) lineItems.set(k, { name: names.get(k) || `${it.item_type === 'accessory' ? 'อุปกรณ์เสริม' : 'อุปกรณ์'} id ${it.item_id}`, qty: Number(it.quantity || 0) });
          }));
          const representative = esc(sorted[0].id);
          const list = [...lineItems.values()].map((it) => `<li data-i18n-skip>${esc(it.name)} × ${esc(it.qty)}</li>`).join('');
          return `<article class="my-booking-card">
            <div class="my-booking-main"><strong data-i18n-skip>${esc(sorted[0].job_name || 'ไม่ระบุชื่องาน')}</strong>
              <span class="my-booking-dates">${esc(dateText)}</span>
              ${sorted[0].job_location ? `<span class="my-booking-location" data-i18n-skip>${esc(sorted[0].job_location)}</span>` : ''}
              <ul>${list || '<li>ไม่มีรายการอุปกรณ์</li>'}</ul>
            </div>
            ${allDone ? '<span class="my-booking-done">จบงานแล้ว</span>' : `<button type="button" class="btn btn-sm btn-outline-success" data-my-booking-finish="${representative}">จบงาน</button>`}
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
