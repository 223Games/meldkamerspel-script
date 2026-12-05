
  /* ------------------------------------------------------------------ */
  /* Dooralarmeren 2.0: free vehicles that are stuck on a mission that   */
  /* cannot be completed, so another mission can finish                   */
  /* ------------------------------------------------------------------ */

  // Vehicle label (VEHICLE_LABELS) -> dispatch category, for vehicles whose type has no typeIds in DISPATCH_CATEGORIES
  const CATEGORY_BY_LABEL = {
    TS: 'firetrucks', TST: 'firetrucks', NB: 'brush_trucks', AL: 'platform_trucks', HOvD: 'mobile_command_vehicles',
    OvD: 'battalion_chief_vehicles', HV: 'heavy_rescue_vehicles', AB: 'mobile_air_vehicles', SW: 'water_tankers',
    WT: 'water_tankers', AGS: 'hazmat_vehicles', CO: 'elw3', VEB: 'gwmess', WO: 'diver_units', VL: 'spokesman', SB: 'foam',
  };

  /** Dispatch categories an API vehicle counts for. Pure. */
  function vehicleCategories(vehicle) {
    const keys = Object.entries(DISPATCH_CATEGORIES)
      .filter(([, cat]) => cat.typeIds?.includes(String(vehicle.vehicle_type)))
      .map(([key]) => key);
    const byLabel = CATEGORY_BY_LABEL[labelOf(vehicle.vehicle_type)];
    if (byLabel && !keys.includes(byLabel)) keys.push(byLabel);
    return keys;
  }

  /** What a mission still needs per category: the game's missing text, else the type's requirements. Pure. */
  function missionNeeds(mission, types) {
    if (mission.missing) return { ...mission.missing.missing };
    if (mission.state === 'green') return {};
    const type = types?.[mission.typeId];
    const needs = {};
    Object.entries(type?.r || {}).forEach(([rawKey, count]) => {
      if (NON_VEHICLE_KEYS.test(rawKey)) return;
      const key = canonicalRequirementKey(rawKey);
      const chance = type.c?.[rawKey];
      if (!DISPATCH_CATEGORIES[key] || (chance !== undefined && chance < CONFIG.minChance)) return;
      needs[key] = (needs[key] || 0) + count;
    });
    return needs;
  }

  /**
   * Suggestions "recall these driving vehicles from mission A so mission B can be completed".
   * Vehicles DRIVING (status 3) or standing ON SCENE (status 4) qualify, and only from a mission that is stuck on
   * something else that nobody can supply right now, so recalling costs that mission nothing. Never suggested:
   * ambulances on scene (patient must go to a hospital first), anything on a mission with patients waiting, and
   * vehicles that are transporting (5/7). Police with prisoners are refused when executing (see recallVehicle). Pure.
   * `patientMissions`: Set of mission ids that still have patients. `missions`: readMissionList() rows; `vehicles`: /api/vehicles; `enabledBuildings`: Set of ids of switched-on posts.
   */
  function planRecalls({ missions, vehicles, enabledBuildings, types, credits = {}, patientMissions = new Set() }) {
    const usable = (v) => !enabledBuildings || enabledBuildings.has(v.building_id);
    const free = {};
    vehicles.filter((v) => FREE_FMS.has(v.fms_real) && usable(v)).forEach((v) => vehicleCategories(v).forEach((k) => (free[k] = (free[k] || 0) + 1)));
    // missionId -> category -> count, split into vehicles on the way (status 3) and on scene (status 4)
    const onWay = {};
    const onScene = {};
    vehicles
      .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id)
      .forEach((v) => vehicleCategories(v).forEach((k) => {
        const pool = v.fms_real === FMS.DRIVING ? onWay : onScene;
        const m = (pool[String(v.target_id)] ||= {});
        m[k] = (m[k] || 0) + 1;
      }));
    // Short per mission. The game's missing text already counts vehicles on scene, not those still driving;
    // the type's requirements count neither.
    const shortOf = (mission, freePool) => {
      const out = {};
      Object.entries(missionNeeds(mission, types)).forEach(([k, n]) => {
        const there = (onWay[mission.id]?.[k] || 0) + (mission.missing ? 0 : onScene[mission.id]?.[k] || 0);
        const gap = n - there - (freePool[k] || 0);
        if (gap > 0) out[k] = gap;
      });
      return out;
    };
    const shorts = Object.fromEntries(missions.map((m) => [m.id, shortOf(m, free)]));
    const stuck = (m) => Object.keys(shorts[m.id]).length > 0;
    const used = new Set();
    const suggestions = [];
    [...missions]
      .filter(stuck)
      .sort((a, b) => (credits[b.typeId] || 0) - (credits[a.typeId] || 0))
      .forEach((target) => {
        const gaps = shorts[target.id];
        const cats = Object.keys(gaps);
        // Only worth it when ONE category blocks the target and recalling gets it complete
        if (cats.length !== 1) return;
        const [cat] = cats;
        const candidates = vehicles
          .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id && String(v.target_id) !== target.id && !used.has(v.id) && vehicleCategories(v).includes(cat))
          // patients first: no ambulance leaves a scene, and nothing leaves a mission that still has patients
          .filter((v) => v.fms_real === FMS.DRIVING || (!vehicleCategories(v).includes('ambulances') && !patientMissions.has(String(v.target_id))))
          .map((v) => ({ v, from: missions.find((m) => m.id === String(v.target_id)) }))
          // the source mission must itself be stuck on a different category (so it cannot finish anyway)
          .filter(({ from }) => from && stuck(from) && Object.keys(shorts[from.id]).some((k) => k !== cat))
          // driving vehicles first (no work lost), then the least valuable source mission
          .sort((a, b) => (a.v.fms_real === FMS.DRIVING ? 0 : 1) - (b.v.fms_real === FMS.DRIVING ? 0 : 1) || (credits[a.from.typeId] || 0) - (credits[b.from.typeId] || 0));
        if (candidates.length < gaps[cat]) return;
        const picked = candidates.slice(0, gaps[cat]);
        picked.forEach(({ v }) => used.add(v.id));
        suggestions.push({
          target,
          vehicles: picked.map(({ v, from }) => ({ id: v.id, caption: v.caption, atScene: v.fms_real === FMS.AT_MISSION, fromId: from.id, fromCaption: from.caption, fromStuckOn: Object.keys(shorts[from.id]).filter((k) => k !== cat) })),
          category: cat,
        });
      });
    return suggestions;
  }

  /**
   * Presses "Retour post" for a vehicle via the mission page it drives to / stands at. Returns true when sent.
   * Refuses (false) when the vehicle has prisoners on board: those must be transported to a cell first.
   */
  async function recallVehicle(missionId, vehicleId) {
    const doc = await fetchDoc(`/missions/${missionId}`);
    if (doc.querySelector(`#vehicle_prisoner_select_${vehicleId}`)) return false;
    const link = [...doc.querySelectorAll(`a[href*="/vehicles/${vehicleId}/backalarm"]`)].find(
      (a) => /retour\s*post/i.test(a.textContent) && !/next_mission=/.test(a.getAttribute('href')),
    );
    if (!link) return false;
    return (await followBackLink(link)).ok;
  }
