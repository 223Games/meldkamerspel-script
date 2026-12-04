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
        { name: 'Utrecht Noord', addr: 'Kaap Hoorndreef (basisteam 42)', near: '48' },
        { name: 'Utrecht Zuid', addr: 'Marco Pololaan (basisteam 44)', near: '46' },
        { name: 'Amersfoort', addr: 'Asch van Wijckstraat (basisteam 31)', near: '01' },
        { name: 'Zeist', addr: 'Utrechtseweg (basisteam 33)', near: '66' },
        { name: 'Nieuwegein', addr: 'Schakelstede (basisteam 53)', near: '27' },
        { name: 'Utrecht West / De Meern', addr: 'Burg. Middelweerdplaats (basisteam 41)', near: '43' },
        { name: 'Maarssen', addr: 'Bisonspoor (basisteam 51)', near: '39' },
        { name: 'Woerden', addr: 'Houttuinlaan (basisteam 52)', near: '62' },
        { name: 'Veenendaal', addr: 'Boompjesgoed (basisteam 34)', near: '55' },
        { name: 'Baarn', addr: 'Eemnesserweg (basisteam 32)', near: '03' },
        { name: 'Doorn', addr: 'Dorpsstraat (2e bureau basisteam 34)', near: '52' },
        { name: 'Mijdrecht', addr: 'Bozenhoven (2e bureau basisteam 51)', near: '13' },
        { name: 'IJsselstein', addr: 'Overtoom (2e bureau basisteam 52)', near: '20' },
        { name: 'Houten', addr: 'De Brug (2e bureau basisteam 53)', near: '18' },
      ],
    },
    {
      key: 'ambulance', typeId: 3, label: 'Ambulance standplaats', price: 200000, target: 10, stretch: 14,
      gain: '≈ +600.000 met politie erbij (+169 meldingtypes)',
      spots: [
        { name: 'Utrecht Diakonessenhuis', addr: 'Burg. Fockema Andreaelaan 90', near: '46' },
        { name: 'Utrecht Vader Rijndreef', addr: 'Vader Rijndreef 1', near: '49' },
        { name: 'Nieuwegein', addr: 'Koekoekslaan 3', near: '27' },
        { name: 'Zeist', addr: 'Jagersingel', near: '66' },
        { name: 'Amersfoort West (Isselt)', addr: 'Nijverheidsweg-Noord 121', near: '01' },
        { name: 'Amersfoort Oost', addr: 'Terminalweg 43', near: '01' },
        { name: 'Maarssen', addr: 'Floraweg 17', near: '39' },
        { name: 'Woerden', addr: 'Polanerbaan 2', near: '62' },
        { name: 'Houten', addr: 'De Brug 2B', near: '18' },
        { name: 'Doorn', addr: 'Korte Molenweg 1', near: '52' },
        { name: 'Amersfoort Noord', addr: 'Het Hofslot 1A', near: '02' },
        { name: 'Veenendaal', addr: 'Cuneraweg 354 (Rhenen)', near: '55' },
        { name: 'Vinkeveen', addr: 'Herenweg 105', near: '15' },
        { name: 'Schoonrewoerd', addr: 'Dorpsstraat 77', near: '71' },
      ],
    },
    {
      key: 'me', typeId: 11, label: 'Politie Hoofdbureau (ME)', price: 400000, target: 1,
      gain: '≈ +385.000 (+40 meldingtypes; een eis in ruim 1.600 brandmeldingstypes)',
      spots: [{ name: 'Utrecht Centrum', addr: 'Kroonstraat 25 (eenheidsbureau Midden-Nederland)', near: '46' }],
    },
  ];

  /**
   * Per plan item: how many you own, how many are missing and the next real places to build. A building you own counts for the
   * nearest place (≤ 3 km from its `near` post) once, so two places in one town are not both "covered" by one building. Pure.
   */
  function expansionStatus(stations, buildings) {
    return EXPANSION_PLAN.map((item) => {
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
      return { ...item, have: own.length, missing, stretch, spots: open.slice(0, missing + stretch), allSpots: open.length, cost: missing * item.price };
    });
  }

  /** "🚔🚑 Uitbreiding": the next buildings to place, what they cost and what they unlock. Only open items are shown. */
  function renderExpansion(stations, buildings, balance) {
    const wrap = document.createElement('div');
    const status = expansionStatus(stations, buildings);
    const open = status.filter((s) => s.missing > 0);
    status.filter((s) => s.missing === 0).forEach((s) => recordAchievements([`expansion_${s.key}`]));
    if (!open.length) {
      wrap.innerHTML = '<small class="text-muted">Politie, ambulance en ME staan op het streefaantal. Volgende stap: brandweer-extra (drone, rietkap, blusrobot): die leveren nu pas echt op.</small>';
      return wrap;
    }
    const total = open.reduce((n, s) => n + s.cost, 0);
    wrap.innerHTML = `<div style="margin-bottom:6px"><small class="text-muted">Bijna elke brandmelding vraagt ook politie en ambulance: zonder die gebouwen mis je de meeste meldingtypes (indicatie uit de speldata, per meldingtype geteld). Nog te bouwen: ${formatCredits(total)} credits${
      balance != null ? ` · je hebt ${formatCredits(balance)}` : ''
    }.</small></div>`;
    open.forEach((s, i) => {
      const row = document.createElement('div');
      row.dataset.mksStep = i === 0 && (balance == null || balance >= s.price) ? 'now' : 'later';
      row.style.cssText = 'display:flex;justify-content:space-between;gap:6px;margin-bottom:6px';
      const now = s.spots.slice(0, s.missing);
      const later = s.spots.slice(s.missing);
      const where = now.length ? now.map((sp) => `${escapeHtml(sp.name)} <span class="text-muted">(${escapeHtml(sp.addr)})</span>`).join(' · ') : 'zelf een plek in een grote kern kiezen';
      row.innerHTML = `<span>${i === 0 ? '🔴' : '🟡'} <b>${escapeHtml(s.label)}</b> <small class="text-muted">· ${s.have}/${s.target} · ${formatCredits(s.price)} per stuk</small><br><small>${s.gain}</small><br><small>📍 ${where}${
        later.length ? `<br><span class="text-muted">Daarna (realistisch): ${later.map((sp) => escapeHtml(sp.name)).join(', ')}</span>` : ''
      }</small></span>`;
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'btn btn-xs btn-default';
      a.textContent = 'Bouwen';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        openLightbox('/buildings/new');
      });
      row.append(a);
      wrap.append(row);
    });
    const foot = document.createElement('small');
    foot.className = 'text-muted';
    foot.textContent =
      'Plaatsen volgens RAVU (14 standplaatsen) en het forum-overzicht van de politie-basisteams (2018, kan wat verouderd zijn). Een nieuw gebouw heeft eigen voertuigen en personeel nodig (de eerste auto is vaak gratis).';
    wrap.append(foot);
    return wrap;
  }
