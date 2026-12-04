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
    const f = path.join(ROOT, s);
    return fs.existsSync(f) ? `<script>\n${fs.readFileSync(f, 'utf8')}\n<\/script>` : '<script><\/script>';
  });
  const errs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => { if (/Not implemented: navigation/.test(e.message)) return; errs.push(String(e.message || e).slice(0, 220)); });
  const dom = new JSDOM(html, {
    url: 'https://lighting-gh.vercel.app/' + file + (o.query || ''),
    runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(window) {
      window.fetch = async (url) => {
        const rel = String(url).split('?')[0].replace(/^https?:\/\/[^/]+\//, '').replace(/^\//, '');
        const f = path.join(ROOT, rel);
        if (rel && fs.existsSync(f) && fs.statSync(f).isFile()) return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(f, 'utf8')) };
        return { ok: false, status: 404, json: async () => ({}) };
      };
      if (o.lang === 'en') window.localStorage.setItem('lighting-gh-lang', 'en');
    },
  });
  await settle(o.wait || 2600);
  return { dom, w: dom.window, errs };
}

// ---- ตัวช่วย ----
const sheetEl = (d) => d.querySelector('.cal-jobsheet');
const sheetBody = (d) => { const s = sheetEl(d); return s ? s.querySelector('[data-job-body]') : null; };
const cards = (d) => [...d.querySelectorAll('#calDetail .cal-job')];
const click = (w, el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const esc = (w, el) => el.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
const rows = (d) => [...sheetBody(d).querySelectorAll('tbody tr')];
const cells = (tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.replace(/\s+/g, ' ').trim());
// ข้อความในแผ่นที่ไม่ใช่ "ข้อมูล" (ข้อมูลจริงเช่นชื่องาน/ชื่อคน/หมายเหตุ ติด data-i18n-skip ไว้
// จึงแปลไม่ได้และไม่ควรแปล — เหมือนชื่อแบรนด์ในแผงกรอง)
function uiTexts(root) {
  const out = [];
  const walk = (node) => {
    node.childNodes.forEach((n) => {
      if (n.nodeType === 3) { const t = n.textContent.trim(); if (t) out.push(t); return; }
      if (n.nodeType !== 1) return;
      if (n.getAttribute && n.getAttribute('data-i18n-skip') !== null) return;
      if (/^(SCRIPT|STYLE|CODE|PRE)$/.test(n.tagName)) return;
      walk(n);
    });
  };
  walk(root);
  return out;
}

// เลือกวันที่มีใบงานจริง (ข้อมูลตัวอย่างสุ่มแบบ deterministic จากวันที่)
async function pickDay(w, C, min) {
  const st = C._state;
  for (let i = 0; i < 40 && (!st.data || !st.data.ok); i++) await settle(150);
  const year = String(st.anchorISO).slice(0, 4);
  const days = Object.keys(st.data.days).filter((d) => d.slice(0, 4) === year).sort();
  const iso = days.find((d) => (st.data.days[d].bookings || []).length >= (min || 1)) || days[0];
  return { iso, bookings: st.data.days[iso].bookings || [] };
}

// ===========================================================================
console.log('\n[A] การ์ดใบงานในแผงวันต้องกดได้ และบอกให้รู้ว่ากดได้');
// ===========================================================================
const A = await boot('booking.html');
const w = A.w, d = w.document, C = w.BookingCalendar;
ok('สคริปต์ทั้งหน้าโหลดโดยไม่พัง', A.errs.length === 0, A.errs.slice(0, 2).join(' | '));
ok('โมดูลปฏิทินขึ้น window', !!C && typeof C.openJob === 'function');
const day = await pickDay(w, C, 2);
ok('ข้อมูลตัวอย่างมีวันให้เลือก', !!day.iso, 'iso=' + day.iso);
ok('วันที่เลือกมีใบงานอย่างน้อย 1 ใบ', day.bookings.length >= 1, 'n=' + day.bookings.length);
C.selectDay(day.iso);
await settle(250);
const cs = cards(d);
ok('กดวันแล้วแผงข้างล่างวาดการ์ดใบงาน', cs.length >= 1, 'cards=' + cs.length);
ok('★ ทุกการ์ดเป็นชนิดกดได้ (is-clickable)', cs.every((c) => c.classList.contains('is-clickable')));
ok('★ ทุกการ์ดผูก data-cal-action="open-job" + รหัสใบงาน + วันที่',
  cs.every((c) => c.getAttribute('data-cal-action') === 'open-job' && c.getAttribute('data-job') && c.getAttribute('data-iso') === day.iso),
  cs.map((c) => c.getAttribute('data-job')).join(','));
ok('★ รหัสใบงานบนการ์ดตรงกับข้อมูลจริงของวันนั้น (ไม่มั่ว id)',
  cs.map((c) => c.getAttribute('data-job')).sort().join(',') === day.bookings.map((b) => String(b.id)).sort().join(','),
  cs.map((c) => c.getAttribute('data-job')).join(' | '));
ok('★ มีปุ่มจริงบนการ์ด ให้กดด้วยคีย์บอร์ดได้ (Tab + Enter)',
  cs.every((c) => { const b = c.querySelector('button.cal-job-open'); return !!b && b.type === 'button' && b.getAttribute('data-job') === c.getAttribute('data-job'); }));
ok('★ การ์ดมี title บอกว่ากดแล้วจะเจออะไร', cs.every((c) => /รายการเต็ม/.test(c.getAttribute('title') || '')),
  cs[0] && cs[0].getAttribute('title'));
ok('การ์ดเดิมยังโชว์ข้อมูลย่อครบ (คน · ชื่องาน · สถานะ · จำนวน)',
  cs.every((c) => c.querySelector('.cal-job-person') && c.querySelector('.cal-job-title') && c.querySelector('.cal-status') && c.querySelector('.cal-job-items')));

// ===========================================================================
console.log('\n[B] กดการ์ดแล้วต้องเปิดแผ่น "รายการเต็มของใบงาน"');
// ===========================================================================
const target = day.bookings.slice().sort((a, b) => (b.items || []).length - (a.items || []).length)[0];
const card = cs.find((c) => c.getAttribute('data-job') === String(target.id));
click(w, card);
await settle(250);
const sh = sheetEl(d);
ok('★ แผ่นโผล่ใน body', !!sh && sh.parentElement === d.body);
ok('★ ล็อกการเลื่อนของฉากหลัง (body.bk-open)', d.body.classList.contains('bk-open'));
ok('★ โมดูลรู้ว่าแผ่นเปิดอยู่และกำลังดูใบไหน',
  C._jobSheet.isOpen() === true && C._jobSheet.current().id === String(target.id) && C._jobSheet.current().iso === day.iso,
  JSON.stringify(C._jobSheet.current()));
ok('★ เป็น dialog จริง (role/aria-modal/aria-labelledby ชี้ไปที่หัวข้อที่มีอยู่)',
  (() => { const p = sh.querySelector('.bk-panel'); const id = p && p.getAttribute('aria-labelledby');
    return !!p && p.getAttribute('role') === 'dialog' && p.getAttribute('aria-modal') === 'true' && !!id && !!d.getElementById(id); })());
ok('★ หัวแผ่นบอกว่าเป็นรายการเต็มของใบงาน', /รายการเต็มของใบงาน/.test(sh.querySelector('[data-job-title]').textContent),
  sh.querySelector('[data-job-title]').textContent.trim());
ok('★ มีปุ่มปิดทั้งที่หัวแผ่นและท้ายแผ่น', !!sh.querySelector('.bk-head [data-job-close]') && !!sh.querySelector('.bk-foot [data-job-close]'));
const body = sheetBody(d);
const meta = (label) => {
  const hit = [...body.querySelectorAll('.cal-js-meta dt')].find((dt) => dt.textContent.trim() === label);
  return hit ? hit.parentElement.querySelector('dd').textContent.replace(/\s+/g, ' ').trim() : null;
};
ok('★ ชื่องานในแผ่น = ชื่องานบนการ์ด (ชื่อเต็ม ไม่ถูกตัด)',
  body.querySelector('.cal-js-jobname').textContent.trim() === (target.jobName || 'ไม่ระบุชื่องาน'),
  body.querySelector('.cal-js-jobname').textContent.trim());
ok('★ ผู้จองในแผ่น = คนเดียวกับบนการ์ด (พร้อมจุดสีประจำตัว)',
  meta('ผู้จอง').includes(target.personName || '') && !!body.querySelector('.cal-js-dot'),
  meta('ผู้จอง'));
ok('★ สีของคนในแผ่น = สีเดียวกับการ์ด (hue จากฐานข้อมูล ไม่ใช่สีสุ่มใหม่)',
  (body.querySelector('.cal-js-dot').getAttribute('style') || '').includes(card.style.getPropertyValue('--pc')),
  body.querySelector('.cal-js-dot').getAttribute('style'));
ok('★ สถานะขึ้นเป็นป้ายสีตามสถานะจริง', !!body.querySelector(`.cal-status-${target.status}`), 'status=' + target.status);
ok('★ วันที่ในแผ่น = วันที่กำลังดูบนปฏิทิน', meta('วันที่') === C._helpers.thDateLong(day.iso), meta('วันที่'));
ok('★ รหัสใบจองในแผ่นโชว์ "เต็ม" (การ์ดโชว์แค่ 6 ตัวท้าย)',
  meta('รหัสใบจอง') === String(target.id) && String(target.id).length > 6, meta('รหัสใบจอง'));
if (target.jobLocation) ok('★ สถานที่มาครบ', meta('สถานที่') === target.jobLocation, meta('สถานที่'));
if (target.note) ok('★ หมายเหตุของใบงานมาครบ', meta('หมายเหตุ') === target.note, meta('หมายเหตุ'));

// ===========================================================================
console.log('\n[C] ตารางรายการต้อง "เต็ม" และตัวเลขต้องตรงกับข้อมูลจริง');
// ===========================================================================
const heads = [...body.querySelectorAll('thead th')].map((th) => th.textContent.trim());
ok('★ หัวตารางครบ 9 คอลัมน์ (จอง/คืนแล้ว/ยังไม่คืน/มีในคลัง/ติดจองรวมวันนี้/เหลือวันนี้/สถานะ)',
  heads.length === 9 && ['จำนวนที่จอง', 'คืนแล้ว', 'ยังไม่คืน', 'มีในคลัง', 'ติดจองรวมวันนี้', 'เหลือวันนี้', 'สถานะ'].every((h) => heads.includes(h)),
  heads.join(' | '));
const trs = rows(d);
ok('★ จำนวนแถว = จำนวนรายการในใบงานจริง (ไม่ตัดทอนแบบการ์ด)',
  trs.length === (target.items || []).length, `rows=${trs.length} items=${(target.items || []).length}`);
ok('★ ชื่อของครบทุกชิ้นตามใบงาน',
  trs.map((tr) => tr.querySelector('.cal-js-name span').textContent.trim()).join('|')
    === (target.items || []).map((it) => it.itemName).join('|'),
  trs.map((tr) => tr.querySelector('.cal-js-name span').textContent.trim()).join(' | '));
const numBad = [];
(target.items || []).forEach((it, i) => {
  const c = cells(trs[i]);
  const qty = Number(it.quantity || 0);
  const back = Number(it.returnedQuantity || it.returned_quantity || 0);
  if (Number(c[2]) !== qty || Number(c[3]) !== back || Number(c[4]) !== Math.max(qty - back, 0)) numBad.push(`${it.itemName}: ${c[2]}/${c[3]}/${c[4]} ต่างจาก ${qty}/${back}/${qty - back}`);
});
ok('★ คอลัมน์ จอง / คืนแล้ว / ยังไม่คืน ตรงกับข้อมูลทุกลายการ', numBad.length === 0, numBad.join(' ;; '));
const summary = C._helpers.summarizeDay({ iso: day.iso, bookings: C._state.data.days[day.iso].bookings });
const joinBad = [];
(target.items || []).forEach((it, i) => {
  const c = cells(trs[i]);
  const row = summary.items.find((r) => `${r.itemType}:${r.itemId}` === `${it.itemType}:${it.itemId}`);
  if (!row) { joinBad.push(`${it.itemName}: ไม่เจอในสรุปวัน`); return; }
  if (Number(c[6]) !== row.booked) joinBad.push(`${it.itemName}: ติดจองรวม ${c[6]} != ${row.booked}`);
  if (row.available !== null && Number(c[7]) !== row.available) joinBad.push(`${it.itemName}: เหลือวันนี้ ${c[7]} != ${row.available}`);
});
ok('★ "ติดจองรวมวันนี้ / เหลือวันนี้" เทียบกับทั้งคลังของวันนั้นจริง (รวมใบของคนอื่น)',
  joinBad.length === 0, joinBad.join(' ;; '));
ok('★ ยอดรวมท้ายแผ่นนับจากข้อมูลจริง',
  (() => { const q = (target.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
    const t = body.querySelector('.cal-js-total').textContent.replace(/\s+/g, ' ');
    return t.includes(`${(target.items || []).length} รายการ · ${q} ชิ้น`); })(),
  body.querySelector('.cal-js-total').textContent.replace(/\s+/g, ' ').trim());
ok('★ ยอดคืนแล้ว/ยังไม่คืนรวมทั้งใบ',
  (() => { const q = (target.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
    const b2 = (target.items || []).reduce((s, it) => s + Number(it.returnedQuantity || 0), 0);
    const t = body.querySelector('.cal-js-total').textContent.replace(/\s+/g, ' ');
    return t.includes(`คืนแล้ว ${b2} ชิ้น · ยังไม่คืน ${Math.max(q - b2, 0)} ชิ้น`); })(),
  body.querySelector('.cal-js-total').textContent.replace(/\s+/g, ' ').trim());
ok('★ บอกด้วยว่าวันนั้นมีกี่ใบงาน/กี่คน (ภาพรวมของวันเดียวกัน)',
  body.querySelector('.cal-js-total-day').textContent.includes(`${summary.bookingCount} ใบงาน`),
  body.querySelector('.cal-js-total-day').textContent.trim());

// ===========================================================================
console.log('\n[D] เปิดแผ่นแล้วต้องได้ลิงก์ที่แชร์ได้ (เป็น "หน้า" จริง)');
// ===========================================================================
const qs = new URLSearchParams(w.location.search);
ok('★ URL มี job = รหัสใบงานที่เปิดอยู่', qs.get('job') === String(target.id), w.location.search);
ok('★ URL มี date = วันที่ดูอยู่', qs.get('date') === day.iso, w.location.search);
click(w, sh.querySelector('.bk-foot [data-job-close]'));
await settle(200);
ok('กดปิดแล้วแผ่นหาย', !sheetEl(d) && C._jobSheet.isOpen() === false);
ok('★ ปิดแผ่นแล้ว job หายจาก URL แต่ date ยังอยู่ (ยังดูวันนั้นต่อ)',
  (() => { const q2 = new URLSearchParams(w.location.search); return !q2.get('job') && q2.get('date') === day.iso; })(),
  w.location.search);
ok('★ ปลดล็อกการเลื่อนของฉากหลังแล้ว', !d.body.classList.contains('bk-open'));
// เปิดจากลิงก์ตรง ๆ (เหมือนมีคนส่งลิงก์มาให้)
w.history.replaceState(null, '', `/booking.html?date=${day.iso}&job=${encodeURIComponent(target.id)}`);
ok('เปิดลิงก์ที่มี ?job= แล้วแผ่นต้องเปิดเจอใบงานเดิม',
  C._helpers.openJobFromUrl() === true && C._jobSheet.isOpen() === true
    && C._jobSheet.current().id === String(target.id), JSON.stringify(C._jobSheet.current()));
ok('★ และแผ่นวาดรายการของใบงานนั้นจริง', rows(d).length === (target.items || []).length, 'rows=' + rows(d).length);
w.history.replaceState(null, '', `/booking.html?date=${day.iso}&job=no-such-booking-id`);
C.closeJob();
ok('★ ?job= ที่ไม่มีอยู่จริง → ไม่เปิดแผ่น และไม่ทำให้หน้าพัง',
  C._helpers.openJobFromUrl() === false && !sheetEl(d) && cards(d).length >= 1);
// บูตจากลิงก์จริงทั้งหน้า (init ต้องรอข้อมูลโหลดเสร็จก่อนเปิดแผ่น)
const deep = await boot('booking.html', { query: `?date=${day.iso}&job=${encodeURIComponent(target.id)}` });
await settle(400);
ok('★ เปิดหน้า booking.html?date=…&job=… ตรง ๆ → แผ่นรายการเต็มเปิดให้เอง',
  !!sheetEl(deep.w.document) && deep.w.BookingCalendar._jobSheet.current()
    && deep.w.BookingCalendar._jobSheet.current().id === String(target.id),
  JSON.stringify(deep.w.BookingCalendar._jobSheet.current()));
ok('★ และแผงวันข้างล่างก็เลือกวันนั้นให้ด้วย', deep.w.BookingCalendar._state.selectedISO === day.iso,
  String(deep.w.BookingCalendar._state.selectedISO));
deep.w.close();

// ===========================================================================
console.log('\n[E] ปิดได้ทุกทาง — และต้องไม่ปิดแผงวันข้างล่างไปด้วย');
// ===========================================================================
C.openJob(String(target.id), day.iso);
await settle(200);
click(w, sheetEl(d).querySelector('.bk-head [data-job-close]'));
await settle(200);
ok('กด × ที่หัวแผ่นแล้วปิด', !sheetEl(d));
C.openJob(String(target.id), day.iso);
await settle(200);
click(w, sheetEl(d));
await settle(200);
ok('กดพื้นหลังมืดนอกแผ่นแล้วปิด', !sheetEl(d));
C.openJob(String(target.id), day.iso);
await settle(200);
const anchorBefore = C._state.anchorISO;
esc(w, sheetEl(d).querySelector('.bk-panel'));
await settle(200);
ok('★ กด Esc แล้วปิดแผ่น', !sheetEl(d) && C._jobSheet.isOpen() === false);
ok('★ แต่แผงวันข้างล่างยังอยู่ (ไม่ปิดตามไปด้วย)',
  !!d.querySelector('#calDetail .cal-job') && C._state.selectedISO === day.iso,
  'selectedISO=' + C._state.selectedISO);
d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
await settle(200);
ok('★ แผ่นปิดอยู่ → Esc ยังปิดแผงวันได้เหมือนเดิม (ของเก่าไม่พัง)', C._state.selectedISO === null);
C.selectDay(day.iso); await settle(200);

// ===========================================================================
console.log('\n[F] กำลังอ่านแผ่นอยู่ ปฏิทินข้างหลังต้องไม่เลื่อนเดือนเอง');
// ===========================================================================
C.openJob(String(target.id), day.iso);
await settle(200);
const before = C._state.anchorISO;
d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 't', bubbles: true }));
await settle(200);
ok('★ กด → และ T ตอนแผ่นเปิด → เดือนไม่เลื่อน/ไม่กระโดดไปวันนี้',
  C._state.anchorISO === before && C._state.selectedISO === day.iso,
  `${before} -> ${C._state.anchorISO}`);
C.closeJob();
await settle(150);
d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
await settle(200);
ok('ปิดแผ่นแล้วปุ่มลัดของปฏิทินกลับมาใช้ได้', C._state.anchorISO !== before,
  `${before} -> ${C._state.anchorISO}`);
C.selectDay(day.iso); await settle(200);

// ===========================================================================
console.log('\n[G] ใบงานที่ทับหลายวัน ต้องสลับวันดูในแผ่นได้');
// ===========================================================================
{
  const other = Object.keys(C._state.data.days).sort().find((x) => x !== day.iso && String(x).slice(0, 4) === day.iso.slice(0, 4));
  ok('มีวันอื่นในข้อมูลที่โหลดอยู่ให้ทดสอบ', !!other, 'other=' + other);
  if (other) {
    C._state.data.days[other].bookings.push(JSON.parse(JSON.stringify(target)));   // จำลองใบจองข้ามวัน
    ok('★ jobDaysOf เห็นทั้ง 2 วัน', JSON.stringify(C._helpers.jobDaysOf(String(target.id))) === JSON.stringify([day.iso, other].sort()),
      JSON.stringify(C._helpers.jobDaysOf(String(target.id))));
    C.openJob(String(target.id), day.iso);
    await settle(250);
    const chips = [...sheetBody(d).querySelectorAll('.cal-js-day-chip')];
    ok('★ แผ่นโชว์ชิปวันครบทุกวันที่ใบงานนี้ทับ', chips.length === 2 && chips.map((c) => c.getAttribute('data-job-day')).sort().join(',') === [day.iso, other].sort().join(','),
      chips.map((c) => c.getAttribute('data-job-day')).join(','));
    ok('★ วันที่ดูอยู่ถูกไฮไลต์', chips.find((c) => c.classList.contains('is-on')).getAttribute('data-job-day') === day.iso);
    click(w, chips.find((c) => c.getAttribute('data-job-day') === other));
    await settle(250);
    ok('★ กดชิปอีกวัน → แผ่นสลับไปดูวันนั้น', C._jobSheet.current().iso === other && new URLSearchParams(w.location.search).get('date') === other,
      JSON.stringify(C._jobSheet.current()) + ' ' + w.location.search);
    ok('★ และตาราง/วันที่ในแผ่นคิดจากวันใหม่จริง', meta('วันที่') === C._helpers.thDateLong(other)
      || sheetBody(d).querySelector('.cal-js-meta dd').textContent.trim() === C._helpers.thDateLong(other),
      sheetBody(d).querySelector('.cal-js-meta dd').textContent.trim());
    ok('★ รายการยังครบเท่าเดิม (ใบงานเดียวกัน แค่คนละวัน)', rows(d).length === (target.items || []).length, 'rows=' + rows(d).length);
    C.closeJob();
    await settle(150);
    C._state.data.days[other].bookings = C._state.data.days[other].bookings.filter((b) => String(b.id) !== String(target.id));
    C.renderAll ? C.renderAll() : null;
  }
}

// ===========================================================================
console.log('\n[H] โหมดอังกฤษ — แผ่นต้องไม่มีภาษาไทยค้าง (ยกเว้นข้อมูลจริง)');
// ===========================================================================
{
  const E = await boot('booking.html', { lang: 'en' });
  const ed = E.w.document, EC = E.w.BookingCalendar;
  const eDay = await pickDay(E.w, EC, 1);
  EC.selectDay(eDay.iso);
  await settle(300);
  const eCards = cards(ed);
  ok('โหมดอังกฤษก็วาดการ์ดและปุ่มกดได้', eCards.length >= 1, 'cards=' + eCards.length);
  ok('★ ป้ายบนการ์ดเป็นอังกฤษ', eCards.every((c) => /full list/i.test(c.getAttribute('title') || '') && /full list/i.test(c.querySelector('.cal-job-open').textContent)),
    eCards[0] && eCards[0].querySelector('.cal-job-open').textContent.trim());
  const eTarget = eDay.bookings.slice().sort((a, b) => (b.items || []).length - (a.items || []).length)[0];
  click(E.w, eCards.find((c) => c.getAttribute('data-job') === String(eTarget.id)));
  await settle(600);            // รอ MutationObserver ของ i18n แปลของที่แทรกเข้ามาทีหลัง
  ok('★ แผ่นเปิดในโหมดอังกฤษ', !!sheetEl(ed) && EC._jobSheet.isOpen() === true);
  const thaiLeft = uiTexts(sheetEl(ed)).filter((t) => THAI_RE.test(t));
  ok('★ ไม่มีภาษาไทยค้างในแผ่น (ข้อความ UI — ข้อมูลจริงติด data-i18n-skip)', thaiLeft.length === 0, thaiLeft.slice(0, 6).join(' /// '));
  const eHeads = [...sheetBody(ed).querySelectorAll('thead th')].map((th) => th.textContent.trim());
  ok('★ หัวตารางเป็นอังกฤษครบ', ['Booked qty', 'Not returned', 'In stock', 'Reserved today (all jobs)', 'Free today'].every((h) => eHeads.includes(h)),
    eHeads.join(' | '));
  ok('★ หัวแผ่นเป็นอังกฤษ', /full list/i.test(sheetEl(ed).querySelector('[data-job-title]').textContent),
    sheetEl(ed).querySelector('[data-job-title]').textContent.trim());
  ok('★ และตัวเลขในโหมดอังกฤษยังตรงกับข้อมูล (แปลแล้วไม่เพี้ยน)', rows(ed).length === (eTarget.items || []).length,
    'rows=' + rows(ed).length);
  E.w.close();
}

A.w.close();
console.log('');
if (fails.length) { console.log(`ไม่ผ่าน ${fails.length} ข้อ:`); fails.forEach((f) => console.log('  ✗ ' + f)); }
console.log(`\nผ่าน ${pass} ข้อ` + (fails.length ? ` · ไม่ผ่าน ${fails.length} ข้อ` : ''));
process.exit(fails.length ? 1 : 0);
