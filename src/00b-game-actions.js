
  /* ------------------------------------------------------------------ */
  /* Game actions: the few GET/POST calls the script makes on the game    */
  /* ------------------------------------------------------------------ */

  /** Starts recruitment (`days` = 1-3 days) at a building. Returns true when the game accepted the request. */
  async function startHiring(buildingId, days = CONFIG.vru.autoHireDays || 3) {
    try {
      const res = await fetch(`/buildings/${buildingId}/hire_do/${days}`, { credentials: 'include' });
      return res.ok;
    } catch (e) {
      return false;
    }
  }
