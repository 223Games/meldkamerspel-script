
  /* ---------- Shortage log: which vehicle kinds you keep running out of ---------- */

  const SHORTAGE_KEY = 'mks_shortage_v1';
  const SHORTAGE_DAYS = 7;
  // Dispatch category -> VRU vehicle labels that solve it
  const SHORTAGE_LABELS = {
    firetrucks: ['TS', 'TST'],
    platform_trucks: ['AL'],
    battalion_chief_vehicles: ['OvD'],
    heavy_rescue_vehicles: ['HV'],
    water_tankers: ['WT', 'SW'],
    mobile_air_vehicles: ['AB'],
  };

  const readShortages = () => {
    try {
      return JSON.parse(localStorage.getItem(SHORTAGE_KEY) || '{}');
    } catch (e) {
      return {};
    }
  };

  /**
   * Remembers per mission what had to be dispatched further or was not available at all.
   * Once per mission (highest count wins), so reopening a window doesn't count twice.
   */
  function recordShortage(missionId, short, queued) {
    if (!missionId) return;
    const cats = {};
    [short, queued].forEach((obj) => Object.entries(obj || {}).forEach(([k, n]) => (cats[k] = (cats[k] || 0) + n)));
    if (!Object.keys(cats).length) return;
    const entries = readShortages();
    const prev = entries[missionId]?.cats || {};
    Object.entries(prev).forEach(([k, n]) => (cats[k] = Math.max(cats[k] || 0, n)));
    entries[missionId] = { ts: entries[missionId]?.ts || Date.now(), cats };
    Object.keys(entries).forEach((id) => {
      if (Date.now() - entries[id].ts > SHORTAGE_DAYS * 86400e3) delete entries[id];
    });
    try {
      localStorage.setItem(SHORTAGE_KEY, JSON.stringify(entries));
    } catch (e) {
      /* best-effort */
    }
  }

  /** Last 7 days per category: in how many missions you were short, and how many vehicles in total. */
  function shortageStats() {
    const stats = {};
    Object.values(readShortages()).forEach(({ ts, cats }) => {
      if (Date.now() - ts > SHORTAGE_DAYS * 86400e3) return;
      Object.entries(cats).forEach(([k, n]) => {
        stats[k] = stats[k] || { missions: 0, vehicles: 0 };
        stats[k].missions += 1;
        stats[k].vehicles += n;
      });
    });
    return stats;
  }

  /** Extra plan weight per VRU label for kinds you were short of (capped so it can't drown out the rest). */
  function shortageWeights() {
    const weights = {};
    Object.entries(shortageStats()).forEach(([cat, st]) =>
      (SHORTAGE_LABELS[cat] || [shortageLabel(cat)]).forEach((label) => (weights[label] = Math.min(40, st.missions * 1.5)))
    );
    return weights;
  }

  // Requirement key (einsaetze.json) -> how to recognise it

  // Readable names for the game's category keys (the log stores the game's own key, e.g. "gwmess")
  const SHORTAGE_NAMES = {
    water_tankers: 'WT/SL (watertankwagen of slangenwagen)',
    gwmess: 'VEB (DB-VEB, Verkenningseenheid)',
    mobile_command_vehicles: 'HOvD (DA-HOD, Hoofd Officier van Dienst)',
    hazmat_vehicles: 'AGS (DA-AGS, Adviseur Gevaarlijke Stoffen)',
    elw3: 'CO (Commandovoertuig)',
    firetrucks: 'TS (tankautospuit)',
    platform_trucks: 'AL (autoladder)',
    battalion_chief_vehicles: 'OvD (Officier van Dienst)',
    heavy_rescue_vehicles: 'HV (hulpverleningsvoertuig)',
    mobile_air_vehicles: 'AB (adembescherming)',
  };
  const shortageLabel = (cat) => SHORTAGE_LABELS[cat]?.[0] || (typeof DISPATCH_CATEGORIES !== 'undefined' && DISPATCH_CATEGORIES[cat]?.label) || cat;
