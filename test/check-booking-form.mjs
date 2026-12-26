// test/check-booking-form.mjs
// ---------------------------------------------------------------------------
// ตรวจฟอร์มสร้างใบจองจริง (js/booking-form.js)
//
// ที่ต้องตรวจด้วย DOM ปลอม ไม่ใช่แค่อ่าน source: ฟอร์มนี้มี "เพดาน" ที่ต้อง
// บังคับให้ตรงกับ trigger ฝั่ง SQL — ของที่ยังไม่ระบุจำนวน (stock = null) ต้อง
// จองไม่ได้เลย (ไม่ใช่จองได้ 0 ชิ้น), จองเกิน "เหลือวันนั้น" ไม่ได้, crew จอง
// ย้อนหลังไม่ได้ และ payload ที่ส่งเข้า create_booking() ต้องหน้าตาถูกต้อง
// บั๊กพวกนี้ node --check มองไม่เห็น ต้องเรนเดอร์จริงถึงจะเจอ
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
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- DOM จำลอง -------------------------------------------------------------
class El {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this._listeners = {};
    this._q = new Map();
    this.dataset = {};
    this.style = {};
    this.attrs = {};
    this.className = '';
    this._html = '';
    this.textContent = '';
    this.parentNode = null;
    this.classList = {
      _s: new Set(),
      add: (c) => this.classList._s.add(c),
      remove: (c) => this.classList._s.delete(c),
      contains: (c) => this.classList._s.has(c),
    };
  }

  set innerHTML(v) { this._html = String(v); }
  get innerHTML() { return this._html; }

  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  querySelector(sel) {
    if (!this._q.has(sel)) this._q.set(sel, new El('div'));
    return this._q.get(sel);
  }

  // รองรับเฉพาะ selector แบบ [data-xxx] ซึ่งพอสำหรับ bindBookLinks
  querySelectorAll(sel) {
    const m = /^\[([a-zA-Z-]+)\]$/.exec(String(sel).trim());
    if (!m) return [];
    const attr = m[1];
    const walk = (el) => el.children.reduce((acc, c) => acc.concat(c.getAttribute(attr) !== null ? [c] : [], walk(c)), []);
    return walk(this);
  }
  closest() { return null; }
  fire(type, ev) { (this._listeners[type] || []).forEach((f) => f(ev)); }
}

function makeDoc() {
  const body = new El('body');
  return {
    body,
    createElement: (t) => new El(t),
    _els: [],
  };
}

// ---- ฐานข้อมูลปลอม: 4 รายการครอบทุกเคส ------------------------------------
//   fixture 1  มี 4 ชิ้น วันนั้นถูกจองไป 2 -> เหลือ 2
//   fixture 2  มี 1 ชิ้น วันนั้นถูกจองไป 1 -> หมด (เหลือ 0) ต้องขึ้น "เต็ม" ไม่ใช่ "ไม่ระบุจำนวน"
//   accessory 7 ยังไม่ระบุจำนวน (stock = null) -> จองไม่ได้เลย
//   accessory 3 มี 10 ชิ้น ไม่มีการจอง -> เหลือ 10
const CATALOGUE = [
  { itemType: 'fixture', itemId: 1, itemName: 'Aladdin Bi-Flex 1', stock: 4 },
  { itemType: 'fixture', itemId: 2, itemName: '200W Dimmer Unit', stock: 1 },
  { itemType: 'accessory', itemId: 7, itemName: 'Cable ไม่ระบุจำนวน', stock: null },
  { itemType: 'accessory', itemId: 3, itemName: '5 m Extension Cable', stock: 10 },
];
const AVAIL = {
  'fixture:1': { itemType: 'fixture', itemId: 1, itemName: 'Aladdin Bi-Flex 1', stock: 4, booked: 2, outCount: 0, available: 2, stockUnknown: false },
  'fixture:2': { itemType: 'fixture', itemId: 2, itemName: '200W Dimmer Unit', stock: 1, booked: 1, outCount: 0, available: 0, stockUnknown: false },
  'accessory:7': { itemType: 'accessory', itemId: 7, itemName: 'Cable ไม่ระบุจำนวน', stock: null, booked: 0, outCount: 0, available: null, stockUnknown: true },
  'accessory:3': { itemType: 'accessory', itemId: 3, itemName: '5 m Extension Cable', stock: 10, booked: 0, outCount: 0, available: 10, stockUnknown: false },
};
const TODAY = '2026-11-13';

function makeSandbox({ role = 'crew', member = true, rpcError = null, availOk = true,
  catalogue = CATALOGUE, avail = AVAIL, withItemGroups = false } = {}) {
  const doc = makeDoc();
  const rpcCalls = [];
  // setTimeout จริงในเบราว์เซอร์จะหน่วง 1.4 วินาทีก่อนปิดฟอร์ม
  // ถ้าให้รันทันทีในชุดตรวจ จะอ่านข้อความ "บันทึกสำเร็จ" ไม่ทัน
  const timers = [];
  const sb = {
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      if (rpcError) return { data: null, error: rpcError };
      return { data: '11111111-2222-3333-4444-555555555555', error: null };
    },
  };
  const provider = {
    id: 'live',
    isLive: true,
    catalogue: async () => catalogue.map((c) => ({ ...c })),
    availabilityForDay: async (iso) => (availOk
      ? { ok: true, day: iso, rows: Object.values(avail).map((r) => ({ ...r })) }
      : { ok: false, error: { short: 'ฐานข้อมูลยังไม่มี item_availability_between()' } }),
    bizToday: async () => TODAY,
    resetCache: () => {},
  };
  const storeLoads = [];
  const windowListeners = new Map();
  const historyEntries = [null];
  let historyIndex = 0;
  const win = {
    sb,
    addEventListener: (type, handler) => {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(handler);
    },
    dispatchEvent: (event) => { (windowListeners.get(event.type) || []).forEach((handler) => handler(event)); return true; },
    history: {
      get state() { return historyEntries[historyIndex]; },
      pushState(state) { historyEntries.splice(historyIndex + 1); historyEntries.push(state); historyIndex++; },
      go(delta) {
        historyIndex = Math.max(0, Math.min(historyEntries.length - 1, historyIndex + Number(delta || 0)));
        win.dispatchEvent({ type: 'popstate', state: historyEntries[historyIndex] });
      },
      back() { this.go(-1); },
      userBack() { this.go(-1); },
    },
    BookingLiveProvider: provider,
    BookingStore: { load: (o) => { storeLoads.push(o); return Promise.resolve(); } },
    AdminAuth: {
      isLoggedIn: () => true,
      getRole: () => role,
      getMember: () => (member ? { id: 'm-1', code: 'M002', full_name: 'สมชาย ใจดี', color_hue: 137 } : null),
      getMemberCode: () => (member ? 'M002' : ''),
      getMemberName: () => (member ? 'สมชาย ใจดี' : ''),
    },
    document: doc,
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
  };
  win.window = win;
  const ctx = vm.createContext(win);
  // โหลดตัวจัดกลุ่มก่อนฟอร์ม (เหมือนลำดับ script จริงใน booking.html)
  // ถ้าไม่โหลด ฟอร์มต้องถอยกลับไปใช้ 2 กลุ่มเดิมได้ — มีข้อตรวจแยกไว้ด้านล่าง
  if (withItemGroups) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/item-groups.js'), 'utf8'), ctx, { filename: 'item-groups.js' });
  }
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/booking-form.js'), 'utf8'), ctx, { filename: 'booking-form.js' });
  const flush = () => { const due = timers.splice(0, timers.length); due.forEach((fn) => { try { fn(); } catch (e) { /* ไม่สนใจ */ } }); };
  return { win, ctx, doc, rpcCalls, storeLoads, provider, flush };
}

const bodyHtmlOf = (sbx) => sbx.doc.body.children[0].querySelector('[data-bk-body]').innerHTML;
const footHtmlOf = (sbx) => sbx.doc.body.children[0].querySelector('[data-bk-foot]').innerHTML;
const switchTab = (sbx, tab) => click(sbx, 'tab', { 'data-tab': tab });

const click = (sbx, action, attrs = {}) => sbx.doc.body.children[0].fire('click', {
  preventDefault() {},
  target: { closest: (sel) => (sel === '[data-bk]' || sel === `[data-bk="${action}"]`
    ? { dataset: {}, getAttribute: (k) => (k === 'data-bk' ? action : (attrs[k] ?? null)) }
    : null) },
});

// ===========================================================================
console.log('\n[1] แกนบริสุทธิ์ — เพดานจำนวนและข้อความสต็อก');
{
  const sbx = makeSandbox();
  const I = sbx.win.BookingForm._internals;

  ok('stock = null -> เพดาน null (จองไม่ได้เลย ไม่ใช่ 0)', I.maxQty(null, null, false) === null);
  ok('มีสต็อก 4 ยังไม่มียอดรายวัน -> เพดาน 4', I.maxQty(4, null, false) === 4);
  ok('ยอดรายวันบอกว่าเหลือ 2 -> เพดาน 2 (ไม่ใช่ 4)', I.maxQty(4, AVAIL['fixture:1'], true) === 2);
  ok('เหลือ 0 -> เพดาน 0 (หมดแล้ว)', I.maxQty(1, AVAIL['fixture:2'], true) === 0);
  ok('ยังไม่ระบุจำนวน -> เพดาน null ต่อให้มีแถวยอดรายวันมา', I.maxQty(null, AVAIL['accessory:7'], true) === null);
  ok('เพดานไม่ทะลุ MAX_QTY_PER_LINE', I.maxQty(99999, null, false) === I.MAX_QTY_PER_LINE);
  ok('ยอดติดลบในฐานข้อมูลไม่ทำให้เพดานติดลบ', I.maxQty(4, { stock: 4, booked: 9, available: -5, stockUnknown: false }, true) === 0);

  ok('ขอ 9 ชิ้นเมื่อเหลือ 2 -> ตีกลับที่ 2', I.clampQty(9, 2) === 2);
  ok('ขอ 0 -> 0 (แปลว่าเอาออกจากใบจอง)', I.clampQty(0, 5) === 0);
  ok('ขอติดลบ -> 0', I.clampQty(-3, 5) === 0);
  ok('เพดาน null -> รับไม่ได้เลย', I.clampQty(3, null) === 0);

  const unknown = I.stockText(null, null);
  ok('stock=null ใช้ข้อความ "ยังไม่ระบุจำนวน — จองไม่ได้"', unknown.text === 'ยังไม่ระบุจำนวน — จองไม่ได้', unknown.text);
  ok('stock=null มี class แยกจากของหมด', unknown.cls === 'is-unknown', unknown.cls);
  const out = I.stockText(1, AVAIL['fixture:2']);
  ok('ของหมดใช้ class is-out ไม่ใช่ is-unknown', out.cls === 'is-out', out.cls);
  ok('ของหมดบอกทั้ง "มี" และ "เหลือ"', out.text.includes('มี 1') && out.text.includes('เหลือ 0'), out.text);
  ok('ของเหลือ 2 = เคร่ง (is-tight)', I.stockText(4, AVAIL['fixture:1']).cls === 'is-tight');
  ok('ของเหลือเฟือ = is-ok', I.stockText(10, AVAIL['accessory:3']).cls === 'is-ok');
  ok('มีใบจองค้างอยู่ต้องโชว์ยอดติดจอง', I.stockText(4, AVAIL['fixture:1']).text.includes('ติดจอง 2'));
}

console.log('\n[2] อ่านรายการจาก URL (?book=) — ใช้ให้การ์ดอุปกรณ์/Set Builder ลิงก์มา');
{
  const sbx = makeSandbox();
  const F = sbx.win.BookingForm;
  ok('fixture-12 -> อุปกรณ์ id 12 จำนวน 1', eq(F.itemsFromParam('fixture-12'), [{ itemType: 'fixture', itemId: 12, quantity: 1 }]));
  ok('accessory-3*4 -> อุปกรณ์เสริม id 3 จำนวน 4', eq(F.itemsFromParam('accessory-3*4'), [{ itemType: 'accessory', itemId: 3, quantity: 4 }]));
  ok('a7 (ย่อ) -> อุปกรณ์เสริม id 7', eq(F.itemsFromParam('a7'), [{ itemType: 'accessory', itemId: 7, quantity: 1 }]));
  ok('f12 (ย่อ) -> อุปกรณ์ id 12', eq(F.itemsFromParam('f12'), [{ itemType: 'fixture', itemId: 12, quantity: 1 }]));
  ok('เลขเดี่ยว -> อุปกรณ์', eq(F.itemsFromParam('5'), [{ itemType: 'fixture', itemId: 5, quantity: 1 }]));
  ok('หลายรายการคั่นจุลภาคได้', F.itemsFromParam('fixture-1,accessory-3').length === 2);
  ok('ขยะถูกทิ้ง ไม่เดาเป็น id', eq(F.itemsFromParam('x,,fixture-'), []));
  ok('id 0 ไม่รับ (ฐานข้อมูลเริ่มที่ 1)', eq(F.itemsFromParam('fixture-0'), []));
  ok('ค่าว่างได้ array ว่าง', eq(F.itemsFromParam(''), []));
  ok('จำนวนมหาศาลถูกตัดที่เพดาน', F.itemsFromParam('fixture-1*999999')[0].quantity === F._internals.MAX_QTY_PER_LINE);
}

console.log('\n[3] เปิดฟอร์ม — เห็นใครกำลังจอง และช่องกรอกครบ');
const S3 = makeSandbox();
await S3.win.BookingForm.open({ date: '2026-11-20' });
{
  click(S3, 'calendar-open');
  const body = bodyHtmlOf(S3);
  const foot = footHtmlOf(S3);
  ok('แผงถูกแขวนไว้กับ body', S3.doc.body.children.length === 1);
  ok('ล็อกการเลื่อนของหน้าข้างหลัง', S3.doc.body.classList.contains('bk-open'));
  ok('บอกชื่อผู้จอง', body.includes('สมชาย ใจดี'), body.slice(0, 200));
  ok('บอกรหัสสมาชิก', body.includes('M002'));
  ok('บอกสิทธิ์', body.includes('crew'));
  ok('มีจุดสีประจำตัวจาก members.color_hue', /bk-who-dot[^>]*background:hsl\(137,62%,45%\)/.test(body));
  ok('บอกชัดว่าเปลี่ยนผู้จองแทนคนอื่นไม่ได้', body.includes('ผู้จองคือคุณ'));
  ok('มีช่องชื่องาน (จำเป็น)', body.includes('data-bk="job"') && body.includes('ชื่องาน'));
  ok('มีช่องสถานที่', body.includes('data-bk="loc"'));
  ok('มีปุ่มเลือกวันที่จุดเดียว เปิดปฏิทินเลือกหลายวัน', body.includes('data-bk="calendar-open"') && !body.includes('data-bk="date"'));
  ok('ปฏิทินมีปุ่มยืนยันวันที่', body.includes('data-bk="calendar-confirm"'));
  ok('มีช่องหมายเหตุ', body.includes('data-bk="note"'));
  ok('crew ห้ามเลือกวันย้อนหลัง (ปิดวันก่อนวันนี้ในปฏิทิน)', body.includes(`data-date="${TODAY.slice(0, 8)}12"`) && /data-date="2026-11-12"[^>]*disabled/.test(body), TODAY);
  ok('วันที่เริ่มต้นแสดงในปุ่มเลือกวัน', body.includes('20/11') && body.includes('1 วัน'));
  ok('ปุ่มบันทึกกดได้', !/data-bk="submit"[^>]*disabled/.test(foot));
  ok('ยังไม่มีรายการ = บอกว่ายังไม่ได้เลือก', body.includes('ยังไม่ได้เลือกอุปกรณ์'));
  ok('แท็บอุปกรณ์แสดงอุปกรณ์ทั้ง 2 รายการ (ยังไม่รวมอุปกรณ์เสริม)', (body.match(/bk-pick-row/g) || []).length === 2, String((body.match(/bk-pick-row/g) || []).length));
  ok('แท็บอุปกรณ์ไม่ปนอุปกรณ์เสริม', !body.includes('5 m Extension Cable'));
  ok('มีปุ่มสลับไปแท็บอุปกรณ์เสริม', body.includes('data-bk="tab"') && body.includes('อุปกรณ์เสริม (2)'));
  ok('ไม่มี undefined/NaN หลุดออกมา', !body.includes('undefined') && !body.includes('NaN'));
  const facetMatch = body.match(/data-picker-facet="([^"]+)" data-value="([^"]+)"/);
  ok('มีตัวกรองแบบ checkbox สำหรับติ๊กเลือก', !!facetMatch);
  if (facetMatch) {
    S3.doc.body.children[0].fire('change', {
      target: {
        matches: (selector) => selector === '[data-picker-facet]',
        getAttribute: (name) => name === 'data-picker-facet' ? facetMatch[1] : (name === 'data-value' ? facetMatch[2] : null),
        checked: true,
      },
    });
    ok('ติ๊ก checkbox แล้วตัวกรองยังอยู่และค่าถูกเก็บ ไม่ปิด popup', bodyHtmlOf(S3).includes(`data-value="${facetMatch[2]}" checked`));
    S3.doc.body.children[0].fire('change', {
      target: {
        matches: (selector) => selector === '[data-picker-facet]',
        getAttribute: (name) => name === 'data-picker-facet' ? facetMatch[1] : (name === 'data-value' ? facetMatch[2] : null),
        checked: false,
      },
    });
  }
}

console.log('\n[4] รายการที่จองไม่ได้ ต้องกดไม่ได้และบอกเหตุผล');
{
  const findRow = (name) => bodyHtmlOf(S3).split('<div class="bk-pick-row').slice(1).find((r) => r.includes(name)) || '';
  const outRow = findRow('200W Dimmer Unit');
  const okRow = findRow('Aladdin Bi-Flex 1');
  switchTab(S3, 'accessory');
  const unknownRow = findRow('Cable ไม่ระบุจำนวน');
  const freeRow = findRow('5 m Extension Cable');

  ok('ของที่ยังไม่ระบุจำนวนถูกทำเป็นแถวใช้ไม่ได้', unknownRow.includes('is-blocked'));
  ok('ปุ่ม + ของของที่ไม่ระบุจำนวนถูก disable', /bk-add[^>]*disabled/.test(unknownRow));
  ok('ขึ้นข้อความ "ยังไม่ระบุจำนวน — จองไม่ได้"', unknownRow.includes('ยังไม่ระบุจำนวน — จองไม่ได้'));
  ok('title บอกว่าต้องให้ admin เติมจำนวน', unknownRow.includes('ยังไม่ระบุจำนวนในสต็อก'));

  ok('ของที่จองเต็มแล้วใช้ is-blocked เหมือนกัน', outRow.includes('is-blocked'));
  ok('แต่ข้อความคนละแบบ — "เหลือ 0" ไม่ใช่ "ไม่ระบุจำนวน"', outRow.includes('เหลือ 0') && !outRow.includes('ยังไม่ระบุจำนวน'), outRow.slice(0, 160));
  ok('ปุ่ม + ของของที่เต็มถูก disable', /bk-add[^>]*disabled/.test(outRow));
  ok('title บอกว่าถูกจองเต็มแล้ววันนี้', outRow.includes('ถูกจองเต็มแล้ววันนี้'));

  ok('ของที่ยังเหลือกดได้', !/bk-add[^>]*disabled/.test(okRow));
  ok('ของที่เหลือ 2 จาก 4 บอกยอดติดจองด้วย', okRow.includes('ติดจอง 2') && okRow.includes('เหลือ 2'));
  ok('อุปกรณ์เสริมที่ไม่มีใบจองเลยบอกว่าเหลือครบ', freeRow.includes('มี 10') && freeRow.includes('เหลือ 10'), freeRow.slice(0, 200));
  ok('อุปกรณ์เสริมที่ว่างอยู่กดได้', !/bk-add[^>]*disabled/.test(freeRow));
  switchTab(S3, 'fixture');
}

console.log('\n[5] เพิ่มรายการ — เพดานต้องเป็น "เหลือวันนั้น" ไม่ใช่สต็อกทั้งหมด');
click(S3, 'add', { 'data-type': 'fixture', 'data-id': '1' });
click(S3, 'add', { 'data-type': 'fixture', 'data-id': '1' });
click(S3, 'add', { 'data-type': 'fixture', 'data-id': '1' });
{
  const body = bodyHtmlOf(S3);
  ok('กด + 3 ครั้ง แต่ได้แค่ 2 ชิ้น (เหลือวันนั้น 2)', /class="bk-qty" value="2"/.test(body), body.match(/class="bk-qty" value="\d+"/g)?.join(','));
  ok('บอกผู้ใช้ว่าถึงเพดานแล้ว', body.includes('จองได้สูงสุด 2 ชิ้น'), body.slice(-300));
  ok('ปุ่ม + ในใบจองถูก disable เมื่อถึงเพดาน', /data-bk="inc"[^>]*disabled/.test(body));
  ok('แถวในคลังถูกทำเครื่องหมายว่าเลือกแล้ว', body.includes('is-picked') && body.includes('ในใบจอง 2'));
  ok('ยอดรวมชิ้นนับได้ 2', body.includes('2 ชิ้น'));
}

console.log('\n[6] เพิ่มของที่ยังไม่ระบุจำนวนผ่านการกดตรง ๆ ไม่ได้');
click(S3, 'add', { 'data-type': 'accessory', 'data-id': '7' });
{
  const body = bodyHtmlOf(S3);
  ok('ไม่ถูกเพิ่มลงใบจอง', !body.includes('data-bk-line="accessory:7"'));
  ok('ขึ้นข้อความอธิบาย', body.includes('ยังไม่ระบุจำนวนในสต็อก จึงจองไม่ได้'), body.slice(-260));
}
click(S3, 'add', { 'data-type': 'fixture', 'data-id': '2' });
ok('ของที่เต็มแล้วก็เพิ่มไม่ได้ พร้อมบอกวัน', bodyHtmlOf(S3).includes('ถูกจองเต็มจำนวนแล้วในวันที่ 20 พฤศจิกายน 2569'));

console.log('\n[7] พิมพ์จำนวนเองเกินเพดาน ต้องถูกตีกลับพร้อมเหตุผล');
S3.doc.body.children[0].fire('input', {
  target: { getAttribute: (k) => ({ 'data-bk': 'qty', 'data-type': 'fixture', 'data-id': '1' }[k] ?? null), value: '99', tagName: 'INPUT' },
});
{
  const body = bodyHtmlOf(S3);
  ok('ค่าถูกตีกลับเหลือเพดาน', /class="bk-qty" value="2"/.test(body), body.match(/class="bk-qty" value="\d+"/g)?.join(','));
  ok('บอกว่าเหลือกี่ชิ้นในวันที่เท่าไร', body.includes('เหลือ 2 ชิ้นในวันที่ 20 พฤศจิกายน 2569'));
  ok('max ของช่อง input = เพดานจริง', /class="bk-qty"[^>]*max="2"/.test(body), body.match(/class="bk-qty"[^>]*/)?.[0]);
}
S3.doc.body.children[0].fire('input', {
  target: { getAttribute: (k) => ({ 'data-bk': 'qty', 'data-type': 'fixture', 'data-id': '1' }[k] ?? null), value: '0', tagName: 'INPUT' },
});
ok('ตั้งเป็น 0 = เอาออกจากใบจอง', !bodyHtmlOf(S3).includes('data-bk-line="fixture:1"'));

console.log('\n[8] บังคับกรอกชื่องานก่อนบันทึก');
click(S3, 'add', { 'data-type': 'accessory', 'data-id': '3' });
click(S3, 'submit');
{
  const body = bodyHtmlOf(S3);
  ok('ยังไม่บันทึก — ไม่มี rpc ถูกเรียก', S3.rpcCalls.length === 0, String(S3.rpcCalls.length));
  ok('บอกว่าจะต้องระบุชื่องาน', body.includes('ต้องระบุชื่องาน'), body.slice(-200));
}

console.log('\n[9] ห้ามจองย้อนหลังทุกบทบาท');
{
  const pastDay = `data-date="${TODAY.slice(0, 8)}12"`;
  ok('วันก่อนวันนี้ถูกปิดในปฏิทิน', bodyHtmlOf(S3).includes(pastDay) && /data-date="2026-11-12"[^>]*disabled/.test(bodyHtmlOf(S3)));
  ok('วันในอนาคตยังเลือกได้', /data-date="2026-11-20"[^>]*>20<\/button>/.test(bodyHtmlOf(S3)));
}

console.log('\n[10] บันทึกจริง — payload ที่ส่งเข้า create_booking() ต้องถูกต้อง');
S3.doc.body.children[0].fire('change', { target: { getAttribute: (k) => (k === 'data-bk' ? 'date' : null), value: '2026-11-20' } });
await new Promise((r) => global.setTimeout(r, 5));
S3.doc.body.children[0].fire('input', {
  target: { getAttribute: (k) => ({ 'data-bk': 'loc' }[k] ?? null), value: 'สตูดิโอ 2', tagName: 'INPUT' },
});
S3.doc.body.children[0].fire('input', { target: { getAttribute: (k) => k === 'data-bk' ? 'job' : null, value: 'ถ่ายโฆษณา A', tagName: 'INPUT' } });
click(S3, 'submit');
await new Promise((r) => global.setTimeout(r, 5));
{
  const call = S3.rpcCalls[0];
  ok('เรียก rpc create_booking', call && call.name === 'create_booking', call && call.name);
  ok('ส่งชื่องานที่ trim แล้ว', call.args.p_job_name === 'ถ่ายโฆษณา A', call.args.p_job_name);
  ok('ส่งสถานที่', call.args.p_job_location === 'สตูดิโอ 2');
  ok('ส่งวันที่ถูกต้อง', call.args.p_booking_date === '2026-11-20', call.args.p_booking_date);
  ok('หมายเหตุว่าง -> ส่ง null ไม่ใช่ string ว่าง', call.args.p_note === null, JSON.stringify(call.args.p_note));
  ok('ส่งรายการเป็น array', Array.isArray(call.args.p_items) && call.args.p_items.length === 1);
  const line = call.args.p_items[0];
  ok('item_type ถูก', line.item_type === 'accessory', line.item_type);
  ok('item_id เป็นเลข ไม่ใช่ string', line.item_id === 3 && typeof line.item_id === 'number', String(line.item_id));
  ok('quantity เป็นเลข >= 1', line.quantity === 1 && typeof line.quantity === 'number');
  ok('ไม่มีฟิลด์แปลกปลอมที่ฝั่ง SQL ไม่รู้จักที่ฝั่ง SQL ไม่รู้จัก', Object.keys(line).sort().join(',') === 'item_id,item_name,item_type,note,quantity', Object.keys(line).join(','));
  ok('หลังบันทึกได้ล้างแคชของ BookingStore', S3.storeLoads.length === 1 && S3.storeLoads[0].force === true);
  const body = bodyHtmlOf(S3);
  ok('ขึ้นข้อความสำเร็จเป็นภาษาไทย', body.includes('บันทึกใบจองแล้ว'), body.slice(-260));
  ok('บอกวันที่ จำนวนรายการ และจำนวนชิ้นที่บันทึก', body.includes('20 พฤศจิกายน 2569') && body.includes('1 รายการ') && body.includes('1 ชิ้น'));

  // หน่วงเวลาครบ -> ฟอร์มต้องปิดตัวเอง
  const closedPromise = S3.win.BookingForm.whenClosed();
  S3.flush();
  const closed = await closedPromise.catch(() => null);
  ok('ฟอร์มปิดตัวเองหลังบันทึกสำเร็จ', S3.doc.body.children.length === 0);
  ok('whenClosed() บอกว่าบันทึกสำเร็จ', closed && closed.saved === true, JSON.stringify(closed));
}

console.log('\n[10b] เลือกวันเว้นช่วงได้ในครั้งเดียว และใช้ RPC ชุดหลายวัน');
{
  const S10b = makeSandbox();
  await S10b.win.BookingForm.open({ date: '2026-11-20' });
  S10b.doc.body.children[0].fire('input', { target: { getAttribute: (k) => ({ 'data-bk': 'job' }[k] ?? null), value: 'กองถ่ายหลายวัน', tagName: 'INPUT' } });
  click(S10b, 'add', { 'data-type': 'accessory', 'data-id': '3' });
  click(S10b, 'calendar-open');
  click(S10b, 'calendar-day', { 'data-date': '2026-11-22' });
  click(S10b, 'calendar-confirm');
  await new Promise((r) => global.setTimeout(r, 10));
  const html = bodyHtmlOf(S10b);
  ok('ปุ่มเดียวแสดงวันเลือก 20 และ 22 โดยไม่รวมวัน 21', html.includes('20/11, 22/11') && html.includes('2 วัน'));
  click(S10b, 'submit');
  await new Promise((r) => global.setTimeout(r, 10));
  ok('ส่งวันที่เลือกเป็นอาร์เรย์เรียงวันให้ create_booking_series', S10b.rpcCalls.length === 1
    && S10b.rpcCalls[0].name === 'create_booking_series'
    && eq(S10b.rpcCalls[0].args.p_booking_dates, ['2026-11-20', '2026-11-22']), JSON.stringify(S10b.rpcCalls));
}

console.log('\n[10c] แก้ใบจองวันเดียว — เพิ่ม/ลดอุปกรณ์ผ่าน RPC แบบ atomic');
{
  const edit = makeSandbox();
  await edit.win.BookingForm.open({
    editBookingId: 'existing-booking', editDates: [TODAY], date: TODAY, jobName: 'งานเดิม', clientName: 'ลูกค้าเดิม',
    originalItemsByDate: [{ date: TODAY, items: [{ itemType: 'fixture', itemId: 1, quantity: 2 }] }],
    items: [{ itemType: 'fixture', itemId: 1, itemName: 'Aladdin Bi-Flex 1', quantity: 2 }],
  });
  ok('เปิดโหมดแก้ไขพร้อมรายการเดิม', footHtmlOf(edit).includes('บันทึกการแก้ไข')
    && bodyHtmlOf(edit).includes('data-bk-line="fixture:1"'));
  const mobileEditCss = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  ok('โหมดแก้ไขบนมือถือใช้แผ่น modal แบบย่อ ไม่กินเต็มจอ', edit.doc.body.children[0].className.includes('bk-edit-mode')
    && mobileEditCss.includes('.bk-backdrop.bk-edit-mode .bk-panel') && mobileEditCss.includes('height: min(92dvh, 860px)'));
  ok('โหมดแก้ไขมีช่องชื่อลูกค้าเด่นชัดให้เปลี่ยน', bodyHtmlOf(edit).includes('data-bk="client"')
    && bodyHtmlOf(edit).includes('bk-client-edit') && bodyHtmlOf(edit).includes('แก้ไขได้'));
  ok('ฟอร์มระบุว่าชื่อลูกค้าใหม่จะแทนชื่อเดิมทุกวันในใบงาน', bodyHtmlOf(edit).includes('ใช้แทนชื่อเดิมทั้งใบงาน')
    && bodyHtmlOf(edit).includes('ชื่อลูกค้าจะเปลี่ยนทุกวันในใบงานเดียวกัน'));
  click(edit, 'dec', { 'data-type': 'fixture', 'data-id': '1' });
  click(edit, 'add', { 'data-type': 'accessory', 'data-id': '3' });
  edit.doc.body.children[0].fire('input', { target: { getAttribute: (k) => k === 'data-bk' ? 'job' : null, value: 'แก้ชื่องานแล้ว', tagName: 'INPUT' } });
  edit.doc.body.children[0].fire('input', { target: { getAttribute: (k) => k === 'data-bk' ? 'client' : null, value: 'ลูกค้าใหม่', tagName: 'INPUT' } });
  click(edit, 'submit');
  await new Promise((r) => global.setTimeout(r, 10));
  const call = edit.rpcCalls.find((c) => c.name === 'edit_booking_series');
  ok('บันทึกเรียก edit_booking_series ไม่สร้างใบใหม่', !!call && edit.rpcCalls.length === 1);
  ok('ส่งวันที่เดิมให้ RPC แก้ไขกลุ่มใบงาน', eq(call?.args.p_booking_dates, [TODAY]));
  ok('บันทึกได้เฉพาะ booking ที่เปิดแก้', call?.args.p_booking_id === 'existing-booking');
  ok('รายการที่ลดจำนวนส่งตามค่าใหม่', call?.args.p_items.some((i) => i.item_type === 'fixture' && i.quantity === 1));
  ok('รายการที่เพิ่มส่งเข้าใบเดิม', call?.args.p_items.some((i) => i.item_type === 'accessory' && i.item_id === 3));
  ok('แก้ชื่องานและข้อมูลลูกค้าได้', call?.args.p_job_name === 'แก้ชื่องานแล้ว' && call?.args.p_client_name === 'ลูกค้าใหม่');
  const groupEditSql = fs.readFileSync(path.join(ROOT, 'supabase/migration-2026-12-04m-edit-booking-group-client-name.sql'), 'utf8');
  ok('RPC ใช้ group_ref แล้วแทนชื่องานและชื่อลูกค้าให้ทุกวันในกลุ่ม', /where id = any\(v_target_ids\)/i.test(groupEditSql) && /job_name = btrim\(p_job_name\)/i.test(groupEditSql) && /client_name = nullif\(btrim\(coalesce\(p_client_name/i.test(groupEditSql));
}

console.log('\\n[10d] เพิ่มวันให้ใบจองชุดเดิม — คงกลุ่มเดิมและไม่นับของที่ถืออยู่ซ้ำ');
{
  const edit = makeSandbox();
  await edit.win.BookingForm.open({
    editBookingId: 'existing-booking', editDates: [TODAY], date: TODAY, jobName: 'งานหลายวัน',
    originalItemsByDate: [{ date: TODAY, items: [{ itemType: 'fixture', itemId: 1, quantity: 2 }] }],
    items: [{ itemType: 'fixture', itemId: 1, itemName: 'Aladdin Bi-Flex 1', quantity: 2 }],
  });
  ok('ของที่อยู่ในวันเดิมไม่ถูกนับซ้ำเป็น shortage', !bodyHtmlOf(edit).includes('อุปกรณ์ในใบจองมีจำนวนไม่พอในวันที่'));
  click(edit, 'calendar-open');
  ok('วันเดิมยังถูกเลือกและถูกล็อกไม่ให้เอาออก', bodyHtmlOf(edit).includes('วันเดิมของใบงาน')
    && new RegExp(`data-date="${TODAY}"[^>]*disabled`).test(bodyHtmlOf(edit)));
  click(edit, 'calendar-day', { 'data-date': '2026-11-14' });
  click(edit, 'calendar-confirm');
  await new Promise((r) => global.setTimeout(r, 10));
  ok('เลือกวันเพิ่มแล้วโดยยังคงวันเดิม', bodyHtmlOf(edit).includes('13–14/11') && bodyHtmlOf(edit).includes('2 วัน'));
  click(edit, 'submit');
  await new Promise((r) => global.setTimeout(r, 10));
  const call = edit.rpcCalls.find((c) => c.name === 'edit_booking_series');
  ok('เพิ่มวันผ่าน RPC แก้ไขชุดเดิม ไม่สร้างชุดใหม่', !!call && edit.rpcCalls.length === 1
    && !edit.rpcCalls.some((c) => c.name === 'create_booking_series'));
  ok('ส่ง id เดิมและวันที่เก่าพร้อมวันที่ใหม่', call?.args.p_booking_id === 'existing-booking'
    && eq(call?.args.p_booking_dates, [TODAY, '2026-11-14']));
  ok('จำนวนอุปกรณ์เดิมคงเดิมใน payload', call?.args.p_items.some((item) => item.item_type === 'fixture' && item.quantity === 2));
  const sql = fs.readFileSync(path.join(ROOT, 'supabase/migration-2026-10-21-edit-booking-series.sql'), 'utf8');
  ok('RPC เก็บ group_ref เดิมและตรวจสต็อกทุกวันผ่าน booking_items trigger',
    /v_group_ref := coalesce\(v_booking\.group_ref, v_booking\.id\)/i.test(sql)
      && /group_ref = case when v_keep_group then v_group_ref/i.test(sql)
      && /insert into public\.booking_items/i.test(sql));
}

console.log('\n[11] ฐานข้อมูลปฏิเสธ -> ต้องโชว์ข้อความของ trigger ตามจริง ไม่แปลเอง');
{
  const sbx = makeSandbox({ rpcError: { message: 'จองเกินจำนวนที่มี — Aladdin Bi-Flex 1 มี 4 ชิ้น ถูกจองวันที่ 2026-11-20 ไปแล้ว 4 ชิ้น' } });
  await sbx.win.BookingForm.open({ date: '2026-11-20', items: [{ itemType: 'fixture', itemId: 1, quantity: 2 }] });
  sbx.doc.body.children[0].fire('input', { target: { getAttribute: (k) => ({ 'data-bk': 'job' }[k] ?? null), value: 'งานทดสอบ', tagName: 'INPUT' } });
  click(sbx, 'submit');
  await new Promise((r) => global.setTimeout(r, 5));
  const body = bodyHtmlOf(sbx);
  ok('โชว์ข้อความ error ของฐานข้อมูลตรง ๆ', body.includes('จองเกินจำนวนที่มี'), body.slice(-260));
  ok('ไม่แอบปิดฟอร์มทั้งที่บันทึกไม่สำเร็จ', sbx.doc.body.children.length === 1);
  ok('ปุ่มบันทึกกลับมาใช้ได้ (ไม่ค้างสถานะกำลังบันทึก)', !/data-bk="submit"[^>]*disabled/.test(footHtmlOf(sbx)));
}

console.log('\n[12] ยังไม่ sign in -> ไม่ให้กรอก และพาไปหน้า sign in');
{
  const sbx = makeSandbox();
  sbx.win.AdminAuth.isLoggedIn = () => false;
  await sbx.win.BookingForm.open({ date: '2026-11-20' });
  const body = bodyHtmlOf(sbx);
  const foot = footHtmlOf(sbx);
  ok('บอกว่าต้องเข้าสู่ระบบ', body.includes('ต้อง <strong>เข้าสู่ระบบ</strong> ก่อนจองอุปกรณ์'));
  ok('มีลิงก์ไปหน้า sign in', body.includes('href="admin.html"'));
  ok('ปุ่มบันทึกถูก disable', /data-bk="submit"[^>]*disabled/.test(foot));
  ok('ช่องกรอกถูก disable ทั้งหมด', (body.match(/disabled>/g) || []).length >= 4, String((body.match(/disabled>/g) || []).length));
}

console.log('\n[13] sign in แล้วแต่ไม่มีแถวในตาราง members -> บอกตรง ๆ');
{
  const sbx = makeSandbox({ member: false });
  await sbx.win.BookingForm.open({ date: '2026-11-20' });
  const body = bodyHtmlOf(sbx);
  ok('บอกว่าไม่พบบัญชีในตาราง members', body.includes('ไม่พบบัญชีของคุณในตาราง members'), body.slice(0, 300));
  ok('ปุ่มบันทึกถูก disable', /data-bk="submit"[^>]*disabled/.test(footHtmlOf(sbx)));
  click(sbx, 'submit');
  ok('กดบันทึกก็ไม่มี rpc หลุดออกไป', sbx.rpcCalls.length === 0);
}

console.log('\n[14] อ่านยอดรายวันจากฐานข้อมูลไม่ได้ -> ต้องถอยอย่างปลอดภัยและบอกผู้ใช้');
{
  const sbx = makeSandbox({ availOk: false });
  await sbx.win.BookingForm.open({ date: '2026-11-20', items: [{ itemType: 'fixture', itemId: 1, quantity: 3 }] });
  const body = bodyHtmlOf(sbx);
  ok('เตือนว่าตรวจยอดคงเหลือรายวันไม่ได้', body.includes('bk-msg-info') && body.includes('item_availability_between'), body.slice(0, 400));
  ok('บอกว่าจะถอยไปใช้สต็อกทั้งคลังเป็นเพดานชั่วคราว', body.includes('ฟอร์มจะยึดจำนวนสต็อกทั้งคลังเป็นเพดานชั่วคราว'));
  ok('บอกว่าฐานข้อมูลจะตรวจซ้ำตอนบันทึก', body.includes('ฐานข้อมูลจะตรวจซ้ำอีกครั้งตอนบันทึก'));
  ok('ถอยไปใช้สต็อกทั้งคลังเป็นเพดาน (3 <= 4 จึงยังอยู่ในใบจอง)', /class="bk-qty" value="3"/.test(body), body.match(/class="bk-qty" value="\d+"/g)?.join(','));
  switchTab(sbx, 'accessory');
  ok('ของที่ไม่ระบุจำนวนก็ยังจองไม่ได้อยู่ดี', bodyHtmlOf(sbx).includes('ยังไม่ระบุจำนวน — จองไม่ได้'));
}

console.log('\n[15] ปุ่มย้อนกลับของมือถือปิดชั้น popup ก่อน ไม่ย้อนออกจากหน้า');
{
  const sbx = makeSandbox();
  await sbx.win.BookingForm.open({ date: '2026-11-20' });
  click(sbx, 'picker-open');
  click(sbx, 'mobile-filter-toggle');
  sbx.win.history.userBack();
  ok('ย้อนหนึ่งครั้งปิดแค่ popup ค้นหา/กรอง', bodyHtmlOf(sbx).includes('data-bk="mobile-filter-toggle"') && !/bk-mobile-filter-popup[^>]*is-open/.test(bodyHtmlOf(sbx)));
  ok('ฟอร์มหลักยังเปิดอยู่', sbx.win.BookingForm.isOpen());
  sbx.win.history.userBack();
  ok('ย้อนครั้งที่สองปิด popup รายการอุปกรณ์', sbx.win.BookingForm.isOpen() && /bk-catalogue-backdrop[^>]*is-hidden/.test(bodyHtmlOf(sbx)));
  sbx.win.history.userBack();
  ok('ย้อนครั้งที่สามปิดใบจอง ไม่ย้อนออกจากหน้า', !sbx.win.BookingForm.isOpen() && sbx.doc.body.children.length === 0);
}

console.log('\n[16] ปิดฟอร์ม');
{
  const sbx = makeSandbox();
  let closedWith = null;
  await sbx.win.BookingForm.open({ date: '2026-11-20', onClose: (r) => { closedWith = r; } });
  ok('isOpen() = true ขณะเปิด', sbx.win.BookingForm.isOpen() === true);
  click(sbx, 'close');
  ok('แผงถูกเอาออกจาก body', sbx.doc.body.children.length === 0);
  ok('ปลดล็อกการเลื่อนหน้า', !sbx.doc.body.classList.contains('bk-open'));
  ok('onClose ถูกเรียกพร้อม saved=false', closedWith && closedWith.saved === false, JSON.stringify(closedWith));
  ok('isOpen() = false หลังปิด', sbx.win.BookingForm.isOpen() === false);
  sbx.win.BookingForm.close();   // ปิดซ้ำต้องไม่พัง
  ok('ปิดซ้ำไม่พัง', sbx.win.BookingForm.isOpen() === false);
}

console.log('\n[16] เปิดซ้ำ = เติมรายการต่อ (รองรับ "จองชุดนี้" หลายชุด)');
{
  const sbx = makeSandbox();
  const F = sbx.win.BookingForm;
  await F.open({ date: '2026-11-20', items: [{ itemType: 'fixture', itemId: 1, quantity: 1 }] });
  await F.open({ date: '2026-11-20', items: [{ itemType: 'accessory', itemId: 3, quantity: 2 }] });
  ok('ไม่สร้างแผงที่สอง', sbx.doc.body.children.length === 1);
  const body = bodyHtmlOf(sbx);
  ok('รายการเดิมยังอยู่', body.includes('data-bk-line="fixture:1"'));
  ok('รายการใหม่ถูกเติมเข้ามา', body.includes('data-bk-line="accessory:3"'));
  ok('นับ 2 รายการ', body.includes('2 รายการ'), body.match(/\d+ รายการ/g)?.join(','));
}

console.log('\n[17] XSS — ข้อมูลจากฐานข้อมูลต้องถูก escape ทุกจุด');
{
  const sbx = makeSandbox();
  sbx.win.BookingLiveProvider.catalogue = async () => ([
    { itemType: 'fixture', itemId: 9, itemName: '<img src=x onerror="alert(1)"> & "ชุดไฟ"', stock: 5 },
  ]);
  sbx.win.BookingLiveProvider.availabilityForDay = async (iso) => ({
    ok: true,
    day: iso,
    rows: [{ itemType: 'fixture', itemId: 9, itemName: '<img src=x onerror="alert(1)">', stock: 5, booked: 0, outCount: 0, available: 5, stockUnknown: false }],
  });
  await sbx.win.BookingForm.open({ date: '2026-11-20', jobName: '"><script>alert(2)</script>', note: '<b>หมายเหตุ</b>' });
  const body = bodyHtmlOf(sbx);
  ok('ชื่อรายการอันตรายถูก escape', !body.includes('<img src=x'), body.slice(0, 200));
  ok('payload ถูก escape เป็นข้อความ ไม่ใช่แท็กจริง', body.includes('&lt;img src=x onerror=&quot;'), body.slice(0, 240));
  ok('การ์ดแสดงภาพสินค้าเป็นแท็ก img จริง', /<img class="bk-pick-image"/.test(body));
  ok('ค่า src ของภาพไม่เปิดทางให้ชื่ออุปกรณ์แทรก HTML', !/<img[^>]*src="[^"]*<img/i.test(body));
  // ต้องไล่ทีละ "แท็กจริง" แล้วลอกค่า attribute ออกก่อน — ถ้าสแกนทั้งก้อน
  // ข้อความที่ถูก escape แล้ว (&lt;img ... onerror=&quot;) จะทำให้ตรวจพลาดว่าเจอ
  const realTags = body.match(/<[a-z][^>]*>/gi) || [];
  const onAttr = realTags.find((t) => /\son[a-z]+\s*=/i.test(t.replace(/=\s*"[^"]*"/g, '=')));
  ok('ไม่มี attribute ที่เริ่มด้วย on= ในแท็กที่ฟอร์มสร้าง', !onAttr, onAttr ? onAttr.slice(0, 160) : `ตรวจ ${realTags.length} แท็ก`);
  ok('ไม่มีแท็ก script ถูกสร้าง', !/<script/i.test(body));
  ok('ชื่องานอันตรายถูก escape ในช่องกรอก', body.includes('&quot;&gt;&lt;script&gt;') || !body.includes('"><script>'), body.match(/data-bk="job"[^>]*value="[^"]*"/)?.[0]);
  ok('& ถูก escape', body.includes('&amp;'), body.slice(0, 240));
}

console.log('\n[18] admin ก็จองย้อนหลังไม่ได้');
{
  const sbx = makeSandbox({ role: 'admin' });
  await sbx.win.BookingForm.open({ date: '2026-11-01', items: [{ itemType: 'accessory', itemId: 3, quantity: 1 }] });
  click(sbx, 'calendar-open');
  const body = bodyHtmlOf(sbx);
  ok('ปฏิทินปิดวันย้อนหลังให้ admin ด้วย', /data-date="2026-11-12"[^>]*disabled/.test(body));
  ok('ฟอร์มไม่คงวันย้อนหลังที่มาจากลิงก์', !body.includes('1/11') && body.includes('data-bk="calendar-open"'));
  sbx.doc.body.children[0].fire('input', { target: { getAttribute: (k) => ({ 'data-bk': 'job' }[k] ?? null), value: 'บันทึกย้อนหลัง', tagName: 'INPUT' } });
  click(sbx, 'submit');
  await new Promise((r) => global.setTimeout(r, 5));
  ok('admin ส่งวันย้อนหลังไม่ได้—ฟอร์มปรับเป็นวันนี้ก่อนยิง RPC', sbx.rpcCalls.length === 1 && sbx.rpcCalls[0].args.p_booking_date === TODAY, JSON.stringify(sbx.rpcCalls));
}

console.log('\n[19] ฟอร์มห้ามแตะจำนวนสต็อกในคลังเด็ดขาด');
{
  const src = fs.readFileSync(path.join(ROOT, 'js/booking-form.js'), 'utf8');
  ok('ไม่มีการ update แถว fixtures/accessories', !/\.from\(\s*['"](fixtures|accessories)['"]\s*\)[\s\S]{0,120}\.update\(/.test(src));
  ok('ไม่มีการ insert เข้าตารางคลัง', !/\.from\(\s*['"](fixtures|accessories)['"]\s*\)[\s\S]{0,120}\.insert\(/.test(src));
  ok('ไม่อ้างคอลัมน์ stock_count แบบเขียนค่า', !/stock_count\s*[:=]/.test(src));
  const writes = (src.match(/sb\.rpc\(\s*['"]([a-z_]+)['"]/g) || []).map((m) => m.replace(/.*['"]([a-z_]+)['"]/g, '$1'));
  ok('การเขียนผ่าน RPC เท่านั้น (สร้างวันเดียว/ชุดวัน และแก้ใบเดิมด้วย RPC)',
    [...new Set(writes)].every((name) => ['create_booking', 'create_booking_series', 'edit_booking_series'].includes(name))
      && [...new Set(writes)].includes('create_booking') && [...new Set(writes)].includes('create_booking_series'), writes.join(','));
  ok('ไม่ insert เข้า bookings/booking_items ตรง ๆ (ต้องผ่าน RPC เพื่อให้ rollback ทั้งก้อน)',
    !/\.from\(\s*['"]booking(s|_items)['"]\s*\)[\s\S]{0,120}\.insert\(/.test(src));
  ok('อัปเดตชื่อลูกค้าเฉพาะหลัง RPC สร้างใบจองสำเร็จ', /\.update\(\{\s*client_name:\s*st\.clientName\.trim\(\)/.test(src));
}

console.log('\n[20] booking.html ต้องโหลดไฟล์ให้ครบและถูกลำดับ');
{
  const html = fs.readFileSync(path.join(ROOT, 'booking.html'), 'utf8');
  const order = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1].split('?')[0]);
  const need = ['js/supabase-config.js', 'js/supabase-client.js', 'js/admin-auth.js', 'js/booking-store.js',
    'js/booking-demo.js', 'js/booking-live.js', 'js/booking-form.js', 'js/booking-calendar.js'];
  ok('มีสคริปต์ที่ต้องใช้ครบ', need.every((f) => order.includes(f)), order.join(' | '));
  ok('booking-form.js มาก่อน booking-calendar.js (ปฏิทินเรียกใช้ฟอร์ม)',
    order.indexOf('js/booking-form.js') < order.indexOf('js/booking-calendar.js'));
  ok('admin-auth.js มาก่อน booking-form.js (ฟอร์มถามสิทธิ์)',
    order.indexOf('js/admin-auth.js') < order.indexOf('js/booking-form.js'));
  ok('item-groups.js มาก่อน booking-form.js (ฟอร์มใช้จัดกลุ่มแท็บ)',
    order.includes('js/item-groups.js') && order.indexOf('js/item-groups.js') < order.indexOf('js/booking-form.js'),
    order.join(' | '));
  // ทุกหน้าที่แสดงรายการของต้องมีตัวจัดกลุ่ม ไม่อย่างนั้นป้าย/ตัวกรองจะถอยกลับไปปนกันหมด
  ['equipment.html', 'fixture.html', 'index.html', 'inventory.html', 'accessories.html',
    'setbuilder.html', 'admin.html'].forEach((page) => {
    const h = fs.readFileSync(path.join(ROOT, page), 'utf8');
    ok(`${page} โหลด js/item-groups.js`, h.includes('<script src="js/item-groups.js"></script>'));
  });
  ok('หน้า booking.html เลิกบอกว่าเป็นต้นฉบับ', !html.includes('กำลังตรวจหน้าตาปฏิทินก่อน'));
  ok('หน้า booking.html อธิบายว่าของจริงใช้ได้แล้ว', html.includes('หน้านี้ทำงานกับฐานข้อมูลจริงแล้ว'));
  ok('ยังบอกชัดว่าโหมดตัวอย่างไม่บันทึกลงฐานข้อมูล', html.includes('ไม่บันทึกลงฐานข้อมูล'));
}

console.log('\n[20a] ระบุความจุ Wh อย่างเดียวถือว่ามีแบตเตอรี่ในตัว');
{
  const searchSrc = fs.readFileSync(path.join(ROOT, 'js/search.js'), 'utf8');
  const batteryFn = searchSrc.match(/function hasBuiltInBattery\(item\) \{[\s\S]*?\n\}/)?.[0] || '';
  const statusFn = searchSrc.match(/function batteryStatusText\(item\) \{[\s\S]*?\n\}/)?.[0] || '';
  const sandbox = { normalizeText: (v) => String(v || '').trim().toLowerCase(), isPowerSource: () => false };
  vm.runInNewContext(`${batteryFn}\n${statusFn}\nthis.answer = [hasBuiltInBattery({ batteryWh: 120 }), batteryStatusText({ batteryWh: 120 }), hasBuiltInBattery({ batteryWh: null })];`, sandbox);
  ok('ความจุ Wh ที่กรอกไว้แสดงแบตในตัวแม้ช่องแบตเตอรี่ไม่มีค่า', sandbox.answer[0] && sandbox.answer[1] === 'มีแบตเตอรี่ในตัว' && sandbox.answer[2] === false);
}

console.log('\n[20b] การ์ดไฟที่สร้างใหม่ยังเพิ่มเข้าชุดได้ แม้ type เป็นหมวดกำหนดเอง');
{
  const searchSrc = fs.readFileSync(path.join(ROOT, 'js/search.js'), 'utf8');
  const match = searchSrc.match(/function isSetAddableItem\(item\) \{[\s\S]*?\n\}/);
  const sandbox = { inferItemType: () => 'custom-category' };
  vm.runInNewContext(`${match?.[0] || ''}; this.result = isSetAddableItem({ id: 901, brand: 'Godox', model: 'KNOWLED MS60R', source: 'fixture', type: 'custom-category' });`, sandbox);
  ok('Godox KNOWLED MS60R ที่มีหมวด/type กำหนดเองยังเพิ่มเข้าชุดได้', sandbox.result === true);
}

console.log('\n[21] ลิงก์ "จอง" บนการ์ดอุปกรณ์ — ต้องพาไปฟอร์มพร้อมรายการ และไม่เปิด modal ไปด้วย');
{
  // โหลด js/search.js ใน context ของตัวเอง แล้วป้อน BookingStore ปลอม
  const box = { BookingStore: null };
  box.window = box;
  const sctx = vm.createContext(box);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/search.js'), 'utf8'), sctx, { filename: 'search.js' });

  const row = (over = {}) => ({
    itemType: 'fixture', itemId: 12, itemName: 'Aladdin', stock: 8, booked: 0, outCount: 0,
    available: 8, stockUnknown: false, hidden: false, ...over,
  });
  const setStore = (rows, ready = true) => {
    box.BookingStore = { isReady: () => ready, get: (t, id) => rows.find((r) => r.itemType === t && r.itemId === id) || null };
  };

  setStore([row()], false);
  ok('BookingStore ยังไม่พร้อม -> ไม่ใส่ลิงก์ (การ์ดหน้าตาเหมือนเดิม)', vm.runInContext('bookLinkHtml("fixture", 12)', sctx) === '');

  setStore([row()]);
  const link = vm.runInContext('bookLinkHtml("fixture", 12)', sctx);
  ok('พร้อมแล้ว -> มีลิงก์จอง', link.includes('<a'), link);
  ok('ลิงก์พาไปหน้าปฏิทินจอง', link.includes('href="booking.html?book=fixture-12"'), link);
  ok('ระบุรายการที่จะใส่ลงใบจองให้เลย', link.includes('book=fixture-12'));
  ok('มี data-book-link ให้ผูก stopPropagation', link.includes('data-book-link'));
  ok('บอกว่าวันนี้เหลือกี่ชิ้น', link.includes('เหลือ 8 ชิ้น'), link);

  setStore([row({ itemType: 'accessory', itemId: 3, available: 0, booked: 10, stock: 10 })]);
  const full = vm.runInContext('bookLinkHtml("accessory", 3)', sctx);
  ok('วันนี้เต็มแล้ว -> ยังใส่ลิงก์ แต่เปลี่ยนคำเป็น "ดูคิว"', full.includes('>ดูคิว<'), full);
  ok('บอกว่าเป็นการจองล่วงหน้าวันอื่น', full.includes('จองล่วงหน้า'), full);
  ok('ใช้ชนิด accessory ในลิงก์ (id ของสองตารางซ้ำกันได้)', full.includes('book=accessory-3'));

  setStore([row({ available: null, stockUnknown: true, stock: null })]);
  ok('ยังไม่ระบุจำนวน -> ไม่มีลิงก์จอง (มีข้อความบอกเหตุผลอยู่แล้ว)', vm.runInContext('bookLinkHtml("fixture", 12)', sctx) === '');

  setStore([row({ hidden: true })]);
  ok('รายการที่ถูกซ่อนไว้ -> ไม่มีลิงก์จอง', vm.runInContext('bookLinkHtml("fixture", 12)', sctx) === '');

  setStore(null, false);
  box.BookingStore = { isReady: () => true, get: () => null };
  ok('ไม่มีแถวของรายการนั้นใน view -> ไม่เดา ไม่ใส่ลิงก์', vm.runInContext('bookLinkHtml("fixture", 999)', sctx) === '');

  // bindBookLinks ต้องกัน click ไม่ให้ลอยขึ้นไปถึงการ์ด
  let cardOpened = 0;
  const root = new El('div');
  const a = new El('a');
  a.setAttribute('data-book-link', '');
  root.appendChild(a);
  root.addEventListener('click', () => { cardOpened += 1; });
  // จำลองการ bubble: เรียก handler ของลิงก์ก่อน แล้วจึง handler ของการ์ด
  const bindBookLinks = vm.runInContext('bindBookLinks', sctx);
  bindBookLinks(root);
  ok('bindBookLinks หา [data-book-link] เจอและผูก handler ให้', (a._listeners.click || []).length === 1, String((a._listeners.click || []).length));
  const ev = { stopped: false, stopPropagation() { this.stopped = true; } };
  (a._listeners.click || []).forEach((f) => f(ev));
  ok('handler ของลิงก์สั่ง stopPropagation', ev.stopped === true);
  ok('การ์ดจึงไม่ถูกเปิดตอนกดลิงก์จอง', cardOpened === 0, String(cardOpened));

  const htmlSrc = fs.readFileSync(path.join(ROOT, 'equipment.html'), 'utf8');
  const accSrc = fs.readFileSync(path.join(ROOT, 'js/accessories.js'), 'utf8');
  ok('การ์ดอุปกรณ์มีลิงก์จอง', htmlSrc.includes("bookLinkHtml('fixture', item.id)"));
  ok('การ์ดอุปกรณ์เสริม (equipment.html) มีลิงก์จอง', htmlSrc.includes("bookLinkHtml('accessory', item.id)"));
  ok('หน้า accessories.html มีลิงก์จอง', accSrc.includes("bookLinkHtml('accessory', item.id)"));
  ok('ทั้งสองหน้าผูก bindBookLinks ไว้', htmlSrc.includes('bindBookLinks(grid)') && accSrc.includes('bindBookLinks(listEl)'));
  ok('มี CSS ของลิงก์จอง', fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8').includes('.book-link'));
}

console.log('\n[22] หน้า Inventory ต้องบอกว่าตัวเองแสดงแค่วันนี้ และชี้ไปปฏิทินจอง');
{
  const inv = fs.readFileSync(path.join(ROOT, 'inventory.html'), 'utf8');
  ok('บอกว่าหน้า Inventory แสดงของวันนี้', inv.includes('ของวันนี้'));
  ok('มีคอลัมน์แสดงยอดติดจองของวันถัดไป', inv.includes('ติดจองพรุ่งนี้') && fs.readFileSync(path.join(ROOT, 'js/inventory.js'), 'utf8').includes('BookingLiveProvider.availabilityForDay'));
  ok('มีลิงก์ "ดูคิวล่วงหน้า" ไป booking.html', /href="booking.html"[^>]*>ดูคิวล่วงหน้า</.test(inv));
  ok('ลิงก์นั้นมี title อธิบายว่าไปทำอะไร', /title="[^"]*ปฏิทินจอง[^"]*"[^>]*>ดูคิวล่วงหน้า</.test(inv));
}

console.log('\n[23] โหมดดูหน้าจองแบบสมาชิก (booking.html?as=member) — admin ต้องเจอกติกาเดียวกับ crew');
{
  // ทุกบทบาทถูกห้ามจองย้อนหลัง ทั้งในโหมดปกติและโหมดดูแบบสมาชิก
  const sbx = makeSandbox({ role: 'admin' });
  sbx.win.BookingMemberView = true;
  await sbx.win.BookingForm.open({ date: '2026-11-01', items: [{ itemType: 'accessory', itemId: 3, quantity: 1 }] });
  const body = bodyHtmlOf(sbx);
  ok('โหมดสมาชิก: ปฏิทินใช้ปุ่มเลือกวันเดียว', body.includes('data-bk="calendar-open"') && !body.includes('data-bk="date"'));
  ok('โหมดสมาชิก: ไม่บอกว่า admin จองย้อนหลังได้', !body.includes('สิทธิ์ admin จองย้อนหลังได้'));
  ok('โหมดสมาชิก: บอกผู้ใช้ว่ากำลังดูแบบสมาชิกอยู่', body.includes('โหมดดูแบบสมาชิก'), body.slice(0, 0));

  sbx.doc.body.children[0].fire('input', { target: { getAttribute: (k) => ({ 'data-bk': 'job' }[k] ?? null), value: 'งานย้อนหลัง', tagName: 'INPUT' } });
  click(sbx, 'submit');
  await new Promise((r) => global.setTimeout(r, 5));
  ok('โหมดสมาชิก: admin ส่งย้อนหลังไม่ได้และถูกปรับเป็นวันนี้', sbx.rpcCalls.length === 1 && sbx.rpcCalls[0].args.p_booking_date === TODAY, JSON.stringify(sbx.rpcCalls.map((c) => c.args)));
  ok('โหมดสมาชิก: แจ้งเตือนเมื่อวันที่ลิงก์ย้อนหลังถูกปรับ', body.includes('จองย้อนหลังไม่ได้'));

  // ถอดธงออก -> กลับเป็นสิทธิ์ admin เต็มเหมือนเดิม (ธงต้องไม่ค้าง)
  const sbx2 = makeSandbox({ role: 'admin' });
  await sbx2.win.BookingForm.open({ date: '2026-11-01', items: [{ itemType: 'accessory', itemId: 3, quantity: 1 }] });
  ok('ไม่มีธง: admin ก็ถูกปรับวันย้อนหลังเป็นวันนี้', bodyHtmlOf(sbx2).includes('จองย้อนหลังไม่ได้') && bodyHtmlOf(sbx2).includes('13/11'));

  // crew ต้องไม่ได้รับผลกระทบจากธงนี้ (เขาเป็นสมาชิกอยู่แล้ว)
  const sbx3 = makeSandbox({ role: 'crew' });
  sbx3.win.BookingMemberView = true;
  await sbx3.win.BookingForm.open({ items: [{ itemType: 'accessory', itemId: 3, quantity: 1 }] });
  click(sbx3, 'calendar-open');
  ok('crew ในโหมดสมาชิก: วันก่อนวันนี้ในปฏิทินถูก disable', /data-date="2026-11-12"[^>]*disabled/.test(bodyHtmlOf(sbx3)));
  ok('crew ในโหมดสมาชิก: ไม่โผล่ข้อความเรื่องสิทธิ์ admin', !bodyHtmlOf(sbx3).includes('สิทธิ์ admin'));
}

// ===========================================================================
// หมวดหมู่: ไฟ · อุปกรณ์ไฟ · กริป · ริก · กล้อง · อื่น ๆ
// ---------------------------------------------------------------------------
// ที่มา: ผู้ใช้จะเพิ่มขาตั้งไฟ อุปกรณ์กริป ริก และของฝ่ายกล้องเข้าคลัง
// แต่ไม่อยากให้ไปโผล่ปนใน "รายการไฟ" และขอให้ **admin เพิ่ม/แก้/ลบหมวดได้เอง**
// (+ / −) รวมทั้งย้ายหมวดของอุปกรณ์แต่ละชิ้นได้จากการ์ด
//
// ข้อเท็จจริงที่ยึดไว้ตลอด: booking_items.item_type มี CHECK รับได้แค่
// 'fixture' | 'accessory' และความหมายคือ "แถวมาจากตารางไหน" ไม่ใช่ "ของชนิดไหน"
// ของทุกหมวดจึงยังจองด้วย item_type เดิม → ไม่ต้องแก้ trigger/view/policy เลย
//
// การจัดหมวดมี 3 ชั้น ชั้นบนชนะ: category_key (admin ย้ายรายชิ้น)
//   > คำพ้องจาก fixtures.type / accessories.category > ค่าตั้งต้นของตารางนั้น
// ===========================================================================
console.log('\n[24] js/item-groups.js — จัดหมวด 3 ชั้น (admin กำหนด > คำพ้อง > ค่าตั้งต้น)');
{
  const win = {};
  win.window = win;
  const ctx = vm.createContext(win);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/item-groups.js'), 'utf8'), ctx, { filename: 'item-groups.js' });
  const G = win.ItemGroups;
  ok('มี window.ItemGroups', !!G && typeof G.categoryOf === 'function');

  // หมวดตั้งต้นต้องครบตามที่ผู้ใช้ขอ และต้องมี "อื่น ๆ" ไว้รองของที่จับหมวดไม่ได้
  ok('หมวดตั้งต้นครบ 6 หมวด', eq(G.list().map((c) => c.key), ['light', 'support', 'grip', 'rig', 'camera', 'other']),
    JSON.stringify(G.list().map((c) => c.key)));
  ok('มีชื่อไทยครบทุกหมวด', G.list().every((c) => c.labelTh && c.labelTh.length > 0));
  ok('มีชื่ออังกฤษครบทุกหมวด (ไม่งั้นโหมด ENG จะเหลือภาษาไทยค้าง)', G.list().every((c) => c.labelEn && c.labelEn.length > 0),
    JSON.stringify(G.list().filter((c) => !c.labelEn).map((c) => c.key)));
  ok('อุปกรณ์ไฟ = Stands & Lighting Support ตามที่ผู้ใช้ตั้งชื่อมา',
    G.label('support', 'en') === 'Stands & Lighting Support', G.label('support', 'en'));
  ok('label() คืนชื่อตามภาษาที่ขอ', G.label('grip', 'th') === 'กริป' && G.label('grip', 'en') === 'Grip');
  ok('label() ของหมวดที่ไม่รู้จักคืน key กลับมา (ไม่คืนค่าว่าง)', G.label('nope', 'th') === 'nope');

  // ---- ชั้นที่ 2: คำพ้อง ----
  // รอบ 13 ผู้ใช้จัดเขตใหม่ด้วยประโยคเดียว:
  //   "อุปกรณ์ไฟจะเป็นของจำพวก ขาไฟ ถุงทราย ของกริปไฟ · ของอิเล็กทอนิคจะเป็นหมวด ไฟ"
  // กลุ่ม "อุปกรณ์ไฟ" จึงเหลือแต่ของที่ใช้ตั้ง/ประคองไฟจริง ๆ (ถุงทรายกับแคลมป์ผู้ใช้ให้
  // คงไว้ในกริป แล้ว admin ย้ายรายชิ้นเอง) ส่วนอิเล็กทอนิคกับของแต่งแสงย้ายเข้า "ไฟ" หมด
  const supportWords = ['stand', 'Stand', 'STAND', 'light stand', 'Lighting Stand', 'c-stand', 'C-Stand',
    'c stand', 'tripod', 'crank stand', 'baby stand', 'combo stand', 'wind up', 'riser',
    'ขาตั้ง', 'ขาตั้งไฟ', 'ขาไฟ'];
  supportWords.forEach((w) => ok(`"${w}" -> อุปกรณ์ไฟ (ขาตั้ง/ขาไฟเท่านั้น)`, G.categoryOf('fixture', w) === 'support', G.categoryOf('fixture', w)));

  // อิเล็กทอนิค (ตัวควบคุม/DMX/แบต/ภาคจ่ายไฟ/ดิเมอร์) + ของแต่งแสงที่ติดกับโคม
  const lightWords = ['controller', 'dmx', 'transmitter', 'battery', 'power station', 'v-mount',
    'accessory', 'dimmer', 'lantern', 'softbox', 'cable', 'อุปกรณ์เสริม',
    'diffuser', 'reflector', 'barn door', 'grid', 'dome', 'modifier', 'yoke', 'ตัวควบคุม', 'แบตเตอรี่'];
  lightWords.forEach((w) => ok(`"${w}" -> ไฟ (อิเล็กทอนิค/ของแต่งแสง ย้ายออกจากอุปกรณ์ไฟแล้ว)`,
    G.categoryOf('fixture', w) === 'light', G.categoryOf('fixture', w)));

  const gripWords = ['grip', 'Grip', 'grip gear', 'flag', 'Flags', 'cutter', 'floppy', 'sandbag',
    'sand bag', 'clamp', 'magic arm', 'boom arm', 'cardellini', 'diffusion frame', 'blackout',
    'กริป', 'อุปกรณ์กริป', 'ของกริป'];
  gripWords.forEach((w) => ok(`"${w}" -> กริป`, G.categoryOf('fixture', w) === 'grip', G.categoryOf('fixture', w)));

  const rigWords = ['rig', 'rigging', 'truss', 'sling', 'safety chain', 'motor', 'hook', 'coupler',
    'spigot', 'drop pole', 'wall spreader', 'ริก', 'ขาแขวน', 'ทรัส'];
  rigWords.forEach((w) => ok(`"${w}" -> ริก`, G.categoryOf('fixture', w) === 'rig', G.categoryOf('fixture', w)));

  const cameraWords = ['camera', 'cine camera', 'dslr', 'mirrorless', 'monitor', 'recorder',
    'matte box', 'follow focus', 'กล้อง'];
  cameraWords.forEach((w) => ok(`"${w}" -> กล้อง`, G.categoryOf('fixture', w) === 'camera', G.categoryOf('fixture', w)));
  // เลนส์ของโคมไฟ (secondary lens kit / projection optic) เป็นของแต่งแสง ไม่ใช่เลนส์กล้อง
  // ทั้งสองคำเขียนเหมือนกัน จึงตัดสินด้วย "คำยาวกว่าชนะ" แล้วตามด้วยลำดับหมวด (ไฟ มาก่อน กล้อง)
  ok('"lens" -> ไฟ (เป็นเลนส์ของโคม ไม่ใช่เลนส์กล้อง)', G.categoryOf('fixture', 'lens') === 'light', G.categoryOf('fixture', 'lens'));
  ok('แต่ "lens kit" ของกล้องยังเข้ากล้องถ้าเขียนชัดว่า camera lens', G.categoryOf('fixture', 'cine camera') === 'camera');

  ok('คำหลายคำปนกันก็จับได้ (เทียบทีละคำ ไม่ใช่ทั้งประโยค)', G.categoryOf('fixture', 'Grip / Flag Set') === 'grip');
  ok('คำไทยต่อด้วยคำอังกฤษก็จับได้', G.categoryOf('fixture', 'ขาตั้งไฟ C-Stand 2 m') === 'support');

  // ห้ามจับคำสั้นที่โผล่ "กลางคำอื่น" — ไม่งั้นของที่ไม่เกี่ยวจะหลุดหมวด
  ok('"standard" ไม่ใช่ขาตั้ง (คำติดกันไม่นับ)', G.categoryOf('fixture', 'standard') === 'light');
  ok('"gripping tape" ไม่ถูกนับเป็นกริป', G.categoryOf('fixture', 'gripping tape') === 'light');

  // ---- ชั้นที่ 3: ค่าตั้งต้นของตารางนั้น ----
  ok('type=fixture -> ไฟ', G.categoryOf('fixture', 'fixture') === 'light');
  ok('sub_type ว่าง (แถว fixtures) -> ไฟ', G.categoryOf('fixture', '') === 'light');
  ok('sub_type เป็น null (แถว fixtures) -> ไฟ', G.categoryOf('fixture', null) === 'light');
  ok('คำที่ไม่รู้จัก (แถว fixtures) -> ไฟ', G.categoryOf('fixture', 'spacelight') === 'light');
  // ค่าตั้งต้นของ "ทุกตาราง" คือ ไฟ — เพราะของที่ยังจับหมวดไม่ได้ในคลังนี้เป็นของไฟทั้งหมด
  // (การเดามั่วไปหมวดอื่นทำให้ของหายไปจากสายตาผู้ใช้ ซึ่งแย่กว่าการกองไว้ที่เดียวกัน)
  ok('แถว accessories -> ไฟ (ค่าตั้งต้นใหม่ ไม่ใช่ อุปกรณ์ไฟ)', G.categoryOf('accessory', '') === 'light', G.categoryOf('accessory', ''));
  ok('category=Accessory -> ไฟ', G.categoryOf('accessory', 'Accessory') === 'light', G.categoryOf('accessory', 'Accessory'));
  ok('category=Accessory - Dimmer -> ไฟ (ไม่กลายเป็นหมวดใหม่)', G.categoryOf('accessory', 'Accessory - Dimmer') === 'light', G.categoryOf('accessory', 'Accessory - Dimmer'));
  ok('category=Lantern -> ไฟ (ไม่กลายเป็นหมวดใหม่)', G.categoryOf('accessory', 'lantern') === 'light', G.categoryOf('accessory', 'lantern'));

  // ---- ชั้นที่ 1: category_key ที่ admin ย้ายให้รายชิ้น — ชนะเสมอ ----
  ok('admin ย้ายขาตั้งไปอยู่กล้องได้ (category_key ชนะคำพ้อง)', G.categoryOf('fixture', 'stand', 'camera') === 'camera');
  ok('admin ย้ายไฟมาอยู่กริปได้', G.categoryOf('fixture', 'fixture', 'grip') === 'grip');
  ok('admin ย้ายไป "อื่น ๆ" ได้', G.categoryOf('fixture', 'fixture', 'other') === 'other');
  // ลบหมวดแล้วของต้องไม่หาย — แค่ถอยกลับไปใช้ชั้นที่ 2
  ok('category_key ที่ชี้ไปหมวดซึ่งถูกลบแล้ว -> ถอยกลับไปใช้คำพ้อง (ของไม่หาย)',
    G.categoryOf('fixture', 'stand', 'หมวดที่ถูกลบ') === 'support', G.categoryOf('fixture', 'stand', 'หมวดที่ถูกลบ'));
  ok('category_key ว่าง -> ใช้คำพ้องตามเดิม', G.categoryOf('fixture', 'grip', '') === 'grip');

  // ---- categoryOfItem อ่านได้ทั้งชื่อฟิลด์ของเว็บและของฐานข้อมูล ----
  ok('อ่าน camelCase ได้', G.categoryOfItem({ itemType: 'fixture', subType: 'rig' }) === 'rig');
  ok('อ่าน snake_case ได้', G.categoryOfItem({ item_type: 'accessory', sub_type: 'stand' }) === 'support',
    G.categoryOfItem({ item_type: 'accessory', sub_type: 'stand' }));
  ok('อ่าน categoryKey ได้', G.categoryOfItem({ itemType: 'fixture', subType: 'fixture', categoryKey: 'camera' }) === 'camera');
  ok('ของจากตาราง accessories ที่ไม่มีคอลัมน์ type ใช้อ่านจาก category', G.categoryOfItem({ itemType: 'accessory', category: 'Grip' }) === 'grip');
  ok('null ไม่พัง', G.categoryOfItem(null) === 'light');

  // ---- เรียงลำดับ + ตัดหมวดว่าง ----
  const grouped = G.groupCatalogue([
    { itemType: 'accessory', itemId: 9, subType: 'accessory' },
    { itemType: 'fixture', itemId: 3, subType: 'stand' },
    { itemType: 'fixture', itemId: 1, subType: 'fixture' },
    { itemType: 'fixture', itemId: 5, subType: 'grip' },
    { itemType: 'fixture', itemId: 6, subType: 'camera', categoryKey: 'other' },
  ]);
  ok('เรียงตาม sort_order: ไฟ -> อุปกรณ์ไฟ -> กริป -> อื่น ๆ', eq(grouped.map((g) => g.key), ['light', 'support', 'grip', 'other']),
    JSON.stringify(grouped.map((g) => g.key)));
  ok('หมวดที่ไม่มีของสักชิ้นไม่โผล่ (ไม่มีแท็บเปล่า)', !grouped.some((g) => g.key === 'rig' || g.key === 'camera'));
  // accessory/9 (ชนิด "accessory") ย้ายเข้าไฟตามกติการอบ 13 -> ไฟได้ 2 ชิ้น อุปกรณ์ไฟเหลือขาตั้งชิ้นเดียว
  ok('นับจำนวนถูก', eq(grouped.map((g) => g.count), [2, 1, 1, 1]), JSON.stringify(grouped.map((g) => g.count)));
  ok('isKnown ป้องกันค่า data-tab ปลอม', G.isKnown('light') && G.isKnown('other') && !G.isKnown('lights') && !G.isKnown(''));
  ok('slugify ทำ key ปลอดภัยจากชื่ออังกฤษ', G.slugify('Stands & Lighting Support') === 'stands-lighting-support');
  ok('slugify ชื่อไทยล้วนได้ค่าว่าง (ต้องขอให้ admin กรอก key เอง)', G.slugify('เสียง') === '');
  ok('FALLBACK กับ list() เริ่มต้นตรงกัน', eq(G.FALLBACK.map((c) => c.key), G.list().map((c) => c.key)));
  ok('ยังไม่โหลดจากฐานข้อมูล (loaded=false)', G.loaded() === false);
  ok('ไม่มี AdminAuth -> canManage เป็น false (ไม่เปิดปุ่มจัดการให้คนอื่น)', G.canManage() === false);
}

console.log('\n[25] ใบจองต้องแยกเป็นหมวด และไม่ปนกับรายการไฟ');
{
  const GROUPED_CATALOGUE = [
    { itemType: 'fixture', itemId: 1, itemName: 'Aladdin Bi-Flex 1', stock: 4, subType: 'fixture' },
    { itemType: 'fixture', itemId: 2, itemName: 'Aputure LS 600d Pro', stock: 6, subType: 'fixture' },
    { itemType: 'fixture', itemId: 3, itemName: 'Manfrotto 5005B', stock: 6, subType: 'stand' },
    { itemType: 'fixture', itemId: 4, itemName: 'Matthews C-Stand 2.5m', stock: 2, subType: 'c-stand' },
    { itemType: 'fixture', itemId: 5, itemName: 'DMX Control Box', stock: 6, subType: 'controller' },
    { itemType: 'fixture', itemId: 6, itemName: 'Grip Flag Kit 12 pcs', stock: 2, subType: 'grip' },
    { itemType: 'fixture', itemId: 7, itemName: 'Truss 2m', stock: 4, subType: 'truss' },
    { itemType: 'fixture', itemId: 8, itemName: 'Sony FX6', stock: 1, subType: 'camera' },
    { itemType: 'fixture', itemId: 9, itemName: 'ขาตั้งไฟเล็ก', stock: 3, subType: 'ขาตั้งไฟ' },
    { itemType: 'fixture', itemId: 10, itemName: 'ของแปลกไม่รู้จักหมวด', stock: 2, subType: 'spacelight' },
    { itemType: 'accessory', itemId: 1, itemName: 'Cable 5m', stock: 10, subType: 'accessory' },
  ];
  const GROUPED_AVAIL = {};
  GROUPED_CATALOGUE.forEach((c) => {
    GROUPED_AVAIL[`${c.itemType}:${c.itemId}`] = { ...c, booked: 0, outCount: 0, available: c.stock, stockUnknown: false };
  });

  const sbx = makeSandbox({ catalogue: GROUPED_CATALOGUE, avail: GROUPED_AVAIL, withItemGroups: true });
  await sbx.win.BookingForm.open({ date: '2026-11-20' });
  const body = bodyHtmlOf(sbx);

  ['light', 'support', 'grip', 'rig', 'camera'].forEach((k) => {
    ok(`มีแท็บหมวด ${k}`, body.includes(`data-tab="${k}"`), body.slice(0, 0));
  });
  ok('หมวดที่ไม่มีของ (other) ไม่มีแท็บเปล่าให้กด', !body.includes('data-tab="other"'));
  // รอบ 13: ตัวควบคุม DMX กับสายจากตาราง accessories ย้ายมาอยู่แท็บ "ไฟ"
  // -> ไฟ = 2 ดวง + ตัวควบคุม 1 + สาย 1 + ของแปลกที่จับหมวดไม่ได้อีก 1 = 5
  // -> อุปกรณ์ไฟ เหลือแค่ขาตั้ง 3 (Manfrotto + Matthews C-Stand + ขาตั้งไฟเล็ก)
  ok('ป้ายแท็บไฟบอกจำนวนถูก (2 ดวง + ตัวควบคุม + สาย + ของแปลก = 5)', body.includes('ไฟ (5)'),
    body.match(/data-tab="light"[^<]*</)?.[0] || '');
  ok('ป้ายแท็บอุปกรณ์ไฟนับเฉพาะขาตั้ง 3 ชิ้น', body.includes('อุปกรณ์ไฟ (3)'),
    body.match(/data-tab="support"[^<]*</)?.[0] || '');
  ok('ป้ายแท็บกริป', body.includes('กริป (1)'));
  ok('ป้ายแท็บริก (truss เข้าริก)', body.includes('ริก (1)'));
  ok('ป้ายแท็บกล้อง', body.includes('กล้อง (1)'));

  // หัวใจของเรื่อง: รายการในแท็บ "ไฟ" ต้องไม่มีของหมวดอื่นปนอยู่
  const listHtml = body.slice(body.indexOf('bk-pick-list'));
  ok('แท็บไฟมี Aladdin', listHtml.includes('Aladdin Bi-Flex 1'));
  ok('แท็บไฟมี Aputure', listHtml.includes('Aputure LS 600d Pro'));
  ok('แท็บไฟไม่มีขาตั้งปน', !listHtml.includes('Manfrotto') && !listHtml.includes('Matthews') && !listHtml.includes('ขาตั้งไฟเล็ก'));
  ok('แท็บไฟไม่มีกริปปน', !listHtml.includes('Grip Flag Kit'));
  ok('แท็บไฟไม่มีริกปน', !listHtml.includes('Truss'));
  ok('แท็บไฟไม่มีกล้องปน', !listHtml.includes('Sony FX6'));
  ok('★ แท็บไฟมีตัวควบคุม DMX (อิเล็กทอนิคเป็นของหมวดไฟตามกติกาใหม่)', listHtml.includes('DMX Control Box'));
  ok('★ แท็บไฟมีสายจากตาราง accessories', listHtml.includes('Cable 5m'));

  const pick = (sbx2, tab) => {
    switchTab(sbx2, tab);
    const b = bodyHtmlOf(sbx2);
    return b.slice(b.indexOf('bk-pick-list'));
  };
  const supportList = pick(sbx, 'support');
  ok('แท็บอุปกรณ์ไฟมีขาตั้งทั้งสองแบบ (stand และ c-stand)', supportList.includes('Manfrotto 5005B') && supportList.includes('Matthews C-Stand'));
  ok('แท็บอุปกรณ์ไฟมีขาตั้งที่เขียนเป็นภาษาไทย', supportList.includes('ขาตั้งไฟเล็ก'));
  ok('★ แท็บอุปกรณ์ไฟไม่มีตัวควบคุมปนแล้ว (ย้ายไปไฟ)', !supportList.includes('DMX Control Box'));
  ok('★ แท็บอุปกรณ์ไฟไม่มีสายจากตาราง accessories ปนแล้ว (ย้ายไปไฟ)', !supportList.includes('Cable 5m'));
  ok('แท็บอุปกรณ์ไฟไม่มีไฟปน', !supportList.includes('Aladdin Bi-Flex 1'));
  ok('แท็บอุปกรณ์ไฟไม่มีกริป/ริก/กล้องปน', !supportList.includes('Grip Flag') && !supportList.includes('Truss') && !supportList.includes('Sony FX6'));
  ok('แท็บที่เลือกอยู่มี class active', /class="btn btn-outline-dark active" data-bk="tab" data-tab="support"/.test(bodyHtmlOf(sbx)));

  const gripList = pick(sbx, 'grip');
  ok('แท็บกริปมีแต่กริป', gripList.includes('Grip Flag Kit') && !gripList.includes('Manfrotto') && !gripList.includes('Aladdin'));
  const rigList = pick(sbx, 'rig');
  ok('แท็บริกมีแต่ริก', rigList.includes('Truss 2m') && !rigList.includes('Aladdin'));
  const camList = pick(sbx, 'camera');
  ok('แท็บกล้องมีแต่กล้อง', camList.includes('Sony FX6') && !camList.includes('Aladdin'));

  // เพิ่มขาตั้งลงใบจอง: ป้ายต้องบอกหมวด และ item_type ที่ส่งลง DB ต้องยังเป็น fixture
  switchTab(sbx, 'support');
  click(sbx, 'add', { 'data-type': 'fixture', 'data-id': '3' });
  const afterAdd = bodyHtmlOf(sbx);
  ok('ป้ายหมวดในใบจองบอกว่า "อุปกรณ์ไฟ" (ไม่ใช่ "อุปกรณ์" ปนกับไฟ)', afterAdd.includes('อุปกรณ์ไฟ'), afterAdd.slice(0, 0));
  // ป้ายต้องไม่กลายเป็น "ไฟ" ทั้งที่ของชิ้นนี้เป็นขาตั้ง — สองคำนี้ซ้อนกันเป็นคำย่อยได้
  ok('และป้ายนั้นผูกกับหมวด support จริง', afterAdd.includes('data-i18n-skip>อุปกรณ์ไฟ<'), afterAdd.match(/data-i18n-skip>[^<]{0,20}</g)?.slice(0, 4).join(' '));
  sbx.doc.body.children[0].fire('input', { target: { getAttribute: (k) => ({ 'data-bk': 'job' }[k] ?? null), value: 'กองถ่ายทดสอบ', tagName: 'INPUT' } });
  click(sbx, 'submit');
  await new Promise((r) => global.setTimeout(r, 5));
  ok('ยิง create_booking ครั้งเดียว', sbx.rpcCalls.length === 1, JSON.stringify(sbx.rpcCalls.map((c) => c.name)));
  const sent = sbx.rpcCalls[0]?.args?.p_items || [];
  ok('ขาตั้งถูกส่งเป็น item_type = "fixture" (CHECK constraint รับได้แค่ fixture/accessory)',
    sent[0]?.item_type === 'fixture', JSON.stringify(sent[0]));
  ok('item_id ตรงกับแถวขาตั้งในตาราง fixtures', sent[0]?.item_id === 3, JSON.stringify(sent[0]));
  ok('ไม่ส่ง category_key/sub_type ลง booking_items (ตารางนั้นไม่มีคอลัมน์เหล่านี้)',
    !('category_key' in (sent[0] || {})) && !('sub_type' in (sent[0] || {})), JSON.stringify(sent[0]));

  // admin ย้ายหมวดรายชิ้น -> แท็บต้องย้ายตามทันที
  const moved = GROUPED_CATALOGUE.map((c) => (c.itemId === 3 ? { ...c, categoryKey: 'camera' } : { ...c }));
  const movedAvail = {};
  moved.forEach((c) => { movedAvail[`${c.itemType}:${c.itemId}`] = { ...c, booked: 0, outCount: 0, available: c.stock, stockUnknown: false }; });
  const sbx2 = makeSandbox({ catalogue: moved, avail: movedAvail, withItemGroups: true });
  await sbx2.win.BookingForm.open({ date: '2026-11-20' });
  const movedList = pick(sbx2, 'camera');
  ok('admin ย้ายขาตั้งไปหมวดกล้อง -> ขาตั้งโผล่ในแท็บกล้อง', movedList.includes('Manfrotto 5005B'), movedList.slice(0, 0));
  const movedSupport = pick(sbx2, 'support');
  ok('และหายไปจากแท็บอุปกรณ์ไฟ', !movedSupport.includes('Manfrotto 5005B'));

  // ค่า data-tab แปลก ๆ ต้องไม่ทำให้จอพัง
  click(sbx2, 'tab', { 'data-tab': 'spaceship' });
  ok('data-tab ที่ไม่ใช่หมวดจริงไม่ทำให้ฟอร์มพัง', bodyHtmlOf(sbx2).includes('bk-pick-list'));
  ok('data-tab ปลอมไม่สร้างแท็บใหม่', !bodyHtmlOf(sbx2).includes('data-tab="spaceship"'));

  // ถ้าหน้าไหนไม่ได้โหลด item-groups.js ฟอร์มต้องยังจองได้ (ถอยกลับ 2 กลุ่มเดิม)
  const plain = makeSandbox({ catalogue: GROUPED_CATALOGUE, avail: GROUPED_AVAIL });
  await plain.win.BookingForm.open({ date: '2026-11-20' });
  const plainBody = bodyHtmlOf(plain);
  ok('ไม่มี item-groups.js: ถอยกลับไป 2 แท็บเดิม', plainBody.includes('อุปกรณ์ (10)') && plainBody.includes('อุปกรณ์เสริม (1)'),
    plainBody.slice(0, 0));
  ok('ไม่มี item-groups.js: ไม่มีแท็บหมวดใหม่โผล่ครึ่ง ๆ กลาง ๆ', !plainBody.includes('data-tab="light"'));
  click(plain, 'add', { 'data-type': 'fixture', 'data-id': '3' });
  plain.doc.body.children[0].fire('input', { target: { getAttribute: (k) => ({ 'data-bk': 'job' }[k] ?? null), value: 'กองถ่ายทดสอบ', tagName: 'INPUT' } });
  click(plain, 'submit');
  await new Promise((r) => global.setTimeout(r, 5));
  ok('ไม่มี item-groups.js: ยังจองได้และ item_type ยังถูกต้อง', plain.rpcCalls[0]?.args?.p_items?.[0]?.item_type === 'fixture',
    JSON.stringify(plain.rpcCalls));

  // ของเดิมที่ไม่มี sub_type เลย (ฐานข้อมูลก่อนอัปเดต view) ก็ต้องจัดหมวดได้
  const legacy = makeSandbox({ withItemGroups: true });   // ใช้ CATALOGUE เดิมที่ไม่มี subType
  await legacy.win.BookingForm.open({ date: '2026-11-20' });
  const legacyBody = bodyHtmlOf(legacy);
  // รอบ 13: ค่าตั้งต้นของ "ทุกตาราง" คือ ไฟ — แถวที่ไม่มีชนิดให้เดาจึงรวมอยู่ที่แท็บไฟแท็บเดียว
  // ดีกว่าแยกไปแท็บอุปกรณ์ไฟแบบเดา ๆ เพราะคนที่ดูอยู่ไม่มีทางรู้ว่าของชิ้นนั้นคืออะไร
  ok('แถวที่ไม่มี sub_type รวมอยู่แท็บไฟแท็บเดียว (ไม่มีข้อมูลให้เดา)', legacyBody.includes('ไฟ (4)') && !legacyBody.includes('data-tab="support"'),
    (legacyBody.match(/data-tab="[a-z]+"[^<]*</g) || []).join(' '));
  ok('แถวที่ไม่มี sub_type ไม่โผล่เป็นแท็บแปลก ๆ', !legacyBody.includes('data-tab="undefined"') && !legacyBody.includes('data-tab="stand"'));
}

console.log('\n[26] หมวดต้องมาจากฐานข้อมูล และ admin เพิ่ม/แก้/ลบ/เลื่อนลำดับได้เอง');
{
  const DB_ROWS = [
    { id: 1, key: 'light', label_th: 'ไฟ', label_en: 'Lights', sort_order: 10 },
    { id: 2, key: 'support', label_th: 'ขาตั้งและอุปกรณ์ไฟ', label_en: 'Stands & Lighting Support', sort_order: 20 },
    { id: 3, key: 'grip', label_th: 'กริป', label_en: 'Grip', sort_order: 30 },
    { id: 4, key: 'sound', label_th: 'เสียง', label_en: 'Sound', sort_order: 40 },
    // จงใจไม่มี 'other' และไม่มี 'rig'/'camera' — ทดสอบว่าระบบเติม 'other' กลับเอง
  ];

  function catSandbox({ rows = DB_ROWS, error = null, role = 'admin', calls } = {}) {
    const win = {};
    win.window = win;
    const log = calls || [];
    const builder = (op) => {
      const b = {
        select: () => b, eq: () => b, order: () => b, single: () => b,
        then: (res) => res(op === 'select'
          ? { data: error ? null : rows.map((r) => ({ ...r })), error }
          : { data: op === 'insert' ? [{ ...b._row }] : [], error }),
      };
      return b;
    };
    const from = (table) => {
      const api = {
        select: (cols) => { log.push({ table, op: 'select', cols }); const b = builder({}); b._err = error;
          return { then: (res) => res({ data: error ? null : rows.map((r) => ({ ...r })), error }) }; },
        insert: (row) => { log.push({ table, op: 'insert', row }); return { select: () => ({ then: (res) => res(error ? { data: null, error } : { data: [{ ...row }], error }) }) }; },
        update: (patch) => { log.push({ table, op: 'update', patch });
          return { eq: (col, val) => { log.push({ table, op: 'eq', col, val }); return { then: (res) => res({ data: [], error }) }; } }; },
        delete: () => { log.push({ table, op: 'delete' });
          return { eq: (col, val) => { log.push({ table, op: 'eq', col, val }); return { then: (res) => res({ data: [], error }) }; } }; },
      };
      return api;
    };
    win.sb = { from };
    win.SUPABASE_TABLES = { itemCategories: 'item_categories' };
    win.AdminAuth = { getRole: () => role, isLoggedIn: () => true };
    const ctx = vm.createContext(win);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/item-groups.js'), 'utf8'), ctx, { filename: 'item-groups.js' });
    return { win, G: win.ItemGroups, log };
  }

  // ---- อ่านจากฐานข้อมูล ----
  const A = catSandbox();
  ok('ก่อนโหลดใช้หมวดตั้งต้น', A.G.list().length === 6 && A.G.loaded() === false);
  await A.G.load();
  ok('โหลดแล้วใช้หมวดจากฐานข้อมูล', A.G.loaded() === true);
  ok('อ่านจากตารางที่ตั้งไว้ใน SUPABASE_TABLES', A.log.some((c) => c.table === 'item_categories' && c.op === 'select'),
    JSON.stringify(A.log.slice(0, 2)));
  ok('หมวดที่ admin เพิ่มเองโผล่ด้วย (sound)', A.G.isKnown('sound'), JSON.stringify(A.G.list().map((c) => c.key)));
  ok('เรียงตาม sort_order ของฐานข้อมูล', eq(A.G.list().map((c) => c.key), ['light', 'support', 'grip', 'sound', 'other']),
    JSON.stringify(A.G.list().map((c) => c.key)));
  ok('ชื่อที่ admin แก้เองต้องชนะค่าตั้งต้น (support = "ขาตั้งและอุปกรณ์ไฟ")',
    A.G.label('support', 'th') === 'ขาตั้งและอุปกรณ์ไฟ', A.G.label('support', 'th'));
  ok('ฐานข้อมูลไม่มี "อื่น ๆ" -> ระบบเติมกลับเอง (ไม่งั้นของที่จับหมวดไม่ได้จะไปกองในหมวดไฟ)',
    A.G.isKnown('other'), JSON.stringify(A.G.list().map((c) => c.key)));
  ok('หมวดที่ถูก admin ลบไป (rig/camera) ไม่มีผลกับของ — ของถอยกลับไปใช้คำพ้อง',
    A.G.categoryOf('fixture', 'truss') === 'light', A.G.categoryOf('fixture', 'truss'));
  ok('ready() เรียกซ้ำต้องไม่ยิงฐานข้อมูลซ้ำ', (async () => {
    const n = A.log.filter((c) => c.op === 'select').length;
    await A.G.ready(); await A.G.ready();
    return A.log.filter((c) => c.op === 'select').length === n;
  })() instanceof Promise);
  const nSelect = A.log.filter((c) => c.op === 'select').length;
  await A.G.ready();
  await A.G.ready();
  ok('ready() สองครั้งไม่โหลดซ้ำ', A.log.filter((c) => c.op === 'select').length === nSelect,
    String(A.log.filter((c) => c.op === 'select').length));

  // ---- อ่านไม่ได้ต้องไม่พัง ----
  const B = catSandbox({ rows: [], error: { message: 'relation "public.item_categories" does not exist' } });
  let threw = false;
  try { await B.G.ready(); } catch (e) { threw = true; }
  ok('ตารางยังไม่ถูกสร้าง: ready() ไม่ throw', threw === false);
  ok('ตารางยังไม่ถูกสร้าง: ยังใช้หมวดตั้งต้นได้ (เว็บไม่พัง)', B.G.list().length === 6 && B.G.loaded() === false);
  ok('แต่จำเหตุผลไว้ให้ admin เห็น', /does not exist/.test(B.G.lastError() || ''), B.G.lastError());

  // ---- สิทธิ์: ไม่ใช่ admin ต้องเขียนไม่ได้ ----
  const C = catSandbox({ role: 'crew' });
  await C.G.load();
  ok('crew เห็น canManage = false', C.G.canManage() === false);
  const denied = await C.G.create({ labelTh: 'หมวดลับ', labelEn: 'Secret' });
  ok('crew เพิ่มหมวดไม่ได้', denied.ok === false, JSON.stringify(denied));
  ok('และบอกตรง ๆ ว่าต้องเป็น admin', /admin/.test(denied.error.short), JSON.stringify(denied.error));
  ok('crew เพิ่มหมวดไม่ได้ = ไม่ยิงฐานข้อมูลเลย', !C.log.some((c) => c.op === 'insert'), JSON.stringify(C.log.filter((c) => c.op !== 'select')));
  const deniedDel = await C.G.remove('grip');
  ok('crew ลบหมวดไม่ได้ และไม่ยิง delete', deniedDel.ok === false && !C.log.some((c) => c.op === 'delete'));

  // ---- admin เพิ่มหมวด ----
  const D = catSandbox();
  await D.G.load();
  ok('admin เห็น canManage = true', D.G.canManage() === true);
  const created = await D.G.create({ labelTh: 'ริก', labelEn: 'Rigging' });
  ok('admin เพิ่มหมวดได้', created.ok === true, JSON.stringify(created));
  ok('key ถูกสร้างจากชื่ออังกฤษอัตโนมัติ', created.category && created.category.key === 'rigging', JSON.stringify(created.category));
  ok('insert ลงตารางหมวดจริง', D.log.some((c) => c.op === 'insert' && c.row && c.row.label_th === 'ริก'), JSON.stringify(D.log.filter((c) => c.op === 'insert')));
  ok('เพิ่มแล้วเห็นทันทีโดยไม่ต้องรีโหลดหน้า', D.G.isKnown('rigging') && D.G.label('rigging', 'th') === 'ริก');
  ok('หมวดใหม่อยู่ก่อน "อื่น ๆ"', D.G.list().map((c) => c.key).indexOf('rigging') < D.G.list().map((c) => c.key).indexOf('other'),
    JSON.stringify(D.G.list().map((c) => c.key)));
  const dup = await D.G.create({ labelTh: 'Rigging', labelEn: 'Rigging' });
  ok('เพิ่มหมวดซ้ำ key เดิมไม่ได้ และบอกเหตุผล', dup.ok === false && /มีหมวดนี้แล้ว/.test(dup.error.short), JSON.stringify(dup));
  ok('เพิ่มซ้ำ = ไม่ยิง insert ครั้งที่สอง', D.log.filter((c) => c.op === 'insert').length === 1);
  const noName = await D.G.create({ labelTh: '   ' });
  ok('ไม่ยอมให้เพิ่มหมวดที่ไม่มีชื่อ', noName.ok === false, JSON.stringify(noName));
  const thaiOnly = await D.G.create({ labelTh: 'เสียง' });
  ok('ชื่อไทยล้วนตั้ง key อัตโนมัติไม่ได้ -> ขอให้ admin กรอกชื่ออังกฤษ', thaiOnly.ok === false && /key/i.test(thaiOnly.error.short + thaiOnly.error.hint),
    JSON.stringify(thaiOnly));

  // ---- admin แก้ชื่อ / เลื่อนลำดับ / ลบ ----
  const renamed = await D.G.rename('grip', { labelTh: 'กริปและแฟลก', labelEn: 'Grip & Flags' });
  ok('admin แก้ชื่อหมวดได้', renamed.ok === true && D.G.label('grip', 'th') === 'กริปและแฟลก', JSON.stringify(renamed));
  ok('แก้ชื่อ = update ไม่ใช่ insert (key เดิม ของที่ผูกไว้ไม่หลุด)', D.log.some((c) => c.op === 'update' && c.patch && c.patch.label_th === 'กริปและแฟลก')
    && D.log.filter((c) => c.op === 'insert').length === 1);
  ok('แก้ชื่อด้วย key เดิม จึงต้อง eq ด้วย key นั้น', D.log.some((c) => c.op === 'eq' && c.col === 'key' && c.val === 'grip'));
  const noLabel = await D.G.rename('grip', { labelTh: '  ' });
  ok('ไม่ยอมให้แก้ชื่อเป็นค่าว่าง', noLabel.ok === false);
  const renamedMissing = await D.G.rename('ไม่มีหมวดนี้', { labelTh: 'x' });
  ok('แก้หมวดที่ไม่มีอยู่ -> บอกตรง ๆ ว่าไม่พบ', renamedMissing.ok === false && /ไม่พบหมวด/.test(renamedMissing.error.short));

  const beforeOrder = D.G.list().map((c) => c.key);
  const up = await D.G.reorder('grip', 'up');
  ok('เลื่อนหมวดขึ้นได้', up.ok === true, JSON.stringify(up));
  ok('ลำดับเปลี่ยนจริง', JSON.stringify(D.G.list().map((c) => c.key)) !== JSON.stringify(beforeOrder),
    `${beforeOrder.join(',')} -> ${D.G.list().map((c) => c.key).join(',')}`);
  const edge = await D.G.reorder(D.G.list()[0].key, 'up');
  ok('เลื่อนเกินปลายรายการ -> บอกว่าสุดแล้ว ไม่พัง', edge.ok === false, JSON.stringify(edge));

  const removed = await D.G.remove('rigging');
  ok('admin ลบหมวดที่ตัวเองเพิ่มได้', removed.ok === true && !D.G.isKnown('rigging'), JSON.stringify(removed));
  ok('ลบ = ยิง delete ด้วย key นั้น', D.log.some((c) => c.op === 'delete') && D.log.some((c) => c.op === 'eq' && c.col === 'key' && c.val === 'rigging'));
  const keepOther = await D.G.remove('other');
  ok('ลบหมวด "อื่น ๆ" ไม่ได้ (เป็นที่รองของที่จับหมวดไม่ได้)', keepOther.ok === false && /อื่น ๆ/.test(keepOther.error.short),
    JSON.stringify(keepOther));
  ok('ของที่อยู่ในหมวดที่ถูกลบไม่หาย — ถอยกลับไปใช้คำพ้อง',
    D.G.categoryOf('fixture', 'grip', 'rigging') === 'grip', D.G.categoryOf('fixture', 'grip', 'rigging'));

  // ---- ไฟล์ SQL ต้องมีทุกอย่างที่โค้ดอ้างถึง ----
  const mig = fs.readFileSync(path.join(ROOT, 'supabase/migration-2026-12-03g-item-categories.sql'), 'utf8');
  ok('migration สร้างตาราง item_categories', /create table if not exists public\.item_categories/.test(mig));
  ok('migration เปิด RLS', /alter table public\.item_categories enable row level security/.test(mig));
  ok('migration ให้ใครก็อ่านหมวดได้ (หน้าคลังเป็นหน้าสาธารณะ)', /for select[\s\S]{0,80}to anon, authenticated/.test(mig));
  ok('migration ให้เฉพาะ admin เขียนหมวดได้', /admin write categories[\s\S]{0,120}public\.is_admin\(\)/.test(mig));
  ['light', 'support', 'grip', 'rig', 'camera', 'other'].forEach((k) => {
    ok(`migration ใส่หมวดตั้งต้น "${k}" ไว้ให้`, new RegExp(`'${k}'`).test(mig));
  });
  ok('migration เพิ่มคอลัมน์ category_key ให้ตาราง fixtures', /alter table public\.fixtures\s+add column if not exists category_key text/.test(mig));
  ok('migration เพิ่มคอลัมน์ category_key ให้ตาราง accessories', /alter table public\.accessories\s+add column if not exists category_key text/.test(mig));
  ok('view ส่ง category_key ออกมาให้เว็บอ่าน', /nullif\(btrim\(f\.category_key\)[\s\S]{0,60}as category_key/.test(mig));
  ok('migration ไม่แตะ CHECK constraint ของ booking_items', !/alter table[\s\S]{0,40}booking_items/i.test(mig));
  ok('migration เป็น idempotent (รันซ้ำไม่พัง)', /if not exists/.test(mig) && /on conflict \(key\) do nothing/.test(mig));
  const cfg = fs.readFileSync(path.join(ROOT, 'js/supabase-config.js'), 'utf8');
  ok('supabase-config.js ตั้งชื่อตารางหมวดไว้ที่เดียวเหมือนตารางอื่น', /itemCategories: 'item_categories'/.test(cfg));
  const liveSrc = fs.readFileSync(path.join(ROOT, 'js/booking-live.js'), 'utf8');
  ok('booking-live.js ขอ category_key จาก view', liveSrc.includes('category_key'));
  const storeSrc = fs.readFileSync(path.join(ROOT, 'js/booking-store.js'), 'utf8');
  ok('booking-store.js รับ category_key มาให้แผง admin ใช้', /categoryKey: row\.category_key/.test(storeSrc));
  const dbSrc = fs.readFileSync(path.join(ROOT, 'js/database.js'), 'utf8');
  ok('database.js บันทึก category_key ลงตาราง fixtures ได้', dbSrc.includes("['categoryKey', 'category_key']"));
  const acSrc = fs.readFileSync(path.join(ROOT, 'js/accessory-store.js'), 'utf8');
  ok('accessory-store.js บันทึก category_key ลงตาราง accessories ได้', acSrc.includes("['categoryKey', 'category_key']"));
}

// ===========================================================================
// ชื่อรายการในใบจองต้องเป็น "ชื่อจริง" ไม่ใช่ id
// ---------------------------------------------------------------------------
// บั๊กจริงที่ผู้ใช้เจอ: กดปุ่ม "จอง" บนการ์ดอุปกรณ์ (หรือ "จองชุดนี้" ใน Set Builder)
// แล้วใบจองขึ้นว่า "fixture id 12" แทนชื่ออุปกรณ์
// ต้นเหตุ: ลิงก์ส่งมาได้แค่ชนิดกับ id (booking.html?book=fixture-12) ฟอร์มจึงใส่ชื่อ
// ชั่วคราวเป็น "fixture id 12" ไว้ก่อน แล้ว "ไม่เคยเติมชื่อจริง" หลังโหลดคลังเสร็จ
// ชื่อปลอมนั้นยังถูกส่งเข้า create_booking() ด้วย ซึ่งฝั่ง SQL เอาไปใช้ในข้อความ
// error — ผู้ใช้จึงเจอ id แทนชื่อทั้งบนจอและในข้อความปฏิเสธ
// ===========================================================================
console.log('\n[27] ใบจองต้องเติมชื่อจริงให้รายการที่ติดมากับลิงก์ (ห้ามโชว์เป็น id)');
{
  const sbx = makeSandbox();
  await sbx.win.BookingForm.open({ date: '2026-11-20', items: [{ itemType: 'fixture', itemId: 1, quantity: 2 }] });
  const body = bodyHtmlOf(sbx);
  ok('ใบจองโชว์ชื่อจริงจากคลัง', body.includes('Aladdin Bi-Flex 1'), body.slice(0, 0));
  ok('ใบจองไม่โชว์ "fixture id 1"', !body.includes('fixture id 1'));
  ok('ใบจองไม่โชว์ id แบบย่อ "#1" ด้วย', !/>[^<]*#1[^0-9]/.test(body));

  // ผ่าน itemsFromParam (ลิงก์จริงจากการ์ด: booking.html?book=fixture-1,accessory-3*2)
  const fromLink = sbx.win.BookingForm.itemsFromParam('fixture-1,accessory-3*2');
  ok('ลิงก์ส่งมาได้แค่ชนิด+จำนวน+id (ไม่มีชื่อ) — ฟอร์มต้องไปหาชื่อเอง',
    fromLink.every((it) => !it.itemName), JSON.stringify(fromLink));
  const sbx2 = makeSandbox();
  await sbx2.win.BookingForm.open({ date: '2026-11-20', items: fromLink });
  const body2 = bodyHtmlOf(sbx2);
  ok('ทั้งสองรายการได้ชื่อจริง', body2.includes('Aladdin Bi-Flex 1') && body2.includes('5 m Extension Cable'), body2.slice(0, 0));
  ok('ไม่มี "accessory id 3" โผล่ในใบจอง', !body2.includes('accessory id 3'));

  // ชื่อที่ส่งลงฐานข้อมูลต้องเป็นชื่อจริง (SQL ใช้ชื่อนี้ในข้อความ error)
  sbx2.doc.body.children[0].fire('input', { target: { getAttribute: (k) => ({ 'data-bk': 'job' }[k] ?? null), value: 'กองถ่ายทดสอบ', tagName: 'INPUT' } });
  click(sbx2, 'submit');
  await new Promise((r) => global.setTimeout(r, 5));
  const sent = sbx2.rpcCalls[0]?.args?.p_items || [];
  ok('ส่ง 2 รายการ', sent.length === 2, JSON.stringify(sent));
  ok('item_name รายการแรกเป็นชื่อจริง ไม่ใช่ id', sent[0]?.item_name === 'Aladdin Bi-Flex 1', JSON.stringify(sent[0]));
  ok('item_name รายการที่สองเป็นชื่อจริง ไม่ใช่ id', sent[1]?.item_name === '5 m Extension Cable', JSON.stringify(sent[1]));
  ok('ไม่มี item_name ไหนเป็นรูป "<ชนิด> id <เลข>"', !sent.some((l) => /^(fixture|accessory) id \d+$/.test(String(l.item_name))),
    JSON.stringify(sent.map((l) => l.item_name)));

  // เปิดซ้ำ (กด "จองชุดนี้" หลายชุด) ก็ต้องเติมชื่อให้รายการใหม่ด้วย
  const sbx3 = makeSandbox();
  await sbx3.win.BookingForm.open({ date: '2026-11-20', items: [{ itemType: 'fixture', itemId: 1, quantity: 1 }] });
  await sbx3.win.BookingForm.open({ date: '2026-11-20', items: [{ itemType: 'accessory', itemId: 3, quantity: 1 }] });
  const body3 = bodyHtmlOf(sbx3);
  ok('เปิดซ้ำ: รายการเดิมยังเป็นชื่อจริง', body3.includes('Aladdin Bi-Flex 1'));
  ok('เปิดซ้ำ: รายการที่เพิ่มทีหลังก็ต้องได้ชื่อจริง (คลังโหลดอยู่แล้ว)',
    body3.includes('5 m Extension Cable'), body3.slice(0, 0));
  ok('เปิดซ้ำ: ไม่มี "accessory id 3" โผล่', !body3.includes('accessory id 3'));

  // ของที่ถูกลบออกจากคลังไปแล้ว ต้อง "ไม่เดาชื่อ" — บอกตรง ๆ ว่าเป็น id ตามเดิม
  const sbx4 = makeSandbox();
  await sbx4.win.BookingForm.open({ date: '2026-11-20', items: [{ itemType: 'fixture', itemId: 999, quantity: 1 }] });
  const body4 = bodyHtmlOf(sbx4);
  ok('ของที่หาไม่เจอในคลังยังถูกรายงานเป็น id ตรง ๆ (ไม่เดาชื่อเอง)', body4.includes('fixture id 999'), body4.slice(0, 0));
  ok('และบอกผู้ใช้ว่าถูกนำออกจากใบจองแล้ว', body4.includes('ไม่พบในคลังตอนนี้'));
}

// ---------------------------------------------------------------------------
console.log(`\nผ่าน ${pass} ข้อ`);
if (fails.length) {
  console.log(`\nไม่ผ่าน ${fails.length} ข้อ:`);
  fails.forEach((f) => console.log('  ✗ ' + f));
  process.exit(1);
}
console.log('ชุดตรวจฟอร์มจองผ่านหมด');
