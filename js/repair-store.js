// Shared availability adjustment for fixtures with unresolved repair tickets.
const RepairStore = (() => {
  const openByFixture = new Map();
  let loaded = false;
  let lastError = null;

  async function load() {
    openByFixture.clear();
    loaded = true;
    lastError = null;
    if (!window.sb) {
      lastError = (window.SB_DIAG && window.SB_DIAG.error) || 'Supabase client unavailable';
      return openByFixture;
    }
    const { data, error } = await window.sb.from('repair_records').select('fixture_id').neq('status', 'repaired');
    if (error) {
      lastError = error.message || String(error);
      return openByFixture;
    }
    (data || []).forEach((row) => {
      const id = Number(row.fixture_id);
      if (Number.isFinite(id) && id > 0) openByFixture.set(id, (openByFixture.get(id) || 0) + 1);
    });
    return openByFixture;
  }

  function countForFixture(id) {
    return Number(openByFixture.get(Number(id)) || 0);
  }

  function applyToFixture(fixture) {
    if (!fixture) return fixture;
    const unavailable = countForFixture(fixture.id);
    if (!unavailable) return { ...fixture, damagedCount: 0 };
    const base = typeof getStockCount === 'function' ? getStockCount(fixture) : Number(fixture.stockCount || 0);
    return {
      ...fixture,
      damagedCount: unavailable,
      stockCount: Math.max(Number(base) - unavailable, 0),
      remaining: Math.max(Number(base) - unavailable - Number(fixture.reserved || 0) - Number(fixture.inUse || 0), 0),
    };
  }

  return {
    load,
    countForFixture,
    applyToFixture,
    isLoaded: () => loaded,
    error: () => lastError,
  };
})();
if (typeof window !== 'undefined') window.RepairStore = RepairStore;
