// verification-store.js - access verification metadata generated offline

const VerificationStore = (() => {
  let log = [];
  let summary = null;
  let sources = [];

  async function load() {
    const [logRes, summaryRes, sourcesRes] = await Promise.all([
      fetch('data/verification_log.json', { cache: 'no-store' }),
      fetch('data/verification_summary.json', { cache: 'no-store' }),
      fetch('data/sources.json', { cache: 'no-store' }),
    ]);

    log = await logRes.json();
    summary = await summaryRes.json();
    sources = await sourcesRes.json();
    return { log, summary, sources };
  }

  function getLogByFixtureId(id) {
    return log.find((item) => Number(item.id) === Number(id)) || null;
  }

  function getSourceById(id) {
    return sources.find((item) => item.id === id) || null;
  }

  function getSummary() {
    return summary;
  }

  function getFieldSources(id, fieldName) {
    const entry = getLogByFixtureId(id);
    if (!entry || !fieldName) return [];
    const ids = entry.fieldSources?.[fieldName] || [];
    return ids.map((sourceId) => getSourceById(sourceId)).filter(Boolean);
  }

  function getAllLogs() {
    return [...log];
  }

  return { load, getLogByFixtureId, getSourceById, getFieldSources, getSummary, getAllLogs };
})();

// ---- ส่งออกเป็น property ของ window ----------------------------------------
// จำเป็นเพราะโมดูลนี้ประกาศเป็น `const VerificationStore = ...` ระดับบนสุดของ classic script
// ซึ่งตามสเปกแล้ว "ไม่" กลายเป็น property ของ window (ต่างจาก `var`/`function`)
// แต่มีโค้ดหลายจุดอ่านผ่าน `window.VerificationStore` — ถ้าไม่ส่งออกบรรทัดนี้ ค่าที่ได้จะเป็น
// undefined "เงียบ ๆ" ทุกครั้ง ไม่ error ไม่พัง เห็นแค่พฤติกรรมผิด เช่น
//   · booking.html คิดว่ายังไม่ได้ sign in จึงเปิดปฏิทินเป็นข้อมูลตัวอย่างทั้งที่ login แล้ว
//   · item-groups.js canManage() เป็น false เสมอ -> admin ไม่เห็นปุ่ม "+ − จัดการหมวด"
//     และทุกคำสั่งเขียนหมวดถูกปฏิเสธด้วยข้อความ "ต้องเป็น admin"
// ตรวจจริงใน jsdom แล้วว่าการประกาศ const ไม่โผล่บน window (ดู test/check-window-exports.mjs)
if (typeof window !== 'undefined') window.VerificationStore = VerificationStore;
