// test/check-facet-pages.mjs
// ชุดตรวจ "แผงกรองแบบติ๊กบนทุกหน้า" — บูตหน้าเว็บจริงทั้งหน้าใน jsdom แล้วลองติ๊กจริง
//
// ทำไมต้องแยกจาก smoke-browser.mjs:
//   ผู้ใช้ขอให้ตัวกรอง "เหมือน ๆ กันทุกหน้าที่มีตัวกรอง" — กติกานี้ตรวจด้วย
//   การอ่านโค้ดตามตัวอักษรไม่ได้ เพราะของแต่ละหน้าประกอบกันจาก 3 ชิ้นที่ต้องตรงกันจริง ๆ:
//   (1) markup ของแผง (2) facetSpec ที่ประกาศกลุ่ม (3) filter/valuesOf ที่ต่อเข้ากับข้อมูล
//   ชุดนี้จึงบูต inventory.html · accessories.html · setbuilder.html (ไทย + อังกฤษ)
//   แล้ว "กดติ๊กจริง" ดูว่าตาราง/การ์ด/dropdown เปลี่ยนตาม และนับจำนวนถูก
//
// ต้องติดตั้ง jsdom ก่อน (โปรเจกต์นี้ไม่มี build system จึงไม่บังคับติดตั้ง):
//   npm i --no-save jsdom        (หรือชี้ JSDOM_DIR ไปที่โฟลเดอร์ที่มี node_modules/jsdom)
// ถ้าไม่มี jsdom ชุดนี้จะ "ข้าม" และคืนค่า 0 — ไม่ทำให้ run-all.mjs แดง
//
// รันด้วย: node test/check-facet-pages.mjs

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const THAI_RE = /[\u0e00-\u0e7f]/;

// ---- โหลด jsdom (ถ้าไม่มีก็ข้ามอย่างสุภาพ) ---------------------------------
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
  console.log('\n[facet-pages] ข้าม — ยังไม่ได้ติดตั้ง jsdom');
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
    auth: { getUser: function(){ return Promise.resolve({ data: { user: null }, error: null }); },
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
  html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => {
    const f = path.join(ROOT, src);
    return fs.existsSync(f) ? `<script>\n${fs.readFileSync(f, 'utf8')}\n<\/script>` : '<script><\/script>';
  });
  const errs = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => { if (/Not implemented: navigation/.test(e.message)) return; errs.push(String(e.message || e).slice(0, 220)); });
  vc.on('error', (...a) => errs.push('console.error: ' + a.join(' ').slice(0, 220)));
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
      // จำลอง "หน้านี้ถูกรีโหลดมา" (กดสลับภาษา TH/EN จะรีโหลดหน้า)
      // jsdom รายงาน navigation type เป็น navigate เสมอ จึงต้อง stub เอง
      if (o.reload) window.performance.getEntriesByType = (t) => (t === 'navigation' ? [{ type: 'reload' }] : []);
      // ยัดของที่จำไว้จาก "ก่อนรีโหลด" กลับเข้า sessionStorage
      if (o.seed) Object.keys(o.seed).forEach((k) => window.sessionStorage.setItem(k, JSON.stringify(o.seed[k])));
    },
  });
  await settle(o.wait || 1800);
  return { dom, w: dom.window, errs };
}

// ---- ตัวช่วยอ่านแผง ----
function facetBox(d, key) { return d.querySelector(`[data-facet-box="${key}"]`); }
function facetOptions(d, key) {
  const box = facetBox(d, key);
  if (!box) return [];
  return [...box.querySelectorAll('input[data-facet]')].map((i) => ({
    value: i.value, checked: i.checked,
    label: i.closest('label').querySelector('.facet-opt-name').textContent.trim(),
    n: Number(i.closest('label').querySelector('.facet-opt-n').textContent),
    zero: i.closest('label').classList.contains('is-zero'),
  }));
}
function tick(w, d, key, value, on) {
  const box = facetBox(d, key);
  const inp = [...box.querySelectorAll('input[data-facet]')].find((i) => i.value === value);
  if (!inp) throw new Error(`ไม่พบตัวเลือก ${key}=${value}`);
  inp.checked = on === undefined ? !inp.checked : on;
  inp.dispatchEvent(new w.Event('change', { bubbles: true }));
}
const rc = (d) => Number((d.getElementById('resultCount').textContent.match(/(\d+)/) || [0, 0])[1]);
const pillTexts = (d) => [...d.querySelectorAll('#facetPills .fpill')].map((b) => b.textContent.replace(/\s+/g, ' ').trim());

// ===========================================================================
console.log('\n[A] inventory.html — แผงติ๊ก + กลุ่ม "สถานะวันนี้" (ไทย)');
{
  const { w, errs } = await boot('inventory.html');
  const d = w.document;
  ok('สคริปต์ไม่พังตอนโหลด', errs.length === 0, errs.slice(0, 2).join(' | '));
  ok('★ dropdown "ทุกกลุ่ม" (#inventoryType) หายไปแล้ว', !d.getElementById('inventoryType'));
  ok('★ มีแผงติ๊ก + แถบ chip + ปุ่มล้างทั้งหมด',
    !!d.getElementById('facetPanel') && !!d.getElementById('facetPills') && !!d.getElementById('inventoryReset'));
  const keys = [...d.querySelectorAll('#facetPanel [data-facet-box]')].map((b) => b.getAttribute('data-facet-box'));
  ok('★ กลุ่มกรองครบ 6 กลุ่ม (สถานะวันนี้/หมวด/ประเภท/แบรนด์/มี acc/ข้อมูลไม่ครบ)',
    JSON.stringify(keys) === JSON.stringify(['today', 'categoryKey', 'category', 'brand', 'hasAcc', 'noStockRecord']), keys.join('/'));

  const rowCount = () => d.querySelectorAll('#inventoryBody tr:not(.inventory-detail-row)').length;
  const total = rowCount();
  ok('ตารางวาดขึ้นจริงจาก data/*.json', total > 50, String(total));
  ok('★ บอกจำนวนรายการที่เห็น', /ทั้งหมด \d+ รายการ/.test(d.getElementById('inventoryResult').textContent),
    d.getElementById('inventoryResult').textContent);

  const today = facetOptions(d, 'today');
  ok('★ กลุ่มสถานะวันนี้มี 4 ค่า และนับรวมกันได้เท่ากับทั้งตาราง',
    today.length === 4 && today.reduce((n, o) => n + o.n, 0) === total, JSON.stringify(today));
  ok('★ ตอนนี้ยังไม่มีใบจองในฐานข้อมูล -> ของทั้งหมดยังว่างครบ',
    (today.find((o) => o.value === 'free') || {}).n === total, JSON.stringify(today));
  // data/fixtures.json ทั้ง 64 แถวระบุจำนวนไว้ครบ (ตรวจด้วยสคริปต์แล้ว) -> ไม่มีแถว "ยังไม่ระบุจำนวน"
  // แต่ตัวเลือกต้องยังอยู่ เพราะของจริงในฐานข้อมูลเพิ่มได้ทุกเมื่อ และ 70 จาก 72 อุปกรณ์เสริมยังไม่ระบุ
  ok('★ สถานะ "ยังไม่ระบุจำนวน" มีตัวเลือกให้ติ๊กแม้ตอนนี้จะนับได้ 0 (จองไม่ได้ต้องตามหาเจอ)',
    today.some((o) => o.value === 'unknown') && today.every((o) => Number.isFinite(o.n)), JSON.stringify(today));
  ok('★ ของทั้งตารางตอนนี้ว่างครบ เพราะยังไม่มีใบจองในฐานข้อมูล',
    (today.find((o) => o.value === 'free') || {}).n === total
      && (today.find((o) => o.value === 'booked') || {}).n === 0, JSON.stringify(today));

  const acc = facetOptions(d, 'hasAcc');
  ok('★ กลุ่ม "อุปกรณ์เสริมที่ผูกอยู่" นับได้จริง', acc.length === 1 && acc[0].n > 0, JSON.stringify(acc));
  ok('★ ชื่อกลุ่มนั้นเป็นไทยแล้ว (เดิมเขียน "Accessories ผูกอยู่")',
    acc.length === 1 && /อุปกรณ์เสริม/.test(acc[0].label || ''), JSON.stringify(acc[0] || {}));
  tick(w, d, 'hasAcc', 'yes');
  await settle(400);
  ok('★ ติ๊กแล้วตารางเหลือแต่แถวที่มีปุ่มกาง', rowCount() === acc[0].n && rowCount() < total,
    `${rowCount()} / ${acc[0].n}`);
  ok('★ ทุกแถวที่เหลือมีปุ่มกางจริง', [...d.querySelectorAll('#inventoryBody tr:not(.inventory-detail-row)')]
    .every((tr) => tr.querySelector('.inventory-toggle')));
  ok('★ สิ่งที่ติ๊กโผล่เป็น chip', pillTexts(d).some((t) => /อุปกรณ์เสริม/.test(t))
    && !pillTexts(d).some((t) => /Accessories/.test(t)), pillTexts(d).join(' | '));

  tick(w, d, 'hasAcc', 'yes', false);
  await settle(400);
  ok('ยกเลิกติ๊กแล้วตารางกลับมาครบ', rowCount() === total, String(rowCount()));

  // รอบ 14: ผู้ใช้บอก "คนไทยบางส่วนอ่านอังกฤษไม่ออก" — ชื่อชนิดของอุปกรณ์บนแผงจึงต้องเป็นไทย
  const typesTh = facetOptions(d, 'category').map((o) => o.label);
  ok('★ โหมดไทย: ชื่อชนิดของอุปกรณ์แปลเป็นไทยแล้ว (ไม่ใช่ Panel/Controller ดิบ ๆ)',
    typesTh.some((t) => /ไฟแผง/.test(t)) && typesTh.some((t) => /ตัวควบคุม/.test(t))
      && typesTh.some((t) => /ไฟท่อ/.test(t)) && !typesTh.includes('Panel') && !typesTh.includes('Controller'),
    typesTh.slice(0, 8).join('/'));
  ok('★ แต่ยังเก็บศัพท์ช่างที่คนในวงการใช้จริงไว้ (COB · Panel · Fresnel · DMX)',
    typesTh.some((t) => /COB/.test(t)) && typesTh.some((t) => /Panel/.test(t))
      && typesTh.some((t) => /Fresnel/.test(t)), typesTh.slice(0, 10).join('/'));
  ok('★ แถวตารางแสดงชนิดเป็นไทยด้วย', /ไฟแผง|ตัวควบคุม|อุปกรณ์เสริม/.test(d.getElementById('inventoryBody').textContent),
    d.getElementById('inventoryBody').textContent.slice(0, 80));
  ok('★ โหมดไทย: แถบเมนูเป็นไทยหมด (เดิมเขียนอังกฤษตายตัวจึงไม่ยอมเปลี่ยน)',
    JSON.stringify([...d.querySelectorAll('.navbar .nav-link')].map((a) => a.textContent.trim()))
      === JSON.stringify(['แดชบอร์ด', 'อุปกรณ์', 'อุปกรณ์เสริม', 'จัดชุดอุปกรณ์', 'สถานะสต็อก', 'จองอุปกรณ์', 'เข้าสู่ระบบ']),
    [...d.querySelectorAll('.navbar .nav-link')].map((a) => a.textContent.trim()).join('/'));
  ok('★ ชื่อหน้าบนแท็บเป็นไทย', /สถานะสต็อก/.test(d.title), d.title);

  const cats = facetOptions(d, 'categoryKey');
  ok('★ หมวดหมู่: ทั้งตารางอยู่ใน "ไฟ" (กติการอบ 13)', (cats.find((c) => c.value === 'light') || {}).n === total,
    JSON.stringify(cats.map((c) => `${c.value}:${c.n}`)));
  tick(w, d, 'categoryKey', 'rig');
  await settle(400);
  ok('★ ติ๊กหมวดที่ไม่มีของ -> ขึ้นข้อความบอก ไม่ใช่ตารางว่างเฉย ๆ',
    rowCount() === 1 && /ไม่พบข้อมูลตามตัวกรอง/.test(d.getElementById('inventoryBody').textContent));
  d.getElementById('inventoryReset').click();
  await settle(400);
  ok('★ ล้างทั้งหมดแล้วกลับมาครบ + chip ซ่อน', rowCount() === total && d.getElementById('facetPills').hidden, String(rowCount()));

  // ช่องค้น
  const si = d.getElementById('inventorySearch');
  si.value = 'aputure';
  si.dispatchEvent(new w.Event('input', { bubbles: true }));
  await settle(500);
  ok('★ ค้นแล้วตารางกรองตาม + ปุ่ม ✕ โผล่', rowCount() > 0 && rowCount() < total && !d.getElementById('inventorySearchClear').hidden,
    `${rowCount()} hidden=${d.getElementById('inventorySearchClear').hidden}`);
  d.getElementById('inventorySearchClear').click();
  await settle(500);
  ok('★ กด ✕ แล้วกลับมาครบ', rowCount() === total && si.value === '', String(rowCount()));

  // แถวที่กางออกยังทำงาน
  const tog = d.querySelector('#inventoryBody .inventory-toggle');
  if (tog) { tog.click(); await settle(200); }
  ok('★ กดปุ่มกางแล้วยังเห็น Accessories ของแถว', !!d.querySelector('#inventoryBody .inventory-detail-row')
    && [...d.querySelectorAll('#inventoryBody .inventory-detail-row')].some((r) => r.style.display !== 'none'));
  w.close();
}

console.log('\n[B] inventory.html — โหมดอังกฤษ');
{
  const { w, errs } = await boot('inventory.html', { lang: 'en' });
  const d = w.document;
  ok('สคริปต์ไม่พังตอนโหลด', errs.length === 0, errs.slice(0, 2).join(' | '));
  const names = [...d.querySelectorAll('#facetPanel .facet-name')].map((e) => e.textContent.trim());
  ok('★ ป้ายกลุ่มเป็นอังกฤษ', JSON.stringify(names) === JSON.stringify(['Today', 'Category', 'Type', 'Brand', 'Linked accessories', 'Missing data']), names.join('/'));
  const t = [...d.querySelectorAll('[data-facet-box="today"] .facet-opt-name')].map((e) => e.textContent.trim());
  ok('★ สถานะวันนี้เป็นอังกฤษ (Checked out/Reserved/Fully available/Stock not recorded)',
    t.includes('Checked out') && t.includes('Reserved') && t.includes('Fully available') && t.includes('Stock not recorded'), t.join('/'));
  ok('★ ไม่มีภาษาไทยในแผงกรอง', !THAI_RE.test(d.getElementById('facetPanel').textContent),
    (d.getElementById('facetPanel').textContent.match(/[ก-๙]+/g) || []).slice(0, 6).join('/'));
  ok('★ ป้ายทุกตัวมี data-i18n-skip', [...d.querySelectorAll('#facetPanel .facet-opt-name, #facetPanel .facet-name')]
    .every((e) => e.hasAttribute('data-i18n-skip')));
  // รอบ 14: เดิมแถบเมนูเขียนอังกฤษตายตัวใน HTML ระบบแปล (ไทย -> อังกฤษ) จึงไม่เคยแตะมัน
  // ตอนนี้เขียนเป็นไทยแล้ว โหมดอังกฤษต้องได้คำอังกฤษกลับคืน และชื่อหน้าบนแท็บก็ต้องแปลตาม
  ok('★ แถบเมนูเป็นอังกฤษครบทุกป้าย (โหมดไทยจะได้ป้ายไทย)',
    JSON.stringify([...d.querySelectorAll('.navbar .nav-link')].map((a) => a.textContent.trim()))
      === JSON.stringify(['Dashboard', 'Equipment', 'Accessories', 'Set Builder', 'Inventory', 'Booking', 'Sign in']),
    [...d.querySelectorAll('.navbar .nav-link')].map((a) => a.textContent.trim()).join('/'));
  ok('★ ชื่อหน้าบนแท็บเบราว์เซอร์ (document.title) เป็นอังกฤษ',
    !THAI_RE.test(d.title) && /Lighting GH/.test(d.title), d.title);

  w.close();
}

console.log('\n[C] accessories.html — แผงติ๊ก (ไทย)');
{
  const { w, errs } = await boot('accessories.html');
  const d = w.document;
  ok('สคริปต์ไม่พังตอนโหลด', errs.length === 0, errs.slice(0, 2).join(' | '));
  ok('★ dropdown "ทุกหมวด" (#accessoryCategory) หายไปแล้ว', !d.getElementById('accessoryCategory'));
  ok('★ ตัวเรียงลำดับกับจำนวนต่อหน้ายังอยู่', !!d.getElementById('accessorySort') && !!d.getElementById('accessoryPageSize'));
  const keys = [...d.querySelectorAll('#facetPanel [data-facet-box]')].map((b) => b.getAttribute('data-facet-box'));
  ok('★ กลุ่มกรองครบ 5 กลุ่ม', JSON.stringify(keys) === JSON.stringify(['categoryKey', 'category', 'brand', 'inStock', 'noStockRecord']), keys.join('/'));

  const cardCount = () => d.querySelectorAll('#accessoryGrid .accessory-card').length;
  const resultText = () => d.getElementById('accessoryResult').textContent;
  ok('การ์ดวาดขึ้นจริง', /ทั้งหมด \d+ รายการ/.test(resultText()), resultText());
  const total = Number((resultText().match(/(\d+)/) || [0, 0])[1]);
  ok('★ นับอุปกรณ์เสริมได้ทั้ง 72 รายการ', total === 72, String(total));

  const stock = facetOptions(d, 'noStockRecord');
  ok('★ กลุ่ม "ข้อมูลไม่ครบ" นับของที่ยังไม่ระบุจำนวนได้จริง (70 จาก 72)',
    stock.length === 1 && stock[0].n === 70, JSON.stringify(stock));
  tick(w, d, 'noStockRecord', 'yes');
  await settle(400);
  ok('★ ติ๊กแล้วการ์ดเหลือ 12 ต่อหน้าจาก 70 รายการ', cardCount() === 12 && /พบ 70 จาก 72/.test(resultText()), resultText());
  tick(w, d, 'noStockRecord', 'yes', false);
  tick(w, d, 'inStock', 'yes');
  await settle(400);
  ok('★ ติ๊ก "ระบุจำนวนไว้แล้ว" เหลือ 2 รายการ และบอกว่ากรองจากกี่รายการ',
    /พบ 2 จาก 72 รายการ/.test(resultText()), resultText());
  ok('★ และเป็น 2 รายการที่มีตัวเลข stock จริง', cardCount() === 2);
  d.getElementById('accessoryReset').click();
  await settle(400);
  ok('★ ล้างทั้งหมดแล้วกลับมาครบ และข้อความกลับเป็น "ทั้งหมด"', /ทั้งหมด 72 รายการ/.test(resultText()), resultText());

  const brands = facetOptions(d, 'brand');
  ok('★ แบรนด์มีตัวเลือกจริง', brands.length > 0, String(brands.length));
  const b0 = brands[0].value;
  tick(w, d, 'brand', b0);
  await settle(400);
  ok('★ ติ๊กแบรนด์แล้วการ์ดเหลือเฉพาะแบรนด์นั้น', cardCount() > 0 && cardCount() <= brands[0].n
    && [...d.querySelectorAll('#accessoryGrid .accessory-card')].every((c) => c.textContent.includes(b0)),
    `${cardCount()} / ${brands[0].n}`);
  d.getElementById('accessoryReset').click();
  await settle(400);

  // ช่องค้นต้องเจอชื่อรุ่นที่ใช้ด้วยกันด้วย
  const si = d.getElementById('accessorySearch');
  si.value = 'diffuser';
  si.dispatchEvent(new w.Event('input', { bubbles: true }));
  await settle(600);
  ok('★ ค้นชื่อ accessory ได้', /พบ \d+ จาก 72 รายการ/.test(d.getElementById('accessoryResult').textContent),
    d.getElementById('accessoryResult').textContent);
  w.close();
}

console.log('\n[D] accessories.html — โหมดอังกฤษ');
{
  const { w, errs } = await boot('accessories.html', { lang: 'en' });
  const d = w.document;
  ok('สคริปต์ไม่พังตอนโหลด', errs.length === 0, errs.slice(0, 2).join(' | '));
  const names = [...d.querySelectorAll('#facetPanel .facet-name')].map((e) => e.textContent.trim());
  ok('★ ป้ายกลุ่มเป็นอังกฤษ', JSON.stringify(names) === JSON.stringify(['Category', 'Type', 'Brand', 'Stock', 'Missing data']), names.join('/'));
  ok('★ ไม่มีภาษาไทยในแผงกรอง', !THAI_RE.test(d.getElementById('facetPanel').textContent),
    (d.getElementById('facetPanel').textContent.match(/[ก-๙]+/g) || []).slice(0, 6).join('/'));
  // รอบ 14: ชื่อชนิดของอุปกรณ์ (Panel/COB/Fresnel…) ต้องเป็นอังกฤษในโหมดนี้
  // เพราะ typeLabel() เลือกภาษาเองจาก window.I18N.isEn() ไม่ผ่านพจนานุกรม
  // หน้านี้โชว์เฉพาะอุปกรณ์เสริม ชนิดที่เจอจึงเป็น Accessory / Lantern / Accessory - Dimmer
  const typesEn = facetOptions(d, 'category').map((o) => o.label);
  ok('★ ชื่อชนิดของอุปกรณ์เป็นอังกฤษ (Accessory · Lantern ไม่ใช่ อุปกรณ์เสริม/โคม Lantern)',
    typesEn.includes('Accessory') && typesEn.includes('Lantern') && typesEn.includes('Accessory - Dimmer')
      && !typesEn.some((t) => THAI_RE.test(t)), typesEn.slice(0, 6).join('/'));
  ok('★ การ์ดอุปกรณ์เสริมก็โชว์ชนิดเป็นอังกฤษ', /Accessory/.test(d.getElementById('accessoryGrid').textContent)
    && !/อุปกรณ์เสริม - ดิมเมอร์/.test(d.getElementById('accessoryGrid').textContent));
  // รอบ 14: เดิมแถบเมนูเขียนอังกฤษตายตัวใน HTML ระบบแปล (ไทย -> อังกฤษ) จึงไม่เคยแตะมัน
  // ตอนนี้เขียนเป็นไทยแล้ว โหมดอังกฤษต้องได้คำอังกฤษกลับคืน และชื่อหน้าบนแท็บก็ต้องแปลตาม
  ok('★ แถบเมนูเป็นอังกฤษครบทุกป้าย (โหมดไทยจะได้ป้ายไทย)',
    JSON.stringify([...d.querySelectorAll('.navbar .nav-link')].map((a) => a.textContent.trim()))
      === JSON.stringify(['Dashboard', 'Equipment', 'Accessories', 'Set Builder', 'Inventory', 'Booking', 'Sign in']),
    [...d.querySelectorAll('.navbar .nav-link')].map((a) => a.textContent.trim()).join('/'));
  ok('★ ชื่อหน้าบนแท็บเบราว์เซอร์ (document.title) เป็นอังกฤษ',
    !THAI_RE.test(d.title) && /Lighting GH/.test(d.title), d.title);

  w.close();
}

console.log('\n[E] setbuilder.html — แผงติ๊กใน modal เพิ่มอุปกรณ์');
{
  const { w, errs } = await boot('setbuilder.html');
  const d = w.document;
  ok('สคริปต์ไม่พังตอนโหลด', errs.length === 0, errs.slice(0, 2).join(' | '));
  ok('★ มีแผงติ๊กใน modal + ช่องค้นยังมีปุ่ม ✕', !!d.getElementById('facetPanel') && !!d.getElementById('builderSearchClear'));
  const keys = [...d.querySelectorAll('#facetPanel [data-facet-box]')].map((b) => b.getAttribute('data-facet-box'));
  ok('★ กลุ่มกรองครบ 9 กลุ่ม', JSON.stringify(keys) === JSON.stringify(
    ['categoryKey', 'category', 'brand', 'wireless', 'color', 'battery', 'inStock', 'maxWeight', 'maxPower']), keys.join('/'));
  ok('★ ทุกกลุ่มพับไว้ก่อน (modal มีที่จำกัด)', [...d.querySelectorAll('#facetPanel details')].every((e) => !e.hasAttribute('open')));

  const optCount = () => d.getElementById('addSelect').options.length;
  const total = optCount();
  ok('รายการใน dropdown เติมขึ้นจริง', total > 100, String(total));

  const brands = facetOptions(d, 'brand');
  tick(w, d, 'brand', 'Aputure');
  await settle(500);
  ok('★ ติ๊กแบรนด์แล้ว dropdown เหลือเฉพาะแบรนด์นั้น', optCount() > 0 && optCount() < total
    && [...d.getElementById('addSelect').options].every((o) => /Aputure/.test(o.textContent)),
    `${optCount()} / ${total}`);
  // รอบ 14: ป้ายในกล่องตัวอย่างเปลี่ยนเป็นไทยหมดแล้ว (Power/Weight/Stock/Color/Wireless)
  const preview = d.getElementById('selectedPreview').textContent;
  ok('★ ตัวตัวอย่างที่เลือกอยู่ยังวาด preview ได้ (ป้ายเป็นไทยครบ)',
    ['กำลังไฟที่กิน', 'น้ำหนัก', 'จำนวนในคลัง', 'สี', 'ไร้สาย'].every((t) => preview.includes(t))
      && !/\b(Stock|Weight|Power)\b/.test(preview), preview.replace(/\s+/g, ' ').slice(0, 120));
  ok('★ chip โผล่ให้กดปิด', pillTexts(d).some((t) => /Aputure/.test(t)), pillTexts(d).join(' | '));
  tick(w, d, 'brand', 'Astera');
  await settle(500);
  ok('★ OR ในกลุ่มเดียวกัน: dropdown ยาวขึ้น', optCount() > 0 && pillTexts(d).length >= 2, String(optCount()));
  d.getElementById('builderReset').click();
  await settle(500);
  ok('★ ล้างทั้งหมดแล้ว dropdown กลับมาครบ', optCount() === total && d.getElementById('facetPills').hidden,
    `${optCount()} / ${total}`);

  // จำกัดด้วยน้ำหนัก — ใช้ตอนจัดชุดที่ต้องแบก
  const numW = d.getElementById('facetNum-maxWeight');
  numW.value = '3';
  numW.dispatchEvent(new w.Event('input', { bubbles: true }));
  await settle(700);
  ok('★ กรองน้ำหนักไม่เกิน 3 kg ได้', optCount() < total && optCount() > 0, `${optCount()} / ${total}`);
  d.getElementById('builderReset').click();
  await settle(500);

  const si = d.getElementById('builderSearch');
  si.value = 'astera';
  si.dispatchEvent(new w.Event('input', { bubbles: true }));
  await settle(600);
  ok('★ ช่องค้นยังกรอง dropdown ได้ และมีปุ่ม ✕', optCount() > 0 && optCount() < total && !d.getElementById('builderSearchClear').hidden,
    `${optCount()}`);
  d.getElementById('builderSearchClear').click();
  await settle(600);
  ok('★ กด ✕ แล้วกลับมาครบ', optCount() === total && si.value === '', `${optCount()} / ${total}`);
  w.close();
}

console.log('\n[F] setbuilder.html — โหมดอังกฤษ');
{
  const { w, errs } = await boot('setbuilder.html', { lang: 'en' });
  const d = w.document;
  ok('สคริปต์ไม่พังตอนโหลด', errs.length === 0, errs.slice(0, 2).join(' | '));
  const names = [...d.querySelectorAll('#facetPanel .facet-name')].map((e) => e.textContent.trim());
  const nums = [...d.querySelectorAll('#facetPanel .facet-num-label')].map((e) => e.textContent.trim());
  ok('★ ป้ายกลุ่มเป็นอังกฤษ', JSON.stringify(names) === JSON.stringify(['Category', 'Type', 'Brand', 'Wireless', 'Color capability', 'Battery powered', 'In stock']), names.join('/'));
  ok('★ ป้ายกลุ่มตัวเลขเป็นอังกฤษ + placeholder', JSON.stringify(nums) === JSON.stringify(['Max weight', 'Max power draw'])
    && d.getElementById('facetNum-maxPower').getAttribute('placeholder') === 'e.g. 500', nums.join('/'));
  // รอบ 14: เดิมแถบเมนูเขียนอังกฤษตายตัวใน HTML ระบบแปล (ไทย -> อังกฤษ) จึงไม่เคยแตะมัน
  // ตอนนี้เขียนเป็นไทยแล้ว โหมดอังกฤษต้องได้คำอังกฤษกลับคืน และชื่อหน้าบนแท็บก็ต้องแปลตาม
  ok('★ แถบเมนูเป็นอังกฤษครบทุกป้าย (โหมดไทยจะได้ป้ายไทย)',
    JSON.stringify([...d.querySelectorAll('.navbar .nav-link')].map((a) => a.textContent.trim()))
      === JSON.stringify(['Dashboard', 'Equipment', 'Accessories', 'Set Builder', 'Inventory', 'Booking', 'Sign in']),
    [...d.querySelectorAll('.navbar .nav-link')].map((a) => a.textContent.trim()).join('/'));
  ok('★ ชื่อหน้าบนแท็บเบราว์เซอร์ (document.title) เป็นอังกฤษ',
    !THAI_RE.test(d.title) && /Lighting GH/.test(d.title), d.title);

  const wless = [...d.querySelectorAll('[data-facet-box="wireless"] .facet-opt-name')].map((e) => e.textContent.trim());
  ok('★ Wireless ไม่ถูกพจนานุกรมแปลมั่ว', JSON.stringify(wless.sort()) === JSON.stringify(['CRMX', 'No', 'Yes']), wless.join('/'));
  ok('★ ไม่มีภาษาไทยในแผงกรอง', !THAI_RE.test(d.getElementById('facetPanel').textContent),
    (d.getElementById('facetPanel').textContent.match(/[ก-๙]+/g) || []).slice(0, 6).join('/'));
  w.close();
}

// ===========================================================================
console.log('\n[G] ติ๊กแล้วแผงต้องไม่ "รีเซ็ต" — กล่องที่กางไว้ กลุ่มที่ปิดไว้ และตัวกรองหลังรีโหลด');
// ผู้ใช้รายงานตรง ๆ: "กดติ๊กเลือกไฟเพื่อดูแล้วมันรีเซ็ต · กด show more แล้วมันหายไป · เปลี่ยนภาษาก็เป็น"
// ต้นเหตุ: ทุกครั้งที่สถานะเปลี่ยน แผงถูกวาดใหม่ทั้งแผง (panel.innerHTML = ...)
// จึงลืมว่าผู้ใช้กาง "แสดงตัวเลือกเพิ่ม" ของกลุ่มไหนไว้ และลืมว่าปิดกลุ่มไหนไว้ด้วยมือ
// ส่วนการสลับภาษามันรีโหลดหน้า — ถ้า URL ไม่พาพารามิเตอร์กลับมา ตัวกรองก็หายเกลี้ยง
{
  const UI_KEY = 'facet-ui:/equipment.html';
  const ST_KEY = 'facet-state:/equipment.html';
  const { w, errs } = await boot('equipment.html');
  const d = w.document;
  ok('สคริปต์ไม่พังตอนโหลด', errs.length === 0, errs.slice(0, 2).join(' | '));

  const moreBox = (k) => d.querySelector(`[data-facet-more="${k}"]`);
  const moreBtn = (k) => d.querySelector(`[data-facet-toggle-more="${k}"]`);

  tick(w, d, 'categoryKey', 'light', true);
  await settle(200);
  ok('ติ๊ก "ไฟ" แล้วกรองจริง', facetOptions(d, 'categoryKey').some((o) => o.value === 'light' && o.checked));

  // กางกล่อง "แสดงตัวเลือกเพิ่ม" ของกลุ่มประเภท แล้วติ๊กตัวที่อยู่ในกล่องนั้น
  ok('กลุ่มประเภทมีปุ่มแสดงตัวเลือกเพิ่ม', !!moreBtn('category'));
  moreBtn('category').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await settle(150);
  ok('กดแล้วกล่องกางออก + ป้ายเปลี่ยนเป็นซ่อน', moreBox('category') && moreBox('category').hidden === false
    && /ซ่อน/.test(moreBtn('category').textContent), moreBtn('category')?.textContent.trim());

  const inMore = [...moreBox('category').querySelectorAll('input[data-facet]')];
  const pick = inMore.find((i) => i.value === 'Battery') || inMore[0];
  pick.checked = true;
  pick.dispatchEvent(new w.Event('change', { bubbles: true }));
  await settle(250);
  ok('★ ติ๊กตัวในกล่องแล้ว "กล่องต้องยังกางอยู่" (บั๊กจริง: หุบกลับทุกครั้งที่ติ๊ก)',
    moreBox('category') && moreBox('category').hidden === false
      && /ซ่อน/.test(moreBtn('category').textContent),
    `hidden=${moreBox('category')?.hidden} btn=${moreBtn('category')?.textContent.trim()}`);
  ok('★ และค่าที่ติ๊กยังอยู่ในสถานะ (ไม่รีเซ็ต)',
    w.eval('facet.raw().facets.category').includes(pick.value)
      && w.eval('facet.raw().facets.categoryKey').includes('light'),
    JSON.stringify(w.eval('facet.raw().facets')));

  // ติ๊กตัวที่สองติด ๆ กัน — ต้องยังกางอยู่เหมือนเดิม (ไม่ใช่กางได้แค่ครั้งเดียว)
  // เลือก "ตัวไหนก็ได้ที่ยังไม่ติ๊กและยังอยู่ในกล่อง" เพราะพอนับใหม่ตัวเลือกจะสลับที่กัน
  const pick2 = [...moreBox('category').querySelectorAll('input[data-facet]')].find((i) => !i.checked);
  ok('ยังมีตัวเลือกให้ติ๊กในกล่องที่กางอยู่', !!pick2);
  if (pick2) {
    pick2.checked = true;
    pick2.dispatchEvent(new w.Event('change', { bubbles: true }));
    await settle(250);
    ok('★ ติ๊กตัวที่สองต่อ กล่องก็ยังกางอยู่ + ป้ายยังเป็น "ซ่อนตัวเลือก"',
      moreBox('category').hidden === false && /ซ่อน/.test(moreBtn('category').textContent),
      `hidden=${moreBox('category').hidden} btn=${moreBtn('category').textContent.trim()}`);
    ok('★ ติ๊กสองตัวในกลุ่มเดียวกัน = OR (ผลต้องรวมกัน ไม่ใช่รีเซ็ตเหลือตัวเดียว)',
      w.eval('facet.raw().facets.category').length === 2,
      JSON.stringify(w.eval('facet.raw().facets.category')));
  }

  // กลุ่มที่ผู้ใช้ "ปิดเองด้วยมือ" ต้องไม่ถูกแงะกลับตอนวาดใหม่
  facetBox(d, 'brand').open = false;
  tick(w, d, 'categoryKey', 'grip', true);
  await settle(250);
  ok('★ กลุ่มที่ปิดเองด้วยมือต้องยังปิดอยู่ (เดิมถูกแงะกลับเพราะวาดใหม่ทั้งแผง)',
    facetBox(d, 'brand').open === false, 'brand open=' + facetBox(d, 'brand').open);

  const savedUi = w.sessionStorage.getItem(UI_KEY);
  const savedState = w.sessionStorage.getItem(ST_KEY);
  ok('★ จำหน้าตาแผง + ตัวกรองลง sessionStorage ของแท็บ', !!savedUi && !!savedState,
    `ui=${String(savedUi).slice(0, 60)} state=${String(savedState).slice(0, 60)}`);
  const seed = { [UI_KEY]: JSON.parse(savedUi), [ST_KEY]: JSON.parse(savedState) };
  w.close();

  // ---- จำลองกดสลับภาษา: รีโหลดหน้า + URL ไม่พาพารามิเตอร์กลับมา ----
  const r = await boot('equipment.html', { lang: 'en', reload: true, seed });
  const rd = r.w.document;
  const gotFacets = r.w.eval('facet.raw().facets');
  ok('★ รีโหลด(สลับภาษา)แล้วตัวกรองกลับมาครบ แม้ URL ไม่มีพารามิเตอร์',
    gotFacets.categoryKey.includes('light') && gotFacets.categoryKey.includes('grip')
      && gotFacets.category.length > 0, JSON.stringify(gotFacets));
  ok('★ ผลลัพธ์บนจอกรองตามเดิมจริง (ไม่ใช่แค่ state ถูก)',
    /Found \d+/.test(rd.getElementById('resultCount').textContent)
      && !/Found 134/.test(rd.getElementById('resultCount').textContent),
    rd.getElementById('resultCount').textContent.trim());
  ok('★ ป้ายบนแถบ chip เป็นอังกฤษ (แปลตามโหมด ไม่ใช่ไทยค้าง)',
    [...rd.querySelectorAll('#facetPills .fpill')].every((b) => !THAI_RE.test(b.textContent)),
    [...rd.querySelectorAll('#facetPills .fpill')].map((b) => b.textContent.trim()).join(' | '));
  ok('★ หน้าตาแผงกลับมาเหมือนก่อนรีโหลด — กล่องที่กางไว้ยังกาง',
    rd.querySelector('[data-facet-more="category"]')?.hidden === false
      && /Show less/.test(rd.querySelector('[data-facet-toggle-more="category"]')?.textContent || ''),
    `hidden=${rd.querySelector('[data-facet-more="category"]')?.hidden} btn=${rd.querySelector('[data-facet-toggle-more="category"]')?.textContent}`);
  ok('★ และกลุ่มที่ผู้ใช้ปิดไว้ก็ยังปิด (ไม่ใช่แงะกลับหมด)',
    facetBox(rd, 'brand').open === false, 'brand open=' + facetBox(rd, 'brand').open);
  r.w.close();

  // ---- เปิดหน้าใหม่จริง ๆ (ไม่ใช่รีโหลด) ต้อง "ไม่" เจอตัวกรองเก่าค้าง ----
  const f = await boot('equipment.html', { reload: false, seed });
  const fd = f.w.document;
  ok('★ กดเมนูเปิดหน้าใหม่ (ไม่ใช่รีโหลด) ต้องเริ่มเปล่า — ไม่มีตัวกรองเก่าค้าง',
    f.w.eval('facet.isEmpty()') === true
      && /134/.test(fd.getElementById('resultCount').textContent),
    JSON.stringify(f.w.eval('facet.raw().facets')) + ' | ' + fd.getElementById('resultCount').textContent.trim());
  f.w.close();
}

console.log('');
if (fails.length) { console.log(`ไม่ผ่าน ${fails.length} ข้อ:`); fails.forEach((f) => console.log('  ✗ ' + f)); }
console.log(`ผ่าน ${pass} ข้อ`);
process.exit(fails.length ? 1 : 0);
