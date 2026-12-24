
  /* ------------------------------------------------------------------ */
  /* Dispatch assistant: what the mission still needs                   */
  /* ------------------------------------------------------------------ */

  // Requirements that are amounts or conditions, not vehicles
  const NON_VEHICLE_KEYS = /^(water_needed|foam_needed|min_pump_speed|personnel_educations|oneof_)/;

  function getMissionTypeId(doc) {
    const href = doc.getElementById('mission_help')?.getAttribute('href') || '';
    const match = href.match(/\/einsaetze\/(\d+)/);
    if (!match) throw new Error('meldingstype niet gevonden');
    return match[1];
  }

  async function loadMissionTypes() {
    const cacheKey = 'mks_ha_mission_types_v1';
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
      if (cached && Date.now() - cached.ts < CONFIG.missionTypesCacheHours * 3600e3) return cached.data;
    } catch (e) {
      /* ignore broken cache */
    }

    const types = await loadMissionCatalog();
    const data = {};
    types.forEach((t) => {
      data[t.id] = { r: t.requirements || {}, c: t.chances || {} };
    });
    try {
      localStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data }));
    } catch (e) {
      /* storage full — fine, just no cache */
    }
    return data;
  }

  /** Counts assigned vehicle rows (driving, queued, on scene) per category. */
  function countRows(rows) {
    const counts = {};
    rows.forEach((row) => assignedRowCategories(row).forEach((key) => (counts[key] = (counts[key] || 0) + 1)));
    return counts;
  }

  function countByCategory(captions) {
    const counts = {};
    captions.forEach((caption) => {
      for (const [key, cat] of Object.entries(DISPATCH_CATEGORIES)) {
        if (cat.caption.test(caption)) counts[key] = (counts[key] || 0) + 1;
      }
    });
    return counts;
  }

  function parseMissingText(doc) {
    const el = doc.querySelector('#missing_text [data-requirement-type="vehicles"]');
    return el ? parseMissingVehicles(el.textContent) : null;
  }

  async function calculateNeeded(doc, typeId) {
    // "driving" includes vehicles queued for this mission: they come for sure, just later
    const drivingRows = [...doc.querySelectorAll('#mission_vehicle_driving tbody tr')];
    const driving = countRows(drivingRows);
    const atMission = countRows([...doc.querySelectorAll('#mission_vehicle_at_mission tbody tr')]);

    const needed = {};
    const notOwned = [];
    const missed = []; // asked for, but you don't have that kind at all
    const info = [];
    const enRoute = {}; // "missing" per the game, but already driving or queued there
    const queuedHere = countRows(drivingRows.filter(isQueuedRow));
    if (Object.keys(queuedHere).length)
      info.push(
        `<b>In wachtrij hierheen</b> (meegeteld): ${Object.entries(queuedHere)
          .map(([k, n]) => `${n}× ${DISPATCH_CATEGORIES[k].label}`)
          .join(', ')}`
      );

    // Other requirement types (water, personnel, …) shown by the game
    doc.querySelectorAll('#missing_text [data-requirement-type]').forEach((el) => {
      if (el.getAttribute('data-requirement-type') !== 'vehicles')
        info.push(el.textContent.replace(/\s+/g, ' ').trim());
    });

    const missingText = parseMissingText(doc);
    if (missingText) {
      // Game already knows what's missing on scene; subtract what is still driving
      for (const [key, count] of Object.entries(missingText.missing)) {
        needed[key] = Math.max(0, count - (driving[key] || 0));
        const covered = Math.min(count, driving[key] || 0);
        if (covered) enRoute[key] = covered;
      }
      notOwned.push(...missingText.unknown);
      missed.push(...missingText.unknown);
      log('Using missing text', missingText, 'driving', driving);
    } else {
      // New mission: use the mission type requirements
      const types = await loadMissionTypes();
      const type = types[typeId];
      if (!type) throw new Error(`meldingstype ${typeId} onbekend`);

      for (const [rawKey, count] of Object.entries(type.r)) {
        if (NON_VEHICLE_KEYS.test(rawKey)) continue;
        const key = canonicalRequirementKey(rawKey);
        const chance = type.c[rawKey];
        if (chance !== undefined && chance < CONFIG.minChance) continue;

        if (!DISPATCH_CATEGORIES[key]) {
          notOwned.push(`${count}× ${key}${chance !== undefined ? ` (${chance}%)` : ''}`);
          if (chance === undefined) missed.push(`${count}× ${key}`); // only certain requirements count as a miss
          continue;
        }
        needed[key] = Math.max(0, count - (driving[key] || 0) - (atMission[key] || 0));
      }
      log('Using requirements for type', typeId, type, '→', needed);
    }

    // Patients asking for an ambulance ("We benodigen: ambulance") are not part of the vehicle text: count them here
    // Plain patients (no alert, missing_text null) still wait for an ambulance: every patient still on the page that no ambulance is at the scene for counts
    const patientsAlerted = [...doc.querySelectorAll('.mission_patient .alert')].filter((el) => /benodigen:[\s\S]*ambulance/i.test(el.textContent)).length;
    const patientsOnPage = doc.querySelectorAll('.mission_patient').length;
    const patientsWaiting = Math.max(patientsAlerted, Math.max(0, patientsOnPage - (atMission.ambulances || 0)));
    if (patientsWaiting && DISPATCH_CATEGORIES.ambulances) {
      const need = Math.max(0, patientsWaiting - (driving.ambulances || 0));
      if (need > (needed.ambulances || 0)) needed.ambulances = need;
      const covered = Math.min(patientsWaiting, driving.ambulances || 0);
      if (covered) enRoute.ambulances = covered;
    }

    // A mission with many patients (more than 4) gets a GGB as well, one is enough: it creates the overview of what each patient needs
    if (patientsOnPage >= GGB_MIN_PATIENTS && DISPATCH_CATEGORIES.ggb && !(atMission.ggb || 0) && !(driving.ggb || 0)) {
      needed.ggb = 1;
      log('Many patients', patientsOnPage, '→ GGB');
    }

    return { needed, notOwned, info, enRoute, missed };
  }
