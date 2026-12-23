  /* ------------------------------------------------------------------ */
  /* Expansion plan: police + ambulance (+ ME) next to the fire service   */
  /* ------------------------------------------------------------------ */

  /**
   * Why these: measured on einsaetze.json (Dec 2026) for a 44-post fire-only corps. Most fire missions also ask police and
   * ambulance, so those buildings unlock far more mission types than any fire extension on its own.
   * `target` = where the unlock curve flattens (police ≈5–10 bureaus, ambulance ≈10 posts, ME = 1 building).
   * Game building types (build menu): 5 police opkomstbureau, 3 ambulance standplaats, 11 police hoofdbureau (= ME / bereitschaftspolizei).
   *
   * Real VRU places (in build order). Ambulance: RAVU "Onze locaties" (ravu.nl, Dec 2026: 14 standplaatsen) and the
   * meldkamerspel forum call-sign overview "Roepnummeroverzicht Ambulance Utrecht (09)". Police: forum "Roepnummers basisteams
   * Politie Midden-Nederland" (2018 layout: 11 basisteams in the VRU + extra opkomstbureaus) and politie.nl (eenheidsbureau
   * Kroonstraat 25, Utrecht). `near` = own fire post code the place is next to (only used to see whether you already built there).
   */
  const EXPANSION_PLAN = [
    {
      key: 'police', typeId: 5, label: 'Politiebureau (opkomstbureau)', price: 100000, target: 5, stretch: 10,
      gain: '≈ +205.000 (+64 meldingtypes)',
      spots: [
        { name: 'Utrecht Noord', calls: 'MD 42.xx', addr: 'Kaap Hoorndreef (basisteam 42)', near: '48' },
        { name: 'Utrecht Zuid', calls: 'MD 44.xx', addr: 'Marco Pololaan (basisteam 44)', near: '46' },
        { name: 'Amersfoort', calls: 'MD 31.xx', addr: 'Asch van Wijckstraat (basisteam 31)', near: '01' },
        { name: 'Zeist', calls: 'MD 33.xx', addr: 'Utrechtseweg (basisteam 33)', near: '66' },
        { name: 'Nieuwegein', calls: 'MD 53.xx', addr: 'Schakelstede (basisteam 53)', near: '27' },
        { name: 'Utrecht West / De Meern', calls: 'MD 41.xx', addr: 'Burg. Middelweerdplaats (basisteam 41)', near: '43' },
        { name: 'Maarssen', calls: 'MD 51.xx', addr: 'Bisonspoor (basisteam 51)', near: '39' },
        { name: 'Woerden', calls: 'MD 52.xx', addr: 'Houttuinlaan (basisteam 52)', near: '62' },
        { name: 'Veenendaal', calls: 'MD 34.xx', addr: 'Boompjesgoed (basisteam 34)', near: '55' },
        { name: 'Baarn', calls: 'MD 32.xx', addr: 'Eemnesserweg (basisteam 32)', near: '03' },
        { name: 'Doorn', calls: 'MD 34.xx', addr: 'Dorpsstraat (2e bureau basisteam 34)', near: '52' },
        { name: 'Mijdrecht', calls: 'MD 51.xx', addr: 'Bozenhoven (2e bureau basisteam 51)', near: '13' },
        { name: 'IJsselstein', calls: 'MD 52.xx', addr: 'Overtoom (2e bureau basisteam 52)', near: '20' },
        { name: 'Houten', calls: 'MD 53.xx', addr: 'De Brug (2e bureau basisteam 53)', near: '18' },
      ],
    },
    {
      key: 'ambulance', typeId: 3, label: 'Ambulance standplaats', price: 200000, target: 10, stretch: 14,
      gain: '≈ +600.000 met politie erbij (+169 meldingtypes)',
      spots: [
        { name: 'Utrecht Diakonessenhuis', calls: '09-111, 114, 115, 119, 120 (+ Sololance 09-340/342/344–347)', addr: 'Burg. Fockema Andreaelaan 90', near: '46' },
        { name: 'Utrecht Vader Rijndreef', calls: '09-124, 125, 126 (+ Sololance 09-345/346/347)', addr: 'Vader Rijndreef 1', near: '49' },
        { name: 'Nieuwegein', calls: '09-116, 117, 118, 129', addr: 'Koekoekslaan 3', near: '27' },
        { name: 'Zeist', calls: '09-138, 148', addr: 'Jagersingel', near: '66' },
        { name: 'Amersfoort West (Isselt)', calls: '09-134, 135, 136, 137', addr: 'Nijverheidsweg-Noord 121', near: '01' },
        { name: 'Amersfoort Oost', calls: '09-142, 143, 144, 147', addr: 'Terminalweg 43', near: '01' },
        { name: 'Maarssen', calls: '09-127, 128', addr: 'Floraweg 17', near: '39' },
        { name: 'Woerden', calls: '09-130, 131', addr: 'Polanerbaan 2', near: '62' },
        { name: 'Houten', calls: '09-1xx (nieuw sinds 2024, nog niet in forumlijst)', addr: 'De Brug 2B', near: '18' },
        { name: 'Doorn', calls: '09-140, 141 (+ Sololance 09-343)', addr: 'Korte Molenweg 1', near: '52' },
        { name: 'Amersfoort Noord', calls: '09-101, 102, 104, 107, 108, 109 (+ Sololance 09-341)', addr: 'Het Hofslot 1A', near: '02' },
        { name: 'Veenendaal', calls: '09-133, 145, 146', addr: 'Cuneraweg 354 (Rhenen)', near: '55' },
        { name: 'Vinkeveen', calls: '09-121, 122', addr: 'Herenweg 105', near: '15' },
        { name: 'Schoonrewoerd', calls: '09-1xx (nieuw sinds 2019, nog niet in forumlijst)', addr: 'Dorpsstraat 77', near: '71' },
      ],
    },
    {
      key: 'me', typeId: 11, label: 'Politie Hoofdbureau (ME)', price: 400000, target: 1,
      gain: '≈ +385.000 (+40 meldingtypes; een eis in ruim 1.600 brandmeldingstypes)',
      // Extra head offices only on demand (open missions waiting for an OvD-P, see openOvdpWaiting): the big district bureaus
      // of politie.nl's location list (1 Oct 2019: Districtsbureau Amersfoort C1, Maarssen E1) and the largest base-team bureaus
      spots: [
        { name: 'Utrecht Centrum', calls: 'MD 43.xx (basisteam) · ME-eenheden', addr: 'Kroonstraat 25 (eenheidsbureau Midden-Nederland)', near: '46' },
        { name: 'Amersfoort', calls: 'districtsbureau C1 · MD 31.xx', addr: 'Van Asch van Wijckstraat 45, Amersfoort', near: '01' },
        { name: 'Maarssen', calls: 'districtsbureau E1 · MD 51.xx', addr: 'Bisonspoor 333, Maarssen', near: '39' },
        { name: 'Zeist', calls: 'basisteambureau C3 · MD 33.xx', addr: 'Utrechtseweg 141, Zeist', near: '66' },
        { name: 'Nieuwegein', calls: 'basisteambureau E3 · MD 53.xx', addr: 'Schakelstede 75, Nieuwegein', near: '27' },
      ],
    },
  ];

  /**
   * What missions actually ask for from police/ambulance: requirement keys counted over einsaetze.json (Dec 2026, number of
   * mission types per key; static snapshot). `n` = mission types, `max` = largest amount a single mission asks.
   */
  const EXPANSION_DEMAND = [
    { key: 'police_cars', label: 'Politieauto\'s', n: 2685, max: 100, from: 'politie' },
    { key: 'ovdp', label: 'OvD-P', n: 1966, max: 6, from: 'politie' },
    { key: 'police_helicopters', label: 'Politiehelikopter', n: 1361, max: 2, from: 'politie (helikopter)' },
    { key: 'mass_casualty', label: 'GGB/ambulance-uitbreiding (veel slachtoffers)', n: 1097, max: 2, from: 'ambulance' },
    { key: 'hondengeleider', label: 'Hondengeleider', n: 121, max: 8, from: 'politie' },
    { key: 'bike_police', label: 'Fietsagent', n: 99, max: 4, from: 'politie' },
    { key: 'detention_unit', label: 'Arrestantenbus', n: 52, max: 3, from: 'politie' },
    { key: 'traffic_unit', label: 'Verkeerseenheid', n: 55, max: 2, from: 'politie' },
    { key: 'police_horse', label: 'Politiepaard', n: 42, max: 24, from: 'politie' },
    { key: 'ambulances', label: 'Ambulances (expliciet)', n: 25, max: 4, from: 'ambulance' },
  ];

  /**
   * Per plan item: how many you own, how many are missing and the next real places to build. A building you own counts for the
   * nearest place (≤ 3 km from its `near` post) once, so two places in one town are not both "covered" by one building. Pure.
   */
  // Open missions that still wait for an OvD-P (set from the mission list before the plan is built). Every head office holds
  // only 2 (base place + "2e OvD-P" extension) and cannot be levelled up, so more OvD-P means more head offices.
  let openOvdpWaiting = 0;
  const setOvdpWaiting = (missions) => {
    openOvdpWaiting = missions.filter((m) => m.state !== 'green' && (m.missing?.missing?.ovdp || 0) > 0).length;
    return openOvdpWaiting;
  };
  const OVDP_WAITING_PER_BUREAU = 3; // 3+ waiting: a 2nd head office, 6+: a 3rd
  function expansionStatus(stations, buildings) {
    return EXPANSION_PLAN.map((base) => {
      const item = base.key === 'me' ? { ...base, target: 1 + Math.min(base.spots.length - 1, Math.floor(openOvdpWaiting / OVDP_WAITING_PER_BUREAU)) } : base;
      const own = buildings.filter((b) => b.building_type === item.typeId);
      const free = [...own];
      const open = item.spots.filter((spot) => {
        const post = stations.find((s) => stationCodeFromName(s.caption) === spot.near);
        if (!post) return true;
        const hit = free.map((b) => ({ b, km: distanceKm(b, post) })).filter((x) => x.km <= 3).sort((a, b) => a.km - b.km)[0];
        if (!hit) return true;
        free.splice(free.indexOf(hit.b), 1);
        return false;
      });
      const missing = Math.max(0, item.target - own.length);
      const stretch = item.stretch ? Math.max(0, item.stretch - Math.max(own.length, item.target)) : 0;
      return { ...item, have: own.length, missing, stretch, openSpots: open, spots: open.slice(0, missing + stretch), allSpots: open.length, cost: missing * item.price };
    });
  }

  /** "🚔🚑 Uitbreiding": the next buildings to place, what they cost and what they unlock. Only open items are shown. */
  /**
   * Build form (same place as the fire station picker): for police / ambulance / ME show a picker with the real VRU places
   * (address + call signs), advice for the next one, and fill in the name. The map pin itself still has to be moved by hand.
   * `status` = expansionStatus(...); returns the box (toggled by the building type) so the caller can hide the fire picker.
   */
  function addExpansionPicker(form, status, onToggle) {
    const nameInput = form.querySelector('#building_name');
    const typeSelect = form.querySelector('#building_building_type');
    if (!nameInput || !typeSelect) return null;
    const box = document.createElement('div');
    box.className = 'form-group';
    box.style.cssText = 'background:#fff3cd;padding:6px 8px;border-radius:4px;display:none;color:#5c4400';
    box.innerHTML = '<label style="margin-bottom:4px;color:#5c4400"></label><select class="form-control input-sm"></select><small style="display:block;margin-top:3px"></small><small class="mks-adv" style="display:block;margin-top:3px"></small>';
    nameInput.closest('.form-group, div')?.before(box);
    const label = box.querySelector('label');
    const select = box.querySelector('select');
    const hint = box.querySelector('small');
    const adv = box.querySelector('.mks-adv');
    let item = null;
    let autoName = '';
    const apply = (idx) => {
      const spot = item?.openSpots[idx];
      select.value = String(idx);
      if (!spot) return;
      if (!nameInput.value || nameInput.value === autoName) {
        autoName = expansionBuildingName(item.key, spot);
        nameInput.value = autoName;
        nameInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
      hint.textContent = `📍 ${spot.addr.replace(/\s*\(.*\)/, '')} · roepnummers ${spot.calls || 'onbekend'} · zet de pin op de kaart op dit adres`;
    };
    const refresh = () => {
      const key = EXPANSION_TYPES[typeSelect.value];
      item = key ? status.find((x) => x.key === key) : null;
      box.style.display = item ? '' : 'none';
      onToggle(!!item);
      if (!item) return;
      label.textContent = `VRU-plek ${item.key === 'police' ? 'politie' : item.key === 'me' ? 'ME' : 'ambulance'} (${item.openSpots.length} nog open)`;
      select.innerHTML = `<option value="">— kies een plek —</option>${item.openSpots
        .map((sp, i) => `<option value="${i}">${escapeHtml(sp.name)} · ${escapeHtml(sp.addr)}</option>`)
        .join('')}`;
      hint.textContent = '';
      adv.innerHTML = item.openSpots[0] ? `⭐ Advies: <b>${escapeHtml(item.openSpots[0].name)}</b> (${escapeHtml(item.openSpots[0].calls || '')}) <a href="#" style="color:#7a3e00;font-weight:bold">kiezen</a>` : '';
      adv.querySelector('a')?.addEventListener('click', (e) => {
        e.preventDefault();
        apply(0);
      });
      const pre = storage.get('preselect_expansion');
      if (pre && pre.typeId === item.typeId) {
        storage.set('preselect_expansion', null);
        const idx = item.openSpots.findIndex((sp) => sp.name === pre.name);
        apply(idx >= 0 ? idx : 0);
      }
    };
    select.addEventListener('change', () => apply(select.value === '' ? -1 : Number(select.value)));
    // Buildings with one fixed real place (hospital, academies): pick the type, name and a pin hint
    const preSingle = storage.get('preselect_expansion');
    let single = preSingle && !typeSelect.value ? SINGLE_SPOT_BUILDS()[preSingle.typeId] : null;
    const pickedHospital = single && HOSPITAL_SPOTS.find((h) => h.name === preSingle.name);
    if (pickedHospital) single = { ...single, spot: pickedHospital, buildingName: pickedHospital.name };
    if (single) {
      storage.set('preselect_expansion', null);
      typeSelect.value = String(preSingle.typeId);
      typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
      if (!nameInput.value) nameInput.value = single.buildingName;
      nameInput.dispatchEvent(new Event('change', { bubbles: true }));
      const note = document.createElement('div');
      note.className = 'form-group';
      note.style.cssText = 'background:#fff3cd;padding:6px 8px;border-radius:4px;color:#5c4400';
      note.innerHTML = `${single.icon} <b>${escapeHtml(single.spot.name)}</b>: zet de pin op ${escapeHtml(single.spot.addr)}. ${escapeHtml(single.note)}`;
      nameInput.closest('.form-group, div')?.before(note);
    }
    typeSelect.addEventListener('change', refresh);
    const pre = storage.get('preselect_expansion');
    if (pre && !typeSelect.value) {
      typeSelect.value = String(pre.typeId);
      typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
    refresh();
    return box;
  }

  const HOSPITAL_PRICE = 200000; // build menu, Dec 2026
  const HOSPITAL_SPOT = { name: 'UMC Utrecht', addr: 'Heidelberglaan 100, Utrecht' };
  /** Real hospitals with an SEH in the VRU, in build order (key = word that identifies an owned one by its name). */
  const HOSPITAL_SPOTS = [
    { key: 'umc', ...HOSPITAL_SPOT },
    { key: 'diakonessen', name: 'Diakonessenhuis Utrecht', addr: 'Bosboomstraat 1, Utrecht' },
    { key: 'antonius', name: 'St. Antonius Ziekenhuis Nieuwegein', addr: 'Koekoekslaan 1, Nieuwegein' },
    { key: 'meander', name: 'Meander Medisch Centrum Amersfoort', addr: 'Maatweg 3, Amersfoort' },
  ];
  const HOSPITAL_EXTRA_MAX = 3;
  /**
   * Level-up steps for your own hospitals (more beds). `info` = { buildingId: { options: [{ level, cost }], load: { patients, max } } }
   * as read from each hospital's expand and detail page. Takes the next single level (cheap, repeat when needed); a full emergency department (patients >= max) makes the step much more valuable. Pure.
   */
  function hospitalLevelSteps(buildings, info) {
    return buildings
      .filter((b) => b.building_type === BUILDING.HOSPITAL)
      .map((b) => {
        const { options = [], load } = info[b.id] || {};
        const gains = options.map((o) => ({ ...o, gain: o.level - (b.level || 0) })).filter((o) => o.gain > 0 && o.cost > 0);
        const best = gains.sort((x, y) => x.gain - y.gain)[0]; // one level at a time: small, quick upgrade whenever the SEH is full
        if (!best) return null;
        const full = load && load.patients >= load.max;
        if (load?.max && load.patients / load.max < 0.7) return null; // plenty of room: no extra beds needed yet
        const fill = load?.max ? Math.min(1, load.patients / load.max) : 0.5;
        return {
          tier: 2, kind: 'level', key: 'hospital', icon: '🏥', title: b.caption.trim(), b, cost: best.cost,
          value: 10 + Math.round(40 * fill) + (full ? 20 : 0),
          action: `level ${b.level || 0} → ${best.level} (${best.gain} level${best.gain > 1 ? 's' : ''} meer bedden): ${formatCredits(best.cost)}`,
          why: `${load ? `${load.patients} van ${load.max} bedden bezet${full ? ' — de SEH is vol, ambulances moeten verder rijden' : ''}` : 'bezetting onbekend'} · ${formatCredits(Math.round(best.cost / best.gain))} per level`,
          url: `/buildings/${b.id}/expand`,
        };
      })
      .filter(Boolean);
  }
  /** Real hospitals you do not own yet (an owned one with an unknown name uses up the first free place). Pure. */
  function missingHospitals(buildings) {
    const owned = buildings.filter((b) => b.building_type === BUILDING.HOSPITAL);
    const rest = HOSPITAL_SPOTS.filter((h) => !owned.some((b) => String(b.caption || '').toLowerCase().includes(h.key)));
    const unknown = owned.filter((b) => !HOSPITAL_SPOTS.some((h) => String(b.caption || '').toLowerCase().includes(h.key))).length;
    return rest.slice(unknown);
  }
  /** typeId -> how the build form helps with buildings that have one fixed real place. */
  const SINGLE_SPOT_BUILDS = () => ({
    [BUILDING.HOSPITAL]: { icon: '🏥', spot: HOSPITAL_SPOT, buildingName: HOSPITAL_SPOT.name, note: 'Een eigen ziekenhuis scheelt je ambulances elke rit tientallen kilometers.' },
    ...Object.fromEntries(
      ACADEMY_BUILDS.map((a) => [a.typeId, { icon: a.icon, spot: a.spot, buildingName: a.buildingName, note: 'Hier leid je de politie- of ambulance-opleidingen zelf op, zonder wachtrij van het team.' }]),
    ),
  });
  const EXPANSION_CAR_PRICE = 5000; // DA Noodhulp / Ambulance (read from the shop, Dec 2026)

  /**
   * Ordered to-do list for police + ambulance (pure). Order = value per credit:
   *   1. free parking slot: buy a car (5.000)   2. full building: level up + car (15.000)   3. new bureaus / posts   4. ME
   * Each step carries a running total so the list can show where the budget ends.
   */
  function expansionSteps(status, buildings, vehicles, balance, waiting = {}) {
    const steps = [];
    // Value per step (same scale as the fire plan): waiting patients / police missions you cannot serve weigh most
    const ambOwned = vehicles.filter((v) => buildings.some((b) => b.id === v.building_id && EXPANSION_TYPES[b.building_type] === 'ambulance')).length;
    const ambDeficit = Math.max(0, (waiting.patients || 0) - ambOwned);
    const valueOf = (key, kind) => {
      if (key === 'ambulance') return 8 + Math.min(42, ambDeficit * 3);
      if (key === 'police') return 6 + Math.min(34, (waiting.noodhulp || 0) * 4);
      return kind === 'build' ? 8 : 2;
    };
    buildings
      .filter((b) => EXPANSION_TYPES[b.building_type] && EXPANSION_NAME_RE.test(b.caption || ''))
      .forEach((b) => {
        const key = EXPANSION_TYPES[b.building_type];
        if (key === 'me') return;
        const count = vehicles.filter((v) => v.building_id === b.id).length;
        const slots = (b.level || 0) + 1;
        const levelCost = levelStepPrice(b.level || 0);
        const icon = key === 'police' ? '🚔' : '🚑';
        const what = key === 'police' ? 'DA Noodhulp' : 'Ambulance';
        // A car needs a crew of 2 on top of the crews of the cars already there (unknown count = no gate)
        const crewShort = Number.isFinite(b.personal_count) && b.personal_count < (count + 1) * 2;
        if (count < slots) steps.push({ tier: 1, kind: 'car', crewShort, value: valueOf(key, 'car') * (crewShort ? 0.5 : 1), b, key, cost: EXPANSION_CAR_PRICE, icon, title: b.caption, action: `${count + 1}e ${what} kopen`, why: `plek vrij (${count}/${slots})${crewShort ? ` · ⚠️ personeel ${b.personal_count}, nodig ${(count + 1) * 2}: eerst werven` : ''}`, url: `/buildings/${b.id}/vehicles/new` });
        else if (levelCost)
          steps.push({ tier: 2, kind: 'level', crewShort, value: valueOf(key, 'level') * (crewShort ? 0.5 : 1), b, key, cost: levelCost + EXPANSION_CAR_PRICE, icon, title: b.caption, action: `van level ${b.level || 0} naar level ${(b.level || 0) + 1} + ${what}`, why: `plekken vol (${count}/${slots}): ${formatCredits(levelCost)} level + ${formatCredits(EXPANSION_CAR_PRICE)} auto${crewShort ? ` · ⚠️ personeel ${b.personal_count}, nodig ${(count + 1) * 2}: eerst werven` : ''}`, url: `/buildings/${b.id}/expand` });
      });
    // Beyond the target the plan keeps going up to `stretch` (police 10, ambulance 14) at half value: still on offer in the build menu
    status
      .filter((s) => s.missing > 0 || s.stretch > 0)
      .forEach((s) =>
        s.spots.slice(0, s.missing + s.stretch).forEach((sp, idx) => {
          const extra = idx >= s.missing;
          steps.push({ tier: s.key === 'me' ? 4 : 3, kind: 'build', value: s.key === 'me' && !extra && openOvdpWaiting > 0 ? 40 + 6 * Math.min(openOvdpWaiting, 10) : valueOf(s.key, 'build') * (extra ? 0.5 : 1), shortage: s.key === 'me' && !extra && openOvdpWaiting > 0, key: s.key, cost: s.price + EXPANSION_CAR_PRICE, icon: s.key === 'ambulance' ? '🚑' : '🚔', title: expansionBuildingName(s.key, sp), action: `bouwen (${formatCredits(s.price)}) + eerste auto`, why: `${s.key === 'me' && openOvdpWaiting > 0 ? `extra hoofdbureau voor OvD-P: ${openOvdpWaiting} open meldingen wachten erop, elk hoofdbureau heeft 2 plekken (+40.000 voor de 2e), OvD-P 10.000 per stuk · ` : ''}${extra ? '➕ extra bureau/post boven je doel: meer dekking, nog niet nodig · ' : ''}${sp.addr.replace(/\s*\(.*\)/, '')} · ${sp.calls || ''}`, typeId: s.typeId, spot: sp });
        }),
      );
    // Every patient needs a hospital bed: too few hospitals means ambulances queue at the one you have or drive 35-50 km
    const hospitals = buildings.filter((b) => b.building_type === BUILDING.HOSPITAL).length;
    const posts = buildings.filter((b) => b.building_type === BUILDING.AMBULANCE_STATION || b.building_type === BUILDING.AMBULANCE_POST).length;
    missingHospitals(buildings)
      .slice(0, hospitals ? HOSPITAL_EXTRA_MAX : 1)
      .forEach((spot, i) => {
        steps.push({
          tier: 3, kind: 'build', key: 'hospital', value: (hospitals ? 8 + Math.min(30, posts * 2) : 10 + Math.min(50, (waiting.patients || 0) * 3)) - i, cost: HOSPITAL_PRICE, icon: '🏥',
          title: `Ziekenhuis ${spot.name}`, action: `bouwen (${formatCredits(HOSPITAL_PRICE)})`,
          why: hospitals
            ? `meer patiëntopslag: je hebt ${hospitals} ${hospitals > 1 ? 'ziekenhuizen' : 'ziekenhuis'} voor ${posts} ambulanceposten · ${spot.addr}`
            : 'geen eigen ziekenhuis: patiënten rijden nu 35-50 km naar het AMC; dit maakt elke ambulance veel sneller weer vrij',
          typeId: 2, spot,
        });
      });
    steps.push(...policeAmbulanceSpecials(buildings, vehicles).steps);
    steps.push(...academySteps(buildings));
    const order = (a, b) => a.tier - b.tier || Number(!!a.crewShort) - Number(!!b.crewShort) || (a.key === b.key ? 0 : a.key === 'police' ? -1 : 1) || a.cost - b.cost;
    steps.sort(order);
    let sum = 0;
    return steps.map((st, i) => {
      sum += st.cost;
      return { ...st, n: i + 1, total: sum, fits: balance == null || sum <= balance };
    });
  }

  const TIER_TITLES = {
    0: ['0️⃣ EERST: PERSONEEL OPLEIDEN', 'voertuigen met een opleiding hebben anders niemand die ze kan rijden'],
    1: ['1️⃣ GOEDKOOPST: ENKEL EEN AUTO KOPEN', 'plek is al vrij, 5.000 per extra eenheid'],
    2: ['2️⃣ GEBOUW UITBOUWEN + AUTO', 'eerst level omhoog (10.000+), dan de auto erbij'],
    3: ['3️⃣ NIEUWE BUREAUS EN STANDPLAATSEN', 'meer dekking in de regio'],
    4: ['4️⃣ HOOFDBUREAU (ME)', 'groot, pas als de rest staat'],
    5: ['5️⃣ SPECIALS: UITBREIDING + OPLEIDING', 'eerst de uitbreiding op het gebouw, dan het voertuig; opleiding en personeel zelf regelen'],
  };

  function renderExpansion(stations, buildings, balance, vehicles = [], waiting = {}) {
    const wrap = document.createElement('div');
    const status = expansionStatus(stations, buildings);
    status.filter((s) => s.missing === 0).forEach((s) => recordAchievements([`expansion_${s.key}`]));
    const steps = expansionSteps(status, buildings, vehicles, balance, waiting);
    const forceAll = document.createElement('a');
    forceAll.href = '#';
    forceAll.className = 'btn btn-xs btn-warning';
    forceAll.style.marginBottom = '8px';
    forceAll.textContent = '🔁 Alle politie- en ambulancevoertuigen nu hernoemen';
    forceAll.addEventListener('click', async (e) => {
      e.preventDefault();
      forceAll.textContent = 'Bezig…';
      const n = await forceRenameExpansion().catch(() => -1);
      forceAll.textContent = n < 0 ? 'Mislukt, probeer opnieuw' : `${n} hernoemd`;
    });
    wrap.append(forceAll);
    if (!steps.length) {
      wrap.insertAdjacentHTML('beforeend', '<div><small class="text-muted">Politie, ambulance en ME staan op het streefaantal. Volgende stap: brandweer-extra (drone, rietkap, blusrobot): die leveren nu pas echt op.</small></div>');
      return wrap;
    }
    const first = steps.find((st) => !st.fits);
    const afford = steps.filter((st) => st.fits).length;
    wrap.insertAdjacentHTML('beforeend', `<div style="margin-bottom:8px"><b style="font-size:15px">Volgorde: goedkoop en veel opbrengst eerst</b><br><small class="text-muted">Politieauto's worden in 2685 meldingtypes gevraagd en je hebt er nu per bureau maar 1. ${
      balance != null ? `Budget ${formatCredits(balance)}: ${afford} van ${steps.length} stappen passen er nu in.` : ''
    }</small></div>`);
    let lastTier = 0;
    steps.forEach((st) => {
      if (st.tier !== lastTier) {
        lastTier = st.tier;
        const [t, sub] = TIER_TITLES[st.tier];
        const h = document.createElement('div');
        h.style.cssText = 'margin:12px 0 4px;padding:4px 6px;background:rgba(255,255,255,.08);border-left:4px solid #f0ad4e';
        h.innerHTML = `<b style="font-size:14px">${t}</b> <small class="text-muted">${sub}</small>`;
        wrap.append(h);
      }
      const row = document.createElement('div');
      row.dataset.mksStep = st.fits && (!first || st.n < first.n) ? 'now' : 'later';
      row.style.cssText = `display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;padding:4px 6px;${st.fits ? 'border:1px solid #5cb85c;' : 'opacity:.8;border:1px solid #666;'}`;
      row.innerHTML = `<span><span style="font-size:20px;font-weight:bold">${st.n}.</span> <b style="font-size:17px">${st.icon} ${escapeHtml(st.title)}</b><br><span style="font-size:14px"><b>${escapeHtml(st.action)}</b> · ${formatCredits(st.cost)}</span><br><small class="text-muted">${escapeHtml(st.why)} · totaal t/m deze stap ${formatCredits(st.total)} ${st.fits ? '✅ past in budget' : '⏳ nog niet genoeg'}</small></span>`;
      const a = document.createElement('a');
      a.href = '#';
      a.className = `btn ${st.fits ? 'btn-success' : 'btn-default'}`;
      a.style.whiteSpace = 'nowrap';
      a.textContent = st.kind === 'car' ? 'Auto kopen' : st.kind === 'level' ? 'Uitbouwen' : st.kind === 'special' ? 'Gebouw' : 'Bouwen';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        if (st.kind === 'build') {
          storage.set('preselect_expansion', { typeId: st.typeId, name: st.spot.name });
          const menu = document.querySelector('a#build_new_building');
          if (menu) menu.click();
          else openLightbox('/buildings/new');
        } else openLightbox(st.url);
      });
      row.append(a);
      wrap.append(row);
    });
    const blocked = policeAmbulanceSpecials(buildings, vehicles).blocked;
    if (blocked.length) {
      const bl = document.createElement('div');
      bl.style.margin = '6px 0';
      bl.innerHTML = `<small class="text-muted">⏳ Nog niet mogelijk: ${blocked.map((x) => `${escapeHtml(x.item.label)} (${escapeHtml(x.reason)})`).join(' · ')}.</small>`;
      wrap.append(bl);
    }
    const dem = document.createElement('div');
    dem.style.cssText = 'margin:6px 0';
    dem.innerHTML = `<small class="text-muted">Wat meldingen vragen (aantal meldingtypes): ${EXPANSION_DEMAND.map((d) => `${escapeHtml(d.label)} ${d.n}×`).join(' · ')}.</small>`;
    wrap.append(dem);
    const more = document.createElement('details');
    more.innerHTML = '<summary style="cursor:pointer"><small>Kosten per voertuig en uitbreiding</small></summary>';
    more.append(renderExpansionCosts());
    wrap.append(more);
    const foot = document.createElement('small');
    foot.className = 'text-muted';
    foot.textContent =
      'Regionaal: MICU 09-301/302, OvD-G 09-380/381, MMT 09-901 (UMC), motor 09-331…337, helikopter Zulu 80.1x. Plaatsen volgens RAVU (14 standplaatsen) en het forum-overzicht van de politie-basisteams (2018, kan wat verouderd zijn).';
    wrap.append(foot);
    return wrap;
  }
