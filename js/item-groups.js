// js/item-groups.js
// ---------------------------------------------------------------------------
// "กลุ่มของ" ในคลัง — ตัวกลางที่ทำให้ ขาตั้งไฟ / อุปกรณ์กริป ไม่ไปปนกับรายการไฟ
//
// หลักที่ต้องเข้าใจก่อน (สำคัญมาก):
//   กลุ่มเหล่านี้เป็นแค่ "ป้ายจัดกลุ่มบนหน้าจอ" ไม่ใช่ชนิดของในฐานข้อมูล
//   ตาราง booking_items มี CHECK constraint รับ item_type ได้แค่ 'fixture' | 'accessory'
//   และความหมายของมันคือ "แถวนี้มาจากตารางไหน" —
//     'fixture'   = แถวจากตาราง public.fixtures
//     'accessory' = แถวจากตาราง public.accessories
//
//   ดังนั้นขาตั้งไฟกับอุปกรณ์กริปจึงเก็บในตาราง fixtures ตามเดิม
//   เพียงแต่ใส่คอลัมน์ type = 'stand' หรือ 'grip' (คอลัมน์นี้ไม่มี CHECK จึงเพิ่มค่าได้เลย)
//   ตอนจองก็ยังส่ง item_type = 'fixture' → ไม่ต้องแก้ constraint / trigger / policy / view
//   ที่ใช้คำนวณจำนวนคงเหลือเลยสักอย่างเดียว
//
// ข้อมูลที่ใช้จัดกลุ่มมาจากคอลัมน์เดียว:
//   ตาราง fixtures    → type      (fixture / controller / power / accessory / stand / grip)
//   ตาราง accessories → category  (ตารางนี้ไม่มีคอลัมน์ type)
// ทั้งสองถูกส่งออกมาเป็น v_item_stock.sub_type ให้หน้าเว็บอ่าน
// ---------------------------------------------------------------------------
window.ItemGroups = (function () {
  'use strict';

  // ลำดับในอาเรย์นี้ = ลำดับแท็บซ้ายไปขวา (กลุ่มที่ใช้บ่อยขึ้นก่อน)
  // th/en ใช้เป็นป้ายบนแท็บใบจองและบนการ์ดในหน้าคลัง
  const GROUPS = [
    { key: 'fixture',    th: 'ไฟ',           en: 'Lights',     badge: 'Fixture' },
    { key: 'stand',      th: 'ขาตั้งไฟ',     en: 'Stands',     badge: 'Stand' },
    { key: 'grip',       th: 'อุปกรณ์กริป',  en: 'Grip',       badge: 'Grip' },
    { key: 'controller', th: 'ตัวควบคุม',    en: 'Controllers', badge: 'Controller' },
    { key: 'power',      th: 'แบตเตอรี่',    en: 'Power',      badge: 'Power' },
    { key: 'accessory',  th: 'อุปกรณ์เสริม', en: 'Accessories', badge: 'Accessory' },
  ];

  // คำที่ยอมรับว่าหมายถึงกลุ่มเดียวกัน — จะพิมพ์ไทยหรืออังกฤษ ตัวพิมพ์ใหญ่เล็ก
  // เว้นวรรคเกิน หรือมีขีดคั่น ก็จับเข้ากลุ่มเดียวกันได้หมด
  // (เพิ่มคำใหม่ตรงนี้ที่เดียว ทั้งใบจองและหน้าคลังจะตามกันทัน)
  const ALIASES = {
    stand: [
      'stand', 'stands', 'light stand', 'lighting stand', 'lamp stand', 'ขาตั้ง', 'ขาตั้งไฟ',
      'tripod', 'c-stand', 'c stand', 'cstand', 'century stand', 'crank', 'crank stand',
      'crank-up', 'wind up', 'wind-up', 'baby stand', 'combo stand', 'riser',
    ],
    grip: [
      'grip', 'grips', 'grip gear', 'grip equipment', 'กริป', 'อุปกรณ์กริป', 'ของกริป',
      'flag', 'flags', 'cutter', 'floppy', 'sandbag', 'sand bag', 'sandbags',
      'clamp', 'clamps', 'grip arm', 'boom arm', 'magic arm', 'cardellini',
      'diffusion frame', 'frame set', 'rig', 'rigging',
    ],
    controller: [
      'controller', 'controllers', 'dmx control', 'dmx', 'transmitter',
      'wireless control', 'wireless dmx transmitter', 'ตัวควบคุม', 'เครื่องควบคุม',
    ],
    power: [
      'battery', 'batteries', 'power', 'power station', 'v mount', 'v-mount', 'vlock',
      'แบต', 'แบตเตอรี่', 'ไฟสำรอง',
    ],
    accessory: [
      'accessory', 'accessories', 'accessory - dimmer', 'dimmer', 'lantern', 'softbox',
      'light dome', 'dome', 'reflector', 'อุปกรณ์เสริม',
    ],
    // 'fixture' จงใจไม่มี alias — มันเป็น "ค่าตั้งต้น" ของตาราง fixtures อยู่แล้ว
    // ถ้าใส่ alias เช่น 'ไฟ' จะไปดึงของอย่างอื่นเข้ากลุ่มไฟโดยไม่ตั้งใจ
  };

  const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // ตัดช่องว่างซ้ำ + ตัวพิมพ์เล็ก เพื่อเทียบคำแบบไม่เรื่องมาก
  function norm(value) {
    return String(value === null || value === undefined ? '' : value)
      .toLowerCase()
      .replace(/[\u00a0\s]+/g, ' ')
      .trim();
  }

  // คืน key ของกลุ่มที่ข้อความนี้หมายถึง หรือ null ถ้าไม่เข้ากลุ่มไหนเลย
  //   1) ตรงตัวเป๊ะ ๆ ก่อน ('ขาตั้งไฟ' → stand)
  //   2) ถ้าไม่ตรง ให้หา alias ที่โผล่เป็น "คำหนึ่งคำ" ในข้อความ ('Grip / Flag Set' → grip)
  //      ที่ต้องเป็นคำเต็มเพราะกันคำสั้น ๆ ไปโผล่กลางคำอื่นแล้วจัดกลุ่มผิด
  function groupFromText(text) {
    const t = norm(text);
    if (!t) return null;

    for (const g of GROUPS) {
      if ((ALIASES[g.key] || []).includes(t)) return g.key;
    }
    for (const g of GROUPS) {
      const hit = (ALIASES[g.key] || []).some((a) => {
        const re = new RegExp(`(^|[^a-z0-9ก-๙])${escapeRe(a)}([^a-z0-9ก-๙]|$)`);
        return re.test(t);
      });
      if (hit) return g.key;
    }
    return null;
  }

  function isKnown(key) {
    return GROUPS.some((g) => g.key === key);
  }

  // กลุ่มตั้งต้นจาก item_type ของฐานข้อมูล (= ชื่อตารางที่ของแถวนั้นอยู่)
  function baseGroup(itemType) {
    return norm(itemType) === 'accessory' ? 'accessory' : 'fixture';
  }

  // ฟังก์ชันหลัก: ของหนึ่งชิ้นอยู่กลุ่มไหน
  //   itemType = 'fixture' | 'accessory'  (มาจาก v_item_stock.item_type — ชื่อตาราง)
  //   subType  = fixtures.type หรือ accessories.category (มาจาก v_item_stock.sub_type)
  // ถ้า sub_type ว่างหรือไม่รู้จักคำ ก็กลับไปอยู่กลุ่มตั้งต้นของตารางนั้น
  // → ข้อมูลเดิมทั้ง 138 แถวจึงยังจัดกลุ่มเหมือนเดิมทุกประการ ไม่มีอะไรหลุดไปแท็บอื่นโดยไม่ตั้งใจ
  function groupOf(itemType, subType) {
    return groupFromText(subType) || baseGroup(itemType);
  }

  // รับของเป็นก้อนเดียว สะดกสำหรับเรียกจากโค้ดที่มี object อยู่แล้ว
  function groupOfItem(item) {
    if (!item) return 'fixture';
    return groupOf(item.itemType || item.item_type, item.subType || item.sub_type || item.type || item.category);
  }

  function group(key) {
    return GROUPS.find((g) => g.key === key) || null;
  }

  function label(key, lang) {
    const g = group(key);
    if (!g) return String(key || '');
    return lang === 'en' ? g.en : g.th;
  }

  // ป้ายสั้น ๆ ที่ติดบนการ์ดในหน้าคลัง (ใช้ภาษาอังกฤษเหมือนป้ายเดิม Fixture/Controller)
  function badge(key) {
    const g = group(key);
    return g ? g.badge : 'Fixture';
  }

  // แบ่งรายการทั้งคลังออกเป็นกลุ่ม ๆ ตามลำดับ GROUPS — กลุ่มที่ว่างเปล่าจะไม่ถูกส่งคืน
  // ใบจองใช้ตัวนี้สร้างแท็บ จึงไม่มีแท็บเปล่า ๆ ให้กดแล้วเจอ "ไม่พบรายการ"
  function groupCatalogue(items) {
    const src = Array.isArray(items) ? items : [];
    const out = [];
    GROUPS.forEach((g) => {
      const rows = src.filter((it) => groupOfItem(it) === g.key);
      if (!rows.length) return;
      out.push({ key: g.key, th: g.th, en: g.en, badge: g.badge, count: rows.length, items: rows });
    });
    return out;
  }

  return {
    GROUPS,
    ALIASES,
    norm,
    groupFromText,
    groupOf,
    groupOfItem,
    group,
    label,
    badge,
    isKnown,
    baseGroup,
    groupCatalogue,
  };
})();
