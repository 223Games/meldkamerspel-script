
  /* ------------------------------------------------------------------ */
  /* Dispatch assistant: selecting vehicles in the mission window       */
  /* ------------------------------------------------------------------ */

  /**
   * The game does not always load every vehicle into the mission window.
   * Clicks its own "load more/missing vehicles" button if present and waits for new rows.
   */
  async function loadMoreVehicles(doc) {
    const button = [...doc.querySelectorAll('.missing_vehicles_load, #mission-form a.btn, #mission-form button')].find(
      (el) =>
        el.offsetParent !== null &&
        (el.classList.contains('missing_vehicles_load') || /(meer|ontbrekende|alle)\s+voertuigen|voertuigen\s+laden|laad\s+(meer|alle)/i.test(el.textContent))
    );
    if (!button) return false;
    const countRows = () => doc.querySelectorAll('#vehicle_show_table_body_all tr.vehicle_select_table_tr').length;
    const before = countRows();
    log('Loading more vehicles via', button.textContent.trim());
    button.click();
    for (let i = 0; i < 60 && countRows() === before; i++) await new Promise((r) => setTimeout(r, 100));
    return countRows() > before;
  }

  /** Console info to diagnose a WT/SL that is not picked up. */
  function logWaterDebug(doc) {
    const rows = [...doc.querySelectorAll('#vehicle_show_table_body_all tr.vehicle_select_table_tr')];
    console.info(
      '[MKS→HA] WT/SL niet gevonden. Beschikbare voertuigtypes in dit venster:',
      [...new Set(rows.map((r) => `${r.getAttribute('vehicle_type')} (id ${r.querySelector('.vehicle_checkbox')?.getAttribute('vehicle_type_id')})`))].join(', ')
    );
  }

  /** Ticks the trailer row(s) that belong to a just-selected tractor (same building), e.g. RIA behind the DB-RI. */
  function tickTowedRows(doc, key, row) {
    const withTypes = DISPATCH_CATEGORIES[key].withTypeIds;
    if (!withTypes) return;
    doc.querySelectorAll('#vehicle_show_table_body_all tr.vehicle_select_table_tr').forEach((other) => {
      const box = other.querySelector('.vehicle_checkbox');
      if (!box || box.checked || box.disabled) return;
      if (!withTypes.includes(box.getAttribute('vehicle_type_id'))) return;
      if (other.getAttribute('building') !== row.getAttribute('building')) return;
      box.click();
    });
  }

  /**
   * A trailer (WOA, RIA, VIA…) only drives together with a tractor from the SAME building that stands at the station
   * (fms 2): the game picks one (`tractive_random`, in the order of `possible_tractive`) or the trailer has a fixed one.
   * The page script that does this does not run for the autopilot, so we tick the tractor ourselves. Prefers a tractor
   * that is already selected for this mission. Returns false when no tractor is free: the trailer cannot go then.
   */
  function coupleTractor(doc, row) {
    const box = row.querySelector('.vehicle_checkbox');
    const buildingOf = (c) => String(c.getAttribute('building_id') || '').split('_')[0];
    const boxes = [...doc.querySelectorAll('#vehicle_show_table_body_all .vehicle_checkbox')];
    const canTow = (c) => c !== box && c.getAttribute('fms') === '2' && !c.disabled && c.getAttribute('trailer') !== '1' && (c.getAttribute('trailer_vehicle_id') || '0') === '0';
    const fixed = box.getAttribute('tractive_vehicle_id');
    let tractor;
    if (fixed && fixed !== '0') {
      tractor = boxes.find((c) => c.value === fixed && canTow(c));
    } else {
      let possible = [];
      try { possible = JSON.parse(box.getAttribute('possible_tractive') || '[]').map(String); } catch { /* no list: no tractor */ }
      const fits = boxes.filter((c) => canTow(c) && buildingOf(c) === buildingOf(box) && possible.includes(c.getAttribute('vehicle_type_id')));
      tractor = fits.find((c) => c.checked) || possible.map((t) => fits.find((c) => c.getAttribute('vehicle_type_id') === t)).find(Boolean);
    }
    if (!tractor) return false;
    if (!tractor.checked) tractor.click();
    tractor.setAttribute('trailer_vehicle_id', box.value);
    return true;
  }

  function selectVehicles(doc, needed) {
    const rows = [...doc.querySelectorAll('#vehicle_show_table_body_all tr.vehicle_select_table_tr')].sort(
      (a, b) => parseFloat(a.dataset.distance || 999) - parseFloat(b.dataset.distance || 999),
    );

    const selected = {};
    const short = {};
    // A vehicle can count for several requirements (TST-NB = NB and TS): credit it to all of them
    const credit = {};
    // Most specific first: the NB requirement picks a TST-NB, which then also covers a TS
    const order = Object.entries(needed).sort(([a], [b]) => (a === 'brush_trucks' ? -1 : b === 'brush_trucks' ? 1 : 0));

    // NH-O (type 59) joins normal Noodhulp calls like any DA Noodhulp (nearest first); when the mission explicitly asks for NH-O it goes first
    const wantsNho = /\bNH-O\b/i.test(doc.querySelector('#missing_text')?.textContent || '');
    const isNho = (row) => row.querySelector('.vehicle_checkbox')?.getAttribute('vehicle_type_id') === '59';

    for (const [key, count] of order) {
      let remaining = count - (credit[key] || 0);
      const keyRows = key === 'police_cars' && wantsNho ? [...rows.filter(isNho), ...rows.filter((r) => !isNho(r))] : rows;
      for (const row of keyRows) {
        if (remaining <= 0) break;
        const checkbox = row.querySelector('.vehicle_checkbox');
        if (!checkbox || checkbox.checked) continue;
        if (!rowMatchesCategory(key, row)) continue;

        checkbox.click(); // click (not .checked) so the game updates its own counters
        if (checkbox.getAttribute('trailer') === '1' && !coupleTractor(doc, row)) {
          checkbox.click(); // no free tractor at that station: leave the trailer where it is
          continue;
        }
        tickTowedRows(doc, key, row);
        remaining--;
        selected[key] = (selected[key] || 0) + 1;
        Object.keys(needed).forEach((other) => {
          if (other !== key && rowMatchesCategory(other, row)) credit[other] = (credit[other] || 0) + 1;
        });
      }
      if (remaining > 0) short[key] = remaining;
    }
    return { selected, short };
  }

  /** Loads the game's "Dooralarmeren" tab (busy vehicles) and returns its rows. */
  async function loadOccupiedTab(doc) {
    const pane = doc.getElementById('occupied');
    if (!pane) return [];
    if (!pane.querySelector('table')) {
      const link = doc.querySelector('a[tabload="occupied"]');
      const activeTab = doc.querySelector('.nav-tabs li.active > a');
      link?.click(); // let the game load the tab its own way
      for (let i = 0; i < 50 && !pane.querySelector('table'); i++) await new Promise((r) => setTimeout(r, 100));
      if (activeTab && activeTab !== link) activeTab.click(); // back to the tab the user was on
    }
    return [...pane.querySelectorAll('tr.vehicle_select_table_tr')];
  }

  /**
   * For categories nothing is free for: select vehicles that are ON SCENE elsewhere (status 4)
   * and have no follow-up mission yet. Vehicles still driving (status 3) are left alone.
   * Mutates `short`, returns what was queued per category.
   */
  async function queueBusyVehicles(doc, panel, short) {
    const rows = (await loadOccupiedTab(doc)).sort(
      (a, b) => parseFloat(a.dataset.distance || 999) - parseFloat(b.dataset.distance || 999)
    );
    if (!rows.length) return {};

    const vehicles = await fetchJson('/api/vehicles');
    const alreadyQueued = new Set(vehicles.filter((v) => v.queued_mission_id).map((v) => String(v.id)));

    // Planned events (e.g. "Open dag") last for hours: don't queue behind those
    let plannedEventIds = new Set();
    try {
      plannedEventIds = new Set(
        [...window.top.document.querySelectorAll('#mission_list_sicherheitswache .missionSideBarEntry')].map((e) =>
          e.getAttribute('mission_id')
        )
      );
    } catch (e) {
      /* main page not reachable — no filter */
    }
    const currentMissionId = (row) => row.querySelector('small a[href^="/missions/"]')?.getAttribute('href').split('/')[2];

    const queued = {};
    for (const [key, count] of Object.entries(short)) {
      let remaining = count;
      for (const row of rows) {
        if (remaining <= 0) break;
        const checkbox = row.querySelector('.vehicle_checkbox');
        if (!checkbox || checkbox.checked) continue;
        if (checkbox.getAttribute('fms') !== '4') continue; // only vehicles on scene
        if (alreadyQueued.has(checkbox.value)) continue; // max 1 follow-up mission
        if (plannedEventIds.has(currentMissionId(row))) continue; // stuck at a planned event
        if (!rowMatchesCategory(key, row)) continue;

        checkbox.click();
        remaining--;
        queued[key] = (queued[key] || 0) + 1;
      }
      if (remaining > 0) short[key] = remaining;
      else delete short[key];
    }
    return queued;
  }

  /**
   * Tops up water (liters) and pump capacity when the selected vehicles don't cover them.
   * Water: the game's own mission bars hold what is needed / on scene / driving.
   * Pump: min_pump_speed from the mission type vs. the pump capacity of all assigned vehicles.
   * Returns lines for the result panel.
   */
  async function selectForResources(doc, typeId) {
    const lines = [];
    const num = (v) => parseInt(v || '0', 10) || 0;
    const fmtNum = (n) => n.toLocaleString('nl-NL');
    const availableRows = () =>
      [...doc.querySelectorAll('#vehicle_show_table_body_all tr.vehicle_select_table_tr')].sort(
        (a, b) => parseFloat(a.dataset.distance || 999) - parseFloat(b.dataset.distance || 999)
      );
    const checkedBoxes = () => [...doc.querySelectorAll('#mission-form .vehicle_checkbox:checked')];

    // Per vehicle type: water and pump capacity, learned from the vehicle list on this page
    const capacity = {};
    doc.querySelectorAll('.vehicle_checkbox').forEach((c) => {
      capacity[c.getAttribute('vehicle_type_id')] = {
        water: num(c.getAttribute('wasser_amount')),
        pump: num(c.getAttribute('water_damage_pump_value')),
      };
    });
    const assignedRows = [...doc.querySelectorAll('#mission_vehicle_driving tbody tr, #mission_vehicle_at_mission tbody tr')];
    /**
     * Water/pump of an assigned vehicle. From the free-vehicle list when that type is in it; otherwise
     * (all of that type busy) from the vehicle's own page — before, such vehicles counted as 0.
     */
    const capacityOf = (row) => {
      const typeId = row.querySelector('a[vehicle_type_id]')?.getAttribute('vehicle_type_id');
      if (typeId && typeId in capacity) return Promise.resolve(capacity[typeId]);
      const id = row.querySelector('a[href^="/vehicles/"]')?.getAttribute('href').split('/')[2];
      if (!id) return Promise.resolve({ water: 0, pump: 0 });
      if (!vehicleCapacityCache.has(id)) {
        vehicleCapacityCache.set(
          id,
          fetchDoc(`/vehicles/${id}`)
            .then((page) => {
              const text = page.body.textContent.replace(/\s+/g, ' ');
              const value = (re) => num((text.match(re)?.[1] || '').replace(/\./g, ''));
              return { water: value(/\bWater\s+([\d.]+)\s*l\b/), pump: value(/Pomp\s*Capaciteit\s+([\d.]+)/i) };
            })
            .catch(() => ({ water: 0, pump: 0 }))
        );
      }
      return vehicleCapacityCache.get(id);
    };

    /** Selects the nearest free vehicles that add `attr` until `missing` is covered. */
    const topUp = (attr, missing) => {
      let added = 0;
      for (const row of availableRows()) {
        if (missing - added <= 0) break;
        const checkbox = row.querySelector('.vehicle_checkbox');
        const value = num(checkbox?.getAttribute(attr));
        if (!checkbox || checkbox.checked || !value) continue;
        checkbox.click();
        added += value;
      }
      return added;
    };

    // Water
    const needBar = doc.querySelector('[data-need_water]');
    const waterNeeded = num(needBar?.dataset.need_water);
    if (waterNeeded > 0) {
      const barHas = (kind) => num(doc.querySelector(`[class*="mission_water_bar_${kind}_"]`)?.dataset.waterHas);
      // The game's bars leave out vehicles queued for this mission (live check, Nov 2026): add their water
      const queuedRows = assignedRows.filter((row) => row.closest('#mission_vehicle_driving') && isQueuedRow(row));
      const queuedWater = (await Promise.all(queuedRows.map(capacityOf))).reduce((s, c) => s + (c.water || 0), 0);
      const present = barHas('at_mission') + barHas('driving') + queuedWater;
      let selectedWater = checkedBoxes().reduce((s, c) => s + num(c.getAttribute('wasser_amount')), 0);
      const missing = waterNeeded - present - selectedWater;
      if (missing > 0) selectedWater += topUp('wasser_amount', missing);
      const total = present + selectedWater;
      const ok = total >= waterNeeded;
      lines.push({
        ok,
        text: `<b>Water:</b> ${fmtNum(total)}/${fmtNum(waterNeeded)} l${
          queuedWater ? ` (incl. ${fmtNum(queuedWater)} l in wachtrij)` : ''
        } ${ok ? '✓' : '— niet genoeg beschikbaar'}`,
      });
    }

    // Pump capacity
    const types = await loadMissionTypes();
    const pumpNeeded = num(types[typeId]?.r?.min_pump_speed);
    if (pumpNeeded > 0) {
      const present = (await Promise.all(assignedRows.map(capacityOf))).reduce((s, c) => s + (c.pump || 0), 0);
      let selectedPump = checkedBoxes().reduce((s, c) => s + num(c.getAttribute('water_damage_pump_value')), 0);
      const missing = pumpNeeded - present - selectedPump;
      if (missing > 0) selectedPump += topUp('water_damage_pump_value', missing);
      const total = present + selectedPump;
      const ok = total >= pumpNeeded;
      lines.push({
        ok,
        text: `<b>Pompcapaciteit:</b> ${fmtNum(total)}/${fmtNum(pumpNeeded)} l/min ${ok ? '✓' : '— niet genoeg beschikbaar'}`,
      });
    }
    return lines;
  }
