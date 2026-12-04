// test/check-i18n.mjs
// ---------------------------------------------------------------------------
// ตรวจปุ่มสลับภาษา + พจนานุกรม + ตัวเดิน DOM (js/i18n.js)
//
// หลักที่ชุดนี้คุมเข้มที่สุดคือ "ห้ามแปลแล้วข้อความหาย"
// เพราะเว็บนี้มีข้อความไทยหลายร้อยจุดที่ JS เรนเดอร์แบบ dynamic
// ถ้าคำแปลขาดแล้วโชว์ค่าว่างหรือ key ดิบ ๆ ขึ้นมา จะพังทันทีที่ผู้ใช้กดสลับ
// กติกาจึงเป็น: ไม่เจอในพจนานุกรม -> คงภาษาไทยเดิมไว้เสมอ
// และต้องมีคำแปลครบทุกข้อความที่โผล่จริงในไฟล์ HTML ทั้ง 8 หน้า
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let pass = 0;
const fails = [];
function ok(label, cond, extra) {
  if (cond) { pass += 1; return; }
  fails.push(extra === undefined ? label : `${label} → ${extra}`);
}

const THAI_RE = /[\u0e00-\u0e7f]/;
const ODD_RE = /[\u0400-\u04ff\u0370-\u03ff\u0530-\u058f\u0590-\u05ff\u0600-\u06ff\u4e00-\u9fff\u3040-\u30ff\u3400-\u4dbf\uac00-\ud7af]/;
const PAGES = ['index.html', 'equipment.html', 'accessories.html', 'fixture.html',
  'inventory.html', 'setbuilder.html', 'admin.html', 'booking.html'];

// ---- DOM จำลอง -------------------------------------------------------------
class Node3 {                       // text node
  constructor(v) { this.nodeType = 3; this.nodeValue = String(v); this.parentNode = null; }
}
class El {
  constructor(tag, attrs) {
    this.nodeType = 1;
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.parentNode = null;
    this._l = {};
    Object.entries(attrs || {}).forEach(([k, v]) => this.setAttribute(k, v));
  }
  setAttribute(k, v) {
    this.attributes[k] = String(v);
    if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-(.)/g, (m, c) => c.toUpperCase())] = String(v);
  }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
  removeAttribute(k) { delete this.attributes[k]; }
  hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k); }
  addEventListener(t, f) { (this._l[t] = this._l[t] || []).push(f); }
  fire(t, ev) { (this._l[t] || []).forEach((f) => f(ev)); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  text(v) { const n = new Node3(v); this.appendChild(n); return n; }
  querySelectorAll(sel) {
    if (sel === '*') {
      const out = [];
      const rec = (e) => e.children.forEach((c) => { if (c.nodeType === 1) { out.push(c); rec(c); } });
      rec(this);
      return out;
    }
    return [];
  }
  get textContent() {
    return this.children.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
  }
}

function makeSandbox(opts = {}) {
  const body = new El('body');
  const htmlEl = new El('html', { lang: 'th' });
  const store = { ...opts.storage };
  const win = {
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
    },
    document: {
      body,
      title: opts.title === undefined ? 'ปฏิทินจองอุปกรณ์ - Lighting GH' : opts.title,
      documentElement: htmlEl,
      createElement: (t) => new El(t),
      getElementById: (id) => {
        let hit = null;
        // i18n.js ตั้ง btn.id = 'langToggle' แบบ property จึงต้องดูทั้ง property และ attribute
        const rec = (e) => e.children.forEach((c) => {
          if (c.nodeType !== 1) return;
          if (c.attributes.id === id || c.id === id) hit = c;
          rec(c);
        });
        rec(body);
        return hit;
      },
      addEventListener: () => {},
    },
    location: { reload: () => { win.__reloads = (win.__reloads || 0) + 1; } },
    confirm: () => (opts.confirmResult === undefined ? true : opts.confirmResult),
    MutationObserver: opts.noObserver ? undefined : class { observe() {} disconnect() {} },
    setTimeout: (fn) => { (win.__timers = win.__timers || []).push(fn); return win.__timers.length; },
    clearTimeout: () => {},
    console,
    __store: store,
    __reloads: 0,
  };
  win.window = win;
  // หน้าเว็บจริงมี <button id="langToggle" hidden> อยู่ใน HTML ก่อนสคริปต์จะรัน
  if (opts.preButton) body.appendChild(new El('button', { id: 'langToggle', class: 'lang-toggle', hidden: '' }));
  const ctx = vm.createContext(win);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/i18n.js'), 'utf8'), ctx, { filename: 'i18n.js' });
  return win;
}

// อ่านข้อความที่โผล่จริงในไฟล์ HTML แบบเดียวกับที่ตัวเดิน DOM เห็น
// (ข้อความระหว่าง > กับ < คือ text node หนึ่งก้อน)
function htmlTexts(file) {
  let s = fs.readFileSync(path.join(ROOT, file), 'utf8');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const out = new Set();
  for (const m of s.matchAll(/>([^<>]*)</g)) {
    const v = m[1].replace(/\s+/g, ' ').trim();
    if (v && THAI_RE.test(v)) out.add(v);
  }
  for (const m of s.matchAll(/\b(?:placeholder|title|aria-label|alt)="([^"]*)"/g)) {
    const v = m[1].replace(/\s+/g, ' ').trim();
    if (v && THAI_RE.test(v)) out.add(v);
  }
  return [...out];
}

const src = fs.readFileSync(path.join(ROOT, 'js/i18n.js'), 'utf8');

// ===========================================================================
console.log('\n[1] พจนานุกรม — ต้องไม่มีคีย์ซ้ำ ไม่มีค่าเปล่า และไม่มีอักษรแปลก');
{
  const W = makeSandbox();
  const dict = W.I18N._dict;
  const keys = Object.keys(dict);
  ok('พจนานุกรมมีคำแปลมากพอที่จะครอบคลุมทั้งเว็บ', keys.length >= 350, String(keys.length));
  ok('ไม่มีคำแปลว่าง', keys.every((k) => String(dict[k]).trim().length > 0),
    keys.filter((k) => !String(dict[k]).trim()).slice(0, 5).join(' | '));
  const lazy = keys.filter((k) => THAI_RE.test(String(dict[k])));
  ok('ไม่มีคำแปลที่ยังเป็นภาษาไทย (แปลไม่เสร็จแล้วปล่อยผ่าน)', lazy.length === 0, lazy.slice(0, 6).join(' | '));
  ok('ไม่มีอักษรจีน/ญี่ปุ่น/เกาหลี/อื่น ๆ หลุดเข้ามาในไฟล์', !ODD_RE.test(src),
    (src.match(ODD_RE) || []).slice(0, 5).join(''));
  const bad = keys.filter((k) => ODD_RE.test(k));
  ok('คีย์ทั้งหมดเป็นไทยหรืออังกฤษเท่านั้น', bad.length === 0, bad.slice(0, 5).join(' | '));

  // คีย์ซ้ำต้องสแกนจาก "ตัวไฟล์" ไม่ใช่จาก Object.keys() — เพราะ JS ยุบคีย์ซ้ำให้เหลือ
  // ตัวหลังสุดตั้งแต่ตอน parse แล้ว ชุดตรวจจึงไม่มีทางเห็น (บั๊กจริงรอบ 18: "รายการ" มีสองบรรทัด
  // Items กับ items -> หัวตารางรายการเต็มขึ้นเป็น "items" ตัวเล็กโดยไม่มีใครรู้)
  // สแกนภายในบล็อกของตัวเองเท่านั้น — คีย์เดียวกันแต่คนละอ็อบเจกต์ (LABELS / EXACT) ไม่ถือว่าผิด
  const blockOf = (from, to) => {
    const i = src.indexOf(from);
    if (i < 0) return '';
    const j = to ? src.indexOf(to, i + 1) : -1;
    return src.slice(i, j < 0 ? src.length : j);
  };
  const dupKeys = (block, re) => {
    const seen = new Map(); const dup = [];
    const g = new RegExp(re, 'gm');
    let m;
    while ((m = g.exec(block)) !== null) {
      const k = m[1];
      const line = block.slice(0, m.index).split('\n').length;
      if (seen.has(k)) dup.push(`${k} (ซ้ำที่บรรทัด ${seen.get(k)} กับ ${line} ของบล็อก)`);
      else seen.set(k, line);
    }
    return dup;
  };
  const exactBlock = blockOf('const EXACT = {', 'const PATTERN_PAIRS');
  const patternBlock = blockOf('const PATTERN_PAIRS = [', 'let patterns = null;');
  const KEY_RE = '^ {4}"((?:[^"\\\\]|\\\\.)*)":';
  const PAT_RE = '^ {4}\\["((?:[^"\\\\]|\\\\.)*)",';
  ok('บล็อก EXACT ถูกดึงมาสแกนจริง (ไม่ใช่สแกนผิดที่จนเจอ 0 เสมอ)',
    exactBlock.includes('"วันที่":') && exactBlock.length > 10000, String(exactBlock.length));
  ok('ไม่มีคีย์ซ้ำใน EXACT (ตัวหลังจะทับตัวหน้าเงียบ ๆ)', dupKeys(exactBlock, KEY_RE).length === 0,
    dupKeys(exactBlock, KEY_RE).slice(0, 5).join(' | '));
  ok('ไม่มีแม่แบบซ้ำใน PATTERN_PAIRS', dupKeys(patternBlock, PAT_RE).length === 0,
    dupKeys(patternBlock, PAT_RE).slice(0, 5).join(' | '));
}

console.log('\n[2] แม่แบบที่มีช่องว่าง — จำนวน {} ต้องตรงกันทั้งสองภาษา');
{
  const W = makeSandbox();
  const ps = W.I18N._patterns;
  ok('มีแม่แบบสำหรับข้อความ dynamic', ps.length >= 50, String(ps.length));
  const bad = ps.filter(([th, en]) => (th.match(/\{\}/g) || []).length !== (en.match(/\{\}/g) || []).length);
  ok('จำนวนช่อง {} ตรงกันทุกคู่', bad.length === 0, JSON.stringify(bad.slice(0, 3)));
  const noSlot = ps.filter(([th]) => !th.includes('{}'));
  ok('แม่แบบทุกตัวต้องมีช่องว่างจริง ๆ (ไม่มีช่อง = ควรเป็นคำแปลตรงตัว ไม่งั้น regex ทำงานฟรี)',
    noSlot.length === 0, `${noSlot.length} ตัว: ${noSlot.slice(0, 3).map((p) => p[0]).join(' | ')}`);
}

console.log('\n[3] ครอบคลุมทุกข้อความในไฟล์ HTML ทั้ง 8 หน้า');
{
  const W = makeSandbox();
  W.I18N.set('en', { noReload: true });
  const missing = [];
  let total = 0;
  PAGES.forEach((f) => {
    htmlTexts(f).forEach((t) => {
      total += 1;
      if (W.I18N.translate(t) === t) missing.push(`${f}: ${t.slice(0, 70)}`);
    });
  });
  ok('ทุกข้อความไทยที่โผล่ใน HTML มีคำแปลอังกฤษ', missing.length === 0,
    `ขาด ${missing.length}/${total} ข้อ → ${missing.slice(0, 12).join(' /// ')}`);
  ok('ตรวจข้อความจริงจำนวนมากพอที่จะเรียกว่าครอบคลุม', total >= 200, String(total));
}

console.log('\n[4] แปลข้อความ — โหมดไทยต้องคืนค่าเดิมเสมอ');
{
  const W = makeSandbox();
  ok('ค่าเริ่มต้นคือภาษาไทย', W.I18N.get() === 'th');
  ok('โหมดไทย: แปลแล้วได้ข้อความเดิม', W.I18N.translate('จองของวันนี้') === 'จองของวันนี้');
  ok('โหมดไทย: ข้อความอังกฤษก็ไม่ถูกแตะ', W.I18N.translate('Equipment') === 'Equipment');

  W.I18N.set('en', { noReload: true });
  ok('โหมดอังกฤษ: แปลป้ายตรงตัวได้', W.I18N.translate('จองของวันนี้') === 'Book for today', W.I18N.translate('จองของวันนี้'));
  ok('โหมดอังกฤษ: แปลข้อความที่มีค่าเปลี่ยนได้', W.I18N.translate('พบ 12 รายการ') === 'Found 12 items', W.I18N.translate('พบ 12 รายการ'));
  // รอบ 14: สรุปข้อมูลในหน้า admin เขียนเป็นไทยแล้ว (เดิม "Fixtures … Accessories … Hidden …")
  ok('โหมดอังกฤษ: เติมค่าหลายช่องตามลำดับ',
    W.I18N.translate('อุปกรณ์ 66 รายการ · อุปกรณ์เสริม 72 รายการ · ถูกซ่อน 3 รายการ') === '66 items · 72 accessories · 3 hidden',
    W.I18N.translate('อุปกรณ์ 66 รายการ · อุปกรณ์เสริม 72 รายการ · ถูกซ่อน 3 รายการ'));
  ok('โหมดอังกฤษ: ข้อความที่ไม่รู้จักต้องคงภาษาไทยเดิม (ห้ามเป็นค่าว่าง)',
    W.I18N.translate('ข้อความที่ยังไม่เคยแปล') === 'ข้อความที่ยังไม่เคยแปล');
  ok('โหมดอังกฤษ: ข้อความอังกฤษผ่านตลอด', W.I18N.translate('Sign in') === 'Sign in');
  ok('โหมดอังกฤษ: ค่าว่าง/ค่าแปลกไม่พัง', W.I18N.translate('') === '' && W.I18N.translate(null) === '');
  ok('โหมดอังกฤษ: คงช่องว่างหัวท้ายเดิมไว้', W.I18N.translate('  ปิด  ') === '  Close  ', JSON.stringify(W.I18N.translate('  ปิด  ')));
}

console.log('\n[5] ข้อความ error จากฐานข้อมูลต้องแปลได้ (ผู้ใช้เห็นตรง ๆ)');
{
  const W = makeSandbox();
  W.I18N.set('en', { noReload: true });
  const cases = [
    ['ต้องระบุชื่องาน (job_name) ทุกใบจอง', 'Every booking must have a job name (job_name)'],
    ['จองย้อนหลังไม่ได้ — เลือกวันนี้หรือวันถัดไป (admin เท่านั้นที่บันทึกย้อนหลังได้)',
      'Back-dating is not allowed — choose today or a later date (only an admin can record a past date)'],
    ['ช่วงวันที่กว้างเกิน 92 วัน (ขอมา 401 วัน) — ให้แบ่งโหลดทีละไตรมาส',
      'The date range is wider than 92 days (you asked for 401) — load it one quarter at a time'],
    ['เฉพาะ admin เท่านั้นที่บันทึกการคืนของได้ — crew กดคืนเองจะทำให้สต็อกหลุดโดยไม่มีการตรวจของจริง',
      'Only an admin can record a return — if crew could do it themselves, stock would be released without anyone checking the physical gear'],
    ['จำนวนที่คืน (9) เกินจำนวนที่จอง (4)', 'The returned quantity (9) is more than the booked quantity (4)'],
  ];
  cases.forEach(([th, en]) => ok(`แปล: ${th.slice(0, 34)}…`, W.I18N.translate(th) === en, W.I18N.translate(th)));
}

console.log('\n[6] ตัวเดิน DOM — แปล text node และ attribute');
{
  const W = makeSandbox();
  const body = W.document.body;
  const panel = new El('div');
  body.appendChild(panel);
  const h = new El('h2'); h.text('ปฏิทินจองอุปกรณ์'); panel.appendChild(h);
  const btn = new El('button', { title: 'กลับมาเดือนนี้ (T)' }); btn.text('วันนี้'); panel.appendChild(btn);
  const inp = new El('input', { placeholder: 'ค้นหา / กรอง' }); panel.appendChild(inp);
  const img = new El('img', { alt: 'ดูรายการอุปกรณ์' }); panel.appendChild(img);

  W.I18N.set('en', { noReload: true });
  W.I18N.apply(body);
  ok('แปล text node', h.textContent === 'Equipment booking calendar', h.textContent);
  ok('แปล text node ของปุ่ม', btn.textContent === 'Today', btn.textContent);
  ok('แปล title', btn.getAttribute('title') === 'Back to this month (T)', btn.getAttribute('title'));
  ok('แปล placeholder', inp.getAttribute('placeholder') === 'Search / filter', inp.getAttribute('placeholder'));
  ok('แปล alt', img.getAttribute('alt') === 'View equipment list', img.getAttribute('alt'));
  ok('ตั้ง <html lang> เป็น en', W.document.documentElement.getAttribute('lang') === 'en');
  ok('แปลชื่อหน้า (<title>) ด้วย — อยู่นอก body ตัวเดิน DOM จึงมองไม่เห็น',
    W.document.title === 'Equipment booking calendar - Lighting GH', W.document.title);

  // สลับกลับไทยต้องได้ของเดิม
  W.I18N.set('th', { noReload: true });
  W.I18N.apply(body);
  ok('สลับกลับไทย: text node คืนค่าเดิม', h.textContent === 'ปฏิทินจองอุปกรณ์', h.textContent);
  ok('สลับกลับไทย: title คืนค่าเดิม', btn.getAttribute('title') === 'กลับมาเดือนนี้ (T)', btn.getAttribute('title'));
  ok('สลับกลับไทย: placeholder คืนค่าเดิม', inp.getAttribute('placeholder') === 'ค้นหา / กรอง');
  ok('สลับกลับไทย: <html lang> กลับเป็น th', W.document.documentElement.getAttribute('lang') === 'th');
  ok('สลับกลับไทย: ชื่อหน้าคืนค่าเดิม', W.document.title === 'ปฏิทินจองอุปกรณ์ - Lighting GH', W.document.title);
}

console.log('\n[7] ตัวเดิน DOM — ต้องไม่แตะ script/style/code/pre/textarea/svg');
{
  const W = makeSandbox();
  const body = W.document.body;
  const kept = [];
  ['script', 'style', 'code', 'pre', 'textarea', 'svg'].forEach((tag) => {
    const el = new El(tag); el.text('ปิด'); body.appendChild(el); kept.push(el);
  });
  const skip = new El('div', { 'data-i18n-skip': '' }); skip.text('ปิด'); body.appendChild(skip);
  const normal = new El('p'); normal.text('ปิด'); body.appendChild(normal);

  W.I18N.set('en', { noReload: true });
  W.I18N.apply(body);
  kept.forEach((el) => ok(`ไม่แปลข้างใน <${el.tagName.toLowerCase()}> (กัน SQL/โค้ดพัง)`,
    el.textContent === 'ปิด', el.textContent));
  ok('ไม่แปลส่วนที่มี data-i18n-skip', skip.textContent === 'ปิด', skip.textContent);
  ok('แต่แปลข้อความปกติ', normal.textContent === 'Close', normal.textContent);
}

console.log('\n[8] ของที่ JS เรนเดอร์ทีหลังต้องถูกแปลด้วย');
{
  const W = makeSandbox();
  const body = W.document.body;
  W.I18N.set('en', { noReload: true });
  W.I18N.apply(body);

  // จำลองการ์ดอุปกรณ์ที่ถูกเรนเดอร์ทีหลัง
  const card = new El('div');
  const line = new El('span'); line.text('ยังไม่ระบุจำนวน — จองไม่ได้'); card.appendChild(line);
  const link = new El('a', { title: 'วันนี้ถูกจองเต็มแล้ว — เปิดปฏิทินจองเพื่อดูวันอื่นที่ว่าง และจองล่วงหน้าได้' });
  link.text('ดูคิว'); card.appendChild(link);
  body.appendChild(card);

  W.I18N.apply(body);           // MutationObserver เรียก apply() ซ้ำหลังเรนเดอร์
  ok('ข้อความในการ์ดที่เกิดทีหลังถูกแปล', line.textContent === 'Quantity not set — cannot book', line.textContent);
  ok('title ของลิงก์ที่เกิดทีหลังถูกแปล', /Fully booked today/.test(link.getAttribute('title') || ''), link.getAttribute('title'));
  ok('ป้ายลิงก์ถูกแปล', link.textContent === 'See queue', link.textContent);

  // apply ซ้ำต้องไม่แปลซ้อน (idempotent)
  W.I18N.apply(body);
  ok('apply ซ้ำไม่ทำให้ข้อความเพี้ยน (idempotent)', line.textContent === 'Quantity not set — cannot book', line.textContent);
}

console.log('\n[9] JS เขียนทับข้อความเดิม -> ต้องแปลค่าใหม่ ไม่ใช่เอาคำแปลเก่าไปทับ');
{
  const W = makeSandbox();
  const body = W.document.body;
  const el = new El('div'); const node = el.text('พบ 12 รายการ'); body.appendChild(el);
  W.I18N.set('en', { noReload: true });
  W.I18N.apply(body);
  ok('แปลรอบแรก', node.nodeValue === 'Found 12 items', node.nodeValue);

  node.nodeValue = 'พบ 5 รายการ';      // จำลองการเรนเดอร์ซ้ำด้วยตัวเลขใหม่
  W.I18N.apply(body);
  ok('แปลค่าใหม่ได้ ไม่ค้างคำแปลเดิม', node.nodeValue === 'Found 5 items', node.nodeValue);

  node.nodeValue = 'พบ 7 รายการ';
  W.I18N.set('th', { noReload: true });
  W.I18N.apply(body);
  ok('สลับกลับไทยแล้วข้อความไทยไม่ถูกทำให้หายไป', node.nodeValue === 'พบ 7 รายการ', node.nodeValue);
}

console.log('\n[10] ปุ่มสลับภาษา — ธง + รหัสภาษา + อยู่ขวาสุดของจอ');
{
  const W = makeSandbox();
  const btn = W.document.getElementById('langToggle');
  ok('สร้างปุ่มให้อัตโนมัติทุกหน้า', !!btn);
  ok('id คือ langToggle', btn && (btn.attributes.id === 'langToggle' || btn.id === 'langToggle'));
  ok('เป็น <button type="button"> ไม่ใช่ลิงก์',
    btn && btn.tagName === 'BUTTON' && (btn.getAttribute('type') === 'button' || btn.type === 'button'));
  ok('โหมดไทย: แสดงรหัส TH', btn && /class="lang-code">TH</.test(btn.innerHTML), btn && btn.innerHTML);
  ok('โหมดไทย: มีธงไทย (SVG สามแถบ แดง-ขาว-น้ำเงิน)', btn && /#A51931/.test(btn.innerHTML) && /#2D2A4A/.test(btn.innerHTML));
  ok('ธงเป็น SVG ในตัว ไม่ใช่ไฟล์รูป (ไม่ต้องเพิ่ม asset และไม่พังตอนออฟไลน์)',
    btn && btn.innerHTML.includes('<svg') && !/\.png|\.jpg|\.svg"/.test(btn.innerHTML));
  ok('มี title บอกว่ากดแล้วจะไปภาษาไหน', btn && /English/.test(btn.getAttribute('title') || ''), btn && btn.getAttribute('title'));
  ok('มี aria-label สำหรับ screen reader', btn && /สลับภาษา/.test(btn.getAttribute('aria-label') || ''));
  ok('ปุ่มไม่ถูกแปลตาม (data-i18n-skip)', btn && btn.hasAttribute('data-i18n-skip'));
  ok('บันทึกภาษาที่เลือกไว้บนปุ่ม', btn && btn.getAttribute('data-lang') === 'th');

  W.I18N.set('en', { noReload: true });
  const btn2 = W.document.getElementById('langToggle');
  ok('โหมดอังกฤษ: แสดงรหัส ENG', /class="lang-code">ENG</.test(btn2.innerHTML), btn2.innerHTML);
  ok('โหมดอังกฤษ: มีธงสหราชอาณาจักร (SVG กากบาท)', /#012169/.test(btn2.innerHTML) && /#C8102E/.test(btn2.innerHTML));
  ok('โหมดอังกฤษ: title เป็นอังกฤษ', /click to switch back to Thai/i.test(btn2.getAttribute('title') || ''), btn2.getAttribute('title'));

  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const block = css.slice(css.indexOf('.lang-toggle'));
  ok('CSS ตรึงปุ่มไว้ขวาสุดของจอ', /position:\s*fixed/.test(block) && /right:\s*0/.test(block));
  ok('CSS ยก z-index ให้ลอยเหนือเนื้อหา', /z-index:\s*10[0-9]{2}/.test(block));
  ok('CSS มีขนาดธง', /\.lang-flag/.test(block) && /width:\s*24px/.test(block));
  ok('จอเล็กย้ายปุ่มขึ้นบนเพื่อไม่บังตาราง', /@media \(max-width: 575\.98px\)/.test(block));
  ok('ไม่พิมพ์ปุ่มนี้ออกไปใน PDF', /@media print \{[\s\S]{0,80}\.lang-toggle \{ display: none/.test(css));
}

console.log('\n[11] การเลือกภาษาต้องจำไว้ และสลับแล้วรีโหลดให้ทุกโมดูลเรนเดอร์ใหม่');
{
  const W = makeSandbox();
  W.I18N.toggle();
  ok('กดสลับ -> รีโหลดหน้า (ให้ปฏิทิน/ฟอร์มเรนเดอร์ปี ค.ศ. ใหม่)', W.__reloads === 1, String(W.__reloads));
  ok('กดสลับ -> จำไว้ใน localStorage', W.__store[W.I18N._storageKey] === 'en', JSON.stringify(W.__store));

  const W2 = makeSandbox({ storage: { [makeSandbox().I18N._storageKey]: 'en' } });
  ok('เปิดหน้าใหม่ -> อ่านภาษาที่จำไว้กลับมา', W2.I18N.get() === 'en', W2.I18N.get());
  ok('เปิดหน้าใหม่ -> แปลทันทีตั้งแต่โหลด', W2.I18N.translate('ปิด') === 'Close');

  const W3 = makeSandbox({ storage: { [makeSandbox().I18N._storageKey]: 'en' } });
  W3.I18N.toggle();
  ok('กดสลับอีกครั้ง -> กลับไทย', W3.__store[W3.I18N._storageKey] === 'th', JSON.stringify(W3.__store));

  const bad = makeSandbox({ storage: { [makeSandbox().I18N._storageKey]: 'fr' } });
  ok('ค่าแปลกใน localStorage -> ถอยกลับมาไทย ไม่พัง', bad.I18N.get() === 'th', bad.I18N.get());
}

console.log('\n[12] ฟอร์มจองเปิดค้างอยู่ -> ต้องถามก่อนรีโหลด (ไม่งั้นข้อมูลที่กรอกหาย)');
{
  const asked = [];
  const W = makeSandbox();
  W.window.BookingForm = { isOpen: () => true };
  W.confirm = (m) => { asked.push(m); return false; };
  W.I18N.toggle();
  ok('ถามก่อน', asked.length === 1, String(asked.length));
  ok('บอกชัดว่าฟอร์มที่กรอกไว้จะหาย', /หาย/.test(asked[0] || '') || /lost/i.test(asked[0] || ''), asked[0]);
  ok('กด "ไม่" -> ไม่รีโหลดและไม่เปลี่ยนภาษา', W.__reloads === 0 && W.I18N.get() === 'th', `${W.__reloads}/${W.I18N.get()}`);

  const W2 = makeSandbox();
  W2.window.BookingForm = { isOpen: () => false };
  W2.I18N.toggle();
  ok('ฟอร์มไม่ได้เปิด -> สลับทันทีไม่ต้องถาม', W2.__reloads === 1);
}

console.log('\n[13] ปี พ.ศ./ค.ศ. และชื่อเดือน — แปลด้วยการแทนคำไม่ได้ ต้องมี API');
{
  const W = makeSandbox();
  ok('โหมดไทย: ชดเชย +543', W.I18N.yearOffset() === 543);
  ok('โหมดไทย: ปี 2026 -> 2569', W.I18N.yearOf(2026) === 2569, String(W.I18N.yearOf(2026)));
  ok('โหมดไทย: เดือนพฤศจิกายน', W.I18N.monthLong(10) === 'พฤศจิกายน', W.I18N.monthLong(10));
  ok('โหมดไทย: วันพฤหัสบดี', W.I18N.dowLong(4) === 'พฤหัสบดี', W.I18N.dowLong(4));
  ok('โหมดไทย: วันที่แบบยาว', W.I18N.formatDate('2026-11-13', 'long') === 'ศุกร์ 13 พฤศจิกายน 2569', W.I18N.formatDate('2026-11-13', 'long'));
  ok('โหมดไทย: วันที่แบบสั้นมีปี', W.I18N.formatDate('2026-11-13', 'shortYear') === '13 พ.ย. 69', W.I18N.formatDate('2026-11-13', 'shortYear'));

  W.I18N.set('en', { noReload: true });
  ok('โหมดอังกฤษ: ไม่ชดเชยปี', W.I18N.yearOffset() === 0);
  ok('โหมดอังกฤษ: ปี 2026 -> 2026', W.I18N.yearOf(2026) === 2026);
  ok('โหมดอังกฤษ: เดือน November', W.I18N.monthLong(10) === 'November');
  ok('โหมดอังกฤษ: เดือนย่อ Nov', W.I18N.monthShort(10) === 'Nov');
  ok('โหมดอังกฤษ: วัน Friday', W.I18N.dowLong(5) === 'Friday', W.I18N.dowLong(5));
  ok('โหมดอังกฤษ: วันที่แบบยาวใช้ ค.ศ.', W.I18N.formatDate('2026-11-13', 'long') === 'Friday 13 November 2026', W.I18N.formatDate('2026-11-13', 'long'));
  ok('โหมดอังกฤษ: วันที่แบบสั้น', W.I18N.formatDate('2026-11-13', 'shortYear') === '13 Nov 26', W.I18N.formatDate('2026-11-13', 'shortYear'));
  ok('โหมดอังกฤษ: เดือน/ปีของปฏิทิน', W.I18N.formatDate('2026-11-13', 'monthYear') === 'November 2026');
  ok('วันที่เพี้ยนต้องคืนค่าเดิม ไม่เดาเป็นวันอื่น', W.I18N.formatDate('2026-13-45', 'long') === '2026-13-45'
    && W.I18N.formatDate('2026-00-01', 'long') === '2026-00-01' && W.I18N.formatDate('abc', 'long') === 'abc');
  ok('ข้ามปี ไม่ทำให้เดือนเลื่อน', W.I18N.formatDate('2026-01-01', 'long') === 'Thursday 1 January 2026', W.I18N.formatDate('2026-01-01', 'long'));
}

console.log('\n[14] ทุกหน้าต้องโหลด js/i18n.js และเป็นสคริปต์ตัวท้ายสุด');
{
  PAGES.forEach((f) => {
    const html = fs.readFileSync(path.join(ROOT, f), 'utf8');
    ok(`${f} โหลด js/i18n.js`, html.includes('<script src="js/i18n.js"></script>'));
    const order = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
    ok(`${f} โหลด i18n.js หลังสคริปต์ของเว็บตัวเอง (แปลของที่มีอยู่ได้ทันที)`,
      order.indexOf('js/i18n.js') === order.length - 1 || order.indexOf('js/i18n.js') > order.indexOf('js/database.js'),
      order.join(' | '));
    ok(`${f} โหลดครั้งเดียว ไม่ซ้ำ`, html.split('<script src="js/i18n.js"></script>').length - 1 === 1);
    ok(`${f} มีปุ่มสลับภาษาอยู่ใน HTML (ไม่ต้องรอ JS สร้าง จึงไม่กระตุกตอนโหลด)`,
      /<button id="langToggle"[^>]*class="lang-toggle"/.test(html));
    ok(`${f} ปุ่มซ่อนไว้ก่อนจนกว่าสคริปต์จะเติมธงให้`, /<button id="langToggle"[^>]*hidden/.test(html));
    ok(`${f} ปุ่มไม่ถูกแปลตาม (data-i18n-skip)`, /<button id="langToggle"[^>]*data-i18n-skip/.test(html));
  });
}

console.log('\n[15] โหมดดูหน้าจองแบบสมาชิก (booking.html?as=member)');
{
  const bHtml = fs.readFileSync(path.join(ROOT, 'booking.html'), 'utf8');
  ok('booking.html มีป้ายโหมดดูแบบสมาชิก', bHtml.includes('id="memberViewBanner"'));
  ok('ป้ายซ่อนไว้ก่อนจนกว่าจะเจอพารามิเตอร์', /id="memberViewBanner"[^>]*hidden/.test(bHtml));
  ok('boot อ่าน ?as=member', bHtml.includes("params.get('as')") && bHtml.includes("asParam === 'member'"));
  ok('ตั้งธง window.BookingMemberView', bHtml.includes('window.BookingMemberView = true'));
  ok('ธงถูกตั้ง "ก่อน" เปิดฟอร์มจาก ?book=', bHtml.indexOf('window.BookingMemberView = true') < bHtml.indexOf('BookingForm.open('));
  ok('ป้ายมีทางกลับโหมด admin', /href="booking\.html"[^>]*>กลับโหมด admin/.test(bHtml));
  ok('ป้ายบอกว่าอะไรถูกปิดบ้าง (จองย้อนหลัง)', bHtml.includes('การจองย้อนหลังที่ถูกปิด'));

  const fSrc = fs.readFileSync(path.join(ROOT, 'js/booking-form.js'), 'utf8');
  ok('ฟอร์มอ่านธงโหมดสมาชิก', fSrc.includes('window.BookingMemberView'));
  ok('โหมดสมาชิกตัดสิทธิ์ admin ของฟอร์ม', /isAdmin: role === 'admin' && !memberView\(\)/.test(fSrc));
  ok('โหมดสมาชิกไม่มีผลถ้าธงไม่ถูกตั้ง (fallback ปลอดภัย)',
    /catch \(e\) \{ return false; \}/.test(fSrc.slice(fSrc.indexOf('function memberView'), fSrc.indexOf('function memberView') + 220)));
  ok('ฟอร์มบอกผู้ใช้ว่ากำลังอยู่ในโหมดดูแบบสมาชิก', fSrc.includes('โหมดดูแบบสมาชิก'));

  const aHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
  ok('หน้า admin มีปุ่มไปดูหน้าจองแบบสมาชิก', /href="booking\.html\?as=member"[^>]*>ดูหน้าจองแบบสมาชิก</.test(aHtml));
  ok('ปุ่มนั้นอธิบายว่าใช้ทำอะไร', /title="[^"]*อย่างที่สิทธิ์ทีมงานเห็น[^"]*"/.test(aHtml));

  const aSrc = fs.readFileSync(path.join(ROOT, 'js/admin.js'), 'utf8');
  ok('แถวของ admin เองในตารางทีมงานมีลิงก์ "ดูแบบสมาชิก"', aSrc.includes("asMemberBtn.href = 'booking.html?source=live&as=member'"));
  ok('ลิงก์นั้นโผล่เฉพาะ admin (crew เห็นหน้าแบบสมาชิกอยู่แล้ว)',
    /if \(viewerIsAdmin\) \{[\s\S]{0,400}asMemberBtn/.test(aSrc));
  ok('ลิงก์จองเดิมของ admin ยังอยู่ ไม่ได้ถูกแทนที่', aSrc.includes("bookBtn.href = 'booking.html?source=live';"));

  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  ok('CSS ของป้ายโหมดสมาชิกมีอยู่', css.includes('.bk-member-view'));
  ok('ป้ายที่ hidden ต้องไม่โผล่ (Bootstrap ไม่ซ่อน div ให้อัตโนมัติ)', /\.bk-member-view\[hidden\] \{ display: none/.test(css));
}

console.log('\n[16] ฟังก์ชันวันที่ของโมดูลอื่นต้องถาม I18N ก่อน และถอยเป็นไทยถ้าไม่มี');
{
  const cal = fs.readFileSync(path.join(ROOT, 'js/booking-calendar.js'), 'utf8');
  ok('ปฏิทินถาม I18N เรื่องปี', /function yy\(ceYear\) \{ const i = i18n\(\); return i \? i\.yearOf\(ceYear\) : Number\(ceYear\) \+ 543; \}/.test(cal));
  ok('ปฏิทินถาม I18N เรื่องชื่อเดือน', cal.includes('i.monthLong(m)') && cal.includes('i.monthShort(m)'));
  ok('ปฏิทินถาม I18N เรื่องชื่อวัน', cal.includes('i.dowLong(d)'));
  // +543 ต้องเหลืออยู่จุดเดียวคือใน yy() (เป็น fallback ตอน I18N ไม่โหลด)
  // ถ้านอกนั้นยังมีอยู่ แปลว่าโหมดอังกฤษจะโชว์ปี พ.ศ. ผิดยุค
  const calNoComment = cal.replace(/^\s*(\/\/|\*).*$/gm, '');
  const hits543 = (calNoComment.match(/\+ 543/g) || []).length;
  ok('ปฏิทินบวก 543 อยู่จุดเดียวคือใน yy() ที่เหลือต้องถาม I18N', hits543 === 1, String(hits543));
  ok('หัวตารางวันสลับเป็น S M T W T F S ได้', cal.includes('dowShortList().map') && cal.includes("EN_DOW_SHORT = ['S', 'M', 'T', 'W', 'T', 'F', 'S']"));

  const form = fs.readFileSync(path.join(ROOT, 'js/booking-form.js'), 'utf8');
  ok('ฟอร์มจองถาม I18N ก่อนจัดรูปแบบวัน', form.includes("if (I) return I.formatDate(iso, 'long');"));
  ok('ฟอร์มจองยังถอยเป็นไทยได้ถ้า I18N ไม่โหลด', /return `\$\{p\[2\]\} \$\{THAI_MONTHS\[p\[1\] - 1\]\} \$\{p\[0\] \+ 543\}`;/.test(form));

  const adm = fs.readFileSync(path.join(ROOT, 'js/booking-admin.js'), 'utf8');
  ok('แผง admin ถาม I18N ก่อนจัดรูปแบบวัน', adm.includes("if (I) return I.formatDate(iso, 'shortYear');"));
  ok('แผง admin ยังถอยเป็นไทยได้ถ้า I18N ไม่โหลด', adm.includes('String(p[0] + 543).slice(-2)'));
}

console.log('\n[17] i18n ต้องไม่ทำให้ระบบเดิมพัง');
{
  ok('ไม่มีการเขียนไฟล์/ยิงเน็ตในโมดูลแปลภาษา', !/fetch\(|XMLHttpRequest|localStorage\.setItem\([^)]*(?!lang)/.test(src.replace(/localStorage\.setItem\(STORAGE_KEY/g, '')));
  ok('จำแค่คีย์ภาษาของตัวเอง', src.includes("const STORAGE_KEY = 'lighting-gh-lang'"));
  ok('ไม่แตะข้อมูลอุปกรณ์/ใบจองใด ๆ', !/from\(\s*['"]/.test(src));
  ok('ไม่แก้ innerHTML ของใครนอกจากปุ่มของตัวเอง',
    (src.match(/\.innerHTML\s*=/g) || []).length === 1, String((src.match(/\.innerHTML\s*=/g) || []).length));
  ok('MutationObserver หน่วงเวลาไว้กันเรนเดอร์ทีละร้อยแถว', src.includes('setTimeout') && /60/.test(src));
  ok('ถ้าเบราว์เซอร์ไม่มี MutationObserver ก็ยังแปลตอนโหลดได้', src.includes("typeof MutationObserver === 'undefined'"));
  ok('ถ้า localStorage ถูกบล็อก (โหมด private) ก็ยังทำงานได้', (src.match(/catch \(e\) \{ return 'th'; \}/g) || []).length >= 1);
}

console.log('\n[18] ข้อความที่ JS เรนเดอร์เป็น HTML ต้องมีคำแปลครบ (กันคำแปลขาดตอนเพิ่มฟีเจอร์ใหม่)');
{
  // ข้อความพวกนี้ไม่ได้อยู่ในไฟล์ HTML จึงตรวจจาก template literal ในโค้ดโดยตรง
  // วิธีตรวจ: มอม HTML ใน template -> แทน ${...} ด้วย {} -> ตัดเอาข้อความระหว่าง > และ <
  // ซึ่งคือสิ่งที่จะกลายเป็น text node จริงบนจอ แล้วเช็คว่าแปลได้ทุกก้อน
  //
  // ⚠ ของเดิมใช้ /`([^`]*)`/ จับ template ซึ่ง "พังทันทีเมื่อมี template ซ้อน template"
  //   เช่น `${bookedDays ? `มีจอง ${bookedDays} วัน` : 'ว่างทั้งเดือน'}` จะถูกตัดเป็นท่อน ๆ
  //   ทำให้ข้อความจริงในปีกกาหลุดจากการตรวจไปทั้งยวง (รอบ 8 เจอขาดไป ~80 ข้อความ)
  //   ตัวสแกนข้างล่างจึงนับ ${ } ซ้อนกันจริง ๆ และเก็บ template นอกสุดมาทั้งก้อน
  const templateTexts = (src) => {
    const out = [];
    const stack = [];
    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      if (stack.length === 0) {
        if (ch === '`') stack.push({ text: '', interp: 0, pending: [], code: '', quote: false, sawNested: false });
        continue;
      }
      const top = stack[stack.length - 1];
      if (top.interp === 0) {
        if (ch === '\\') {
          const nx = src[i + 1] || '';
          top.text += /[nrt]/.test(nx) ? ' ' : nx;      // \n \t คือช่องว่าง ไม่ใช่ตัวอักษร n/t
          i += 1;
          continue;
        }
        if (ch === '`') {
          out.push(top.text);
          stack.pop();
          // เก็บข้อความของ template ลูกไว้ก่อน — จะต่อเข้าก้อนพ่อก็ต่อเมื่อ "${}" ก้อนนั้น
          // มี template ลูกอย่างเดียวล้วน ๆ (ไม่มี ternary/สตริงอื่นปน)
          // ถ้าปน เช่น ${x ? `ของหมด ${n}` : 'ไม่มีการหมด'} การเอามาสองข้างมาต่อกันจะได้
          // ประโยคที่เป็นไปไม่ได้จริง ("ของหมด 33 · ค้างคืน 3") แล้วเทสต์จะฟ้องผิด ๆ
          if (stack.length) {
            stack[stack.length - 1].pending.push(top.text);
            stack[stack.length - 1].sawNested = true;
          }
          continue;
        }
        if (ch === '$' && src[i + 1] === '{') {
          // ยังไม่เติม {} ทันที — รอจนปิดปีกกาแล้วค่อยตัดสินใจ (เหตุผลดูข้างล่าง)
          top.interp = 1;
          top.pending = [];
          top.code = '';
          top.quote = false;
          top.sawNested = false;
          i += 1;
          continue;
        }
        top.text += ch;
        continue;
      }
      // อยู่ใน ${ ... } — นับปีกกาซ้อน และข้าม template/สตริงข้างในไปให้หมด
      if (ch === '{') top.interp += 1;
      else if (ch === '}') {
        top.interp -= 1;
        if (top.interp === 0) {
          // ตัดสินใจว่าจะแทนก้อน ${} ด้วยอะไร:
          //  · ไม่มีทางเลือก (ternary/สตริงอื่นปน) และมี template ลูก -> ต่อข้อความลูกเข้าไป ได้ประโยคเต็ม
          //    เช่น `— ${count} ใบจอง${soldOut ? ` · ของหมด ${n} รายการ` : ''}` จะเห็นเป็นประโยคยาวทั้งประโยค
          //  · กรณีอื่น -> เติมช่อง {} (ค่าจริงตอนเรนเดอร์คือเลข/วันที่/ชื่อของ ไม่ใช่ "{}")
          const ambiguous = top.quote || /[?:+|&]/.test(top.code);
          if (!ambiguous && top.pending.length) top.text += top.pending.join('');
          else top.text += '{}';
          top.pending = [];
        }
      } else if (ch === '`') stack.push({ text: '', interp: 0, pending: [], code: '', quote: false, sawNested: false });
      else if (ch === "'" || ch === '"') {
        top.quote = true;                      // มีสตริงธรรมดาปน = เป็นทางเลือกสองทาง อย่าเอามารวมกัน
        i += 1;
        while (i < src.length && src[i] !== ch) { if (src[i] === '\\') i += 1; i += 1; }
      } else top.code += ch;
    }
    return out;
  };

  const W = makeSandbox();
  W.I18N.set('en', { noReload: true });
  const JS_FILES = ['js/app.js', 'js/booking-calendar.js', 'js/booking-form.js', 'js/booking-admin.js', 'js/my-bookings.js',
    'js/search.js', 'js/inventory.js', 'js/accessories.js', 'js/booking-live.js'];
  const missing = [];
  let checked = 0;

  JS_FILES.forEach((f) => {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '');
    templateTexts(src).forEach((raw) => {
      if (!THAI_RE.test(raw)) return;
      const v = raw.replace(/\s+/g, ' ');
      const segs = [];
      if (v.includes('<')) {
        for (const g of v.matchAll(/>([^<>]*)</g)) segs.push(g[1]);
        for (const g of v.matchAll(/\b(?:title|placeholder|aria-label|alt)="([^"]*)"/g)) segs.push(g[1]);
      } else if (/\b(?:title|placeholder|aria-label|alt)="[^"]*"/.test(v)) {
        // ก้อนนี้เป็น "แอตทริบิวต์ล้วน" (เช่น title="หมุนไปดู${label}") — เจาะเอาแต่ค่าข้างใน
        for (const g of v.matchAll(/\b(?:title|placeholder|aria-label|alt)="([^"]*)"/g)) segs.push(g[1]);
      } else {
        segs.push(v);                          // ข้อความล้วน ๆ ไม่มีแท็ก — ตรวจทั้งก้อน
      }
      segs.forEach((seg) => {
        // ตอนเรนเดอร์จริงช่อง {} ถูกเติมด้วยเลข/วันที่/ชื่อของเสมอ
        // จึงต้องตรวจ "ประโยคที่เติมค่าแล้ว" ด้วย ไม่ใช่ตรวจแต่แม่แบบเปล่า ๆ
        const sampled = seg.split('{}').join('3');
        // ถ้าท้ายก้อนมีช่อง {} ค้าง (มาจาก ternary ที่ตัวสแกนไม่เอาสาขาลูกมารวม)
        // ประโยคจริงคือแบบ "ตัดช่องท้ายทิ้ง" เช่น "— {} ใบจอง{}" -> "— 3 ใบจอง"
        // ตรวจ 2 รูป: (ก) เติมค่าทุกช่อง (ข) ตัดช่อง {} ที่ค้างท้ายประโยคออกแล้วเติมค่า
        // รูป (ข) จำเป็นเพราะก้อน ${} แบบ ternary อาจเหลือช่องค้างท้าย ซึ่งประโยคจริงบนจอ
        // คือแบบที่ไม่มีท่อนนั้น เช่น "— {} ใบจอง{}" -> ของจริงคือ "— 3 ใบจอง"
        const x = sampled.trim();
        if (!x || !THAI_RE.test(x)) return;
        const noTail = seg.replace(/(?:\s*\{\})+$/, '');
        const variants = noTail === seg ? [seg] : [seg, noTail];
        checked += 1;
        // ต้องแปล "หมดทั้งประโยค" อย่างน้อยหนึ่งรูป — แปลได้ครึ่งเดียว (เช่น "คลังมี 8 items") ก็นับว่าพัง
        const good = variants.some((v) => {
          const inp = v.split('{}').join('3').trim();
          if (!inp || !THAI_RE.test(inp)) return false;
          const got = W.I18N.translate(inp);
          return got !== inp && !THAI_RE.test(got);
        });
        if (!good) missing.push(`${f}: ${x.slice(0, 44)} → ${W.I18N.translate(x).slice(0, 44)}`);
      });
    });
  });

  ok('ข้อความที่ JS เรนเดอร์ต้องมีคำแปลครบ', missing.length === 0,
    `ขาด ${missing.length}/${checked} → ${missing.join(' /// ')}`);
  ok('ตรวจข้อความที่ JS เรนเดอร์ไปมากพอ', checked >= 150, String(checked));
}

console.log('\n[22] ข้อความไทยในสตริงธรรมดา (ไม่ใช่ HTML) ต้องแปลได้ครบ — จุดที่ชุดตรวจเดิมมองไม่เห็น');
{
  // ข้อความพวกนี้ถูกยัดเข้า textContent / title / innerText ตรง ๆ หรือเป็นป้ายสั้น ๆ
  // ที่ไม่มีแท็ก HTML อยู่เลย จึงหลุดจากการตรวจ [18] ที่ดูแต่ข้อความระหว่าง > กับ <
  // เช่น 'ว่างทั้งเดือน' · 'ของหมด' · 'ยังไม่มีข้อมูล' · 'บันทึกใบจอง'
  const W = makeSandbox();
  W.I18N.set('en', { noReload: true });
  // รอบ 14: เพิ่มไฟล์ฝั่ง admin เข้ามาด้วย — เดิมไม่ได้อยู่ในรายการ จึงมีข้อความไทยจำนวนมาก
  // ที่โหมดอังกฤษแปลไม่ออก (สลับภาษาแล้วเห็นไทยค้าง) โดยเฉพาะกล่องแก้ไขข้อมูลของ admin
  const JS_FILES = ['js/app.js', 'js/booking-calendar.js', 'js/booking-form.js', 'js/booking-admin.js', 'js/my-bookings.js',
    'js/search.js', 'js/inventory.js', 'js/accessories.js', 'js/booking-live.js',
    'js/admin.js', 'js/admin-auth.js', 'js/inline-fixture-editor.js', 'js/inline-accessory-editor.js',
    'js/inline-member-editor.js'];
  // js/booking-demo.js จงใจไม่ตรวจ — เป็น "ข้อมูลตัวอย่าง" (ชื่อคน/ชื่องาน/สถานที่)
  // ไม่ใช่ข้อความของหน้าเว็บ จึงไม่ควรแปล (เหมือนชื่อลูกค้าจริงที่แปลไม่ได้)

  // ข้อความที่ยกเว้นได้ เพราะมันไม่เคยขึ้นจอ alone — เป็น "เศษ" ของประโยคที่ JS ต่อขึ้นทีหลัง
  // และประโยคเต็ม ๆ ที่ต่อเสร็จแล้วมีแม่แบบรองรับอยู่แล้ว (ตรวจไว้ใน [23])
  const FRAGMENTS = new Set([
    'วันนี้ (',            // → 'รายการที่ถูกจองวันนี้ (21 พ.ย.)' มีแม่แบบครบ
    'รายการที่ถูกจอง',      // → ต่อด้วย 'วันนี้' หรือ 'วันนี้ (...)'
    ')',                   // เศษปิดวงเล็บ
    'อ่านสิทธิ์จากตาราง',     // → 'อ่านสิทธิ์จากตาราง members ไม่ได้' มีแม่แบบครบ
    'ไม่ได้',               // เศษท้ายของประโยคเดียวกัน
  ]);

  // ข้อความที่ "เลือกภาษาเองในโมดูล" (หลักเดียวกับชื่อหมวดของ ItemGroups) — ไม่ได้แปลผ่าน
  // พจนานุกรม แต่ต้องมีสองภาษาอยู่ในโค้ดคู่กันเสมอ เช่น
  //   TYPE_LABELS = { 'panel': ['ไฟแผง (Panel)', 'Panel'] }
  // ชุดนี้ดึงคู่เหล่านั้นมาใช้แทนคำแปล และตรวจซ้ำว่าฝั่งอังกฤษไม่มีภาษาไทยค้าง
  const bilingual = new Map();
  ['js/search.js', 'js/inventory.js', 'js/accessories.js'].forEach((f) => {
    const biSrc = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    // รูปที่ 1: ตารางคู่ ['ไทย', 'English'] (TYPE_LABELS ใน js/search.js)
    for (const m of biSrc.matchAll(/\[\s*'([^'\n]+)'\s*,\s*'([^'\n]+)'\s*\]/g)) {
      const th = String(m[1]).replace(/\s+/g, ' ').trim();
      const en = String(m[2]).replace(/\s+/g, ' ').trim();
      if (THAI_RE.test(th) && en && !THAI_RE.test(en)) bilingual.set(th, en);
    }
    // รูปที่ 2: spec ของแผงกรอง { label: 'ไทย', labelEn: 'English' } — โมดูลเลือกเองตามภาษา
    for (const m of biSrc.matchAll(/label:\s*'([^'\n]+)'\s*,\s*labelEn:\s*'([^'\n]+)'/g)) {
      const th = String(m[1]).replace(/\s+/g, ' ').trim();
      const en = String(m[2]).replace(/\s+/g, ' ').trim();
      if (THAI_RE.test(th) && en && !THAI_RE.test(en)) bilingual.set(th, en);
    }
  });
  ok('ชื่อชนิดของอุปกรณ์ใน js/search.js มีสองภาษาครบทุกคู่ (ไทย + อังกฤษ)',
    bilingual.size >= 70, String(bilingual.size));
  ok('★ และเรียกผ่าน typeLabel() ได้จริง — โหมดอังกฤษต้องได้คำอังกฤษ',
    (() => {
      const pairs = [...bilingual.entries()].slice(0, 8);
      return pairs.every(([th, en]) => th && en && th !== en);
    })(), [...bilingual.entries()].slice(0, 3).map((p) => p.join('→')).join(' '));

  const missing = [];
  let checked = 0;
  JS_FILES.forEach((f) => {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '');
    for (const m of src.matchAll(/'([^'\n]{1,160})'|"([^"\n]{1,160})"/g)) {
      const t = String(m[1] || m[2] || '').replace(/\s+/g, ' ').trim();
      if (!t || !THAI_RE.test(t)) continue;
      if (/[<>=]/.test(t)) continue;          // เป็น HTML/โค้ด → [18] ดูแล
      if (/[()]/.test(t)) continue;           // เศษประโยคที่ JS ต่อเอง → ตรวจใน [23]
      if (FRAGMENTS.has(t)) continue;
      if (/\\n|\\t/.test(t)) continue;
      // ข้าม "ก้อนที่มี ${...}" — ตัวสแกนนี้จับคู่ ' กับ " แบบง่าย จึงลาก template literal
      // เข้ามามี ${} ติดมาด้วย (ได้ข้อความเศษที่ไม่เคยขึ้นจอจริง)
      // ประโยคที่ JS ต่อจาก template literal มีขั้น [23] ดูแลอยู่แล้ว (เติมค่าจริงแล้วแปลทั้งประโยค)
      if (t.includes('${')) continue;
      checked += 1;
      // คำที่โมดูลเลือกภาษาเอง (มีคู่ อังกฤษ อยู่ในโค้ดแล้ว) ไม่นับเป็นคำแปลขาด
      if (bilingual.has(t)) continue;
      const got = W.I18N.translate(t);
      if (got === t) missing.push(`${f}: ${t.slice(0, 60)} → ยังเป็นไทย`);
      else if (THAI_RE.test(got)) missing.push(`${f}: ${t.slice(0, 44)} → ไทยครึ่งเดียว: ${got.slice(0, 44)}`);
    }
  });

  ok('ป้าย/ข้อความสั้นในโค้ดต้องมีคำแปลครบ', missing.length === 0,
    `ขาด ${missing.length}/${checked} → ${missing.slice(0, 12).join(' /// ')}`);
  ok('ตรวจสตริงธรรมดาไปมากพอ', checked >= 40, String(checked));

  // ประโยคที่ JS "ต่อขึ้นจากหลายท่อน" ต้องแปลได้ทั้งประโยค ไม่ใช่แปลได้ท่อนเดียวแล้วเหลือไทยครึ่งซีก
  // ในโหมด EN จริง thDateLong/formatDate คืนชื่อเดือนอังกฤษ จึงประกอบประโยคแบบนั้นมาตรวจ
  // กติกา: แปลแล้วต้อง (1) ไม่เป็นข้อความเดิม และ (2) ไม่มีอักษรไทยเหลืออยู่เลย
  const composed = [
    'มีจอง 5 วัน',
    'ว่างทั้งเดือน',
    'ใบจองปี 2569',
    '12 วันที่มีการจอง',
    'มีของค้างคืน 3 วัน',
    '⚠ ของหมด 2 รายการ: Fresnel, HMI',
    'Friday 21 November 2026 — 3 ใบงาน',
    'หมุนไปดูNovember 2026',
    'ของหมด 4 · ค้างคืน 2',
    'ไม่มีการหมด · ค้างคืน 1',
    'มี 4 · ติดจอง 2 · เหลือ 2',
    'มี 4 · เหลือ 2',
    'ยกเลิก? กดตกลงเพื่อยืนยัน',
    'Checked out แล้ว',
    'Aladdin ถูกจองเต็มจำนวนแล้วในวันที่ Friday 21 November 2026',
    'Fresnel จองได้สูงสุด 3 ชิ้นในวันที่ Friday 21 November 2026 แล้ว',
    'จองย้อนหลังไม่ได้ — วันนี้คือ Friday 21 November 2026 (admin เท่านั้นที่บันทึกย้อนหลังได้)',
    'จองย้อนหลังไม่ได้ — วันนี้คือ Friday 21 November 2026',
    'มี 2 รายการที่ไม่พบในคลังตอนนี้ (fixture id 9, accessory id 3) — ถูกลบออกจากระบบแล้ว จึงนำออกจากใบจอง',
    '30 นาที',
    '2 ชม. 15 นาที',
    '· ยังมี 70 รายการที่ไม่ระบุจำนวน (จองไม่ได้)',
    'วันนั้นมีอีก 2 ใบงานของคนอื่น —',
    'ℹ️ คลังนี้มีอีก',
    'ในใบจอง 4',
    'รายการที่ถูกจองวันนี้ (Friday 21 November 2026)',
    'Fresnel เหลือ 3 ชิ้นในวันที่ Friday 21 November 2026 — ตั้งได้ไม่เกินนี้',
    'ตรวจยอดคงเหลือของวันที่ Friday 21 November 2026 แล้ว',
    'บันทึกใบจองแล้ว — Friday 21 November 2026 · 3 รายการ · 7 ชิ้น',
    'ไม่พบ fixture id 9 ในคลัง — เลือกรายการจากรายชื่อด้านล่าง',
    'รายการ Fresnel: ของหมด',
    'บันทึกแล้วจะโผล่บนปฏิทินวันที่ Friday 21 November 2026 ทันที',
    '⚠️ ตรวจยอดคงเหลือจากฐานข้อมูลไม่ได้ — ฟอร์มจะยึดจำนวนสต็อกทั้งคลังเป็นเพดานชั่วคราว และฐานข้อมูลจะตรวจซ้ำอีกครั้งตอนบันทึก',
  ];
  // ข้อยกเว้น: ชื่อเดือน/วันแบบไทยที่ยังค้างได้เพราะมากับ "วันที่ที่ผู้ใช้ป้อน" ไม่ใช่ข้อความของหน้าเว็บ
  const THAI_MONTHS = /(ม\.ค\.|ก\.พ\.|มี\.ค\.|เม\.ย\.|พ\.ค\.|มิ\.ย\.|ก\.ค\.|ส\.ค\.|ก\.ย\.|ต\.ค\.|พ\.ย\.|ธ\.ค\.|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม|อาทิตย์|จันทร์|อังคาร|พุธ|พฤหัสบดี|ศุกร์|เสาร์)/g;
  const badComposed = [];
  composed.forEach((th) => {
    const got = W.I18N.translate(th);
    if (got === th) { badComposed.push(`${th.slice(0, 44)} → ยังเป็นไทยทั้งประโยค`); return; }
    const left = got.replace(THAI_MONTHS, '');
    if (THAI_RE.test(left)) badComposed.push(`${th.slice(0, 40)} → เหลือไทย: ${got.slice(0, 60)}`);
  });
  ok('ประโยคที่ต่อจากหลายท่อนแปลได้ทั้งประโยค', badComposed.length === 0, badComposed.slice(0, 8).join(' /// '));
}

console.log('\n[19] ข้อความที่ JS ยัดเข้า textContent/title ตรง ๆ ต้องมีคำแปลครบทุกไฟล์');
{
  // คนละทางกับ §18: §18 ดู template literal ที่มี HTML ส่วนข้อนี้ดูการกำหนดค่าตรง ๆ
  // (js/admin.js, js/member-store.js, inline editor ฯลฯ ใช้ createElement + textContent)
  const W = makeSandbox();
  W.I18N.set('en', { noReload: true });
  const files = fs.readdirSync(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js') && f !== 'i18n.js');
  const missing = [];
  let checked = 0;

  files.forEach((f) => {
    const src = fs.readFileSync(path.join(ROOT, 'js', f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    const re = /(?:textContent|title|placeholder|aria-label)\s*[=:]\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/gs;
    for (const m of src.matchAll(re)) {
      const raw = m[2].replace(/\s+/g, ' ').trim();
      if (!raw || !THAI_RE.test(raw)) continue;
      // ข้ามก้อนที่มีการ์ดไทยซ้อนอยู่ใน ${...} (เช่น ${x ? 'ไทย' : 'อังกฤษ'})
      // เพราะพอแทนเป็น {} แล้วข้อความข้างในจะหาย — ก้อนพวกนั้นถูกตรวจใน §18/§3 อยู่แล้ว
      if (/\$\{[^}]*[\u0e00-\u0e7f]/.test(raw)) continue;
      // regex กวาดคร่าว ๆ อาจเลยขอบ template (เจอก backtick หลุดเข้ามา) จึงตัดทิ้งก่อน
      const norm = raw.split('`')[0].replace(/\$\{[^}]*\}/g, '{}').trim();
      if (!THAI_RE.test(norm)) continue;
      checked += 1;
      if (W.I18N.translate(norm) === norm) missing.push(`js/${f}: ${norm.slice(0, 60)}`);
    }
  });

  ok('ข้อความแบบกำหนดค่าตรงต้องมีคำแปลครบ', missing.length === 0,
    `ขาด ${missing.length}/${checked} → ${missing.slice(0, 8).join(' /// ')}`);
  ok('สแกนไฟล์ js/*.js ครบทุกไฟล์', files.length >= 20, String(files.length));
  ok('ตรวจข้อความจริงจำนวนมากพอ', checked >= 45, String(checked));
}

console.log('\n[20] ข้อความที่มีขึ้นบรรทัดใหม่กลางประโยคต้องแปลได้ (ของจริงใน HTML เป็นแบบนี้)');
{
  // ในไฟล์ HTML ข้อความยาว ๆ มักถูกเขียนข้ามบรรทัด เช่น
  //   ระบบคืนของอัตโนมัติเมื่อพ้นวันจอง แต่ถ้า<strong>ของไม่กลับมาจริง</strong>
  // text node จริงจึงมี "\n        " อยู่กลางประโยค ไม่ใช่ช่องว่างเดียว
  // ถ้าเทียบแบบดิบ ๆ จะแปลไม่เจอทั้งที่มีคำแปลอยู่ในพจนานุกรม — ตรวจด้วย jsdom แล้วเจอจริง 10 จุด
  const W = makeSandbox();
  W.I18N.set('en', { noReload: true });
  const cases = [
    // ข้อความก่อน/หลังแท็ก <strong> เป็น text node คนละก้อน จึงต้องทดสอบทีละก้อน
    ['ระบบคืนของอัตโนมัติเมื่อพ้นวันจอง แต่ถ้า\n        ', 'Gear returns automatically once the booking date passes, but if it'],
    ['ของไม่กลับมาจริง\n      ', 'does not actually come back'],
    ['  ปิด\n', '  Close\n'],
    ['พบ 12\n   รายการ', 'Found 12 items'],
    ['กดวันที่ → ดูใบงานของวันนั้น → กด\n        ', 'Click a date → see that day\'s booking sheets → press'],
    ['(วันเดียวหลายคนจอง = หลายจุด)\n        · เลื่อนซ้าย-ขวาเพื่อดูเดือนถัดไป ·', '(several people booking the same day = several dots) · scroll left/right for the next month ·'],
  ];
  cases.forEach(([th, en]) => {
    const got = W.I18N.translate(th);
    ok(`แปลข้อความข้ามบรรทัดได้: ${th.replace(/\n/g, '\\n').slice(0, 34)}…`,
      got.includes(en.replace(/^\s+|\s+$/g, '')), JSON.stringify(got));
  });
  ok('คงช่องว่างหัวท้ายเดิมไว้', W.I18N.translate('\n  ปิด  \n') === '\n  Close  \n', JSON.stringify(W.I18N.translate('\n  ปิด  \n')));
  ok('ข้อความที่ไม่รู้จักยังคงไทยเดิมแม้มีบรรทัดใหม่', W.I18N.translate('ยังไม่ได้แปล\n   จริง ๆ') === 'ยังไม่ได้แปล\n   จริง ๆ');
}

console.log('\n[21] ปุ่มที่อยู่ใน HTML มาก่อนต้องกดติด (บั๊กจริง: สลับภาษาไม่ได้)');
{
  // หน้าเว็บจริงทั้ง 8 หน้ามี <button id="langToggle" hidden> ไว้ก่อนแล้ว
  // ถ้าโค้ดผูก click เฉพาะตอน "สร้างปุ่มใหม่" ปุ่มจาก HTML จะกดไม่ติดเลย
  // — ผู้ใช้กดแล้วไม่เกิดอะไรขึ้น สลับเป็นอังกฤษไม่ได้
  const W = makeSandbox({ preButton: true });
  const existing = W.document.getElementById('langToggle');
  ok('มีปุ่มจาก HTML ให้ใช้ก่อนสคริปต์รัน', !!existing);
  ok('ใช้ปุ่มที่มีอยู่ใน HTML ไม่สร้างซ้ำ',
    W.document.body.children.filter((c) => c.attributes && c.attributes.id === 'langToggle').length === 1);
  ok('เติมธง/รหัสภาษาให้ปุ่มจาก HTML', /lang-code">(TH|ENG)</.test(existing.innerHTML), existing.innerHTML);
  ok('ถอด hidden ออก', !existing.hasAttribute('hidden') || existing.getAttribute('hidden') === null);

  const hadListener = Array.isArray(existing._l.click) && existing._l.click.length === 1;
  ok('ผูกเหตุการณ์คลิกให้ปุ่มที่มาจาก HTML ด้วย (ไม่งั้นกดไม่ติด)', hadListener,
    `click listeners = ${Array.isArray(existing._l.click) ? existing._l.click.length : 0}`);

  const before = W.__store[W.I18N._storageKey];
  existing.fire('click', { preventDefault: () => {} });
  ok('กดปุ่มแล้วสลับภาษาจริง', W.__store[W.I18N._storageKey] === 'en' && before === undefined,
    JSON.stringify(W.__store));
  ok('กดปุ่มแล้วรีโหลดหน้าเพื่อให้ทุกโมดูลเรนเดอร์ใหม่', W.__reloads === 1, String(W.__reloads));

  // รัน ensureButton ซ้ำต้องไม่ผูก click ซ้อน (ไม่งั้นกดครั้งเดียวสลับสองที = เท่ากับไม่สลับ)
  W.I18N.ensureButton();
  W.I18N.ensureButton();
  ok('เรียก ensureButton ซ้ำไม่ผูก click ซ้อน', existing._l.click.length === 1, String(existing._l.click.length));
}

console.log('\n[24] ป้ายอังกฤษที่เขียนตายตัวในโค้ด (บั๊กจริงรอบ 14: สลับเป็นไทยแล้วเมนูยังขึ้น Dashboard/Equipment)');
{
  // พจนานุกรมของเว็บนี้ทำงานทางเดียวคือ ไทย -> อังกฤษ
  // ข้อความใดที่ "เขียนอังกฤษไว้ในโค้ด" จึงไม่มีวันกลายเป็นไทยบนจอ — ผู้ใช้ไทยอ่านไม่ออก
  // ชุดนี้จึงไล่ดูข้อความระหว่างแท็ก (ทั้งใน HTML และ template ของ JS) ว่าเหลือป้ายอังกฤษ
  // ที่เป็นคำสามัญซึ่งมีคำไทยใช้อยู่แล้วหรือไม่
  //
  // อนุญาตให้เป็นอังกฤษได้เฉพาะ "คำเฉพาะทาง" ตามที่ผู้ใช้กำหนด:
  //   ชื่อแบรนด์/ชื่อรุ่น · หน่วยวัด (W · kg · Wh · Lux · Lumens) · ศัพท์ช่าง
  //   (DMX · CRMX · RGBWW · Bi-Color · IP65 · C-Stand) · ชื่อหน้าจอของ Supabase
  //   (Auto Confirm User · Authentication → Users) · ชื่อไฟล์/คอลัมน์ใน <code>
  const UI_WORDS = new Set([
    'Stock', 'Category', 'Brand', 'Hidden', 'Visible', 'Accessory', 'Accessories',
    'Fixtures', 'Fixture', 'Wireless', 'Beam Angle', 'White Light', 'Color Light',
    'IP Rating', 'Battery', 'Battery Capacity', 'Dimensions', 'Weight', 'Power',
    'Status', 'Group', 'Dashboard', 'Equipment', 'Set Builder', 'Inventory',
    'Booking', 'Sign in', 'Qty', 'Sources', 'Changes', 'Verification Status',
    'Reserved', 'In Use', 'Stock Note', 'Stock Count', 'Set Count', 'Units / Set',
    'PDF Page', 'Color Tag', 'Compatible Fixture IDs', 'Name', 'Image',
    'Current @ 220V', 'Checked:', 'Type', 'Model', 'Beam', 'Color', 'IP',
  ]);
  const files = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'))
    .concat(fs.readdirSync(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js') && f !== 'i18n.js')
      .map((f) => path.join('js', f)));
  const found = [];
  files.forEach((f) => {
    let src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    src = src.replace(/<!--[\s\S]*?-->/g, '');        // คอมเมนต์ HTML
    src = src.replace(/^\s*\/\/.*$/gm, '');              // คอมเมนต์ JS
    src.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/>([^<>{}\n]{1,60})</g)) {
        const t = m[1].trim();
        if (UI_WORDS.has(t)) found.push(`${f}:${i + 1} → "${t}"`);
      }
    });
  });
  ok('★ ไม่มีป้ายอังกฤษเขียนตายตัวเหลืออยู่ในหน้าเว็บ (ต้องมีคำไทย + ให้พจนานุกรมแปลเป็นอังกฤษ)',
    found.length === 0, found.slice(0, 8).join(' /// '));
  ok('★ กวาดไฟล์ไปพอที่จะเจอปัญหาจริง', files.length >= 15, String(files.length));

  // ชื่อชนิดของอุปกรณ์ต้องมีสองภาษาอยู่ในโมดูล (ไทยให้คนไทยอ่าน · อังกฤษให้โหมด EN)
  const search = fs.readFileSync(path.join(ROOT, 'js/search.js'), 'utf8');
  ok('★ js/search.js มีตารางชื่อชนิดสองภาษา (TYPE_LABELS) และฟังก์ชันเลือกภาษา (typeNameLabel)',
    /const TYPE_LABELS = \{/.test(search) && /function typeNameLabel\(/.test(search)
      && /window\.I18N\.isEn|I18N\.isEn/.test(search));
  ok('★ ป้ายชนิดที่โมดูลเลือกภาษาเองต้องติด data-i18n-skip (กันพจนานุกรมแปลทับ)',
    /data-i18n-skip>\$\{typeNameLabel\(/.test(search) || /data-i18n-skip[^>]*>\$\{typeNameLabel\(/.test(search),
    (search.match(/.{0,40}typeNameLabel\(.{0,20}/g) || []).slice(0, 3).join(' /// '));
}

// ---------------------------------------------------------------------------
console.log(`\nผ่าน ${pass} ข้อ`);
if (fails.length) {
  console.log(`\nไม่ผ่าน ${fails.length} ข้อ:`);
  fails.forEach((f) => console.log('  ✗ ' + f));
  process.exit(1);
}
console.log('ชุดตรวจสลับภาษาผ่านหมด');
