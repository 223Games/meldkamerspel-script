
  /* ---------- Vehicle shop: VRU vehicles + specialists, with personnel ---------- */

  // Call-sign endings for specialists, following the VRU's own numbering (09-9129 AGS, 09-9191 HOvD, 09-9297 CO, …)
  const SPECIALIST_SUFFIX = { 24: '29', 19: '91', 31: '97', 5: '87', 11: '89', 56: '95' };

  async function enhanceVehicleShop(doc) {
    const buildingId = doc.location.pathname.match(/^\/buildings\/(\d+)\/vehicles\/new/)?.[1];
    if (!buildingId) return;

    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
    const building = buildings.find((b) => String(b.id) === buildingId);
    const code = stationCodeFromName(building?.caption);
    if (!code || !VRU_STATIONS[code]) return;

    const box = doc.createElement('div');
    box.className = 'alert alert-warning';
    box.style.cssText = 'padding:6px 10px;';
    box.innerHTML = `<b>VRU 09-${code} ${VRU_STATIONS[code][0]}</b> <em>— personeel en specialisten ophalen…</em>`;
    (doc.querySelector('.nav-tabs') || doc.body.firstElementChild).before(box);

    const own = vehicles.filter((v) => String(v.building_id) === buildingId);
    const ownCaptions = own.map((v) => v.caption || '');
    const stationCount = buildings.filter((b) => b.building_type === BUILDING.FIRE).length;

    const [typeInfo, staff, missions] = await Promise.all([
      loadVehicleTypeInfo(buildingId),
      loadStationPersonnel(building, vehicles),
      loadSpecialistMissions(),
    ]);
    const eduKeys = staff.some((p) => p.keys.length) ? await loadEducationKeys([building]) : storage.get('education_keys_v1')?.data || {};

    const crewNeeded = own.reduce((n, v) => n + (v.max_personnel_override || typeInfo[v.vehicle_type]?.maxCrew || 0), 0);
    const slots = building.level + 1;
    const freeSlots = Math.max(0, slots - own.length);

    /** Personnel line for a vehicle type at this station. */
    const personnelInfo = (typeId) => {
      const info = typeInfo[typeId] || {};
      const crew = info.maxCrew || 0;
      const after = crewNeeded + crew;
      const parts = [`bemanning ${crew}`];
      let ok = staff.length >= after;
      if (info.education) {
        const key = eduKeys[info.education];
        const trained = key ? staff.filter((p) => p.keys.includes(key)) : [];
        const free = trained.filter((p) => !p.boundVehicleId).length;
        const need = Math.max(1, info.minCrew || 0);
        parts.push(`${escapeHtml(info.education)}: ${trained.length} opgeleid (${free} vrij, min. ${need})`);
        if (free < need) ok = false;
      }
      parts.push(`personeel ${staff.length}/${after}`);
      return { ok, text: parts.join(' · ') };
    };

    const buyButton = (typeId, name) => {
      const buyLink = doc.querySelector(`a[href*="/vehicle/${buildingId}/${typeId}/credits"]`);
      if (!buyLink) return '<span class="label label-default">niet mogelijk hier</span>';
      if (!freeSlots) return '<span class="label label-default" title="Eerst een level omhoog">geen plek</span>';
      return `<a href="#" class="btn btn-xs btn-success mks-vru-buy" data-href="${buyLink.getAttribute('href')}" data-type="${typeId}" data-name="${escapeHtml(name)}">Kopen</a>`;
    };

    const row = (name, typeId, present) => {
      const p = present ? null : personnelInfo(typeId);
      const action = present ? '<span class="label label-success">aanwezig</span>' : buyButton(typeId, name);
      const price = typeInfo[typeId]?.price ? ` <small class="text-muted">${formatCredits(typeInfo[typeId].price)}</small>` : '';
      return `<tr><td>${escapeHtml(name)}${present ? '' : price}${
        p ? `<br><small style="color:${p.ok ? 'inherit' : '#a94442'}">${p.ok ? '👷' : '⚠️'} ${p.text}</small>` : ''
      }</td><td style="white-space:nowrap">${action}</td></tr>`;
    };

    // 1. VRU vehicles of this station
    const vruRows = VRU_STATIONS[code][1].map(([suffix, typeId]) =>
      row(vehicleName(suffix, typeId), typeId, ownCaptions.some((c) => c.includes(`09-${suffix}`)))
    );

    // 2. Specialists you're allowed to buy that unlock missions, where this station can crew them
    const specialistRows = SPECIALTIES.filter((sp) => sp.key !== 'battalion_chief_vehicles')
      .map((sp) => {
        const typeId = sp.typeIds[0];
        const info = typeInfo[typeId];
        if (!info) return null;
        const unlocked = (missions[sp.key] || []).filter((m) => m.stations <= stationCount);
        const allowed = !info.minStations || info.minStations <= stationCount;
        const ownedHere = own.some((v) => v.vehicle_type === typeId);
        const ownedAnywhere = vehicles.some((v) => v.vehicle_type === typeId);
        if (!allowed || !unlocked.length) return null;
        if (info.education) {
          const key = eduKeys[info.education];
          if (!key || !staff.some((p) => p.keys.includes(key))) return null; // nobody trained here
        }
        const label = labelOf(typeId) || sp.label;
        const name = `${CONFIG.vru.prefix} 09-${code}${SPECIALIST_SUFFIX[typeId] || '99'} ${label}`;
        const why = `<br><small class="text-muted">${unlocked.length} meldingstype(s) vrijgespeeld${ownedAnywhere && !ownedHere ? ' · je hebt er elders al een' : ''}</small>`;
        return row(name, typeId, ownedHere).replace('</td><td', `${why}</td><td`);
      })
      .filter(Boolean);

    const hiring = building.hiring_phase ? `werving loopt nog ${building.hiring_phase}d` : 'geen werving actief';
    const shortage = staff.length < crewNeeded;
    box.innerHTML = `<b>VRU 09-${code} ${VRU_STATIONS[code][0]}</b> — kopen geeft het voertuig meteen de juiste naam<br>
      <small>👷 Personeel <b>${staff.length}</b> · nodig voor huidige voertuigen ${crewNeeded}${shortage ? ' ⚠️' : ''} · ${hiring} · plekken ${own.length}/${slots}${
        freeSlots ? ` (<b>${freeSlots} vrij</b>)` : ' (vol)'
      }</small>
      <table class="table table-condensed" style="margin:4px 0 0;background:transparent">${vruRows.join('')}</table>
      ${
        specialistRows.length
          ? `<div style="margin-top:6px"><b>Extra specialisten</b> <small class="text-muted">(niet in de VRU-lijst van deze post, wel nuttig voor je meldingen)</small></div>
             <table class="table table-condensed" style="margin:2px 0 0;background:transparent">${specialistRows.join('')}</table>`
          : ''
      }`;

    box.querySelectorAll('.mks-vru-buy').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        storage.set('pending_rename', {
          buildingId,
          typeId: Number(btn.dataset.type),
          name: btn.dataset.name,
          knownIds: own.map((v) => v.id),
          ts: Date.now(),
        });
        doc.location.href = btn.dataset.href; // the game's own buy link
      })
    );
  }
