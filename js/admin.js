// admin.js - หน้า Admin
// แก้จากเวอร์ชันเดิมที่พัง: ฟอร์มใน admin.html เป็น Email + Password แต่โค้ดไปหา
// element id 'adminPinInput' ที่ไม่มีอยู่ ทำให้ pinInput = null และโยน TypeError
// ทันทีที่กด submit -> เข้าหน้า admin ไม่ได้
//
// เวอร์ชันนี้: login ผ่าน Supabase Auth (email + password) เท่านั้น และแสดงสถานะ
// การเชื่อมต่อ Supabase ให้เห็นชัด ๆ ว่าตอนนี้ข้อมูลวิ่งจากที่ไหน

document.addEventListener('DOMContentLoaded', async () => {
  const lockScreen = document.getElementById('adminLockScreen');
  const app = document.getElementById('adminApp');
  const loginForm = document.getElementById('adminLoginForm');
  const emailInput = document.getElementById('adminEmailInput');
  const passwordInput = document.getElementById('adminPasswordInput');
  const loginBtn = document.getElementById('adminLoginBtn');
  const loginStatus = document.getElementById('adminLoginStatus');
  const status = document.getElementById('adminStatus');

  const verifyModal = bootstrap.Modal.getOrCreateInstance(document.getElementById('verifyStatusModal'));
  const hiddenModal = bootstrap.Modal.getOrCreateInstance(document.getElementById('hiddenItemsModal'));
  const itemModal = bootstrap.Modal.getOrCreateInstance(document.getElementById('adminItemModal'));

  function showStatus(message, ok = true) {
    if (!status) return;
    status.className = (ok ? 'text-success' : 'text-danger') + ' small';
    status.textContent = message;
    clearTimeout(window.__adminStatusTimer);
    window.__adminStatusTimer = setTimeout(() => { status.textContent = ''; }, 5000);
  }

  function showLoginError(message, ok = false) {
    if (!loginStatus) return;
    loginStatus.className = 'small mt-2 ' + (ok ? 'text-success' : 'text-danger');
    loginStatus.textContent = message || '';
  }

  function setLoginBusy(busy) {
    if (loginBtn) {
      loginBtn.disabled = busy;
      loginBtn.textContent = busy ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบผู้ดูแลระบบ';
    }
    if (emailInput) emailInput.disabled = busy;
    if (passwordInput) passwordInput.disabled = busy;
  }

  async function refreshData() {
    await Promise.all([DB.load(), AccessoryStore.load(), VerificationStore.load()]);
  }

  // ---------------- แผงสถานะ Supabase ----------------
  // แยกสถานะ "รายตาราง" เพราะ fixtures กับ accessories ต่อติดไม่พร้อมกันได้
  // (เช่น ตารางหนึ่งมีข้อมูล อีกตารางว่าง -> ตัวหนึ่งขึ้น supabase อีกตัว local)
  function tableStateLabel(st) {
    if (st.isSupabase) return '<span class="badge bg-success">ผ่านเน็ต · Supabase</span>';
    if (!st.tableExists && !st.reachable) return '<span class="badge bg-danger">เข้าไม่ได้</span>';
    if (st.tableExists && st.reachable) return '<span class="badge bg-warning text-dark">ตารางว่าง</span>';
    return '<span class="badge bg-warning text-dark">โหมด local (fallback)</span>';
  }

  function renderConnectionPanel() {
    const box = document.getElementById('supabaseStatusBox');
    if (!box) return;

    const db = DB.status();
    const acc = AccessoryStore.status();
    const diag = window.SB_DIAG || {};

    const allOnline = db.isSupabase && acc.isSupabase;
    const anyOnline = db.isSupabase || acc.isSupabase;

    const headline = allOnline
      ? '<span class="badge bg-success">เชื่อมต่อ Supabase ครบทุกตาราง</span>'
      : (anyOnline
        ? '<span class="badge bg-warning text-dark">เชื่อมต่อได้บางตาราง</span>'
        : '<span class="badge bg-danger">ไม่ได้เชื่อม Supabase · ใช้ข้อมูลในเครื่อง</span>');

    const explain = allOnline
      ? 'ข้อมูลวิ่งผ่านเน็ตจากฐานข้อมูลกลาง — แก้ไขแล้วซิงก์ทันทีทุกเครื่อง'
      : (anyOnline
        ? 'บางตารางยังใช้ข้อมูลในเครื่องอยู่ ดูรายละเอียดด้านล่าง'
        : 'ตอนนี้การแก้ไขถูกเก็บใน localStorage ของเครื่องนี้เท่านั้น (ไม่ซิงก์กับเครื่องอื่น)');

    const rows = [
      ['Project URL', diag.url || '-'],
      ['โหลด supabase-js จาก CDN', diag.libLoaded ? 'ผ่าน' : '<span class="text-danger">ไม่ผ่าน</span>'],
      ['สร้าง client', diag.clientReady ? 'ผ่าน' : '<span class="text-danger">ไม่ผ่าน</span>'],
      [`ตาราง <code>${db.table}</code>`, `${tableStateLabel(db)} <span class="text-muted">· ${db.fixtureCount} รายการ</span>`],
      [`ตาราง <code>${acc.table}</code>`, `${tableStateLabel(acc)} <span class="text-muted">· ${acc.count} รายการ</span>`],
    ];

    const errorText = db.error || acc.error || diag.error || null;

    box.innerHTML = `
      <div class="supabase-connection-heading d-flex justify-content-between align-items-center gap-2 flex-wrap">
        <div class="small"><strong>การเชื่อมต่อ Supabase</strong> ${headline}</div>
        <div class="supabase-connection-actions d-flex gap-2 flex-wrap">
          <button id="recheckSupabaseBtn" class="btn btn-outline-dark btn-sm" type="button">ตรวจซ้ำ</button>
          ${allOnline ? '' : '<button id="importToSupabaseBtn" class="btn btn-dark btn-sm" type="button">Import ข้อมูล local ขึ้น Supabase</button>'}
        </div>
      </div>
      <details class="supabase-connection-details mt-2">
        <summary class="small">ดูรายละเอียดการเชื่อมต่อ</summary>
        <div class="small text-muted mt-2 mb-2">${explain}</div>
        <div class="table-responsive">
          <table class="table table-sm small mb-2">
            <tbody>
              ${rows.map(([k, v]) => `<tr><th style="width:38%">${k}</th><td>${v}</td></tr>`).join('')}
            </tbody>
          </table>
        </div>
        ${errorText
          ? `<div class="alert alert-warning small mb-2 py-2"><strong>หมายเหตุ:</strong> ${errorText}</div>`
          : ''}
        ${db.writeError || acc.writeError
          ? `<div class="alert alert-danger small mb-0 py-2"><strong>บันทึกไม่สำเร็จล่าสุด:</strong> ${db.writeError || acc.writeError}</div>`
          : ''}
      </details>
    `;

    document.getElementById('recheckSupabaseBtn')?.addEventListener('click', async () => {
      await refreshData();
      renderConnectionPanel();
      await renderDataSummary();
      await renderHiddenList();
      showStatus('ตรวจการเชื่อมต่อซ้ำแล้ว');
    });

    document.getElementById('importToSupabaseBtn')?.addEventListener('click', async () => {
      if (!window.sb) {
        showStatus('Supabase client ไม่พร้อมใช้งาน — import ไม่ได้', false);
        return;
      }
      if (!window.confirm('จะเขียนข้อมูลจาก data/*.json ขึ้นตาราง Supabase (ทับรายการ id เดิม) ต่อหรือไม่?')) return;
      const btn = document.getElementById('importToSupabaseBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'กำลังนำเข้าข้อมูล...'; }
      try {
        const fxCount = await DB.importLocalToSupabase();
        const accCount = await AccessoryStore.importLocalToSupabase();
        await refreshData();
        renderConnectionPanel();
        await renderDataSummary();
        await renderHiddenList();
        showStatus(`นำเข้าข้อมูลแล้ว: อุปกรณ์ ${fxCount} รายการ, อุปกรณ์เสริม ${accCount} รายการ`);
      } catch (err) {
        console.error(err);
        showStatus('นำเข้าข้อมูลไม่สำเร็จ: ' + ((err && err.message) || err), false);
        renderConnectionPanel();
      }
    });
  }

  // ---------------- รายการ verification ----------------
  function renderVerificationList(filterStatus = 'all') {
    const listEl = document.getElementById('verifyList');
    const labelEl = document.getElementById('verifyFilterLabel');
    const modalTitle = document.getElementById('verifyModalTitle');
    const logs = VerificationStore.getAllLogs();
    const filtered = filterStatus === 'all'
      ? logs
      : logs.filter((item) => item.verificationStatus === filterStatus);

    const labels = {
      all: 'แสดงทั้งหมด',
      verified: 'รายการที่ตรวจสอบข้อมูลแล้ว',
      partially_verified: 'รายการที่ตรวจสอบแล้วบางส่วน',
      pending: 'รายการที่ยังไม่ได้ตรวจสอบ',
    };
    const label = labels[filterStatus] || 'แสดงทั้งหมด';
    if (labelEl) labelEl.textContent = label;
    if (modalTitle) modalTitle.textContent = label;

    if (!filtered.length) {
      listEl.innerHTML = '<div class="text-muted">ไม่พบรายการในสถานะนี้</div>';
      return;
    }

    listEl.innerHTML = filtered.map((item) => {
      const statusClass = item.verificationStatus === 'verified'
        ? 'text-success'
        : (item.verificationStatus === 'partially_verified' ? 'text-warning' : 'text-danger');
      return `
        <div class="spec-row" style="align-items:flex-start;">
          <div>
            <strong>${item.brand} ${item.model}</strong>
            <div class="small text-muted">ID ${item.id} · ${item.notes || '-'}</div>
          </div>
          <div style="text-align:right;">
            <div class="small ${statusClass}"><strong>${item.verificationStatus}</strong></div>
            <a class="small" href="fixture.html?id=${item.id}">เปิดหน้า detail</a>
          </div>
        </div>`;
    }).join('');
  }

  async function renderDataSummary() {
    const dbFixtures = DB.getAll();
    const acc = AccessoryStore.getAll();
    const hidden = dbFixtures.filter((i) => i.hidden).length + acc.filter((i) => i.hidden).length;
    const el = document.getElementById('adminDataSummary');
    if (el) {
      el.textContent = `อุปกรณ์ ${dbFixtures.length} รายการ · อุปกรณ์เสริม ${acc.length} รายการ · ถูกซ่อน ${hidden} รายการ`;
    }
  }

  // ---------------- ทีมงานและสิทธิ์ ----------------
  const MEMBER_COLOR_PRESETS = [0, 28, 48, 85, 125, 170, 205, 228, 270, 315, 345];
  const memberText = (text) => window.I18N?.translate ? window.I18N.translate(text) : text;
  function hueToHex(value) {
    const h = ((Math.round(Number(value) || 0) % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * .45 - 1)) * .62;
    const x = c * (1 - Math.abs((h / 60) % 2 - 1));
    const m = .45 - c / 2;
    const rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
      : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return `#${rgb.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('')}`;
  }
  function hexToHue(hex) {
    const match = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!match) return 210;
    const [r, g, b] = match[1].match(/../g).map((v) => parseInt(v, 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
    let h = delta === 0 ? 0 : max === r ? 60 * (((g - b) / delta) % 6)
      : max === g ? 60 * ((b - r) / delta + 2) : 60 * ((r - g) / delta + 4);
    return (Math.round(h) + 360) % 360;
  }
  async function saveMemberColor(memberId, hue, button, statusEl, colorDot, onSaved) {
    const colorHue = Number(hue);
    if (!Number.isInteger(colorHue) || colorHue < 0 || colorHue > 359 || !window.sb?.rpc) {
      if (statusEl) statusEl.textContent = memberText('บันทึกสีไม่ได้ — ตรวจสอบการเชื่อมต่อ');
      return;
    }
    if (button) button.disabled = true;
    if (statusEl) statusEl.textContent = memberText('กำลังบันทึกสี…');
    try {
      const { error } = await window.sb.rpc('admin_set_member_color', {
        p_member_id: String(memberId), p_color_hue: colorHue,
      });
      if (error) throw error;
      await MemberStore.load();
      try { window.BookingLiveProvider?.resetCache?.(); } catch (_) {}
      try { window.BookingCalendar?.refresh?.(); } catch (_) {}
      if (colorDot) colorDot.style.backgroundColor = hueToHex(colorHue);
      if (statusEl?.isConnected) statusEl.textContent = memberText('บันทึกสีประจำตัวแล้ว');
      if (typeof onSaved === 'function') onSaved();
    } catch (err) {
      if (statusEl) statusEl.textContent = memberText(`บันทึกสีไม่สำเร็จ: ${String(err?.message || err || '')}`);
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  }

  function memberColorControl(member, hue) {
    const wrap = document.createElement('span');
    wrap.className = 'member-color-control';
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'member-color-dot';
    dot.style.backgroundColor = hueToHex(hue);
    dot.title = memberText('กำหนดสีประจำตัว');
    dot.setAttribute('aria-label', `${memberText('กำหนดสีให้')} ${member.fullName || member.code || ''}`);
    const palette = document.createElement('div');
    palette.className = 'member-color-popover';
    palette.hidden = true;
    dot.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation?.();
      palette.hidden = !palette.hidden;
    });
    const heading = document.createElement('strong');
    heading.className = 'member-color-popover-title';
    heading.textContent = `${memberText('สีประจำตัว')} · ${member.fullName || member.code || ''}`;
    const customRow = document.createElement('div');
    customRow.className = 'member-color-custom';
    const input = document.createElement('input');
    input.type = 'color';
    input.className = 'member-color-input';
    input.value = hueToHex(hue);
    input.setAttribute('aria-label', memberText('เลือกสีประจำตัว'));
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn btn-outline-dark btn-sm';
    save.textContent = memberText('บันทึกสี');
    const status = document.createElement('span');
    status.className = 'member-color-status small text-muted';
    input.addEventListener('input', () => { dot.style.backgroundColor = input.value; });
    save.addEventListener('click', () => {
      const nextHue = hexToHue(input.value);
      input.value = hueToHex(nextHue);
      saveMemberColor(member.id, nextHue, save, status, dot, () => { palette.hidden = true; });
    });
    customRow.append(input, save);
    const presets = document.createElement('div');
    presets.className = 'member-color-presets';
    MEMBER_COLOR_PRESETS.forEach((presetHue) => {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'member-color-swatch';
      swatch.style.backgroundColor = hueToHex(presetHue);
      swatch.title = `${presetHue}°`;
      swatch.setAttribute('aria-label', `${memberText('สีสำเร็จรูป')} ${presetHue}°`);
      swatch.addEventListener('click', () => {
        input.value = hueToHex(presetHue);
        saveMemberColor(member.id, presetHue, swatch, status, dot, () => { palette.hidden = true; });
      });
      presets.appendChild(swatch);
    });
    palette.append(heading, customRow, presets, status);
    wrap.append(dot, palette);
    return wrap;
  }

  // ทุกค่าในตารางนี้มาจากฐานข้อมูล จึงใช้ createElement/textContent ทั้งหมด
  // ไม่ร้อย innerHTML ตรง ๆ — ชื่อ/หมายเหตุเป็นข้อความที่คนอื่นพิมพ์ได้
  // ถ้าร้อยตรง ๆ จะเปิดช่อง XSS ให้คนที่ถูกเพิ่มเข้ามาในตาราง members
  //
  // โครง <table> ที่ไม่มีข้อมูลผู้ใช้ร้อยด้วย innerHTML ได้ (เป็น markup คงที่)
  //
  // สิทธิ์: admin เห็นทุกแถว + ปุ่มแก้ไข/ปิดใช้งาน
  //        crew เห็นแถวเดียวของตัวเอง + ปุ่มจองเท่านั้น
  // RLS กันไว้ที่ฐานข้อมูลอยู่แล้ว (crew อ่าน members ได้แค่แถวตัวเอง)
  // ตัวกรองข้างล่างจึงเป็นแค่ชั้น UI — กันโหมด local และกันเรนเดอร์ปุ่มที่กดแล้วจะ error
  function renderMembers() {
    const listEl = document.getElementById('memberList');
    const summaryEl = document.getElementById('memberSummary');
    const pendingBox = document.getElementById('memberPendingBox');
    const problemBox = document.getElementById('memberProblemBox');
    if (!listEl) return;

    const st = MemberStore.status();
    const viewerRole = AdminAuth.getRole();
    const viewerIsAdmin = viewerRole === 'admin';
    const viewerIsBooking = viewerRole === 'booking';
    const viewerCanSeeRoster = viewerIsAdmin || viewerIsBooking;
    const viewerId = String((AdminAuth.getMember() || {}).id || '');
    const myEmail = String(AdminAuth.getEmail() || '').trim().toLowerCase();
    // "แถวของตัวเอง" เทียบทั้ง id และอีเมล — ในโหมด local แถวอาจไม่มี id ตรงกับ session
    const isSelfRow = (m) => (
      (!!viewerId && String(m.id) === viewerId)
      || (!!myEmail && String(m.email || '').trim().toLowerCase() === myEmail)
    );

    // เรียงสำหรับแสดงผล: คนที่ถูกปิดใช้งานขึ้นก่อน (นี่คือคิวที่ admin ต้องดู)
    // ตามด้วย admin ก่อน crew แล้วค่อยเรียงตามรหัส
    // ทำสำเนาเพราะ getAll() คืน array ภายใน — ห้าม sort ทับของ store
    // (store เรียงตาม code ไว้ให้ที่อื่นใช้ คงที่)
    //
    // ตัวเทียบต้องให้ "ค่าน้อย = ขึ้นก่อน" จึงจัดอันดับเป็นเลขแล้วลบกัน
    // (เขียนกลับด้านจะได้ลำดับตรงข้ามโดยไม่ error — เคยพลาดมาแล้ว)
    const inactiveRank = (m) => (m.active === true ? 1 : 0);
    const roleRank = (m) => (m.role === 'admin' ? 0 : m.role === 'booking' ? 1 : 2);
    const all = [...MemberStore.getAll()].sort((a, b) => (
      inactiveRank(a) - inactiveRank(b)
      || roleRank(a) - roleRank(b)
      || String(a.code || '').localeCompare(String(b.code || ''))
    ));
    const visible = viewerCanSeeRoster ? all : all.filter(isSelfRow);

    // ---- แผงเตือนปัญหา ----
    const problems = [];
    if (!st.isSupabase) {
      problems.push('รายชื่อที่เห็นตอนนี้ไม่ใช่ข้อมูลจริง (โหมด local) — กด "ตรวจซ้ำ" เมื่อ Supabase กลับมาแล้ว');
    }
    if (st.error) problems.push(String(st.error));
    if (st.writeError) problems.push('บันทึกล่าสุดไม่สำเร็จ: ' + String(st.writeError));
    const missing = st.missingColumns || [];
    if (missing.length) {
      problems.push(`ตาราง ${st.table} ขาดคอลัมน์: ${missing.map((m) => m.column).join(', ')}`
        + ' — รัน supabase/migration-2026-11-13-member-admin.sql แล้วกด "ตรวจซ้ำ"');
    }
    if (problemBox) {
      problemBox.textContent = problems.join(' · ');
      problemBox.style.display = problems.length ? 'block' : 'none';
    }

    // ---- สรุปจำนวน ----
    if (summaryEl) {
      if (viewerIsBooking) {
        summaryEl.textContent = `สิทธิ์ booking เห็นรายชื่อทีมงานเพื่อดูผู้จอง · booking ใช้งาน ${st.booking} คน`;
      } else if (!viewerIsAdmin) {
        summaryEl.textContent = visible.length
          ? 'นี่คือบัญชีของคุณ — สิทธิ์ทีมงาน (crew) ใช้จองอุปกรณ์ได้อย่างเดียว'
          : 'ไม่พบบัญชีของคุณในตาราง members — ให้ผู้ดูแลระบบ (admin) ตรวจสอบ';
      } else {
        summaryEl.textContent = st.isSupabase
          ? `ผู้ดูแลระบบ (admin) ใช้งาน ${st.admin} คน · booking ใช้งาน ${st.booking} คน · ทีมงาน (crew) ใช้งาน ${st.crew} คน · ปิดใช้งาน ${st.inactive} คน · ทั้งหมด ${st.total} แถว`
          : `ยังไม่เชื่อมต่อกับ Supabase — แสดงข้อมูลจากเครื่องนี้เท่านั้น`;
      }
    }

    // ---- แถบเตือนบัญชีที่ถูกปิดใช้งาน (ของ admin เท่านั้น) ----
    // เดิมเป็นแถบ "รอยืนยัน" — เลิกใช้แล้วเพราะไม่มีขั้นอนุมัติ
    // (migration-2026-11-13b-no-approval.sql: แถวใหม่ active = true ใช้งานได้ทันที)
    const inactiveList = MemberStore.inactive();
    if (pendingBox) {
      if (viewerIsAdmin && inactiveList.length) {
        pendingBox.textContent = `มี ${inactiveList.length} บัญชีถูกปิดใช้งานไว้`
          + ' — บัญชีเหล่านี้เข้าสู่ระบบไม่ได้จนกว่าจะกด "เปิดใช้งาน" คืน';
        pendingBox.style.display = 'block';
      } else {
        pendingBox.style.display = 'none';
      }
    }

    // ---- ตาราง ----
    // crew เห็น 5 คอลัมน์ (ไม่มี สถานะ / จัดการ) เพราะเขาแก้ใครไม่ได้และเห็นแค่แถวตัวเอง
    // หัวตารางเป็น markup คงที่ทั้งหมด (ไม่มีข้อมูลผู้ใช้) จึงร้อย innerHTML ได้
    const colCount = viewerIsAdmin ? 7 : 5;
    listEl.innerHTML = `
      <table class="table table-sm align-middle mb-0">
        <thead>
          <tr>
            <th>รหัส</th>
            <th>ชื่อ</th>
            <th>อีเมล</th>
            <th>สิทธิ์</th>
            ${viewerIsAdmin ? '<th>สถานะ</th>' : ''}
            <th class="text-center">จอง</th>
            ${viewerIsAdmin ? '<th class="text-end">จัดการ</th>' : ''}
          </tr>
        </thead>
        <tbody></tbody>
      </table>`;
    const tbody = listEl.querySelector('tbody');

    if (!visible.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = colCount;
      td.className = 'small text-muted py-3 text-center';
      if (!viewerIsAdmin) {
        td.textContent = 'ไม่พบบัญชีของคุณในตาราง members — ให้ admin ตรวจสอบ';
      } else {
        td.textContent = st.isSupabase
          ? 'ยังไม่มีทีมงานในตาราง members — สร้างบัญชีที่ Supabase → Authentication → Users แล้วกด "ตรวจซ้ำ"'
          : 'โหมด local ไม่มีรายชื่อทีมงานให้จัดการ';
      }
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    visible.forEach((m) => {
      const tr = document.createElement('tr');
      const isSelf = isSelfRow(m);
      if (isSelf) tr.className = 'table-light';

      const storedHue = m.color_hue;
      const colorHue = storedHue !== null && storedHue !== undefined && storedHue !== '' && Number.isInteger(Number(storedHue))
        ? Math.max(0, Math.min(359, Number(storedHue))) : 210;
      const cells = [
        m.code || '(ไม่มีรหัส)',
        (m.fullName || '-') + (isSelf ? '  ← คุณ' : ''),
        m.email || (m.authUid ? '(ไม่มีอีเมล)' : '(ยังไม่ผูกบัญชี)'),
      ];
      cells.forEach((text, index) => {
        const td = document.createElement('td');
        td.className = 'small';
        if (index === 1) {
          const nameLine = document.createElement('span');
          nameLine.className = 'member-name-line';
          if (viewerIsAdmin && m.id) nameLine.appendChild(memberColorControl(m, colorHue));
          else {
            const dot = document.createElement('span');
            dot.className = 'member-color-dot is-static';
            dot.style.backgroundColor = hueToHex(colorHue);
            dot.setAttribute('aria-hidden', 'true');
            nameLine.appendChild(dot);
          }
          const name = document.createElement('span');
          name.textContent = text;
          nameLine.appendChild(name);
          td.appendChild(nameLine);
        } else td.textContent = text;
        tr.appendChild(td);
      });

      // badge สิทธิ์
      const tdRole = document.createElement('td');
      const roleBadge = document.createElement('span');
      // เดิม admin เป็นป้ายดำตัวหนังสือขาว — อ่านยากเหมือนกัน จึงใช้ป้ายพื้นอ่อนคนละโทน
      roleBadge.className = m.role === 'admin' ? 'badge badge-role-admin' : (m.role === 'booking' ? 'badge badge-role-booking' : 'badge badge-role-crew');
      // ค่า role ในตาราง members เป็นภาษาอังกฤษ (admin/crew) — แสดงเป็นไทยให้คนอ่านรู้เรื่อง
      // แต่เก็บค่าจริงไว้ใน title เพราะเวลาคุยกับฐานข้อมูลหรือดู migration ต้องใช้คำนั้น
      roleBadge.textContent = m.role === 'admin' ? 'ผู้ดูแลระบบ' : (m.role === 'booking' ? 'booking' : (m.role === 'crew' ? 'ทีมงาน' : m.role));
      roleBadge.title = `ค่าในฐานข้อมูล: ${m.role}`;
      tdRole.appendChild(roleBadge);
      tr.appendChild(tdRole);

      // badge สถานะ — เฉพาะ admin (crew เห็นแค่แถวตัวเองซึ่งต้อง active อยู่แล้วจึง login ได้)
      if (viewerIsAdmin) {
        const tdActive = document.createElement('td');
        const activeBadge = document.createElement('span');
        activeBadge.className = m.active ? 'badge bg-success' : 'badge bg-danger';
        activeBadge.textContent = m.active ? 'ใช้งาน' : 'ปิดใช้งาน';
        tdActive.appendChild(activeBadge);
        tr.appendChild(tdActive);
      }

      // ปุ่มจอง — อยู่ท้ายชื่อของตัวเองตามที่ต้องการ
      // พาไปหน้าปฏิทินจอง (booking.html) ซึ่งเป็นที่เดียวที่ใช้สร้างใบจอง
      // ฝั่งโน้นจะเปิดโหมดข้อมูลจริงให้อัตโนมัติเพราะบัญชีนี้ sign in อยู่แล้ว
      const tdBook = document.createElement('td');
      tdBook.className = 'text-center';
      if (isSelf) {
        const bookBtn = document.createElement('a');
        bookBtn.className = 'btn btn-outline-dark btn-sm';
        bookBtn.href = 'booking.html?source=live';
        bookBtn.textContent = 'จอง';
        bookBtn.title = 'ไปที่ปฏิทินจอง — กดวันที่ แล้วกด "จองของวันนี้" เพื่อสร้างใบจองในชื่อของคุณ';
        tdBook.appendChild(bookBtn);

      } else {
        // แถวของคนอื่นไม่ใช่ของที่จะกดจองแทน
        tdBook.textContent = '—';
      }
      tr.appendChild(tdBook);

      // ปุ่มจัดการ — ของ admin เท่านั้น
      // crew ไม่มีสิทธิ์เขียนตาราง members (RLS ปฏิเสธ) จึงไม่เรนเดอร์ปุ่มให้กดแล้ว error
      if (viewerIsAdmin) {
        const tdBtn = document.createElement('td');
        tdBtn.className = 'text-end';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn btn-outline-dark btn-sm';
        editBtn.textContent = 'แก้ไข';
        editBtn.addEventListener('click', () => openMemberModal(String(m.id)));
        tdBtn.appendChild(editBtn);

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = m.active
          ? 'btn btn-outline-danger btn-sm ms-1'
          : 'btn btn-dark btn-sm ms-1';
        toggleBtn.textContent = m.active ? 'ปิดใช้งาน' : 'เปิดใช้งาน';
        toggleBtn.addEventListener('click', async () => {
          const turningOff = m.active === true;
          if (turningOff) {
            const head = isSelf
              ? 'ปิดใช้งานบัญชีของคุณเอง?'
              : `ปิดใช้งาน ${m.fullName || m.code || 'สมาชิกรายนี้'}?`;
            const ok = window.confirm(
              head
              + '\n\nจะเข้าสู่ระบบเพื่อใช้สิทธิ์ใด ๆ ไม่ได้อีกจนกว่าจะกดเปิดใช้งานคืน'
              + '\n(ถ้าเป็นผู้ดูแลระบบ (admin) คนสุดท้าย ฐานข้อมูลจะปฏิเสธเพื่อไม่ให้ทุกคนถูกล็อกออก)'
            );
            if (!ok) return;
          }
          toggleBtn.disabled = true;
          try {
            await MemberStore.setActive(String(m.id), !turningOff);
            await refreshMembers();
            // ถ้าปิดใช้งานตัวเองสำเร็จ สิทธิ์ admin หายทันที ต้องโหลดหน้าใหม่
            if (turningOff && isSelf) location.reload();
          } catch (err) {
            console.error('เปลี่ยนสถานะสมาชิกไม่สำเร็จ:', err);
            // ข้อความจาก trigger protect_last_admin เป็นภาษาไทยอยู่แล้ว
            showStatus((err && err.message) || 'เปลี่ยนสถานะไม่สำเร็จ', false);
            toggleBtn.disabled = false;
          }
        });
        tdBtn.appendChild(toggleBtn);

        tr.appendChild(tdBtn);
      }

      tbody.appendChild(tr);

      // แสดงใบจองเต็มแถวใต้แถวเจ้าของ แทนการยัดไว้ในช่องชื่อ
      if (isSelf && m.id) {
        const bookingsRow = document.createElement('tr');
        bookingsRow.className = 'my-bookings-row';
        const bookingsCell = document.createElement('td');
        bookingsCell.colSpan = colCount;
        const ownBookings = document.createElement('div');
        ownBookings.className = 'my-bookings-host';
        bookingsCell.appendChild(ownBookings);
        bookingsRow.appendChild(bookingsCell);
        tbody.appendChild(bookingsRow);
        if (window.MyBookings) window.MyBookings.mount(ownBookings, String(m.id));
      }
    });
  }

  function openMemberModal(memberId) {
    // crew ไม่ควรมาถึงที่นี่ (ปุ่มแก้ไขไม่ถูกเรนเดอร์ให้) — กันไว้เผื่อเรียกจาก console
    // เพราะถึงเปิดฟอร์มได้ RLS ก็ปฏิเสธตอนบันทึกอยู่ดี ดีกว่าให้กรอกเสร็จแล้ว error
    if (AdminAuth.getRole() !== 'admin') {
      showStatus('สิทธิ์ทีมงาน (crew) แก้ไขข้อมูลทีมงานไม่ได้ — ติดต่อผู้ดูแลระบบ (admin)', false);
      return;
    }
    const m = MemberStore.getById(memberId);
    if (!m) {
      showStatus('ไม่พบสมาชิกรายนี้ — กด "ตรวจซ้ำ" แล้วลองใหม่', false);
      return;
    }
    document.getElementById('adminItemModalTitle').textContent = 'แก้ไขทีมงานและสิทธิ์';
    document.getElementById('adminItemModalBody').innerHTML = memberEditorHtml(m, 'adminMemberEditForm', {});
    // พารามิเตอร์ที่ 3 ต้องเป็นฟังก์ชัน onSaved (ไม่ใช่อ็อบเจ็กต์) —
    // ตาม pattern ของ bindAccessoryEditor/bindFixtureEditor
    // ถ้าส่ง { onSaved } ไป typeof !== 'function' จะทำให้บันทึกสำเร็จแต่ไม่ทำอะไรเงียบ ๆ
    bindMemberEditor('adminMemberEditForm', String(m.id), async ({ item }) => {
      itemModal.hide();
      await refreshMembers();
      showStatus(`บันทึกสิทธิ์ของ ${item?.fullName || item?.code || 'ทีมงาน'} แล้ว`);
    }, {
      onCancel: () => itemModal.hide(),
    });
    itemModal.show();
  }

  async function refreshMembers() {
    try {
      await MemberStore.load();
    } catch (err) {
      console.warn('โหลดรายชื่อทีมงานไม่สำเร็จ:', err);
    }
    renderMembers();
  }

  async function renderHiddenList() {
    const listEl = document.getElementById('hiddenItemsList');
    if (!listEl) return;

    const fixtureHidden = DB.getAll().filter((item) => item.hidden);
    const accessoryHidden = AccessoryStore.getAll().filter((item) => item.hidden);
    const allHidden = [
      ...fixtureHidden.map((item) => ({
        kind: 'fixture', id: item.id, type: typeNameLabel('fixture'),
        label: `${item.brand} ${item.model}`, link: `fixture.html?id=${item.id}`,
      })),
      ...accessoryHidden.map((item) => ({
        kind: 'accessory', id: item.id, type: typeNameLabel('accessory'),
        label: `${item.name}${item.brand ? ` (${item.brand})` : ''}`, link: 'accessories.html',
      })),
    ];

    const countEl = document.getElementById('hiddenCount');
    if (countEl) countEl.textContent = allHidden.length;

    if (!allHidden.length) {
      listEl.innerHTML = '<div class="text-muted">ไม่มีรายการที่ซ่อนอยู่</div>';
      return;
    }

    listEl.innerHTML = allHidden.map((item) => `
      <div class="spec-row" style="align-items:flex-start; gap:1rem">
        <div>
          <strong>${item.label}</strong>
          <div class="small text-muted" data-i18n-skip>${item.type}</div>
        </div>
        <div style="text-align:right; display:flex; flex-direction:column; gap:.35rem; align-items:flex-end;">
          <span class="small text-danger"><strong>ถูกซ่อน</strong></span>
          <button class="btn btn-sm btn-outline-dark unhide-btn" data-kind="${item.kind}" data-id="${item.id}">ยกเลิกซ่อน</button>
          <a class="small" href="${item.link}">เปิดหน้า</a>
        </div>
      </div>`).join('');

    listEl.querySelectorAll('.unhide-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.id);
        const kind = btn.dataset.kind;
        btn.disabled = true;
        try {
          if (kind === 'fixture') await DB.update(id, { hidden: false });
          else await AccessoryStore.update(id, { hidden: false });
          showStatus('ยกเลิกซ่อนรายการแล้ว');
          await refreshData();
          await renderHiddenList();
          await renderDataSummary();
        } catch (err) {
          console.error(err);
          btn.disabled = false;
          showStatus('ทำไม่สำเร็จ: ' + ((err && err.message) || err), false);
        }
      });
    });
  }

  // ---------------- เพิ่ม fixture / accessory ----------------
  function openAddFixtureModal() {
    document.getElementById('adminItemModalTitle').textContent = 'เพิ่มอุปกรณ์ใหม่';
    document.getElementById('adminItemModalBody').innerHTML = fixtureEditorHtml({}, 'adminFixtureCreateForm', {
      isCreate: true,
      title: 'เพิ่มอุปกรณ์ใหม่',
      submitLabel: 'เพิ่มอุปกรณ์',
    });

    bindFixtureEditor('adminFixtureCreateForm', null, async ({ item }) => {
      itemModal.hide();
      await refreshData();
      renderConnectionPanel();
      await renderDataSummary();
      await renderHiddenList();
      showStatus(`เพิ่มอุปกรณ์ ${item?.brand || ''} ${item?.model || ''}`.trim() + ' แล้ว');
    }, {
      isCreate: true,
      onCancel: () => itemModal.hide(),
    });

    itemModal.show();
  }

  function openAddAccessoryModal() {
    document.getElementById('adminItemModalTitle').textContent = 'เพิ่มอุปกรณ์เสริมใหม่';
    document.getElementById('adminItemModalBody').innerHTML = accessoryEditorHtml({}, 'adminAccessoryCreateForm', {
      isCreate: true,
      title: 'เพิ่มอุปกรณ์เสริมใหม่',
      submitLabel: 'เพิ่มอุปกรณ์เสริม',
    });

    bindAccessoryEditor('adminAccessoryCreateForm', null, async ({ item }) => {
      itemModal.hide();
      await refreshData();
      renderConnectionPanel();
      await renderDataSummary();
      await renderHiddenList();
      showStatus(`เพิ่มอุปกรณ์เสริม ${item?.name || ''} แล้ว`);
    }, {
      isCreate: true,
      onCancel: () => itemModal.hide(),
    });

    itemModal.show();
  }

  // ---------------- แสดง/ซ่อนตามสิทธิ์ ----------------
  // crew login เข้าหน้านี้ได้ แต่เห็นเฉพาะแผง "ทีมงานและสิทธิ์" (แถวของตัวเอง)
  //
  // สำคัญ: การซ่อนนี้ไม่ใช่กำแพงความปลอดภัย — RLS ต่างหากที่เป็นกำแพงจริง
  // (crew อ่าน members ได้แค่แถวตัวเอง และเขียน fixtures/accessories/members ไม่ได้เลย)
  // ที่ซ่อนเพราะไม่อยากให้เห็นปุ่มที่กดแล้วจะ error และไม่ต้องโหลดข้อมูลที่เขาไม่ได้ใช้
  function applyRoleVisibility(isAdminViewer, isBookingViewer) {
    const setVisible = (id, visible) => {
      const el = document.getElementById(id);
      if (el) el.style.display = visible ? '' : 'none';
    };
    // แผงที่เป็นเครื่องมือ admin ล้วน ๆ
    // connectionPanel มีปุ่ม "Import ข้อมูล local ขึ้น Supabase" ซึ่งเป็นงานเขียน
    setVisible('connectionPanel', isAdminViewer);
    setVisible('verifyPanel', isAdminViewer);
    setVisible('tipsPanel', isAdminViewer);
    setVisible('dataPanel', isAdminViewer);
    setVisible('backupPanel', isAdminViewer);
    // ใบจองจัดการในประวัติร่วมกันตาม role และ RLS

    setVisible('bookingHistoryPanel', true);
    // ในแผงทีมงาน: วิธีเพิ่มคน + ปุ่มตรวจซ้ำ เป็นของ admin
    setVisible('memberAdminHint', isAdminViewer);
    setVisible('refreshMembersBtn', isAdminViewer);
    setVisible('memberCrewHint', !isAdminViewer && !isBookingViewer);
  }

  // ---------------- เข้าหน้าหลัง login (admin เห็นทุกแผง / crew เห็นแผงเดียว) ----------------
  let appBound = false;

  async function showApp() {
    const myRole = AdminAuth.getRole();
    const isAdminViewer = myRole === 'admin';
    const isBookingViewer = myRole === 'booking';
    applyRoleVisibility(isAdminViewer, isBookingViewer);

    if (lockScreen) lockScreen.style.display = 'none';
    if (app) app.style.display = 'block';


    const who = document.getElementById('adminUserEmail');
    if (who) who.textContent = AdminAuth.getEmail() || '';

    // คำอธิบายใต้บัญชีต้องต่างกันตามสิทธิ์ — crew ไม่ได้เข้า "โหมด admin"
    const hintEl = document.getElementById('adminAppHint');
    if (hintEl) {
      hintEl.textContent = isAdminViewer
        ? ' · สิทธิ์ admin จัดการข้อมูลระบบและอุปกรณ์ได้'
        : isBookingViewer
          ? ' · สิทธิ์ booking จัดการใบจองทั้งหมดและรายการซ่อมได้'
          : ' · สิทธิ์ทีมงาน (crew) เห็นบัญชีของตัวเองและใช้จองอุปกรณ์';
    }

    // โชว์สิทธิ์ + รหัสประจำตัวจากตาราง members
    // ใช้ textContent/createElement ทั้งหมด เพราะค่ามาจากฐานข้อมูล
    // (ถ้าเอาไปร้อยเป็น innerHTML ตรง ๆ จะเปิดช่อง XSS)
    const roleEl = document.getElementById('adminUserRole');
    if (roleEl) {
      roleEl.textContent = '';
      if (myRole) {
        const badge = document.createElement('span');
        badge.className = myRole === 'admin' ? 'badge badge-role-admin' : (myRole === 'booking' ? 'badge badge-role-booking' : 'badge badge-role-crew');
        // โชว์สิทธิ์เป็นไทย (รอบ 14) แต่เก็บค่าดิบของฐานข้อมูลไว้ใน title ให้ admin เทียบได้
        const roleTh = myRole === 'admin' ? 'ผู้ดูแลระบบ' : myRole === 'booking' ? 'ผู้จัดการจอง' : myRole === 'crew' ? 'ทีมงาน' : String(myRole);
        const code = AdminAuth.getMemberCode();
        badge.textContent = code ? `${roleTh} · ${code}` : roleTh;
        badge.setAttribute('title', `ค่าในฐานข้อมูล: ${myRole}`);
        roleEl.appendChild(badge);
      }
    }

    // เตือนเมื่อสิทธิ์มาจากทางออกฉุกเฉิน (อ่านตาราง members ไม่ได้)
    // ไม่งั้นผู้ใช้จะไม่รู้ตัวว่ายังไม่ได้รัน migration
    const warnEl = document.getElementById('adminRoleWarning');
    if (warnEl) {
      const roleError = AdminAuth.getRoleError();
      warnEl.textContent = roleError ? `⚠️ ${roleError}` : '';
      warnEl.style.display = roleError ? 'block' : 'none';
    }

    // ทีมงานและสิทธิ์ — โหลดเฉพาะตอน login แล้ว เพราะแผงนี้อยู่ใน adminApp
    // และ RLS ให้ crew อ่านได้แค่แถวของตัวเอง จึงไม่เสีย query ฟรีตอนยังไม่ login
    // crew ก็ต้องโหลด เพราะนี่คือแผงเดียวที่ crew เห็น
    await refreshMembers();

    // ส่วนประวัติของ crew เป็นมุมอ่านอย่างเดียวจากตารางเดียวกับประวัติย้อนหลังของ admin
    if (!isAdminViewer && !isBookingViewer && window.BookingHistory && typeof window.BookingHistory.init === 'function') {
      try { await window.BookingHistory.init(); }
      catch (e) { console.error('[booking-history] init failed', e); }
    }

    // งานของ admin ล้วน ๆ — crew ข้ามไปเลย ไม่ต้องยิง query ที่เขาไม่มีสิทธิ์แก้
    // (แผงพวกนี้ถูกซ่อนไว้ใน applyRoleVisibility แล้ว)
    if (isAdminViewer || isBookingViewer) {
      if (isAdminViewer) await refreshData();

      // แผงจัดการใบจอง — โหลดเฉพาะผู้มีสิทธิ์ admin/booking เพราะทุกปุ่มเป็นงานเขียน
      // (crew อ่านใบจองของคนอื่นไม่เห็นอยู่แล้ว จึงโหลดไปก็เจอแต่ error)
      // ถ้ายังไม่ได้รัน migration แผงจะฟ้องตรง ๆ ว่าต้องรันไฟล์ไหน ไม่เงียบ
      if (window.BookingAdmin && typeof window.BookingAdmin.init === 'function') {
        try {
          await window.BookingAdmin.init();
        } catch (e) {
          // แผงจองพังต้องไม่ลากหน้า admin ทั้งหน้าพังตาม
          console.error('[booking-admin] init failed', e);
        }
      }

      if (isAdminViewer) {
      const summary = VerificationStore.getSummary();
      if (summary) {
        const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value ?? '-'; };
        set('verifyTotal', summary.totalFixtures);
        set('verifyVerified', summary.statuses?.verified);
        set('verifyPartial', summary.statuses?.partially_verified);
        set('verifyPending', summary.statuses?.pending);
        const meta = document.getElementById('verifyMetaText');
        if (meta) {
          meta.textContent = `อัปเดตล่าสุด ${summary.generatedAt} · ตรวจโดย ${summary.verifiedBy} · แหล่งอ้างอิง ${summary.sourceCount} แหล่ง`;
        }
      }

      renderConnectionPanel();
      await renderHiddenList();
      await renderDataSummary();
      }
    }

    if (appBound) return;
    appBound = true;

    document.querySelectorAll('.verify-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        renderVerificationList(btn.dataset.status);
        verifyModal.show();
      });
    });

    document.getElementById('hiddenItemsBtn')?.addEventListener('click', async () => {
      await refreshData();
      await renderHiddenList();
      hiddenModal.show();
    });

    document.getElementById('addFixtureBtn')?.addEventListener('click', openAddFixtureModal);
    document.getElementById('addAccessoryBtn')?.addEventListener('click', openAddAccessoryModal);

    document.getElementById('refreshMembersBtn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await refreshMembers();
        showStatus('โหลดรายชื่อทีมงานใหม่แล้ว');
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('adminLogoutBtn')?.addEventListener('click', async () => {
      await AdminAuth.signOut();
      location.reload();
    });

    document.getElementById('exportFixturesBtn')?.addEventListener('click', async () => {
      await DB.load();
      const blob = new Blob([DB.exportJson()], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'fixtures.edited.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showStatus('Export Fixtures JSON แล้ว');
    });

    document.getElementById('exportAccessoriesBtn')?.addEventListener('click', async () => {
      await AccessoryStore.load();
      const blob = new Blob([AccessoryStore.exportJson()], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'accessories.edited.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showStatus('Export Accessories JSON แล้ว');
    });

    document.getElementById('resetAllDataBtn')?.addEventListener('click', async () => {
      if (DB.isSupabase()) {
        showStatus('ปุ่มนี้ใช้ได้เฉพาะโหมด local — ตอนนี้ข้อมูลอยู่บน Supabase จึงไม่มีอะไรให้รีเซ็ต', false);
        return;
      }
      if (!window.confirm('รีเซ็ตข้อมูล local ทั้งหมดกลับไปเป็นค่าตั้งต้น?')) return;
      DB.resetToOriginal();
      AccessoryStore.resetToOriginal();
      showStatus('รีเซ็ตข้อมูล local แล้ว');
      setTimeout(() => location.reload(), 800);
    });
  }

  // ---------------- ฟอร์ม login ----------------
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showLoginError('');
      setLoginBusy(true);
      try {
        const result = await AdminAuth.signIn(emailInput?.value, passwordInput?.value);
        // crew ก็เข้าหน้านี้ได้ (เห็นเฉพาะบัญชีตัวเอง + ปุ่มจอง) จึงไม่รอให้ result.ok
        // ซึ่ง admin-only — เช็คแค่ "login ผ่าน และมีสิทธิ์ในตาราง members"
        // role เป็น null เมื่อ active=false หรือไม่มีแถวในตาราง → ต้องค้างที่หน้า login
        const canEnter = result.ok || (!!result.loggedIn && !!result.role);
        if (canEnter) {
          showLoginError('เข้าสู่ระบบสำเร็จ กำลังโหลดข้อมูล...', true);
          await showApp();
        } else {
          showLoginError(result.error || 'เข้าสู่ระบบไม่สำเร็จ');
        }
      } catch (err) {
        console.error(err);
        showLoginError('เกิดข้อผิดพลาด: ' + ((err && err.message) || err));
      } finally {
        setLoginBusy(false);
      }
    });
  }

  // ---------------- ตอนเปิดหน้า ----------------
  await AdminAuth.ready;

  // เปิดหน้ามาแล้วมี session ค้างอยู่ → เข้าหน้าได้เลย
  // ต้องเช็ค isLoggedIn() ไม่ใช่ isUnlocked() เพราะ isUnlocked() เป็น admin-only
  // ไม่งั้น crew ที่ login ค้างไว้จะถูกดีดกลับมาหน้า login ทุกครั้งที่รีเฟรช
  // และต้องมี role ด้วย — role เป็น null เมื่อ active=false หรือไม่มีแถวในตาราง members
  if (AdminAuth.isLoggedIn() && AdminAuth.getRole()) {
    await showApp();
  } else {
    // โหลดข้อมูลไว้ก่อนเพื่อให้แผงสถานะ/ปุ่ม import ทำงานได้แม้ยังไม่ได้ login
    try {
      await refreshData();
    } catch (err) {
      console.warn('โหลดข้อมูลตอนเปิดหน้าผู้ดูแลระบบไม่สำเร็จ:', err);
    }
    const lastErr = AdminAuth.getLastError();
    if (lastErr) showLoginError(lastErr);
    if (!window.sb) {
      showLoginError('โหลด supabase-js ไม่สำเร็จ จึงเข้าสู่ระบบด้วย Supabase ไม่ได้ — ตรวจเน็ตแล้วรีเฟรชหน้าใหม่');
    }
  }
});
