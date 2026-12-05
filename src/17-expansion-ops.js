  /* ------------------------------------------------------------------ */
  /* Police / ambulance buildings: naming, auto-rename, auto-hire, costs  */
  /* ------------------------------------------------------------------ */

  /** Building name: "POL 42 Utrecht Noord", "AWB 09-111 Utrecht Diakonessenhuis", "POL ME Utrecht Centrum". */
  function expansionBuildingName(key, spot) {
    if (key === 'me') return `POL ME ${spot.name}`;
    if (key === 'police') {
      const nr = (spot.calls || '').match(/MD (\d+)/)?.[1];
      return nr ? `POL ${nr} ${spot.name}` : `POL ${spot.name}`;
    }
    const first = callNumbers(spot)[0];
    return first ? `AWB ${first} ${spot.name}` : `AWB ${spot.name}`;
  }

  /** Real ambulance call numbers of a place ("09-111, 114, 115 (+ Sololance …)" -> ['09-111','09-114','09-115']). */
  function callNumbers(spot) {
    const list = (spot.calls || '').split('(')[0];
    return [...list.matchAll(/(?:09-)?(\d{3})/g)].map((m) => `09-${m[1]}`);
  }

  const EXPANSION_NAME_RE = /^(POL|AWB) /;

  /**
   * What to do for police/ambulance buildings (pure): rename vehicles that still carry the game's default name to
   * "POL 42-01 DA Noodhulp" / "AWB 09-114 <type>", and start hiring where nobody is recruiting and crew is short.
   * `done` = { hired: {buildingId: ts} } so a failed call is not repeated every few seconds.
   */
  function planExpansionOps(buildings, vehicles, now, done = {}, { force = false, onlyBuildingId = null } = {}) {
    const renames = [];
    const buildingRenames = [];
    const hires = [];
    buildings
      .filter((b) => EXPANSION_TYPES[b.building_type] && (!onlyBuildingId || b.id === onlyBuildingId))
      .forEach((b) => {
        const key = EXPANSION_TYPES[b.building_type];
        const spots = EXPANSION_PLAN.find((p) => p.key === key)?.spots || [];
        let caption = (b.caption || '').trim();
        if (!EXPANSION_NAME_RE.test(caption)) {
          // Built with the game's default name ("Ambulance standplaats Utrecht Diakonessenhuis"): give it the VRU name
          const spot = spots.find((sp) => caption.toLowerCase().endsWith(sp.name.toLowerCase()));
          if (!spot) return;
          caption = expansionBuildingName(key, spot);
          buildingRenames.push({ id: b.id, from: b.caption, to: caption });
        }
        const own = vehicles.filter((v) => v.building_id === b.id);
        const m = caption.match(/^(POL|AWB) (\S+)(?: (.*))?$/);
        if (!m) return;
        const [, prefix, code, rest] = m;
        const spot = spots.find((sp) => sp.name === (prefix === 'AWB' || code === 'ME' ? rest : m[3] || ''));
        if (force) {
          // Forced: rename every vehicle of this building from scratch, using the game's own type name as label
          const label = (v) => (v.vehicle_type_caption || (v.caption || '').replace(/^(POL|AWB) \S+ /, '')).trim() || 'Voertuig';
          const sorted = [...own].sort((x, y) => x.id - y.id);
          const pools = { amb: spot && prefix === 'AWB' ? callNumbers(spot) : [], rr: spot && prefix === 'AWB' ? soloNumbers(spot) : [] };
          let n = 0;
          sorted.forEach((v) => {
            let to;
            const solo = /^(RR|DM-RR)/.test(label(v));
            const pool = solo ? pools.rr : pools.amb;
            if (prefix === 'AWB' && pool.length) to = `AWB ${pool.shift()} ${label(v)}`;
            else {
              n += 1;
              to = `${prefix} ${code}-${String(n).padStart(2, '0')} ${label(v)}`;
            }
            if (to !== v.caption) renames.push({ id: v.id, from: v.caption, to });
          });
          return;
        }
        const used = new Set(own.map((v) => (v.caption || '').match(/^(?:POL|AWB) (\S+?)(?:-(\d\d))? /)?.[0]).filter(Boolean));
        const free = prefix === 'AWB' && spot ? callNumbers(spot).map((c) => `AWB ${c} `).filter((c) => !used.has(c)) : [];
        // Numbered POL vehicles ("POL 44-02 DA Noodhulp"): close gaps so the first one is -01 (an older version started at -02)
        const numbered = own
          .map((v) => ({ v, m: (v.caption || '').match(new RegExp(`^${prefix} ${code}-(\\d\\d) (.*)$`)) }))
          .filter((x) => x.m)
          .sort((x, y) => Number(x.m[1]) - Number(y.m[1]));
        let seq = 0;
        if (prefix === 'POL') {
          numbered.forEach((x) => {
            seq += 1;
            const to = `${prefix} ${code}-${String(seq).padStart(2, '0')} ${x.m[2]}`;
            if (to !== x.v.caption) renames.push({ id: x.v.id, from: x.v.caption, to });
          });
        }
        own
          .filter((v) => !EXPANSION_NAME_RE.test(v.caption || ''))
          .forEach((v) => {
            const label = (v.caption || '').trim() || 'Voertuig';
            let to;
            if (prefix === 'AWB' && free.length) to = `${free.shift()}${label}`;
            else {
              seq += 1;
              to = `${prefix} ${code}-${String(seq).padStart(2, '0')} ${label}`;
            }
            renames.push({ id: v.id, from: v.caption, to });
          });
        // keep recruiting while there are not enough people for the cars plus a spare pair
        const crew = own.length * 2 + 2;
        const last = done.hired?.[b.id] || 0;
        if (!b.hiring_phase && !b.hiring_automatic && (b.personal_count || 0) < crew && now - last > 6 * 3600e3) hires.push(b.id);
      });
    return { renames, buildingRenames, hires };
  }

  /** Rename now (button): all police/ambulance vehicles, or only those of one building. Returns the number renamed. */
  async function forceRenameExpansion(onlyBuildingId = null) {
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
    const { renames, buildingRenames } = planExpansionOps(buildings, vehicles, Date.now(), {}, { force: true, onlyBuildingId });
    for (const r of buildingRenames) await renameBuilding(r.id, r.to).catch((e) => log('building rename failed', e));
    for (const r of renames) await renameVehicle(r.id, r.to).catch((e) => log('rename failed', e));
    return renames.length + buildingRenames.length;
  }

  async function renameBuilding(id, name) {
    const doc = await fetchDoc(`/buildings/${id}/edit`);
    const form = doc.querySelector(`form[action="/buildings/${id}"]`);
    if (!form) throw new Error('building edit form not found');
    form.querySelector('[name="building[name]"]').value = name;
    const res = await fetch(form.getAttribute('action'), { method: 'POST', body: new FormData(form), credentials: 'include' });
    log(`Renamed building ${id} → ${name}`, res.status);
    return res.ok;
  }

  let expansionOpsBusy = false;
  async function runExpansionOps() {
    if (expansionOpsBusy || !CONFIG.vru.enabled) return;
    expansionOpsBusy = true;
    try {
      const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
      const done = storage.get('expansion_ops') || { hired: {} };
      const { renames, buildingRenames, hires } = planExpansionOps(buildings, vehicles, Date.now(), done);
      for (const r of buildingRenames) await renameBuilding(r.id, r.to).catch((e) => log('building rename failed', e));
      for (const r of renames) await renameVehicle(r.id, r.to).catch((e) => log('rename failed', e));
      for (const id of hires) {
        done.hired[id] = Date.now();
        if (CONFIG.vru.autoHireDays) await fetch(`/buildings/${id}/hire_do/${CONFIG.vru.autoHireDays}`, { credentials: 'include' }).catch(() => {});
      }
      if (hires.length) storage.set('expansion_ops', done);
      if (renames.length || buildingRenames.length || hires.length) log(`Police/ambulance: ${buildingRenames.length} buildings + ${renames.length} vehicles renamed, ${hires.length} hiring started`);
    } catch (e) {
      log('expansion ops', e);
    } finally {
      expansionOpsBusy = false;
    }
  }

  /**
   * Best hospital on a vehicle's "Spraakaanvraag" page: free beds, matching department ("Ja") first,
   * then the shortest distance weighted by the cost percentage. Returns the "Aanrijden" href or null. Pure.
   */
  function pickHospitalLink(doc) {
    const num = (t) => parseFloat(String(t).replace(/\./g, '').replace(',', '.')) || 0;
    const rows = [...doc.querySelectorAll('table tr')]
      .map((row) => {
        const link = row.querySelector('a[href*="/patient/"]');
        const href = link?.getAttribute('href') || '';
        if (!link || /\/patient\/-1$/.test(href)) return null;
        const cells = [...row.querySelectorAll('td.hidden-xs')].map((c) => c.textContent.replace(/\s+/g, ' ').trim());
        const [km, beds, cost] = cells;
        const free = parseInt(String(beds).split('/')[0], 10) || 0;
        return { href, km: num(km), free, cost: num(cost), dept: !!row.querySelector('.label-success') };
      })
      .filter((r) => r && r.free > 0);
    rows.sort((a, b) => Number(b.dept) - Number(a.dept) || a.km * (1 + a.cost / 100) - b.km * (1 + b.cost / 100));
    return rows[0]?.href || null;
  }

  let hospitalBusy = false;
  /** Answers every pending ambulance radio request (status 5) by itself. */
  async function answerHospitalRequests() {
    if (hospitalBusy || !CONFIG.vru.autoHospital) return;
    hospitalBusy = true;
    try {
      const vehicles = await fetchJson('/api/vehicles', { fresh: true });
      for (const v of vehicles.filter((x) => x.fms_real === FMS.RADIO_REQUEST && x.vehicle_type === VEHICLE_TYPE.AMBULANCE)) {
        const html = await fetch(`/vehicles/${v.id}`, { credentials: 'include' }).then((r) => r.text());
        const href = pickHospitalLink(new DOMParser().parseFromString(html, 'text/html'));
        if (href) {
          await fetch(href, { credentials: 'include' });
          log('hospital chosen for', v.caption, href);
        }
      }
    } catch (e) {
      log('hospital answer failed', e);
    } finally {
      hospitalBusy = false;
    }
  }

  function startExpansionOps() {
    setTimeout(runExpansionOps, 5000);
    setInterval(runExpansionOps, 5 * 60e3);
    setTimeout(answerHospitalRequests, 8000);
    setInterval(answerHospitalRequests, 20e3);
  }

  /**
   * Costs read from the game itself (building page of a police bureau, Dec 2026). Vehicle slots: a new bureau holds 1 vehicle;
   * "level" adds more (Groot politiebureau +10 slots, only 1 per 10 bureaus).
   */
  const EXPANSION_COSTS = {
    levels: [['1', 10000], ['2', 50000], ['3', 150000], ['4', 250000], ['5', 350000], ['6', 450000]],
    vehicles: [
      ['DA Noodhulp / DB Noodhulp / NH-O', '5.000 – 6.000', 'politieauto, de basis'],
      ['DB-Bike', '8.000', 'vanaf 6 bureaus, opleiding Biketeam'],
      ['DM-P', '15.000', 'vanaf 10 bureaus, opleiding Motoragent'],
      ['SIV-P', '35.000', 'uitbreiding LE-Dienst Infra (100.000) + opleiding Chauffeur Dienst Infra'],
      ['DB-VOA', '50.000', 'zelfde uitbreiding + opleiding Verkeersongevallen Analist'],
      ['Berger-K / Berger-G', '25.000 / 50.000', 'uitbreiding Berger-K (150.000) en daarna Berger-G (150.000)'],
      ['DB-TEV', '25.000', 'uitbreiding Team Explosieven Veiligheid (150.000)'],
    ],
    extensions: 'Cel 25.000 (max 10) · Grote gevangenis 200.000 · Groot politiebureau 1.000.000 (+10 plekken) · LE-Dienst Infra 100.000 · Berger-K/G 150.000 · TEV 150.000',
  };

  const AMBULANCE_COSTS = {
    vehicles: [
      ['Ambulance / B-ambulance / MC-Ambulance', '5.000', 'de basis'],
      ['RR / DM-RR (Rapid Responder)', '2.500', 'goedkoopste extra eenheid, 1 persoon'],
      ['OvD-G', '25.000', 'vanaf 8 standplaatsen + opleiding Officier van Dienst Geneeskunde'],
      ['DA OVDG-RR', '27.500', '1 per 10 posten + opleiding'],
      ['MICU', '30.000', '1 per 15 standplaatsen, 3 personen'],
      ['GGB', '45.000', 'uitbreiding GGB (200.000, +2 plekken) + opleiding Geneeskundige bijstandsverlener, 6 personen'],
      ['NHT', '15.000', 'zelfde uitbreiding + opleiding Noodhulpteam, 4–8 personen'],
    ],
    extensions: 'GGB 200.000 (+2 plekken) · Grote ambulancepost 1.000.000 (+10 plekken, 1 per 10 standplaatsen)',
  };

  function renderExpansionCosts() {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<small>
      <b>Per politiebureau verder uitbreiden</b> (kosten uit het spel):<br>
      Level omhoog (meer voertuigplekken): ${EXPANSION_COSTS.levels.map(([l, c]) => `level ${l} ${formatCredits(c)}`).join(' · ')}<br>
      ${EXPANSION_COSTS.vehicles.map(([n, p, note]) => `• <b>${escapeHtml(n)}</b> ${p} <span class="text-muted">(${escapeHtml(note)})</span>`).join('<br>')}<br>
      <span class="text-muted">Uitbreidingen: ${escapeHtml(EXPANSION_COSTS.extensions)}.</span><br>
      <b>Per ambulancestandplaats</b> (level omhoog kost hetzelfde als bij politie):<br>
      ${AMBULANCE_COSTS.vehicles.map(([n, p, note]) => `• <b>${escapeHtml(n)}</b> ${p} <span class="text-muted">(${escapeHtml(note)})</span>`).join('<br>')}<br>
      <span class="text-muted">Uitbreidingen: ${escapeHtml(AMBULANCE_COSTS.extensions)}.</span></small>`;
    return wrap;
  }

  /**
   * Owned police/ambulance buildings whose parking is full (assumption: level N gives N+1 slots; the game shows the real
   * "x van maximaal y" on the building page) and what the next level costs. Pure.
   */
  function expansionUpgradeSteps(buildings, vehicles) {
    return buildings
      .filter((b) => EXPANSION_TYPES[b.building_type] && EXPANSION_NAME_RE.test(b.caption || ''))
      .map((b) => {
        const count = vehicles.filter((v) => v.building_id === b.id).length;
        const slots = (b.level || 0) + 1;
        const next = EXPANSION_COSTS.levels[b.level || 0];
        return { b, count, slots, cost: next ? next[1] : 0 };
      })
      .filter((r) => r.cost && r.count >= r.slots);
  }

  /**
   * Staffing per post: need = crew per vehicle (police/ambulance 2, fire 1 as a minimum).
   * `short` = fewer staff than vehicles (a vehicle cannot be alerted at all); `thin` = below the target but still 1 per vehicle.
   */
  function staffingStatus(buildings, vehicles) {
    const perCar = CREW_PER_VEHICLE;
    return buildings
      .filter((b) => perCar[b.building_type])
      .map((b) => {
        const cars = vehicles.filter((v) => v.building_id === b.id).length;
        const have = b.personal_count || 0;
        const need = cars * perCar[b.building_type];
        return { b, cars, have, need, missing: Math.max(0, need - have), short: have < cars };
      })
      .filter((r) => r.cars && r.missing > 0)
      .sort((x, y) => Number(y.short) - Number(x.short) || y.missing - x.missing);
  }

  /**
   * Posts (fire, police, ambulance) that own more vehicles than staff: those vehicles cannot be alerted
   * ("geen geschikt personeel"). Pure; returns HTML lines, worst shortage first.
   */
  function staffingLines(buildings, vehicles) {
    const types = new Set(STAFFED_BUILDINGS);
    return buildings
      .filter((b) => types.has(b.building_type))
      .map((b) => ({ b, cars: vehicles.filter((v) => v.building_id === b.id).length }))
      .filter((r) => r.cars > (r.b.personal_count || 0))
      .sort((x, y) => y.cars - (y.b.personal_count || 0) - (x.cars - (x.b.personal_count || 0)))
      .map(({ b, cars }) => {
        const hiring = b.hiring_phase ? `werving loopt (${b.hiring_phase}d), personeel komt geleidelijk` : '⚠️ werving staat uit, zet werven aan';
        return `👥 ${escapeHtml(b.caption.trim())}: ${b.personal_count || 0} personeel voor ${cars} voertuigen — ${hiring}.`;
      });
  }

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

  /**
   * Dispatch hint when no police car / ambulance is free: how many you own, and whether a full building can get a second slot.
   * `short` = categories still missing. Pure; returns HTML lines.
   */
  function busyHintLines(short, vehicles, buildings) {
    const kinds = { police_cars: ['politieauto\'s', ['police']], ambulances: ['ambulances', ['ambulance']] };
    const ups = expansionUpgradeSteps(buildings, vehicles);
    return Object.keys(kinds)
      .filter((k) => short[k])
      .map((k) => {
        const [label, keys] = kinds[k];
        const owned = buildings.filter((b) => keys.includes(EXPANSION_TYPES[b.building_type]));
        const cars = vehicles.filter((v) => owned.some((b) => b.id === v.building_id)).length;
        const full = ups.filter((u) => keys.includes(EXPANSION_TYPES[u.b.building_type]));
        const next = full.length ? Math.min(...full.map((u) => u.cost)) : 0;
        return `💡 Je hebt ${cars} ${label}, allemaal bezet.${
          full.length ? ` ${full.length} ${full.length === 1 ? 'gebouw is' : 'gebouwen zijn'} vol: level omhoog (vanaf ${formatCredits(next)}) + extra voertuig loont.` : ' Een extra voertuig of gebouw loont.'
        }`;
      });
  }
