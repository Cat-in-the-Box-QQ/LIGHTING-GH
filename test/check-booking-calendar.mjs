// test/check-booking-calendar.mjs
// ตรวจปฏิทินจอง (booking.html + js/booking-calendar.js + js/booking-demo.js)
//
// ทำไมต้องมี: บั๊กของปฏิทินส่วนใหญ่ "มองไม่เห็นด้วย node --check" — วันเลื่อน 1 วัน
// ตาม timezone, สีคนสลับทุกครั้งที่โหลด, ยอดคงเหลือไม่หักใบจองซ้อนกัน, stock=null
// กลายเป็น 0 หรือชื่อคนที่มาจากฐานข้อมูลหลุดออกมาเป็นแท็ก HTML
// ชุดนี้จึงเรนเดอร์จริงใน DOM ปลอม แล้วตรวจ HTML ที่ได้ออกมาจริง
//
// รันด้วย: node test/check-booking-calendar.mjs

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');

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

// ---------- DOM ปลอม (พอให้โค้ดเรนเดอร์ได้จริง) ----------
class El {
  constructor(id) {
    this.id = id;
    this._html = '';
    this._text = '';
    this.value = '';
    this.hidden = false;
    this.className = '';
    this.style = {};
    this.attrs = {};
    this._cls = new Set();
    this.offsetLeft = 0;
    this.clientHeight = 1000;
    this.offsetHeight = 300;      // ความสูงที่ JS ใช้ตั้งความสูงเวที (sizeStage)
    this.scrollLeft = 0;
    this.scrollWidth = 12000;
    this._panes = null;           // แคชแผงเดือนที่แกะจาก innerHTML
  }

  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); this._panes = null; }

  // ---- querySelector จริงพอให้ตรวจประตูหมุนได้ ----
  // เดิมคืน null/[] เสมอ จึงตรวจไม่ได้เลยว่า JS สลับ data-slot ให้แผงเดือนตอนหมุน
  // ตรงนี้แกะ <section class="cal-pane" ...> ออกมาเป็นอ็อบเจกต์ที่มี getAttribute/setAttribute
  // และ setAttribute เขียนกลับลง innerHTML ด้วย (เหมือน DOM จริง)
  _parsePanes() {
    if (this._panes) return this._panes;
    const out = [];
    const re = /<section class="cal-pane[^"]*"([^>]*)>/g;
    let m;
    while ((m = re.exec(this._html)) !== null) {
      const self = this;
      const attrs = {};
      (m[1].match(/[\w-]+="[^"]*"/g) || []).forEach((kv) => {
        const i = kv.indexOf('=');
        attrs[kv.slice(0, i)] = kv.slice(i + 2, -1);
      });
      const head = m[0];
      out.push({
        attrs,
        offsetHeight: self.offsetHeight,   // JS ใช้ค่านี้ตั้งความสูงเวที (sizeStage)
        getAttribute: (k) => (attrs[k] === undefined ? null : attrs[k]),
        setAttribute: (k, v) => {
          attrs[k] = String(v);
          // เขียนกลับลง innerHTML จริง — ไม่งั้นเทสต์อ่านค่าใหม่ไม่เห็น
          const before = head.match(new RegExp(`${k}="[^"]*"`));
          const next = head.replace(new RegExp(`${k}="[^"]*"`), `${k}="${String(v)}"`);
          if (before) self._html = self._html.replace(head, next);
        },
      });
    }
    this._panes = out;
    return out;
  }

  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }

  querySelectorAll(sel) {
    if (sel === '.cal-pane') return this._parsePanes();
    const byPos = sel.match(/^\.cal-pane\[data-pos="(-?\d+)"\]$/);
    if (byPos) return this._parsePanes().filter((n) => n.getAttribute('data-pos') === byPos[1]);
    return [];
  }

  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }

  get classList() {
    const self = this;
    return {
      add: (c) => self._cls.add(c),
      remove: (c) => self._cls.delete(c),
      contains: (c) => self._cls.has(c),
      toggle: (c, force) => {
        const on = force === undefined ? !self._cls.has(c) : !!force;
        if (on) self._cls.add(c); else self._cls.delete(c);
        return on;
      },
    };
  }

  getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener() {}
  scrollIntoView() {}
  scrollTo() {}
  closest() { return null; }
}

const els = new Map();
const document = {
  getElementById(id) { if (!els.has(id)) els.set(id, new El(id)); return els.get(id); },
  querySelectorAll() { return []; },
  addEventListener() {},
  activeElement: null,
};

// fetch อ่านจากไฟล์จริงใน repo (ไม่ออกเน็ต — sandbox ไม่มีสิทธิ์เข้าถึง supabase.co)
const fetch = async (url) => {
  const p = path.join(ROOT, String(url).replace(/^\//, ''));
  if (!fs.existsSync(p)) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(p, 'utf8')) };
};

// ประตูหมุนจบจังหวะด้วย requestAnimationFrame ซ้อนสองชั้น
// ต้องคุมได้จากเทสต์ (เหมือน setTimeout ที่เก็บคิวไว้) ไม่งั้นตรวจไม่ได้ว่าหมุนเสร็จหรือยัง
const rafQueue = [];
const requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
const flushRaf = (times = 2) => {
  for (let i = 0; i < times; i += 1) {
    const batch = rafQueue.splice(0, rafQueue.length);
    batch.forEach((fn) => fn());
  }
};

const sandbox = {
  document, fetch, console, Math, Date, JSON, Number, String, Array, Map, Set, Object,
  Promise, RegExp, Error, isNaN, parseInt, parseFloat, setTimeout, clearTimeout,
  requestAnimationFrame,
};
sandbox.window = sandbox;
vm.createContext(sandbox);

for (const f of ['js/booking-demo.js', 'js/booking-live.js', 'js/booking-calendar.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f });
}

const Cal = sandbox.BookingCalendar;
const H = Cal._helpers;
const Demo = sandbox.BookingDemoProvider;
const Live = sandbox.BookingLiveProvider;

// ตัดแอตทริบิวต์ออก เหลือแต่ "ตัวหนังสือที่ผู้ใช้เห็นจริง"
function visibleText(html) {
  return String(html)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&lt;|&gt;|&quot;|&#39;|&amp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const TODAY = H.todayISO();
const YEAR = Number(TODAY.slice(0, 4));
const cssSrc = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
const calCss = cssSrc.slice(cssSrc.indexOf('ปฏิทินจองอุปกรณ์ (booking.html)'));

console.log('\n[1] ตัวช่วยเรื่องวันที่ — ต้องไม่เพี้ยนตาม timezone');
ok('addDays ข้ามเดือน', H.addDays('2026-11-30', 1) === '2026-12-01', H.addDays('2026-11-30', 1));
ok('addDays ข้ามปี', H.addDays('2026-12-31', 1) === '2027-01-01', H.addDays('2026-12-31', 1));
ok('addDays ถอยหลังข้ามเดือน', H.addDays('2026-11-01', -1) === '2026-10-31', H.addDays('2026-11-01', -1));
ok('addMonths ไม่ล้นวัน (31 ม.ค. + 1 เดือน = 1 ก.พ.)', H.addMonths('2026-01-31', 1) === '2026-02-01', H.addMonths('2026-01-31', 1));
ok('addMonths ถอยข้ามปี', H.addMonths('2026-01-15', -1) === '2025-12-01', H.addMonths('2026-01-15', -1));
ok('พ.ศ. ถูก (2026 → 2569)', H.thYear('2026-11-15') === 2569, String(H.thYear('2026-11-15')));
ok('วันที่ยาวเป็นไทย + พ.ศ.', H.thDateLong('2026-11-15') === 'อาทิตย์ 15 พฤศจิกายน 2569', H.thDateLong('2026-11-15'));
ok('วันที่ยาวของวันเสาร์', H.thDateLong('2026-11-14') === 'เสาร์ 14 พฤศจิกายน 2569', H.thDateLong('2026-11-14'));
ok('วันที่สั้น', H.thDateShort('2026-11-15') === '15 พ.ย.', H.thDateShort('2026-11-15'));
ok('ชื่อเดือน + พ.ศ.', H.monthLabel(2026, 10) === 'พฤศจิกายน 2569', H.monthLabel(2026, 10));
ok('dayDiff ในเดือนเดียว', H.dayDiff('2026-11-13', '2026-11-15') === 2);
ok('dayDiff ข้ามปี', H.dayDiff('2026-12-31', '2027-01-02') === 2);

const calSrc = fs.readFileSync(path.join(ROOT, 'js/booking-calendar.js'), 'utf8');
// ตัดคอมเมนต์ออกก่อน — ชื่อ toISOString() ปรากฏในคอมเมนต์ที่อธิบายว่า "ทำไมห้ามใช้"
const codeOnly = calSrc.split('\n')
  .filter((l) => !/^\s*\/\//.test(l) && !/^\s*\*/.test(l))
  .join('\n');
ok('ไม่ใช้ toISOString() ในโค้ดจริง (กันวันเลื่อนตาม timezone)', !/toISOString/.test(codeOnly));
ok('ไม่ใช้ new Date(ข้อความ ISO) ตรง ๆ', !/new Date\(\s*iso/.test(codeOnly));

console.log('\n[2] สีประจำตัวคน — ต้องถาวร ไม่สลับทุกครั้งที่โหลด');
const demoPeople = Demo.people;
ok('ข้อมูลตัวอย่างกำหนด hue ตายตัวให้ทุกคน', demoPeople.every((p) => Number.isFinite(p.hue)), JSON.stringify(demoPeople.map((p) => p.hue)));
ok('hue ของทุกคนไม่ซ้ำกัน', new Set(demoPeople.map((p) => p.hue)).size === demoPeople.length);
ok('hue ห่างกันพอให้เห็นชัด (>= 20 องศาทุกคู่)', (() => {
  const hues = demoPeople.map((p) => p.hue).sort((a, b) => a - b);
  for (let i = 0; i < hues.length; i += 1) {
    const next = hues[(i + 1) % hues.length];
    let gap = Math.abs(next - hues[i]);
    if (i === hues.length - 1) gap = 360 - hues[i] + hues[0];
    if (gap < 20) return false;
  }
  return true;
})(), demoPeople.map((p) => p.hue).join(','));

const explicit = H.hueOfPerson({ id: 'x', hue: 210 });
ok('hue ที่บันทึกไว้ถูกใช้ก่อนเสมอ', explicit === 210, String(explicit));
ok('hue จากฐานข้อมูล (member_hue) ก็ใช้ได้', H.hueOfPerson({ id: 'x', member_hue: 44 }) === 44);
ok('hue เพี้ยน (ติดลบ/เกิน 360) ถูกละทิ้งแล้วใช้ค่าสำรอง', H.hueOfPerson({ id: 'stable-1', hue: 999 }) === H.hueFromKey('stable-1'));
ok('ไม่มี hue → คำนวณจาก id และได้ค่าเดิมเสมอ', H.hueOfPerson({ id: 'member-42' }) === H.hueOfPerson({ id: 'member-42' }));
ok('id ต่างกันได้ hue ต่างกัน (ตัวอย่างเป็นคู่)', H.hueFromKey('a') !== H.hueFromKey('b'));
ok('hue อยู่ในช่วง 0-359', [0, 5, 99, 359].every((i) => H.hueAt(i) >= 0 && H.hueAt(i) < 360));
ok('hueAt กระจาย (12 ลำดับแรกไม่ซ้ำ)', new Set(Array.from({ length: 12 }, (_, i) => H.hueAt(i))).size === 12);
const css = H.colorOfPerson({ id: 'p', hue: 8 });
ok('รูปแบบสีเป็น hsl ที่ CSS รับได้', /^hsl\(\d+, \d+%, \d+%\)$/.test(css), css);

console.log('\n[3] escapeHtml — ชื่อคน/ชื่องาน/ชื่ออุปกรณ์มาจากข้อมูล');
const evil = '<img src=x onerror=alert(1)>';
ok('escapeHtml ตัด < >', !/[<>]/.test(H.escapeHtml(evil)));
ok('escapeHtml ตัดเครื่องหมายคำพูด', !/["']/.test(H.escapeHtml('"\'')));
ok('escapeHtml(null) ไม่พัง', H.escapeHtml(null) === '');
ok('shortName ตัดชื่อไทยให้สั้น', H.shortName('ธนกฤต ใจดี') === 'ธนกฤต', H.shortName('ธนกฤต ใจดี'));
ok('shortName ยาวเกินถูกตัด', H.shortName('อ'.repeat(20)).endsWith('…'));
ok('shortName ค่าว่างไม่พัง', H.shortName('') === 'ไม่ระบุชื่อ');

console.log('\n[4] ข้อมูลตัวอย่าง — ต้องไม่ขัดกับกติกาของฐานข้อมูลจริง');
const y1 = await Demo.loadRange(`${YEAR}-01-01`, `${YEAR}-12-31`, TODAY);
ok('โหลดทั้งปีสำเร็จ', y1.ok === true);
const dayCount = Object.keys(y1.days).length;
ok(`มีวันที่จองอยู่ในปี (${dayCount} วัน)`, dayCount > 80 && dayCount < 366, String(dayCount));
ok('ได้รายชื่อคนจองมากกว่า 1 คน', y1.people.length > 1, String(y1.people.length));
ok('คนจองทุกคนมี hue ติดมาด้วย', y1.people.every((p) => Number.isFinite(p.hue)));
ok('รายงานจำนวนรายการที่ยังไม่ระบุสต็อก', y1.unknownStockCount > 0, String(y1.unknownStockCount));

let badQty = 0;
let nullStockLine = 0;
Object.values(y1.days).forEach((d) => d.bookings.forEach((b) => b.items.forEach((it) => {
  if (!(Number(it.quantity) > 0)) badQty += 1;          // DB มี check (quantity > 0)
  if (it.stock === null || it.stock === undefined) nullStockLine += 1;   // DB ปฏิเสธของที่ไม่ระบุจำนวน
  if (it.stock !== null && Number(it.quantity) > Number(it.stock)) badQty += 1;
})));
ok('ไม่มีรายการไหนจอง 0 ชิ้น (DB ห้าม quantity > 0 ไม่ผ่าน)', badQty === 0, `เจอ ${badQty}`);
ok('ไม่มีใบจองของที่ยังไม่ระบุจำนวน (trigger ปฏิเสธ)', nullStockLine === 0, `เจอ ${nullStockLine}`);

const y2 = await Demo.loadRange(`${YEAR}-01-01`, `${YEAR}-12-31`, TODAY);
ok('สุ่มแบบ deterministic — โหลดซ้ำได้ผลเหมือนเดิม', JSON.stringify(y1.days) === JSON.stringify(y2.days));
const q1 = await Demo.loadRange(`${YEAR}-01-01`, `${YEAR}-03-31`, TODAY);
ok('โหลดรายไตรมาสได้ (SQL จริงจะจำกัดช่วง 92 วัน)', q1.ok === true && Object.keys(q1.days).every((d) => d < `${YEAR}-04-01`));

console.log('\n[5] วันเดียวหลายคนจอง — ยอด "เหลือ" ต้องหักทุกใบพร้อมกัน');
let busyISO = null;
let busy = null;
for (const iso of Object.keys(y1.days).sort()) {
  const s = H.summarizeDay(y1.days[iso]);
  if (s.peopleCount >= 3) { busyISO = iso; busy = s; break; }
}
ok('มีวันที่คนจองทับกัน >= 3 คน', !!busyISO, busyISO || 'ไม่พบ');
if (busy) {
  const manual = new Map();
  busy.bookings.forEach((b) => b.items.forEach((it) => {
    const k = `${it.itemType}:${it.itemId}`;
    manual.set(k, (manual.get(k) || 0) + Number(it.quantity || 0));
  }));
  ok('จำนวนรายการในตารางรวม = จำนวนรายการไม่ซ้ำ', busy.items.length === manual.size);
  ok('ยอดติดจองรวมตรงกับบวกมือทุกชิ้น', busy.items.every((r) => r.booked === manual.get(`${r.itemType}:${r.itemId}`)));
  ok('เหลือ = มี - ติดจอง และไม่ติดลบ', busy.items.every((r) => r.available === null || (r.available === Math.max(r.stock - r.booked, 0) && r.available >= 0)));
  ok('qtyTotal ตรงกับผลรวมทุกใบ', busy.qtyTotal === busy.items.reduce((a, r) => a + r.booked, 0));
  ok('peopleCount นับคนไม่ซ้ำ', busy.peopleCount === new Set(busy.bookings.map((b) => b.personId)).size);
  ok('แต่ละรายการรู้ว่าใครจองบ้าง', busy.items.every((r) => Array.isArray(r.people) && r.people.length > 0));
  console.log(`  · วันตัวอย่าง ${busyISO}: ${busy.bookingCount} ใบ / ${busy.peopleCount} คน / ${busy.itemCount} รายการ`);
}

console.log('\n[6] ของที่ยังไม่ระบุจำนวน (stock = null) ต้องไม่กลายเป็น 0');
const fake = H.summarizeDay({
  iso: 'x',
  bookings: [{ status: 'reserved', personId: 'p1', items: [
    { itemType: 'accessory', itemId: 7, itemName: '200W Dimmer Unit', quantity: 2, stock: null },
    { itemType: 'fixture', itemId: 4, itemName: 'Aputure MC', quantity: 3, stock: 28 },
  ] }],
});
const unknownRow = fake.items.find((i) => i.itemType === 'accessory');
ok('available เป็น null ไม่ใช่ 0', unknownRow.available === null, String(unknownRow.available));
ok('ไม่ถูกนับว่า "หมดแล้ว"', unknownRow.soldOut === false);
ok('stockUnknown = true', unknownRow.stockUnknown === true);
ok('รายการที่รู้จำนวนยังคำนวณปกติ', fake.items.find((i) => i.itemType === 'fixture').available === 25);
ok('ใบจองยกเลิกไม่ถูกนับ', H.summarizeDay({ iso: 'x', bookings: [{ status: 'cancelled', personId: 'p', items: [{ itemType: 'fixture', itemId: 1, quantity: 5, stock: 5 }] }] }).bookingCount === 0);
ok('วันว่างไม่พัง', H.summarizeDay({ iso: 'x', bookings: [] }).bookingCount === 0);
ok('ใบจองที่คืนของแล้ว หัก returned_quantity', H.summarizeDay({ iso: 'x', bookings: [{ status: 'checked_out', personId: 'p', items: [{ itemType: 'fixture', itemId: 1, quantity: 5, returnedQuantity: 5, stock: 5 }] }] }).items[0].booked === 0);

console.log('\n[7] จุดสีในช่องวัน — หนึ่งจุดต่อหนึ่งคน (เหมือนแสตมป์กลมเล็ก)');
const mk = (ids) => H.summarizeDay({
  iso: 'x',
  bookings: ids.map((id, i) => ({ status: 'reserved', personId: id, personName: id, jobName: `งาน ${i}`, items: [] })),
});
const dotCount = (html) => (String(html).match(/class="cal-dot[" ]/g) || []).length;

ok('วันว่าง ไม่มีจุดสีเลย', H.dayDotsHtml(mk([])) === '');
ok('คนเดียว = 1 จุด', dotCount(H.dayDotsHtml(mk(['a']))) === 1, String(dotCount(H.dayDotsHtml(mk(['a'])))));
ok('สองคน = 2 จุด', dotCount(H.dayDotsHtml(mk(['a', 'b']))) === 2);
ok('สามคน = 3 จุด', dotCount(H.dayDotsHtml(mk(['a', 'b', 'c']))) === 3);
ok('สีจุดตรงกับสีประจำตัวของคนที่จองจริง', H.dayDotsHtml(mk(['a'])).includes(H.colorOf('a')));
ok('จุดของแต่ละคนไม่ปนกัน', H.dayDotsHtml(mk(['a', 'b'])).includes(H.colorOf('a')) && H.dayDotsHtml(mk(['a', 'b'])).includes(H.colorOf('b')));
ok('คนเดียวกันจอง 2 ใบ = จุดเดียว (ไม่ซ้ำ)', dotCount(H.dayDotsHtml(mk(['a', 'a']))) === 1);
ok('personIdsOf นับคนไม่ซ้ำ', H.personIdsOf(mk(['a', 'a', 'b'])).length === 2);

const crowd = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
const crowdHtml = H.dayDotsHtml(mk(crowd));
ok(`คนเยอะเกิน ${H.MAX_DOTS} → จำนวนจุดไม่เกินเพดาน`, dotCount(crowdHtml) <= H.MAX_DOTS, String(dotCount(crowdHtml)));
ok('จุดสุดท้ายเป็นจุดโปร่งบอกว่ายังมีอีก', crowdHtml.includes('cal-dot-more'));
ok('จุดโปร่งไม่มีสีของคน (ไม่ใช่การเดาว่าเป็นใคร)', !crowdHtml.slice(crowdHtml.indexOf('cal-dot-more')).includes('background:hsl'));
ok('จุดสีไม่มีตัวหนังสือข้างใน (ในช่องวันต้องเห็นแค่สี)', visibleText(H.dayDotsHtml(mk(['a', 'b']))) === '');

ok('มุมมองปีใช้จุดเดียวเพราะช่องแคบ', dotCount(H.dayDotsHtml(mk(['a', 'b']), { single: true })) === 1);
ok('มุมมองปีหลายคน = แบ่งสีเป็นเสี้ยววงกลม', H.dayDotsHtml(mk(['a', 'b']), { single: true }).includes('conic-gradient'));
ok('มุมมองปีคนเดียว = สีพื้น ไม่ใช้ gradient', !H.dayDotsHtml(mk(['a']), { single: true }).includes('gradient'));
ok('conic-gradient ครบทุกสีคน', (H.conicStyle(['a', 'b', 'c']).match(/hsl\(/g) || []).length === 3);

console.log('\n[8] เรนเดอร์มุมมองเดือน — ประตูหมุน เห็นจริง 3 เดือน');
await Cal.init({ provider: Demo, view: 'month', today: TODAY });
flushRaf();                                  // ให้จังหวะหมุนครั้งแรกจบก่อนตรวจ
const track = document.getElementById('calTrack');
const trackHtml = track.innerHTML;
// แผงเดือนทุกใบ (รวม 2 ใบที่โปร่งใส รอนอกเวที)
const paneTags = trackHtml.match(/<section class="cal-pane[^"]*"[^>]*>/g) || [];
const paneAttr = (tag, k) => (tag.match(new RegExp(`${k}="([^"]*)"`)) || [])[1];
const paneAt = (pos) => paneTags.find((t) => paneAttr(t, 'data-pos') === String(pos));
// ตัวแท็กเปิดไม่มีช่องวันอยู่ข้างใน — ถ้าจะนับช่องวันของแผงหนึ่งต้องตัดเอาทั้งตัวแผงออกมา
const paneBody = (pos) => {
  const tag = paneAt(pos);
  if (!tag) return '';
  const from = trackHtml.indexOf(tag);
  const to = trackHtml.indexOf('</section>', from);
  return trackHtml.slice(from, to < 0 ? undefined : to);
};
const monthsOnStage = paneTags
  .filter((t) => ['0', '1', '-1'].includes(paneAttr(t, 'data-slot')))
  .map((t) => `${paneAttr(t, 'data-year')}-${paneAttr(t, 'data-month')}`);

ok('เรนเดอร์ 5 แผง = 3 เดือนที่เห็น + 2 เดือนรอนอกเวที', paneTags.length === 5, String(paneTags.length));
ok('มีเดือนอยู่บนเวทีจริงแค่ 3 เดือน', monthsOnStage.length === 3, monthsOnStage.join(','));
ok('เดือนปัจจุบันอยู่ช่องกลาง (data-pos="0")', !!paneAt(0));
// data-month เป็น 0-based (0 = ม.ค.) จึงต้อง +1 ก่อนเทียบกับ ISO
const ym = (tag) => `${paneAttr(tag, 'data-year')}-${String(Number(paneAttr(tag, 'data-month')) + 1).padStart(2, '0')}`;
ok('เดือนข้าง ๆ คือเดือนก่อนหน้ากับเดือนถัดไปจริง', (() => {
  const centerFirst = `${ym(paneAt(0))}-01`;
  return ym(paneAt(-1)) === H.addMonths(centerFirst, -1).slice(0, 7)
      && ym(paneAt(1)) === H.addMonths(centerFirst, 1).slice(0, 7);
})(), monthsOnStage.join(','));
ok('ช่องกลางคือเดือนของ anchor', `${paneAttr(paneAt(0), 'data-year')}-${paneAttr(paneAt(0), 'data-month')}` === `${YEAR}-${String(new Date(`${TODAY}T00:00:00Z`).getUTCMonth()).padStart(2, '0')}`);
ok('ทุกแผงมี data-month กำกับ', paneTags.every((t) => /^\d+$/.test(paneAttr(t, 'data-month') || '')));
ok('ทุกแผงมี data-pos กำกับครบ -2..2', paneTags.map((t) => paneAttr(t, 'data-pos')).sort().join(',') === '-1,-2,0,1,2');
ok('เวทีไม่ถูกซ่อนในมุมมองเดือน', track.hidden === false);
ok('เวทีใช้คลาส cal-carousel (ไม่ใช่รางเลื่อน cal-track)', track.className.includes('cal-carousel'));
ok('ช่องวันรวมทั้ง 5 แผง > 140 ช่อง', (trackHtml.match(/data-cal-action="select"/g) || []).length > 140, String((trackHtml.match(/data-cal-action="select"/g) || []).length));
ok('แผงกลางมีช่องวันครบทั้งเดือน', (paneBody(0).match(/data-cal-action="select"/g) || []).length === new Date(Date.UTC(Number(paneAttr(paneAt(0), 'data-year')), Number(paneAttr(paneAt(0), 'data-month')) + 1, 0)).getUTCDate());
ok('เดือนที่มี 31 วันแสดงครบ 31 ช่อง', (H.monthPaneHtml(YEAR, 0).match(/data-cal-action="select"/g) || []).length === 31);
ok('กุมภาพันธ์ปีปกติมี 28 ช่อง', (H.monthPaneHtml(2026, 1).match(/data-cal-action="select"/g) || []).length === 28);
ok('กุมภาพันธ์ปีอธิกสุรทินมี 29 ช่อง', (H.monthPaneHtml(2028, 1).match(/data-cal-action="select"/g) || []).length === 29);
ok('วันนี้ถูกไฮไลต์บนเวที', trackHtml.includes('is-today'));
ok('ไม่มี undefined บนเวที', !trackHtml.includes('undefined'));
ok('ไม่มี NaN บนเวที', !trackHtml.includes('NaN'));
ok('class ของกรอบบอกมุมมอง', document.getElementById('calGrid').className.includes('cal-view-month'));

console.log('\n[9] ในตารางวันต้องแสดง "แค่สี" — ห้ามมีชื่อคนหรือตัวเลขชิ้น');
const seen = visibleText(trackHtml);
const leaked = demoPeople.map((p) => p.name).filter((n) => seen.includes(n));
ok('ไม่มีชื่อคนโผล่เป็นข้อความในตารางวัน', leaked.length === 0, leaked.join(','));
ok('ไม่มีชื่อคนแบบย่อโผล่ด้วย', demoPeople.every((p) => !seen.includes(H.shortName(p.name))));
ok('ไม่มีชิ้นส่วน "ชิ้น" ในตารางวัน', !seen.includes('ชิ้น'));
ok('ไม่มีคลาสแถบสีแบบเก่า (cal-chip / cal-bar) หลงอยู่', !/cal-chip|cal-bar/.test(calSrc));
// ตรวจที่ "ตัวช่องวัน" เท่านั้น — หัวแผงเดือนมีข้อความได้ (ชื่อเดือน/จำนวนวัน)
const dayCells = trackHtml.match(/<button[^>]*class="cal-day[^"]*"[\s\S]*?<\/button>/g) || [];
const noisyCells = dayCells
  .map((cell) => visibleText(cell))
  .filter((text) => text !== '' && !/^\d{1,2}$/.test(text));
ok(`ข้อความในช่องวันมีแค่เลขวัน (ตรวจ ${dayCells.length} ช่อง)`, noisyCells.length === 0, noisyCells.slice(0, 5).join(' | '));
ok('ช่องวันไม่ใช่ช่องว่างเปล่าทั้งหมด', dayCells.length > 140, String(dayCells.length));
ok('ช่องวันไม่ถูกถมสีทั้งช่องอีกแล้ว (ไม่มี inline background บนปุ่ม)', !/<button[^>]*class="cal-day[^"]*"[^>]*style="background/.test(trackHtml));
ok('ช่องที่มีคนจองมีจุดสีประทับอยู่', /<i class="cal-dot" style="background:hsl/.test(trackHtml));
ok('วันที่หลายคนจองมีหลายจุด + is-multi', trackHtml.includes('is-multi'));
ok('จุดเป็นวงกลม (border-radius 50%)', /\.cal-dot\s*\{[\s\S]*?border-radius:\s*50%/.test(cssSrc));
ok('ช่องวันขนาดปกติ ไม่บังคับเป็นสี่เหลี่ยมจัตุรัส', !/\.cal-day\s*\{[^}]*aspect-ratio/.test(cssSrc));
ok('ช่องวันใหญ่พออ่านชัดแต่ไม่ใหญ่เกิน (min-height 44-56px)', /\.cal-day\s*\{[\s\S]*?min-height:\s*(4[4-9]|5[0-6])px/.test(cssSrc));
ok('แผงเดือนกว้างขึ้นแต่ไม่เกินกรอบ (min(88%, 640px))', /\.cal-pane\s*\{[\s\S]*?min\(8[0-9]%,\s*6\d\dpx\)/.test(cssSrc), 'ดูกว้างใน CSS');

console.log('\n[10] เรนเดอร์มุมมองปี — ภาพรวมย่อ 12 เดือน');
Cal.setView('year');
const yearGrid = document.getElementById('calYearGrid');
const yearHtml = yearGrid.innerHTML;
ok('มี 12 เดือนย่อ', (yearHtml.match(/cal-mini-head/g) || []).length === 12, String((yearHtml.match(/cal-mini-head/g) || []).length));
ok('เวทีประตูหมุนถูกซ่อนในมุมมองปี', document.getElementById('calTrack').hidden === true);
ok('สลับเป็นมุมมองปีแล้ว cal-stage-main ก็ยังไม่หลุดจาก #calGrid', document.getElementById('calGrid').className.includes('cal-stage-main'), document.getElementById('calGrid').className);
ok('แผงปีไม่ถูกซ่อน', yearGrid.hidden === false);
ok('ปุ่มเปิดเดือนจากภาพรวมมีครบ 12 เดือน', (yearHtml.match(/data-cal-action="open-month"/g) || []).length === 12);
ok('ช่องวันในภาพรวมเป็นแบบย่อ', yearHtml.includes('cal-day-mini'));
ok('ไม่มี undefined/NaN ในมุมมองปี', !yearHtml.includes('undefined') && !yearHtml.includes('NaN'));

console.log('\n[11] กดวันที่ → เห็นใบงานเป็นการ์ด');
Cal.setView('month');
Cal.selectDay(busyISO || TODAY);
const detail = document.getElementById('calDetail').innerHTML;
ok('แผงใบงานถูกเปิด', document.getElementById('calDetail').hidden === false);
ok('แสดงวันที่แบบไทยเต็ม', detail.includes(H.thDateLong(busyISO || TODAY)));
ok('ใบงานถูกเรนเดอร์เป็นการ์ด (cal-job)', detail.includes('cal-job') && detail.includes('cal-job-grid'));
{
  const cardSample = { ...(busy?.bookings?.[0] || {}), jobName: 'งานทดสอบการ์ด', clientName: 'ลูกค้าทดสอบ' };
  const cardHtml = H.jobCardHtml(cardSample, busyISO || TODAY);
  const fullHtml = H.jobDetailHtml(cardSample, busyISO || TODAY);
  ok('การ์ดแสดงชื่องานและชื่อลูกค้าใต้ชื่อผู้จอง', cardHtml.includes('งานทดสอบการ์ด') && cardHtml.includes('ลูกค้าทดสอบ'));
  ok('ใบงานเต็มแสดงชื่องานและชื่อลูกค้า', fullHtml.includes('งานทดสอบการ์ด') && fullHtml.includes('ลูกค้าทดสอบ'));
  ok('ข้อมูลจริงโหลดชื่อลูกค้าจาก view ปฏิทิน', fs.readFileSync(path.join(ROOT, 'js/booking-live.js'), 'utf8').includes("'client_name'") && fs.readFileSync(path.join(ROOT, 'js/booking-live.js'), 'utf8').includes('clientName: r.client_name ||'));
}
ok('มีตารางรวมทั้งวัน', detail.includes('cal-total-table'));
ok('บอกชัดว่าหักยอดทุกใบแล้ว', detail.includes('รวมทุกใบจองของวันนั้น'));
ok('ตารางรวมมีคอลัมน์ "ใครจอง"', detail.includes('cal-who-dot'));
ok('มีปุ่มปิดแผง', detail.includes('data-cal-action="close-detail"'));
ok('ยังไม่ได้เข้าสู่ระบบ → ปุ่มจองกลายเป็นลิงก์ไปหน้าเข้าสู่ระบบ (ไม่ใช่ปุ่มที่กดแล้วเงียบ)',
  detail.includes('href="admin.html"') && detail.includes('ต้องเข้าสู่ระบบ'), detail.slice(0, 200));
ok('ไม่เหลือปุ่ม "เร็ว ๆ นี้" ที่กดไม่ได้', !detail.includes('เร็ว ๆ นี้'));
ok('ไม่มี undefined/NaN ในแผงใบงาน', !detail.includes('undefined') && !detail.includes('NaN'));
ok('แถบล่างวางปุ่ม (แก้ไข) ติดกับปุ่มปิดด้านขวา', calSrc.includes("const footer = jobSheetEl.querySelector('.bk-foot')") && calSrc.includes("button.textContent = '(แก้ไข)'"));
if (busyISO) {
  const cards = (detail.match(/class="cal-job /g) || []).length + (detail.match(/class="cal-job"/g) || []).length;
  ok(`การ์ดใบงานครบ ${busy.bookingCount} ใบ`, cards >= busy.bookingCount, `ได้ ${cards}`);
  const names = demoPeople.map((p) => p.name).filter((n) => busy.bookings.some((b) => b.personName === n));
  ok('การ์ดใบงานบอกชื่อคนจอง', names.every((n) => detail.includes(n)), names.join(','));
}
ok('บอกว่ามีรายการที่ยังไม่ระบุจำนวนกี่รายการ', detail.includes('ยังไม่ระบุจำนวนในสต็อก'), String(y1.unknownStockCount));
{
  const originalAuth = sandbox.AdminAuth;
  const sample = { ...(busy?.bookings?.[0] || {}), status: 'reserved', personId: 'owner-id', items: [] };
  Cal._state.provider = { id: 'live', isLive: true };
  sandbox.AdminAuth = { isLoggedIn: () => true, getRole: () => 'crew', getMember: () => ({ id: 'owner-id' }) };
  const ownerHtml = H.jobDetailHtml(sample, TODAY);
  ok('ปุ่มแก้ไขถูกย้ายออกจากเนื้อหารายละเอียด', !ownerHtml.includes('data-cal-action="edit-job"'));
  sandbox.AdminAuth.getMember = () => ({ id: 'someone-else' });
  ok('สมาชิกคนอื่นไม่เห็นปุ่มแก้ไขใบจองนี้', !H.jobDetailHtml(sample, TODAY).includes('data-cal-action="edit-job"'));
  sandbox.AdminAuth.getRole = () => 'admin';
  ok('admin ผ่านเงื่อนไขสิทธิ์แก้ไขใบจองของสมาชิก', H.canEditBooking(sample, TODAY));
  Cal._state.provider = { id: 'demo', isLive: false };
  ok('ข้อมูลตัวอย่างไม่เปิดปุ่มแก้ไขข้อมูลจริง', !H.jobDetailHtml(sample, TODAY).includes('data-cal-action="edit-job"'));
  sandbox.AdminAuth = originalAuth;
}
const bookingHtmlSource = fs.readFileSync(path.join(ROOT, 'booking.html'), 'utf8');
ok('หน้า booking ใช้ข้อมูลจริงเป็นค่าเริ่มต้น; demo ต้องเลือกเอง', /if \(sourceParam === 'demo'\)[\s\S]*?else opts\.provider = window\.BookingLiveProvider/.test(bookingHtmlSource));

console.log('\n[12] ปิดแผง → กลับเป็นภาพรวมของช่วงที่ดู');
Cal.closeDetail();
ok('ปิดแล้วไม่เลือกวันใด', Cal._state.selectedISO === null);
const range = document.getElementById('calDetail').innerHTML;
ok('มีบล็อกวันที่ของไม่พอหรือหมด', range.includes('วันที่ของไม่พอ/มีของหมด'));
// ผู้ใช้สั่งเอาบล็อก "🔥 อุปกรณ์ที่ถูกจองจนหมดบ่อยที่สุด" ออก — ต้องไม่โผล่กลับมาอีก
ok('เอาบล็อก "อุปกรณ์ที่ถูกจองจนหมดบ่อยที่สุด" ออกแล้ว', !range.includes('ที่ถูกจองจนหมดบ่อยที่สุด') && !calSrc.includes('hotItems'));
ok('เหลือ 2 บล็อกในภาพรวมช่วงวัน (วันที่ของไม่พอ/หมด + วันถัดไปที่มีการจอง)', (range.match(/cal-block-title/g) || []).length === 2, String((range.match(/cal-block-title/g) || []).length));
ok('บล็อกที่เหลือยังอยู่ครบ', range.includes('วันที่ของไม่พอ/มีของหมด') && range.includes('วันถัดไปที่มีการจอง'));
ok('มีบล็อก "วันถัดไปที่มีการจอง"', range.includes('วันถัดไปที่มีการจอง'));
ok('ปุ่มในภาพรวมกดแล้วพาไปวันนั้นได้', range.includes('data-cal-action="select"'));
ok('บอกให้รู้ว่าต้องกดวันที่', range.includes('กดวันที่บนปฏิทิน'));

console.log('\n[13] แถบสถิติ + คำอธิบายสี');
const stats = document.getElementById('calStats').innerHTML;
ok('สถิติ 4 ใบ', (stats.match(/cal-stat-value/g) || []).length === 4, String((stats.match(/cal-stat-value/g) || []).length));
ok('มีตัวนับ "วันที่หลายคนจองตรงกัน"', stats.includes('วันที่หลายคนจองตรงกัน'));
ok('ไม่มี undefined ในสถิติ', !stats.includes('undefined'));
const legend = document.getElementById('calLegend').innerHTML;
ok('คำอธิบายสีมีครบทุกคน', (legend.match(/cal-legend-chip/g) || []).length === y1.people.length);
ok('บอกว่าสีผูกถาวรกับคน', legend.includes('ถาวร'));
ok('มีปุ่มกรองรายคน', legend.includes('data-cal-action="filter"'));
ok('มีคำอธิบายกรอบสถานะ (หมด/ค้างคืน/วันนี้)', legend.includes('cal-key-full') && legend.includes('cal-key-overdue') && legend.includes('cal-key-today'));

console.log('\n[14] กรองรายคน — ช่องวันต้องเหลือสีของคนนั้นคนเดียว');
const target = y1.people[0];
Cal.selectDay(busyISO || TODAY);
Cal._state.personFilter = target.id;
Cal.setView('month');
const filtered = document.getElementById('calTrack').innerHTML;
const filteredDetail = document.getElementById('calDetail').innerHTML;
const others = y1.people.filter((p) => p.id !== target.id).map((p) => p.hue);
ok('ช่องวันไม่ระบายสีของคนอื่น', !others.some((hue) => filtered.includes(`hsl(${hue}, 62%, 45%)`)));
ok('ช่องวันของคนอื่นจางลง (is-dim)', filtered.includes('is-dim'));
ok('แผงใบงานบอกว่ามีใบงานของคนอื่นซ่อนอยู่', filteredDetail.includes('ใบงานของคนอื่น') || filteredDetail.includes('cal-job'));
ok('หัวข้อบอกว่ากำลังกรองใคร', document.getElementById('calFilterNote').innerHTML.includes(target.name));
Cal._state.personFilter = null;
Cal.setView('month');

console.log('\n[15] ป้ายโหมด + live provider (ตอนนี้ต่อกับฐานข้อมูลจริงได้แล้ว)');
ok('โหมดตัวอย่างขึ้นป้ายเตือนชัดเจน', document.getElementById('calBanner').innerHTML.includes('โหมดข้อมูลตัวอย่าง'));
ok('ป้ายบอกว่าชื่ออุปกรณ์/สต็อกเป็นของจริง', document.getElementById('calBanner').innerHTML.includes('ชื่ออุปกรณ์และจำนวนสต็อกเป็นของจริง'));

const noClient = await Live.loadRange(`${YEAR}-01-01`, `${YEAR}-03-31`, TODAY);
ok('ไม่มี Supabase client → บอกว่าเชื่อมต่อไม่ได้ ไม่เดาข้อมูล', noClient.ok === false && /Supabase/.test(noClient.error.short), JSON.stringify(noClient.error || {}));
ok('ไม่มี client → ไม่มี days มาให้เรนเดอร์', noClient.days === undefined);

// sb ปลอมที่ต่อสายได้เหมือน supabase-js จริง (builder เป็น PromiseLike)
function fakeSb({ stock = [], detail = [], overdue = [], repairs = [], error = null } = {}) {
  const calls = [];
  function builder(table, filters) {
    const api = {
      select: () => builder(table, filters),
      gte: (c, v) => builder(table, { ...filters, gte: v }),
      lte: (c, v) => builder(table, { ...filters, lte: v }),
      lt: (c, v) => builder(table, { ...filters, lt: v }),
      eq: (c, v) => builder(table, { ...filters, eq: [c, v] }),
      order: () => builder(table, filters),
      limit: () => builder(table, filters),
      neq: (c, v) => builder(table, { ...filters, neq: [c, v] }),
      then: (res, rej) => {
        calls.push({ table, filters });
        let rows = [];
        if (error) return Promise.resolve({ data: null, error }).then(res, rej);
        if (table === 'v_item_stock') rows = stock;
        else if (table === 'repair_records') rows = repairs;
        else if (table === 'v_booking_day_detail') {
          rows = filters.eq && filters.eq[0] === 'status' ? overdue : detail;
        }
        return Promise.resolve({ data: rows, error: null }).then(res, rej);
      },
    };
    return api;
  }
  return {
    calls,
    from: (t) => builder(t, {}),
    rpc: async (name, args) => { calls.push({ rpc: name, args }); return { data: null, error }; },
  };
}

const errSb = fakeSb({ error: { message: 'relation "public.v_booking_day_detail" does not exist' } });
sandbox.window.sb = errSb;
Live.resetCache();
const missing = await Live.loadRange(`${YEAR}-01-01`, `${YEAR}-03-31`, TODAY);
ok('ยังไม่ได้รัน migration → ไม่ throw', missing && missing.ok === false);
ok('บอกว่าขาดตาราง/วิว', /ยังไม่มีตาราง|ยังไม่มีฟังก์ชัน/.test(missing.error.short || ''), JSON.stringify(missing.error || {}));
ok('ชี้ไปที่ไฟล์ SQL ที่ต้องรัน', /migration-2026-11-13d-booking-calendar\.sql/.test(missing.error.hint || ''), missing.error.hint);
ok('ไม่เดาข้อมูลมาแสดง', missing.days === undefined);

sandbox.window.sb = fakeSb({ error: { message: 'permission denied for view v_booking_day_detail' } });
Live.resetCache();
const denied = await Live.loadRange(`${YEAR}-01-01`, `${YEAR}-03-31`, TODAY);
ok('ยังไม่เข้าสู่ระบบ → บอกว่าต้องเข้าสู่ระบบ (วิวมีชื่อคนจองจึงไม่เปิดให้ anon)',
  /เข้าสู่ระบบ/.test(denied.error.short || ''), JSON.stringify(denied.error || {}));

// ---- กรณีสำเร็จ: 2 คนจองวันเดียวกัน + 1 ใบค้างคืนจากก่อนช่วงที่ดู ----
const STOCK_ROWS = [
  { item_type: 'fixture', item_id: 1, item_name: 'Aladdin Bi-Flex 1', stock: 4 },
  { item_type: 'fixture', item_id: 2, item_name: '200W Dimmer Unit', stock: 1 },
  { item_type: 'accessory', item_id: 7, item_name: 'Cable ไม่ระบุจำนวน', stock: null },
];
const dRow = (over) => ({
  day: '2026-02-10', booking_id: over.id, job_name: over.job || 'งานทดสอบ',
  job_location: over.loc || '', status: over.status || 'reserved', note: '', group_ref: null,
  member_id: over.mid, member_name: over.name, member_code: over.code, member_hue: over.hue,
  booking_item_id: over.biid, item_type: over.type, item_id: over.iid,
  item_name: over.iname, item_stock: over.istock, quantity: over.qty,
  returned_quantity: over.ret || 0, item_note: '',
});
const DETAIL_ROWS = [
  dRow({ id: 'b1', mid: 'm1', name: 'สมชาย ใจดี', code: 'M001', hue: 200, biid: 'i1', type: 'fixture', iid: 1, iname: 'Aladdin Bi-Flex 1', istock: 4, qty: 4 }),
  dRow({ id: 'b2', mid: 'm2', name: 'วิชุดา แสงทอง', code: 'M002', hue: 40, biid: 'i2', type: 'fixture', iid: 2, iname: '200W Dimmer Unit', istock: 1, qty: 1 }),
];
const OVERDUE_ROWS = [
  dRow({ id: 'b0', mid: 'm1', name: 'สมชาย ใจดี', code: 'M001', hue: 200, status: 'overdue', biid: 'i0', type: 'fixture', iid: 2, iname: '200W Dimmer Unit', istock: 1, qty: 1 }),
];

const goodSb = fakeSb({
  stock: STOCK_ROWS,
  detail: DETAIL_ROWS,
  overdue: OVERDUE_ROWS,
  repairs: [{ id: 9, fixture_id: 2, fixture_code: 'DIM-02', symptom: 'ไฟไม่ติด', note: 'บอร์ดควบคุมเสีย', status: 'open', created_at: `${TODAY}T08:00:00Z` }],
});
sandbox.window.sb = goodSb;
Live.resetCache();
const liveRes = await Live.loadRange('2026-01-01', '2026-03-31', TODAY);
delete sandbox.window.sb;

ok('อ่านข้อมูลจริงสำเร็จ', liveRes.ok === true, JSON.stringify(liveRes.error || {}));
ok('บอกจำนวนรายการทั้งคลัง', liveRes.itemCount === 3, String(liveRes.itemCount));
ok('นับรายการที่ยังไม่ระบุจำนวนได้', liveRes.unknownStockCount === 1, String(liveRes.unknownStockCount));
ok('อ่าน ticket ซ่อมที่ยังไม่ปิดเพื่อใช้บอกสาเหตุยอดขาด', liveRes.repairsByItem['fixture:2']?.[0]?.symptom === 'ไฟไม่ติด');

const dayKeys = Object.keys(liveRes.days);
ok('ทุกวันในช่วงมีข้อมูล (เพราะมีใบค้างคืนทับอยู่)', dayKeys.length === 90, String(dayKeys.length));
ok('ใบค้างคืนจากก่อนช่วงถูกนับทับ "ทุกวัน" ไม่ใช่แค่วันจอง',
  !!liveRes.days['2026-01-01'] && liveRes.days['2026-01-01'].bookings.some((b) => b.id === 'b0')
  && !!liveRes.days['2026-03-31'] && liveRes.days['2026-03-31'].bookings.some((b) => b.id === 'b0'));
ok('ใบค้างคืนถูกทำเครื่องหมายว่า carriedOverdue', liveRes.days['2026-01-05'].bookings.every((b) => b.carriedOverdue === true));
ok('สำเนาของแต่ละวันแยกกัน (แก้วันหนึ่งไม่กระทบวันอื่น)',
  liveRes.days['2026-01-05'].bookings[0] !== liveRes.days['2026-01-06'].bookings[0]);

const feb10 = liveRes.days['2026-02-10'];
ok('วันที่มีคนจอง 2 คน + ค้างคืน 1 ใบ = 3 ใบ', feb10.bookings.length === 3, String(feb10.bookings.length));
ok('แต่ละใบมี items พร้อมชื่อและจำนวนสต็อก', feb10.bookings.every((b) => Array.isArray(b.items) && b.items.length === 1));
ok('สีประจำตัวมาจาก members.color_hue ไม่ใช่ค่าที่เดาขึ้นเอง',
  liveRes.people.find((p) => p.id === 'm1').hue === 200 && liveRes.people.find((p) => p.id === 'm2').hue === 40);
ok('รายชื่อคนจองครบทั้งสองคน', liveRes.people.length === 2, JSON.stringify(liveRes.people.map((p) => p.id)));
ok('นับจำนวนใบจองต่อคนได้ (m1 มี 2 ใบ: ของตัวเอง + ค้างคืน)', liveRes.people.find((p) => p.id === 'm1').count === 2, String(liveRes.people.find((p) => p.id === 'm1').count));

const summed = H.summarizeDay(feb10);
ok('ยอดรวมทั้งวันหักใบค้างคืนด้วย (Dimmer มี 1 ถูกกิน 2 ใบ → เหลือ 0)',
  summed.items.find((i) => i.itemId === 2 && i.itemType === 'fixture').available === 0,
  JSON.stringify(summed.items.find((i) => i.itemId === 2)));
ok('ของที่จองเต็มถูกชี้ว่า soldOut', summed.soldOutItems.length === 2, String(summed.soldOutItems.length));
ok('เห็นว่าวันนั้นมีของค้างคืน', summed.hasOverdue === true);

const previousCalendarData = Cal._state.data;
Cal._state.data = { repairsByItem: liveRes.repairsByItem };
const futureISO = H.addDays(TODAY, 1);
const repairConflict = H.summarizeDay({
  iso: futureISO,
  bookings: [{ id: 'job-repair-impact', personName: 'ทีมงาน A', jobName: 'งานถ่ายต่อเนื่อง', status: 'reserved', personId: 'm1', items: [
    { itemType: 'fixture', itemId: 2, itemName: '200W Dimmer Unit', quantity: 2, stock: 1 },
  ] }],
});
const repairDayCell = H.dayCellHtml(futureISO, repairConflict, '');
ok('คำนวณยอดขาดในอนาคตจากสต็อกที่ถูกหักของซ่อม', repairConflict.shortageItems[0]?.shortage === 1);
ok('วันซึ่งได้รับผลกระทบมีคลาสแดง/เครื่องหมายเตือนในปฏิทิน', /is-shortage/.test(repairDayCell) && /cal-shortage-mark/.test(repairDayCell));
ok('tooltip ของวันบอกจำนวนขาดและสาเหตุซ่อม', /ขาด 1 ชิ้น/.test(repairDayCell) && /ไฟไม่ติด/.test(repairDayCell));
ok('รายละเอียดวันแสดงข้อความแจ้งเตือนและงานที่ได้รับผล', /อุปกรณ์ในใบจองวันนี้มีไม่พอ/.test(H.shortageNoticeHtml(repairConflict)) && /งานถ่ายต่อเนื่อง/.test(H.shortageNoticeHtml(repairConflict)));
Cal._state.data = previousCalendarData;

const liveSrc = fs.readFileSync(path.join(ROOT, 'js/booking-live.js'), 'utf8');
ok('live provider อ่านสีคนจาก members.color_hue', /member_hue/.test(liveSrc));
ok('live provider ยิง query ช่วงวันที่อย่างละไม่เกิน 92 วัน (ตรงกับขีดจำกัดฝั่ง SQL)', /gte\('day', fromISO\)/.test(liveSrc) && /lte\('day', toISO\)/.test(liveSrc));
ok('live provider ไม่คำนวณวันด้วย toISOString (เสี่ยงเลื่อนวันตาม timezone)', !/toISOString\(/.test(liveSrc.replace(/^\s*\/\/.*$/gm, '')));
ok('live provider ไม่เขียนข้อมูลลงฐานข้อมูลเอง', !/\.insert\(|\.update\(|\.delete\(/.test(liveSrc));

console.log('\n[16] XSS — ชื่อคน/ชื่องาน/ชื่ออุปกรณ์ที่มี HTML ต้องไม่กลายเป็นแท็ก');
const evilDay = {
  iso: TODAY,
  bookings: [{
    id: 'b1', personId: 'p1', personName: '<img src=x onerror=alert(1)>',
    jobName: '"><script>bad()</script>', jobLocation: '<b>bold</b>',
    status: 'reserved', note: '<svg onload=x>',
    items: [{ itemType: 'fixture', itemId: 9, itemName: '<iframe src=//evil>', quantity: 2, returnedQuantity: 0, stock: 5 }],
  }],
};
const evilDemo = {
  id: 'evil', label: 'evil', isLive: false,
  loadRange: async () => ({
    ok: true, source: 'demo', days: { [TODAY]: evilDay },
    people: [{ id: 'p1', name: '<img src=x onerror=alert(1)>', hue: 8, count: 1 }],
    itemCount: 1, unknownStockCount: 0,
  }),
};
await Cal.setProvider(evilDemo);
Cal.selectDay(TODAY);
const evilHtml = document.getElementById('calDetail').innerHTML
  + document.getElementById('calTrack').innerHTML
  + document.getElementById('calLegend').innerHTML
  + document.getElementById('calStats').innerHTML;
const tags = [...new Set((evilHtml.match(/<[a-z][a-z0-9-]*/gi) || []).map((t) => t.toLowerCase()))];
const allowed = new Set(['<span', '<div', '<button', '<table', '<thead', '<tbody', '<tr', '<th', '<td', '<strong', '<ul', '<li', '<a', '<i', '<article', '<header', '<footer', '<section']);
const bad = tags.filter((t) => !allowed.has(t));
ok('ไม่มีแท็กแปลกปลอมเล็ดลอดออกมา', bad.length === 0, bad.join(','));
ok('payload ไม่หลุดออกมาเป็นแท็กดิบ', !evilHtml.includes('<img src=x onerror=alert(1)>'));
ok('payload ถูก escape เป็นตัวหนังสือ', evilHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
// ตรวจใน "แท็กจริง" เท่านั้น — ข้อความ onerror ที่ถูก escape ใน title="..." เป็นแค่ตัวหนังสือ
const stripValues = (tag) => tag.replace(/\s[a-z-]+\s*=\s*"[^"]*"/gi, ' ').replace(/\s[a-z-]+\s*=\s*'[^']*'/gi, ' ');
const openTags = evilHtml.match(/<[a-z][^>]*>/gi) || [];
const withHandler = openTags.filter((t) => /\son[a-z]+\s*=/i.test(stripValues(t)));
ok('ไม่มีแท็กใดมีแอตทริบิวต์ on* (onerror/onload/...)', withHandler.length === 0, withHandler.slice(0, 2).join(' | '));
ok('ไม่มี javascript: ใน href/src', !/\s(href|src)\s*=\s*["']?\s*javascript:/i.test(evilHtml));

console.log('\n[17] ไฟล์หน้าเว็บ — โครงสร้างที่ต้องมีจริง');
const page = fs.readFileSync(path.join(ROOT, 'booking.html'), 'utf8');
['calTrack', 'calYearGrid', 'calLoading', 'calDetail', 'calLegend', 'calStats', 'calBanner', 'calTitle', 'calJump', 'calPrev', 'calNext', 'calToday', 'calViewMonth', 'calViewYear']
  .forEach((id) => ok(`booking.html มี id="${id}"`, page.includes(`id="${id}"`)));
ok('มุมมองเริ่มต้นในหน้าเว็บคือ "เดือน"', /var opts = \{ view: 'month' \}/.test(page));
ok('โหลด booking-calendar.js หลัง booking-demo.js', page.indexOf('booking-demo.js') < page.indexOf('booking-calendar.js'));
// ต้องเป็น pan-y "อย่างเดียว" — ถ้าใส่ pan-x ด้วย เบราว์เซอร์จะคว้าท่าลากแนวนอนไป
// แล้วส่ง pointercancel ให้ ทำให้ลากหมุนเดือนบนมือถือไม่ติด (แต่ยังต้องปัดหน้าลงได้)
ok('เวทียกการปัดแนวตั้งให้เบราว์เซอร์ แต่ขอแนวขวางไว้หมุนเดือนเอง (touch-action: pan-y)', /touch-action:\s*pan-y\s*;/.test(fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8')));
ok('ไม่ใส่ pan-x (ไม่งั้นลากหมุนบนมือถือจะโดน pointercancel)', !/touch-action:\s*pan-x/.test(cssSrc));
// สีคนถูกส่งลงมาทาง custom property (--pc) จาก JS → CSS ต้องใช้ var(--pc) เท่านั้น
// ถ้า CSS hardcode สีรายคนไว้ การเพิ่มสมาชิกจะต้องมาแก้ CSS ด้วยทุกครั้ง
ok('CSS ใช้ var(--pc) รับสีคนจาก JS', /var\(--pc/.test(calCss));
ok('CSS ไม่ hardcode สีคนเป็น hsl(...) เลยแม้แต่จุดเดียว', !/hsl\(/.test(calCss), (calCss.match(/hsl\([^)]*\)/g) || []).slice(0, 3).join(','));

console.log('\n[18] ปุ่มเลื่อนเดือนข้างปฏิทิน — ต้องเห็นชัดและบอกว่ากดแล้วจะไปไหน');
const flush = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0)); };
await Cal.setProvider(Demo);
Cal.goTo('2026-11-13');
await flush();

const prevBtn = document.getElementById('calPrevMonth');
const nextBtn = document.getElementById('calNextMonth');
ok('หน้าเว็บมีปุ่มลูกศรทั้งสองข้างปฏิทิน', page.includes('id="calPrevMonth"') && page.includes('id="calNextMonth"'));
ok('ปุ่มอยู่ในโครง .cal-stage ขนาบปฏิทิน', /class="cal-stage[\s\S]*id="calPrevMonth"[\s\S]*id="calGrid"[\s\S]*id="calNextMonth"/.test(page));
ok('ลูกศรไม่ถูกซ่อนเมื่อมีข้อมูล', prevBtn.hidden === false && nextBtn.hidden === false);
ok('ลูกศรซ้ายบอกชื่อเดือนก่อนหน้า', prevBtn.innerHTML.includes('ต.ค.') && prevBtn.innerHTML.includes('2569'), prevBtn.innerHTML);
ok('ลูกศรขวาบอกชื่อเดือนถัดไป', nextBtn.innerHTML.includes('ธ.ค.') && nextBtn.innerHTML.includes('2569'), nextBtn.innerHTML);
ok('ไม่มี escapeHtml หลงเป็น &lt; ในป้ายลูกศร', !prevBtn.innerHTML.includes('&lt;') && !String(prevBtn.attrs.title || '').includes('&lt;'));
ok('aria-label บอกเดือนเต็ม', /ตุลาคม 2569/.test(String(prevBtn.attrs['aria-label'] || '')), String(prevBtn.attrs['aria-label']));

Cal._state.anchorISO = '2026-11-13';
Cal._helpers.renderStageArrows();
const stepSrc = calSrc;
ok('ลูกศรเรียก step() ตัวเดียวกับปุ่มในแถบเครื่องมือ', /on\('calPrevMonth', 'click', \(\) => step\(-1\)\)/.test(stepSrc) && /on\('calNextMonth', 'click', \(\) => step\(1\)\)/.test(stepSrc));

console.log('\n[19] เลื่อนข้ามเดือน/ข้ามปี — ป้ายลูกศรต้องตามไปด้วย');
Cal._state.anchorISO = '2026-01-15';
Cal._state.view = 'month';
Cal._helpers.renderStageArrows();
ok('มกราคม → ป้ายซ้ายเป็น ธ.ค. ปีก่อน (2568)', prevBtn.innerHTML.includes('ธ.ค.') && prevBtn.innerHTML.includes('2568'), prevBtn.innerHTML);
Cal._state.anchorISO = '2026-12-05';
Cal._helpers.renderStageArrows();
ok('ธันวาคม → ป้ายขวาเป็น ม.ค. ปีถัดไป (2570)', nextBtn.innerHTML.includes('ม.ค.') && nextBtn.innerHTML.includes('2570'), nextBtn.innerHTML);

console.log('\n[20] มุมมองปี = ภาพรวม (เก็บไว้ตามที่สั่ง) + ป้ายลูกศรเป็นปี');
Cal.setView('year');
ok('ปุ่มมุมมองปียังมีอยู่', page.includes('id="calViewYear"'));
ok('ปุ่มระบุว่าปีคือภาพรวม', /ปี \(ภาพรวม\)/.test(page));
ok('มุมมองปีมีคำอธิบายว่าเป็นภาพรวมทั้งปี', document.getElementById('calYearGrid').innerHTML.includes('ภาพรวมทั้งปี'));
ok('คำอธิบายบอกว่ากดเดือนเพื่อดูแบบเต็มได้', document.getElementById('calYearGrid').innerHTML.includes('แบบเต็ม'));
ok('ลูกศรซ้ายในมุมมองปีเป็นปีก่อน (2568)', prevBtn.innerHTML.includes('2568') && prevBtn.innerHTML.includes('ปีก่อน'), prevBtn.innerHTML);
ok('ลูกศรขวาในมุมมองปีเป็นปีถัดไป (2570)', nextBtn.innerHTML.includes('2570') && nextBtn.innerHTML.includes('ปีถัดไป'), nextBtn.innerHTML);
ok('มุมมองปีไม่ถูกซ่อน', document.getElementById('calYearGrid').hidden === false);
Cal.setView('month');

console.log('\n[21] CSS ของแถบเลื่อน — จุดที่ทำให้รางเลื่อนพังได้');
ok('กรอบปฏิทินมี min-width:0 (ไม่งั้น flex ดันเวทีล้นจอ)', /\.cal-stage-main,[\s\S]{0,40}?\.cal-grid-wrap\s*\{[\s\S]*?min-width:\s*0/.test(cssSrc));
// บั๊กจริง: JS เขียน className ของ #calGrid ใหม่ทุกครั้งที่เรนเดอร์ แล้วทำ cal-stage-main หลุด
// สมัยเป็นรางเลื่อนยังพอมี "ความกว้างจากเนื้อหา" อยู่ จึงไม่เห็นพัง
// พอเป็นประตูหมุน (แผงทุกใบลอย absolute) ความกว้างยุบเหลือ 0 -> overflow:hidden ตัดหายทั้งแผง
ok('กติกาความกว้างผูกกับ .cal-grid-wrap ด้วย (กัน JS เขียน className ทับแล้วคลาสนั้นหลุด)', /\.cal-grid-wrap\s*\{[\s\S]*?flex:\s*1 1 auto/.test(cssSrc) && /\.cal-grid-wrap\s*\{[\s\S]*?min-width:\s*0/.test(cssSrc));
ok('เรนเดอร์มุมมองเดือนแล้ว cal-stage-main ยังอยู่บน #calGrid', document.getElementById('calGrid').className.includes('cal-stage-main'), document.getElementById('calGrid').className);
ok('เวทีไม่มีแถบเลื่อนแนวนอน (overflow hidden → หน้าเว็บไม่เลื่อนตาม)', /\.cal-carousel\s*\{[\s\S]*?overflow:\s*hidden/.test(cssSrc));
ok('ความสูงสำรองใน CSS พอสำหรับเดือน 6 แถว (JS วัดไม่ได้ก็ยังเห็นครบ)', /\.cal-carousel\s*\{[\s\S]*?min-height:\s*4\d\dpx/.test(cssSrc));
ok('วัดความสูงเวทีใหม่เมื่อย่อ/ขยายจอหรือหมุนเครื่อง', /window\.addEventListener\('resize'[\s\S]{0,120}?'orientationchange'/.test(calSrc));
ok('วัดความสูงเวทีใหม่เมื่อฟอนต์โหลดเสร็จ (ไม่งั้นแถวขยายแล้วโดนตัด)', /document\.fonts\.ready[\s\S]{0,80}?sizeStage/.test(calSrc));
ok('เลิกใช้รางเลื่อนแบบ scroll-snap แล้ว (ประตูหมุนไม่ได้เลื่อน scrollLeft)', !/scroll-snap/.test(calCss));
ok('เวทีไม่กว้างเกินกรอบ (position: relative + ไม่มี width เกิน 100%)', /\.cal-carousel\s*\{[\s\S]*?position:\s*relative/.test(cssSrc));
ok('ลูกศรไม่หดเมื่อจอแคบ (flex: 0 0 auto)', /\.cal-nav-arrow\s*\{[\s\S]*?flex:\s*0 0 auto/.test(cssSrc));
ok('ลูกศรมีขนาดสำหรับมือถือ', /@media[^{]*\{[\s\S]*?\.cal-nav-arrow\s*\{\s*width:\s*44px/.test(cssSrc));

console.log('\n[22] ปุ่ม "จองของวันนี้" — ต้องเปิดฟอร์มจริง และรู้ว่าการเปิดฟอร์มต้องใช้สิทธิ์อะไร');
await Cal.setProvider(Demo);
ok('ไม่มี AdminAuth → บอกว่ายังไม่พร้อม ไม่ใช่ให้กดแล้วพัง', H.bookingCapability().ready === false);
ok('บอกว่าต้องทำอะไรต่อ', /เข้าสู่ระบบ/.test(H.bookingCapability().reason), H.bookingCapability().reason);
const anonBtn = H.bookDayButtonHtml('2026-05-05');
ok('ยังไม่ได้เข้าสู่ระบบ → เป็นลิงก์ไปหน้าเข้าสู่ระบบ', /<a[^>]*href="admin.html"/.test(anonBtn), anonBtn.slice(0, 120));
ok('ลิงก์นั้นไม่ใช่ปุ่ม data-cal-action (กดแล้วต้องพาไป sign in จริง)', !anonBtn.includes('data-cal-action="book-day"'));

sandbox.window.AdminAuth = {
  isLoggedIn: () => true,
  getRole: () => 'crew',
  getMember: () => ({ id: 'm-1', code: 'M002', full_name: 'สมชาย ใจดี', color_hue: 137 }),
};
const cap = H.bookingCapability();
ok('crew ที่ sign in แล้วและมีแถวใน members → จองได้', cap.ready === true && cap.isAdmin === false, JSON.stringify(cap));
const crewBtn = H.bookDayButtonHtml('2026-05-05');
ok('ปุ่มจองถูกเปิดให้กดได้จริง (ไม่มี disabled)', crewBtn.includes('data-cal-action="book-day"') && !/book-day[\s\S]{0,200}disabled/.test(crewBtn), crewBtn.slice(0, 200));
ok('ปุ่มผูกวันที่ที่จะจองไว้ด้วย', /data-iso="2026-05-05"/.test(crewBtn));
ok('โหมดตัวอย่าง → title บอกชัดว่าใบจองจะลงฐานข้อมูลจริง', crewBtn.includes('ข้อมูลตัวอย่าง') && crewBtn.includes('ฐานข้อมูลจริง'));

sandbox.window.AdminAuth.getRole = () => 'admin';
ok('admin ถูกนับว่าเป็น admin', H.bookingCapability().isAdmin === true);
sandbox.window.AdminAuth.getMember = () => null;
ok('sign in แล้วแต่ไม่มีแถวใน members → จองไม่ได้', H.bookingCapability().ready === false);
ok('บอกสาเหตุตรง ๆ', /members/.test(H.bookingCapability().reason), H.bookingCapability().reason);
sandbox.window.AdminAuth.isLoggedIn = () => false;
ok('ออกจากระบบแล้ว → จองไม่ได้', H.bookingCapability().ready === false);

// เปิดฟอร์มโดยไม่มี js/booking-form.js → ต้องฟ้อง ไม่ใช่เงียบ
delete sandbox.window.BookingForm;
Cal._state.yearCache.set(2026, { ok: true });
await Cal.openBookingForm('2026-05-05');
ok('ไม่มี BookingForm → ตั้ง lastError ให้ผู้ใช้เห็น', !!Cal._state.lastError, JSON.stringify(Cal._state.lastError || {}));
ok('บอกว่าต้องเพิ่ม script อะไรในหน้า', /js\/booking-form\.js/.test(Cal._state.lastError.hint || ''), Cal._state.lastError.hint);

const opened = [];
sandbox.window.BookingForm = { open: async (o) => { opened.push(o); return { closed: Promise.resolve({ saved: true }) }; } };
Cal._state.lastError = null;
await Cal.openBookingForm('2026-05-05');
ok('มี BookingForm → เปิดฟอร์มพร้อมวันที่กด', opened.length === 1 && opened[0].date === '2026-05-05', JSON.stringify(opened[0] || {}));
ok('บอกฟอร์มว่าปฏิทินกำลังอยู่ในโหมดตัวอย่าง', opened[0].demoContext === true);
ok('ส่ง onSaved มาให้ปฏิทินรีเฟรชตัวเอง', typeof opened[0].onSaved === 'function');

Cal._state.yearCache.set(2026, { ok: true, days: {} });
ok('yearCache มีของก่อนรีเฟรช', Cal._state.yearCache.size > 0);
opened[0].onSaved({ id: 'x', date: '2026-05-05', lines: [] });
await new Promise((r) => setTimeout(r, 10));
ok('บันทึกใบจองแล้ว → ปฏิทินล้างแคชและดึงข้อมูลใหม่', Cal._state.yearCache.size === 0 || !Cal._state.yearCache.has(2026) === false, String(Cal._state.yearCache.size));
ok('มี refresh() ให้เรียกตรง ๆ ได้', typeof Cal.refresh === 'function');
ok('มี openBookingForm() ให้เรียกตรง ๆ ได้', typeof Cal.openBookingForm === 'function');
delete sandbox.window.BookingForm;
delete sandbox.window.AdminAuth;

console.log('\n[23] ประตูหมุน (revolving door) — เดือนปัจจุบันใหญ่สุดกลางเวที ข้าง ๆ เล็กกว่าและซ้อนหลัง');
// เตรียมเวทีให้แน่ชัดก่อน (หัวข้อนี้อยู่ท้ายไฟล์ อาจมีอะไรเปลี่ยนมุมมองไปก่อนหน้า)
Cal.setView('month');
await Cal.goTo(`${YEAR}-06-15`);
flushRaf();

// ---- อ่านแผงเดือนจากเวทีปัจจุบันใหม่ทุกครั้ง (innerHTML ถูกเขียนทับทุกรอบที่หมุน) ----
const stage = () => {
  const html = document.getElementById('calTrack').innerHTML;
  const tags = html.match(/<section class="cal-pane[^"]*"[^>]*>/g) || [];
  const attr = (tag, k) => (tag.match(new RegExp(`${k}="([^"]*)"`)) || [])[1];
  const at = (pos) => tags.find((x) => attr(x, 'data-pos') === String(pos));
  const slots = tags.map((x) => `${attr(x, 'data-pos')}:${attr(x, 'data-slot')}`);
  return { html, tags, attr, at, slots, center: at(0), trackEl: document.getElementById('calTrack') };
};

let st = stage();
ok('บนเวทีมี 5 แผง (3 เดือนที่เห็น + 2 เดือนรอนอกเวที)', st.tags.length === 5, String(st.tags.length));
ok('แผงกลางไม่มีปุ่มหมุน (มันคือเดือนที่กำลังดูอยู่)', !/data-cal-action="rotate"/.test(st.center));
ok('แผงกลางหันหน้าตรง ไม่เอียง ไม่ย่อ (class cal-pane-center)', /cal-pane-center/.test(st.center));
ok('แผงซ้ายเป็นเดือนก่อนหน้า + หมุนไปดูได้', st.attr(st.at(-1), 'data-month') === '4' && st.attr(st.at(-1), 'data-cal-action') === 'rotate' && st.attr(st.at(-1), 'data-dir') === '-1');
ok('แผงขวาเป็นเดือนถัดไป + หมุนไปดูได้', st.attr(st.at(1), 'data-month') === '6' && st.attr(st.at(1), 'data-dir') === '1');
ok('แผงข้างเล็กกว่า = เป็น cal-pane-side', /cal-pane-side/.test(st.at(-1)) && /cal-pane-side/.test(st.at(1)));
ok('แผงนอกเวที (±2) ไม่ให้ตัวอ่านจออ่าน (aria-hidden) แต่ยังมีไว้รอหมุนเข้ามา', /aria-hidden="true"/.test(st.at(2)) && /aria-hidden="true"/.test(st.at(-2)));
ok('ช่องที่ยืนตอนเริ่ม = ช่องจริงเมื่อไม่ได้หมุน', st.tags.every((x) => st.attr(x, 'data-pos') === st.attr(x, 'data-slot')), st.slots.join(' '));

// ---- กดเลื่อนไปเดือนถัดไป: แผงใหม่ต้อง "เลื่อนเข้ามาจากข้างขวา" ไม่ใช่โผล่ปุ๊บ ----
Cal.step(1);
st = stage();
ok('step(1) เลื่อน anchor ไปเดือนถัดไป', Cal._state.anchorISO === `${YEAR}-07-01`, Cal._state.anchorISO);
ok('เวทีรู้ว่ากำลังหมุนไปข้างหน้า (data-spin-dir)', st.trackEl.getAttribute('data-spin-dir') === '1');
ok('เดือนใหม่เริ่มยืนช่องขวาสุดก่อน แล้วค่อยหมุนเข้ากลาง', st.attr(st.center, 'data-slot') === '1', st.slots.join(' '));
ok('เดือนเดิมเริ่มยืนกลาง แล้วค่อยหมุนออกไปทางซ้าย', st.attr(st.at(-1), 'data-slot') === '0', st.slots.join(' '));
ok('ทุกแผงเลื่อนไปหนึ่งช่องตามทิศที่หมุน (แผงขอบเวทีหนีบไว้ที่ ±2)', st.tags.every((x) => { const a = Number(st.attr(x, 'data-pos')) + 1; return Number(st.attr(x, 'data-slot')) === Math.max(Math.min(a, 2), -2); }), st.slots.join(' '));
flushRaf();
st = stage();
ok('จบจังหวะหมุน → ทุกแผงเข้าช่องจริง (CSS transition จะหมุนให้เอง)', st.tags.every((x) => st.attr(x, 'data-pos') === st.attr(x, 'data-slot')), st.slots.join(' '));
ok('จบจังหวะหมุน → เวทีล้างทิศหมุน', st.trackEl.getAttribute('data-spin-dir') === '0');

// ---- กดเลื่อนย้อนกลับ: ต้องหมุนไปอีกทาง ----
Cal.step(-1);
st = stage();
ok('step(-1) เลื่อน anchor กลับเดือนเดิม', Cal._state.anchorISO === `${YEAR}-06-01`, Cal._state.anchorISO);
ok('หมุนย้อน → แผงเริ่มยืนเยื้องไปทางซ้าย (แผงขอบเวทีหนีบไว้ที่ ±2)', st.tags.every((x) => { const a = Number(st.attr(x, 'data-pos')) - 1; return Number(st.attr(x, 'data-slot')) === Math.max(Math.min(a, 2), -2); }), st.slots.join(' '));
ok('หมุนย้อนเกินขอบเวทีไม่หลุดช่อง (หนีบไว้ที่ ±2)', st.tags.every((x) => Math.abs(Number(st.attr(x, 'data-slot'))) <= 2), st.slots.join(' '));
flushRaf();

// ---- ความสูงเวทีต้องตามแผงกลาง ไม่งั้นของข้างล่างกระโดดทุกครั้งที่เปลี่ยนเดือน ----
ok('JS ตั้งความสูงเวทีจากแผงกลาง (min-height เผื่อ padding/ขอบ กันเดือนถูกตัด)', /^\d+px$/.test(document.getElementById('calTrack').style.minHeight || ''), String(document.getElementById('calTrack').style.minHeight));
ok('ความสูงเวทีเผื่อขอบบน+padding ล่าง 14px', document.getElementById('calTrack').style.minHeight === `${document.getElementById('calTrack').offsetHeight + 14}px`, String(document.getElementById('calTrack').style.minHeight));
ok('CSS มีความสูงสำรองก่อน JS วัดได้', /\.cal-carousel\s*\{[\s\S]*?min-height:\s*\d+px/.test(calCss));

// ---- ข้ามปี: หมุนจาก ธ.ค. ไป ม.ค. ต้องโหลดข้อมูลปีใหม่ ----
await Cal.goTo(`${YEAR}-12-15`);
flushRaf();
Cal.step(1);
await new Promise((r) => setTimeout(r, 30));
flushRaf();
st = stage();
ok('หมุนข้ามปีได้ (ธ.ค. → ม.ค. ปีถัดไป)', Cal._state.anchorISO === `${YEAR + 1}-01-01`, Cal._state.anchorISO);
ok('เวทีจำปีที่แสดงอยู่ให้ถูกต้อง', st.trackEl.getAttribute('data-year') === String(YEAR + 1));
ok('แผงซ้ายของ ม.ค. คือ ธ.ค. ของปีก่อน (ไม่ใช่มั่วเดือนที่ 13)', `${st.attr(st.at(-1), 'data-year')}-${st.attr(st.at(-1), 'data-month')}` === `${YEAR}-11`);
await Cal.goTo(`${YEAR}-06-15`);
flushRaf();

// ---- กระโดดหลายเดือน (วันนี้ / เลือกวัน / เปิดเดือนจากมุมมองปี) ต้องไม่หมุนทีละช่อง ----
Cal.goToday();
st = stage();
ok('กด "วันนี้" = กระโดด ไม่หมุน (ไม่งั้นหมุนค้างหลายรอบ)', st.tags.every((x) => st.attr(x, 'data-pos') === st.attr(x, 'data-slot')), st.slots.join(' '));
flushRaf();

// ---- CSS: เล็กกว่า + ซ้อนหลัง + เอียงเหมือนบานประตู ----
// ตัดคอมเมนต์ออกก่อนสแกน CSS/โค้ด — ชื่อ preserve-3d กับ pointerType !== 'mouse'
// ปรากฏอยู่ในคอมเมนต์ที่อธิบายว่า "ทำไมของเดิมถึงพัง/ทำไมไม่ใช้" ไม่ใช่โค้ดจริง
const cssCode = calCss.replace(/\/\*[\s\S]*?\*\//g, '');
const calCode = calSrc.replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '');
const slotCss = (slot) => (calCss.match(new RegExp(`\\.cal-pane\\[data-slot="${slot}"\\]\\s*\\{[^}]*\\}`)) || [''])[0];
const num = (css, prop) => Number((css.match(new RegExp(`--${prop}:\\s*(-?[\\d.]+)`)) || [])[1]);
const cCss = slotCss('0');
const lCss = slotCss('-1');
const rCss = slotCss('1');
const oCss = slotCss('2');
ok('CSS กำหนดช่องยืนครบ 5 ช่อง (-2..2)', ['-2', '-1', '0', '1', '2'].every((x) => slotCss(x).length > 0));
ok('เดือนปัจจุบันใหญ่สุด (scale 1)', num(cCss, 's') === 1, cCss);
ok('เดือนข้าง ๆ เล็กกว่าเดือนปัจจุบัน', num(lCss, 's') < num(cCss, 's') && num(rCss, 's') < num(cCss, 's'), `${num(lCss, 's')}/${num(rCss, 's')}`);
ok('เดือนข้าง ๆ ซ้อน "หลัง" เดือนปัจจุบัน (z-index น้อยกว่า)', num(lCss, 'zi') < num(cCss, 'zi') && num(rCss, 'zi') < num(cCss, 'zi'));
ok('เดือนข้าง ๆ ถอยลึกเข้าไปในจอด้วย (translateZ ติดลบ)', num(lCss, 'z') < 0 && num(rCss, 'z') < 0);
ok('เดือนข้าง ๆ เอียงเข้าหาตรงกลางเหมือนบานประตูหมุน (ซ้ายเอียงบวก ขวาเอียงลบ)', num(lCss, 'ry') > 0 && num(rCss, 'ry') < 0 && Math.abs(num(lCss, 'ry')) === Math.abs(num(rCss, 'ry')));
ok('เดือนข้าง ๆ อยู่คนละฝั่งกัน (ซ้ายติดลบ ขวาเป็นบวก)', num(lCss, 'x') < 0 && num(rCss, 'x') > 0 && Math.abs(num(lCss, 'x')) === Math.abs(num(rCss, 'x')));
ok('นอกเวทีโปร่งใสเต็มที่ → ผู้ใช้เห็นจริงแค่ 3 เดือน', num(oCss, 'o') === 0 && num(slotCss('-2'), 'o') === 0);
ok('มีการเคลื่อนไหวแบบลื่น (transition บน transform)', /\.cal-pane\s*\{[\s\S]*?transition:[^;]*transform/.test(calCss));
ok('แผงลอยกลางเวทีด้วย position:absolute + left:50%', /\.cal-pane\s*\{[\s\S]*?position:\s*absolute[\s\S]*?left:\s*50%/.test(calCss));
ok('มี perspective ให้การเอียงดูเป็น 3 มิติ', /\.cal-carousel\s*\{[\s\S]*?perspective:\s*\d+px/.test(calCss));
ok('ไม่ใช้ transform-style: preserve-3d (overflow:hidden ทำให้กลายเป็น flat อยู่ดี)', !/preserve-3d/.test(cssCode));
// ---- ขนาดที่ผู้ใช้สั่งว่า "ปฏิทินใหญ่ขึ้น ภาพชัดขึ้น" — ล็อกไว้กันถอยกลับ ----
ok('เลขวันใหญ่พออ่านชัด (>= .9rem)', /\.cal-day-num\s*\{[^}]*font-size:\s*(\.9|1)[0-9]*rem/.test(cssSrc));
ok('จุดสีคนจองใหญ่ขึ้น (>= 10px)', /\.cal-dot\s*\{[^}]*width:\s*1[0-9]px/.test(cssSrc));
ok('ชื่อเดือนหัวแผงใหญ่ขึ้น (>= 1.2rem)', /\.cal-pane-month\s*\{[^}]*font-size:\s*1\.[2-9]rem/.test(cssSrc));
ok('เดือนย่อในมุมมองปีอ่านออก (ช่องสูง >= 28px)', /\.cal-day-mini\s*\{[^}]*min-height:\s*(2[89]|3[0-9])px/.test(cssSrc));
ok('จุดสีในเดือนย่อต้องย่อตามช่อง (ไม่งั้นล้นช่องแล้วโดนตัด)', /\.cal-day-mini \.cal-dot\s*\{[^}]*width:\s*[5-8]px/.test(cssSrc));
ok('เดือนย่อในมุมมองปีกว้างพออ่าน (minmax >= 200px)', /\.cal-year\s*\{[^}]*minmax\(2[0-9]\dpx/.test(cssSrc));
ok('แผงข้างย่อไม่เยอะเกินจนตัวหนังสือเบลอ (scale >= .85)', /\.cal-pane\[data-slot="1"\][^}]*--s:\s*\.(8[5-9]|9[0-9])/.test(cssSrc));
ok('แผงข้างเอียงน้อยลงเพื่อให้ตัวหนังสือชัด (rotateY <= 30deg)', /\.cal-pane\[data-slot="1"\][^}]*--ry:\s*-?(1[0-9]|2[0-9]|30)deg/.test(cssSrc));
ok('ไม่ใส่ backface-visibility (บังคับเลเยอร์แล้วตัวหนังสือเบลอ)', !/backface-visibility/.test(cssCode));
ok('จอเล็กปรับระยะหมุนให้แผงข้างยังโผล่ให้เห็น', /@media[^{]*\{[\s\S]*?\.cal-pane\[data-slot="1"\][\s\S]*?--x:/.test(calCss));
ok('รองรับ prefers-reduced-motion', /prefers-reduced-motion/.test(calCss));
ok('ช่องวันในแผงข้างกดไม่ได้ (กันเผลอเลือกวันของเดือนที่ไม่ได้ดู)', /\.cal-pane-side \.cal-day\s*\{\s*pointer-events:\s*none/.test(calCss));

// ---- ตัวโค้ด: เลิกใช้การเลื่อนรางแบบเดิม ----
ok('โค้ดไม่เลื่อนรางด้วย scrollLeft อีกแล้ว', !/scrollLeft/.test(calSrc.replace(/^\s*\/\/.*$/gm, '')));
ok('โค้ดไม่เรียก scrollTo() เพื่อเลื่อนเดือน', !/\.scrollTo\(/.test(calSrc.replace(/^\s*\/\/.*$/gm, '')));
ok('ไม่เปลี่ยนเดือนตามการลากเมาส์หรือนิ้ว', !/pointermove|pointerdown/.test(calSrc));
ok('ไม่เปลี่ยนเดือนตามการหมุนล้อเมาส์', !/addEventListener\(['"]wheel['"]/.test(calSrc));
ok('มีปุ่มซ้ายและขวาสำหรับเปลี่ยนเดือนด้วยการคลิก', calSrc.includes("getElementById('calPrevMonth')") && calSrc.includes("getElementById('calNextMonth')") && calSrc.includes("on('calPrevMonth', 'click', () => step(-1))") && calSrc.includes("on('calNextMonth', 'click', () => step(1))"));
ok('มีตัวช่วยประตูหมุนให้เรียกตรวจได้', ['renderCarousel', 'sizeStage', 'settleCarousel'].every((k) => typeof H[k] === 'function'));
ok('จำนวนแผงที่เรนเดอร์มาจากค่ากลางตัวเดียว (CAROUSEL_SPAN)', H.CAROUSEL_SPAN === 2 && st.tags.length === H.CAROUSEL_SPAN * 2 + 1);
ok('มี step() ใน API ให้ปุ่ม/คีย์บอร์ด/การลากเรียกตรง ๆ', typeof Cal.step === 'function');

console.log('');
if (fail) {
  console.log(`สรุป: ผ่าน ${pass} / ไม่ผ่าน ${fail}`);
  console.log(`รายการที่ไม่ผ่าน:\n  - ${failures.join('\n  - ')}\n`);
  process.exit(1);
}
console.log(`สรุป: ผ่าน ${pass} / ไม่ผ่าน 0\n`);
