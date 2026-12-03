// test/smoke-browser.mjs
// ชุดตรวจ "ในเบราว์เซอร์จำลอง" (jsdom) — รันหน้าเว็บจริงทั้งหน้า แล้วดูผลลัพธ์จริง
//
// ทำไมต้องมีทั้งที่ชุดอื่นเรนเดอร์ใน DOM ปลอมอยู่แล้ว:
//   บั๊กจริงที่เคยหลุดไปถึง production คือ "ปุ่มสลับภาษากดไม่ติด" — js/i18n.js ผูก click
//   เฉพาะในสาขาที่ "สร้างปุ่มเอง" แต่ทุกหน้ามีปุ่มอยู่ใน HTML แล้ว จึงไม่เคยได้ผูกเลย
//   DOM ปลอมของชุดตรวจอื่นไม่มีปุ่มนั้นอยู่ก่อน จึงตรวจไม่เจอโดยโครงสร้าง
//   ชุดนี้โหลด HTML จริง + สคริปต์จริง + CSS จริง จึงเจอ
//
// ต้องติดตั้ง jsdom ก่อน (โปรเจกต์นี้ไม่มี build system จึงไม่บังคับติดตั้ง):
//   npm i --no-save jsdom        (หรือชี้ JSDOM_DIR ไปที่โฟลเดอร์ที่มี node_modules/jsdom)
// ถ้าไม่มี jsdom ชุดนี้จะ "ข้าม" และคืนค่า 0 — ไม่ทำให้ run-all.mjs แดง
//
// รันด้วย: node test/smoke-browser.mjs

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const THAI_RE = /[\u0e00-\u0e7f]/;
const SKIP_TAGS = ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'CODE', 'PRE'];
const PAGES = ['index.html', 'equipment.html', 'fixture.html', 'accessories.html',
  'inventory.html', 'setbuilder.html', 'admin.html', 'booking.html'];

// ---- โหลด jsdom (ถ้าไม่มีก็ข้ามอย่างสุภาพ) ---------------------------------
async function loadJsdom() {
  // ESM ไม่ resolve "โฟลเดอร์" ให้ จึงต้องชี้ไปที่ไฟล์ทางเข้าของแพ็กเกจตรง ๆ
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
  console.log('\n[smoke-browser] ข้าม — ยังไม่ได้ติดตั้ง jsdom');
  console.log('  ติดตั้งด้วย: npm i --no-save jsdom   แล้วรันใหม่\n');
  process.exit(0);
}
const { JSDOM, VirtualConsole } = jsdom;

let pass = 0;
let fail = 0;
const failures = [];
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  ✓ ${name}`); }
  else {
    fail += 1;
    failures.push(name);
    console.log(`  ✗ ${name}${extra ? ` → ${extra}` : ''}`);
  }
};

// stub supabase-js (CDN เอื้อมไม่ถึงใน sandbox) — แค่พอให้ js/supabase-client.js ไม่พัง
const SUPABASE_STUB = `<script>
window.supabase = { createClient: function () {
  const q = { select: () => q, eq: () => q, neq: () => q, gt: () => q, gte: () => q, lt: () => q, lte: () => q,
    or: () => q, in: () => q, order: () => q, limit: () => q, single: () => q, maybeSingle: () => q,
    insert: () => q, update: () => q, upsert: () => q, delete: () => q, rpc: () => q,
    then: (res) => res({ data: [], error: null, count: 0 }) };
  return { from: () => q, rpc: () => Promise.resolve({ data: null, error: { message: 'stub' } }),
    auth: { getUser: () => Promise.resolve({ data: { user: null }, error: null }),
      signInWithPassword: () => Promise.resolve({ data: {}, error: { message: 'stub' } }),
      signOut: () => Promise.resolve({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } };
} };
</script>`;

// stub bootstrap (หน้าเว็บจริงโหลดจาก CDN ซึ่ง sandbox เอื้อมไม่ถึง)
// ถ้าไม่ใส่ js/accessories.js กับ js/admin.js จะพังตั้งแต่บรรทัดแรก แล้วลากทั้งชุดตรวจตาย
const BOOTSTRAP_STUB = `<script>
window.bootstrap = {
  Modal: { getOrCreateInstance: () => ({ show() {}, hide() {}, dispose() {} }), getInstance: () => null },
  Tooltip: function () { return { show() {}, hide() {}, dispose() {} }; },
  Popover: function () { return { show() {}, hide() {}, dispose() {} }; },
  Dropdown: function () { return { show() {}, hide() {}, toggle() {} }; },
  Collapse: function () { return { show() {}, hide() {}, toggle() {} }; },
  Tab: function () { return { show() {} }; },
  Alert: function () { return { close() {} }; },
};
window.bootstrap.Modal.getOrCreateInstance = () => ({ show() {}, hide() {}, dispose() {}, _element: null });
</script>`;

let reloads = 0;

// โหลดหน้าเว็บหนึ่ง ๆ ในเบราว์เซอร์จำลอง
//   lang    = ค่าที่จะฝากล่วงหน้าใน localStorage (จำลองว่าผู้ใช้เคยเลือกภาษาไว้)
//   runBoot = false → ตัดสคริปต์ที่ฝังในหน้าออก (สคริปต์พวกนั้นอ่าน query/ยิงเน็ตจริง)
function loadPage(file, { lang = null, runBoot = false } = {}) {
  reloads = 0;
  let html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  if (!runBoot) html = html.replace(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/g, '');
  // ต้องใช้ function replacement — แบบสตริงจะตีความลำดับ $ ในโค้ด JS ที่แทรกเข้าไป
  html = html.replace(/<script src="https:\/\/cdn[^"]*supabase-js[^"]*"><\/script>/g, () => SUPABASE_STUB);
  html = html.replace(/<script src="https:[^"]*bootstrap[^"]*"><\/script>/g, () => BOOTSTRAP_STUB);
  html = html.replace(/<script src="https:[^"]*"><\/script>/g, () => '<script></script>');
  html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => {
    const f = path.join(ROOT, src);
    return fs.existsSync(f) ? `<script>\n${fs.readFileSync(f, 'utf8')}\n</script>` : '<script></script>';
  });

  const vc = new VirtualConsole();
  const errs = [];
  vc.on('jsdomError', (e) => {
    // jsdom ไม่รองรับ location.reload — มันโยน "Not implemented: navigation"
    // นับข้อความนั้นเป็นหลักฐานว่าโค้ดสั่งรีโหลดหน้าจริง (การสลับภาษาต้องรีโหลด)
    if (/Not implemented: navigation/.test(e.message)) { reloads += 1; return; }
    errs.push(String(e.message).slice(0, 160));
  });

  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: `https://lighting-gh.vercel.app/${file}`,
    virtualConsole: vc,
    beforeParse(window) {
      // อ่านไฟล์ในโปรเจกต์แทนการออกเน็ต (sandbox เข้าถึง supabase.co ไม่ได้)
      // ถ้าคืน ok:false เฉย ๆ โค้ดหน้าเว็บจะ throw แล้วลาก process ตายทั้งก้อน
      window.fetch = async (url) => {
        const rel = String(url).split('?')[0].replace(/^https?:\/\/[^/]+\//, '').replace(/^\//, '');
        const f = path.join(ROOT, rel);
        if (rel && fs.existsSync(f) && fs.statSync(f).isFile()) {
          return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(f, 'utf8')) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      };
      if (lang) window.localStorage.setItem('lighting-gh-lang', lang);
    },
  });
  return { dom, errs, reloadCount: () => reloads };
}

const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));

// นับข้อความไทยที่ยังค้างในโหมด EN (ข้าม script/style และก้อนที่ opt-out ด้วย data-i18n-skip)
function thaiLeftovers(window) {
  const walker = window.document.createTreeWalker(window.document.body, 4 /* SHOW_TEXT */);
  const left = [];
  let n;
  while ((n = walker.nextNode())) {
    const t = n.textContent.replace(/\s+/g, ' ').trim();
    if (!t || !THAI_RE.test(t)) continue;
    const parent = n.parentElement;
    if (!parent || SKIP_TAGS.includes(parent.tagName)) continue;
    if (parent.closest && parent.closest('[data-i18n-skip]')) continue;
    left.push(`${parent.tagName}:${t.slice(0, 60)}`);
  }
  return left;
}

console.log('\n[1] โหมด EN — หน้าเว็บจริงทั้ง 8 หน้าต้องไม่เหลือภาษาไทย');
let totalLeft = 0;
let totalNodes = 0;
for (const file of PAGES) {
  const { dom, errs } = loadPage(file, { lang: 'en' });
  await settle(320);
  const w = dom.window;
  const btn = w.document.getElementById('langToggle');
  const left = thaiLeftovers(w);
  totalLeft += left.length;
  // นับก้อนข้อความทั้งหมดที่ตรวจไป (กันกรณีที่หน้าว่างแล้ว "ผ่าน" แบบปลอม ๆ)
  const walker = w.document.createTreeWalker(w.document.body, 4);
  while (walker.nextNode()) totalNodes += 1;

  ok(`${file}: ไม่มีภาษาไทยเหลือในโหมด EN`, left.length === 0, left.slice(0, 4).join(' /// '));
  ok(`${file}: html lang = en`, w.document.documentElement.getAttribute('lang') === 'en',
    String(w.document.documentElement.getAttribute('lang')));
  ok(`${file}: ปุ่มขึ้น ENG + ธง`, !!btn && /ENG/.test(btn.textContent) && btn.innerHTML.includes('svg'),
    btn ? btn.textContent.trim().slice(0, 20) : 'ไม่มีปุ่ม');
  ok(`${file}: สคริปต์ไม่พังตอนโหลด`, errs.length === 0, errs.slice(0, 2).join(' | '));
  dom.window.close();
}
ok('ตรวจก้อนข้อความไปมากพอ (ไม่ใช่หน้าว่าง)', totalNodes >= 400, String(totalNodes));

console.log('\n[2] ปุ่มสลับภาษา — ต้อง "กดติด" จริง (บั๊กที่เคยหลุดไปถึง production)');
{
  const { dom, reloadCount } = loadPage('index.html');
  await settle(300);
  const w = dom.window;
  const btn = w.document.getElementById('langToggle');
  ok('มีปุ่มอยู่ใน HTML ตั้งแต่แรก', !!btn);
  ok('ปุ่มไม่ถูกซ่อนหลัง i18n ทำงาน', btn.hidden === false, String(btn.hidden));
  ok('เริ่มที่ไทย: ปุ่มขึ้น TH + ธงไทย', /TH/.test(btn.textContent) && btn.innerHTML.includes('svg'), btn.textContent.trim());
  ok('localStorage ว่าง = ยังไม่เคยเลือกภาษา', w.localStorage.getItem('lighting-gh-lang') === null,
    String(w.localStorage.getItem('lighting-gh-lang')));
  btn.click();                       // ← กดจริง (ไม่ใช่ตรวจว่า "น่าจะมี listener")
  ok('กดปุ่มแล้วจำว่าเลือก EN', w.localStorage.getItem('lighting-gh-lang') === 'en',
    String(w.localStorage.getItem('lighting-gh-lang')));
  ok('กดปุ่มแล้วรีโหลดหน้า 1 ครั้ง (ทุกโมดูลต้องเรนเดอร์ตัวเลขปีใหม่)', reloadCount() === 1, String(reloadCount()));
  ok('โมดูลรู้แล้วว่าตอนนี้เป็น EN', w.I18N.isEn() === true);
  // กดซ้ำต้องไม่กลายเป็น "สลับสองครั้ง = ไม่สลับ"
  const before = w.localStorage.getItem('lighting-gh-lang');
  w.I18N.ensureButton();
  w.I18N.ensureButton();
  btn.click();
  ok('เรียก ensureButton() ซ้ำไม่ทำให้ listener ซ้อน (กดครั้งเดียวต้องสลับครั้งเดียว)',
    w.localStorage.getItem('lighting-gh-lang') !== before, w.localStorage.getItem('lighting-gh-lang'));
  dom.window.close();
}

console.log('\n[3] ประตูหมุนในเบราว์เซอร์จริง — booking.html (โหมดข้อมูลตัวอย่าง)');
{
  const { dom, errs } = loadPage('booking.html');
  await settle(300);
  const w = dom.window;
  const Cal = w.BookingCalendar;
  const Demo = w.BookingDemoProvider;
  ok('โหลดโมดูลปฏิทิน + ข้อมูลตัวอย่างได้', !!Cal && !!Demo, errs.slice(0, 2).join(' | '));
  await Cal.init({ provider: Demo, view: 'month' });
  await settle(300);

  const track = w.document.getElementById('calTrack');
  const panes = track.querySelectorAll('.cal-pane');
  // บั๊กจริงที่เคยทำให้ "ปฏิทินไม่แสดง": JS เขียน className ของ #calGrid ทับทั้งดุ้นทุกครั้งที่เรนเดอร์
  // ทำให้ cal-stage-main หลุด -> flex item ไม่มี flex:1 1 auto -> พอแผงเดือนลอย absolute หมด
  // ความกว้างของกรอบจึงยุบเหลือ 0 แล้ว overflow:hidden ของเวทีก็ตัดหายทั้งแผง (jsdom ไม่มีการจัด
  // เลย์เอาต์จึงตรวจความกว้างไม่ได้ แต่ตรวจได้ว่าคลาสยังอยู่ ซึ่งคือต้นเหตุ)
  ok('#calGrid ยังเก็บ cal-stage-main ไว้หลังเรนเดอร์ (ไม่งั้นความกว้างยุบเหลือ 0 → ปฏิทินหายไปทั้งแผง)',
    w.document.getElementById('calGrid').className.includes('cal-stage-main'),
    w.document.getElementById('calGrid').className);
  const byPos = (p) => track.querySelector(`.cal-pane[data-pos="${p}"]`);
  ok('เวทีมี 5 แผง = เห็นจริง 3 เดือน + 2 เดือนรอนอกเวที', panes.length === 5, String(panes.length));
  ok('ทุกแผงเข้าช่องจริงหลังจบจังหวะหมุน', [...panes].every((p) => p.getAttribute('data-pos') === p.getAttribute('data-slot')),
    [...panes].map((p) => `${p.getAttribute('data-pos')}:${p.getAttribute('data-slot')}`).join(' '));
  ok('แผงกลางคือเดือนของ anchor', byPos('0') && byPos('0').getAttribute('data-month') === String(new Date(`${Cal._state.anchorISO}T00:00:00Z`).getUTCMonth()));
  ok('ช่องวันของแผงข้างกดไม่ได้ (tabindex="-1")', byPos('-1').querySelectorAll('.cal-day[tabindex="-1"]').length > 20);
  ok('ช่องวันของแผงกลางยังกดได้ปกติ', byPos('0').querySelectorAll('.cal-day[tabindex="-1"]').length === 0);
  ok('jsdom ไม่มีเลย์เอาต์ → JS ต้องไม่ตั้งความสูงมั่ว (ใช้ค่าสำรองใน CSS)', track.style.minHeight === '', track.style.minHeight);

  const monthOf = () => Cal._state.anchorISO.slice(0, 7);
  const before = monthOf();
  byPos('1').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  ok('คลิกแผงขวา = หมุนไปเดือนถัดไป', monthOf() !== before, `${before} → ${monthOf()}`);
  await settle(200);

  const before2 = monthOf();
  const rotateBtn = track.querySelector('.cal-pane[data-pos="-1"] .cal-pane-rotate');
  ok('แผงข้างมีปุ่มจริงให้คีย์บอร์ด/ตัวอ่านจอใช้ได้', !!rotateBtn);
  rotateBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  ok('กดปุ่ม "ดูเดือนนี้" = หมุนเดือนนั้นเข้ากลาง', monthOf() !== before2, `${before2} → ${monthOf()}`);
  await settle(200);

  const before3 = monthOf();
  w.document.getElementById('calNextMonth').click();
  ok('ลูกศรใหญ่ข้างเวทียังเลื่อนเดือนได้', monthOf() !== before3, `${before3} → ${monthOf()}`);
  await settle(200);

  // ลากด้วยนิ้ว/เมาส์ — ต้องยิง pointer events เอง (jsdom ไม่มี touch)
  const before4 = monthOf();
  const down = new w.Event('pointerdown', { bubbles: true });
  down.clientX = 400; down.clientY = 100; down.button = 0; down.pointerType = 'touch';
  track.dispatchEvent(down);
  const move = new w.Event('pointermove', { bubbles: true });
  move.clientX = 250; move.clientY = 105; move.pointerType = 'touch';
  track.dispatchEvent(move);
  const up = new w.Event('pointerup', { bubbles: true });
  up.clientX = 250; up.clientY = 105; up.pointerType = 'touch';
  track.dispatchEvent(up);
  ok('ลากไปทางซ้าย = ดูเดือนถัดไป (รองรับ touch ไม่ใช่แค่เมาส์)', monthOf() !== before4, `${before4} → ${monthOf()}`);
  await settle(200);

  const before5 = monthOf();
  const wheel = new w.Event('wheel', { bubbles: true, cancelable: true });
  wheel.deltaY = 120; wheel.deltaX = 0;
  track.dispatchEvent(wheel);
  ok('หมุนล้อเมาส์ลง = ดูเดือนถัดไป', monthOf() !== before5, `${before5} → ${monthOf()}`);
  ok('หมุนล้อบนปฏิทินไม่ทำให้หน้าเลื่อนตาม (preventDefault)', wheel.defaultPrevented === true);
  await settle(200);

  w.document.getElementById('calToday').click();
  await settle(200);
  ok('กด "วันนี้" แล้วกลับเดือนปัจจุบัน', Cal._state.anchorISO === w.BookingCalendar._helpers.todayISO(), Cal._state.anchorISO);

  // สลับมุมมองไปมาแล้วคลาสจัดเลย์เอาต์ต้องไม่หลุด (เรนเดอร์ทุกครั้งเขียน className ใหม่)
  Cal.setView('year');
  await settle(120);
  ok('มุมมองปี: cal-stage-main ยังอยู่', w.document.getElementById('calGrid').className.includes('cal-stage-main'), w.document.getElementById('calGrid').className);
  Cal.setView('month');
  await settle(120);
  ok('กลับมามุมมองเดือน: cal-stage-main ยังอยู่ + เวทีกลับมาแสดง', w.document.getElementById('calGrid').className.includes('cal-stage-main')
    && w.document.getElementById('calTrack').hidden === false
    && w.document.getElementById('calTrack').querySelectorAll('.cal-pane').length === 5,
    w.document.getElementById('calGrid').className);

  // เลือกวันในแผงกลาง → แผงใบงานต้องโผล่
  const dayBtn = byPos('0').querySelector('.cal-day[data-cal-action="select"]:not(.is-blank)');
  dayBtn.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle(200);
  const detail = w.document.getElementById('calDetail');
  ok('กดวันในแผงกลางแล้วเห็นแผงใบงาน', !!detail && detail.textContent.trim().length > 0);
  dom.window.close();
}

// ---------------------------------------------------------------------------
// [4] หมวดหมู่ใหญ่บนหน้าเว็บจริง — ต้องรันสคริปต์ที่ฝังในหน้าด้วย (runBoot: true)
//
// ทำไมต้องตรวจในเบราว์เซอร์จำลองทั้งที่มี check-item-categories.mjs อยู่แล้ว:
//   ตัวกรองหมวดและป้ายบนการ์ดอยู่ใน <script> ที่ฝังใน equipment.html ซึ่งชุดตรวจอื่น
//   แตะไม่ถึง (smoke-browser ตัดสคริปต์ฝังในหน้าทิ้งโดยปกติ) และจุดนี้เคยพังแบบ
//   "ไม่ error แต่ผิด" มาแล้ว คือวาดการ์ดก่อนที่ ItemGroups จะโหลดหมวดเสร็จ
//   -> ได้หมวดตั้งต้นค้างอยู่บนจอทั้งที่ admin ตั้งชื่อใหม่ไว้แล้ว
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// [4] แผงกรองแบบติ๊กบนหน้าเว็บจริง — ต้องรันสคริปต์ที่ฝังในหน้าด้วย (runBoot: true)
//
// ทำไมต้องตรวจในเบราว์เซอร์จำลองทั้งที่มี check-item-categories.mjs อยู่แล้ว:
//   แผงกรองและป้ายบนการ์ดอยู่ใน <script> ที่ฝังใน equipment.html ซึ่งชุดตรวจอื่น
//   แตะไม่ถึง และจุดนี้เคยพังแบบ "ไม่ error แต่ผิด" มาแล้วสองครั้ง —
//   (1) วาดการ์ดก่อน ItemGroups โหลดหมวดเสร็จ (2) ป้ายข้อมูลถูกพจนานุกรม i18n แปลทับ
//   รอบนี้เปลี่ยนตัวกรองจาก dropdown เป็นกลุ่มติ๊กถูก จึงตรวจทั้ง "ของเก่าหายจริง"
//   และ "ของใหม่ทำงานจริง" (ติ๊กแล้วรายการเปลี่ยน, OR ในกลุ่ม / AND ข้ามกลุ่ม)
// ---------------------------------------------------------------------------
console.log('\n[4] แผงกรองแบบติ๊กบนหน้าคลังจริง (equipment.html)');
{
  // โหมด EN จงใจ: ชื่อหมวด/แบรนด์/ชนิดเป็น "ข้อมูล" ไม่ใช่ข้อความในพจนานุกรม
  // ถ้าแผงกรองปล่อยป้ายให้ i18n แปล จะเห็นคำแปลมั่ว ๆ ทันที เช่น มี -> has, ไม่มี -> None
  const { dom, errs } = loadPage('equipment.html', { runBoot: true, lang: 'en' });
  await settle(1800);
  const w = dom.window;
  const d = w.document;
  ok('equipment.html: สคริปต์ฝังในหน้าไม่พังตอนโหลด', errs.length === 0, errs.slice(0, 2).join(' | '));

  // ---- (ก) ตัวกรองแบบ dropdown เดิมต้องหายจริง ----
  const goneIds = ['fCategoryKey', 'fType', 'fBrand', 'fIP'];
  ok('★ ไม่มี dropdown ตัวกรองแบบเดิมเหลืออยู่ (ชนิดข้อมูล/หมวดหมู่/แบรนด์/IP)',
    goneIds.every((id) => !d.getElementById(id)), goneIds.filter((id) => d.getElementById(id)).join('/'));
  const panelText = () => (d.getElementById('facetPanel') || { textContent: '' }).textContent;
  ok('★ ไม่มีคำว่า "ชนิดข้อมูล" เหลือในแผงกรอง (ผู้ใช้ขอให้เอาออก ใช้ "ประเภท" แทน)',
    !/ชนิดข้อมูล|Data type/i.test(panelText()), panelText().slice(0, 90));
  // ตัวเลือกที่ยังต้องอยู่คือ "เรียงลำดับ" กับ "จำนวนต่อหน้า" — ไม่ใช่ตัวกรอง
  ok('แต่ตัวเรียงลำดับกับจำนวนต่อหน้ายังอยู่ (ไม่ได้ลบเพลิน)',
    !!d.getElementById('fSort') && !!d.getElementById('fPageSize'));

  // ---- (ข) แผงกรองใหม่: กลุ่มติ๊กถูก + นับจำนวน ----
  const boxes = [...d.querySelectorAll('#facetPanel [data-facet-box]')];
  const keys = boxes.map((b) => b.getAttribute('data-facet-box'));
  ok('★ วาดกลุ่มกรองครบทั้ง 10 กลุ่มตามลำดับที่กำหนด',
    JSON.stringify(keys) === JSON.stringify(
      ['categoryKey', 'category', 'brand', 'ip', 'wireless', 'color', 'battery', 'inStock', 'maxWeight', 'maxPower']),
    keys.join('/'));
  ok('★ ไม่มี <select> เหลือในแผงกรอง — ทุกอย่างเป็นช่องติ๊กหรือช่องตัวเลข',
    !d.querySelector('#facetPanel select'));
  const opts = [...d.querySelectorAll('#facetPanel .facet-opt')];
  ok('★ มีตัวเลือกให้ติ๊กจริง (ชนิด + แบรนด์ + หมวดหมู่ รวมกัน)', opts.length > 20, String(opts.length));
  ok('★ ทุกตัวเลือกโชว์จำนวนของข้างชื่อ (ผู้ใช้ขอให้มีนับ)',
    opts.every((l) => /^\d+$/.test((l.querySelector('.facet-opt-n') || {}).textContent || '')));
  ok('★ ป้ายกลุ่มเป็นอังกฤษครบ (มาจาก labelEn ในโค้ด ไม่ใช่พจนานุกรม)',
    JSON.stringify([...d.querySelectorAll('#facetPanel .facet-name')].map((e) => e.textContent.trim()))
      === JSON.stringify(['Category', 'Type', 'Brand', 'IP Rating', 'Wireless', 'Color capability', 'Battery powered', 'In stock']),
    [...d.querySelectorAll('#facetPanel .facet-name')].map((e) => e.textContent.trim()).join('/'));
  ok('★ ป้ายกลุ่มตัวเลขแปลแล้ว + placeholder เป็นอังกฤษ',
    JSON.stringify([...d.querySelectorAll('#facetPanel .facet-num-label')].map((e) => e.textContent.trim()))
      === JSON.stringify(['Max weight', 'Max power draw'])
      && d.getElementById('facetNum-maxWeight').getAttribute('placeholder') === 'e.g. 5',
    d.getElementById('facetNum-maxWeight') ? d.getElementById('facetNum-maxWeight').getAttribute('placeholder') : '-');
  ok('★ ไม่มีภาษาไทยหลงในแผงกรอง (ชื่อหมวด/แบรนด์เป็นข้อมูล ต้องยกเว้นพจนานุกรม)',
    !THAI_RE.test(panelText()), (panelText().match(/[ก-๙]+/g) || []).slice(0, 6).join('/'));
  ok('★ ป้ายทุกตัวที่มาจากข้อมูลมี data-i18n-skip (กันพจนานุกรมแปลทับชื่อที่ admin ตั้งเอง)',
    [...d.querySelectorAll('#facetPanel .facet-opt-name, #facetPanel .facet-name, #facetPanel .facet-num-label')]
      .every((e) => e.hasAttribute('data-i18n-skip')));
  ok('★ ป้าย Wireless ไม่ถูกพจนานุกรมแปลมั่ว (ต้องเป็น Yes/CRMX/No ไม่ใช่ has/None)',
    JSON.stringify([...d.querySelectorAll('[data-facet-box="wireless"] .facet-opt-name')].map((e) => e.textContent.trim()).sort())
      === JSON.stringify(['CRMX', 'No', 'Yes']),
    [...d.querySelectorAll('[data-facet-box="wireless"] .facet-opt-name')].map((e) => e.textContent.trim()).join('/'));
  ok('★ ตัวเลือกมากกว่า 8 ตัวถูกพับไว้หลังปุ่ม "more" (แผงไม่ยาวเป็นหางว่าว)',
    !!d.querySelector('[data-facet-toggle-more="brand"]') && /more/i.test(d.querySelector('[data-facet-toggle-more="brand"]').textContent),
    d.querySelector('[data-facet-toggle-more="brand"]') ? d.querySelector('[data-facet-toggle-more="brand"]').textContent : 'ไม่มีปุ่ม');

  // ---- (ค) กริยาจริง: ติ๊กแล้วรายการต้องเปลี่ยน ----
  // resultCount คือจำนวนจริงทั้งชุด — .fixture-card นับได้แค่หน้าแรกของ pagination
  const rc = () => Number((d.getElementById('resultCount').textContent.match(/(\d+)/) || [0, 0])[1]);
  const cards = () => [...d.querySelectorAll('.fixture-card')];
  const total = rc();
  ok('การ์ดวาดขึ้นจริงจาก data/*.json', total > 50, String(total));

  const catLabels = () => [...d.querySelectorAll('.fixture-card .card-body > div.small > div > strong')]
    .map((e) => e.textContent.trim());
  ok('★ ป้ายบนการ์ดเป็นชื่อหมวด (ภาษาอังกฤษ) ไม่ใช่ "Fixture" แบบเดิม',
    catLabels().length > 0 && catLabels().includes('Lights') && !catLabels().includes('Fixture')
      && !catLabels().some((t) => THAI_RE.test(t)),
    [...new Set(catLabels())].slice(0, 6).join('/'));

  const countsOf = (key) => [...d.querySelectorAll(`[data-facet-box="${key}"] input[data-facet]`)]
    .map((i) => ({ v: i.value, n: Number(i.closest('label').querySelector('.facet-opt-n').textContent) }));
  const cats = countsOf('categoryKey');
  ok('★ กติกาใหม่: อิเล็กทอนิค + ของแต่งแสง อยู่ในหมวด "ไฟ" หมด (นับได้เท่ากับทั้งคลัง)',
    (cats.find((c) => c.v === 'light') || {}).n === total, JSON.stringify(cats));
  ok('★ อีก 5 หมวดยังโชว์อยู่แม้จำนวนเป็น 0 (ให้เห็นว่ามีหมวดนี้แต่ไม่มีของ ไม่ใช่หายไปเฉย ๆ)',
    cats.length === 6 && cats.filter((c) => c.n === 0).length === 5, JSON.stringify(cats));
  ok('★ ตัวเลือกที่มี 0 รายการถูกทำเป็นจาง ๆ แต่ยังกดได้ (ไม่ disable จนผู้ใช้งง)',
    [...d.querySelectorAll('[data-facet-box="categoryKey"] .facet-opt.is-zero')].length === 5
      && [...d.querySelectorAll('[data-facet-box="categoryKey"] .facet-opt.is-zero input')].every((i) => !i.disabled));

  // เปลี่ยนค่าแล้วต้องยิง event change เอง (jsdom ไม่ทำให้)
  const tick = (key, value) => {
    const box = d.querySelector(`[data-facet-box="${key}"]`);
    const inp = [...box.querySelectorAll('input[data-facet]')].find((i) => i.value === value)
      || (() => { const t = box.querySelector(`[data-facet-toggle-more="${key}"]`); if (t) t.click();
        return [...box.querySelectorAll('input[data-facet]')].find((i) => i.value === value); })();
    if (!inp) return false;
    inp.checked = !inp.checked;
    inp.dispatchEvent(new w.Event('change', { bubbles: true }));
    return true;
  };
  const pillTexts = () => [...d.querySelectorAll('#facetPills .fpill')].map((b) => b.textContent.replace(/\s+/g, ' ').trim());

  ok('ติ๊กหมวด "ริก" (ยังไม่มีของในข้อมูลตัวอย่าง) ได้จริง', tick('categoryKey', 'rig'));
  await settle(400);
  ok('★ ติ๊กหมวดที่ไม่มีของ → 0 รายการ ไม่ใช่ค้างของเดิม', rc() === 0, String(rc()));
  ok('และขึ้นข้อความบอก ไม่ปล่อยหน้าขาว', /No items match|ไม่พบข้อมูล/.test(d.body.textContent));
  ok('ข้อความนั้นแปลเป็นอังกฤษแล้ว', /No items match/.test(d.body.textContent),
    d.body.textContent.match(/ไม่พบข้อมูล[^\n]{0,30}/) ? 'ยังมีภาษาไทย' : '');
  ok('★ สิ่งที่ติ๊กไว้โผล่เป็นแถบ chip ให้เห็น + มีปุ่มล้างทั้งหมด',
    pillTexts().some((t) => /Rigging/.test(t)) && pillTexts().some((t) => /Clear all/i.test(t)),
    pillTexts().join(' | '));

  ok('ยกเลิก "ริก" แล้วติ๊ก "ไฟ"', tick('categoryKey', 'rig') && tick('categoryKey', 'light'));
  await settle(400);
  ok('★ ติ๊กหมวด "ไฟ" → ได้ของครบทั้งคลัง (ตามกติกาใหม่)', rc() === total, `${rc()} / ${total}`);

  ok('ติ๊กแบรนด์ Aputure (ซ้อนกับหมวดไฟ = AND ข้ามกลุ่ม)', tick('brand', 'Aputure'));
  await settle(400);
  const afterBrand = rc();
  ok('★ AND ข้ามกลุ่ม: จำนวนลดลง', afterBrand > 0 && afterBrand < total, `${afterBrand} / ${total}`);
  ok('★ ทุกการ์ดที่เหลือเป็น Aputure จริง', cards().length > 0 && cards().every((c) => /Aputure/.test(c.textContent)));
  ok('★ URL ถูกเขียนตาม (แชร์ลิงก์แล้วได้ผลลัพธ์เดิม)', /[?&]brand=Aputure/.test(w.location.search), w.location.search);

  ok('ติ๊กแบรนด์ Astera เพิ่ม (กลุ่มเดียวกัน = OR)', tick('brand', 'Astera'));
  await settle(400);
  const afterOr = rc();
  ok('★ OR ในกลุ่มเดียวกัน: จำนวนเพิ่มขึ้น', afterOr > afterBrand, `${afterOr} > ${afterBrand}`);

  // ปิดทีละตัวจาก chip — ทางที่ผู้ใช้ใช้บ่อยที่สุด
  const asteraPill = [...d.querySelectorAll('#facetPills .fpill')].find((b) => /Astera/.test(b.textContent));
  ok('★ chip ของ Astera มีอยู่ให้กดปิด', !!asteraPill, pillTexts().join(' | '));
  if (asteraPill) asteraPill.click();
  await settle(400);
  ok('★ กด ✕ ที่ chip แล้วกลับมานับเท่าเดิม', rc() === afterBrand, `${rc()} / ${afterBrand}`);

  const clearAll = [...d.querySelectorAll('#facetPills .fpill')].find((b) => /Clear all/i.test(b.textContent));
  ok('★ ปุ่มล้างทั้งหมดอยู่ในแถบ chip', !!clearAll, pillTexts().join(' | '));
  if (clearAll) clearAll.click();
  await settle(400);
  ok('★ ล้างทั้งหมด → รายการกลับมาครบและแถบ chip ซ่อน', rc() === total && d.getElementById('facetPills').hidden,
    `${rc()} / ${total} hidden=${d.getElementById('facetPills').hidden}`);
  ok('★ และ checkbox ทุกตัวถูกยกเลิกจริง (ไม่เหลือติ๊กค้างให้งง)',
    [...d.querySelectorAll('#facetPanel input[data-facet]')].every((i) => !i.checked));

  // ช่องตัวเลข: หน่วง 350ms แล้วค่อยกรอง
  const numW = d.getElementById('facetNum-maxWeight');
  numW.value = '5';
  numW.dispatchEvent(new w.Event('input', { bubbles: true }));
  await settle(600);
  ok('★ กรองด้วยน้ำหนักไม่เกิน 5 kg ได้', rc() < total && /[?&]w=5/.test(w.location.search), `${rc()} ${w.location.search}`);
  d.getElementById('fReset').click();
  await settle(400);
  // อ่านช่องตัวเลข "หลัง" reset ใหม่ — facet.render() สร้าง node ทั้งแผงใหม่ทุกครั้ง
  // ถ้ายังถือ reference เก่าไว้จะได้ค่าเดิมติดมือมา ซึ่งไม่ใช่ความผิดของเว็บ
  const numAfter = d.getElementById('facetNum-maxWeight');
  ok('★ ปุ่มล้างตัวกรองหลักคืนค่าครบ (รวมช่องตัวเลข)',
    rc() === total && numAfter && numAfter.value === '', `${rc()} "${numAfter ? numAfter.value : '-'}"`);
  dom.window.close();
}

{
  // หน้าแรก: สรุปตามหมวดหมู่ + ลิงก์ ?cat= ที่ต้องต่อเข้ากับตัวกรองข้างบนได้จริง
  const { dom, errs } = loadPage('index.html', { runBoot: true, lang: 'en' });
  await settle(1400);
  const w = dom.window;
  const d = w.document;
  ok('index.html: สคริปต์ฝังในหน้าไม่พังตอนโหลด', errs.length === 0, errs.slice(0, 2).join(' | '));
  // ต้องอ่านจาก <h5> ตรง ๆ — d.body.textContent รวมข้อความใน <script> ที่ฝังไว้ด้วย
  // (พจนานุกรม i18n ยังมีคำแปลเก่า "Summary by data group" ค้างอยู่ จึงเจอของปลอม)
  const heads = [...d.querySelectorAll('h5')].map((h) => h.textContent.trim());
  ok('หัวข้อเปลี่ยนเป็น "Summary by category" (เดิม "Summary by data group")',
    heads.includes('Summary by category') && !heads.includes('Summary by data group'), heads.join('/'));
  const items = [...d.getElementById('typeBreakdown').children];
  ok('มีแถวสรุป', items.length > 0, String(items.length));
  const names = items.map((li) => (li.querySelector('strong') || {}).textContent || '');
  ok('★ สรุปเป็นชื่อหมวด ไม่ใช่ Fixture/Controller/Power',
    names.includes('Lights') && !names.includes('Fixture') && !names.some((n) => THAI_RE.test(n)),
    names.join('/'));
  // กติการอบ 13: อิเล็กทอนิคกับของแต่งแสงถูกย้ายเข้า "ไฟ" หมด แถวสรุปจึงเหลือแถวเดียว
  // (ของที่ยังไม่มีในคลังจริง ๆ จะไม่ถูกวาดเป็นแถว 0 ให้รกหน้าแรก)
  ok('★ สรุปเหลือหมวดเดียวคือ Lights และนับได้ครบทุกชิ้น',
    names.length === 1 && names[0] === 'Lights' && /\d{2,}/.test(items[0].textContent),
    names.join('/') + ' | ' + items[0].textContent.trim().replace(/\s+/g, ' '));
  const hrefs = items.map((li) => (li.querySelector('a') || {}).getAttribute?.('href') || '');
  ok('★ ลิงก์ไป equipment.html?cat=<key> (ไม่ใช่ ?type= แบบเดิม)',
    hrefs.length > 0 && hrefs.every((h) => /^equipment\.html\?cat=[a-z]+$/.test(h)), hrefs.join('/'));
  ok('ป้ายหมวดมี data-i18n-skip (ชื่อมาจากฐานข้อมูล)',
    items.every((li) => { const st = li.querySelector('strong'); return st && st.hasAttribute('data-i18n-skip'); }));
  dom.window.close();
}

console.log('');
if (fail) {
  console.log(`สรุป: ผ่าน ${pass} / ไม่ผ่าน ${fail}`);
  console.log(`รายการที่ไม่ผ่าน:\n  - ${failures.join('\n  - ')}\n`);
  process.exit(1);
}
console.log(`สรุป: ผ่าน ${pass} / ไม่ผ่าน 0\n`);
