#!/usr/bin/env node
// test/run-all.mjs - รันชุดตรวจทั้งหมดของโปรเจกต์
// ใช้: node test/run-all.mjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const here = import.meta.dirname;
const suites = [
  ['DOM id wiring (HTML ↔ JS)', 'check-dom-ids.mjs'],
  ['Image references', 'check-images.mjs'],
  ['Data layer + AdminAuth', 'harness.mjs'],
  ['Member admin UI (เรนเดอร์จริงใน DOM ปลอม)', 'check-member-ui.mjs'],
  ['Admin password replacement security', 'check-member-password.mjs'],
  ['Admin mobile connection layout', 'check-admin-connection-mobile.mjs'],
  ['Admin app-data backup snapshot validation', 'check-admin-backup.mjs'],
  ['Booking calendar (ปฏิทินจอง — เรนเดอร์จริงใน DOM ปลอม)', 'check-booking-calendar.mjs'],
  ['Booking job sheet (รายการเต็มของใบงาน — jsdom)', 'check-booking-jobsheet.mjs'],
  ['Booking form (ฟอร์มสร้างใบจองจริง — เรนเดอร์จริงใน DOM ปลอม)', 'check-booking-form.mjs'],
  ['Booking admin (แผงจัดการใบจองของ admin — เรนเดอร์จริงใน DOM ปลอม)', 'check-booking-admin.mjs'],
  ['Booking history (ประวัติใบจองแบบอ่านอย่างเดียวตามสิทธิ์)', 'check-booking-history.mjs'],
  ['My bookings (รายการใบจองของตัวเอง + จบงาน)', 'check-my-bookings.mjs'],
  ['หมวดหมู่ใหญ่ (admin เพิ่ม/แก้/ลบหมวดเองได้จากการ์ด)', 'check-item-categories.mjs'],
  ['สลับภาษา TH/EN (js/i18n.js — พจนานุกรม + ตัวเดิน DOM)', 'check-i18n.mjs'],
  ['แผงกรองแบบติ๊กทุกหน้า (inventory · accessories · setbuilder) · ข้ามเองถ้าไม่มี jsdom', 'check-facet-pages.mjs'],
  ['เบราว์เซอร์จำลอง (jsdom) — หน้าเว็บจริงทั้งหน้า · ข้ามเองถ้าไม่ได้ติดตั้ง jsdom', 'smoke-browser.mjs'],
];

let failed = 0;
for (const [label, file] of suites) {
  console.log(`\n########## ${label} ##########`);
  const r = spawnSync(process.execPath, [path.join(here, file)], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}

console.log(failed
  ? `\nมี ${failed} ชุดตรวจที่ไม่ผ่าน\n`
  : '\nทุกชุดตรวจผ่านหมด\n');
process.exit(failed ? 1 : 0);
