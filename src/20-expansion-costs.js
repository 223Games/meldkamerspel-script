
  /* ------------------------------------------------------------------ */
  /* Costs, full buildings and "no free vehicle" hints                  */
  /* ------------------------------------------------------------------ */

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

  // Police head office (type 11) extensions, read from the building page (Dec 2026); prices in credits
  const POLICE_HQ_EXTENSIONS =
    '2e OvD-P 40.000 · Waterwerper 100.000 · Drone Team 100.000 · Arrestantenvervoer (DB-AV) 100.000 · ME Sectie 100.000 · ME 2e Sectie 100.000 · ME Aanhoudingseenheid 100.000 · Hondenbrigade 100.000 · Bereden Brigade 100.000 · Arrestatieteam 200.000';

  // Police head office vehicles (prices from the shop, Dec 2026)
  const POLICE_HQ_VEHICLES =
    '10.000: OvD-P, ME Commandovoertuig, ME Flex, DB Hondengeleider, AT-C, AT-O, DAT-NH · 8.000: DA Hondengeleider · 15.000: AT-M, BB-A · 20.000: DB-AV, ME-AE · 35.000: VW-BB · 50.000: Waterwerper · 60.000: DB-DRONE';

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
      <span class="text-muted">Politie hoofdbureau, uitbreidingen: ${escapeHtml(POLICE_HQ_EXTENSIONS)}.</span><br>
      <span class="text-muted">Politie hoofdbureau, voertuigen: ${escapeHtml(POLICE_HQ_VEHICLES)}.</span><br>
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


  /**
   * Prices per unit in one place: fire (extensions), police (bureau, head office) and ambulance. Each block carries
   * data-mks-cat so the advice filter shows only the chosen unit. Prices were read from the game (Dec 2026).
   */
  function renderCostOverview() {
    const wrap = document.createElement('div');
    const list = (rows) => rows.map(([n, p, note]) => `• <b>${escapeHtml(n)}</b> ${p}${note ? ` <span class="text-muted">(${escapeHtml(note)})</span>` : ''}`).join('<br>');
    const block = (cat, title, html) => `<div data-mks-cat="${cat}" style="margin-bottom:10px"><b>${title}</b><br><small>${html}</small></div>`;
    const fireExt = STATION_EXTENSIONS.map((e) => [e.name, formatCredits(e.price), (e.labels || []).slice(0, 4).join(', ')]);
    wrap.innerHTML =
      block('fire', '🚒 Brandweer: uitbreidingen op een kazerne', `${list(fireExt)}<br><span class="text-muted">Het voertuig komt daar bovenop; de opleiding volg je op de brandweeracademie (${formatCredits(ACADEMY_PRICE)} voor een eigen).</span>`) +
      block(
        'police',
        '🚓 Politie',
        `Level omhoog: ${EXPANSION_COSTS.levels.map(([l, c]) => `level ${l} ${formatCredits(c)}`).join(' · ')}<br>${list(EXPANSION_COSTS.vehicles)}<br><span class="text-muted">Uitbreidingen: ${escapeHtml(EXPANSION_COSTS.extensions)}.</span><br><span class="text-muted">Hoofdbureau, uitbreidingen: ${escapeHtml(POLICE_HQ_EXTENSIONS)}.</span><br><span class="text-muted">Hoofdbureau, voertuigen: ${escapeHtml(POLICE_HQ_VEHICLES)}.</span><br><span class="text-muted">Politieacademie: ${formatCredits(500000)}.</span>`,
      ) +
      block('ambulance', '🚑 Ambulance', `${list(AMBULANCE_COSTS.vehicles)}<br><span class="text-muted">Uitbreidingen: ${escapeHtml(AMBULANCE_COSTS.extensions)}.</span><br><span class="text-muted">Medische faculteit: ${formatCredits(500000)}.</span>`);
    return wrap;
  }
