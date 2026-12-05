
  /* ---------- Not-owned log: vehicles missions asked for that you don't have at all ---------- */

  const NOT_OWNED_KEY = 'mks_not_owned_v1';
  const NOT_OWNED_DAYS = 14;

  /** "1× DB-RI of RIA (40%)" → "DB-RI of RIA" */
  const notOwnedName = (item) => String(item).replace(/^\d+\s*×\s*/, '').replace(/\s*\(\d+%\)\s*$/, '').trim();

  /**
   * Per mission (once, highest count wins): names from "Missende voertuigen" or requirement keys you don't own.
   * `at` = mission location {lat, lng}: used to advise the home station closest to where you miss it.
   */
  // Police and ambulance are tracked by the expansion plan, not as "specialists you miss" (older versions logged them by name)
  const MISSED_IGNORE = /^(police_cars|ambulances|POL|AWB|Noodhulpeenhe\w*|Ambulances?|Zorgambulance\w*|Medium Care.*)$/i;

  function recordNotOwned(missionId, items, at = null) {
    if (!missionId || !items?.length) return;
    let entries;
    try {
      entries = JSON.parse(localStorage.getItem(NOT_OWNED_KEY) || '{}');
    } catch (e) {
      entries = {};
    }
    const names = { ...(entries[missionId]?.names || {}) };
    items.forEach((item) => {
      const count = parseInt(String(item).match(/^(\d+)/)?.[1] || '1', 10);
      const name = notOwnedName(item);
      if (name && !MISSED_IGNORE.test(name)) names[name] = Math.max(names[name] || 0, count);
    });
    entries[missionId] = { ts: entries[missionId]?.ts || Date.now(), names, at: at || entries[missionId]?.at || null };
    Object.keys(entries).forEach((id) => {
      if (Date.now() - entries[id].ts > NOT_OWNED_DAYS * 86400e3) delete entries[id];
    });
    try {
      localStorage.setItem(NOT_OWNED_KEY, JSON.stringify(entries));
    } catch (e) {
      /* best-effort */
    }
  }

  /** Last 14 days per name: missions and where they were ({ name: { missions, at: [{lat, lng}] } }). */
  function notOwnedDetails() {
    let entries;
    try {
      entries = JSON.parse(localStorage.getItem(NOT_OWNED_KEY) || '{}');
    } catch (e) {
      return {};
    }
    const out = {};
    Object.values(entries).forEach(({ ts, names, at }) => {
      if (Date.now() - ts > NOT_OWNED_DAYS * 86400e3) return;
      Object.keys(names || {})
        .filter((name) => !MISSED_IGNORE.test(name))
        .forEach((name) => {
        out[name] = out[name] || { missions: 0, at: [] };
        out[name].missions += 1;
        if (at) out[name].at.push(at);
      });
    });
    return out;
  }

  /** Last 14 days: per name, in how many missions it was asked for while you had none. */
  function notOwnedStats() {
    let entries;
    try {
      entries = JSON.parse(localStorage.getItem(NOT_OWNED_KEY) || '{}');
    } catch (e) {
      return {};
    }
    const stats = {};
    Object.values(entries).forEach(({ ts, names }) => {
      if (Date.now() - ts > NOT_OWNED_DAYS * 86400e3) return;
      Object.keys(names || {})
        .filter((name) => !MISSED_IGNORE.test(name))
        .forEach((name) => (stats[name] = (stats[name] || 0) + 1));
    });
    return stats;
  }
