
  /* ------------------------------------------------------------------ */
  /* Dispatch categories: how to recognise vehicle kinds and missing texts */
  /* ------------------------------------------------------------------ */

  // caption: vehicle type caption in the vehicle tables, missing: name in "Missende voertuigen"
  const GGB_MIN_PATIENTS = 5; // "more than 4 patients"
  const DISPATCH_CATEGORIES = {
    // Nature fire vehicle (game key contains "brush"): TST-NB / NBV, type ids 12, 14, 15.
    // First, so "Tankautospuit natuurbrand…" in a missing text isn't read as a plain TS.
    // A TST-NB also counts as TS: assigned vehicles are counted for every category they match.
    brush_trucks: { label: 'NB', caption: /(^|-)NBV?\b/i, typeIds: ['12', '14', '15'], missing: /natuurbrand|\bNBV?\b/i },
    firetrucks: { label: 'TS', caption: /^TST?(-NB)?\s*\d/i, missing: /Tankautospuit/i },
    platform_trucks: { label: 'AL/HW', caption: /^(AL|HW)$/i, missing: /Redvoertuig|Autoladder|Hoogwerker/i },
    mobile_command_vehicles: { label: 'HOvD', caption: /^DA-HOD$/i, missing: /Hoofd\s*Officier\s*van\s*Dienst|HOVD/i },
    hazmat_vehicles: { label: 'AGS', caption: /^DA-AGS$/i, missing: /Adviseurs?\s*Gevaarlijke\s*Stoffen/i },
    elw3: { label: 'CO', caption: /^CO$/i, missing: /Commandowagen|Commandovoertuig/i },
    gwmess: { label: 'VEB', caption: /^DB-VEB$/i, missing: /Verkenningseenhe/i },
    // Matched on type id too (5 = AB): the row's type text is not always the bare "AB"
    mobile_air_vehicles: { label: 'AB', caption: /(^|\s)AB$/i, typeIds: ['5'], missing: /Adembescherming|^AB$/i },
    // Specialist: the DB-RI (153) tows the RIA trailer (154). The trailer is a separate row, ticked together with its tractor.
    thatched_firefighting: { label: 'DB-RI', caption: /^DB-RI$/i, typeIds: ['153'], missing: /Riet|\bDB-RI\b|\bRIA\b/i, withTypeIds: ['154'], extension: true },
    livestock_hoist: { label: 'DB-VI', caption: /^DB-VI$/i, typeIds: ['155'], missing: /Vee(redd|hef)|Dierhef|\bDB-VI\b|\bVIA\b/i, extension: true },
    // Blusrobot (added Nov 2026): BMH-BRB (159) hook-lift, towed by the DB-BRB crew bus (157). Every mission asking for it also needs police + ambulance buildings.
    fire_extinguisher_robot: { label: 'BMH-BRB', caption: /^(BMH-BRB|DB-BRB)$/i, typeIds: ['159'], missing: /Blusrobot|\bBMH-BRB\b|\bDB-BRB\b/i, withTypeIds: ['157'], extension: true },
    // Blusboot (berth = building type 28). Vehicle type ids unknown until a berth is built: matched on name.
    fire_boat: { label: 'Blusboot', caption: /^(BRV|BB)\b|blusboot|brandweerboot|vaartuig/i, missing: /Blusboot|Brandweerboot|Brandweervaartuig/i, extension: true },
    // Requirement keys of einsaetze.json that many fire missions ask for (checked against the game's shop, Nov 2026).
    // `extension: true`: not owned = logged as missed for the plan, not a silent gap.
    // Verified live (Ezel in sloot): the game asks "Waterongevallenvoertuig / Oppervlaktereddingsteam" for requirement key diver_units = WO (type 33)
    diver_units: { label: 'WO', caption: /^WO$/i, typeIds: ['33'], missing: /Waterongeval|Oppervlakteredding/i, extension: true },
    // WOA = Waterongevallenaanhanger (type 36, trailer, 9.000 credits): towed by a WO / TS 8/9 / SL / HV…; the missing text says "1 WOA"
    diver_trailer: { label: 'WOA', caption: /^WOA$/i, typeIds: ['36'], missing: /\bWOA\b|Waterongevallenaanhanger/i, extension: true },
    spokesman: { label: 'DA-VL', caption: /^DA-VL$/i, typeIds: ['56'], missing: /Voorlicht|Persvoorlicht|Communicatieadviseur/i, extension: true },
    drone_fire: { label: 'DB-TDV', caption: /TDV|drone/i, typeIds: ['129'], missing: /Drone|Digitale\s*Verkenning|\bTDV\b/i, extension: true },
    foam: { label: 'SB', caption: /^SB$/i, typeIds: ['68'], missing: /Schuim/i, extension: true },
    hazard_response_disinfection: { label: 'TS-BO', caption: /^TS-BO$/i, typeIds: ['139'], missing: /Basis\s*Ontsmet|\bTS-BO\b/i, extension: true },
    hazard_response_disinfection_large: { label: 'TS-GO', caption: /^TS-GO$/i, typeIds: ['142'], missing: /Grootschalige\s*Ontsmet|\bTS-GO\b/i, extension: true },
    // Police + ambulance (verified live Dec 2026): the missing text says "2 Noodhulpeenheden" (DA/DB Noodhulp, NH-O; type 22 = DA Noodhulp)
    // and "Ambulance" (type 16). Patient needs ("We benodigen: ambulance") are separate and not part of these requirements.
    // Officier van Dienst - Politie (vehicle type 35, trained crew only; 1966 mission types ask for it)
    ovdp: { label: 'OvD-P', caption: /\bOVD-?P\b/i, typeIds: ['35'], missing: /Offici(er|eren) van Dienst - Politie|\bOvD-?P\b/i },
    police_cars: { label: 'POL', caption: /Noodhulp|\bNH-O\b/i, typeIds: ['22', '59'], missing: /Noodhulpeenhe|Politie(auto|bus)|Dienstauto/i },
    ambulances: { label: 'AWB', caption: /^(Ambulance|Zorgambulance|B-ambulance|MC-Ambulance|Medium Care)/i, typeIds: ['16'], missing: /^(Ambulance|Zorgambulance|Medium Care)/i },
    // GGB (Grootschalige Geneeskundige Bijstand, ambulance extension): sent when a mission has more than GGB_MIN_PATIENTS - 1 patients,
    // it builds the overview of what each patient needs. Not in any mission's requirements, so see neededVehicles (patients).
    ggb: { label: 'GGB', caption: /\bGGB\b|Geneeskundige\s*Bijstand/i, missing: /Grootschalige\s*Geneeskundige|\bGGB\b/i, extension: true },
    battalion_chief_vehicles: {
      label: 'OvD-B',
      caption: /OVD/i,
      missing: /Offici(er|eren)\s*van\s*Dienst\s*-\s*Brandweer/i, // plural: "2 Officieren van Dienst - Brandweer"
    },
    heavy_rescue_vehicles: { label: 'HV', caption: /^HV$/i, missing: /Hulpverlening/i },
    // "Slangenwagen, watertankwagen of gelijkwaardige haakarmbak": SL and WT both count
    // Matched on type id too (10 = SL, 34 = WT): the caption in the vehicle list can differ
    water_tankers: {
      label: 'WT/SL',
      caption: /^(WT|SL|SW)\b|water\s*tank|slang/i,
      typeIds: ['10', '34'],
      missing: /Watertank|Slangenwagen/i,
    },
  };

  /** Does this vehicle row (available / dispatch-further list) belong to the category? */
  function rowMatchesCategory(key, row) {
    const cat = DISPATCH_CATEGORIES[key];
    const typeId = row.querySelector('.vehicle_checkbox')?.getAttribute('vehicle_type_id');
    return cat.caption.test(row.getAttribute('vehicle_type') || '') || (!!cat.typeIds && cat.typeIds.includes(typeId));
  }

  /**
   * Type caption ("TS 6/7", "WT") of a row in "Voertuigen zijn onderweg" / "ter plaatse".
   * Normal rows use <small class="vehicle_caption">, but rows of vehicles queued for this mission
   * (busy elsewhere, coming next) have a plain <small> — without this they were not counted at all.
   */
  function assignedRowCaption(row) {
    const small =
      row.querySelector('small.vehicle_caption') ||
      [...row.querySelectorAll('small')].find((s) => !s.classList.contains('visible-xs') && /\(/.test(s.textContent));
    return (small?.textContent || '').replace(/[()]/g, '').trim();
  }

  /** All dispatch categories an assigned vehicle row counts for (a TST-NB is TS and NB). */
  function assignedRowCategories(row) {
    const caption = assignedRowCaption(row);
    const typeId = row.querySelector('a[vehicle_type_id]')?.getAttribute('vehicle_type_id');
    return Object.keys(DISPATCH_CATEGORIES).filter(
      (k) => DISPATCH_CATEGORIES[k].caption.test(caption) || !!DISPATCH_CATEGORIES[k].typeIds?.includes(typeId)
    );
  }


  /** Requirement keys as the game names them → our category ("…brush…" = nature fire vehicle). */
  const canonicalRequirementKey = (key) => (/brush/i.test(key) ? 'brush_trucks' : key);

  /** Water/pump per vehicle id, read from its vehicle page (stable per vehicle, so cached for the session). */
  const vehicleCapacityCache = new Map();

  /** Row in "onderweg" of a vehicle queued for this mission: no drive timer, still busy at its current mission. */
  const isQueuedRow = (row) => !/registerVehicleTimer/.test(row.textContent) && !!row.querySelector('a[href*="next_mission="]');

  /** Parses a "Missende voertuigen: 1 Tankautospuit, 2 …" text into counts per category. */
  function parseMissingVehicles(rawText) {
    const text = String(rawText || '').replace(/\u00a0/g, ' ').replace(/^.*?:/, '');
    const missing = {};
    const unknown = [];
    // Split only on commas followed by a count: names can contain commas themselves
    // ("1 Slangenwagen, watertankwagen of gelijkwaardige haakarmbak")
    text.split(/,\s*(?=\d+\s)/).forEach((part) => {
      const m = part.trim().match(/^(\d+)\s+(.+)$/);
      if (!m) return;
      const [, count, name] = m;
      const key = Object.keys(DISPATCH_CATEGORIES).find((k) => DISPATCH_CATEGORIES[k].missing.test(name));
      if (key) missing[key] = (missing[key] || 0) + parseInt(count, 10);
      else unknown.push(`${count}× ${name.trim()}`);
    });
    return { missing, unknown };
  }
