// app.js - dashboard (index.html) logic

document.addEventListener("DOMContentLoaded", async () => {
  const fixtures = await DB.load();

  const totalStockPieces = fixtures.reduce((sum, f) => sum + getStockCount(f), 0);
  const rgbCount = fixtures.filter((f) => inferItemType(f) === "fixture" && isRgbFixture(f)).length;

  document.getElementById("statTotal").textContent = fixtures.length;
  document.getElementById("statBrands").textContent = DB.brands().length;
  document.getElementById("statStock").textContent = totalStockPieces;
  document.getElementById("statRgb").textContent = rgbCount;

  // สรุปตาม "หมวดหมู่" (ไฟ · อุปกรณ์ไฟ · กริป · ริก · กล้อง · อื่น ๆ) แทน "กลุ่มข้อมูล" เดิม
  // หมวดอยู่ในตาราง public.item_categories ซึ่ง admin เพิ่ม/แก้ชื่อ/ลบเองได้จากการ์ด
  // จึงต้องรอ ItemGroups.ready() ก่อนนับ ไม่งั้นจะได้ค่าตั้งต้นแล้วไม่ยอมอัปเดต
  if (window.ItemGroups && typeof window.ItemGroups.ready === 'function') {
    try { await window.ItemGroups.ready(); } catch (e) { /* ready() ไม่ reject อยู่แล้ว */ }
  }

  const byBrand = {};
  const byCat = {};

  fixtures.forEach((f) => {
    // ของบางชิ้นยังไม่ได้กรอกแบรนด์ (เช่น id 55 "Gaffer's Control") — ถ้าเอาค่า null
    // ไปเป็นคีย์ตรง ๆ หน้าแรกจะโชว์คำว่า "null" ให้ผู้ใช้เห็น จึงรวมไว้เป็นป้ายเดียว
    const brandName = String(f.brand || '').trim();
    const brandKey = brandName || '(ไม่ระบุแบรนด์)';
    if (!byBrand[brandKey]) byBrand[brandKey] = { count: 0, stock: 0, noBrand: !brandName };
    byBrand[brandKey].count += 1;
    byBrand[brandKey].stock += getStockCount(f);

    const key = itemCategoryKey(f);
    if (!key) return;
    if (!byCat[key]) byCat[key] = { count: 0, stock: 0, label: itemCategoryLabel(f) };
    byCat[key].count += 1;
    byCat[key].stock += getStockCount(f);
  });

  const brandList = document.getElementById("brandBreakdown");
  brandList.innerHTML = "";
  Object.keys(byBrand).sort().forEach((brand) => {
    const info = byBrand[brand];
    const li = document.createElement("li");
    li.className = "list-group-item d-flex justify-content-between align-items-center";
    // แถว "(ไม่ระบุแบรนด์)" ไม่มีปุ่ม "ดู" เพราะเอาไปกรองต่อไม่ได้
    // (ลิงก์ ?brand=(ไม่ระบุแบรนด์) จะพาไปหน้าว่าง ซึ่งแย่กว่าการไม่มีปุ่ม)
    li.innerHTML = `
      <div>
        <strong>${brand}</strong>
        <div class="small text-muted">${info.count} รายการ · จำนวน ${info.stock}</div>
      </div>
      ${info.noBrand ? '' : `<a href="equipment.html?brand=${encodeURIComponent(brand)}" class="btn btn-sm btn-outline-dark">ดู</a>`}
    `;
    brandList.appendChild(li);
  });

  const typeList = document.getElementById("typeBreakdown");
  typeList.innerHTML = "";
  // เรียงตาม sort_order ของหมวด (admin เลื่อนลำดับได้จากการ์ด) ไม่ใช่ตามตัวอักษร
  const catOrder = window.ItemGroups ? window.ItemGroups.list().map((c) => c.key) : [];
  Object.keys(byCat).sort((a, b) => {
    const ia = catOrder.indexOf(a); const ib = catOrder.indexOf(b);
    return (ia < 0 ? 9999 : ia) - (ib < 0 ? 9999 : ib);
  }).forEach((key) => {
    const info = byCat[key];
    const li = document.createElement("li");
    li.className = "list-group-item d-flex justify-content-between align-items-center";
    // ป้ายหมวดมาจากฐานข้อมูล -> data-i18n-skip ไม่ให้พจนานุกรมแปลทับ
    // (admin ตั้งชื่อเองสองภาษาอยู่แล้วใน label_th / label_en)
    li.innerHTML = `
      <div>
        <strong data-i18n-skip>${info.label}</strong>
        <div class="small text-muted">${info.count} รายการ · จำนวน ${info.stock}</div>
      </div>
      <a href="equipment.html?cat=${encodeURIComponent(key)}" class="btn btn-sm btn-outline-dark">ดู</a>
    `;
    typeList.appendChild(li);
  });
});
