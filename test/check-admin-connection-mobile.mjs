#!/usr/bin/env node
// Ensure the Supabase diagnostics stay compact on the admin login page on mobile.
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.join(import.meta.dirname, '..');
const js = fs.readFileSync(path.join(ROOT, 'js/admin.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
const checks = [
  ['connection diagnostics are inside a native collapsed details section', /<details class="supabase-connection-details mt-2">[\s\S]*?<summary class="small">ดูรายละเอียดการเชื่อมต่อ<\/summary>[\s\S]*?<\/details>/.test(js)],
  ['large table is wrapped responsively', /<div class="table-responsive">[\s\S]*?<table class="table table-sm small mb-2">/.test(js)],
  ['mobile breakpoint reduces panel padding and action sizing', /@media \(max-width: 575\.98px\)\s*\{[^}]*#connectionPanel\s*\{\s*padding:\s*\.7rem/s.test(css)],
  ['diagnostic cell values can wrap on narrow screens', /supabase-connection-details \.table th,[\s\S]*?overflow-wrap:\s*anywhere/s.test(css)],
];
let failures = 0;
for (const [label, ok] of checks) {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
}
console.log(`\nAdmin mobile connection layout: ${checks.length - failures}/${checks.length}`);
process.exit(failures ? 1 : 0);
