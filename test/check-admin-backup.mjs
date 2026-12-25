#!/usr/bin/env node
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import assert from 'node:assert/strict';

const source = fs.readFileSync(path.join(import.meta.dirname, '../js/admin-backup.js'), 'utf8');
const window = { AdminAuth: { getRole: () => 'admin' }, setTimeout };
const document = { readyState: 'complete', getElementById: () => null };
vm.runInNewContext(source, { window, document, Blob, URL, setTimeout });
const api = window.AdminBackup;
assert.ok(api, 'module exposes its testable API');
assert.deepEqual(Array.from(api.tables), ['fixtures','accessories','members','item_categories','bookings','booking_items','repair_records']);
const tables = Object.fromEntries(api.tables.map((name) => [name, []]));
const valid = { format: 'lighting-gh-app-backup', version: 1, createdAt: '2026-12-18T00:00:00.000Z', tables };
assert.equal(api.validate(valid), valid, 'accepts a complete app-data snapshot');
assert.throws(() => api.validate({ ...valid, format: 'other' }), /ไม่ใช่ Backup/);
assert.throws(() => api.validate({ ...valid, version: 999 }), /ไม่ใช่ Backup/);
const missing = { ...tables }; delete missing.members;
assert.throws(() => api.validate({ ...valid, tables: missing }), /ขาดตาราง members/);
console.log('ผ่าน 5 ข้อ — app backup snapshot format and validation');
