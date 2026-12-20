  /* ------------------------------------------------------------------ */
  /* Crew for basic police / ambulance cars: bind free people to a car   */
  /* ------------------------------------------------------------------ */

  // Basic cars only: specials (OvD-P, ME, drone...) need an education, so those stay a manual / specialist-plan job
  const BASIC_CREW_CAPTION = /Noodhulp|NH-O|Ambulance|\bNHT\b/i;
  const BASIC_CREW_BUILDINGS = new Set(Object.keys(EXPANSION_TYPES).filter((t) => EXPANSION_TYPES[t] !== 'me').map(Number));

  /** Reads the game's "Personeel toewijzen" page of one vehicle (pure). Free = status "Beschikbaar"; bound here = linked to this vehicle. */
  function parseCrewPage(doc, vehicleId) {
    const max = Number((doc.documentElement.innerHTML.match(/personal_max\s*=\s*(\d+)/) || [])[1]) || 2;
    const rows = [...doc.querySelectorAll('#personal_table tr[id^="personal_"]')].map((tr) => {
      const link = tr.querySelector('td:nth-child(3) a[href^="/vehicles/"]');
      return {
        id: tr.id.replace('personal_', ''),
        name: tr.cells[0]?.textContent.trim() || '',
        education: tr.cells[1]?.textContent.trim() || '',
        free: /Beschikbaar/i.test(tr.cells[2]?.textContent || '') && !link,
        boundHere: !!link && link.getAttribute('href') === `/vehicles/${vehicleId}`,
      };
    });
    return { max, rows, boundHere: rows.filter((r) => r.boundHere).length };
  }

  /** Vehicles that should get a crew: basic police/ambulance cars the game reports without any crew (pure). */
  function carsWithoutCrew(vehicles, buildings) {
    const ok = new Set(buildings.filter((b) => BASIC_CREW_BUILDINGS.has(b.building_type)).map((b) => b.id));
    return vehicles.filter((v) => ok.has(v.building_id) && v.assigned_personnel_count == null && [1, 2, 6].includes(v.fms_real) && BASIC_CREW_CAPTION.test(v.caption || ''));
  }

  /**
   * Binds free people of the car's own station to every basic car that has none (up to the car's crew size).
   * Re-reads each car's page first, so a car that already has its crew is left alone. Returns { cars, people, short: [captions] }.
   */
  const crewShortUntil = new Map(); // car id -> timestamp before which a car without free people is not re-read

  /** Autopilot: crews cars that stand without personnel; cars that found nobody are retried after 10 minutes. */
  async function autoAssignCrew() {
    if (!setting('autoCrew')) return 0;
    const res = await assignCrewToCars(() => {}, true);
    if (res.cars) activityNote('Bemanning', `${res.people} mensen gekoppeld aan ${res.cars} voertuigen${res.short.length ? ` · geen personeel voor ${res.short.length}` : ''}`);
    // Every other new vehicle (fire, specials with a known education): right education first, topped up with untrained people
    const extra = await autoCrewNewVehicles().catch((e) => (log('crew new vehicles', e), 0));
    return res.cars + extra;
  }

  async function assignCrewToCars(onProgress = () => {}, respectCooldown = false) {
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
    const todo = carsWithoutCrew(vehicles, buildings)
      .filter((v) => !respectCooldown || (crewShortUntil.get(v.id) || 0) < Date.now())
      .sort((a, b) => a.building_id - b.building_id || a.id - b.id);
    const result = { cars: 0, people: 0, short: [] };
    for (const [i, v] of todo.entries()) {
      onProgress(i + 1, todo.length);
      try {
        const page = parseCrewPage(await fetchDoc(`/vehicles/${v.id}/zuweisung`), v.id);
        let need = page.max - page.boundHere;
        const free = page.rows.filter((r) => r.free);
        let done = 0;
        while (need > 0 && free.length) {
          const p = free.shift();
          if (await bindPerson(v.id, p.id).catch(() => false)) {
            need -= 1;
            done += 1;
          }
        }
        if (done) {
          result.cars += 1;
          result.people += done;
        }
        if (need > 0) {
          result.short.push(v.caption);
          crewShortUntil.set(v.id, Date.now() + 10 * 60e3);
        }
      } catch (e) {
        log('assign crew failed', v.id, e);
        result.short.push(v.caption);
      }
    }
    return result;
  }
