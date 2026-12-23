
  /* ------------------------------------------------------------------ */
  /* Dooralarmeren 2.0: free vehicles that are stuck on a mission that   */
  /* cannot be completed, so another mission can finish                   */
  /* ------------------------------------------------------------------ */

  /**
   * A vehicle that never got any crew has `assigned_personnel_count: null` in /api/vehicles (typically a just bought
   * one). The game lists it as free, but refuses to alarm it ("Er is iets fout gegaan"), so it must not count as free.
   */
  // Trailers (WOA, RIA, VIA…) have no crew of their own: they ride behind a tractor the game picks (tractive_random), so they count as staffed
  const TRAILER_TYPE_IDS = new Set([36, 154, 156]);
  const isTrailer = (vehicle) => vehicle.tractive_random === true || TRAILER_TYPE_IDS.has(Number(vehicle.vehicle_type));
  const isStaffed = (vehicle) => vehicle.assigned_personnel_count !== null || isTrailer(vehicle);

  // Vehicle label (VEHICLE_LABELS) -> dispatch category, for vehicles whose type has no typeIds in DISPATCH_CATEGORIES
  const CATEGORY_BY_LABEL = {
    TS: 'firetrucks', TST: 'firetrucks', NB: 'brush_trucks', AL: 'platform_trucks', HOvD: 'mobile_command_vehicles',
    OvD: 'battalion_chief_vehicles', HV: 'heavy_rescue_vehicles', AB: 'mobile_air_vehicles', SW: 'water_tankers',
    WT: 'water_tankers', AGS: 'hazmat_vehicles', CO: 'elw3', VEB: 'gwmess', WO: 'diver_units', VL: 'spokesman', SB: 'foam',
  };

  /**
   * How much a mission is worth when choosing between them: average credits, with a modest bonus for events
   * (open days, exercises) because they usually pay well and expire. Pure.
   */
  const EVENT_BONUS = 2000; // above a normal mission, below one that is already running (STARTED_BONUS)
  function missionValue(mission, credits, eventBonus = setting('eventPriority')) {
    const base = credits[mission.typeId] || 0;
    return mission.isEvent && eventBonus ? base * 1.5 + EVENT_BONUS + eventTaskBonus : base;
  }

  const smartBarSeen = new Map(); // missionId -> last bar width seen

  /**
   * Sets `mission.urgent` (0-100): how far the red bar has counted down, for missions whose bar is actually moving or
   * already low. Many missions sit at a fixed 60 or 100 without counting: those are not urgent. `seen` = id -> last width.
   */
  function applyUrgency(missions, seen) {
    missions.forEach((m) => {
      const prev = seen.get(m.id);
      const counting = m.bar !== null && prev !== undefined && m.bar < prev;
      m.urgent = m.bar !== null && (counting || m.bar < 50) ? 100 - m.bar : 0;
      if (m.bar !== null) seen.set(m.id, m.bar);
    });
    return missions;
  }

  /** Vehicles standing on scene per mission id. Pure. */
  function sceneCounts(vehicles) {
    const counts = {};
    vehicles.filter((v) => v.fms_real === FMS.AT_MISSION && v.target_id).forEach((v) => (counts[String(v.target_id)] = (counts[String(v.target_id)] || 0) + 1));
    return counts;
  }

  /**
   * Order for scarce vehicles: what a mission pays, plus a bonus for every vehicle already standing there. A mission
   * with a big crew on scene that only misses one thing goes first: finishing it frees all of them. Pure.
   */
  // Missions that already have vehicles driving or standing there (missionId -> count), refreshed every autopilot round.
  // They hold those vehicles until they are complete, so finishing them first frees the vehicles sooner.
  const startedById = new Map();
  const escalatedUntil = new Map(); // missionId -> until when an escalation keeps its priority bonus
  const smartSeenMissing = new Map(); // missionId -> total number of vehicles the game listed as missing last round
  const STARTED_BONUS = 2500;
  function refreshStarted(vehicles) {
    startedById.clear();
    vehicles
      .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id)
      .forEach((v) => startedById.set(String(v.target_id), (startedById.get(String(v.target_id)) || 0) + 1));
  }

  function missionPriority(mission, credits, scene) {
    // A red bar that is running (the mission is failing) pushes it up: the further along, the harder
    const started = startedById.get(mission.id) || 0;
    return missionValue(mission, credits) + 300 * Math.min(12, scene[mission.id] || 0) + 25 * (mission.urgent || 0) + (rarityById.get(mission.id) || 0) + (started ? STARTED_BONUS + 100 * Math.min(12, started) : 0) + ((escalatedUntil.get(mission.id) || 0) > Date.now() ? 1500 : 0);
  }

  // Unique vehicles (HOvD, specials: you own 1-3 of a kind): a mission that needs one goes first, so the one you have
  // goes to a mission that can finish with it instead of being spread over many that all stay open
  const UNIQUE_MAX_OWNED = 3;
  const rarityById = new Map(); // missionId -> bonus, refreshed every autopilot round
  /** Bonus per open mission for every needed kind that you own only 1-3 of (600 / 400 / 200 each, max 1200). Pure. */
  function rarityBonuses(missions, vehicles, types) {
    const owned = {};
    vehicles.forEach((v) => vehicleCategories(v).forEach((k) => (owned[k] = (owned[k] || 0) + 1)));
    const out = new Map();
    missions
      .filter((m) => m.state !== 'green')
      .forEach((m) => {
        const bonus = Object.entries(missionNeeds(m, types))
          .filter(([k, n]) => n > 0 && owned[k] > 0 && owned[k] <= UNIQUE_MAX_OWNED)
          .reduce((sum, [k]) => sum + 200 * (UNIQUE_MAX_OWNED + 1 - owned[k]), 0);
        if (bonus) out.set(m.id, Math.min(1200, bonus));
      });
    return out;
  }
  function refreshRarity(missions, vehicles, types) {
    rarityById.clear();
    rarityBonuses(missions, vehicles, types).forEach((v, k) => rarityById.set(k, v));
  }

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
   * something else that nobody can supply right now, so recalling costs that mission nothing. A mission that already has
   * vehicles of its own on the way or on scene (started) is only robbed by a mission with a higher priority; impossible
   * missions are always fair game. Never suggested:
   * ambulances on scene (patient must go to a hospital first), anything on a mission with patients waiting, and
   * vehicles that are transporting (5/7). Police with prisoners are refused when executing (see recallVehicle). Pure.
   * `patientMissions`: Set of mission ids that still have patients. `missions`: readMissionList() rows; `vehicles`: /api/vehicles; `enabledBuildings`: Set of ids of switched-on posts.
   */
  // A mission that has been short of the same thing for this long is not "nearly done" and not protected: it holds its
  // vehicles for a kind that does not come (all VEB bound elsewhere, no OvD-P at all) while other missions wait for them
  const STUCK_GRACE = 20 * 60e3;
  const stuckSinceById = new Map(); // missionId -> when it was first seen short of something that is not free
  function planRecalls({ missions, vehicles, enabledBuildings, types, credits = {}, patientMissions = new Set(), stuckSince = stuckSinceById, now = Date.now() }) {
    const usable = (v) => !enabledBuildings || enabledBuildings.has(v.building_id);
    // Categories you own nothing of cannot be fixed by moving vehicles: ignore them (a missing Voorlichter you never bought)
    const owned = new Set(vehicles.flatMap((v) => vehicleCategories(v)));
    const free = {};
    vehicles.filter((v) => FREE_FMS.has(v.fms_real) && isStaffed(v) && usable(v)).forEach((v) => vehicleCategories(v).forEach((k) => (free[k] = (free[k] || 0) + 1)));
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
        if (gap > 0 && owned.has(k)) out[k] = gap;
      });
      return out;
    };
    const shorts = Object.fromEntries(missions.map((m) => [m.id, shortOf(m, free)]));
    const missionById = new Map(missions.map((m) => [m.id, m]));
    missions.forEach((m) => (Object.keys(shorts[m.id] || {}).length ? !stuckSince.has(m.id) && stuckSince.set(m.id, now) : stuckSince.delete(m.id)));
    [...stuckSince.keys()].forEach((id) => !missionById.has(id) && stuckSince.delete(id));
    const longStuck = (m) => now - (stuckSince.get(m.id) || now) >= STUCK_GRACE;
    const scene = sceneCounts(vehicles);
    // A mission with many vehicles on scene that only misses a little is nearly done: never take anything from it
    // A mission can be impossible: it needs more of a kind than you own in total (3 VEB wanted, 2 owned). It holds its
    // vehicles for nothing and may be robbed even when crowded; it is never "nearly done".
    const hopelessSet = hopelessMissionIds(missions, vehicles, types);
    const hopeless = (m) => hopelessSet.has(m.id);
    const nearlyDone = (m) => {
      if (hopeless(m) || longStuck(m)) return false;
      const gap = Object.values(shorts[m.id] || {}).reduce((a, b) => a + b, 0);
      return gap > 0 && (scene[m.id] || 0) >= 3 * gap;
    };
    const stuck = (m) => Object.keys(shorts[m.id]).length > 0;
    const used = new Set();
    const blocked = new Map(); // target|donor -> why a started donor was left alone (for the logbook)
    const suggestions = [];
    [...missions]
      .filter((m) => stuck(m) && !hopeless(m))
      .sort((a, b) => missionPriority(b, credits, scene) - missionPriority(a, credits, scene))
      .forEach((target) => {
        const gaps = shorts[target.id];
        const taken = new Set();
        const picks = [];
        // Every blocking kind must be coverable from other stuck missions, otherwise recalling would achieve nothing
        const allCovered = Object.keys(gaps).every((cat) => {
          const candidates = vehicles
            .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id && String(v.target_id) !== target.id && !used.has(v.id) && !taken.has(v.id) && vehicleCategories(v).includes(cat))
            // patients first: no ambulance leaves a scene, and nothing leaves a mission that still has patients
            .filter((v) => v.fms_real === FMS.DRIVING || (!vehicleCategories(v).includes('ambulances') && !patientMissions.has(String(v.target_id))))
            .map((v) => ({ v, from: missionById.get(String(v.target_id)), cat }))
            // The source mission must itself be stuck, so it cannot finish anyway: impossible, or stuck on a different
            // kind, or on the SAME scarce kind but paying less (strictly less, so a vehicle never goes back and forth).
            .filter(({ from }) => {
              if (!from || nearlyDone(from) || !stuck(from)) return false;
              const higher = missionPriority(target, credits, scene) > missionPriority(from, credits, scene);
              if (hopeless(from)) return true;
              if (startedById.has(from.id) && !(longStuck(from) && Object.keys(shorts[from.id]).some((k) => k !== cat))) {
                if (!higher) blocked.set(`${target.id}|${from.id}`, `${target.caption.slice(0, 24)} kreeg niets van ${from.caption.slice(0, 24)}: die is al gestart en heeft een hogere prioriteit`);
                return higher;
              }
              return Object.keys(shorts[from.id]).some((k) => k !== cat) || higher;
            })
            // impossible missions first, then driving vehicles (no work lost), then the least valuable source mission
            .sort((a, b) => Number(hopeless(b.from)) - Number(hopeless(a.from)) || (a.v.fms_real === FMS.DRIVING ? 0 : 1) - (b.v.fms_real === FMS.DRIVING ? 0 : 1) || missionValue(a.from, credits) - missionValue(b.from, credits));
          if (candidates.length < gaps[cat]) return false;
          candidates.slice(0, gaps[cat]).forEach((c) => {
            taken.add(c.v.id);
            picks.push(c);
          });
          return true;
        });
        if (!allCovered || !picks.length) return;
        picks.forEach(({ v }) => used.add(v.id));
        suggestions.push({
          target,
          vehicles: picks.map(({ v, from }) => ({ id: v.id, caption: v.caption, atScene: v.fms_real === FMS.AT_MISSION, fromId: from.id, fromCaption: from.caption, fromStuckOn: Object.keys(shorts[from.id]) })),
          category: picks[0].cat,
        });
      });
    suggestions.blocked = [...blocked.values()];
    return suggestions;
  }

  /** What a mission asks for in total per category (from its type's requirements, ignoring what is already there). */
  function totalNeeds(mission, types) {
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
   * Two layers of "can be completed":
   *  layer 1 = completable from free vehicles alone (the autopilot alarms those as before, best-paying first and
   *            claiming the free vehicles first);
   *  layer 2 = completable with the free vehicles that are left PLUS surplus vehicles: vehicles driving to / standing at
   *            a mission that stays complete without them (more of a kind there than its type asks for).
   * A donor mission therefore never loses anything and never becomes dependent on a redirect itself, so there are no
   * chains; a layer-2 mission never donates. Returns suggestions shaped like planRecalls (target + vehicles to send on). Pure.
   */
  function planSurplusRedirects({ missions, vehicles, enabledBuildings, types, credits = {}, patientMissions = new Set() }) {
    const usable = (v) => !enabledBuildings || enabledBuildings.has(v.building_id);
    const owned = new Set(vehicles.flatMap((v) => vehicleCategories(v)));
    const free = {};
    vehicles.filter((v) => FREE_FMS.has(v.fms_real) && isStaffed(v) && usable(v)).forEach((v) => vehicleCategories(v).forEach((k) => (free[k] = (free[k] || 0) + 1)));
    const there = {}; // missionId -> category -> vehicles driving or on scene
    vehicles
      .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id)
      .forEach((v) => vehicleCategories(v).forEach((k) => {
        const m = (there[String(v.target_id)] ||= {});
        m[k] = (m[k] || 0) + 1;
      }));
    const scene = sceneCounts(vehicles);
    const hopelessSet = hopelessMissionIds(missions, vehicles, types);
    const gapOf = (m, pool) => {
      const out = {};
      Object.entries(missionNeeds(m, types)).forEach(([k, n]) => {
        const have = m.missing ? 0 : there[m.id]?.[k] || 0; // the game's missing text already counts vehicles there
        const gap = n - have - (pool[k] || 0);
        if (gap > 0 && owned.has(k)) out[k] = gap;
      });
      return out;
    };
    const byPriority = [...missions].filter((m) => m.state !== 'green' && !hopelessSet.has(m.id)).sort((a, b) => missionPriority(b, credits, scene) - missionPriority(a, credits, scene));
    // Layer 1 claims its free vehicles first
    const pool = { ...free };
    const layer2 = [];
    byPriority.forEach((m) => {
      const gap = gapOf(m, pool);
      if (!Object.keys(gap).length) {
        Object.entries(missionNeeds(m, types)).forEach(([k, n]) => (pool[k] = Math.max(0, (pool[k] || 0) - n)));
      } else layer2.push({ m, gap });
    });
    // Surplus per donor mission and category
    const surplus = {};
    missions.forEach((m) => {
      const total = totalNeeds(m, types);
      if (!Object.keys(total).length) return;
      const missingNow = m.missing?.missing || {};
      Object.entries(there[m.id] || {}).forEach(([k, n]) => {
        if (!(k in total) || missingNow[k] > 0) return;
        const extra = n - total[k];
        if (extra > 0) (surplus[m.id] ||= {})[k] = extra;
      });
    });
    const missionById = new Map(missions.map((m) => [m.id, m]));
    const usedVehicles = new Set();
    const suggestions = [];
    layer2.forEach(({ m: target }) => {
      const gaps = gapOf(target, pool);
      if (!Object.keys(gaps).length) return;
      const picks = [];
      const spent = {}; // donor mission -> category -> surplus used in this suggestion
      const ok = Object.entries(gaps).every(([cat, need]) => {
        const cands = vehicles
          .filter((v) => (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && v.target_id && String(v.target_id) !== target.id && !usedVehicles.has(v.id) && !picks.some((p) => p.v.id === v.id) && vehicleCategories(v).includes(cat) && usable(v))
          .filter((v) => !isTrailer(v) && !vehicles.some((t) => isTrailer(t) && t.building_id === v.building_id && String(t.target_id) === String(v.target_id))) // a trailer and its tractor stay together
          .filter((v) => !patientMissions.has(String(v.target_id)) && !(v.fms_real === FMS.AT_MISSION && vehicleCategories(v).includes('ambulances')))
          .filter((v) => {
            const left = surplus[String(v.target_id)];
            return left && vehicleCategories(v).every((k) => !(k in left) ? !(totalNeeds(missionById.get(String(v.target_id)) || {}, types)[k] > 0) : left[k] - (spent[String(v.target_id)]?.[k] || 0) > 0);
          })
          .sort((a, b) => (a.fms_real === FMS.DRIVING ? 0 : 1) - (b.fms_real === FMS.DRIVING ? 0 : 1));
        const chosen = [];
        for (const v of cands) {
          if (chosen.length >= need) break;
          const d = String(v.target_id);
          const left = surplus[d];
          if (!vehicleCategories(v).every((k) => !(k in left) || left[k] - (spent[d]?.[k] || 0) > 0)) continue;
          vehicleCategories(v).forEach((k) => k in left && ((spent[d] ||= {})[k] = (spent[d][k] || 0) + 1));
          chosen.push(v);
        }
        if (chosen.length < need) return false;
        chosen.forEach((v) => picks.push({ v, cat }));
        return true;
      });
      if (!ok || !picks.length) return;
      picks.forEach(({ v }) => usedVehicles.add(v.id));
      suggestions.push({
        target,
        vehicles: picks.map(({ v }) => {
          const from = missionById.get(String(v.target_id));
          return { id: v.id, caption: v.caption, atScene: v.fms_real === FMS.AT_MISSION, fromId: from.id, fromCaption: from.caption, fromStuckOn: [] };
        }),
        category: picks[0].cat,
        surplus: true,
      });
    });
    suggestions.stats = { layer2: layer2.length, donors: Object.values(surplus).reduce((n, o) => n + Object.values(o).reduce((a, b) => a + b, 0), 0) };
    return suggestions;
  }

  /**
   * Missions that can never be completed: they need more of a kind than you own in total (an escalation to a bigger
   * incident, or a type that wants 3 VEB while you have 2). Kinds you own none of are ignored (nothing to wait for). Pure.
   */
  // Kinds that only a trained crew can drive. Owning the vehicle is not enough: with nobody trained (the script cannot
  // train police staff) the mission waits for it forever, so such a kind counts as "not owned" until a crew is assigned.
  const EDUCATION_GATED_KINDS = new Set(['ovdp']);

  // Water per vehicle type: litres in the tank, or the % a hose/pump vehicle adds to ALL water (game formula:
  // litres * (1 + sum of %)). Read from the vehicle shop page (type id sits in the buy link), cached for a week.
  let waterTable = {};
  function parseWaterTable(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = {};
    doc.querySelectorAll('.vehicle_type').forEach((e) => {
      const id = [...e.querySelectorAll('a[href*="/vehicle/"]')].map((a) => (a.getAttribute('href') || '').match(/\/vehicle\/\d+\/(\d+)\//)).find(Boolean)?.[1];
      const w = e.textContent.replace(/\s+/g, ' ').match(/Watertank: (\+?)([\d.]+) ?(L|%)/);
      if (id && w) table[id] = { l: w[3] === 'L' ? parseInt(w[2].replace(/\./g, ''), 10) : 0, p: w[3] === '%' ? parseInt(w[2], 10) : 0 };
    });
    return table;
  }
  async function loadWaterTable(buildings) {
    if (Object.keys(waterTable).length) return waterTable;
    const key = 'mks_ha_water_table_v1';
    try {
      const cached = JSON.parse(localStorage.getItem(key) || 'null');
      if (cached && Date.now() - cached.ts < 7 * 86400e3 && Object.keys(cached.data).length) return (waterTable = cached.data);
    } catch (e) {
      /* broken cache */
    }
    const fire = buildings.find((b) => b.building_type === 0);
    if (!fire) return waterTable;
    const table = parseWaterTable(await fetch(`/buildings/${fire.id}/vehicles/new`, { credentials: 'same-origin' }).then((r) => r.text()));
    if (Object.keys(table).length) {
      waterTable = table;
      try {
        localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data: table }));
      } catch (e) {
        /* no cache */
      }
    }
    return waterTable;
  }
  /** The most water your whole fleet could ever deliver (everything staffed and in service counts, busy or not). Pure. */
  function fleetWaterMax(vehicles, table = waterTable) {
    let litres = 0;
    let pct = 0;
    vehicles.filter((v) => v.fms_real !== 6 && isStaffed(v)).forEach((v) => {
      const t = table[String(v.vehicle_type)];
      if (t) {
        litres += t.l;
        pct += t.p;
      }
    });
    return Math.round(litres * (1 + pct / 100));
  }

  function hopelessMissionIds(missions, vehicles, types) {
    const ownedTotal = {};
    const staffedTotal = {};
    const onScene = {};
    vehicles.forEach((v) => {
      vehicleCategories(v).forEach((k) => {
        ownedTotal[k] = (ownedTotal[k] || 0) + 1;
        if (isStaffed(v)) staffedTotal[k] = (staffedTotal[k] || 0) + 1;
        if (v.fms_real === FMS.AT_MISSION && v.target_id) {
          const m = (onScene[String(v.target_id)] ||= {});
          m[k] = (m[k] || 0) + 1;
        }
      });
    });
    const waterMax = fleetWaterMax(vehicles);
    const wantsTooMuchWater = (m) => waterMax > 0 && Number(types?.[m.typeId]?.r?.water_needed) > waterMax;
    return new Set(
      missions
        .filter((m) => wantsTooMuchWater(m) ||
          Object.entries(missionNeeds(m, types)).some(
            ([k, n]) => (ownedTotal[k] > 0 && (m.missing ? (onScene[m.id]?.[k] || 0) + n : n) > ownedTotal[k]) || (EDUCATION_GATED_KINDS.has(k) && ownedTotal[k] > 0 && !staffedTotal[k] && n > 0),
          ),
        )
        .map((m) => m.id),
    );
  }

  /**
   * Vehicles to send back to their station because their mission can never be completed. Hopeless is only acted on when
   * seen twice in a row (`seen` counts rounds). Everything goes home, except ambulances while the mission still has
   * patients (they must go to hospital) and prisoner vehicles (recallVehicle refuses those). Pure apart from `seen`.
   */
  function planAbandon({ missions, vehicles, types, patientMissions = new Set(), seen = new Map() }) {
    const hopeless = hopelessMissionIds(missions, vehicles, types);
    [...seen.keys()].forEach((id) => hopeless.has(id) || seen.delete(id));
    hopeless.forEach((id) => seen.set(id, (seen.get(id) || 0) + 1));
    return missions
      .filter((m) => hopeless.has(m.id) && seen.get(m.id) >= 2)
      .map((mission) => ({
        mission,
        vehicles: vehicles.filter((v) => String(v.target_id) === mission.id && (v.fms_real === FMS.DRIVING || v.fms_real === FMS.AT_MISSION) && !(patientMissions.has(mission.id) && vehicleCategories(v).includes('ambulances'))),
      }))
      .filter((p) => p.vehicles.length);
  }

  /** Sends several vehicles of one mission back to their station with one page load. Returns how many were accepted. */
  async function recallVehicles(missionId, vehicleIds) {
    const doc = await fetchDoc(`/missions/${missionId}`);
    let ok = 0;
    for (const id of vehicleIds) {
      if (doc.querySelector(`#vehicle_prisoner_select_${id}`)) continue;
      const link = [...doc.querySelectorAll(`a[href*="/vehicles/${id}/backalarm"]`)].find((a) => /retour\s*post/i.test(a.textContent) && !/next_mission=/.test(a.getAttribute('href')));
      if (link && (await followBackLink(link).catch(() => ({ ok: false }))).ok) ok += 1;
    }
    return ok;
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

  /* ------------------------------------------------------------------ */
  /* Autopilot: recall + alarm without any clicks                         */
  /* ------------------------------------------------------------------ */

  const SMART_COOLDOWN_MS = 10 * 60e3; // a vehicle the autopilot touched is left alone for a while (no ping-pong)
  const smartTouched = new Map(); // vehicleId / 't'+missionId -> timestamp
  let smartBusy = false;
  const smartAbandonSeen = new Map();
  const WINDOW_OPEN_GRACE = 3 * 60e3;
  const windowOpenSince = new Map(); // missionId -> when its window was first seen open
  let smartWhyText = '';
  let smartWhyLogged = '';
  let smartCrewlessLogged = '';
  let smartBlockedLogged = '';

  const smartRecent = (key) => Date.now() - (smartTouched.get(key) || 0) < SMART_COOLDOWN_MS;

  /**
   * Alarms a mission in the background with the assistant's own selection (vehicles, plus water/pump top-up).
   * Sends everything when every needed VEHICLE is free. When something is still missing it sends what IS free only
   * if no other open mission is waiting for those kinds (`contended`): an idle Commandowagen helps this mission
   * start, and nobody else needs it. With the setting "alleen alarmeren als alles vrij is" it never sends partially.
   * Returns 'sent', 'partial', 'incomplete' (nothing sent: something needed is not free), 'nothing' or 'error'.
   */
  async function alarmMissionInBackground(missionId, contended = new Set(), started = false) {
    const doc = await fetchDoc(`/missions/${missionId}`);
    const form = doc.getElementById('mission-form');
    if (!form) return 'nothing';
    const typeId = getMissionTypeId(doc);
    const { needed } = await calculateNeeded(doc, typeId);
    // Fresh mission (nothing on the way yet): also send what the inzetgeheugen learned this type really asks for
    const hasVehicles = doc.querySelector('#mission_vehicle_driving tbody tr, #mission_vehicle_at_mission tbody tr');
    if (!hasVehicles) {
      const learned = estimateMinimum(typeId, await loadMissionTypes()).min;
      Object.entries(learned).forEach(([k, n]) => DISPATCH_CATEGORIES[k] && (needed[k] = Math.max(needed[k] || 0, n)));
    }
    // Only water or pump capacity missing ("We missen: 2000 L. water"): no vehicle kind is short, but TS/WT still have to go
    const resourceOnly = !Object.keys(needed).some((k) => needed[k] > 0) && !!doc.querySelector('[data-need_water]') && /L\.?\s*water|pomp/i.test(doc.querySelector('#missing_text')?.textContent || '');
    if (!resourceOnly && !Object.keys(needed).some((k) => needed[k] > 0)) return 'nothing';
    const allVehicles = await fetchJson('/api/vehicles');
    // Vehicles without any crew are listed as free but cannot drive: take them out of the choice
    // Also those the game refused for "no suitable personnel" (crew assigned, but nobody with the right education is free:
    // the trained people sit in another vehicle). The game's own crew count says "staffed", so only its refusal tells
    noSuitableCrew.forEach((until, id) => until < Date.now() && noSuitableCrew.delete(id));
    const unstaffed = new Set([...allVehicles.filter((v) => !isStaffed(v)).map((v) => String(v.id)), ...noSuitableCrew.keys()]);
    doc.querySelectorAll('tr.vehicle_select_table_tr').forEach((row) => unstaffed.has(String(row.querySelector('.vehicle_checkbox')?.value)) && row.remove());
    let { selected, short } = selectVehicles(doc, needed);
    // Kinds you own none of (e.g. a Voorlichter you never bought) can never be supplied: do not wait for them
    const ownedKinds = new Set(allVehicles.flatMap((v) => vehicleCategories(v)));
    Object.keys(short).forEach((k) => ownedKinds.has(k) || delete short[k]);
    let partial = Object.keys(short).length > 0;
    smartShortReason.set(missionId, Object.keys(short));
    if (partial) {
      if (setting('completeOnly') && !started) return 'incomplete'; // a mission that already has vehicles may be topped up: the rest follows when others come free
      // Not complete: send what is free, but keep back the kinds another open mission is waiting for
      doc.querySelectorAll('.vehicle_checkbox:checked').forEach((box) => box.click());
      const free = Object.fromEntries(Object.entries(needed).filter(([k]) => !contended.has(k)));
      ({ selected, short } = selectVehicles(doc, free));
      partial = true;
    }
    if (!Object.keys(selected).length && !resourceOnly) return partial ? 'incomplete' : 'nothing';
    await selectForResources(doc, typeId).catch(() => []); // adds water/pump vehicles when they are free; never blocks
    if (resourceOnly) {
      // Water only: send it when the missing litres are covered by a modest share of the free water vehicles; a 45.000 L
      // akkerbrand would otherwise drain every free TS and starve the missions that need vehicles
      const checked = [...doc.querySelectorAll('#mission-form .vehicle_checkbox:checked')];
      const waterRows = [...doc.querySelectorAll('#vehicle_show_table_body_all .vehicle_checkbox')].filter((c) => parseInt(c.getAttribute('wasser_amount') || '0', 10) > 0).length;
      const litres = checked.reduce((n, c) => n + (parseInt(c.getAttribute('wasser_amount') || '0', 10) || 0), 0);
      const missingL = parseInt(((doc.querySelector('#missing_text')?.textContent || '').match(/([\d.]+)\s*L\.?\s*water/i)?.[1] || '0').replace(/\./g, ''), 10) || 0;
      // A mission that already has vehicles there may be topped up with part of the water: its crews stand waiting for it
      if (!checked.length || (litres < missingL && !started) || checked.length > Math.max(2, Math.ceil(waterRows / 3))) {
        checked.forEach((box) => box.click());
        return 'incomplete';
      }
    }
    const body = new FormData(form);
    body.set('commit', 'Alarmeren');
    const chosen = [...doc.querySelectorAll('#mission-form .vehicle_checkbox:checked')].map((c) => String(c.value));
    const res = await fetch(form.getAttribute('action'), { method: 'POST', body, credentials: 'include' });
    // A 200 answer does not mean the game sent anything: check that at least one chosen vehicle really got this mission.
    // The game can take a few seconds to register it, so look again before calling it ignored
    if (res.ok && chosen.length) {
      let known = [];
      let went = [];
      for (const wait of [1500, 3500]) {
        await new Promise((r) => setTimeout(r, wait));
        const after = await fetchJson('/api/vehicles').catch(() => null);
        if (!after) break;
        known = after.filter((v) => chosen.includes(String(v.id)));
        went = known.filter((v) => String(v.target_id) === String(missionId) || String(v.queued_mission_id) === String(missionId));
        if (went.length || !known.length) break;
      }
      if (known.length && !went.length) {
        // What the game answered and where the vehicles are now: the answer to "why does it not leave?"
        const reply = await res.clone().text().catch(() => '');
        const replyDoc = new DOMParser().parseFromString(reply, 'text/html');
        const replyText = (replyDoc.body?.textContent || '').replace(/\s+/g, ' ');
        const flash = ([...replyDoc.querySelectorAll('.alert:not([hidden]), #flash, .flash')].map((e) => e.textContent).find((t) => /geen geschikt personeel|fout|niet/i.test(t)) || '').replace(/\s+/g, ' ').trim().slice(0, 140);
        const state = known.slice(0, 3).map((v) => `${v.caption} fms ${v.fms_real}${v.target_id ? ` → ${v.target_id}` : ''}${v.queued_mission_id ? ` wachtrij ${v.queued_mission_id}` : ''}`).join(', ');
        const refused = [...replyText.matchAll(/×?\s*([A-Z]{2,4} [\d-]+ [A-Z-]+)\s+heeft geen geschikt personeel/g)].map((m) => m[1]);
        known.filter((v) => refused.includes(v.caption)).forEach((v) => {
          noSuitableCrew.set(String(v.id), Date.now() + NO_SUITABLE_CREW_PAUSE);
          noSuitableCaption.set(String(v.id), v.caption);
        });
        if (refused.length) logLine(`[Autopiloot] ${refused.join(', ')}: geen vrij personeel met de juiste opleiding (de opgeleiden zitten in een ander voertuig of er zijn er te weinig): ${Math.round(NO_SUITABLE_CREW_PAUSE / 60e3)} min overgeslagen, personeel opleiden of verplaatsen (${formatClock(Date.now())})`);
        logLine(`[Autopiloot] Alarm voor ${missionTitle(doc).slice(0, 30)} genegeerd door het spel: ${state} · antwoord ${res.status} ${new URL(res.url || '/', location.href).pathname}${flash ? ` · "${flash}"` : ''} (${formatClock(Date.now())})`);
        return 'error';
      }
    }
    if (res.ok) {
      // Keep learning from what the autopilot sent, as the mission window does for manual alarms
      rememberMissionSnapshot(missionId, { typeId, name: missionTitle(doc).slice(0, 80), used: selected, required: {} });
    }
    return res.ok ? (partial ? 'partial' : 'sent') : 'error';
  }

  const SMART_TOP_FIRST = 3; // per round: this many missions may use scarce kinds before the rest is held back
  const NO_SUITABLE_CREW_PAUSE = 15 * 60e3;
  const noSuitableCaption = new Map(); // vehicleId -> caption, shown in the Advies tab (kept after the pause ends)
  const noSuitableCrew = new Map(); // vehicleId -> until when it is skipped after the game refused it for lack of trained personnel
  /** Advies card: vehicles the game refused for missing education, each with the way to fix it. */
  function untrainedVehiclesNode() {
    const box = document.createElement('div');
    if (!noSuitableCaption.size) {
      box.textContent = 'Geen voertuigen gemeld waarvan de bemanning de juiste opleiding mist.';
      return box;
    }
    const intro = document.createElement('div');
    intro.textContent = 'Het spel weigert deze voertuigen: er is bemanning, maar niemand (vrij) heeft de juiste opleiding. De autopiloot slaat ze 15 min over. Oplossing: zet een opgeleide collega in dit voertuig, of laat 1–2 van de bemanning de cursus doen (zie 🎓 hieronder).';
    box.append(intro);
    noSuitableCaption.forEach((caption, id) => {
      const row = document.createElement('div');
      row.dataset.mksUntrained = id;
      row.append(`⚠️ ${caption}: `);
      const crew = document.createElement('a');
      crew.href = `/vehicles/${id}/zuweisung`;
      crew.target = '_blank';
      crew.textContent = 'Personeel toewijzen →';
      row.append(crew);
      box.append(row);
    });
    return box;
  }

  const smartRetryAt = new Map(); // missionId -> earliest next attempt
  const smartShortReason = new Map(); // missionId -> categories that were not free at the last attempt
  const smartSeenType = new Map(); // missionId -> mission type id last seen (to notice escalations)

  /**
   * Escalated missions ("Brand in tram (Klein)" became "(Middel)"): the game changes the type and the caption lists
   * both sizes. Detected by a type change since the last round, or by two size labels in the caption. Pure.
   */
  function isEscalated(mission, previousTypeId) {
    const sizes = (mission.caption.match(/\((klein|middel|groot|zeer groot)\)/gi) || []).length;
    return sizes >= 2 || (previousTypeId !== undefined && previousTypeId !== mission.typeId);
  }

  /**
   * Alarms open missions by itself, best-paying first, at most `maxTries` attempts per round. A mission that
   * cannot be completed yet waits 3 minutes before the next attempt, so the round reaches the others too.
   */
  /**
   * A mission that only asks for police and/or ambulance units (no fire at all) while fewer are free than it needs:
   * alarming it would just tie up the few crews there are. Mixed missions with fire are not skipped, the fire part is
   * worth sending. A mission that already has vehicles there (`onScene` > 0) is never skipped: its crews are waiting
   * for exactly this last unit, so it is the best use of a scarce one. `free` = { police_cars, ambulances }. Pure.
   */
  function isUnstaffedPoliceMission(mission, types, free, onScene = 0) {
    if (onScene > 0) return false;
    const needs = missionNeeds(mission, types);
    const kinds = Object.keys(needs);
    const freeOf = (k) => (typeof free === 'number' ? (k === 'police_cars' ? free : Infinity) : free?.[k] || 0);
    return kinds.length > 0 && kinds.every((k) => k === 'police_cars' || k === 'ambulances') && kinds.some((k) => needs[k] > freeOf(k));
  }

  async function autoAlarmRound(missions, credits, maxTries = 50, vehicles = [], types = {}) {
    await refreshEventTasks().catch(() => {}); // event tasks that are almost done make event missions worth more
    const scene = sceneCounts(vehicles);
    refreshRarity(missions, vehicles, types);
    refreshStarted(vehicles);
    if (!setting('autoAlarm')) return 0;
    const openIds = new Set(
      [...document.querySelectorAll('iframe.lightbox_iframe')].filter((f) => f.offsetParent !== null).map((f) => (f.src.match(/\/missions\/(\d+)/) || [])[1]),
    );
    // A window left open for a long time (forgotten) must not block the mission forever: only a window that has been
    // open for less than WINDOW_OPEN_GRACE counts as "you are looking at it"
    [...windowOpenSince.keys()].forEach((id) => !openIds.has(id) && windowOpenSince.delete(id));
    openIds.forEach((id) => !windowOpenSince.has(id) && windowOpenSince.set(id, Date.now()));
    [...openIds].forEach((id) => Date.now() - windowOpenSince.get(id) >= WINDOW_OPEN_GRACE && openIds.delete(id));
    // Escalated missions need MORE vehicles now: try them again right away and before the rest
    const escalated = new Set();
    missions.forEach((m) => {
      // An escalation without a type change (the game just adds vehicles to the missing list) shows as a higher total missing
      const missingTotal = Object.values(m.missing?.missing || {}).reduce((a, b) => a + b, 0);
      const grew = smartSeenMissing.has(m.id) && missingTotal > smartSeenMissing.get(m.id) && startedById.has(m.id);
      smartSeenMissing.set(m.id, missingTotal);
      if (isEscalated(m, smartSeenType.get(m.id)) || grew) {
        escalated.add(m.id);
        smartRetryAt.delete(m.id);
        escalatedUntil.set(m.id, Date.now() + 15 * 60e3);
        log(`⬆️ Opgeschaald: ${m.caption}${grew ? ' (er worden meer voertuigen gevraagd)' : ' (groter type)'}`);
      }
      smartSeenType.set(m.id, m.typeId);
    });
    const freeCrews = {};
    vehicles
      .filter((v) => FREE_FMS.has(v.fms_real) && isStaffed(v))
      .forEach((v) => ['police_cars', 'ambulances'].forEach((k) => vehicleCategories(v).includes(k) && (freeCrews[k] = (freeCrews[k] || 0) + 1)));
    let skippedPolice = 0;
    const hopelessNow = hopelessMissionIds(missions, vehicles, types);
    // Why a mission is NOT being alarmed, for the status bar (top missions by priority only)
    const why = [];
    const note = (m, reason) => why.push({ m, reason });
    const candidates = missions
      .filter((m) => {
        if (m.state === 'green') return false;
        if (openIds.has(m.id)) return note(m, 'melding staat open in een venster'), false;
        if (hopelessNow.has(m.id)) return note(m, 'niet te voltooien (voertuig zonder opgeleide bemanning, of meer nodig dan je hebt)'), false;
        if (Date.now() - (surplusReturnedAt.get(String(m.id)) || 0) < 10 * 60e3) return note(m, 'het spel zegt: compleet (overtollige voertuigen zijn net teruggestuurd)'), false;
        const wait = (smartRetryAt.get(m.id) || 0) - Date.now();
        if (wait > 0) return note(m, `wacht ${Math.ceil(wait / 60e3)} min op nieuwe poging (${(smartShortReason.get(m.id) || []).map((k) => DISPATCH_CATEGORIES[k]?.label || k).join('+') || 'eerder niets te sturen'})`), false;
        return true;
      })
      .filter((m) => {
        const skip = setting('skipUnstaffedPolice') && isUnstaffedPoliceMission(m, types, freeCrews, scene[m.id] || 0);
        if (skip) {
          skippedPolice += 1;
          note(m, `politie/ambu te weinig vrij (${freeCrews.police_cars || 0} POL, ${freeCrews.ambulances || 0} AMB)`);
        }
        return !skip;
      })
      .sort((a, b) => Number(escalated.has(b.id)) - Number(escalated.has(a.id)) || missionPriority(b, credits, scene) - missionPriority(a, credits, scene))
      .slice(0, maxTries);
    // A kind is only held back for other missions when it is SCARCE: more open missions want it than there are free
    // vehicles of it (plenty of TS free → never held back; the last free AL → kept for whoever needs it most)
    const freeNow = {};
    vehicles.filter((v) => FREE_FMS.has(v.fms_real) && isStaffed(v)).forEach((v) => vehicleCategories(v).forEach((k) => (freeNow[k] = (freeNow[k] || 0) + 1)));
    const demand = {};
    missions
      .filter((o) => o.state !== 'green')
      .forEach((o) => Object.entries(missionNeeds(o, types)).forEach(([k, n]) => (demand[k] = (demand[k] || 0) + n)));
    const scarce = new Set(Object.keys(demand).filter((k) => demand[k] > (freeNow[k] || 0)));
    let sent = 0;
    let tried = 0;
    let lastSent = '';
    const blocked = {};
    for (const m of candidates) {
      // A mission whose red bar is running is pushed: nothing is held back for other missions
      // The best few missions may take scarce kinds too: otherwise every kind is "scarce" in a busy game and nothing leaves
      // A mission that already has vehicles on the way is never held back: it gets what is free and completes later
      const startedHere = startedById.has(m.id);
      const contended = m.urgent > 0 || startedHere || (setting('topFirst') && sent < SMART_TOP_FIRST) ? new Set() : scarce;
      tried += 1;
      const result = await alarmMissionInBackground(m.id, contended, startedHere).catch((e) => (log('auto alarm', m.id, e), 'error'));
      smartRetryAt.set(m.id, Date.now() + (m.urgent > 0 && result !== 'sent' ? 0.5 : result === 'sent' ? 2 : result === 'partial' ? 1 : result === 'nothing' ? 10 : 3) * 60e3);
      if (result !== 'sent') note(m, result === 'partial' ? 'deels gealarmeerd' : result === 'error' ? 'fout bij alarmeren' : result === 'nothing' ? 'niets te sturen (geen alarmeerformulier of niets nodig)' : `niet compleet: mist ${(smartShortReason.get(m.id) || []).map((k) => DISPATCH_CATEGORIES[k]?.label || k).join(', ')}`);
      if (result === 'incomplete') (smartShortReason.get(m.id) || []).forEach((k) => (blocked[k] = (blocked[k] || 0) + 1));
      if (result === 'sent' || result === 'partial') {
        sent += 1;
        lastSent = `${m.caption.slice(0, 30)}${result === 'partial' ? ' (deels)' : ''}`;
      }
    }
    // Round summary for the status bar: what was tried, what went out, and what is missing most
    const top = Object.entries(blocked)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, n]) => `${DISPATCH_CATEGORIES[k]?.label || k}×${n}`);
    activityNote('Autopiloot', `${missions.filter((m) => m.state !== 'green').length} open · ${tried} geprobeerd · ${sent} gealarmeerd${lastSent ? ` (${lastSent})` : ''}${skippedPolice ? ` · ${skippedPolice} politie/ambu overgeslagen (te weinig vrij)` : ''}${top.length ? ` · tekort: ${top.join(', ')}` : ''} (${formatClock(Date.now())})`);
    const crewless = vehicles.filter((v) => FREE_FMS.has(v.fms_real) && !isStaffed(v));
    const crewlessText = crewless.length ? `${crewless.length} vrije voertuigen hebben geen personeel en kunnen niet rijden: ${crewless.slice(0, 6).map((v) => v.caption).join(', ')}${crewless.length > 6 ? '…' : ''}` : '';
    if (crewlessText && crewlessText !== smartCrewlessLogged) logLine(`[Autopiloot] ${crewlessText} (${formatClock(Date.now())})`);
    smartCrewlessLogged = crewlessText;
    // Per-mission reasons, most valuable first, so "why does X not go?" is answered in the status bar
    smartWhyText = why
      .sort((a, b) => missionPriority(b.m, credits, scene) - missionPriority(a.m, credits, scene))
      .slice(0, 8)
      .map(({ m, reason }) => `${m.caption.slice(0, 28)}: ${reason}`)
      .join(' | ');
    // Straight into the logbook (there is no activity task of this name, so activityNote would drop it); only when it changed
    if (smartWhyText && smartWhyText !== smartWhyLogged) logLine(`[Autopiloot] Overgeslagen: ${smartWhyText} (${why.length} meldingen, ${formatClock(Date.now())})`);
    smartWhyLogged = smartWhyText;
    return sent;
  }

  /** One autopilot round: recall vehicles from stuck missions, then alarm the mission that became complete. */
  async function runSmartDispatch() {
    // Also runs in a background tab (the browser only slows the timers down to about once a minute)
    if (smartBusy || !(setting('autoSmartDispatch') || setting('autoAlarm'))) return;
    smartBusy = true;
    try {
      // Events (open days, exercises) sit in their own list; they count as missions too
      const missionRows = applyUrgency(
        [...readMissionList('#mission_list'), ...readMissionList('#mission_list_sicherheitswache').map((m) => ({ ...m, isEvent: true }))],
        smartBarSeen,
      );
      // Cheap exit: nothing is waiting for vehicles, so there is nothing to untangle
      if (!missionRows.some((m) => m.state !== 'green')) return;
      const [vehicles, buildings, types, credits] = await Promise.all([fetchJson('/api/vehicles'), fetchJson('/api/buildings'), loadMissionTypes(), loadMissionCredits()]);
      await loadWaterTable(buildings).catch(() => ({}));
      refreshRarity(missionRows, vehicles, types);
      refreshStarted(vehicles);
      const recallInput = {
        missions: missionRows,
        vehicles,
        enabledBuildings: new Set(buildings.filter((b) => b.enabled !== false).map((b) => b.id)),
        types,
        credits,
        patientMissions: new Set(
          [...mainDocument().querySelectorAll('.missionSideBarEntry')]
            .filter((e) => (e.querySelector('[id^=mission_patients_]')?.textContent || '').trim())
            .map((e) => e.getAttribute('mission_id')),
        ),
      };
      // Layer 2 (surplus vehicles from missions that stay complete) goes after the stuck-mission recalls
      const surplusPlans = setting('autoSmartDispatch') ? planSurplusRedirects(recallInput) : [];
      if (surplusPlans.stats?.layer2) log(`Doorsturen: ${surplusPlans.stats.layer2} meldingen wachten, ${surplusPlans.stats.donors} overtollige voertuigen beschikbaar, ${surplusPlans.length} plannen`);
      const recallPlans = setting('autoSmartDispatch') ? planRecalls(recallInput) : [];
      const blockedText = (recallPlans.blocked || []).slice(0, 4).join(' | ');
      if (blockedText && blockedText !== smartBlockedLogged) logLine(`[Autopiloot] Niet leeggehaald: ${blockedText} (${formatClock(Date.now())})`);
      smartBlockedLogged = blockedText;
      const plans = (!setting('autoSmartDispatch') ? [] : [...recallPlans, ...surplusPlans])
        .filter((p) => !smartRecent(`t${p.target.id}`) && p.vehicles.every((v) => !smartRecent(v.id)))
        .slice(0, 3);
      for (const plan of plans) {
        smartTouched.set(`t${plan.target.id}`, Date.now());
        let sent = 0;
        for (const v of plan.vehicles) {
          smartTouched.set(v.id, Date.now());
          if (await recallVehicle(v.fromId, v.id).catch(() => false)) sent += 1;
        }
        if (sent !== plan.vehicles.length) continue; // refused (prisoners?) or failed: do not alarm half
        await new Promise((r) => setTimeout(r, 4000)); // the recalled vehicles need a moment to show as free
        const ok = ['sent', 'partial'].includes(await alarmMissionInBackground(plan.target.id).catch((e) => (log('smart alarm', e), 'error')));
        log(`Autopilot: ${plan.vehicles.map((x) => x.caption).join(', ')} van ${plan.vehicles[0].fromCaption} naar ${plan.target.caption}: ${ok ? 'gealarmeerd' : 'nog niet compleet'}`);
        showToast(`Autopilot: ${plan.target.caption} ${ok ? 'gealarmeerd' : 'klaargezet'}`);
        activityNote('Autopiloot', `${plan.target.caption} ${ok ? 'gealarmeerd' : 'klaargezet'} (${formatClock(Date.now())})`);
      }
      let recalledAny = false;
      // Missions that grew beyond what you own can never be completed: send their vehicles home so they are free again
      if (setting('autoAbandonImpossible')) {
        const patientIds = new Set(
          [...mainDocument().querySelectorAll('.missionSideBarEntry')]
            .filter((e) => (e.querySelector('[id^=mission_patients_]')?.textContent || '').trim())
            .map((e) => e.getAttribute('mission_id')),
        );
        const abandon = planAbandon({ missions: missionRows, vehicles, types, patientMissions: patientIds, seen: smartAbandonSeen }).slice(0, 1);
        for (const a of abandon) {
          const n = await recallVehicles(a.mission.id, a.vehicles.map((v) => v.id)).catch(() => 0);
          if (n) {
            recalledAny = true;
            showToast(`Autopilot: ${n} voertuigen terug naar post (${a.mission.caption.slice(0, 30)} is niet te voltooien)`);
            activityNote('Autopiloot', `${n} voertuigen terug naar post: ${a.mission.caption.slice(0, 30)} is niet te voltooien (${formatClock(Date.now())})`);
          }
        }
      }
      // After the recalls: alarm everything that can be completed, best-paying first
      // Vehicles that were just sent home are free again after a moment: re-read them, so they go straight to missions that CAN be completed
      let freshVehicles = vehicles;
      if (recalledAny) {
        await new Promise((r) => setTimeout(r, 4000));
        freshVehicles = await fetchJson('/api/vehicles', { fresh: true }).catch(() => vehicles);
      }
      await autoAlarmRound(missionRows, credits, 50, freshVehicles, types);
    } catch (e) {
      log('smart dispatch', e);
    } finally {
      smartBusy = false;
    }
  }

  function startSmartDispatch() {
    trackedInterval('Autopiloot', runSmartDispatch, 45e3, 10000, [30e3, 60e3]); // random 30-60 s, no fixed beat
  }
