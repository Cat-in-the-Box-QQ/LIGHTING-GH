#!/usr/bin/env node
// Security regression checks for admin-only password replacement on the existing Auth user.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const fn = fs.readFileSync(path.join(ROOT, 'supabase/functions/admin-set-member-password/index.ts'), 'utf8');
const editor = fs.readFileSync(path.join(ROOT, 'js/inline-member-editor.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
const checks = [
  ['function verifies the caller token with Supabase Auth', /auth\.getUser\(token\)/.test(fn)],
  ['only active admin role can set passwords', /operator\.role !== 'admin' \|\| operator\.active !== true/.test(fn)],
  ['target account is resolved by the existing members row', /from\('members'\)[\s\S]*?\.eq\('id', memberId\)/.test(fn)],
  ['password is updated for the existing auth_uid, not a new account', /updateUserById\([\s\S]*?target\.auth_uid/.test(fn)],
  ['password is length-validated on the server', /password\.length < 12 \|\| password\.length > 128/.test(fn)],
  ['function does not return or log the password', !/console\.(log|error)\([^\n]*password/i.test(fn) && /Never return or log the password/.test(fn)],
  ['browser never uses service-role credentials', !/SERVICE_ROLE|service_role/i.test(editor + html)],
  ['editor calls the protected Edge Function', /functions\.invoke\('admin-set-member-password'/.test(editor)],
  ['editor asks for confirmation and matching password twice', /password !== confirmation/.test(editor) && /window\.confirm\(/.test(editor)],
  ['password fields clear after success', /passwordInput\.value = ''[\s\S]*?confirmInput\.value = ''/.test(editor)],
];
let failures = 0;
for (const [label, ok] of checks) {
  console.log(`  ${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
}
console.log(`\nPassword reset security checks: ${checks.length - failures}/${checks.length}`);
process.exit(failures ? 1 : 0);
