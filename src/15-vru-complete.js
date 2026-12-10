  /* ------------------------------------------------------------------ */
  /* VRU completeness beyond the base fleet: specials, trailers, regional */
  /* ------------------------------------------------------------------ */

  /**
   * Real VRU vehicles (Brandbase regio 09, Nov 2026) that have a game equivalent, on top of VRU_STATIONS.
   * Hook-lift containers (haakarmbakken) are replaced by a full vehicle or trailer on purpose (not wanted unless unavoidable).
   * `posts` = station codes (one vehicle per post unless `count`), `regional` = not at a post (the game needs a fire station).
   */
  const VRU_EXTRAS = [
    { id: 'ab', typeId: 5, label: 'AB', posts: ['07', '64'], real: 'Adembeschermingshaakarmbak → AB-voertuig (09-44 staat al in de postlijst)' },
    { id: 'riet', typeId: 153, label: 'DB-RI', posts: ['06', '37', '58', '61'], real: 'Rietdak Brandbestrijdingsteamvoertuig' },
    { id: 'ria', typeId: 154, label: 'RIA', posts: ['06', '37', '58', '61'], real: 'Rietdak-aanhanger (trailer)' },
    { id: 'vi', typeId: 155, label: 'DB-VI', posts: ['21', '23'], real: 'Veetakel Installatie voertuig' },
    { id: 'via', typeId: 156, label: 'VIA', posts: ['29'], real: 'Veetakel Installatie Aanhanger' },
    { id: 'co', typeId: 31, label: 'CO', posts: ['01', '18'], real: 'Commandovoertuig Multi CoPI' },
    { id: 'sb', typeId: 68, label: 'SB', posts: ['18'], count: 2, real: 'Schuimblusvoertuig: 2 in totaal (de eerste staat al in de postlijst)' },
    { id: 'or', typeId: 49, label: 'PM-OR', posts: ['12', '57', '62'], real: 'Oppervlaktereddingsteam voertuig' },
    { id: 'msa', typeId: 71, label: 'MSA', posts: ['04', '14', '16', '21', '26', '30', '32', '56', '58'], real: 'Motorspuitaanhanger (trailer)' },
    { id: 'dpa', typeId: 72, label: 'DPA', posts: ['26', '41', '44', '55'], real: 'Dompelpomphaakarmbak → aanhanger' },
    { id: 'gp', typeId: 137, label: 'DB-GP', posts: ['48'], real: 'Ontsteuningsteamvoertuig Gaspakteam' },
    { id: 'bo', typeId: 139, label: 'TS-BO', posts: ['45', '60'], real: 'Basis Ontsmettingshaakarmbak → TS-BO' },
    { id: 'go', typeId: 142, label: 'TS-GO', posts: ['55'], real: 'Decontaminatiehaakarmbak → TS-GO' },
    { id: 'ah', typeId: 122, label: 'DB-AH', posts: ['44'], real: 'Arbeidshygiëne-haakarmbak → DB-AH' },
    { id: 'vz', typeId: 120, label: 'DB-VZ', posts: ['29', '35', '44'], real: 'Verzorgingsvoertuig' },
    { id: 'ags', typeId: 24, label: 'AGS', regional: true, count: 2, real: 'AGS West + Oost (regionaal)' },
    { id: 'hovd', typeId: 19, label: 'HOvD', regional: true, count: 2, real: 'HOvD West + Oost (regionaal)' },
    { id: 'vl', typeId: 56, label: 'DA-VL', regional: true, real: 'Communicatieadviseur CoPI (regionaal)' },
    { id: 'veb', typeId: 11, label: 'VEB', regional: true, real: 'Verkenningsvoertuig 09-9017 (regionaal)' },
    { id: 'tdv', typeId: 129, label: 'DB-TDV', regional: true, count: 2, real: 'Droneteams 09-9189 / 09-9289 (regionaal)' },
    { id: 'pclog', typeId: 124, label: 'DB-PC-LOG', regional: true, real: 'Dienstvoertuig PC-Log (regionaal)' },
  ];

  /** Real VRU vehicles without a game equivalent: not tracked, only listed. */
  const VRU_NO_GAME_EQUIVALENT = [
    'Quick Response Team + teamleider (01, 27, 53)',
    'Bijzondere Blusmiddelen Voertuig (28)',
    'Multifunctioneel Terreinvoertuig (03, 31, 55) en Verrijker (62)',
    'Poederblus- en milieuaanhanger (04, 68)',
    'Leiding & Coördinatie Unit (55): dichtstbij is de CO',
    'Brandweervaartuigen/boot (04, 14, 27, 36, 57, 59): vragen een blusboot-ligplaats, geen kazerne',
    'Brand-/bronpomp-/waterbassin-haakarmbak (22, 33, 64) en HA-voertuigen: haakarm, bewust niet',
    'Informatie Manager ×2, Commandant van Dienst, Team Brandonderzoek, Piket (regionaal)',
  ];

  const ACHIEVED_KEY = 'mks_vru_achieved_v1';

  /** Per extra: what is open. Posts that are not built yet are open with `unbuilt`. */
  function vruExtrasStatus(stations, vehicles) {
    const byCode = new Map();
    stations.forEach((b) => {
      const c = stationCodeFromName(b.caption);
      if (c) byCode.set(c, b);
    });
    const countAt = (typeId, buildingId) => vehicles.filter((v) => v.vehicle_type === typeId && v.building_id === buildingId).length;
    const items = [];
    VRU_EXTRAS.forEach((x) => {
      const need = x.count || 1;
      if (x.regional) {
        const have = vehicles.filter((v) => v.vehicle_type === x.typeId && stations.some((s) => s.id === v.building_id)).length;
        items.push({ key: `${x.id}@regio`, x, where: 'regionaal', missing: Math.max(0, need - have) });
        return;
      }
      x.posts.forEach((code) => {
        const b = byCode.get(code);
        const perPost = x.posts.length === 1 ? need : 1;
        const have = b ? countAt(x.typeId, b.id) : 0;
        items.push({ key: `${x.id}@${code}`, x, where: `09-${code}`, missing: Math.max(0, perPost - have), unbuilt: !b, ext: b ? missingExtensions(b, [x.typeId])[0] || null : null });
      });
    });
    return items;
  }

  /** Records what is complete (kept, so completed work stays counted) and returns the open items. */
  function recordAchievements(keys) {
    const done = memRead(ACHIEVED_KEY, {});
    let changed = false;
    keys.forEach((k) => {
      if (!done[k]) {
        done[k] = Date.now();
        changed = true;
      }
    });
    if (changed) memWrite(ACHIEVED_KEY, done);
    return done;
  }

  /* ------------------------------------------------------------------ */
  /* Vehicle finder: "where does this vehicle officially belong?"        */
  /* ------------------------------------------------------------------ */

  const FINDER_ALIASES = { SL: 'SW', HW: 'AL', NBV: 'NB', TST: 'TST', 'TS-NB': 'NB', 'TST-NB': 'NB', BRI: 'DB-RI', RIET: 'DB-RI' };

  /** Every VRU post (base list + extras) that wants this vehicle label, with what is open. Pure: no DOM. */
  function vehicleFinderRows(label, stations, vehicles) {
    const want = String(label || '').trim().toUpperCase();
    const key = FINDER_ALIASES[want] || want;
    const sameLabel = (t) => String(labelOf(t) || '').toUpperCase() === key;
    const byCode = new Map();
    stations.forEach((b) => {
      const c = stationCodeFromName(b.caption);
      if (c) byCode.set(c, b);
    });
    const rows = [];
    const typeIds = new Set();
    Object.entries(VRU_STATIONS).forEach(([code, [place, ref]]) => {
      const need = ref.filter(([, t]) => sameLabel(t));
      if (!need.length) return;
      need.forEach(([, t]) => typeIds.add(t));
      const b = byCode.get(code);
      const have = b ? vehicles.filter((v) => v.building_id === b.id && sameLabel(v.vehicle_type)).length : 0;
      rows.push({ code, place, ext: b ? missingExtensions(b, [need[0][1]])[0] || null : null, need: need.length, have, built: !!b, free: b ? Math.max(0, b.level + 1 - vehicles.filter((v) => v.building_id === b.id).length) : 0, typeId: need[0][1] });
    });
    VRU_EXTRAS.filter((x) => String(x.label).toUpperCase() === key).forEach((x) => {
      typeIds.add(x.typeId);
      if (x.regional) {
        const have = vehicles.filter((v) => v.vehicle_type === x.typeId && stations.some((s) => s.id === v.building_id)).length;
        rows.push({ code: 'regio', place: x.real, need: x.count || 1, have, built: true, free: 1, typeId: x.typeId });
        return;
      }
      x.posts.forEach((code) => {
        const b = byCode.get(code);
        const perPost = x.posts.length === 1 ? x.count || 1 : 1;
        const have = b ? vehicles.filter((v) => v.building_id === b.id && v.vehicle_type === x.typeId).length : 0;
        const place = VRU_STATIONS[code]?.[0] || '';
        const existing = rows.find((r) => r.code === code);
        if (existing) {
          // the same post already lists this kind in the base list: add up, don't repeat
          existing.need += perPost;
          return;
        }
        rows.push({ code, place, ext: b ? missingExtensions(b, [x.typeId])[0] || null : null, need: perPost, have, built: !!b, free: b ? Math.max(0, b.level + 1 - vehicles.filter((v) => v.building_id === b.id).length) : 0, typeId: x.typeId });
      });
    });
    const owned = vehicles.filter((v) => typeIds.has(v.vehicle_type) || sameLabel(v.vehicle_type));
    return { rows, typeIds: [...typeIds], owned, key };
  }

  /** "🔎 Voertuig zoeken": type TS / AB / WO… and see which VRU posts still miss it. */
  function renderVehicleFinder(stations, vehicles) {
    const wrap = document.createElement('div');
    const labels = [...new Set([...Object.values(VEHICLE_LABELS), ...VRU_EXTRAS.map((x) => x.label)])].sort();
    wrap.innerHTML = `
      <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px">
        <input type="text" class="form-control input-sm mks-finder" list="mks-finder-list" placeholder="Voertuig, bv. AB, WO, TS…" style="max-width:220px" autocomplete="off">
        <small class="text-muted">typ of kies uit de lijst</small>
        <datalist id="mks-finder-list">${labels.map((l) => `<option value="${escapeHtml(l)}"></option>`).join('')}</datalist>
      </div>
      <div class="mks-finder-out"><small class="text-muted">Kies een voertuig om te zien welke VRU-posten er nog een missen.</small></div>`;
    const input = wrap.querySelector('.mks-finder');
    const out = wrap.querySelector('.mks-finder-out');
    const update = () => {
      const q = input.value.trim();
      if (!q) return;
      const { rows, owned, key } = vehicleFinderRows(q, stations, vehicles);
      if (!rows.length) {
        out.innerHTML = `<small class="text-muted">Geen VRU-post die "${escapeHtml(q)}" officieel heeft (of onbekende naam).</small>`;
        return;
      }
      const price = VEHICLE_PRICES[rows[0].typeId];
      const open = rows.filter((r) => r.built && r.have < r.need).sort((a, b) => a.code.localeCompare(b.code));
      const unbuilt = rows.filter((r) => !r.built).sort((a, b) => a.code.localeCompare(b.code));
      const done = rows.filter((r) => r.built && r.have >= r.need);
      const totalNeed = rows.reduce((n, r) => n + r.need, 0);
      const totalHave = rows.reduce((n, r) => n + Math.min(r.have, r.need), 0);
      const line = (icon, r, note) =>
        `<div style="margin-bottom:2px">${icon} <b>${r.code === 'regio' ? 'Regionaal' : `09-${r.code}`}</b> ${escapeHtml(r.place)} <small class="text-muted">${note}</small></div>`;
      const html = [
        `<div><b>${escapeHtml(key)}</b>: ${totalHave}/${totalNeed} op de officiële plek · je hebt er ${owned.length}${price ? ` · ≈ ${price.toLocaleString('nl-NL')} per stuk` : ''}</div>`,
        ...open.map((r) =>
          line('🔴', r, `${r.have}/${r.need} · ${r.free > 0 ? 'plek vrij: kopen' : 'post vol: eerst level omhoog'}${r.ext ? ` · 🧩 eerst uitbreiding ${r.ext.name} (${formatCredits(r.ext.price)})` : ''}`)
        ),
        ...unbuilt.map((r) => line('⚪', r, `post nog niet gebouwd (${r.need}×)`)),
        done.length ? `<small class="text-muted">✅ al compleet: ${done.map((r) => (r.code === 'regio' ? 'regio' : r.code)).join(', ')}</small>` : '',
      ];
      // Owned ones that stand somewhere without an official place could move there
      const perBuilding = {};
      const spare = owned.filter((v) => {
        const b = stations.find((x) => x.id === v.building_id);
        const code = b && stationCodeFromName(b.caption);
        const r = code && rows.find((x) => x.code === code);
        perBuilding[v.building_id] = (perBuilding[v.building_id] || 0) + 1;
        return !r || perBuilding[v.building_id] > r.need;
      });
      if (spare.length && open.length)
        html.push(
          `<div style="margin-top:4px"><small>👉 ${spare.length} van je ${escapeHtml(key)} staat niet op een officiële plek: ${escapeHtml(
            spare.map((v) => shortPost(stations.find((s) => s.id === v.building_id)?.caption || '?')).slice(0, 6).join(', ')
          )}. Zie "Herverdelen" om ze te verplaatsen.</small></div>`
        );
      out.innerHTML = html.join('');
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
    return wrap;
  }
