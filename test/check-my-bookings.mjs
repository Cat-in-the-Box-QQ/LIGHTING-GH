// test/check-my-bookings.mjs — ใบจองของบัญชีตัวเองใต้ชื่อในหน้าเข้าสู่ระบบ
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
let JSDOM;
for (const spec of ['jsdom', ...(process.env.JSDOM_DIR ? [path.join(process.env.JSDOM_DIR, 'jsdom', 'lib', 'api.js'), path.join(process.env.JSDOM_DIR, 'lib', 'api.js')] : [])]) {
  try { ({ JSDOM } = await import(spec)); break; } catch { /* optional dependency */ }
}
if (!JSDOM) { console.log('[my-bookings] ข้าม — ยังไม่ได้ติดตั้ง jsdom'); process.exit(0); }

let bookings = [
  { id: 'b-1', member_id: 'm-1', group_ref: 'grp-1', booking_date: '2026-11-20', job_name: '<img src=x onerror=alert(1)>', client_name: 'Studio Client', job_location: 'Studio A', status: 'reserved' },
  { id: 'b-2', member_id: 'm-1', group_ref: 'grp-1', booking_date: '2026-11-22', job_name: '<img src=x onerror=alert(1)>', client_name: 'Studio Client', job_location: 'Studio A', status: 'reserved' },
  { id: 'b-other', member_id: 'm-2', group_ref: null, booking_date: '2026-11-21', job_name: 'Other user job', status: 'reserved' },
];
const sourceItems = [
  { booking_id: 'b-1', item_type: 'fixture', item_id: 8, quantity: 2, returned_quantity: 0 },
  { booking_id: 'b-2', item_type: 'fixture', item_id: 8, quantity: 2, returned_quantity: 0 },
  { booking_id: 'b-other', item_type: 'accessory', item_id: 4, quantity: 1, returned_quantity: 0 },
];
const rpcCalls = [];
const win = new JSDOM('<!doctype html><div id="host"></div>', { runScripts: 'outside-only', url: 'https://example.test/admin.html' }).window;
win.confirm = () => true;
win.alert = (text) => { throw new Error(String(text)); };
win.I18N = { formatDate: (iso) => iso };
win.BookingLiveProvider = { catalogue: async () => [{ itemType: 'fixture', itemId: 8, itemName: 'Aputure 600D' }] };
win.BookingStore = { load: async () => {} };
win.sb = {
  from(table) {
    const q = { table, eqs: [], neq: [], ids: null };
    const chain = {
      select() { return chain; },
      eq(k, v) { q.eqs.push([k, String(v)]); return chain; },
      neq(k, v) { q.neq.push([k, String(v)]); return chain; },
      order() { return chain; }, limit() { return chain; },
      in(k, values) { q.ids = values.map(String); return chain; },
      then(resolve, reject) {
        try {
          let data = table === 'bookings' ? bookings.filter((b) => q.eqs.every(([k,v]) => String(b[k]) === v) && q.neq.every(([k,v]) => String(b[k]) !== v))
            : table === 'booking_items' ? sourceItems.filter((it) => q.ids.includes(String(it.booking_id))) : [];
          resolve({ data, error: null });
        } catch (e) { reject(e); }
      },
    };
    return chain;
  },
  async rpc(name, args) {
    rpcCalls.push({ name, args });
    for (const b of bookings) if (b.group_ref === 'grp-1') b.status = 'completed';
    return { data: 4, error: null };
  },
};
win.eval(fs.readFileSync(path.join(ROOT, 'js/my-bookings.js'), 'utf8'));
const host = win.document.getElementById('host');
const tests = [];
const ok = (name, condition) => { tests.push([name, !!condition]); console.log(`  ${condition ? '✓' : '✗'} ${name}`); };
await win.MyBookings.mount(host, 'm-1');
ok('รวมวันที่เลือกแยกกันเป็นใบงานเดียว', host.querySelectorAll('.my-booking-card').length === 1 && host.textContent.includes('2026-11-20 · 2026-11-22'));
ok('อ่านและแสดงเฉพาะใบจองของผู้ใช้ปัจจุบัน', !host.textContent.includes('Other user job'));
ok('แสดงชื่อลูกค้าในการ์ดใบจองของบัญชีที่เข้าสู่ระบบ', host.innerHTML.includes('ลูกค้า: Studio Client'));
ok('การ์ดขนาดกะทัดรัดแสดงชื่องานและปุ่มจบงาน', host.querySelector('.my-booking-card strong')?.textContent.includes('<img src=x onerror=alert(1)>') && !!host.querySelector('.my-booking-card [data-my-booking-finish]'));
ok('มีปุ่มจบงานสำหรับกลุ่มที่ยังไม่จบ', host.querySelector('[data-my-booking-finish]')?.getAttribute('data-my-booking-finish') === 'b-1');
ok('escape ชื่องานจากฐานข้อมูล ป้องกัน XSS', !host.querySelector('img') && host.textContent.includes('<img src=x onerror=alert(1)>'));
host.querySelector('[data-my-booking-finish]').click();
await new Promise((r) => setTimeout(r, 20));
ok('ปุ่มเรียก finish_booking หนึ่งครั้งสำหรับชุดวัน', rpcCalls.length === 1 && rpcCalls[0].name === 'finish_booking' && rpcCalls[0].args.p_booking_id === 'b-1');
ok('หลังจบงานการ์ดหายไปจากรายการ', host.querySelectorAll('.my-booking-card').length === 0 && !host.querySelector('[data-my-booking-finish]'));
const failed = tests.filter((x) => !x[1]);
console.log(`ผ่าน ${tests.length - failed.length}/${tests.length}`);
win.close();
assert.equal(failed.length, 0, failed.map((x) => x[0]).join(' | '));
