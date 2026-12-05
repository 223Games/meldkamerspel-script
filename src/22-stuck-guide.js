
  /* ------------------------------------------------------------------ */
  /* Step-by-step diagnosis when missions stay open                     */
  /* ------------------------------------------------------------------ */

  /**
   * Step-by-step diagnosis for "missions stay open". Pure.
   * `waiting` = { patients: missions still needing an ambulance, noodhulp: missions missing a police unit, missing: { 'Tankautospuit': n } }.
   * Returns ordered steps { id, ok, title, detail, fixes? } where fixes = [{ label, url }] (GET links on the game).
   */
  function stuckGuide(buildings, vehicles, waiting = {}) {
    const steps = [];
    const posts = buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type));
    const off = posts.filter((b) => b.enabled === false);
    steps.push({
      id: 'enabled',
      ok: !off.length,
      title: 'Staan alle posten aan?',
      detail: off.length ? `${off.map((b) => b.caption.trim()).join(', ')} staat UIT ("Niet beschikbaar"): voertuigen daar worden niet gealarmeerd en hun personeel telt niet mee.` : 'Alle posten staan aan.',
      fixes: off.map((b) => ({ label: `${b.caption.trim()} inschakelen`, url: `/buildings/${b.id}/active` })),
    });
    const short = staffingStatus(buildings, vehicles).filter((r) => r.short);
    steps.push({
      id: 'staff',
      ok: !short.length,
      title: 'Heeft elke post personeel voor zijn voertuigen?',
      detail: short.length ? `${short.map((r) => `${r.b.caption.trim()} (${r.have}/${r.cars})`).join(', ')}: zie ⚠️ Personeelstekorten voor werven.` : 'Genoeg personeel voor alle voertuigen.',
    });
    const amb = vehicles.filter((v) => buildings.some((b) => b.id === v.building_id && ['ambulance'].includes(EXPANSION_TYPES[b.building_type])));
    const free = amb.filter((v) => v.fms_real === FMS.AT_STATION || v.fms_real === FMS.FREE_ON_RADIO).length;
    const patients = waiting.patients || 0;
    const ambBuildings = buildings.filter((b) => EXPANSION_TYPES[b.building_type] === 'ambulance');
    const ups = expansionUpgradeSteps(buildings, vehicles).filter((u) => EXPANSION_TYPES[u.b.building_type] === 'ambulance');
    steps.push({
      id: 'ambulances',
      ok: patients === 0 || amb.length >= patients,
      title: 'Zijn er genoeg ambulances voor de wachtende patiënten?',
      detail: `${patients} patiënt${patients === 1 ? '' : 'en'} wacht op een ambulance; je hebt ${amb.length} ambulance${amb.length === 1 ? '' : 's'} (${free} vrij) op ${ambBuildings.length} post${ambBuildings.length === 1 ? '' : 'en'}.${
        patients > amb.length ? ` Tekort: ${patients - amb.length}. Elke ambulance kost ${formatCredits(EXPANSION_CAR_PRICE)}; ${ups.length ? `een vol gebouw uitbouwen kan vanaf ${formatCredits(Math.min(...ups.map((u) => u.cost)))}` : 'bouw een extra ambulancepost'}.` : ''
      }`,
      fixes: [...ups.map((u) => ({ label: `${u.b.caption.trim()} uitbouwen`, url: `/buildings/${u.b.id}/expand` })), ...ambBuildings.filter((b) => !ups.some((u) => u.b.id === b.id)).map((b) => ({ label: `Ambulance kopen bij ${b.caption.trim()}`, url: `/buildings/${b.id}/vehicles/new` }))],
    });
    const pol = vehicles.filter((v) => buildings.some((b) => b.id === v.building_id && EXPANSION_TYPES[b.building_type] === 'police')).length;
    steps.push({
      id: 'police',
      ok: !(waiting.noodhulp > 0),
      title: 'Zijn er genoeg politie-eenheden?',
      detail: waiting.noodhulp > 0 ? `${waiting.noodhulp} melding${waiting.noodhulp === 1 ? '' : 'en'} mist een Noodhulpeenheid; je hebt ${pol} politieauto's. Meer auto's of bureaus loont (zie 🧭 Ontwikkelplan).` : `Geen meldingen die op politie wachten (${pol} auto's).`,
    });
    const missing = Object.entries(waiting.missing || {}).sort((x, y) => y[1] - x[1]);
    steps.push({
      id: 'fire',
      ok: !missing.length,
      title: 'Welke brandweervoertuigen ontbreken het vaakst?',
      detail: missing.length ? missing.slice(0, 6).map(([n, c]) => `${c}× ${n}`).join(', ') + '. Dit zijn de voertuigen die je het eerst moet bijkopen of terughalen.' : 'Geen ontbrekende brandweervoertuigen.',
    });
    const hospitals = buildings.filter((b) => b.building_type === BUILDING.HOSPITAL).length;
    steps.push({
      id: 'hospital',
      ok: hospitals >= 2,
      title: 'Zijn er genoeg ziekenhuizen voor het vervoer?',
      detail: hospitals ? `${hospitals} eigen ziekenhuis${hospitals === 1 ? '' : 'zen'}. Meer ziekenhuizen dichtbij houden ambulances korter bezet.` : 'Je hebt geen eigen ziekenhuis: elke patiënt gaat naar een teamziekenhuis, nu zo ver als 40+ km. Ambulances zijn daardoor lang bezet. Een eigen ziekenhuis in de buurt van Utrecht is de grootste winst voor je ambulances.',
      fixes: hospitals ? [] : [{ label: 'Ziekenhuis bouwen', url: '/buildings/new' }],
    });
    return steps;
  }
