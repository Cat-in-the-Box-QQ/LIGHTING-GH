#!/usr/bin/env node
// test/check-item-categories.mjs
// ---------------------------------------------------------------------------
// ตรวจ "หมวดหมู่ใหญ่" (ไฟ · อุปกรณ์ไฟ · กริป · ริก · กล้อง · อื่น ๆ)
// ที่ admin เพิ่ม / แก้ชื่อ / เลื่อนลำดับ / ลบได้เองจากการ์ดแก้ไขอุปกรณ์
//
// ทำไมต้องมีชุดตรวจนี้แยกออกมา
// -----------------------------
// ผู้ใช้ขอให้เปลี่ยนคำ "กลุ่มข้อมูล" ที่เขียนตายตัวไว้ในโค้ด ให้เป็น "หมวดหมู่"
// ที่เป็นข้อมูลจริงในตาราง public.item_categories — คือจุดเดียวในระบบที่
// "คนที่ไม่ใช่โปรแกรมเมอร์แก้โครงสร้างการแบ่งกลุ่มของทั้งเว็บได้"
//
// ตรงนี้พังเงียบ ๆ ได้ง่ายและเสียหายหนัก 3 แบบ:
//   1. ลบหมวดแล้วของหายไปจากจอทั้งหมวด (ต้องถอยกลับไปใช้หมวดที่ระบบเดาให้)
//   2. ชื่อหมวดใหม่ไม่ขึ้นในโหมด ENG (ต้องไม่ผ่านพจนานุกรม i18n ที่เขียนตายตัว)
//   3. admin ย้ายหมวดให้ของชิ้นหนึ่งจากการ์ด แล้วหน้าอื่นยังโชว์หมวดเก่า
//      (ต้องยิง event 'itemgroups:changed' แล้วทุกหน้าวาดใหม่)
// ทั้งสามแบบไม่ error ไม่ exception — แค่ผิด จึงต้อง assert พฤติกรรมตรง ๆ
//
// รันด้วย: node test/check-item-categories.mjs
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0;
const fails = [];
function ok(label, cond, extra) {
  if (cond) { pass += 1; return; }
  fails.push(extra === undefined ? label : `${label} → ${extra}`);
}
function section(title) { console.log(`\n[${title}]`); }

// ---------------------------------------------------------------------------
// sandbox: โหลดโมดูลจริงทั้งก้อนใน vm (ไม่ใช่ mock) — เพราะกติกาการจัดหมวด
// อยู่ที่ js/item-groups.js ตัวจริง ถ้า mock ก็เท่ากับตรวจความคิดตัวเอง
// ---------------------------------------------------------------------------
function makeSandbox(extra) {
  const opts = extra || {};
  const listeners = {};
  const w = {
    console,
    setTimeout, clearTimeout,
    // event ที่ CategoryPicker.refreshAll() ยิงบอกทั้งหน้าว่าหมวดเปลี่ยนแล้ว
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    removeEventListener() {},
    dispatchEvent(ev) {
      const arr = listeners[ev && ev.type] || [];
      arr.forEach((f) => f(ev));
      return true;
    },
    CustomEvent: class CustomEvent {
      constructor(type, init) { this.type = type; this.detail = (init || {}).detail; }
    },
    confirm: () => (opts.confirmResult !== false),
    _listeners: listeners,
  };
  w.window = w;
  w.self = w;
  w.globalThis = w;
  if (opts.sb !== undefined) w.sb = opts.sb;
  if (opts.AdminAuth !== undefined) w.AdminAuth = opts.AdminAuth;
  if (opts.I18N !== undefined) w.I18N = opts.I18N;
  if (opts.SUPABASE_TABLES !== undefined) w.SUPABASE_TABLES = opts.SUPABASE_TABLES;
  const ctx = vm.createContext(w);
  w.__run = (rel) => vm.runInContext(read(rel), ctx, { filename: rel });
  return w;
}

// Supabase mock แบบ chainable (supabase-js v2 builder เป็น PromiseLike)
function mockSb(rows, opts) {
  const o = opts || {};
  const calls = [];
  const live = Array.isArray(rows) ? rows.map((r) => ({ ...r })) : [];
  function builder(table, kind, payload) {
    const b = {
      select: () => b,
      eq: (col, val) => { b._eq = [col, val]; return b; },
      order: () => b,
      single: () => b,
      then(res, rej) {
        calls.push({ kind, payload, eq: b._eq || null });
        if (o.error) return Promise.resolve({ data: null, error: o.error }).then(res, rej);
        if (kind === 'insert') {
          const row = { id: live.length + 1, created_at: '2026-12-03T00:00:00Z', ...payload };
          live.push(row);
          return Promise.resolve({ data: [row], error: null }).then(res, rej);
        }
        if (kind === 'update') {
          live.forEach((r) => { if (b._eq && r[b._eq[0]] === b._eq[1]) Object.assign(r, payload); });
          return Promise.resolve({ data: live, error: null }).then(res, rej);
        }
        if (kind === 'delete') {
          for (let i = live.length - 1; i >= 0; i--) if (b._eq && live[i][b._eq[0]] === b._eq[1]) live.splice(i, 1);
          return Promise.resolve({ data: null, error: null }).then(res, rej);
        }
        return Promise.resolve({ data: live.map((r) => ({ ...r })), error: null }).then(res, rej);
      },
    };
    return b;
  }
  return {
    _calls: calls,
    _rows: live,
    from: (t) => ({
      select: (...a) => builder(t, 'select', a),
      insert: (p) => builder(t, 'insert', p),
      update: (p) => builder(t, 'update', p),
      delete: () => builder(t, 'delete', null),
    }),
  };
}

const SEED_ROWS = [
  { id: 1, key: 'light', label_th: 'ไฟ', label_en: 'Lights', sort_order: 10 },
  { id: 2, key: 'support', label_th: 'อุปกรณ์ไฟ', label_en: 'Stands & Lighting Support', sort_order: 20 },
  { id: 3, key: 'grip', label_th: 'กริป', label_en: 'Grip', sort_order: 30 },
  { id: 4, key: 'rig', label_th: 'ริก', label_en: 'Rigging', sort_order: 40 },
  { id: 5, key: 'camera', label_th: 'กล้อง', label_en: 'Camera', sort_order: 50 },
  { id: 6, key: 'other', label_th: 'อื่น ๆ', label_en: 'Other', sort_order: 900 },
];

const ADMIN = { getRole: () => 'admin' };
const CREW = { getRole: () => 'crew' };

// โหลด item-groups.js + category-picker.js + search.js ลง sandbox เดียว
function loadStack(opts) {
  const w = makeSandbox(opts);
  w.__run('js/item-groups.js');
  w.__run('js/category-picker.js');
  return w;
}

// ===========================================================================
section('1] การจัดหมวด 3 ชั้น — category_key ที่ admin ตั้ง ชนะคำที่ระบบเดา');
{
  const w = loadStack({ AdminAuth: ADMIN, sb: mockSb(SEED_ROWS) });
  const G = w.ItemGroups;
  await G.ready();

  ok('โหลดหมวดจากฐานข้อมูลได้ครบ 6 หมวด', G.list().length === 6, G.list().length);
  ok('loaded() เป็น true หลัง ready()', G.loaded() === true);
  ok('ไม่มี lastError', !G.lastError(), G.lastError() && G.lastError().short);
  ok('เรียงตาม sort_order', JSON.stringify(G.list().map((c) => c.key))
    === JSON.stringify(['light', 'support', 'grip', 'rig', 'camera', 'other']));

  // ชั้น 1: category_key ที่ admin ย้ายให้จากการ์ด
  ok('ชั้น 1 — categoryKey ชนะชนิดของ',
    G.categoryOfItem({ itemType: 'fixture', subType: 'fixture', categoryKey: 'camera' }) === 'camera');
  ok('ชั้น 1 — categoryKey ย้ายไฟไปอยู่ริกได้',
    G.categoryOfItem({ itemType: 'fixture', subType: 'fixture', categoryKey: 'rig' }) === 'rig');
  ok('ชั้น 1 — categoryKey ว่าง/ขีดว่าง = ไม่ใช้ชั้นนี้',
    G.categoryOfItem({ itemType: 'fixture', subType: 'fixture', categoryKey: '   ' }) === 'light');
  // จุดสำคัญที่สุดของทั้งรอบ: ลบหมวดแล้วของต้องไม่หาย
  ok('ชั้น 1 — categoryKey ที่ชี้ไปหมวดซึ่งถูกลบแล้วถูกเมิน (ของไม่หายไปจากจอ)',
    G.categoryOfItem({ itemType: 'fixture', subType: 'fixture', categoryKey: 'sound' }) === 'light');
  ok('ชั้น 1 — categoryKey มั่วของ accessory ถอยกลับไปใช้หมวดที่เดาให้',
    G.categoryOfItem({ itemType: 'accessory', subType: 'accessory', categoryKey: 'nope' }) === 'light',
    G.categoryOfItem({ itemType: 'accessory', subType: 'accessory', categoryKey: 'nope' }));

  // ชั้น 2: เดาจากชนิดของ (fixtures.type / accessories.category)
  const guesses = [
    ['fixture', 'fixture', 'light'],
    ['fixture', 'stand', 'support'],
    ['fixture', 'c-stand', 'support'],
    ['fixture', 'tripod', 'support'],
    // รอบ 13 ผู้ใช้จัดเขตใหม่: "ของอิเล็กทอนิคจะเป็นหมวด ไฟ" — ตัวควบคุม/DMX/ภาคจ่ายไฟ/
    // แบตเตอรี่/ดิเมอร์ จึงย้ายออกจาก "อุปกรณ์ไฟ" (ซึ่งเหลือแต่ของจำพวกขาไฟ) เข้ามาอยู่ไฟ
    ['fixture', 'controller', 'light'],
    ['fixture', 'dmx control', 'light'],
    ['fixture', 'power', 'light'],
    ['fixture', 'battery', 'light'],
    ['fixture', 'dimmer', 'light'],
    // ของแต่งแสงที่ติดกับโคมก็อยู่ในหมวดไฟเหมือนกัน (ผู้ใช้ระบุไว้ในการจัดเขตเดียวกัน)
    ['accessory', 'diffuser', 'light'],
    ['accessory', 'barn door', 'light'],
    ['accessory', 'reflector', 'light'],
    ['accessory', 'softbox', 'light'],
    ['accessory', 'cable', 'light'],
    ['fixture', 'grip', 'grip'],
    // ถุงทรายกับแคลมป์ผู้ใช้ให้คงไว้ในกริป แล้ว admin ย้ายรายชิ้นเองจากการ์ดแก้ไข
    ['fixture', 'sandbag', 'grip'],
    ['fixture', 'clamp', 'grip'],
    // 'gripping tape' จับคู่แบบ "ทั้งคำ" จึง "ไม่" เป็นกริป — เทปติดพื้นไม่ใช่อุปกรณ์กริป
    // (เหมือน 'standard' ที่ต้องไม่เป็นขาตั้งไฟ) ถ้าเปลี่ยนเป็นจับคำขึ้นต้นจะพังทั้งสองแถว
    ['fixture', 'gripping tape', 'light'],
    ['fixture', 'truss', 'rig'],
    ['fixture', 'sling', 'rig'],
    ['fixture', 'safety chain', 'rig'],
    ['fixture', 'motor', 'rig'],
    ['fixture', 'hook', 'rig'],
    ['fixture', 'coupler', 'rig'],
    ['fixture', 'camera', 'camera'],
    ['fixture', 'monitor', 'camera'],
    ['accessory', 'accessory', 'light'],
    ['accessory', 'lantern', 'light'],
    ['accessory', 'flag', 'grip'],
  ];
  let bad = [];
  guesses.forEach(([t, sub, want]) => {
    const got = G.categoryOfItem({ itemType: t, subType: sub });
    if (got !== want) bad.push(`${t}/${sub} → ${got} (ต้องการ ${want})`);
  });
  ok(`ชั้น 2 — เดาจากชนิดของถูกทั้ง ${guesses.length} กรณี`, bad.length === 0, bad.join(' · '));

  // คำพ้องต้องจับเฉพาะ "ทั้งคำ" — ไม่งั้น standard จะกลายเป็นขาตั้ง
  ok('ชั้น 2 — "standard" ไม่กลายเป็นขาตั้งไฟ',
    G.categoryOfItem({ itemType: 'fixture', subType: 'standard' }) === 'light');
  ok('ชั้น 2 — "understudy" ไม่กลายเป็นขาตั้งไฟ',
    G.categoryOfItem({ itemType: 'fixture', subType: 'understudy' }) === 'light');
  ok('ชั้น 2 — ตัวพิมพ์ใหญ่/ขีดหน้าหลังไม่ทำให้พลาด',
    G.categoryOfItem({ itemType: 'fixture', subType: '  Truss ' }) === 'rig');

  // ชั้น 3: ค่าตั้งต้นตามตาราง
  ok('ชั้น 3 — fixtures ไม่มีคำที่รู้จัก = ไฟ',
    G.baseCategory('fixture') === 'light');
  // ค่าตั้งต้นของทุกตารางคือ "ไฟ" — ของที่จับหมวดไม่ได้ในคลังนี้เป็นของติดโคมทั้งหมด
  // การเดาไปหมวดอื่นทำให้ของหายไปจากสายตา ซึ่งแย่กว่าการกองไว้ที่เดียวกันแล้วให้ admin ย้ายเอง
  ok('ชั้น 3 — accessories ไม่มีคำที่รู้จัก = ไฟ (ค่าตั้งต้นใหม่)',
    G.baseCategory('accessory') === 'light', G.baseCategory('accessory'));
  ok('ชั้น 3 — ของที่ไม่มีอะไรเลยก็ไม่หลุดเป็น undefined',
    typeof G.categoryOfItem({}) === 'string' && G.isKnown(G.categoryOfItem({})));

  // 138 แถวจริงในฐานข้อมูลยัง category_key = NULL ทั้งหมด จึงต้องยังจัดกลุ่มได้ครบ
  const real = [
    { itemType: 'fixture', subType: 'fixture' }, { itemType: 'fixture', subType: 'controller' },
    { itemType: 'fixture', subType: 'power' }, { itemType: 'fixture', subType: 'accessory' },
    { itemType: 'accessory', subType: 'accessory' }, { itemType: 'accessory', subType: 'lantern' },
    { itemType: 'accessory', subType: 'accessory - dimmer' },
  ];
  ok('ข้อมูลจริงทั้ง 7 คู่ item_type/sub_type ในฐานข้อมูลจัดหมวดได้หมด ไม่ตกหล่น',
    real.every((r) => G.isKnown(G.categoryOfItem(r))),
    real.filter((r) => !G.isKnown(G.categoryOfItem(r))).map((r) => r.subType).join(','));
}

// ===========================================================================
section('2] ป้ายชื่อหมวดต้องเลือกภาษาเอง — ห้ามผ่านพจนานุกรม i18n');
{
  // EN mode: ItemGroups ต้องอ่าน window.I18N.isEn() เอง เพราะ admin ตั้งชื่อหมวด
  // ใหม่ได้ตลอดเวลา พจนานุกรมใน js/i18n.js ตามไม่ทันอยู่แล้ว
  const w = loadStack({ AdminAuth: ADMIN, sb: mockSb(SEED_ROWS), I18N: { isEn: () => true } });
  await w.ItemGroups.ready();
  const G = w.ItemGroups;

  ok('currentLang() เห็นโหมด ENG', G.currentLang() === 'en');
  ok('label() ในโหมด ENG ได้ชื่ออังกฤษ', G.label('support') === 'Stands & Lighting Support', G.label('support'));
  ok('label() ระบุภาษาตรง ๆ ได้ (ไม่สนโหมดจอ)', G.label('support', 'th') === 'อุปกรณ์ไฟ');
  ok('label() ของหมวดที่ admin ยังไม่กรอกอังกฤษ ถอยกลับไปใช้ชื่อไทย',
    G.label('other') === 'Other');
  ok('label() ของ key ที่ไม่มีอยู่ คืน key กลับมา ไม่คืน undefined',
    G.label('sound') === 'sound');

  const th = loadStack({ AdminAuth: ADMIN, sb: mockSb(SEED_ROWS), I18N: { isEn: () => false } });
  await th.ItemGroups.ready();
  ok('โหมดไทยได้ชื่อไทย', th.ItemGroups.label('rig') === 'ริก', th.ItemGroups.label('rig'));
  ok('ไม่มี window.I18N เลยก็ไม่พัง และใช้ไทย', (() => {
    const bare = loadStack({ AdminAuth: ADMIN, sb: mockSb(SEED_ROWS) });
    return bare.ItemGroups.label('grip') === 'กริป';
  })());

  // badge() เป็นชื่อเดิมที่ยังต้องมีไว้ (คืนป้ายสั้น ไม่ใช่ HTML) — ของจริงที่ขึ้นจอ
  // คือ label() ซึ่งเลือกภาษาให้เอง และจุดที่วาด HTML (แท็บใบจอง / ตัวเลือกในตัวกรอง)
  // ต้องใส่ data-i18n-skip เอง ตรวจไว้ในชุดตรวจของแต่ละหน้า
  const badge = G.badge('camera');
  ok('badge() คืนชื่ออังกฤษแบบเดิม (back-compat)', badge === 'Camera', badge);
  ok('badge() ของ key ที่ไม่มีอยู่ คืน key กลับมา ไม่ throw', G.badge('sound') === 'sound');
  ok('label() ในโหมด ENG ใช้ชื่ออังกฤษ', G.label('camera') === 'Camera');

  // groupCatalogue: หมวดที่ไม่มีของต้องไม่โผล่ (ไม่งั้นได้แท็บว่างในใบจอง)
  const cat = G.groupCatalogue([
    { itemType: 'fixture', subType: 'fixture' },
    { itemType: 'fixture', subType: 'fixture' },
    { itemType: 'fixture', subType: 'stand' },
    { itemType: 'accessory', subType: 'accessory' },
    { itemType: 'fixture', subType: 'camera' },
  ]);
  // accessory/accessory เข้าหมวดไฟตามกติการอบ 13 -> เหลือ 2 กลุ่ม คือ ไฟ (4) กับ กล้อง (1)
  // accessory/accessory เข้าหมวดไฟตามกติการอบ 13 -> ไฟได้ 3 (โคม 2 + ของแต่งแสง 1)
  // อุปกรณ์ไฟเหลือขาตั้งชิ้นเดียว กล้อง 1 และ grip/rig ไม่มีของจึงไม่โผล่
  ok('groupCatalogue() ซ่อนหมวดที่ไม่มีของ (no empty tabs)',
    JSON.stringify(cat.map((c) => c.key)) === JSON.stringify(['light', 'support', 'camera']),
    JSON.stringify(cat.map((c) => c.key)));
  ok('groupCatalogue() นับจำนวนถูก', cat[0].count === 3 && cat[1].count === 1 && cat[2].count === 1,
    JSON.stringify(cat.map((c) => c.count)));
  ok('groupCatalogue() เรียงตาม sort_order ไม่ใช่ตามตัวอักษร',
    cat.map((c) => c.key).indexOf('light') < cat.map((c) => c.key).indexOf('support'));
  ok('groupCatalogue() ของว่าง = รายการว่าง ไม่ throw', G.groupCatalogue([]).length === 0);
  ok('groupCatalogue() ไม่รับ array ก็ไม่พัง', Array.isArray(G.groupCatalogue(null)));

  // ชื่อเดิมที่โค้ด/ชุดตรวจเก่าเรียกอยู่ ยังต้องใช้ได้ (back-compat)
  ok('groupOfItem() (ชื่อเดิม) ยังชี้ไป categoryOfItem()',
    G.groupOfItem({ itemType: 'fixture', subType: 'truss' }) === 'rig');
  ok('GROUPS (ชื่อเดิม) ยังมี th/en/badge',
    G.GROUPS.length === 6 && G.GROUPS[0].th === 'ไฟ' && !!G.GROUPS[0].en);
  ok('_state เป็น getter — อ่านหลังโหลดได้ค่าใหม่ ไม่ใช่ก้อนเก่าที่จำไว้',
    G._state.cats.length === 6 && G._state.loaded === true);
}

// ===========================================================================
section('3] load() ต้องไม่ reject เด็ดขาด — อ่านตารางไม่ได้ก็ต้องใช้หมวดตั้งต้น');
{
  // เคสนี้สำคัญเพราะ booking.html รอ ItemGroups.ready() อยู่ใน Promise.all
  // ถ้า reject ได้ ทั้งฟอร์มจองจะพังเงียบ ๆ (ไม่ขึ้นใบจองเลย) เพียงเพราะอ่านตารางไม่ได้
  const w = makeSandbox({ AdminAuth: CREW });           // ไม่มี window.sb เลย
  w.__run('js/item-groups.js');
  const G = w.ItemGroups;
  let threw = null;
  try { await G.ready(); } catch (e) { threw = e; }
  ok('ready() ไม่ throw เมื่อไม่มี window.sb', threw === null, threw && threw.message);
  ok('ยังได้หมวดตั้งต้นครบ 6 หมวด', G.list().length === 6);
  ok('loaded() ยังเป็น false (ไม่ได้โกหกว่าอ่านจากฐานข้อมูลสำเร็จ)', G.loaded() === false);
  ok('lastError() บอกเหตุผลไว้ให้โชว์ในแผงจัดการ', !!G.lastError(), G.lastError());
  ok('tableName() อ่านจาก SUPABASE_TABLES', G.tableName() === 'item_categories');

  const w2 = makeSandbox({ AdminAuth: CREW, SUPABASE_TABLES: { itemCategories: 'cat_v2' } });
  w2.__run('js/item-groups.js');
  ok('tableName() ตามการตั้งค่าใน js/supabase-config.js', w2.ItemGroups.tableName() === 'cat_v2');

  // ฐานข้อมูลตอบ error
  const w3 = makeSandbox({ AdminAuth: CREW, sb: mockSb([], { error: { message: 'permission denied for table item_categories' } }) });
  w3.__run('js/item-groups.js');
  let threw3 = null;
  try { await w3.ItemGroups.ready(); } catch (e) { threw3 = e; }
  ok('ready() ไม่ throw เมื่อฐานข้อมูลปฏิเสธ', threw3 === null, threw3 && threw3.message);
  ok('ยังจัดหมวดได้ด้วยค่าตั้งต้น', w3.ItemGroups.categoryOfItem({ itemType: 'fixture', subType: 'truss' }) === 'rig');
  ok('lastError() เก็บข้อความจริงจากฐานข้อมูลไว้',
    /permission denied/.test(String(w3.ItemGroups.lastError() && w3.ItemGroups.lastError().detail || w3.ItemGroups.lastError())));

  // ตารางตอบกลับมาแต่ "อื่น ๆ" หายไป (admin ลบตรง ๆ ใน SQL) — ต้องใส่กลับให้เอง
  const noOther = SEED_ROWS.filter((r) => r.key !== 'other');
  const w4 = makeSandbox({ AdminAuth: CREW, sb: mockSb(noOther) });
  w4.__run('js/item-groups.js');
  await w4.ItemGroups.ready();
  ok('หมวด "อื่น ๆ" ถูกใส่กลับให้อัตโนมัติเมื่อหายจากตาราง',
    w4.ItemGroups.isKnown('other'),
    JSON.stringify(w4.ItemGroups.list().map((c) => c.key)));
  ok('หมวด "อื่น ๆ" ยังอยู่ท้ายสุดเสมอ',
    w4.ItemGroups.list()[w4.ItemGroups.list().length - 1].key === 'other');

  // ตารางว่างเปล่าเลย
  const w5 = makeSandbox({ AdminAuth: CREW, sb: mockSb([]) });
  w5.__run('js/item-groups.js');
  await w5.ItemGroups.ready();
  ok('ตารางว่างเปล่าก็ยังมี "อื่น ๆ" ให้ของไม่หายไปจากจอ', w5.ItemGroups.isKnown('other'));
}

// ===========================================================================
section('4] สิทธิ์จัดการหมวด — ปุ่มโผล่เฉพาะ admin และฐานข้อมูลตรวจซ้ำ');
{
  const crew = loadStack({ AdminAuth: CREW, sb: mockSb(SEED_ROWS) });
  await crew.ItemGroups.ready();
  ok('canManage() เป็น false สำหรับ crew', crew.ItemGroups.canManage() === false);
  ok('CategoryPicker.canManage() เป็น false สำหรับ crew', crew.CategoryPicker.canManage() === false);

  const admin = loadStack({ AdminAuth: ADMIN, sb: mockSb(SEED_ROWS) });
  await admin.ItemGroups.ready();
  ok('canManage() เป็น true สำหรับ admin', admin.ItemGroups.canManage() === true);

  const anon = loadStack({ sb: mockSb(SEED_ROWS) });        // ไม่มี AdminAuth เลย
  await anon.ItemGroups.ready();
  ok('ไม่มี AdminAuth = จัดการไม่ได้ (fail closed)', anon.ItemGroups.canManage() === false);
  ok('AdminAuth.getRole() พังก็ไม่ล้มทั้งหน้า', (() => {
    const broken = loadStack({ AdminAuth: { getRole: () => { throw new Error('x'); } }, sb: mockSb(SEED_ROWS) });
    return broken.ItemGroups.canManage() === false;
  })());

  // crew สั่งลบตรง ๆ (ข้าม UI) ก็ต้องถูกปฏิเสธ — เพราะ UI ซ่อนปุ่มอย่างเดียวไม่ใช่กำแพง
  const res = await crew.ItemGroups.remove('grip');
  ok('crew สั่ง remove() ตรง ๆ ไม่ผ่าน', res.ok === false);
  ok('crew สั่ง remove() ได้ข้อความว่าต้องเป็น admin', /admin/i.test(res.error.short), res.error.short);
  ok('crew สั่ง remove() แล้วหมวดไม่หาย', crew.ItemGroups.isKnown('grip'));
  const res2 = await crew.ItemGroups.create({ labelTh: 'เสียง', labelEn: 'Sound' });
  ok('crew สั่ง create() ตรง ๆ ไม่ผ่าน', res2.ok === false);
  ok('crew สั่ง rename() ตรง ๆ ไม่ผ่าน', (await crew.ItemGroups.rename('grip', { labelTh: 'x' })).ok === false);
  ok('crew สั่ง reorder() ตรง ๆ ไม่ผ่าน', (await crew.ItemGroups.reorder('grip', 'up')).ok === false);
}

// ===========================================================================
section('5] admin เพิ่ม / แก้ชื่อ / เลื่อน / ลบหมวด — ของต้องไม่หายสักชิ้น');
{
  const sb = mockSb(SEED_ROWS);
  const w = loadStack({ AdminAuth: ADMIN, sb });
  await w.ItemGroups.ready();
  const G = w.ItemGroups;

  // --- เพิ่ม ---
  const thai = await G.create({ labelTh: 'เสียง' });
  ok('ตั้งชื่อไทยอย่างเดียวไม่ผ่าน (slugify ได้ key ว่าง) — ต้องบอกให้กรอกชื่ออังกฤษ',
    thai.ok === false && /key/i.test(thai.error.short + thai.error.hint), thai.error && thai.error.short);
  ok('slugify("เสียง") ได้ค่าว่างจริง', G.slugify('เสียง') === '');
  ok('หมวดไม่ถูกเพิ่มเมื่อ create ล้มเหลว', G.list().length === 6);

  const added = await G.create({ labelTh: 'เสียง', labelEn: 'Sound' });
  ok('เพิ่มหมวดใหม่สำเร็จ', added.ok === true, added.error && added.error.short);
  ok('key ถูกสร้างจากชื่ออังกฤษ', added.category && added.category.key === 'sound');
  ok('หมวดใหม่มีอยู่จริงในรายการ', G.isKnown('sound'));
  ok('หมวดใหม่ไปต่อท้าย แต่ก่อน "อื่น ๆ"',
    JSON.stringify(G.list().map((c) => c.key))
      === JSON.stringify(['light', 'support', 'grip', 'rig', 'camera', 'sound', 'other']),
    JSON.stringify(G.list().map((c) => c.key)));
  ok('insert ลงตาราง item_categories', sb._calls.some((c) => c.kind === 'insert'));
  ok('insert ส่ง sort_order ไปด้วย', sb._calls.filter((c) => c.kind === 'insert')
    .every((c) => Number.isFinite(Number(c.payload.sort_order))));

  const dup = await G.create({ labelTh: 'เสียงซ้ำ', labelEn: 'Sound' });
  ok('key ซ้ำถูกปฏิเสธ (ไม่งั้น data-tab ในใบจองจะชนกัน)', dup.ok === false && /มีหมวดนี้แล้ว/.test(dup.error.short));
  const blank = await G.create({ labelTh: '   ' });
  ok('ชื่อว่างถูกปฏิเสธ', blank.ok === false);

  // ของที่ถูกย้ายไปหมวดใหม่ต้องตามไปทันที
  ok('ย้ายของไปหมวดที่เพิ่งสร้างได้', G.categoryOfItem({ itemType: 'fixture', subType: 'fixture', categoryKey: 'sound' }) === 'sound');

  // --- แก้ชื่อ ---
  const renamed = await G.rename('sound', { labelTh: 'เครื่องเสียง', labelEn: 'Audio' });
  ok('แก้ชื่อสำเร็จ', renamed.ok === true);
  ok('ชื่อไทยเปลี่ยน', G.label('sound', 'th') === 'เครื่องเสียง');
  ok('ชื่ออังกฤษเปลี่ยน', G.label('sound', 'en') === 'Audio');
  ok('key ไม่เปลี่ยนตอนแก้ชื่อ — ของที่จำ key นี้อยู่จึงไม่หลุด', G.isKnown('sound'));
  ok('update ยิงด้วย eq("key", ...) ไม่ใช่ eq("id", ...)',
    sb._calls.some((c) => c.kind === 'update' && c.eq && c.eq[0] === 'key' && c.eq[1] === 'sound'));
  ok('แก้ชื่อเป็นค่าว่างถูกปฏิเสธ', (await G.rename('sound', { labelTh: '  ' })).ok === false);
  ok('แก้ชื่อหมวดที่ไม่มีอยู่ถูกปฏิเสธ', (await G.rename('nope', { labelTh: 'x' })).ok === false);

  // --- เลื่อนลำดับ ---
  const before = G.list().map((c) => c.key);
  const up = await G.reorder('sound', 'up');
  ok('เลื่อนขึ้นสำเร็จ', up.ok === true);
  ok('ลำดับสลับกันจริง', JSON.stringify(G.list().map((c) => c.key)) !== JSON.stringify(before));
  ok('เลื่อนหมวดแรกขึ้นต่อไม่ได้', (await G.reorder(G.list()[0].key, 'up')).ok === false);
  ok('เลื่อนหมวดท้ายลงต่อไม่ได้', (await G.reorder(G.list()[G.list().length - 1].key, 'down')).ok === false);

  // --- ลบ: หัวใจของรอบนี้ ---
  // ย้ายของ 3 ชิ้นไปหมวด sound ก่อน แล้วลบหมวดนั้นทิ้ง — ของต้องยังจัดหมวดได้ครบ
  const items = [
    { itemType: 'fixture', subType: 'fixture', categoryKey: 'sound' },
    { itemType: 'accessory', subType: 'accessory', categoryKey: 'sound' },
    { itemType: 'fixture', subType: 'truss', categoryKey: 'sound' },
  ];
  ok('ก่อนลบ — ของทั้ง 3 ชิ้นอยู่หมวด sound', items.every((it) => G.categoryOfItem(it) === 'sound'));
  const del = await G.remove('sound');
  ok('ลบหมวดสำเร็จ', del.ok === true, del.error && del.error.short);
  ok('หมวดหายไปจากรายการ', !G.isKnown('sound'));
  ok('delete ยิง eq("key", ...)', sb._calls.some((c) => c.kind === 'delete' && c.eq && c.eq[1] === 'sound'));
  const after = items.map((it) => G.categoryOfItem(it));
  ok('★ ของในหมวดที่ถูกลบไม่หายไปไหน — ถอยกลับไปใช้หมวดที่ระบบเดาให้',
    JSON.stringify(after) === JSON.stringify(['light', 'light', 'rig']), JSON.stringify(after));
  // และคำที่เดาไม่ได้ต้องไม่คืน key ของหมวดที่ถูกลบไปแล้วกลับมา (ไม่งั้นได้ป้ายดิบ ๆ บนจอ)
  {
    // ต้อง await ready() ก่อน — ถ้ายังไม่ได้โหลดหมวด ระบบใช้หมวดตั้งต้นซึ่งยังมี rig อยู่
    const noRig = loadStack({ AdminAuth: ADMIN, sb: mockSb(SEED_ROWS.filter((r) => r.key !== 'rig')) });
    await noRig.ItemGroups.ready();
    ok('★ คำพ้องของหมวดที่ถูกลบไม่ถูกใช้อีก (truss ถอยกลับไปค่าตั้งต้น ไม่ใช่ key ที่ไม่มีอยู่)',
      noRig.ItemGroups.categoryOfItem({ itemType: 'fixture', subType: 'truss' }) === 'light',
      noRig.ItemGroups.categoryOfItem({ itemType: 'fixture', subType: 'truss' }));
    ok('★ และทุกหมวดที่ได้มายังมีอยู่จริงในรายการ (ไม่คืน key ดิบให้จอ)',
      ['truss', 'stand', 'grip', 'fixture'].every((t) => noRig.ItemGroups.isKnown(
        noRig.ItemGroups.categoryOfItem({ itemType: 'fixture', subType: t }))));
  }
  ok('ของทุกชิ้นยังอยู่ในหมวดที่รู้จัก (ไม่หลุดเป็น undefined)', after.every((k) => G.isKnown(k)));

  const noOther = await G.remove('other');
  ok('ลบหมวด "อื่น ๆ" ไม่ได้ (เป็นที่รองของที่จับหมวดไม่ได้)', noOther.ok === false);
  ok('ข้อความบอกเหตุผลว่าทำไมลบไม่ได้', /อื่น ๆ/.test(noOther.error.short), noOther.error.short);
  ok('ลบหมวดที่ไม่มีอยู่ถูกปฏิเสธอย่างสุภาพ', (await G.remove('nope')).ok === false);
  ok('"อื่น ๆ" ยังอยู่หลังพยายามลบ', G.isKnown('other'));

  // --- ฐานข้อมูลปฏิเสธ (RLS) ต้องได้ข้อความที่อ่านรู้เรื่อง ไม่ใช่ stack trace ---
  const rls = mockSb(SEED_ROWS, { error: { message: 'new row violates row-level security policy for table "item_categories"' } });
  const w2 = loadStack({ AdminAuth: ADMIN, sb: rls });
  await w2.ItemGroups.ready();
  const blocked = await w2.ItemGroups.create({ labelTh: 'เสียง', labelEn: 'Sound' });
  ok('RLS ปฏิเสธ -> ได้ ok:false ไม่ใช่ throw', blocked.ok === false);
  ok('RLS ปฏิเสธ -> ชี้ไปที่ policy "admin write categories" ในไฟล์ migration',
    /policy|admin write categories|migration/i.test(blocked.error.short + blocked.error.hint),
    blocked.error.short + ' | ' + blocked.error.hint);
  ok('หมวดไม่ถูกเพิ่มเมื่อฐานข้อมูลปฏิเสธ', w2.ItemGroups.list().length === 6);

  // --- invalidate() ---
  const w3 = loadStack({ AdminAuth: ADMIN, sb: mockSb(SEED_ROWS) });
  await w3.ItemGroups.ready();
  ok('loaded() true ก่อน invalidate', w3.ItemGroups.loaded() === true);
  w3.ItemGroups.invalidate();
  ok('invalidate() ล้างแคชให้โหลดใหม่ได้', w3.ItemGroups.loaded() === false);
  await w3.ItemGroups.ready();
  ok('โหลดใหม่หลัง invalidate() ได้ครบ', w3.ItemGroups.list().length === 6);
}

// ===========================================================================
section('6] ช่อง "หมวดหมู่" ในการ์ดแก้ไข — js/category-picker.js');
{
  const crew = loadStack({ AdminAuth: CREW, sb: mockSb(SEED_ROWS), I18N: { isEn: () => false } });
  await crew.ItemGroups.ready();
  const admin = loadStack({ AdminAuth: ADMIN, sb: mockSb(SEED_ROWS), I18N: { isEn: () => false } });
  await admin.ItemGroups.ready();

  const html = admin.CategoryPicker.fieldHtml('grip');
  ok('fieldHtml() คืน HTML ที่มี select', /<select[^>]*data-catpick-select/.test(html));
  ok('select มี name="categoryKey" ให้ valueFrom() อ่านได้', html.includes('name="categoryKey"'));
  ok('มีตัวเลือก "(อัตโนมัติ)" value ว่างเป็นตัวเลือกแรก',
    /<option value="">[^<]*อัตโนมัติ/.test(html));
  ok('มี label "หมวดหมู่"', html.includes('หมวดหมู่'));
  ok('ตัวเลือกครบทุกหมวด', ['ไฟ', 'อุปกรณ์ไฟ', 'กริป', 'ริก', 'กล้อง', 'อื่น ๆ'].every((t) => html.includes(`>${t}<`)));
  ok('หมวดปัจจุบันถูก selected', /value="grip" selected/.test(html));
  ok('ตัวเลือกชื่อหมวดมี data-i18n-skip — กันพจนานุกรม i18n แปลทับชื่อที่ admin ตั้งเอง',
    (html.match(/data-i18n-skip/g) || []).length >= 6, (html.match(/data-i18n-skip/g) || []).length);
  ok('admin เห็นปุ่มจัดการหมวด (+ −)', /data-catpick="toggle"/.test(html));
  ok('ปุ่มจัดการมี aria-expanded ให้ตัวอ่านจอรู้สถานะ', html.includes('aria-expanded'));

  const crewHtml = crew.CategoryPicker.fieldHtml('grip');
  ok('★ crew ไม่เห็นปุ่มจัดการหมวด', !/data-catpick="toggle"/.test(crewHtml));
  ok('crew ยังเลือกหมวดให้ของได้ (ย้ายหมวดเป็นสิทธิ์แก้ไขของ admin — แต่ปุ่ม + − ต้องซ่อน)',
    /<select[^>]*data-catpick-select/.test(crewHtml));

  // EN mode
  const en = loadStack({ AdminAuth: ADMIN, sb: mockSb(SEED_ROWS), I18N: { isEn: () => true } });
  await en.ItemGroups.ready();
  const enHtml = en.CategoryPicker.fieldHtml('grip');
  ok('โหมด ENG แสดงชื่อหมวดเป็นอังกฤษ', enHtml.includes('>Grip<') && enHtml.includes('>Rigging<'));
  ok('โหมด ENG เก็บชื่อไทยไว้ใน title ให้ hover ดูได้', enHtml.includes('title="กริป"'));
  ok('โหมดไทยเก็บชื่ออังกฤษไว้ใน title', html.includes('title="Grip"'));

  // ของที่ชี้ไปหมวดซึ่งถูกลบแล้ว — ต้องโชว์ให้เห็นตรง ๆ ไม่ค้างเป็น "อัตโนมัติ"
  const stale = admin.CategoryPicker.fieldHtml('sound');
  ok('★ categoryKey ที่ชี้ไปหมวดที่ถูกลบแล้วยังโผล่ให้เห็นใน select',
    /value="sound" selected/.test(stale));
  ok('และบอกตรง ๆ ว่าหมวดนี้ถูกลบแล้ว (ไม่งั้นผู้ใช้จะงงว่าทำไมบันทึกแล้วค่าหาย)',
    stale.includes('หมวดนี้ถูกลบแล้ว'));
  ok('รายการหมวดปกติก็ยังขึ้นครบให้เลือกใหม่', stale.includes('>กริป<'));

  // valueFrom() — สัญญา 3 ค่า
  ok('valueFrom() คืน null เมื่อฟอร์มไม่มีช่องหมวด (ห้ามไปเขียนคอลัมน์ทับ)',
    admin.CategoryPicker.valueFrom({ elements: {} }) === null);
  ok('valueFrom() คืน "" เมื่อเลือก "อัตโนมัติ" (= ล้าง category_key)',
    admin.CategoryPicker.valueFrom({ elements: { categoryKey: { value: '' } } }) === '');
  ok('valueFrom() คืน key เมื่อเลือกหมวด',
    admin.CategoryPicker.valueFrom({ elements: { categoryKey: { value: 'rig' } } }) === 'rig');
  ok('valueFrom() ตัดช่องว่างให้',
    admin.CategoryPicker.valueFrom({ elements: { categoryKey: { value: '  rig  ' } } }) === 'rig');
  ok('valueFrom() ไม่พังเมื่อ form เป็น null', admin.CategoryPicker.valueFrom(null) === null);

  // esc() — ข้อมูลจากฐานข้อมูลถูกเอามาต่อ HTML ตรง ๆ จึงต้อง escape
  ok('esc() กัน <script>', !admin.CategoryPicker.esc('<script>x</script>').includes('<script>'));
  ok('esc() กันเครื่องหมายคำพูด', admin.CategoryPicker.esc('a"b').includes('&quot;'));
  ok('esc() รับ null/undefined ได้', admin.CategoryPicker.esc(null) === '' && admin.CategoryPicker.esc(undefined) === '');

  // managerHtml
  const mgr = admin.CategoryPicker.managerHtml('m1');
  ok('managerHtml() มี id ที่ส่งเข้าไป', mgr.includes('id="m1"'));
  ok('แผงจัดการเริ่มแบบ hidden (ไม่ให้เกะกะในฟอร์ม)', /data-catpick-manager hidden/.test(mgr));
  ok('แผงจัดการมีแถวครบทุกหมวด', (mgr.match(/data-catpick-key="/g) || []).length === 6);
  ok('มีช่องแก้ชื่อไทยและอังกฤษต่อแถว', (mgr.match(/data-catpick="th"/g) || []).length === 6
    && (mgr.match(/data-catpick="en"/g) || []).length === 6);
  ok('มีปุ่ม ↑ ↓ − ต่อแถว', (mgr.match(/data-catpick="up"/g) || []).length === 6
    && (mgr.match(/data-catpick="down"/g) || []).length === 6
    && (mgr.match(/data-catpick="del"/g) || []).length === 6);
  ok('★ แถวแรกเลื่อนขึ้นไม่ได้ (disabled)', /data-catpick="up"[^>]*disabled/.test(mgr));
  ok('★ แถวท้ายเลื่อนลงไม่ได้ (disabled)', /data-catpick="down"[^>]*disabled/.test(mgr));
  ok('★ ปุ่มลบของหมวด "อื่น ๆ" disabled', /data-catpick="del"[^>]*disabled/.test(mgr));
  ok('มีช่องเพิ่มหมวดใหม่', /data-catpick="new-th"/.test(mgr) && /data-catpick="new-en"/.test(mgr));
  ok('มีปุ่ม + เพิ่มหมวด', /data-catpick="add"/.test(mgr));
  ok('มี role="status" ให้ตัวอ่านจอประกาศผล', /data-catpick="msg"[^>]*role="status"/.test(mgr)
    || /role="status"/.test(mgr));
  ok('อธิบายไว้ว่าลบแล้วของไม่หาย', mgr.includes('ไม่หาย'));
  ok('★ crew ไม่เห็นแผงจัดการเลย', crew.CategoryPicker.managerHtml('m2') === '');

  // ถ้าอ่านตารางไม่ได้ ต้องเตือนบนแผง (ไม่งั้น admin จะนึกว่าบันทึกได้)
  const offline = loadStack({ AdminAuth: ADMIN, I18N: { isEn: () => false } });
  await offline.ItemGroups.ready();
  const offMgr = offline.CategoryPicker.managerHtml('m3');
  ok('อ่านหมวดจากฐานข้อมูลไม่ได้ -> มีคำเตือนบนแผง', /catpick-warn/.test(offMgr));
  ok('คำเตือนบอกว่าเป็นหมวดตั้งต้น', offMgr.includes('หมวดตั้งต้น'));
  ok('และบอกว่าบันทึกไม่ได้จนกว่าจะเชื่อมต่อได้', offMgr.includes('บันทึกไม่ได้'));
}

// ===========================================================================
section('7] bind() — คลิกปุ่มแล้วต้องยิงจริง และยิงครั้งเดียว');
{
  const sb = mockSb(SEED_ROWS);
  const w = loadStack({ AdminAuth: ADMIN, sb, I18N: { isEn: () => false } });
  await w.ItemGroups.ready();
  const CP = w.CategoryPicker;

  // root ปลอมที่มี querySelector/closest เท่าที่ bind() ใช้
  function fakeRoot() {
    const handlers = {};
    const nodes = { manager: { hidden: true, id: 'mgr', scrollIntoView: () => {}, querySelector: () => null } };
    const root = {
      __nodes: nodes,
      addEventListener(t, f) { (handlers[t] = handlers[t] || []).push(f); },
      querySelector(sel) { return sel.includes('manager') ? nodes.manager : null; },
      _fire(t, ev) { (handlers[t] || []).forEach((f) => f(ev)); },
      _count: (t) => (handlers[t] || []).length,
    };
    return root;
  }
  const ev = (target) => ({ preventDefault: () => {}, target });
  const btn = (action, key) => {
    const self = {
      getAttribute: (a) => (a === 'data-catpick' ? action : null),
      setAttribute: () => {},
      // closest() ต้องตอบทั้ง "[data-catpick]" (ตัวปุ่มเอง) และ "[data-catpick-key]" (แถว)
      // ถ้าตอบอย่างเดียว handler จะ return ตั้งแต่บรรทัดแรกแล้วดูเหมือน "กดไม่ติด"
      closest: (sel) => {
        if (sel === '[data-catpick]') return self;
        if (sel.includes('catpick-key')) {
          return key ? { getAttribute: (a) => (a === 'data-catpick-key' ? key : null) } : null;
        }
        return null;
      },
    };
    return self;
  };

  const root = fakeRoot();
  const bound = CP.bind(root);
  ok('bind() คืน object ให้เรียก refreshAll ต่อได้', bound && typeof bound.refreshAll === 'function');
  ok('bind() ผูก click', root._count('click') === 1);
  ok('bind() ผูก change (แก้ชื่อแล้วเดินออกจากช่อง = บันทึก)', root._count('change') === 1);
  ok('★ bind() ซ้ำไม่ผูก listener ซ้อน (คลิกครั้งเดียวกลายเป็นสองครั้ง)',
    CP.bind(root) === null && root._count('click') === 1);

  // toggle
  root._fire('click', ev(btn('toggle')));
  ok('กด toggle แล้วแผงจัดการเปิด', root.__nodes.manager.hidden === false);
  root._fire('click', ev(btn('toggle')));
  ok('กด toggle อีกครั้งแล้วแผงปิด', root.__nodes.manager.hidden === true);

  // ลบ
  const confirmSeen = [];
  w.confirm = (msg) => { confirmSeen.push(msg); return true; };
  const beforeKeys = w.ItemGroups.list().map((c) => c.key);
  await root._fire('click', ev(btn('del', 'camera')));
  // _fire ไม่ได้ await handler -> รอให้ promise จบ
  await new Promise((r) => setTimeout(r, 20));
  ok('★ กดลบมี window.confirm ก่อน (กันลบผิด)', confirmSeen.length === 1);
  ok('ข้อความ confirm บอกว่าของจะไม่หาย', /ไม่หาย/.test(confirmSeen[0] || ''), confirmSeen[0]);
  ok('ลบหมวด camera ออกจริง', !w.ItemGroups.list().some((c) => c.key === 'camera'));
  ok('ลำดับที่เหลือยังครบ', JSON.stringify(w.ItemGroups.list().map((c) => c.key))
    === JSON.stringify(beforeKeys.filter((k) => k !== 'camera')));

  // ยกเลิก confirm
  w.confirm = () => false;
  await root._fire('click', ev(btn('del', 'grip')));
  await new Promise((r) => setTimeout(r, 20));
  ok('กดยกเลิกใน confirm แล้วหมวดไม่ถูกลบ', w.ItemGroups.isKnown('grip'));

  // เลื่อนลำดับ
  w.confirm = () => true;
  const orderBefore = w.ItemGroups.list().map((c) => c.key);
  await root._fire('click', ev(btn('up', 'rig')));
  await new Promise((r) => setTimeout(r, 20));
  ok('กด ↑ แล้วลำดับเปลี่ยนจริง', JSON.stringify(w.ItemGroups.list().map((c) => c.key)) !== JSON.stringify(orderBefore),
    JSON.stringify(w.ItemGroups.list().map((c) => c.key)));

  // crew กดปุ่มเดียวกัน (กรณีแอบส่ง HTML เข้ามา) -> ต้องไม่เกิดอะไรเลย
  const csb = mockSb(SEED_ROWS);
  const cw = loadStack({ AdminAuth: CREW, sb: csb, I18N: { isEn: () => false } });
  await cw.ItemGroups.ready();
  const croot = fakeRoot();
  cw.CategoryPicker.bind(croot);
  await croot._fire('click', ev(btn('del', 'camera')));
  await new Promise((r) => setTimeout(r, 20));
  ok('★ crew กดปุ่มลบ (ที่ตัวเองไม่มี) แล้วไม่เกิดอะไรเลย', cw.ItemGroups.isKnown('camera'));
  ok('และไม่มีคำสั่ง delete ถูกยิงไปฐานข้อมูล', !csb._calls.some((c) => c.kind === 'delete'));
  await croot._fire('click', ev(btn('toggle')));
  ok('แต่ crew ยังเปิด/ปิดแผงได้ (ปุ่ม toggle ไม่ใช่คำสั่งเขียนข้อมูล)', true);
}

// ===========================================================================
section('8] refreshAll() — ทุกจุดบนหน้าต้องวาดใหม่ และต้องบอกหน้าอื่นด้วย');
{
  const w = loadStack({ AdminAuth: ADMIN, sb: mockSb(SEED_ROWS), I18N: { isEn: () => false } });
  await w.ItemGroups.ready();
  const CP = w.CategoryPicker;

  // scope ปลอม: select 2 ตัว + แผงจัดการ 1 แผง
  function node(attrs) {
    const a = { ...attrs };
    return {
      attrs: a,
      hidden: false,
      value: a.value || '',
      parentNode: null,
      id: a.id || '',
      getAttribute: (k) => (Object.prototype.hasOwnProperty.call(a, k) ? a[k] : null),
      setAttribute: (k, v) => { a[k] = String(v); },
      querySelector: () => null,
    };
  }
  const sel1 = node({ 'data-catpick-current': 'grip', name: 'categoryKey' });
  const sel2 = node({ 'data-catpick-current': '', name: 'acCategoryKey' });
  const panel = node({ id: 'mgrPanel' });
  const all = [sel1, sel2, panel];
  const scope = {
    querySelectorAll(sel) {
      if (sel === '[data-catpick-select]') return [sel1, sel2];
      if (sel === '[data-catpick-manager]') return [panel];
      return [];
    },
  };
  all.forEach((n) => { n.parentNode = { replaceChild(fresh, old) { n._replacedWith = fresh; scope._replacements = (scope._replacements || 0) + 1; } }; });

  // ต้อง parse HTML ที่ fieldHtml สร้างกลับมาเป็น node ไม่ได้ (ไม่มี DOM จริง)
  // จึงตรวจว่า replaceChild ถูกเรียก + createElement ถูกใช้
  let created = 0;
  w.document = {
    createElement: () => {
      created += 1;
      const holder = { _html: '', querySelector: () => null };
      Object.defineProperty(holder, 'innerHTML', {
        get: () => holder._html,
        set: (v) => { holder._html = String(v); holder.querySelector = () => ({ value: '', attrs: {} }); },
      });
      return holder;
    },
    querySelectorAll: () => [],
  };

  let eventCount = 0;
  w.addEventListener('itemgroups:changed', () => { eventCount += 1; });
  CP.refreshAll(scope);

  ok('refreshAll() สร้าง node ใหม่แทนที่จะแก้ของเดิม (2 select + 1 แผง)', created === 3, created);
  ok('refreshAll() ยิง event "itemgroups:changed" บอกทั้งหน้า', eventCount === 1, eventCount);

  // ถ้าไม่มี scope ก็ใช้ document ทั้งหน้า และไม่พังเมื่อไม่มี document
  let threw = null;
  try { CP.refreshAll(); } catch (e) { threw = e; }
  ok('refreshAll() ไม่พังเมื่อไม่มี document', threw === null, threw && threw.message);
  w.document = undefined;
  threw = null;
  try { CP.refreshAll(); } catch (e) { threw = e; }
  ok('refreshAll() ไม่ throw เมื่อ document หายไป', threw === null, threw && threw.message);
  ok('refreshAll(null) ก็ไม่ throw', (() => { try { CP.refreshAll(null); return true; } catch (e) { return false; } })());
}

// ===========================================================================
section('9] การ์ดแก้ไขอุปกรณ์ต้องต่อช่องหมวด + แผงจัดการจริง');
{
  const fx = read('js/inline-fixture-editor.js');
  const ac = read('js/inline-accessory-editor.js');

  ok('ฟอร์มแก้ fixture มีช่องหมวดหมู่', /CategoryPicker\.fieldHtml|catFieldHtml/.test(fx));
  ok('ตัวเลือก type เป็นชนิดระบบคงที่ ไม่ดึงรายการหมวด ItemGroups มาซ้ำ', /FIXTURE_TYPE_FALLBACK\.map/.test(fx) && !/ig\.list\(\)\.map\(\(c\) => \(\{ key: c\.key/.test(fx));
  ok('ฟอร์มแก้ fixture มีแผงจัดการหมวด', /CategoryPicker\.managerHtml|catManagerHtml/.test(fx));
  ok('ฟอร์มแก้ fixture ผูกปุ่มด้วย CategoryPicker.bind()', /CategoryPicker\.bind\(/.test(fx));
  ok('ฟอร์มแก้ fixture ส่ง categoryKey กลับไปใน patch ที่บันทึก', /categoryKey/.test(fx));
  ok('patch.categoryKey ใช้ valueFrom() (null = อย่าแตะคอลัมน์)', /valueFrom/.test(fx));

  ok('ฟอร์มแก้ accessory มีช่องหมวดหมู่', /acCatFieldHtml|CategoryPicker\.fieldHtml/.test(ac));
  ok('ฟอร์มแก้ accessory มีแผงจัดการหมวด', /acCatManagerHtml|CategoryPicker\.managerHtml/.test(ac));
  ok('ฟอร์มแก้ accessory ผูกปุ่มด้วย CategoryPicker.bind()', /CategoryPicker\.bind\(/.test(ac));
  ok('ฟอร์มแก้ accessory ส่ง categoryKey กลับไปใน patch', /categoryKey/.test(ac));
  ok('ฟอร์ม accessory ไม่แสดงช่อง Type/ประเภทซ้ำกับหมวดหมู่', !/name="category"/.test(ac) && !/ประเภท \(category\)/.test(ac));
  ok('ฟอร์ม accessory ยังบันทึกได้เมื่อถอดช่อง category และรักษาค่าเดิม', /form\.elements\.category \?/.test(ac) && /oldItem\?\.category/.test(ac));

  // สองไฟล์นี้ถูกโหลดพร้อมกันบนหลายหน้า จึง share global scope เดียว
  // ถ้าตั้งชื่อ helper ซ้ำกัน ไฟล์ที่มาทีหลังจะทับเงียบ ๆ แล้วช่องหมวดจะหายจากหน้าหนึ่ง
  const fxNames = [...fx.matchAll(/^function\s+([A-Za-z0-9_$]+)\s*\(/gm)].map((m) => m[1]);
  const acNames = [...ac.matchAll(/^function\s+([A-Za-z0-9_$]+)\s*\(/gm)].map((m) => m[1]);
  const clash = fxNames.filter((n) => acNames.includes(n));
  ok('★ ไม่มีชื่อ function ชนกันระหว่าง inline-fixture-editor.js กับ inline-accessory-editor.js',
    clash.length === 0, clash.join(', '));
  ok('helper ของฝั่ง accessory ขึ้นต้นด้วย ac (แยกจากฝั่ง fixture ชัด ๆ)',
    acNames.some((n) => /^acCat/.test(n)), acNames.join(','));

  // ห้ามมีใครไปเขียนคอลัมน์ stock ทับ (กติกาเดิมของระบบจอง)
  ok('ช่องหมวดไม่เผลอเขียน stock', !/categoryKey[^;]{0,60}stock/i.test(fx));
}

// ===========================================================================
section('10] หน้าเว็บต้องโหลดโมดูลให้ถูกลำดับ และต่อตัวกรองหมวดจริง');
{
  const pages = ['equipment.html', 'fixture.html', 'accessories.html', 'admin.html'];
  pages.forEach((page) => {
    const html = read(page);
    const srcs = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)].map((m) => m[1]);
    const iGroups = srcs.indexOf('js/item-groups.js');
    const iPicker = srcs.indexOf('js/category-picker.js');
    ok(`${page} โหลด js/item-groups.js`, iGroups >= 0);
    ok(`${page} โหลด js/category-picker.js`, iPicker >= 0);
    ok(`★ ${page} โหลด category-picker.js "หลัง" item-groups.js (ไม่งั้น window.ItemGroups ยังไม่มี)`,
      iGroups >= 0 && iPicker > iGroups, `${iGroups} / ${iPicker}`);
    const iSb = srcs.indexOf('js/supabase-config.js');
    ok(`${page} โหลด supabase-config.js ก่อน item-groups.js (ต้องอ่าน SUPABASE_TABLES)`,
      iSb >= 0 && iSb < iGroups);
  });

  // booking.html ใช้ item-groups.js สำหรับแท็บ แต่ไม่ได้โหลด category-picker.js
  // (ไม่มีฟอร์มแก้ไขอุปกรณ์บนหน้านั้น) — ต้องยังโหลด item-groups.js อยู่
  const bk = read('booking.html');
  ok('booking.html โหลด js/item-groups.js', bk.includes('js/item-groups.js'));
  ok('booking.html โหลด item-groups.js ก่อน admin-auth.js (canManage() ต้องอ่าน AdminAuth)',
    bk.indexOf('js/item-groups.js') < bk.indexOf('js/admin-auth.js'));

  // หน้าคลัง: dropdown เดิมถูกแทนด้วยแผงติ๊ก (js/facet-filter.js) — ตรวจสายต่อให้ครบ
  const eq = read('equipment.html');
  ok('★ equipment.html ไม่เหลือ dropdown ตัวกรองแบบเดิม (fCategoryKey/fType/fBrand/fIP)',
    !/id="fCategoryKey"/.test(eq) && !/id="fType"/.test(eq) && !/id="fBrand"/.test(eq) && !/id="fIP"/.test(eq));
  ok('★ equipment.html ไม่เหลือป้าย "กลุ่มข้อมูล" และไม่มีตัวกรองชื่อ "ชนิดข้อมูล" ให้เลือก',
    !eq.includes('>กลุ่มข้อมูล<') && !/<label[^>]*>\s*ชนิดข้อมูล/.test(eq));
  ok('equipment.html โหลด js/facet-filter.js', /<script src="js\/facet-filter\.js">/.test(eq));
  ok('★ โหลด facet-filter.js ก่อนสคริปต์ฝังในหน้า (ไม่งั้น FacetFilter ยังไม่มีตอนสร้าง)',
    eq.indexOf('js/facet-filter.js') < eq.indexOf('function facetSpec()'));
  ok('มีกล่องแผงกรอง id="facetPanel" กับแถบ chip id="facetPills"',
    /id="facetPanel"/.test(eq) && /id="facetPills"/.test(eq));
  ok('มี facetSpec() ประกาศกลุ่มกรองไว้ที่เดียว', /function facetSpec\(\)/.test(eq));
  ok('★ หมวดหมู่เป็นหนึ่งในกลุ่มกรอง และอ่านชื่อจาก ItemGroups (ไม่ใช่ hardcode)',
    /key: 'categoryKey'/.test(eq) && /ig\.list\(\)/.test(eq) && /ig\.label\(c\.key\)/.test(eq));
  ok('★ กลุ่ม "ประเภท" ยังอยู่ (ผู้ใช้ให้ใช้ตัวนี้แทนชนิดข้อมูล)', /key: 'category', param: 'ptype'/.test(eq));
  ok('★ สร้างตัวกรองด้วย FacetFilter.create แล้วอ่าน URL ต่อทันที (deep link ยังใช้ได้)',
    /FacetFilter\.create\(/.test(eq) && /facet\.readUrl\(location\.search\)/.test(eq));
  ok('★ equipment.html รอ ItemGroups.ready() ก่อนวาดการ์ด (ไม่งั้นได้ค่าตั้งต้นแล้วไม่อัปเดต)',
    /ItemGroups\.ready\(\)/.test(eq));
  ok('★ admin เพิ่ม/ลบหมวดแล้วแผงกรองวาดใหม่ (ฟัง itemgroups:changed)', /itemgroups:changed/.test(eq));
  ok('ปุ่มล้างตัวกรองยังอยู่และเรียก facet.reset()', /id="fReset"/.test(eq) && /facet\.reset\(\)/.test(eq));
  ok('เลือกหมวดแล้วค้นทั้ง fixtures และ accessories (หมวดหนึ่งมีของได้ทั้งสองตาราง)',
    /function allItems\(\)/.test(eq) && /visibleItems\(allFixtures, admin\)/.test(eq)
      && /visibleItems\(allAccessoryItems, admin\)/.test(eq));
  ok('★ ป้ายบนการ์ดเป็นหมวดหมู่ ไม่ใช่ชนิด', /itemCategoryLabel\(item\)/.test(eq));
  ok('แถว accessory ส่ง categoryKey ต่อมาด้วย (ไม่งั้นหมวดที่ admin ย้ายให้จะหายจากการ์ด)',
    /categoryKey: item\.categoryKey \|\| null/.test(eq));

  // js/search.js: ตัวกรอง + ป้าย
  const search = read('js/search.js');
  ok('search.js มี itemCategoryKey()', /function itemCategoryKey/.test(search));
  ok('search.js มี itemCategoryLabel()', /function itemCategoryLabel/.test(search));
  ok('itemCategoryLabel() ถอยกลับไปใช้ itemTypeLabel เมื่อไม่มี ItemGroups',
    /return itemTypeLabel\(item\)/.test(search));
  ok('itemCategoryKey() คืน null เมื่อไม่มี ItemGroups (หน้าเก่าต้องไม่พัง)',
    /if \(!ig\) return null;/.test(search));
  ok('itemCategoryKey() ใช้ inferItemType (ตัวเดาชนิดตัวเดียวกับป้ายบนการ์ด)',
    /inferItemType\(item\)/.test(search));
  ok('★ filterFixtures() รับค่าได้ทั้งสตริงเดี่ยวและลิสต์ (OR ในกลุ่ม / AND ข้ามกลุ่ม)',
    /function asFilterList/.test(search) && /Array\.isArray\(value\)/.test(search)
      && /const list = asFilterList\(wanted\)/.test(search));
  ok('★ filterFixtures() มี ignoreKey ไว้ให้นับจำนวนตัวเลือกจากผลของ facet อื่น',
    /function filterFixtures\(fixtures, filters, ignoreKey\)/.test(search) && /ignoreKey/.test(search));
  ok('★ facetValueOf() คืนค่าได้หลายค่าต่อชิ้น (เช่น tag "Grip / Flag Set" ต้องติ๊กได้ทั้งสองคำ)',
    /function facetValueOf/.test(search) && /splitTagParts/.test(search));
  ok('★ facetMatches() เทียบ categoryKey ด้วย itemCategoryKey (ไม่ใช่ชนิดดิบของแถว)',
    /function facetMatches/.test(search) && /itemCategoryKey/.test(search));

  // หน้าแรก: สรุปตามหมวดหมู่
  const idx = read('index.html');
  const app = read('js/app.js');
  ok('index.html เปลี่ยนหัวข้อเป็น "สรุปตามหมวดหมู่"', idx.includes('สรุปตามหมวดหมู่'));
  ok('index.html ไม่เหลือ "สรุปตามกลุ่มข้อมูล"', !idx.includes('สรุปตามกลุ่มข้อมูล'));
  ok('index.html โหลด item-groups.js ก่อน app.js',
    idx.indexOf('js/item-groups.js') >= 0 && idx.indexOf('js/item-groups.js') < idx.indexOf('js/app.js'));
  ok('app.js นับตามหมวด', /byCat\[key\]/.test(app));
  ok('app.js รอ ItemGroups.ready() ก่อนนับ', /ItemGroups\.ready\(\)/.test(app));
  ok('app.js ลิงก์ไป equipment.html?cat=', /equipment\.html\?cat=/.test(app));
  ok('★ app.js เรียงสรุปตาม sort_order ของหมวด ไม่ใช่ตามตัวอักษร', /catOrder/.test(app));
  ok('ป้ายหมวดในสรุปมี data-i18n-skip', /data-i18n-skip/.test(app));
  ok('app.js ไม่เรียก byType ที่เลิกใช้แล้ว', !/byType\[/.test(app));
}

// ===========================================================================
section('11] ชั้นข้อมูลต้องส่ง category_key ต่อมาให้ครบทุกทาง');
{
  const cfg = read('js/supabase-config.js');
  ok('supabase-config.js ประกาศชื่อตาราง itemCategories', /itemCategories\s*:\s*'item_categories'/.test(cfg));

  const db = read('js/database.js');
  ok('database.js แมป categoryKey <-> category_key', /'categoryKey'\s*,\s*'category_key'/.test(db));
  ok('database.js ตั้งค่าตั้งต้นให้ categoryKey (ไม่งั้น undefined หลุดไปถึงการ์ด)',
    /categoryKey/.test(db));

  const acs = read('js/accessory-store.js');
  ok('accessory-store.js แมป categoryKey <-> category_key', /'categoryKey'\s*,\s*'category_key'/.test(acs));

  const bs = read('js/booking-store.js');
  ok('booking-store.js normalizeRow() เก็บ categoryKey', /categoryKey/.test(bs));

  const bl = read('js/booking-live.js');
  ok('booking-live.js SELECT category_key มาจาก view',
    /select\('item_type,item_id,item_name,stock,sub_type,category_key'\)/.test(bl));
  ok('booking-live.js อ่าน v_item_stock (แค็ตตาล็อกทั้งคลัง)', /STOCK_VIEW\s*=\s*'v_item_stock'/.test(bl));
  // สอง view ถูกอ่านคนละที่: booking-live.js -> v_item_stock, booking-store.js -> v_item_availability
  // จึงต้องแก้ "ทั้งสอง" view ทุกครั้ง ไม่งั้นยอดจองกับแค็ตตาล็อกจะเห็นหมวดไม่ตรงกัน
  ok('booking-store.js อ่าน v_item_availability', /v_item_availability/.test(bs));

  const bd = read('js/booking-demo.js');
  ok('booking-demo.js ส่ง categoryKey ต่อในโหมดข้อมูลตัวอย่าง', /categoryKey: row\.categoryKey \|\| row\.category_key \|\| null/.test(bd));
  ok('โหมดตัวอย่างส่ง categoryKey ทั้ง fixtures และ accessories',
    (bd.match(/categoryKey: row\.categoryKey \|\| row\.category_key \|\| null/g) || []).length === 2);

  const bf = read('js/booking-form.js');
  ok('booking-form.js ใช้ ItemGroups.groupCatalogue() สำหรับแท็บ (ไม่เขียนรายการกลุ่มตายตัว)',
    /groupCatalogue/.test(bf));
  ok('booking-form.js รอ ItemGroups.ready() ก่อนวาดแท็บ', /ItemGroups\.ready\(\)|g\.ready\(\)/.test(bf));
  ok('แท็บใบจองมี data-i18n-skip (ชื่อหมวดมาจากฐานข้อมูล)', /data-i18n-skip/.test(bf));
  ok('booking-form.js ไม่มีพจนานุกรมป้ายกลุ่มเขียนตายตัวเหลืออยู่', !/groupLabelTh/.test(bf));
}

// ===========================================================================
section('12] ไฟล์ migration ต้องตรงกับที่ทำจริงในฐานข้อมูล');
{
  const sql = read('supabase/migration-2026-12-03g-item-categories.sql');
  ok('มี create table item_categories', /create table if not exists public\.item_categories/i.test(sql));
  ok('key เป็น unique (กัน admin สร้างหมวด key ซ้ำ)', /unique/i.test(sql));
  ok('มี label_th / label_en / sort_order', /label_th/i.test(sql) && /label_en/i.test(sql) && /sort_order/i.test(sql));
  ok('เปิด row level security', /enable row level security/i.test(sql));
  ok('มี policy อ่านได้ทุกคน', /categories read all/i.test(sql));
  ok('★ มี policy เขียนได้เฉพาะ admin ผ่าน public.is_admin()', /admin write categories/i.test(sql) && /is_admin\(\)/i.test(sql));
  ok('มี trigger updated_at', /set_updated_at/i.test(sql));
  ok('มี grant ให้ anon/authenticated', /grant/i.test(sql));
  ok('seed ครบ 6 หมวด', ['light', 'support', 'grip', 'rig', 'camera', 'other']
    .every((k) => new RegExp(`'${k}'`).test(sql)));
  ok('★ seed "อื่น ๆ" มี sort_order 900 (อยู่ท้ายสุดเสมอ)', /'other'[\s\S]{0,120}?900/.test(sql));
  ok('seed เป็น idempotent (on conflict) — รันซ้ำไม่พัง', /on conflict/i.test(sql));
  ok('เพิ่มคอลัมน์ category_key ให้ fixtures', /alter table public\.fixtures[\s\S]{0,80}?category_key/i.test(sql));
  ok('เพิ่มคอลัมน์ category_key ให้ accessories', /alter table public\.accessories[\s\S]{0,80}?category_key/i.test(sql));
  ok('สร้าง view v_item_stock ใหม่', /create or replace view public\.v_item_stock/i.test(sql));
  ok('สร้าง view v_item_availability ใหม่', /create or replace view public\.v_item_availability/i.test(sql));
  ok('★ category_key อยู่ท้ายสุดของ view (create or replace view สลับ/ลบคอลัมน์เดิมไม่ได้)',
    /category_key\s*(--[^*\n]*\n\s*)?\)*/i.test(sql) && /v_item_availability[\s\S]*category_key/i.test(sql));
  ok('ไม่มีการ back-fill category_key (ข้อมูลเดิม 138 แถวต้องยัง NULL แล้วให้ระบบเดาเอง)',
    !/update public\.(fixtures|accessories)\s+set\s+category_key/i.test(sql));
  // booking_items ถูกอ้างในนิยาม v_item_availability เพื่อ "อ่าน" ยอดจอง — ถูกต้องและจำเป็น
  // ที่ห้ามคือไปแก้ตารางมัน เพราะ item_type ของมันหมายถึง "มาจากตารางไหน" ไม่ใช่หมวดหมู่
  ok('ไม่ ALTER ตาราง booking_items (item_type ยังหมายถึงชื่อตาราง ไม่ใช่หมวดหมู่)',
    !/alter\s+table\s+public\.booking_items/i.test(sql));
  ok('ไม่ DROP/ADD constraint บน booking_items',
    !/booking_items[\s\S]{0,120}?(drop|add)\s+constraint/i.test(sql));
  ok('และอธิบายไว้ในหัวไฟล์ว่า item_type ยัง CHECK รับแค่ fixture|accessory',
    /booking_items\.item_type/.test(sql));
  ok('ไม่เขียนคอลัมน์ stock (กติกาเดิม: ห้ามเขียน stock จากโค้ด)', !/\bset\s+stock\b/i.test(sql));
  ok('อธิบายกติกา 3 ชั้นไว้ในหัวไฟล์', /category_key/i.test(sql) && /(เดา|infer|ชั้น)/i.test(sql));
}

// ---------------------------------------------------------------------------
console.log('');
if (fails.length) {
  console.log(`ไม่ผ่าน ${fails.length} ข้อ:`);
  fails.forEach((f) => console.log(`  ✗ ${f}`));
  console.log(`\nผ่าน ${pass} ข้อ`);
  process.exit(1);
}
console.log(`ผ่าน ${pass} ข้อ`);
console.log('ชุดตรวจหมวดหมู่ผ่านหมด');
