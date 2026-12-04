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
      spots: [{ name: 'Utrecht Centrum', calls: 'MD 43.xx (basisteam) · ME-eenheden', addr: 'Kroonstraat 25 (eenheidsbureau Midden-Nederland)', near: '46' }],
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
      return { ...item, have: own.length, missing, stretch, openSpots: open, spots: open.slice(0, missing + stretch), allSpots: open.length, cost: missing * item.price };
    });
  }

  /** "🚔🚑 Uitbreiding": the next buildings to place, what they cost and what they unlock. Only open items are shown. */
  /** Building types of the build menu that belong to the expansion plan -> plan key. */
  const EXPANSION_TYPES = { 3: 'ambulance', 13: 'ambulance', 5: 'police', 18: 'police', 11: 'me' };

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
    typeSelect.addEventListener('change', refresh);
    const pre = storage.get('preselect_expansion');
    if (pre && !typeSelect.value) {
      typeSelect.value = String(pre.typeId);
      typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
    refresh();
    return box;
  }

  function renderExpansion(stations, buildings, balance, vehicles = []) {
    const wrap = document.createElement('div');
    const status = expansionStatus(stations, buildings);
    const open = status.filter((s) => s.missing > 0);
    status.filter((s) => s.missing === 0).forEach((s) => recordAchievements([`expansion_${s.key}`]));
    const ups = expansionUpgradeSteps(buildings, vehicles);
    ups.forEach((u, i) => {
      const row = document.createElement('div');
      row.dataset.mksStep = balance == null || balance >= u.cost ? 'now' : 'later';
      row.style.cssText = 'display:flex;justify-content:space-between;gap:6px;margin-bottom:6px';
      row.innerHTML = `<span>🔼 <b>${escapeHtml(u.b.caption)}</b> <small class="text-muted">· voertuigplekken vol (${u.count}/${u.slots}) · level ${(u.b.level || 0) + 1} kost ${formatCredits(u.cost)} (gaat uit van level + 1 plekken)</small></span>`;
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'btn btn-xs btn-default';
      a.textContent = 'Uitbouwen';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        openLightbox(`/buildings/${u.b.id}/expand`);
      });
      row.append(a);
      wrap.append(row);
    });
    if (!open.length) {
      if (ups.length) return wrap;
      wrap.innerHTML = '<small class="text-muted">Politie, ambulance en ME staan op het streefaantal. Volgende stap: brandweer-extra (drone, rietkap, blusrobot): die leveren nu pas echt op.</small>';
      return wrap;
    }
    const total = open.reduce((n, s) => n + s.cost, 0);
    wrap.insertAdjacentHTML('beforeend', `<div style="margin-bottom:6px"><small class="text-muted">Bijna elke brandmelding vraagt ook politie en ambulance: zonder die gebouwen mis je de meeste meldingtypes (indicatie uit de speldata, per meldingtype geteld). Nog te bouwen: ${formatCredits(total)} credits${
      balance != null ? ` · je hebt ${formatCredits(balance)}` : ''
    }.</small></div>`);
    open.forEach((s, i) => {
      const row = document.createElement('div');
      row.dataset.mksStep = i === 0 && (balance == null || balance >= s.price) ? 'now' : 'later';
      row.style.cssText = 'display:flex;justify-content:space-between;gap:6px;margin-bottom:6px';
      const now = s.spots.slice(0, s.missing);
      const later = s.spots.slice(s.missing);
      const where = now.length ? now.map((sp) => `${escapeHtml(sp.name)} <span class="text-muted">(${escapeHtml(sp.addr)}${sp.calls ? ` · ${escapeHtml(sp.calls)}` : ''})</span>`).join(' · ') : 'zelf een plek in een grote kern kiezen';
      row.innerHTML = `<span>${i === 0 ? '🔴' : '🟡'} <b>${escapeHtml(s.label)}</b> <small class="text-muted">· ${s.have}/${s.target} · ${formatCredits(s.price)} per stuk</small><br><small>${s.gain}</small><br><small>📍 ${where}${
        later.length ? `<br><span class="text-muted">Daarna (realistisch): ${later.map((sp) => escapeHtml(sp.name)).join(', ')}</span>` : ''
      }</small></span>`;
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'btn btn-xs btn-default';
      a.textContent = 'Bouwen';
      a.addEventListener('click', (e) => {
        e.preventDefault();
        storage.set('preselect_expansion', { typeId: s.typeId, name: s.spots[0]?.name || '' });
        const menu = document.querySelector('a#build_new_building');
        if (menu) menu.click();
        else openLightbox('/buildings/new');
      });
      row.append(a);
      wrap.append(row);
    });
    const dem = document.createElement('div');
    dem.style.cssText = 'margin:4px 0';
    dem.innerHTML = `<small class="text-muted">Wat meldingen vragen (aantal meldingtypes): ${EXPANSION_DEMAND.map((d) => `${escapeHtml(d.label)} ${d.n}×`).join(' · ')}.</small>`;
    wrap.append(dem);
    wrap.append(renderExpansionCosts());
    const foot = document.createElement('small');
    foot.className = 'text-muted';
    foot.textContent =
      'Regionaal: MICU 09-301/302, OvD-G 09-380/381, MMT 09-901 (UMC), motor 09-331…337, helikopter Zulu 80.1x. Plaatsen volgens RAVU (14 standplaatsen) en het forum-overzicht van de politie-basisteams (2018, kan wat verouderd zijn). Een nieuw gebouw heeft eigen voertuigen en personeel nodig (de eerste auto is vaak gratis).';
    wrap.append(foot);
    return wrap;
  }
