  /* ------------------------------------------------------------------ */
  /* Expansion plan: police + ambulance (+ ME) next to the fire service   */
  /* ------------------------------------------------------------------ */

  /**
   * Why these: measured on einsaetze.json (Dec 2026) for a 44-post fire-only corps. Most fire missions also ask police and
   * ambulance, so those buildings unlock far more mission types than any fire extension on its own.
   * `target` = where the unlock curve flattens (police ≈5–10 bureaus, ambulance ≈10 posts, ME = 1 building).
   * Game building types (build menu): 5 police opkomstbureau, 3 ambulance standplaats, 11 police hoofdbureau (= ME / bereitschaftspolizei).
   * `spots` = own fire posts in the largest towns, in order: build next to them (suggestion, not an official location).
   */
  const EXPANSION_PLAN = [
    { key: 'police', typeId: 5, label: 'Politiebureau (opkomstbureau)', price: 100000, target: 5, stretch: 10, gain: '≈ +205.000 per meldingtype-som (+64 meldingtypes)', spots: ['49', '01', '66', '27', '55', '62', '18', '33', '08', '20'] },
    { key: 'ambulance', typeId: 3, label: 'Ambulance standplaats', price: 200000, target: 10, gain: '≈ +600.000 met politie erbij (+169 meldingtypes)', spots: ['45', '01', '66', '27', '55', '62', '18', '33', '08', '13'] },
    { key: 'me', typeId: 11, label: 'Politie Hoofdbureau (ME)', price: 400000, target: 1, gain: '≈ +385.000 (+40 meldingtypes, in ruim 1.600 brandmeldingstypes een eis)', spots: ['46'] },
  ];

  /** Per plan item: how many you own, how many are missing and the next posts to build beside. Pure (no DOM, no network). */
  function expansionStatus(stations, buildings) {
    const near = (a, b) => distanceKm(a, b) <= 2;
    return EXPANSION_PLAN.map((item) => {
      const own = buildings.filter((b) => b.building_type === item.typeId);
      const missing = Math.max(0, item.target - own.length);
      const stretch = item.stretch ? Math.max(0, item.stretch - Math.max(own.length, item.target)) : 0;
      const spots = item.spots
        .map((code) => stations.find((s) => stationCodeFromName(s.caption) === code))
        .filter((st) => st && !own.some((b) => near(b, st)))
        .slice(0, missing + stretch);
      return { ...item, have: own.length, missing, stretch, spots, cost: missing * item.price };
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
      const where = s.spots.length ? `bij ${s.spots.map((st) => escapeHtml(shortPost(st.caption))).join(', ')}` : 'zelf een plek in een grote kern kiezen';
      row.innerHTML = `<span>${i === 0 ? '🔴' : '🟡'} <b>${escapeHtml(s.label)}</b> <small class="text-muted">· ${s.have}/${s.target} · ${formatCredits(s.price)} per stuk</small><br><small>${s.gain}</small><br><small>📍 ${where}${
        s.stretch ? ` <span class="text-muted">· daarna tot ${s.stretch} bureaus</span>` : ''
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
      'Een nieuw gebouw heeft eigen voertuigen en personeel nodig (de eerste auto is vaak gratis). Plekken zijn suggesties naast je eigen posten in de grote kernen, geen officiële bureaus.';
    wrap.append(foot);
    return wrap;
  }
