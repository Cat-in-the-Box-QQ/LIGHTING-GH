import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
let JSDOM;
for (const spec of ['jsdom', ...(process.env.JSDOM_DIR ? [path.join(process.env.JSDOM_DIR, 'jsdom', 'lib', 'api.js'), path.join(process.env.JSDOM_DIR, 'lib', 'api.js')] : [])]) {
  try { ({ JSDOM } = await import(spec)); break; } catch { /* optional dependency */ }
}
if (!JSDOM) { console.log('[booking-history] ข้าม — ยังไม่ได้ติดตั้ง jsdom'); process.exit(0); }
const win = new JSDOM('<!doctype html><button id="refreshBookingHistoryBtn"></button><div id="bookingHistoryBody"></div>', { runScripts: 'outside-only' }).window;
let query;
const rows = [
  { id: 'b-1', booking_date: '2026-01-01', job_name: '<b>Old job</b>', job_location: 'Hall', status: 'completed', member_id: 'm-1' },
  { id: 'b-cancelled', booking_date: '2026-12-01', job_name: 'Cancelled future job', status: 'cancelled', member_id: 'm-1' },
];
win.MemberStore = { getById: () => ({ fullName: 'สมชาย' }) };
win.BookingLiveProvider = { bizToday: () => '2026-10-21' };
win.AdminAuth = { getRole: () => 'admin' };
win.confirm = () => true;
win.alert = (message) => { throw new Error(String(message)); };
let deleteCalls = [];
win.I18N = { formatDate: (d) => d };
win.sb = { from(table) {
  assert.equal(table, 'bookings');
  query = { filters: [], order: null, limit: null };
  const chain = {
    select(value) { query.select = value; return chain; },
    or(value) { query.filters.push(value); return chain; },
    order(col, opts) { query.order = [col, opts]; return chain; },
    limit(value) { query.limit = value; return chain; },
    then(resolve) { resolve({ data: rows, error: null }); },
  };
  return chain;
}, async rpc(name, args) {
  deleteCalls.push({ name, args });
  const idx = rows.findIndex((row) => row.id === args.p_booking_id);
  if (idx >= 0) rows.splice(idx, 1);
  return { data: idx >= 0 ? 1 : 0, error: null };
} };
win.eval(fs.readFileSync(path.join(ROOT, 'js/booking-history.js'), 'utf8'));
await win.BookingHistory.init();
const host = win.document.getElementById('bookingHistoryBody');
assert.match(query.select, /member_id/);
assert.equal(query.limit, 200);
assert.equal(host.querySelectorAll('.booking-history-card').length, 2);
const oldJobTitle = [...host.querySelectorAll('.booking-history-job strong')].find((el) => el.textContent.includes('Old job'));
assert.equal(oldJobTitle.textContent, '<b>Old job</b>');
assert.equal(oldJobTitle.querySelector('b'), null);
assert.equal(host.textContent.includes('สมชาย'), true);
assert.equal(host.textContent.includes('จบงานแล้ว'), true);
assert.equal(query.order[0], 'booking_date');
assert.equal(query.order[1].ascending, false);
assert.equal(rows.length, 2);
assert.equal(host.querySelectorAll('[data-history-delete]').length, 2);
const cancelledDelete = [...host.querySelectorAll('.booking-history-card')].find((el) => el.textContent.includes('Cancelled future job')).querySelector('[data-history-delete]');
assert.equal(cancelledDelete.textContent, 'ลบประวัติ');
cancelledDelete.click();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(JSON.stringify(deleteCalls), JSON.stringify([{ name: 'delete_booking_history', args: { p_booking_id: 'b-cancelled' } }]));
assert.equal(host.textContent.includes('Cancelled future job'), false);
console.log('ประวัติใบจองผ่าน 11/11');
win.close();
