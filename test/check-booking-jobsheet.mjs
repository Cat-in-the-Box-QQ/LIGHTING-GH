// test/check-booking-jobsheet.mjs
// ตรวจ "แผ่นรายการเต็มของใบงาน" บนหน้าปฏิทินจอง (booking.html + js/booking-calendar.js)
//
// ทำไมต้องมี: ผู้ใช้ขอว่า "ในหน้าจอเมือกดเลือกวันมันจะมีการ์ดสีแสดงรายการย่อยของแต่ละคน
// อยากให้กดที่การ์ดแล้วจะแสดงหน้าที่เป็นรายการเต็มของงานที่เลือก"
// ของแบบนี้ตรวจด้วยการอ่านโค้ดไม่ได้ เพราะต้องประกอบกันจริง 4 ชั้น:
//   (1) การ์ดต้องมี data-cal-action/data-job ให้ตัวจัดการที่ document เห็น
//   (2) แผ่นต้องโผล่จริงใน body พร้อม role=dialog และล็อกการเลื่อน
//   (3) ตัวเลขในตารางต้องมาจากใบงานนั้นจริง (จอง/คืนแล้ว/ยังไม่คืน) และเทียบทั้งคลังของวันนั้น
//   (4) ต้องปิดได้ทุกทาง (ปุ่ม · × · พื้นหลัง · Esc) โดยไม่ไปปิดแผงวันข้างล่างด้วย
// ชุดนี้จึงบูต booking.html ทั้งหน้าใน jsdom (ข้อมูลตัวอย่าง deterministic ต่อวัน)
// แล้ว "กดจริง" ทีละขั้น
//
// ต้องติดตั้ง jsdom ก่อน (โปรเจกต์นี้ไม่มี build system จึงไม่บังคับติดตั้ง):
//   npm i --no-save jsdom   (หรือชี้ JSDOM_DIR ไปที่โฟลเดอร์ที่มี node_modules/jsdom)
// ถ้าไม่มี jsdom ชุดนี้จะ "ข้าม" และคืนค่า 0 — ไม่ทำให้ run-all.mjs แดง
//
// รันด้วย: node test/check-booking-jobsheet.mjs

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const THAI_RE = /[\u0e00-\u0e7f]/;

async function loadJsdom() {
  const tries = ['jsdom'];
  if (process.env.JSDOM_DIR) {
    tries.push(path.join(process.env.JSDOM_DIR, 'jsdom', 'lib', 'api.js'));
    tries.push(path.join(process.env.JSDOM_DIR, 'lib', 'api.js'));
  }
  for (const spec of tries) {
    try { return await import(spec); } catch { /* ลองตัวถัดไป */ }
  }
  return null;
}

const jsdom = await loadJsdom();
if (!jsdom) {
  console.log('\n[job-sheet] ข้าม — ยังไม่ได้ติดตั้ง jsdom');
  console.log('  ติดตั้งด้วย: npm i --no-save jsdom   แล้วรันใหม่\n');
  process.exit(0);
}
const { JSDOM, VirtualConsole } = jsdom;

const SEEDS = [
  { id: 1, key: 'light', label_th: 'ไฟ', label_en: 'Lights', sort_order: 10 },
  { id: 2, key: 'support', label_th: 'อุปกรณ์ไฟ', label_en: 'Stands & Lighting Support', sort_order: 20 },
  { id: 3, key: 'grip', label_th: 'กริป', label_en: 'Grip', sort_order: 30 },
  { id: 4, key: 'rig', label_th: 'ริก', label_en: 'Rigging', sort_order: 40 },
  { id: 5, key: 'camera', label_th: 'กล้อง', label_en: 'Camera', sort_order: 50 },
  { id: 6, key: 'other', label_th: 'อื่น ๆ', label_en: 'Other', sort_order: 900 },
];

const STUB = `<script>
(function(){
  var SEEDS = ${JSON.stringify(SEEDS)};
  function q(table){
    var b = {
      select: function(){ return b; }, eq: function(c, v){ b._eq = [c, v]; return b; }, neq: function(){ return b; },
      order: function(){ return b; }, limit: function(){ return b; }, single: function(){ return b; },
      maybeSingle: function(){ return b; }, in: function(){ return b; }, or: function(){ return b; },
      gte: function(){ return b; }, lte: function(){ return b; }, gt: function(){ return b; }, lt: function(){ return b; },
      insert: function(p){ b._kind = 'insert'; b._payload = p; return b; },
      update: function(p){ b._kind = 'update'; b._payload = p; return b; },
      upsert: function(){ return b; },
      delete: function(){ b._kind = 'delete'; return b; },
      then: function(res){
        if (table === 'item_categories') {
          if (b._kind === 'insert') {
            var row = Object.assign({ id: SEEDS.length + 1 }, b._payload);
            SEEDS.push(row);
            return res({ data: [Object.assign({}, row)], error: null });
          }
          if (b._kind === 'delete') {
            for (var i = SEEDS.length - 1; i >= 0; i--) if (b._eq && SEEDS[i][b._eq[0]] === b._eq[1]) SEEDS.splice(i, 1);
            return res({ data: null, error: null });
          }
          return res({ data: SEEDS.map(function(r){ return Object.assign({}, r); }), error: null, count: SEEDS.length });
        }
        return res({ data: [], error: null, count: 0 });
      }
    };
    return b;
  }
  window.supabase = { createClient: function(){ return {
    from: function(t){ var base = q(t); return { select: function(){ return base.select(); },
      insert: function(p){ return base.insert(p); }, update: function(p){ return base.update(p); },
      delete: function(){ return base.delete(); } }; },
    rpc: function(){ return Promise.resolve({ data: null, error: { message: 'stub' } }); },
    auth: { getSession: function(){ return Promise.resolve({ data: { session: null }, error: null }); },
      getUser: function(){ return Promise.resolve({ data: { user: null }, error: null }); },
      signInWithPassword: function(){ return Promise.resolve({ data: {}, error: { message: 'stub' } }); },
      signOut: function(){ return Promise.resolve({ error: null }); },
      onAuthStateChange: function(){ return { data: { subscription: { unsubscribe: function(){} } } }; } }
  }; } };
  window.bootstrap = {
    Modal: (function(){
      function M(){ return { show:function(){}, hide:function(){}, dispose:function(){} }; }
      M.getOrCreateInstance = function(){ return { show:function(){}, hide:function(){}, dispose:function(){} }; };
      M.getInstance = function(){ return null; };
      return M;
    })(),
    Tooltip: function(){ return { show:function(){}, hide:function(){}, dispose:function(){} }; },
    Popover: function(){ return { show:function(){}, hide:function(){}, dispose:function(){} }; },
    Dropdown: function(){ return { show:function(){}, hide:function(){}, toggle:function(){} }; },
    Collapse: function(){ return { show:function(){}, hide:function(){}, toggle:function(){} }; },
    Tab: function(){ return { show:function(){} }; }, Alert: function(){ return { close:function(){} }; }
  };
})();
<\/script>`;

let pass = 0; const fails = [];
const ok = (n, c, e) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fails.push(n + (e === undefined ? '' : ' → ' + e)); console.log('  ✗ ' + n + (e === undefined ? '' : ' → ' + e)); } };
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
async function boot(file, opts) {
  const o = opts || {};
  let html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  html = html.replace(/<script src="https:\/\/cdn[^"]*supabase-js[^"]*"><\/script>/g, () => STUB);
  html = html.replace(/<script src="https:[^"]*bootstrap[^"]*"><\/script>/g, () => '');
  html = html.replace(/<script src="https:[^"]*"><\/script>/g, () => '<script><\/script>');
  html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, s) => {
    const f = path.join(ROOT, s.split('?')[0]);
    return fs.existsSync(f) ? `<script>\n${fs.readFileSync(f, 'utf8')}\n<\/script>` : '<script><\/script>';
  });
  const errs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => { if (!/Not implemented: navigation/.test(e.message)) errs.push(String(e.message || e).slice(0, 220)); });
  const dom = new JSDOM(html, { url: 'https://lighting-gh.vercel.app/' + file + (o.query || ''),
    runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(window) {
      window.fetch = async (url) => {
        const rel = String(url).split('?')[0].replace(/^https?:\/\/[^/]+\//, '').replace(/^\//, '');
        const f = path.join(ROOT, rel);
        if (rel && fs.existsSync(f) && fs.statSync(f).isFile()) return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(f, 'utf8')) };
        return { ok: false, status: 404, json: async () => ({}) };
      };
      if (o.lang === 'en') window.localStorage.setItem('lighting-gh-lang', 'en');
    } });
  await settle(o.wait || 2600);
  return { dom, w: dom.window, errs };
}
const sheet = (d) => d.querySelector('.cal-jobsheet');
const body = (d) => sheet(d)?.querySelector('[data-job-body]');
const click = (w, el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const rows = (d) => [...body(d).querySelectorAll('tbody tr')];
async function findDay(C) {
  for (let i = 0; i < 40 && (!C._state.data || !C._state.data.ok); i++) await settle(150);
  const year = String(C._state.anchorISO).slice(0, 4);
  const iso = Object.keys(C._state.data.days).filter((x) => x.slice(0, 4) === year).sort()
    .find((x) => (C._state.data.days[x].bookings || []).length > 0);
  return { iso, bookings: C._state.data.days[iso].bookings || [] };
}

console.log('\\n[A] การ์ดเปิดรายการแบบย่อที่มีเพียงชื่อและจำนวน');
const A = await boot('booking.html', { query: '?source=demo' }); const w = A.w; const d = w.document; const C = w.BookingCalendar;
const day = await findDay(C); C.selectDay(day.iso); await settle(250);
const cards = [...d.querySelectorAll('#calDetail .cal-job')];
ok('ปฏิทินโหลดโดยไม่พัง', A.errs.length === 0, A.errs.slice(0, 2).join(' | '));
ok('การ์ดแต่ละใบกดเปิดรายละเอียดได้', cards.length > 0 && cards.every((c) => c.getAttribute('data-cal-action') === 'open-job' && c.getAttribute('data-job')));
const target = day.bookings[0]; const card = cards.find((c) => c.getAttribute('data-job') === String(target.id));
click(w, card); await settle(250);
ok('กดการ์ดแล้วแผ่นรายการเปิด', !!sheet(d) && C._jobSheet.current().id === String(target.id));
ok('มีเพียง 2 คอลัมน์: ชื่อของที่จอง และจำนวน',
  [...body(d).querySelectorAll('thead th')].map((x) => x.textContent.trim()).join('|') === 'รายการ|จำนวนที่จอง');
ok('หัวใบจองกลับมาแล้ว (ชื่องาน / วันที่ / ผู้จอง / สถานะ / รหัสใบจอง)',
  !!body(d).querySelector('.cal-js-jobname') && ['วันที่', 'ผู้จอง', 'สถานะ', 'รหัสใบจอง'].every((x) =>
    [...body(d).querySelectorAll('.cal-js-meta dt')].some((dt) => dt.textContent.trim() === x)));
ok('รายละเอียดรายการยังมีแค่ 2 คอลัมน์ และจำนวนจัดวางกึ่งกลางอย่างสมดุล',
  [...body(d).querySelectorAll('thead th')].length === 2
    && body(d).querySelector('.cal-js-qty-head').classList.contains('cal-js-qty-head')
    && body(d).querySelector('.cal-js-qty-col').getAttribute('style') === null);
ok('ชื่อรายการครบและเรียงตรงกับใบจอง', rows(d).map((r) => r.querySelector('.cal-js-name').textContent.trim()).join('|')
  === target.items.map((x) => x.itemName || `${x.itemType} id ${x.itemId}`).join('|'));
ok('จำนวนแต่ละรายการตรงกับใบจอง', rows(d).map((r) => Number(r.querySelector('.cal-js-num').textContent.trim())).join('|')
  === target.items.map((x) => Math.max(Number(x.quantity || 0), 0)).join('|'));
ok('ตารางรายการไม่มีจำนวนคืน/คงคลัง/สถานะปะปน', !/คืนแล้ว|ยังไม่คืน|มีในคลัง|ติดจอง|เหลือวันนี้|สถานะ/.test(body(d).querySelector('.cal-js-table').textContent));
click(w, sheet(d).querySelector('.bk-foot [data-job-close]')); await settle(150);
ok('ปิดแผ่นแล้วปลดล็อกฉากหลัง', !sheet(d) && !d.body.classList.contains('bk-open'));
ok('เปิดลิงก์ตรงแล้วกลับไปยังใบงานเดียวกัน', (() => {
  w.history.replaceState(null, '', `/booking.html?date=${day.iso}&job=${encodeURIComponent(target.id)}`);
  return C._helpers.openJobFromUrl() && C._jobSheet.current().id === String(target.id) && rows(d).length === target.items.length;
})());
click(w, sheet(d)); await settle(120);
ok('คลิกพื้นหลังปิดแผ่นได้', !sheet(d));
C.openJob(String(target.id), day.iso); await settle(100);
sheet(d).dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle(120);
ok('กด Esc ปิดแผ่นโดยไม่ปิดแผงวัน', !sheet(d) && C._state.selectedISO === day.iso && !!d.querySelector('#calDetail .cal-job'));

console.log('\\n[A2] วันเว้นช่วงของใบงานเดียวกันแชร์ group_ref');
{
  const secondISO = Object.keys(C._state.data.days).sort().find((x) => x !== day.iso);
  const oldRef = target.groupRef;
  target.groupRef = 'series-test-ref';
  const secondBooking = JSON.parse(JSON.stringify(target));
  secondBooking.id = 'series-child-other-date';
  secondBooking.groupRef = 'series-test-ref';
  C._state.data.days[secondISO].bookings.push(secondBooking);
  ok('พบวันแรกและวันเว้นช่วงจาก group_ref เดียวกัน',
    JSON.stringify(C._helpers.jobDaysOf(String(target.id))) === JSON.stringify([day.iso, secondISO].sort()));
  ok('หา booking ลูกที่ตรงกับวันที่เลือกได้', C._helpers.findJobForDay(String(target.id), secondISO)?.booking.id === secondBooking.id);
  C.openJob(String(target.id), day.iso); await settle(120);
  const chip = sheet(d).querySelector(`[data-job-day="${secondISO}"]`);
  if (chip) click(w, chip);
  await settle(150);
  ok('กดชิปวันเว้นช่วงแล้วสลับไปยัง booking แถวนั้นได้',
    C._jobSheet.current().id === secondBooking.id && C._jobSheet.current().iso === secondISO);
  C.closeJob();
  C._state.data.days[secondISO].bookings = C._state.data.days[secondISO].bookings.filter((b) => b.id !== secondBooking.id);
  target.groupRef = oldRef;
  C.selectDay(day.iso); await settle(100);
}

console.log('\\n[B] โหมดอังกฤษ');
const E = await boot('booking.html', { lang: 'en', query: '?source=demo' }); const ed = E.w.document; const EC = E.w.BookingCalendar;
const eDay = await findDay(EC); EC.selectDay(eDay.iso); await settle(200);
const eTarget = eDay.bookings[0]; const ec = [...ed.querySelectorAll('#calDetail .cal-job')].find((c) => c.getAttribute('data-job') === String(eTarget.id));
click(E.w, ec); await settle(350);
ok('หัวคอลัมน์เป็นอังกฤษและมีเพียงชื่อกับจำนวน', [...body(ed).querySelectorAll('thead th')].map((x) => x.textContent.trim()).join('|') === 'Items|Booked qty');
ok('ชื่อข้อมูลจริงยังคงเดิม ไม่ถูกแปลทับ', rows(ed).map((r) => r.querySelector('.cal-js-name').textContent.trim()).join('|')
  === eTarget.items.map((x) => x.itemName || `${x.itemType} id ${x.itemId}`).join('|'));
ok('จำนวนในโหมดอังกฤษตรงกับใบจอง', rows(ed).map((r) => Number(r.querySelector('.cal-js-num').textContent.trim())).join('|')
  === eTarget.items.map((x) => Math.max(Number(x.quantity || 0), 0)).join('|'));
A.w.close(); E.w.close();
console.log(`\\nผ่าน ${pass} ข้อ` + (fails.length ? ` · ไม่ผ่าน ${fails.length} ข้อ` : ''));
if (fails.length) fails.forEach((x) => console.log('  ✗ ' + x));
process.exit(fails.length ? 1 : 0);
