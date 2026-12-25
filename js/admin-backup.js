// Admin-only app-data snapshots. This is independent of Supabase Pro backups,
// but it intentionally does not export Supabase Auth credentials or project config.
(() => {
  'use strict';
  const FORMAT = 'lighting-gh-app-backup';
  const VERSION = 1;
  const MAX_FILE_BYTES = 25 * 1024 * 1024;
  const TABLES = ['fixtures', 'accessories', 'members', 'item_categories', 'bookings', 'booking_items', 'repair_records'];
  let snapshot = null;
  let busy = false;
  const byId = (id) => document.getElementById(id);
  const isAdmin = () => window.AdminAuth?.getRole?.() === 'admin';

  function report(text, error = false) {
    const node = byId('appBackupStatus');
    if (!node) return;
    node.textContent = text;
    node.className = `small mt-2 ${error ? 'text-danger' : 'text-success'}`;
  }
  function summary(tables) {
    return TABLES.map((name) => `${name} ${tables[name].length}`).join(' · ');
  }
  async function readAll(table) {
    const rows = [];
    const pageSize = 500;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await window.sb.from(table).select('*').range(from, from + pageSize - 1);
      if (error) throw new Error(`${table}: ${error.message || error}`);
      const page = Array.isArray(data) ? data : [];
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
  }
  async function collect() {
    if (!isAdmin()) throw new Error('เฉพาะ admin เท่านั้นที่ทำ Backup/Restore ได้');
    if (!window.sb) throw new Error('ยังเชื่อมต่อ Supabase ไม่ได้');
    const tables = {};
    for (const name of TABLES) tables[name] = await readAll(name);
    return { format: FORMAT, version: VERSION, createdAt: new Date().toISOString(), app: 'LIGHTING-GH', tables };
  }
  function download(data, prefix = 'lighting-gh-backup') {
    const date = new Date(data.createdAt || Date.now()).toISOString().replace(/[:.]/g, '-');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${prefix}-${date}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  async function doBackup(label = 'Backup') {
    report('กำลังอ่านข้อมูลจากฐานข้อมูล…');
    const data = await collect();
    download(data);
    report(`${label} สำเร็จ · ${summary(data.tables)}`);
    return data;
  }
  function validate(value) {
    if (!value || value.format !== FORMAT || value.version !== VERSION || !value.tables || typeof value.tables !== 'object') {
      throw new Error('ไฟล์ไม่ใช่ Backup ของเว็บนี้ หรือเป็นเวอร์ชันที่ไม่รองรับ');
    }
    for (const name of TABLES) if (!Array.isArray(value.tables[name])) throw new Error(`ไฟล์ขาดตาราง ${name}`);
    return value;
  }
  async function restore() {
    if (!isAdmin()) throw new Error('เฉพาะ admin เท่านั้นที่ทำ Backup/Restore ได้');
    if (!snapshot) throw new Error('กรุณาเลือกไฟล์ Backup ก่อน');
    if (!window.confirm(`ไฟล์สำรอง: ${snapshot.createdAt || 'ไม่ทราบวันที่'}\n${summary(snapshot.tables)}\n\nRestore จะแทนที่ข้อมูลเว็บปัจจุบัน ต้องการทำต่อหรือไม่?`)) return;
    // Save the current state as a safety file before any destructive restore.
    await doBackup('สำรองข้อมูลปัจจุบันก่อน Restore');
    if (window.prompt('ไฟล์สำรองข้อมูลปัจจุบันถูกดาวน์โหลดแล้ว\nพิมพ์ RESTORE เพื่อยืนยันการเขียนทับ') !== 'RESTORE') {
      report('ยกเลิก Restore แล้ว · เก็บไฟล์สำรองข้อมูลปัจจุบันไว้แล้ว');
      return;
    }
    report('กำลัง Restore ข้อมูล… อย่าปิดหน้า');
    const { data, error } = await window.sb.rpc('restore_app_data_snapshot', { p_snapshot: snapshot });
    if (error) throw new Error(error.message || String(error));
    report(`Restore สำเร็จ · ${JSON.stringify(data)} · กำลังโหลดหน้าใหม่`);
    window.setTimeout(() => window.location.reload(), 1200);
  }
  function init() {
    const backupButton = byId('downloadAppBackupBtn');
    const input = byId('restoreAppBackupFile');
    const restoreButton = byId('restoreAppBackupBtn');
    if (!backupButton || !input || !restoreButton) return;
    backupButton.addEventListener('click', async () => {
      if (busy) return;
      busy = true; backupButton.disabled = true;
      try { await doBackup(); }
      catch (err) { report(`Backup ไม่สำเร็จ: ${err.message || err}`, true); }
      finally { busy = false; backupButton.disabled = false; }
    });
    input.addEventListener('change', async () => {
      snapshot = null; restoreButton.disabled = true;
      const file = input.files?.[0];
      if (!file) return report('');
      try {
        if (file.size > MAX_FILE_BYTES) throw new Error('ไฟล์ใหญ่เกิน 25 MB');
        snapshot = validate(JSON.parse(await file.text()));
        restoreButton.disabled = !isAdmin();
        report(`เลือกไฟล์แล้ว · ${snapshot.createdAt || 'ไม่ทราบวันที่'} · ${summary(snapshot.tables)}`);
      } catch (err) {
        input.value = '';
        report(`อ่านไฟล์ไม่ได้: ${err.message || err}`, true);
      }
    });
    restoreButton.addEventListener('click', async () => {
      if (busy) return;
      busy = true; restoreButton.disabled = true; backupButton.disabled = true;
      try { await restore(); }
      catch (err) { report(`Restore ไม่สำเร็จ: ${err.message || err}`, true); }
      finally { busy = false; backupButton.disabled = false; restoreButton.disabled = !snapshot || !isAdmin(); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
  window.AdminBackup = { collect, validate, tables: TABLES.slice() };
})();
