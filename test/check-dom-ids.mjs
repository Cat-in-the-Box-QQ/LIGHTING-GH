// test/check-dom-ids.mjs
// ตรวจว่า id ที่โค้ด JavaScript เรียกผ่าน getElementById() มีอยู่จริงในหน้านั้น ๆ
//
// ทำไมต้องมี: บั๊กที่ทำให้หน้า admin พังคือ admin.html เปลี่ยนช่อง login เป็น
// id "adminEmailInput"/"adminPasswordInput" แล้ว แต่ admin.js ยังเรียก
// getElementById('adminPinInput') ซึ่งไม่มีอยู่ -> ได้ null -> โยน TypeError
// ตอนกด submit และพังเงียบ ๆ ไม่มีอะไรบอกผู้ใช้
//
// รันด้วย: node test/check-dom-ids.mjs

import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';

const ROOT = path.resolve(import.meta.dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// ดึงรายการ <script src="..."> ที่เป็นไฟล์ local (ข้าม CDN)
function localScripts(html) {
  const out = [];
  const re = /<script[^>]+src=["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(html))) {
    const src = m[1];
    if (/^(https?:)?\/\//i.test(src)) continue;   // ข้าม CDN
    out.push(src.replace(/^\.\//, '').split('?')[0]);
  }
  return out;
}

// ดึง script ที่ฝังใน HTML (ข้าม cloudflare beacon / challenge platform)
function inlineScripts(html) {
  const out = [];
  const re = /<script(?![^>]*\bsrc=)(?![^>]*type=["']module["'])[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    const body = m[1];
    if (!body.trim()) continue;
    if (body.includes('cdn-cgi') || body.includes('__CF$cv')) continue;
    out.push(body);
  }
  return out;
}

// id ที่ "ประกาศ" ไว้ — ทั้งใน markup จริงและใน template string ที่ JS สร้างขึ้นทีหลัง
function declaredIds(source) {
  const ids = new Set();
  // id="foo" / id='foo'
  let re = /\bid=["']([^"'{}]+)["']/g;
  let m;
  while ((m = re.exec(source))) ids.add(m[1].trim());
  // id="${...}" แบบมี prefix คงที่ เช่น id="${formId}-cancel" -> จับส่วนท้ายไว้ด้วย
  re = /\bid=["']([^"']*)\$\{[^"']*["']/g;
  while ((m = re.exec(source))) {
    const parts = m[1].split(/[^A-Za-z0-9_-]+/).filter(Boolean);
    parts.forEach((p) => ids.add(`*${p}`));   // marker: suffix แบบ dynamic
  }
  return ids;
}

// id ที่ "ถูกเรียกใช้" ผ่าน getElementById
function referencedIds(jsSource) {
  const ids = new Set();
  const re = /getElementById\(\s*["']([^"']+)["']\s*\)/g;
  let m;
  while ((m = re.exec(jsSource))) ids.add(m[1]);
  return ids;
}

function matches(declared, id) {
  if (declared.has(id)) return true;
  // id dynamic เช่น `${formId}-cancel` -> โค้ดเรียก 'adminFixtureCreateForm-cancel'
  for (const marker of declared) {
    if (!marker.startsWith('*')) continue;
    const suffix = marker.slice(1);
    if (suffix && id.endsWith(suffix)) return true;
  }
  return false;
}

const pages = fs.readdirSync(ROOT).filter((f) => f.endsWith('.html'));
let failures = 0;
let checked = 0;

console.log('');
for (const page of pages.sort()) {
  const html = read(page);
  const scripts = localScripts(html);
  const inline = inlineScripts(html);

  const declared = declaredIds(html);
  const jsSources = [];
  for (const s of scripts) {
    if (!fs.existsSync(path.join(ROOT, s))) {
      console.log(`  !! ${page}: อ้างไฟล์ที่ไม่มีอยู่ -> ${s}`);
      failures++;
      continue;
    }
    const code = read(s);
    declaredIds(code).forEach((x) => declared.add(x));
    jsSources.push({ name: s, code });
  }
  inline.forEach((code, i) => {
    declaredIds(code).forEach((x) => declared.add(x));
    jsSources.push({ name: `${page} (inline #${i})`, code });
  });

  const missing = [];
  for (const { name, code } of jsSources) {
    for (const id of referencedIds(code)) {
      checked++;
      if (!matches(declared, id)) missing.push({ file: name, id });
    }
  }

  if (missing.length) {
    failures += missing.length;
    console.log(`  ✗ ${page}`);
    for (const { file, id } of missing) {
      console.log(`      ${file} เรียก getElementById('${id}') แต่ไม่มี id นี้ในหน้า`);
    }
  } else {
    console.log(`  ✓ ${page}  (${scripts.length} ไฟล์ JS, id ถูกเรียก ${jsSources.reduce((n, s) => n + referencedIds(s.code).size, 0)} ตัว)`);
  }
}

// เช็กเพิ่ม: ไฟล์ js/*.js ทุกตัวต้องถูกโหลดจากอย่างน้อยหนึ่งหน้า
// (กันกรณีแบบ data/database.js ที่เขียนไว้แต่ไม่มีหน้าไหนโหลดเลย)
const jsFiles = fs.readdirSync(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js'));
const loadedAnywhere = new Set();
for (const page of pages) localScripts(read(page)).forEach((s) => loadedAnywhere.add(s.replace(/^js\//, '')));
const orphans = jsFiles.filter((f) => !loadedAnywhere.has(f));

console.log('');
if (orphans.length) {
  console.log(`  ⚠ ไฟล์ใน js/ ที่ไม่มีหน้าไหนโหลดเลย: ${orphans.join(', ')}`);
  console.log('    (ถ้าตั้งใจเก็บไว้เป็น reference ให้ข้ามได้ แต่ถ้าควรใช้งานแปลว่า wiring หาย)');
} else {
  console.log('  ✓ js/ ทุกไฟล์ถูกโหลดจากอย่างน้อยหนึ่งหน้า');
}


// ---------------------------------------------------------------------------
// เช็กเพิ่ม: โมดูลที่ต้องถูกอ่านผ่าน window.X ต้อง "ส่งออก" ตัวเองขึ้น window จริง
//
// บั๊กจริงที่หลุดไปถึง production สองรอบ: โมดูลเขียนเป็น
//     const AdminAuth = (function () { ... })();
// ซึ่งตามสเปกของ classic script แล้ว const ระดับบนสุด "ไม่" กลายเป็น property ของ
// window (ต่างจาก var/function declaration) — ตัว identifier ยังเรียกข้ามไฟล์ได้ปกติ
// แต่ทุกจุดที่อ่าน `window.AdminAuth` จะได้ undefined "เงียบ ๆ" ไม่ error ไม่พัง
// ผลที่ผู้ใช้เห็นคือพฤติกรรมผิด เช่น
//     · booking.html คิดว่ายังไม่ได้ sign in จึงเปิดปฏิทินเป็นข้อมูลตัวอย่าง
//     · ItemGroups.canManage() เป็น false เสมอ -> admin ไม่เห็นปุ่ม "+ − จัดการหมวด"
//       และทุกคำสั่งเขียนหมวดถูกปฏิเสธด้วยข้อความ "ต้องเป็น admin"
// ชุดตรวจนี้จึงเทียบ "คนที่ประกาศ" กับ "คนที่อ่านผ่าน window." ทั้งโปรเจกต์
// ---------------------------------------------------------------------------
{
  const stripComments = (code) => code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1 ');

  const allJs = jsFiles.map((f) => `js/${f}`);
  // รหัสทั้งหมดที่ต้องสแกน = js/*.js + <script> ที่ฝังในหน้าเว็บ
  const sources = allJs.map((rel) => ({ rel, code: stripComments(read(rel)) }));
  for (const page of pages) {
    inlineScripts(read(page)).forEach((body, i) => {
      sources.push({ rel: `${page}#inline${i + 1}`, code: stripComments(body) });
    });
  }

  // (1) ใครประกาศโมดูลเป็น const/let ตัวพิมพ์ใหญ่บ้าง
  const declared = new Map();      // name -> [rel, ...]
  // รับทุกรูปที่โปรเจกต์นี้ใช้จริง: `= (function () {`, `= (() => {`, `= function () {`
  const reDecl = /(?:^|\n)\s*(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*=\s*(?:\(\s*(?:function\b|\(\s*\)\s*=>)|function\b)/g;
  for (const src of sources) {
    let m;
    reDecl.lastIndex = 0;
    while ((m = reDecl.exec(src.code))) {
      const list = declared.get(m[1]) || [];
      list.push(src.rel);
      declared.set(m[1], list);
    }
  }

  // (2) ใครอ่านผ่าน window.<name> บ้าง (รวม `window.X = ...` ด้วย — การอ่านใน if ก็ต้องนับ)
  const reUse = /window\.([A-Z][A-Za-z0-9_]*)/g;
  const usedVia = new Map();       // name -> Set(rel)
  for (const src of sources) {
    let m;
    reUse.lastIndex = 0;
    while ((m = reUse.exec(src.code))) {
      const set = usedVia.get(m[1]) || new Set();
      set.add(src.rel);
      usedVia.set(m[1], set);
    }
  }

  let exportChecked = 0;
  const broken = [];
  for (const [name, files] of declared) {
    const readers = usedVia.get(name);
    if (!readers || !readers.size) continue;             // ไม่มีใครอ่านผ่าน window. ก็ไม่ต้องส่งออก
    const owner = files.find((rel) => rel.startsWith('js/'));
    if (!owner) continue;                                 // ประกาศในสคริปต์ฝังในหน้า — ข้าม
    exportChecked++;
    const code = read(owner);
    // รับทั้ง `window.X = X;` และ `window.X = (function…` (ประกาศทับ window ตรง ๆ)
    const exported = new RegExp(`window\\.${name}\\s*=`).test(stripComments(code));
    if (!exported) broken.push(`${owner} ประกาศ const ${name} แต่มีผู้อ่านผ่าน window.${name} ใน ${[...readers].join(', ')}`);
  }
  if (broken.length) {
    broken.forEach((b) => { console.log(`  !! ${b}`); failures++; });
  } else {
    console.log(`  ✓ โมดูลที่ถูกอ่านผ่าน window.X ส่งตัวเองขึ้น window ครบทุกตัว (ตรวจไป ${exportChecked} ตัว)`);
    checked += exportChecked;
  }
}

console.log('');
try {
  assert.strictEqual(failures, 0, `พบ id ที่ไม่ตรงกัน ${failures} จุด`);
  console.log(`สรุป: ตรวจ id ไป ${checked} จุด — ผ่านหมด\n`);
} catch (err) {
  console.log(`สรุป: ${err.message}\n`);
  process.exit(1);
}
