// js/item-groups.js
// ---------------------------------------------------------------------------
// "หมวดหมู่" ของในคลัง — admin เพิ่ม / แก้ชื่อ / ลบ ได้เองจากหน้าเว็บ
//
// หมวดตั้งต้น: ไฟ · อุปกรณ์ไฟ (Stands & Lighting Support) · กริป · ริก · กล้อง · อื่น ๆ
//
// หลักที่ต้องเข้าใจก่อน (สำคัญมาก):
//   หมวดหมู่เป็นแค่ "ป้ายจัดกลุ่มบนหน้าจอ" ไม่ใช่ชนิดของในฐานข้อมูล
//   ตาราง booking_items มี CHECK constraint รับ item_type ได้แค่ 'fixture' | 'accessory'
//   และความหมายของมันคือ "แถวนี้มาจากตารางไหน" —
//     'fixture'   = แถวจากตาราง public.fixtures
//     'accessory' = แถวจากตาราง public.accessories
//   ดังนั้นของทุกหมวด (รวมทั้งขาตั้ง กริป ริก กล้อง) ยังจองด้วย item_type เดิม
//   → ไม่ต้องแก้ constraint / trigger / policy / ฟังก์ชันนับจำนวนคงเหลือเลยสักตัว
//
// การจัดหมวดมี 3 ชั้น ชั้นบนชนะชั้นล่าง:
//   1) category_key  — admin ย้ายหมวดให้รายชิ้นจากการ์ด (คอลัมน์ใน fixtures/accessories)
//   2) คำพ้อง        — เดาจาก fixtures.type หรือ accessories.category (ALIASES ข้างล่าง)
//   3) ค่าตั้งต้น    — ของจากตาราง fixtures = "ไฟ" · ของจากตาราง accessories = "อุปกรณ์ไฟ"
//
// เพราะมีชั้นที่ 2 กับ 3 รองรับ ข้อมูลเดิมทั้ง 138 แถวจึงจัดหมวดได้ถูกโดยไม่ต้องแก้สักแถว
// และ "ลบหมวด" ไม่มีทางทำของหาย — ถ้า category_key ชี้ไปหมวดที่ไม่มีแล้ว
// ระบบถือว่าไม่มี override แล้วถอยลงไปใช้ชั้นที่ 2
//
// ดู schema ได้ที่ supabase/migration-2026-12-03g-item-categories.sql
// ---------------------------------------------------------------------------
window.ItemGroups = (function () {
  'use strict';

  // หมวดตั้งต้น — ใช้ตอนยังไม่ได้โหลดจากฐานข้อมูล (ออฟไลน์ / โหมดตัวอย่าง /
  // ตาราง item_categories ยังไม่ถูกสร้าง) และใช้ตั้งต้นตอนสร้างตารางครั้งแรก
  // ต้องมี labelEn ครบทุกหมวด ไม่งั้นโหมด ENG จะเหลือภาษาไทยค้างบนจอ
  const FALLBACK = [
    { key: 'light',   labelTh: 'ไฟ',        labelEn: 'Lights',                    sortOrder: 10 },
    { key: 'support', labelTh: 'อุปกรณ์ไฟ', labelEn: 'Stands & Lighting Support', sortOrder: 20 },
    { key: 'grip',    labelTh: 'กริป',      labelEn: 'Grip',                      sortOrder: 30 },
    { key: 'rig',     labelTh: 'ริก',       labelEn: 'Rigging',                   sortOrder: 40 },
    { key: 'camera',  labelTh: 'กล้อง',     labelEn: 'Camera',                    sortOrder: 50 },
    // 'other' ต้องมีเสมอ — เป็นที่รองของที่จับหมวดไม่ได้
    { key: 'other',   labelTh: 'อื่น ๆ',    labelEn: 'Other',                     sortOrder: 900 },
  ];

  // คำที่ยอมรับว่าหมายถึงหมวดเดียวกัน — พิมพ์ไทยหรืออังกฤษ ตัวพิมพ์ใหญ่เล็ก
  // เว้นวรรคเกิน หรือมีขีดคั่น ก็จับเข้าหมวดเดียวกันได้หมด
  // admin เพิ่มหมวดใหม่ได้เองจากหน้าเว็บ ถ้าอยากให้มีคำพ้องของตัวเองด้วย
  // ให้พิมพ์คำนั้นเป็น "ชนิด" (type/category) ของของชิ้นนั้น แล้วเพิ่มคำไว้ตรงนี้
  // ---- ตารางคำพ้อง -----------------------------------------------------------
  // รอบ 13: ผู้ใช้จัดเขตใหม่ —
  //   "ของอิเล็กทอนิคจะเป็นหมวด ไฟ"  -> ตัวควบคุม/DMX/แบตเตอรี่/ภาคจ่ายไฟ/ดิเมอร์
  //   + อุปกรณ์แต่งแสงที่ติดกับโคม    -> diffuser/reflector/fresnel/barn door/softbox/
  //                                      grid/dome/lens/yoke/สาย/เคส/ตัวต่อ
  //   "อุปกรณ์ไฟจะเป็นของจำพวก ขาไฟ" -> เหลือแต่ของที่ใช้ "ประคอง/ตั้ง/ยึด" ไฟจริง ๆ
  // ส่วนหมวด "กริป" ผู้ใช้เลือกให้คงเดิมไว้ แล้ว admin ย้ายรายชิ้นเองจากการ์ด
  // (จึงยังไม่ย้าย sandbag/flag/clamp ออกจากกริปให้อัตโนมัติ)
  const ALIASES = {
    light: [
      // --- ตัวเปล่งแสง ---
      'fixture', 'fixtures', 'light', 'lights', 'lamp', 'head', 'ไฟ', 'หัวไฟ', 'โคม',
      'cob', 'panel', 'mat panel', 'fresnel', 'fresnel/cob', 'tube', 'par', 'ellipsoidal',
      'bulb', 'pocket light', 'battery par', 'battery panel', 'led',
      // --- อิเล็กทรอนิค: ควบคุมสัญญาณ / ไฟเลี้ยง / ดิมเมอร์ ---
      'controller', 'controllers', 'control panel', 'dmx control', 'dmx', 'transmitter',
      'receiver', 'skylink', 'console', 'ตัวควบคุม', 'เครื่องควบคุม',
      'wireless control', 'wireless dmx transmitter',
      'battery', 'batteries', 'battery plate', 'dual np-f battery plate', 'แบต', 'แบตเตอรี่',
      'power', 'power station', 'power supply', 'powerbox', 'psu', 'ไฟสำรอง',
      'v mount', 'v-mount', 'vlock', 'charger', 'charging case', 'energy source', 'juice box',
      'dimmer', 'accessory - dimmer', 'ballast',
      // --- อุปกรณ์แต่งแสง / ของติดโคม ---
      'accessory', 'accessories', 'อุปกรณ์เสริม', 'lantern', 'chimera', 'chimera panel lantern',
      'softbox', 'light dome', 'dome', 'x21 dome', 'reflector', 'hyper reflector',
      'reflector kit', 'standard reflector', 'diffuser', 'diffusion', 'diffusion panel',
      'barn door', 'barn doors', 'grid', 'control grid', 'snapgrid', 'louver', 'lens',
      'lens kit', 'secondary lens kit', 'optic', 'projection optic', 'spotlight',
      'spotlight mini zoom', 'spotlight max', 'zoom', 'iris', 'snoot', 'hood',
      'modifier', 'modifiers', 'light modifier', 'light modifiers', 'gel', 'filter', 'sock',
      'yoke', 'removable yoke', 'pole-operated yoke', 'mount', 'magnet mount', 'litemount',
      'bowens mount adapter', 'adapter', 'adapter disk', 's60 adapter',
      'cable', 'extension cable', 'head cable', 'power cable', 'data cable',
      'pdx extension cable', 'd-tap power cable', '5-pin head cable',
      'metal frame', 'rain cover', 'protection cover', 'waterproof protection cover', 'cover',
      'case', 'carrying case', 'rolling carrying case', 'kit case', 'dm g dash 8-light kit case',
      'lamp socket', 'socket', 'fresnel 2x', 'cf4 fresnel', 'cf12 fresnel',
      'motorized f14 fresnel', 'motorised f14 fresnel',
    ],
    support: [
      // ของที่ใช้ตั้ง/ประคอง/ยึดไฟ — ผู้ใช้ระบุตรง ๆ ว่า "ขาไฟ" อยู่หมวดนี้
      'stand', 'stands', 'light stand', 'lighting stand', 'lamp stand', 'floor stand',
      'ขาตั้ง', 'ขาตั้งไฟ', 'ขาไฟ', 'อุปกรณ์ไฟ', 'อุปกรณ์ประคอง',
      'tripod', 'c-stand', 'c stand', 'cstand', 'century stand', 'crank', 'crank stand',
      'crank-up', 'wind up', 'wind-up', 'baby stand', 'combo stand', 'boom stand',
      'riser', 'leg', 'stand leg', 'turtle base', 'flexbase', 'kickstand', 'baby pin',
      'baby pin 1/4"', 'overhead kit',
    ],
    grip: [
      'grip', 'grips', 'grip gear', 'grip equipment', 'กริป', 'อุปกรณ์กริป', 'ของกริป',
      'flag', 'flags', 'cutter', 'floppy', 'sandbag', 'sand bag', 'sandbags', 'ถุงทราย',
      'clamp', 'clamps', 'grip arm', 'boom arm', 'magic arm', 'cardellini',
      'diffusion frame', 'frame set', 'blackout', 'black out',
    ],
    rig: [
      'rig', 'rigs', 'rigging', 'ริก', 'ขาแขวน', 'ราว', 'ทรัส', 'truss', 'sling',
      'safety', 'safety chain', 'motor', 'hook', 'coupler', 'spigot', 'bracket',
      'pipe', 'drop pole', 'wall spreader',
    ],
    camera: [
      'camera', 'cameras', 'cam', 'cine camera', 'dslr', 'mirrorless', 'lens', 'lenses',
      'กล้อง', 'เลนส์', 'monitor', 'recorder', 'matte box', 'follow focus', 'media',
      'card reader', 'v-mount plate',
    ],
    // 'other' จงใจไม่มีคำพ้อง — เป็นที่รองเมื่อ admin เลือกให้เองเท่านั้น
  };

  const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function norm(value) {
    return String(value === null || value === undefined ? '' : value)
      .toLowerCase()
      .replace(/[\u00a0\s]+/g, ' ')
      .trim();
  }

  // ---- สถานะ ----------------------------------------------------------------
  let cats = FALLBACK.map((c) => ({ ...c, fromDb: false }));
  let loaded = false;
  let loading = null;
  let lastError = null;
  // แคชตารางคำพ้องที่เรียง "คำยาว -> คำสั้น" แล้ว (ดู buildAliasIndex)
  // ต้องล้างทุกครั้งที่ cats เปลี่ยน เพราะลำดับหมวดใช้ตัดสินกรณีที่คำยาวเท่ากัน
  let aliasIndex = null;

  function tableName() {
    return (typeof window !== 'undefined' && window.SUPABASE_TABLES
      && window.SUPABASE_TABLES.itemCategories) || 'item_categories';
  }

  function isKnown(key) {
    const k = norm(key);
    return !!k && cats.some((c) => c.key === k);
  }

  function list() {
    return cats.map((c) => ({ ...c }));
  }

  function byKey(key) {
    const k = norm(key);
    return cats.find((c) => c.key === k) || null;
  }

  function sortByOrder(rows) {
    aliasIndex = null;   // ลำดับหมวดเปลี่ยน -> คำยาวเท่ากันจะชนะไม่เหมือนเดิม
    return rows.slice().sort((a, b) => (Number(a.sortOrder) - Number(b.sortOrder))
      || String(a.key).localeCompare(String(b.key)));
  }

  function normalizeRow(r) {
    const key = norm(r.key);
    if (!key) return null;
    return {
      key,
      labelTh: String(r.label_th === null || r.label_th === undefined ? '' : r.label_th).trim() || key,
      labelEn: String(r.label_en === null || r.label_en === undefined ? '' : r.label_en).trim(),
      sortOrder: Number.isFinite(Number(r.sort_order)) ? Number(r.sort_order) : 100,
      fromDb: true,
    };
  }

  // โหลดหมวดจากฐานข้อมูล — ห้าม reject เด็ดขาด
  // ถ้าอ่านไม่ได้ (ออฟไลน์ / ยังไม่ได้รัน SQL / โหมดตัวอย่าง) ก็ใช้หมวดตั้งต้นต่อ
  // เว็บต้องไม่พังเพราะเรื่องป้ายจัดกลุ่ม
  async function load(force) {
    if (loaded && !force) return cats;
    if (loading && !force) return loading;
    const sb = (typeof window !== 'undefined') ? window.sb : null;
    if (!sb || typeof sb.from !== 'function') { lastError = 'window.sb ไม่พร้อมใช้งาน'; return cats; }

    loading = (async () => {
      try {
        const { data, error } = await sb.from(tableName()).select('*');
        if (error) throw error;
        const rows = (Array.isArray(data) ? data : []).map(normalizeRow).filter(Boolean);
        if (!rows.length) throw new Error('ตารางหมวดว่างเปล่า');
        // 'other' ต้องมีอยู่เสมอ ถ้าในฐานข้อมูลไม่มี (admin ลบไป) ให้เติมกลับเอง
        // เพราะเป็นที่รองของที่จับหมวดไม่ได้ — ถ้าขาด ของจะไปกองรวมใน "ไฟ" ซึ่งเป็นปัญหาเดิม
        if (!rows.some((r) => r.key === 'other')) {
          const fb = FALLBACK.find((c) => c.key === 'other');
          rows.push({ ...fb, fromDb: false });
        }
        cats = sortByOrder(rows);
        loaded = true;
        lastError = null;
      } catch (err) {
        // คงหมวดตั้งต้นไว้ แล้วจำเหตุผลไว้ให้หน้า admin โชว์
        lastError = (err && err.message) || String(err || 'โหลดหมวดไม่สำเร็จ');
        loaded = false;
      } finally {
        loading = null;
      }
      return cats;
    })();
    return loading;
  }

  let readyPromise = null;
  // await ตัวนี้ก่อนเรนเดอร์รายการของ — จะได้ป้ายหมวดที่ admin ตั้งไว้ ไม่ใช่ค่าตั้งต้น
  function ready() {
    if (!readyPromise) {
      readyPromise = load().then(() => cats).catch(() => cats);
    }
    return readyPromise;
  }

  // เรียกหลังเพิ่ม/แก้/ลบหมวด เพื่อให้ครั้งต่อไปโหลดใหม่
  function invalidate() {
    aliasIndex = null;
    loaded = false;
    readyPromise = null;
  }

  // ---- จัดหมวด --------------------------------------------------------------
  // คืน key ของหมวดที่ข้อความนี้หมายถึง หรือ null ถ้าไม่เข้าคำพ้องไหนเลย
  //   1) ตรงตัวเป๊ะ ๆ ก่อน ('ขาตั้งไฟ' → support)
  //   2) ถ้าไม่ตรง ให้หาคำพ้องที่โผล่เป็น "คำหนึ่งคำ" ('Grip / Flag Set' → grip)
  //      ที่ต้องเป็นคำเต็มเพราะกันคำสั้น ๆ ไปโผล่กลางคำอื่นแล้วจัดหมวดผิด
  //      เช่น "standard" ต้องไม่กลายเป็นขาตั้ง และ "gripping tape" ต้องไม่กลายเป็นกริป
  // ตารางคำพ้องทั้งหมด เรียงจาก "คำยาว -> คำสั้น" ไว้ล่วงหน้า (สร้างครั้งเดียว)
  // จำเป็นเพราะคำสั้นซ้อนอยู่ในคำยาว เช่น
  //   'lighting stand'  มี 'light' ของหมวดไฟซ้อนอยู่  -> ต้องให้คำยาวชนะ ไม่งั้นขาตั้งไฟกลายเป็นไฟ
  //   'v-mount plate'   มี 'mount' ของหมวดไฟซ้อนอยู่   -> ต้องได้กล้อง
  //   'motorized f14 fresnel' มี 'motor' ของริกซ้อนอยู่ -> ต้องได้ไฟ
  // ถ้าวนตามลำดับหมวด (ไฟมาก่อนเสมอ) ของสามชิ้นข้างบนจะเข้าหมวดผิดหมด
  function buildAliasIndex() {
    const rows = [];
    const known = {};
    cats.forEach((c) => { known[c.key] = true; });
    Object.keys(ALIASES).forEach((key) => {
      // ★ ข้ามหมวดที่ไม่มีอยู่ในรายการตอนนี้ — admin ลบหมวดได้เองจากหน้าเว็บ
      //   ถ้ายังเดาไปหามันอยู่ จะได้ key ที่ไม่มีป้าย/ไม่มีในตัวเลือกกรอง
      //   = ของชิ้นนั้นโผล่เป็นชื่อ key ดิบ ๆ บนจอ และกรองหาไม่เจอ
      //   ให้ถอยลงไปใช้ค่าตั้งต้น (ไฟ) ดีกว่า ซึ่งคือกติกา "ลบหมวดแล้วของต้องไม่หาย"
      if (!known[key]) return;
      (ALIASES[key] || []).forEach((a) => {
        const word = norm(a);
        if (!word) return;
        rows.push({ word, key, re: new RegExp(`(^|[^a-z0-9ก-๙])${escapeRe(word)}([^a-z0-9ก-๙]|$)`) });
      });
    });
    // คำยาวก่อน · ความยาวเท่ากันให้เรียงตามลำดับหมวด (cats) เพื่อผลลัพธ์ที่คาดเดาได้
    const order = {};
    cats.forEach((c, i) => { order[c.key] = i; });
    rows.sort((a, b) => (b.word.length - a.word.length)
      || ((order[a.key] === undefined ? 99 : order[a.key]) - (order[b.key] === undefined ? 99 : order[b.key])));
    aliasIndex = rows;
    return rows;
  }

  function categoryFromText(text) {
    const t = norm(text);
    if (!t) return null;
    const rows = aliasIndex || buildAliasIndex();
    // 1) ตรงทั้งคำก่อน — เร็วสุดและแน่นอนสุด
    for (const r of rows) if (r.word === t) return r.key;
    // 2) คำพ้องที่ "ยาวที่สุด" ซึ่งโผล่เป็นคำเต็ม ๆ ในข้อความ (จับเฉพาะทั้งคำ
    //    จึงไม่เอา 'standard' ไปเป็นขาตั้ง หรือ 'gripping tape' ไปเป็นกริป)
    for (const r of rows) if (r.re.test(t)) return r.key;
    return null;
  }

  // ค่าตั้งต้นตามตารางที่ของชิ้นนั้นอยู่ (item_type = ชื่อตาราง ไม่ใช่ชนิดของ)
  // รอบ 13: ตาราง accessories เปลี่ยนค่าตั้งต้นจาก 'support' เป็น 'light'
  // เพราะของจริงทั้ง 72 รายการเป็นของติดโคม (diffuser · reflector · fresnel · barn door ·
  // softbox · grid · dome · lens · yoke · สาย · เคส · PSU · dimmer · controller)
  // ไม่มีขาตั้ง/ถุงทรายอยู่เลย — อุปกรณ์ไฟจึงเหลือเฉพาะของที่เดาจากคำว่า stand ได้จริง ๆ
  function baseCategory(itemType) {
    return 'light';
  }

  // ฟังก์ชันหลัก: ของหนึ่งชิ้นอยู่หมวดไหน
  //   categoryKey = คอลัมน์ที่ admin ย้ายให้รายชิ้น (ชนะเสมอ ถ้าหมวดนั้นยังมีอยู่)
  //   subType     = fixtures.type หรือ accessories.category (ใช้เดาผ่านคำพ้อง)
  //   itemType    = 'fixture' | 'accessory' (= แถวมาจากตารางไหน) ใช้เป็นค่าตั้งต้น
  function categoryOf(itemType, subType, categoryKey) {
    const ck = norm(categoryKey);
    if (ck && isKnown(ck)) return ck;      // 1) admin กำหนดเอง
    const guessed = categoryFromText(subType);
    if (guessed) return guessed;           // 2) เดาจากชนิด/หมวดเดิม
    return baseCategory(itemType);         // 3) ค่าตั้งต้นของตารางนั้น
  }

  // รับของเป็นก้อนเดียว — อ่านได้ทั้งชื่อฟิลด์ของเว็บ (camelCase) และของฐานข้อมูล (snake_case)
  function categoryOfItem(item) {
    if (!item) return 'light';
    return categoryOf(
      item.itemType || item.item_type,
      item.subType || item.sub_type || item.type || item.category,
      item.categoryKey || item.category_key,
    );
  }

  // ภาษาที่กำลังแสดงอยู่ — ป้ายหมวดแปลตรงนี้เลย ไม่ต้องพึ่งพจนานุกรม i18n
  // เพราะ admin เพิ่มหมวดใหม่ได้เองตลอดเวลา (พจนานุกรมตามไม่ทันอยู่แล้ว)
  function currentLang() {
    const I = (typeof window !== 'undefined') ? window.I18N : null;
    try { if (I && typeof I.isEn === 'function') return I.isEn() ? 'en' : 'th'; } catch (e) { /* ใช้ไทย */ }
    return 'th';
  }

  function label(key, lang) {
    const c = byKey(key);
    const want = lang || currentLang();
    if (!c) return String(key || '');
    if (want === 'en') return c.labelEn || c.labelTh;
    return c.labelTh || c.labelEn || c.key;
  }

  // ป้ายภาษาอังกฤษสั้น ๆ (ใช้ตอนต้องแสดงเป็นโค้ด เช่นใน export)
  function badge(key) {
    const c = byKey(key);
    return c ? (c.labelEn || c.labelTh) : String(key || '');
  }

  // แบ่งรายการทั้งคลังออกเป็นหมวด ๆ ตามลำดับที่กำหนด
  // หมวดที่ไม่มีของสักชิ้นจะไม่ถูกส่งคืน → ไม่มีแท็บเปล่าให้กดแล้วเจอ "ไม่พบรายการ"
  function groupCatalogue(items) {
    const src = Array.isArray(items) ? items : [];
    const out = [];
    cats.forEach((c) => {
      const rows = src.filter((it) => categoryOfItem(it) === c.key);
      if (!rows.length) return;
      out.push({ key: c.key, th: c.labelTh, en: c.labelEn || c.labelTh, count: rows.length, items: rows });
    });
    // ของที่หลุดไปอยู่หมวดนอกรายการ (ไม่ควรเกิด) ก็ต่อท้ายไว้ให้ไม่หายไปจากจอ
    const seen = new Set(out.map((o) => o.key));
    src.forEach((it) => {
      const k = categoryOfItem(it);
      if (seen.has(k)) return;
      seen.add(k);
      const rows = src.filter((x) => categoryOfItem(x) === k);
      out.push({ key: k, th: k, en: k, count: rows.length, items: rows });
    });
    return out;
  }

  // ---- admin จัดการหมวด (+ / − / แก้ชื่อ / ย้ายลำดับ) -------------------------
  function canManage() {
    const A = (typeof window !== 'undefined') ? window.AdminAuth : null;
    try { return !!(A && typeof A.getRole === 'function' && A.getRole() === 'admin'); } catch (e) { return false; }
  }

  // ทำ key ให้ปลอดภัย: ตัวพิมพ์เล็ก อังกฤษ/ตัวเลข/ขีดเท่านั้น (เพราะ key ถูกใช้เป็น
  // data-tab ใน DOM และเป็นค่าในคอลัมน์ category_key ของหลายตาราง)
  function slugify(text) {
    const s = norm(text).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return s.slice(0, 40);
  }

  function fail(short, detail, hint) {
    return { ok: false, error: { short, detail: detail || '', hint: hint || '' } };
  }

  async function write(run) {
    const sb = (typeof window !== 'undefined') ? window.sb : null;
    if (!sb || typeof sb.from !== 'function') return fail('ยังเชื่อมต่อ Supabase ไม่ได้', 'window.sb ไม่มี', 'ตรวจ js/supabase-config.js');
    if (!canManage()) return fail('ต้องเป็น admin', 'บัญชีนี้ไม่มีสิทธิ์จัดการหมวด', 'เข้าระบบด้วยบัญชี admin แล้วลองใหม่');
    try {
      return await run(sb);
    } catch (err) {
      const msg = (err && err.message) || String(err || '');
      if (/row-level security|42501|permission denied/i.test(msg)) {
        return fail('ฐานข้อมูลไม่อนุญาตให้เขียน', msg, 'ตรวจ policy "admin write categories" ใน migration-2026-12-03g');
      }
      if (/does not exist|42P01/i.test(msg)) {
        return fail('ยังไม่มีตารางหมวดหมู่ในฐานข้อมูล', msg, 'รัน supabase/migration-2026-12-03g-item-categories.sql ก่อน');
      }
      return fail('บันทึกไม่สำเร็จ', msg);
    }
  }

  // เพิ่มหมวดใหม่ — ต้องมีชื่อไทย ส่วนชื่ออังกฤษถ้าเว้นไว้จะเอาชื่อไทยไปแสดงในโหมด ENG
  async function create(input) {
    const labelTh = String((input && input.labelTh) || '').trim();
    const labelEn = String((input && (input.labelEn || input.label_en)) || '').trim();
    if (!labelTh) return fail('ต้องใส่ชื่อหมวดภาษาไทย', '', 'เช่น "เสียง" หรือ "ขาตั้งไฟ"');
    const key = norm(input && input.key) || slugify(labelEn || labelTh);
    if (!key) return fail('ตั้ง key อัตโนมัติไม่ได้', `จากชื่อ "${labelTh}"`, 'กรอก key เป็นภาษาอังกฤษเอง เช่น sound');
    if (isKnown(key)) return fail('มีหมวดนี้แล้ว', `key "${key}" ถูกใช้อยู่`, 'ใช้ชื่ออื่น หรือแก้หมวดเดิม');

    return write(async (sb) => {
      const maxOrder = cats.reduce((m, c) => Math.max(m, Number(c.sortOrder) || 0), 0);
      const order = Number.isFinite(Number(input && input.sortOrder))
        ? Number(input.sortOrder)
        // หมวดใหม่ไปต่อท้าย แต่ต้องอยู่ก่อน "อื่น ๆ" เสมอ (อื่น ๆ เป็นที่รอง ไม่ใช่ที่แสดงหลัก)
        : Math.min(maxOrder + 10, 890);
      const row = { key, label_th: labelTh, label_en: labelEn || labelTh, sort_order: order };
      const { data, error } = await sb.from(tableName()).insert(row).select();
      if (error) throw error;
      const added = normalizeRow((Array.isArray(data) ? data[0] : null) || row);
      if (added) cats = sortByOrder(cats.concat([added]));
      loaded = true;
      return { ok: true, category: added };
    });
  }

  // แก้ชื่อ / ลำดับ — key ไม่เปลี่ยน เพราะของหลายชิ้นจำ key นี้อยู่
  async function rename(key, input) {
    const k = norm(key);
    if (!isKnown(k)) return fail('ไม่พบหมวดนี้', `key "${key}"`, 'โหลดใหม่แล้วลองอีกครั้ง');
    const labelTh = String((input && input.labelTh) || '').trim();
    const labelEn = String((input && (input.labelEn || input.label_en)) || '').trim();
    if (!labelTh) return fail('ต้องใส่ชื่อหมวดภาษาไทย', '', 'ถ้าไม่อยากเปลี่ยนชื่อ ให้กดปิดแทน');

    return write(async (sb) => {
      const patch = { label_th: labelTh, updated_at: new Date().toISOString() };
      if (labelEn) patch.label_en = labelEn;
      if (Number.isFinite(Number(input && input.sortOrder))) patch.sort_order = Number(input.sortOrder);
      const { error } = await sb.from(tableName()).update(patch).eq('key', k);
      if (error) throw error;
      const cur = byKey(k) || { key: k, fromDb: true };
      cur.labelTh = labelTh;
      if (labelEn) cur.labelEn = labelEn;
      if (patch.sort_order !== undefined) cur.sortOrder = patch.sort_order;
      cats = sortByOrder(cats.map((c) => (c.key === k ? { ...c, ...cur } : c)));
      return { ok: true, category: byKey(k) };
    });
  }

  // ลบหมวด — ของที่อยู่ในหมวดนี้ "ไม่หาย" แค่ถอยกลับไปใช้หมวดที่ระบบเดาให้
  // (ดูคำอธิบายเรื่อง 3 ชั้นข้างบนสุดของไฟล์)
  async function remove(key) {
    const k = norm(key);
    if (!isKnown(k)) return fail('ไม่พบหมวดนี้', `key "${key}"`, '');
    if (k === 'other') {
      return fail('ลบหมวด "อื่น ๆ" ไม่ได้', 'เป็นที่รองของที่จับหมวดไม่ได้', 'ถ้าลบ ของที่ไม่รู้จักจะไปกองรวมในหมวดไฟ ซึ่งเป็นปัญหาเดิม');
    }
    return write(async (sb) => {
      const { error } = await sb.from(tableName()).delete().eq('key', k);
      if (error) throw error;
      aliasIndex = null;
      cats = cats.filter((c) => c.key !== k);
      return { ok: true, removed: k };
    });
  }

  // เลื่อนลำดับ (ขึ้น/ลง) — ใช้จัดเรียงแท็บในใบจอง
  async function reorder(key, direction) {
    const k = norm(key);
    const idx = cats.findIndex((c) => c.key === k);
    if (idx < 0) return fail('ไม่พบหมวดนี้', `key "${key}"`, '');
    const swap = direction === 'up' ? idx - 1 : idx + 1;
    if (swap < 0 || swap >= cats.length) return fail('เลื่อนต่อไม่ได้', 'สุดปลายรายการแล้ว', '');
    return write(async (sb) => {
      const a = cats[idx];
      const b = cats[swap];
      // สลับค่า sort_order ของสองแถว ถ้าเท่ากันอยู่ก่อนให้เว้นห่างกัน 10
      const oa = Number(a.sortOrder) || 0;
      const ob = Number(b.sortOrder) || 0;
      const na = oa === ob ? ob + (direction === 'up' ? -10 : 10) : ob;
      const nb = oa === ob ? oa + (direction === 'up' ? 10 : -10) : oa;
      const { error } = await sb.from(tableName()).update({ sort_order: na }).eq('key', a.key);
      if (error) throw error;
      const r2 = await sb.from(tableName()).update({ sort_order: nb }).eq('key', b.key);
      if (r2.error) throw r2.error;
      cats = sortByOrder(cats.map((c) => {
        if (c.key === a.key) return { ...c, sortOrder: na };
        if (c.key === b.key) return { ...c, sortOrder: nb };
        return c;
      }));
      return { ok: true, order: cats.map((c) => c.key) };
    });
  }

  return {
    // ค่าคงที่
    FALLBACK,
    ALIASES,
    // อ่านสถานะ
    list,
    byKey,
    isKnown,
    loaded: () => loaded,
    lastError: () => lastError,
    canManage,
    // โหลด
    load,
    ready,
    invalidate,
    tableName,
    // จัดหมวด
    norm,
    slugify,
    categoryFromText,
    categoryOf,
    categoryOfItem,
    baseCategory,
    label,
    badge,
    currentLang,
    groupCatalogue,
    // admin จัดการหมวด
    create,
    rename,
    remove,
    reorder,
    // ชื่อเดิมที่ยังมีโค้ด/ชุดตรวจเรียกอยู่ — ชี้ไปฟังก์ชันใหม่ให้หมด
    groupFromText: categoryFromText,
    groupOf: categoryOf,
    groupOfItem: categoryOfItem,
    baseGroup: baseCategory,
    group: byKey,
    get GROUPS() { return cats.map((c) => ({ key: c.key, th: c.labelTh, en: c.labelEn || c.labelTh, badge: c.labelEn || c.labelTh })); },
    // ภายใน — เปิดให้ชุดตรวจ (ต้องเป็น getter เพราะ cats ถูกแทนที่ทั้งก้อนตอนโหลด/แก้)
    get _state() { return { cats: cats.map((c) => ({ ...c })), loaded, lastError }; },
  };
})();
