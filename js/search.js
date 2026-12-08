// search.js - shared helpers for search/filter/sort/type handling

function normalizeText(value) {
  return String(value || "").trim().toLowerCase();
}

function getStockCount(item) {
  if (item && Number.isFinite(Number(item.stockCount))) {
    return Number(item.stockCount);
  }
  const match = String(item?.stock || "").match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

// จำนวน stock แบบตัวเลขเด่น ๆ สำหรับมุมขวาล่างของการ์ด
//   getStockCount() ให้ "ตัวเลข" — ฟังก์ชันนี้ให้ "HTML พร้อมเสียบเข้าแถว flex"
//
// คืนสตริงว่างเมื่อไม่รู้จำนวน (null / 0 / parse ไม่ได้) ตามกฎเดิมของโปรเจกต์คือ
// "ไม่มั่วสเปก" — จึงไม่แสดงเลข 0 หลอก ๆ เพราะของจริงคือ "ยังไม่ได้กรอก" ไม่ใช่ "หมด"
// การซ่อนทำให้แยกออกทันทีว่าการ์ดใบไหนยังขาดข้อมูล
//
// ข้อความ stock ดิบ (เช่น "28 Pieces (7 sets of 4)") ถูกเก็บไว้ใน title ให้ hover อ่านได้
// จึงไม่เสียข้อมูลส่วนขยายไปเฉย ๆ — หลักเดียวกับ shortBadgeHtml ของ tag
function stockPillHtml(item) {
  const count = getStockCount(item);
  if (!Number.isFinite(count) || count <= 0) return '';

  const raw = String(item?.stock || '').trim();
  const title = raw && raw !== String(count) ? raw : `จำนวนที่มี ${count} ชิ้น`;

  return `<span class="stock-pill" title="${escapeAttrText(title)}">`
    + `<strong>${count}</strong>`
    + `<span class="stock-pill-unit">ชิ้น</span>`
    + '</span>';
}

// บรรทัดยอดจองบนการ์ด: "ติดจอง 2 · เหลือ 6" หรือ "ยังไม่ระบุจำนวน — จองไม่ได้"
//
// ตัวเลขมาจาก BookingStore ซึ่งอ่าน view v_item_availability ของฐานข้อมูล
// (ก้อนเดียวกับที่ trigger ใช้ตัดสินว่าจองเกินไหม) — เว็บไม่คำนวณเองเด็ดขาด
//
// คืนสตริงว่างเมื่อ
//   1. BookingStore ยังไม่ถูกโหลด/อ่าน view ไม่ได้ -> การ์ดหน้าตาเหมือนเดิมทุกประการ
//      (ระบบจองต้องไม่ทำให้หน้าที่ใช้อยู่แล้วพังตาม)
//   2. ไม่มีของติดจองเลย -> มี .stock-pill บอกจำนวนทั้งหมดอยู่แล้ว
//      โชว์ "เหลือ 8" ซ้ำจะทำให้การ์ดรกโดยไม่ได้ให้ข้อมูลใหม่
//
// itemType: 'fixture' | 'accessory' — ห้ามเดาจาก item เพราะ id ของสองตารางซ้ำกันได้
function bookingLineHtml(itemType, itemId) {
  if (typeof BookingStore === 'undefined' || !BookingStore.isReady()) return '';

  const a = BookingStore.get(itemType, itemId);
  if (!a) return '';

  // ยังไม่กรอกจำนวน -> จองไม่ได้ ต้องบอกตรง ๆ (ตอนนี้ accessories 70 จาก 72 รายการ)
  // ห้ามโชว์ "เหลือ 0" เพราะจะแปลว่าของหมด ซึ่งไม่จริง
  if (a.stockUnknown) {
    return '<span class="booking-line booking-unknown"'
      + ' title="ยังไม่ได้กรอกจำนวนของรายการนี้ในระบบ จึงเปิดให้จองไม่ได้ — ให้ admin เติมจำนวนก่อน">'
      + 'ยังไม่ระบุจำนวน — จองไม่ได้</span>';
  }

  if (a.booked > 0) {
    const parts = [`มีทั้งหมด ${a.stock} ชิ้น`, `ถูกจองวันนี้ ${a.booked} ชิ้น`];
    if (a.outCount > 0) parts.push(`จ่ายออกจากคลังแล้ว ${a.outCount} ชิ้น`);
    parts.push(`เหลือให้จอง ${a.available} ชิ้น`);
    parts.push('พ้นวันนี้จะกลับมานับเป็นว่างอัตโนมัติ');
    return `<span class="booking-line booking-active" title="${escapeAttrText(parts.join(' · '))}">`
      + `ติดจอง <strong>${a.booked}</strong>`
      + `<span class="booking-line-sep">·</span>`
      + `เหลือ <strong>${a.available}</strong>`
      + '</span>';
  }

  return '';
}

// ลิงก์ "จอง" บนการ์ดอุปกรณ์/อุปกรณ์เสริม -> พาไปหน้าปฏิทินจองพร้อมรายการนี้
// ใส่ลงใบจองให้อัตโนมัติผ่าน booking.html?book=fixture-12
//
// คืนสตริงว่างเมื่อ
//   1. BookingStore ยังไม่พร้อม -> การ์ดหน้าตาเหมือนเดิม (ระบบจองต้องไม่ทำให้หน้าเดิมพัง)
//   2. ยังไม่ระบุจำนวนในสต็อก -> จองไม่ได้อยู่แล้ว มี bookingLineHtml บอกเหตุผลไว้แล้ว
//      ใส่ปุ่มจองไปจะหลอกให้กดแล้วเจอข้อความปฏิเสธ
//   3. รายการถูกซ่อนไว้
//
// วันนี้ถูกจองเต็มแล้ว "ก็ยังใส่ลิงก์" แต่เปลี่ยนคำเป็น "ดูคิว" — เพราะจองล่วงหน้าวันอื่นได้
// (นี่คือข้อที่หน้า Inventory เดิมตอบไม่ได้: มันนับเฉพาะใบจองของวันนี้)
function bookLinkHtml(itemType, itemId) {
  if (typeof BookingStore === 'undefined' || !BookingStore.isReady()) return '';

  const a = BookingStore.get(itemType, itemId);
  if (!a || a.stockUnknown || a.hidden) return '';

  const type = itemType === 'accessory' ? 'accessory' : 'fixture';
  const free = Number.isFinite(a.available) && a.available > 0;
  const title = free
    ? `เปิดปฏิทินจอง แล้วเพิ่มรายการนี้ลงใบจองให้เลย — วันนี้เหลือ ${a.available} ชิ้น`
    : 'วันนี้ถูกจองเต็มแล้ว — เปิดปฏิทินจองเพื่อดูวันอื่นที่ว่าง และจองล่วงหน้าได้';

  return `<a class="book-link" data-book-link href="booking.html?book=${type}-${encodeURIComponent(itemId)}"`
    + ` title="${escapeAttrText(title)}">${free ? 'จอง' : 'ดูคิว'}</a>`;
}

// การ์ดทั้งใบถูกทำเป็นปุ่ม (role="button") เพื่อเปิดรายละเอียด
// ลิงก์จองข้างในจึงต้องห้ามเหตุการณ์click ไม่ให้ลอยขึ้นไปถึงการ์ด
// ไม่งั้นกด "จอง" แล้วจะเด้งทั้ง modal และย้ายหน้าพร้อมกัน
function bindBookLinks(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('[data-book-link]').forEach((el) => {
    el.addEventListener('click', (e) => { e.stopPropagation(); });
  });
}

// ---- หมวดหมู่ใหญ่ (ไฟ · อุปกรณ์ไฟ · กริป · ริก · กล้อง · อื่น ๆ) ----------------
// หมวดมาจากตาราง public.item_categories ซึ่ง admin เพิ่ม/แก้ชื่อ/ลบได้เองจากการ์ด
// จึงต้องอ่านผ่าน js/item-groups.js และเลือกภาษาเองตรง ๆ (ไม่ผ่านพจนานุกรม i18n
// เพราะ admin ตั้งชื่อหมวดใหม่ได้ตลอดเวลา พจนานุกรมในโค้ดตามไม่ทันอยู่แล้ว)
// ถ้าหน้านั้นไม่ได้โหลด item-groups.js ก็ถอยกลับไปใช้ป้ายชนิดของเดิม ไม่พัง
function itemCategoryKey(item) {
  const ig = (typeof window !== 'undefined' && window.ItemGroups) || null;
  if (!ig) return null;
  // subType ใช้ inferItemType เพราะเป็นตัวเดาชนิดตัวเดียวกับที่ตัวกรอง "ชนิดข้อมูล"
  // และป้ายบนการ์ดใช้อยู่แล้ว (รู้จัก c-stand / tripod / crank / flag / sandbag ...)
  // ถ้าให้หมวดเดาจากคำดิบเองอีกทาง สองตัวกรองจะตอบไม่ตรงกันในแถวที่ไม่มี type
  return ig.categoryOfItem({
    itemType: item && item.source === 'accessory' ? 'accessory' : 'fixture',
    subType: (typeof inferItemType === 'function' ? inferItemType(item) : (item && item.type) || '') || '',
    categoryKey: (item && (item.categoryKey || item.category_key)) || '',
  });
}

function itemCategoryLabel(item) {
  const ig = (typeof window !== 'undefined' && window.ItemGroups) || null;
  const key = itemCategoryKey(item);
  if (!ig || !key) return itemTypeLabel(item);
  return ig.label(key);
}

// ขาตั้งไฟกับอุปกรณ์กริปเป็น "ของที่ไม่ใช่ไฟ" จึงต้องแยกออกจากกลุ่มไฟให้ขาด
// ตาราง fixtures มีคอลัมน์ type ให้ใส่ 'stand' / 'grip' ตรง ๆ (บรรทัด explicit ด้านล่าง)
// แต่ตาราง accessories ไม่มีคอลัมน์ type — ต้องอ่านจาก category แทน
// คำพ้องทั้งหมด (c-stand · tripod · crank · grip · flag · sandbag · magic arm …)
// อยู่ที่เดียวใน js/item-groups.js เพิ่มคำใหม่ตรงนั้นที่เดียว ทั้งเว็บตามกันทัน
function inferStandOrGrip(category) {
  const ig = (typeof window !== 'undefined' && window.ItemGroups) || null;
  if (ig) {
    const g = ig.groupFromText(category);
    if (g === 'stand' || g === 'grip') return g;
    return null;
  }
  // เผื่อหน้านั้นไม่ได้โหลด item-groups.js — เทียบคำอังกฤษตรง ๆ ให้ยังแยกได้
  // คำไทย ("ขาตั้งไฟ" / "กริป") อยู่ในตารางคำพ้องของ item-groups.js ที่เดียว
  // ไม่คัดลอกมาไว้ที่นี่ เพราะจะทำให้มีสองที่ที่ต้องแก้เวลาเพิ่มคำ
  const c = normalizeText(category);
  if (!c) return null;
  if (/(^|[^a-z])(stand|stands|tripod|c-stand|c stand)([^a-z]|$)/.test(c)) return 'stand';
  if (/(^|[^a-z])(grip|grips)([^a-z]|$)/.test(c)) return 'grip';
  return null;
}

function inferItemType(item) {
  const explicit = normalizeText(item?.type);
  if (explicit) return explicit;

  const brand = normalizeText(item?.brand);
  const category = normalizeText(item?.category);
  const model = normalizeText(item?.model);

  // ตรวจขาตั้ง/กริปก่อนกลุ่มอื่น เพราะคำของมันไม่มีทางชนกับ controller/power/accessory
  // และข้อมูลเดิมทั้ง 138 แถวไม่มีคำเหล่านี้อยู่เลย → ผลลัพธ์เดิมไม่เปลี่ยนสักแถว
  const standOrGrip = inferStandOrGrip(category);
  if (standOrGrip) return standOrGrip;

  if (brand === "dmx control" || category.includes("controller") || category.includes("transmitter")) {
    return "controller";
  }
  if (brand === "battery" || category === "battery" || category.includes("power station")) {
    return "power";
  }
  if (category.includes("accessory") || category.includes("lantern") || model.includes("dimmer") || brand === "chimera") {
    return "accessory";
  }
  return "fixture";
}

// ชื่อชนิดแบบหยาบ (fixture/stand/grip/controller/power/accessory) ที่ใช้ตอนยังไม่รู้หมวด
// เดิมคืนอังกฤษตายตัว — ตอนนี้ให้ typeNameLabel() เลือกภาษาจาก TYPE_LABELS แทน
// จุดที่เรนเดอร์ต้องติด data-i18n-skip เพราะคำแปลถูกเลือกที่นี่แล้ว
function itemTypeLabel(item) {
  const type = inferItemType(item);
  const known = ["stand", "grip", "controller", "power", "accessory"];
  return typeNameLabel(known.includes(type) ? type : "fixture");
}

// แยก comma-list เป็น tag ย่อย — แต่ต้อง "ไม่" แยก comma ที่อยู่ข้างในวงเล็บ
// เพราะคำอธิบายในวงเล็บมี comma ได้ เช่น
//   'LED (หัวไฟ, Control Box และสายเคเบิล)'  ต้องเป็น tag เดียว ไม่ใช่สอง
// ค่าที่ไม่มีวงเล็บได้ผลเหมือน .split(',') เดิมทุกประการ
function splitTagParts(value) {
  const s = String(value || "");

  // ถ้าวงเล็บไม่สมดุล (กรอกมือแล้วลืมปิด หรือมีเครื่องหมายเกินมา) ให้ถอยกลับไป
  // แยก comma แบบเดิมทั้งหมด — ดีกว่าปล่อย depth ค้างแล้วกลืน tag ที่เหลือหายทั้งก้อน
  // เช่น 'LED (หัวไฟ, Fresnel' ต้องได้ ['LED (หัวไฟ', 'Fresnel'] ไม่ใช่ tag เดียวยาว
  let depth = 0;
  let balanced = true;
  for (const ch of s) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (depth < 0) { balanced = false; break; }
  }
  if (depth !== 0) balanced = false;

  const out = [];
  let cur = "";
  depth = 0;
  for (const ch of s) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (ch === "," && (depth === 0 || !balanced)) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((item) => item.trim()).filter(Boolean);
}

// escape สำหรับใส่ใน attribute (เช่น title="...")
// จำเป็นเพราะค่าเหล่านี้มาจากผู้ใช้ผ่านหน้า Admin — ถ้ามี " จะพัง attribute
function escapeAttrText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ตัดส่วนขยายในวงเล็บออก เหลือเฉพาะ "หัว tag" สำหรับแสดงบนการ์ดที่พื้นที่แคบ
//   'IP65 (ทั้งหัวไฟ, Control Box และสายเคเบิล)' -> 'IP65'
// รองรับทั้ง ( ) และ [ ] เพราะข้อมูลกรอกมืออาจใช้แบบใดแบบหนึ่ง
function shortTagText(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  const i = s.search(/[(\[]/);
  if (i < 0) return s;              // ไม่มีวงเล็บ -> ใช้ข้อความเดิมทั้งก้อน
  const head = s.slice(0, i).trim();
  return head || s;                 // ขึ้นต้นด้วยวงเล็บเลย -> อย่าให้ badge ว่าง
}

// badge แบบสั้นสำหรับ "การ์ด" — แสดงเฉพาะหัว tag นอกวงเล็บ
// ถ้ามีส่วนขยายในวงเล็บ จะใส่ title ไว้ให้ hover ดูค่าเต็มได้
//   'IP65 (ทั้งหัวไฟ, Control Box และสายเคเบิล)' -> <span ... title="ค่าเต็ม">IP65</span>
function shortBadgeHtml(value, className = 'bg-secondary') {
  const full = String(value ?? '').trim();
  if (!full) return '';
  // แปลชื่อชนิดก่อน แล้วค่อยตัดให้สั้น — ค่าเต็มยังอยู่ใน title ให้ hover อ่านได้
  const label = typeNameLabel(shortTagText(full));
  // ผูก title กับ "label สั้นกว่าค่าเต็ม" ไม่ใช่กับการหาวงเล็บให้ครบคู่
  // เคสวงเล็บปิดไม่ครบ เช่น 'LED (หัวไฟ, Fresnel' จะถูกตัดเหลือ 'LED'
  // ถ้ารอให้เจอวงเล็บปิดก่อนจึงใส่ title ข้อความส่วนนั้นจะหายถาวรไม่มีทางดูได้เลย
  const title = label === full ? '' : ` title="${escapeAttrText(full)}"`;
  return `<span class="badge ${className}" data-i18n-skip${title}>${escapeAttrText(label)}</span>`;
}

// หน้ารายละเอียด: คงข้อความ "ทั้งหมด" ไว้ แต่ทำส่วนในวงเล็บให้จางลง
//
// ห้ามประกอบใหม่จาก "หัว tag + วงเล็บแรก" เด็ดขาด เพราะค่าที่มีหลายวงเล็บ
// จะถูกตัดทิ้ง เช่น '62° (Hyper-Reflector) / 93° (No Reflector)'
// จะได้แค่ '62° (Hyper-Reflector)' — หายไปทั้ง '/ 93° (No Reflector)'
// (ค่า beam จริงใน data/fixtures.json มีรูปแบบนี้อยู่ 16 รายการ)
//
// ใช้ <span> จึงซ้อนใน spec-row ที่เป็น <span> ได้โดยไม่ผิด HTML
// คืน '-' เมื่อค่าว่าง เพื่อให้ตรงกับรูปแบบเดิมของ spec-row
function tagDetailHtml(value) {
  const full = String(value ?? '').trim();
  if (!full) return '-';
  const esc = escapeAttrText(full);
  if (!/[(\[]/.test(esc)) return esc;   // ไม่มีวงเล็บ -> คืนค่าเต็มตามเดิม
  return esc.replace(/([(\[][^)\]]*[)\]])/g, '<span class="small text-muted">$1</span>');
}

// opts.short = true  -> แสดงเฉพาะหัว tag (สำหรับการ์ด) พร้อม title ให้ hover ดูค่าเต็ม
// opts.short = false -> แสดงค่าเต็มตามเดิม (สำหรับหน้ารายละเอียด)
// ---- ชื่อชนิดของอุปกรณ์: ไทย <-> อังกฤษ ------------------------------------
// ผู้ใช้บอก (รอบ 14): "คนไทยบางส่วนอ่านอังกฤษไม่ออก อังกฤษใช้ในคำเฉพาะ"
// ค่าในคอลัมน์ category/type ของข้อมูลจริงเป็นอังกฤษเกือบหมด (Panel · COB · Fresnel …)
// และโผล่บนจอหลายจุด (ป้ายบนการ์ด · ตัวเลือกในกลุ่ม "ประเภท" · แถวตาราง · กล่องรายละเอียด)
// ชื่อชนิดพวกนี้ "ไม่ใช่คำเฉพาะทาง" แบบ DMX/CRMX/IP/Wh จึงแปลเป็นไทยให้
// โดยเก็บศัพท์ช่างที่คนในวงการใช้จริงไว้ในวงเล็บ
//
// กติกาเดียวกับชื่อหมวด (ItemGroups.label): โมดูลเลือกภาษาเองจาก window.I18N.isEn()
// และจุดที่วาดต้องติด data-i18n-skip — ห้ามส่งคำพวกนี้ให้พจนานุกรม i18n แปลซ้ำ
// ค่าที่ไม่มีในตารางนี้คงข้อความเดิมไว้ (ไม่เดาแปลเอง — หลัก "ไม่มั่วสเปก" ของโปรเจกต์)
const TYPE_LABELS = {
  'fixture': ['อุปกรณ์', 'Fixture'],
  'power': ['แหล่งจ่ายไฟ', 'Power'],
  'accessory': ['อุปกรณ์เสริม', 'Accessory'],
  'accessory - dimmer': ['อุปกรณ์เสริม - ดิมเมอร์', 'Accessory - Dimmer'],
  'panel': ['ไฟแผง (Panel)', 'Panel'],
  'mat panel': ['ไฟแผงชนิด Mat (Mat Panel)', 'Mat Panel'],
  'battery panel': ['ไฟแผงแบบแบตเตอรี่', 'Battery Panel'],
  'cob': ['ไฟ COB', 'COB'],
  'fresnel': ['ไฟเลนส์เฟรสเนล (Fresnel)', 'Fresnel'],
  'fresnel/cob': ['เฟรสเนล / COB', 'Fresnel/COB'],
  'tube': ['ไฟท่อ (Tube)', 'Tube'],
  'par': ['ไฟพาร์ (Par)', 'Par'],
  'battery par': ['ไฟพาร์แบบแบตเตอรี่', 'Battery Par'],
  'ellipsoidal': ['ไฟโปรไฟล์ (Ellipsoidal)', 'Ellipsoidal'],
  'bulb': ['หลอดไฟ', 'Bulb'],
  'pocket light': ['ไฟพกพา', 'Pocket Light'],
  'lantern': ['โคม Lantern', 'Lantern'],
  'controller': ['ตัวควบคุม', 'Controller'],
  'control panel': ['แผงควบคุม', 'Control Panel'],
  'wireless control': ['ตัวควบคุมไร้สาย', 'Wireless Control'],
  'wireless dmx transmitter': ['ตัวส่งสัญญาณ DMX ไร้สาย', 'Wireless DMX Transmitter'],
  'transmitter': ['ตัวส่งสัญญาณ', 'Transmitter'],
  'receiver': ['ตัวรับสัญญาณ', 'Receiver'],
  'battery': ['แบตเตอรี่', 'Battery'],
  'power station': ['สถานีจ่ายไฟ', 'Power Station'],
  'power supply': ['แหล่งจ่ายไฟ', 'Power Supply'],
  'dimmer': ['ดิมเมอร์', 'Dimmer'],
  'diffuser': ['แผ่นกระจายแสง (Diffuser)', 'Diffuser'],
  'dome diffuser': ['โดมกระจายแสง', 'Dome Diffuser'],
  'bubble diffuser': ['กระจายแสงแบบฟอง', 'Bubble Diffuser'],
  'flat diffuser': ['แผ่นกระจายแสงแบบราบ', 'Flat Diffuser'],
  'diffusion panel': ['แผงกระจายแสง', 'Diffusion Panel'],
  'reflector': ['ตัวสะท้อนแสง', 'Reflector'],
  'hyper reflector': ['ตัวสะท้อนแสง Hyper', 'Hyper Reflector'],
  'reflector kit': ['ชุดตัวสะท้อนแสง', 'Reflector Kit'],
  'standard reflector': ['ตัวสะท้อนแสงมาตรฐาน', 'Standard Reflector'],
  'barn door': ['บานกั้นแสง (Barn Door)', 'Barn Door'],
  'barn doors': ['บานกั้นแสง (Barn Doors)', 'Barn Doors'],
  'grid': ['ตะแกรงควบคุมแสง', 'Grid'],
  'control grid': ['ตะแกรงควบคุมแสง', 'Control Grid'],
  'snapgrid': ['ตะแกรง Snapgrid', 'SnapGrid'],
  'dome': ['โดม', 'Dome'],
  'light dome': ['โดมกระจายแสง', 'Light Dome'],
  'softbox': ['ซอฟต์บ็อกซ์', 'Softbox'],
  'lens': ['เลนส์', 'Lens'],
  'lens kit': ['ชุดเลนส์', 'Lens Kit'],
  'secondary lens kit': ['ชุดเลนส์เสริม', 'Secondary Lens Kit'],
  'projection optic': ['ชุดเลนส์ฉาย', 'Projection Optic'],
  'spotlight': ['ไฟสปอตไลท์', 'Spotlight'],
  'spotlight mini zoom': ['สปอตไลท์ซูมเล็ก', 'Spotlight Mini Zoom'],
  'spotlight max': ['สปอตไลท์ Max', 'Spotlight Max'],
  'yoke': ['แขนยึดโคม (Yoke)', 'Yoke'],
  'removable yoke': ['แขนยึดโคมถอดได้', 'Removable Yoke'],
  'pole-operated yoke': ['แขนยึดโคมแบบก้านชัก', 'Pole-Operated Yoke'],
  'mount': ['ฐานยึด', 'Mount'],
  'magnet mount': ['ฐานยึดแม่เหล็ก', 'Magnet Mount'],
  'adapter': ['อะแดปเตอร์', 'Adapter'],
  'adapter disk': ['จานอะแดปเตอร์', 'Adapter Disk'],
  'bowens mount adapter': ['อะแดปเตอร์ฐาน Bowens', 'Bowens Mount Adapter'],
  'cable': ['สาย', 'Cable'],
  'extension cable': ['สายต่อ', 'Extension Cable'],
  'head cable': ['สายหัวไฟ', 'Head Cable'],
  'power cable': ['สายไฟ', 'Power Cable'],
  'data cable': ['สายสัญญาณ', 'Data Cable'],
  'case': ['เคส', 'Case'],
  'carrying case': ['เคสพกพา', 'Carrying Case'],
  'rolling carrying case': ['เคสลาก', 'Rolling Carrying Case'],
  'charging case': ['เคสชาร์จ', 'Charging Case'],
  'cover': ['ฝาครอบ', 'Cover'],
  'rain cover': ['ฝาครอบกันฝน', 'Rain Cover'],
  'metal frame': ['กรอบโลหะ', 'Metal Frame'],
  'lamp socket': ['ขั้วหลอด', 'Lamp Socket'],
  'socket': ['ขั้วหลอด', 'Socket'],
  'stand': ['ขาตั้ง', 'Stand'],
  'light stand': ['ขาตั้งไฟ', 'Light Stand'],
  'lighting stand': ['ขาตั้งไฟ', 'Lighting Stand'],
  'c-stand': ['ขาตั้ง C-Stand', 'C-Stand'],
  'tripod': ['ขาตั้งสามขา', 'Tripod'],
  'grip': ['กริป', 'Grip'],
  'flag': ['ธงบังแสง (Flag)', 'Flag'],
  'sandbag': ['ถุงทราย', 'Sandbag'],
  'clamp': ['แคลมป์', 'Clamp'],
  'truss': ['ทรัส', 'Truss'],
  'rig': ['ริก', 'Rig'],
  'camera': ['กล้อง', 'Camera'],
  'monitor': ['จอมอนิเตอร์', 'Monitor'],
};

// คืนป้ายของชื่อชนิดตามภาษาจอปัจจุบัน — ใช้ทุกจุดที่โชว์ค่า category/type ให้ผู้ใช้เห็น
function typeNameLabel(value) {
  const full = String(value ?? '').trim();
  if (!full) return '';
  const hit = TYPE_LABELS[full.toLowerCase()];
  if (!hit) return full;                     // ไม่รู้จัก = คงของเดิม (ไม่เดาแปลเอง)
  const en = typeof window !== 'undefined' && window.I18N && typeof window.I18N.isEn === 'function'
    && window.I18N.isEn();
  return en ? hit[1] : hit[0];
}

// คืนคู่ไทย/อังกฤษ — ตัวกรองแบบติ๊กต้องเอาทั้งสองภาษาไปทำ label/labelEn
function typeNameLabelPair(value) {
  const full = String(value ?? '').trim();
  const hit = TYPE_LABELS[full.toLowerCase()];
  return hit ? { value: full, label: hit[0], labelEn: hit[1] } : { value: full, label: full, labelEn: full };
}

// แปลงรายการชนิด (ที่ dedupe + เรียงแล้ว) เป็นตัวเลือกของแผงกรอง
function typeNameLabelList(values) {
  return (values || []).filter(Boolean).map((v) => typeNameLabelPair(v));
}

// className ตั้งต้นเป็น 'badge-type' (ป้ายพื้นอ่อน) — ไม่ใช่ 'bg-dark'
// เพราะป้ายดำตัวหนังสือขาวอ่านยากมากเมื่อข้อความเป็นไทย (ดู css/style.css หัวข้อ .badge-type)
function badgesHtmlFromCommaList(value, className = 'badge-type', opts = {}) {
  return splitTagParts(value)
    .map((tag) => {
      if (!opts.short) return `<span class="badge ${className}" data-i18n-skip>${typeNameLabel(tag)}</span>`;
      return shortBadgeHtml(tag, className);
    })
    .join(' ');
}

function hasCommaTag(value, target) {
  const targetText = normalizeText(target);
  if (!targetText) return true;
  return splitTagParts(value).some((tag) => normalizeText(tag) === targetText);
}

function isHiddenItem(item) {
  return !!item?.hidden;
}

function visibleItems(items, includeHidden = false) {
  return (items || []).filter((item) => includeHidden || !isHiddenItem(item));
}

function getUnitsPerSet(item) {
  if (item && Number.isFinite(Number(item.unitsPerSet)) && Number(item.unitsPerSet) > 1) {
    return Number(item.unitsPerSet);
  }
  const note = String(item?.stockNote || "");
  const match = note.match(/(\d+)\s+sets?\s+of\s+(\d+)/i);
  return match ? Number(match[2]) : null;
}

function hasSetOption(item) {
  return Number(getUnitsPerSet(item)) > 1;
}

function isBuildableItem(item) {
  return inferItemType(item) === "fixture";
}

// ทุกรายการสามารถเพิ่มเข้าชุดได้ ไม่ใช่แค่ Fixture
// ขาตั้งไฟกับอุปกรณ์กริปขึ้นชุดเดียวกับไฟได้ (กองถ่ายจริงก็ยกไปเป็นชุดเดียวกัน)
// และไม่มีผลกับยอดไฟ/น้ำหนัก เพราะของพวกนี้ไม่มีค่า power ส่วน weight ก็บวกตามที่มี
function isSetAddableItem(item) {
  if (!item || typeof item !== 'object') return false;
  const type = inferItemType(item);
  if (type === "fixture" || type === "stand" || type === "grip"
      || type === "controller" || type === "power" || type === "accessory") return true;
  // รายการไฟที่เพิ่มใหม่อาจมี type/category_key ที่เป็นชื่อหมวดกำหนดเอง
  // ซึ่ง inferItemType() ไม่รู้จัก แต่ยังเป็นอุปกรณ์ในคลังที่ต้องเพิ่มเข้าชุดได้
  return item.source === 'fixture' || item.source === 'accessory'
    || !!(item._key && /^fixture-/.test(String(item._key)));
}

function hasWireless(item) {
  return !!normalizeText(item?.wireless);
}

function hasCrmx(item) {
  const wireless = normalizeText(item?.wireless);
  return /crmx|lumenradio/.test(wireless);
}

function hasBattery(item) {
  return !!normalizeText(item?.battery);
}

// ==================== แบตเตอรี่ / ความจุ Wh ====================
//
// เดิมรายการที่เป็นแบตเตอรี่เก็บค่าไว้ในฟิลด์ `power` ซึ่งเป็น "วัตต์ที่กิน"
// ทำให้ Set Builder บวกมันเข้าไปเป็นโหลด ทั้งที่แบตเตอรี่เป็น "แหล่งจ่ายไฟ"
// จึงแยกความจุเป็น Wh และห้ามเอาไปรวมกับกำลังไฟที่อุปกรณ์กิน

// รายการที่เป็นแหล่งจ่ายไฟ (ไม่ใช่ตัวกินไฟ)
function isPowerSource(item) {
  const type = normalizeText(item?.type);
  if (type === 'power') return true;
  const category = normalizeText(item?.category);
  if (category === 'battery' || category.includes('power station')) return true;
  const brand = normalizeText(item?.brand);
  if (brand === 'battery') return true;
  return false;
}

// อุปกรณ์ที่มีแบตในตัว (เป็นทั้งตัวกินไฟและแหล่งจ่ายไฟในเวลาเดียวกัน)
function hasBuiltInBattery(item) {
  if (isPowerSource(item)) return false;
  if (/built-?in|battery/i.test(normalizeText(item?.battery))) return true;
  // ตามกติกาข้อมูล: ระบุความจุแบตเตอรี่ให้ถือว่ามีแบตในตัว แม้ช่อง battery ว่าง
  const wh = Number(item?.batteryWh);
  return Number.isFinite(wh) && wh > 0;
}

function batteryStatusText(item) {
  const value = String(item?.battery || '').trim();
  if (value) return value;
  return hasBuiltInBattery(item) ? 'มีแบตเตอรี่ในตัว' : '-';
}

// ดึง "ชั่วโมง runtime" จาก powerRaw เช่น '15 W (20 H.)' -> 20
//
// ต้องมี \b ปิดท้ายเสมอ ไม่งั้น '60Hz' (ความถี่ไฟบ้าน) จะถูกอ่านเป็น '60 ชั่วโมง'
// ซึ่งเคยทำให้ Avolites Tiger Touch II ถูกเดาความจุเป็น 4800 Wh (80 W x "60 ชม.")
// ทั้งที่เป็นแค่ DMX console กินไฟ AC — \b ไม่เกิดระหว่าง H กับ z จึง match ไม่ผ่าน
function runtimeHoursFromRaw(item) {
  const raw = String(item?.powerRaw || '');
  const m = raw.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/i);
  return m ? Number(m[1]) : null;
}

// ความจุแบตเตอรี่เป็น Wh
// ลำดับความสำคัญ: ค่าที่ระบุไว้ตรง ๆ -> kWh -> คำนวณจาก W x ชั่วโมง -> null
function getBatteryWh(item) {
  if (!item) return null;

  const explicit = Number(item.batteryWh);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;

  const sources = [String(item.battery || ''), String(item.powerRaw || ''), String(item.stockNote || '')];

  // ระบุเป็น kWh เช่น '3.6kWh LFP power station'
  for (const text of sources) {
    const kwh = text.match(/(\d+(?:[.,]\d+)?)\s*kWh/i);
    if (kwh) {
      const value = Number(kwh[1].replace(',', '.'));
      if (Number.isFinite(value) && value > 0) return Math.round(value * 1000);
    }
  }

  // ระบุเป็น Wh ตรง ๆ เช่น '3600Wh capacity' หรือ '99Wh'
  for (const text of sources) {
    const wh = text.match(/(\d+(?:[.,]\d+)?)\s*Wh\b/i);
    if (wh) {
      const value = Number(wh[1].replace(',', '.'));
      if (Number.isFinite(value) && value > 0) return Math.round(value);
    }
  }

  // คำนวณจาก "วัตต์ที่กิน x ชั่วโมงที่ใช้งานได้" เช่น '15 W (20 H.)' -> 300 Wh
  const hours = runtimeHoursFromRaw(item);
  const watts = Number(item.power);
  if (hours && Number.isFinite(watts) && watts > 0) return Math.round(watts * hours);

  return null;
}

// กำลังไฟที่ "กิน" จริง — แหล่งจ่ายไฟไม่นับเป็นโหลด
function getPowerDraw(item) {
  if (isPowerSource(item)) return 0;
  const w = Number(item?.power);
  return Number.isFinite(w) ? w : 0;
}

// ประมาณชั่วโมงที่ใช้งานได้ ถ้าเอาแหล่งจ่ายไฟไปเลี้ยงโหลดที่กิน watts
function estimateRuntimeHours(totalWh, watts) {
  const w = Number(watts);
  const wh = Number(totalWh);
  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(wh) || wh <= 0) return null;
  return wh / w;
}

function formatWh(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '-';
  return n >= 1000 ? `${(n / 1000).toLocaleString('en-US', { maximumFractionDigits: 2 })} kWh` : `${Math.round(n)} Wh`;
}

function formatHours(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '-';
  if (n < 1) return `${Math.round(n * 60)} นาที`;
  const h = Math.floor(n);
  const m = Math.round((n - h) * 60);
  return m ? `${h} ชม. ${m} นาที` : `${h} ชม.`;
}

// ข้อความสำหรับแถว "กำลังไฟ" ในหน้า detail
// แหล่งจ่ายไฟ (แบตเตอรี่ / power station) แสดงเป็นความจุ Wh แทนวัตต์ที่กิน
function powerSpecText(item) {
  if (!item) return '-';
  const wh = getBatteryWh(item);

  if (isPowerSource(item)) {
    const raw = String(item.powerRaw || '').trim();
    return wh ? `${formatWh(wh)}${raw ? ` · ${raw}` : ''}` : (raw || 'ไม่ระบุความจุ (Wh)');
  }

  const base = String(item.powerRaw || '').trim()
    || (item.power != null ? `${item.power} W` : '-');
  // อุปกรณ์ที่มีแบตในตัว บอกความจุต่อท้ายเพื่อให้ประเมิน runtime ได้
  return wh && hasBuiltInBattery(item) ? `${base} · แบต ${formatWh(wh)}` : base;
}

// ข้อความสั้นสำหรับการ์ดในหน้ารายการ
function powerCardText(item) {
  if (!item) return '-';
  if (isPowerSource(item)) {
    const wh = getBatteryWh(item);
    return wh ? formatWh(wh) : 'ไม่ระบุ Wh';
  }
  return item.power != null ? `${item.power} W` : '-';
}

// กระแสที่ 220V — แหล่งจ่ายไฟไม่ใช่โหลด จึงไม่คำนวณให้
function currentAt220(item) {
  if (!item || isPowerSource(item)) return '-';
  const watts = getPowerDraw(item);
  return watts > 0 ? (watts / 220).toFixed(2) : '-';
}

function isRgbFixture(item) {
  const color = normalizeText(item?.color);
  return /(rgb|rgbw|rgbww|rgba|rgbaw|rgbma|rgblaw|rgbacl|rgbwa\+uv|rgb\+mint\+amber|full-rgb)/i.test(color);
}

function isBiColorFixture(item) {
  return /bi-?color/i.test(normalizeText(item?.color));
}

function colorTagStyleOf(item) {
  const explicit = normalizeText(item?.colorTagStyle);
  if (explicit === 'rainbow' || explicit === 'black') return explicit;
  return isRgbFixture(item) ? 'rainbow' : 'black';
}

function colorTagClass(item) {
  return colorTagStyleOf(item) === 'rainbow' ? 'badge-rgb' : 'bg-dark';
}

// ---- ตัวกรองแบบ "ติ๊กได้หลายตัว" (รอบ 13) ---------------------------------
// ผู้ใช้ขอเปลี่ยนจาก dropdown ทีละค่า เป็นติกรายการ จึงต้องรับค่าเป็น "ชุด" ได้
// กติกา: ติ๊กหลายตัวใน facet เดียวกัน = OR · คนละ facet = AND
// ค่าเดี่ยวแบบเดิม (string) ยังใช้ได้ทุกตัว — inventory.js และโค้ดเก่ายังเรียกอยู่
function asFilterList(value) {
  if (Array.isArray(value)) {
    return value.filter((v) => v !== '' && v !== null && v !== undefined).map((v) => String(v));
  }
  if (value === '' || value === null || value === undefined) return [];
  return [String(value)];
}

// ค่าของ item ต่อหนึ่ง facet — คืนเป็นชุดเพราะของชิ้นหนึ่งมีได้หลายค่า
// (เช่น category = 'LED (หัวไฟ, Control Box)' มี 2 tag · ของที่ทั้ง wireless และ crmx)
// ใช้ทั้งตอนกรองและตอนนับจำนวนข้างตัวเลือก
function facetValueOf(item, key) {
  const f = item || {};
  switch (key) {
    case 'categoryKey': {
      const k = itemCategoryKey(f);
      return k ? [k] : [];
    }
    case 'category': {
      // รวม "ทั้งสาย" ไว้ด้วย เพื่อให้ลิงก์เก่า/ค่าเก่าที่ยังส่งชื่อเต็มยังจับคู่ได้
      const full = String(f.category || '').trim();
      const parts = splitTagParts(f.category).map((t) => String(t).trim()).filter(Boolean);
      return [...new Set(full ? [full, ...parts] : parts)];
    }
    case 'brand':
      return f.brand ? [String(f.brand)] : [];
    case 'ip': {
      // เทียบด้วย "หัว tag" นอกวงเล็บ — 'IP65' กับ 'IP65 (ทั้งหัวไฟ, Control Box และสายเคเบิล)'
      // ต้องจัดเป็นกลุ่มเดียวกัน ไม่งั้น dropdown จะมีรายการซ้ำและเลือกแล้วไม่เจอ
      const t = shortTagText(f.ip);
      return t ? [t] : [];
    }
    case 'wireless': {
      const out = [];
      if (hasWireless(f)) out.push('yes');
      if (hasCrmx(f)) out.push('crmx');
      if (!hasWireless(f)) out.push('no');
      return out;
    }
    case 'color': {
      const out = [];
      if (isRgbFixture(f)) out.push('rgb');
      if (isBiColorFixture(f)) out.push('bicolor');
      return out;
    }
    case 'battery':
      return hasBattery(f) ? ['yes'] : [];
    case 'inStock':
      return getStockCount(f) > 0 ? ['yes'] : [];
    // ---- คีย์ของหน้าสถานะสต็อก (inventory.html) ----
    // หน้าเว็บแนบค่ามาให้ก่อนส่งเข้าตัวกรอง เพราะต้องอ่านยอดจองจริงของ "วันนี้"
    // จาก BookingStore ซึ่ง helper ตัวนี้ไม่มีทางไปถึง (และต้องไม่พังถ้ายังไม่ได้รัน SQL)
    case 'today':
      return f._todayState ? [String(f._todayState)] : [];
    case 'hasAcc':
      return Number(f._accCount || 0) > 0 ? ['yes'] : [];
    case 'noStockRecord':
      // ของที่ยังไม่ระบุจำนวน (stock ว่าง) จองไม่ได้อยู่แล้ว — หน้าสต็อกต้องตามหาเจอเร็ว ๆ
      return getStockCount(f) > 0 ? [] : ['yes'];
    default:
      return [];
  }
}

// แปลง state ของ js/facet-filter.js -> filters ของ filterFixtures()
// ทำเป็นตัวกลางตัวเดียวเพื่อทุกหน้า (คลัง · สต็อก · อุปกรณ์เสริม · Set Builder)
// จะได้กติกาเดียวกันจริง ๆ — เดิมแต่ละหน้าคัดลอก toFilters ไปเขียนเอง
// และพอเพิ่ม facet ใหม่ทีก็ต้องแก้ทุกหน้า (เคยลืมแก้จนตัวกรองใหม่นิ่งเฉย ๆ)
function filtersFromFacetState(state, opts) {
  const st = state || { q: '', facets: {}, nums: {} };
  const o = opts || {};
  const out = { q: st.q || '', includeHidden: !!o.includeHidden };
  Object.keys(st.facets || {}).forEach((k) => { out[k] = asFilterList(st.facets[k]); });
  Object.keys(st.nums || {}).forEach((k) => {
    const v = String(st.nums[k] === null || st.nums[k] === undefined ? '' : st.nums[k]).trim();
    if (v) out[k] = v;
  });
  return out;
}

// ตรวจว่า item ผ่าน "หนึ่ง facet" หรือไม่
function facetMatches(item, key, wanted) {
  const list = asFilterList(wanted);
  if (!list.length) return true;                 // ไม่ได้ติ๊กอะไรใน facet นี้ = ผ่านหมด
  const have = facetValueOf(item, key);
  return list.some((v) => have.includes(v));     // OR ภายใน facet เดียวกัน
}

// ignoreKey = ชื่อ facet ที่ "ข้ามไปก่อน" — ใช้ตอนนับจำนวนข้างตัวเลือก
// (ต้องนับจากผลของ facet อื่นทั้งหมด ไม่งั้นตัวเลขจะบอกว่ามีของทั้งที่เลือกแล้วหาไม่เจอ)
function filterFixtures(fixtures, filters, ignoreKey) {
  const f0 = filters || {};
  return (fixtures || []).filter((f) => {
    if (!f0.includeHidden && isHiddenItem(f)) return false;

    if (f0.q && ignoreKey !== 'q') {
      const accessoryText = Array.isArray(f.accessories) ? f.accessories.join(' ') : '';
      const hay = [
        f.id, f.brand, f.model, f.name, f.category, f.type, f.color, f.whiteLight,
        f.wireless, f.ip, f.stock, f.dimensions, f.battery, f.compatibleText, accessoryText,
      ].join(' ').toLowerCase();
      if (!hay.includes(normalizeText(f0.q))) return false;
    }

    // ชนิดข้อมูล (ตัวกรองเดิมของ inventory.html) — หน้าคลังถอดออกไปแล้วแต่ยังรับไว้
    if (f0.type && ignoreKey !== 'type' && inferItemType(f) !== f0.type) return false;

    if (ignoreKey !== 'categoryKey' && !facetMatches(f, 'categoryKey', f0.categoryKey)) return false;
    if (ignoreKey !== 'category' && !facetMatches(f, 'category', f0.category)) return false;
    if (ignoreKey !== 'brand' && !facetMatches(f, 'brand', f0.brand)) return false;
    if (ignoreKey !== 'ip' && !facetMatches(f, 'ip', f0.ip)) return false;
    if (ignoreKey !== 'wireless' && !facetMatches(f, 'wireless', f0.wireless)) return false;
    if (ignoreKey !== 'color' && !facetMatches(f, 'color', f0.color)) return false;
    if (ignoreKey !== 'battery' && !facetMatches(f, 'battery', f0.battery)) return false;
    if (ignoreKey !== 'inStock' && !facetMatches(f, 'inStock', f0.inStock)) return false;
    if (ignoreKey !== 'noStockRecord' && !facetMatches(f, 'noStockRecord', f0.noStockRecord)) return false;
    if (ignoreKey !== 'today' && !facetMatches(f, 'today', f0.today)) return false;
    if (ignoreKey !== 'hasAcc' && !facetMatches(f, 'hasAcc', f0.hasAcc)) return false;

    if (f0.maxWeight && ignoreKey !== 'maxWeight' && f.weight != null && f.weight > Number(f0.maxWeight)) return false;
    // ใช้กำลังไฟที่ "กิน" จริง — แหล่งจ่ายไฟไม่ใช่โหลด จึงไม่ควรถูกกรองออกด้วยเกณฑ์นี้
    // (เดิม EcoFlow DELTA Pro ที่ power=3600 โดนกรองทิ้งเมื่อค้น "ไม่เกิน 500W")
    if (f0.maxPower && ignoreKey !== 'maxPower' && getPowerDraw(f) > Number(f0.maxPower)) return false;
    return true;
  });
}

function buildAccessoriesCatalog(fixtures, baseAccessories = []) {
  const map = new Map();

  function keyOf(item) {
    return `${normalizeText(item.name || item.model)}__${normalizeText(item.brand)}`;
  }

  baseAccessories.forEach((item) => {
    const copy = JSON.parse(JSON.stringify(item));
    copy.compatibleWith = Array.isArray(copy.compatibleWith) ? copy.compatibleWith.slice() : [];
    map.set(keyOf(copy), copy);
  });

  fixtures.forEach((fixture) => {
    const list = Array.isArray(fixture.accessories) ? fixture.accessories : [];
    list.forEach((name) => {
      const key = `${normalizeText(name)}__${normalizeText(fixture.brand)}`;
      if (!map.has(key)) {
        map.set(key, {
          id: map.size + 1,
          name,
          brand: fixture.brand,
          category: 'Accessory',
          stock: null,
          image: fixture.image || '',
          pdfPage: fixture.pdfPage || null,
          compatibleWith: []
        });
      }
      const entry = map.get(key);
      if (!entry.compatibleWith.includes(fixture.id)) {
        entry.compatibleWith.push(fixture.id);
      }
    });
  });

  return [...map.values()]
    .map((item) => ({ ...item, compatibleWith: (item.compatibleWith || []).sort((a, b) => a - b) }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.brand || '').localeCompare(String(b.brand || '')));
}

function sortFixtures(fixtures, sortBy) {
  const arr = [...fixtures];
  switch (sortBy) {
    case "brand_asc":
      arr.sort((a, b) => a.brand.localeCompare(b.brand) || a.model.localeCompare(b.model));
      break;
    case "brand_desc":
      arr.sort((a, b) => b.brand.localeCompare(a.brand) || a.model.localeCompare(b.model));
      break;
    case "model_desc":
      arr.sort((a, b) => b.model.localeCompare(a.model));
      break;
    case "power":
    case "power_asc":
      arr.sort((a, b) => (a.power ?? 0) - (b.power ?? 0) || a.model.localeCompare(b.model));
      break;
    case "power_desc":
      arr.sort((a, b) => (b.power ?? 0) - (a.power ?? 0) || a.model.localeCompare(b.model));
      break;
    case "weight":
    case "weight_asc":
      arr.sort((a, b) => (a.weight ?? 0) - (b.weight ?? 0) || a.model.localeCompare(b.model));
      break;
    case "weight_desc":
      arr.sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || a.model.localeCompare(b.model));
      break;
    case "stock":
    case "stock_desc":
      arr.sort((a, b) => getStockCount(b) - getStockCount(a) || a.model.localeCompare(b.model));
      break;
    case "stock_asc":
      arr.sort((a, b) => getStockCount(a) - getStockCount(b) || a.model.localeCompare(b.model));
      break;
    case "model":
    case "model_asc":
      arr.sort((a, b) => a.model.localeCompare(b.model));
      break;
    default:
      break;
  }
  return arr;
}
