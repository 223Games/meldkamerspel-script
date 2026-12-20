  /* ------------------------------------------------------------------ */
  /* Police / ambulance buildings: naming, auto-rename, auto-hire        */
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
  /** The game's NH-O (type 59) counts as a Noodhulp unit: give it the same label as its DA Noodhulp siblings. */
  const policeLabel = (s) => String(s || '').replace(/^NH-O$/i, 'DA Noodhulp');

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
          const label = (v) => policeLabel((v.vehicle_type_caption || (v.caption || '').replace(/^(POL|AWB) \S+ /, '')).trim()) || 'Voertuig';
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
            const to = `${prefix} ${code}-${String(seq).padStart(2, '0')} ${prefix === 'POL' ? policeLabel(x.m[2]) : x.m[2]}`;
            if (to !== x.v.caption) renames.push({ id: x.v.id, from: x.v.caption, to });
          });
        }
        own
          .filter((v) => !EXPANSION_NAME_RE.test(v.caption || ''))
          .forEach((v) => {
            const label = (prefix === 'POL' ? policeLabel(v.caption) : (v.caption || '').trim()) || 'Voertuig';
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
        if (CONFIG.vru.autoHireDays) await startHiring(id);
      }
      if (hires.length) storage.set('expansion_ops', done);
      if (renames.length || buildingRenames.length || hires.length) log(`Police/ambulance: ${buildingRenames.length} buildings + ${renames.length} vehicles renamed, ${hires.length} hiring started`);
    } catch (e) {
      log('expansion ops', e);
    } finally {
      expansionOpsBusy = false;
    }
  }

  function startExpansionOps() {
    trackedInterval('Politie/ambulance-taken', runExpansionOps, 5 * 60e3, 5000);
    trackedInterval('Ziekenhuis/cel', answerHospitalRequests, 20e3, 8000);
    trackedInterval('Radio', acknowledgeEscalations, 15e3, 6000);
    trackedInterval('Overbodige voertuigen terug', sweepSurplusVehicles, 45e3, 12000);
    trackedInterval('Bemanning', autoAssignCrew, 3 * 60e3, 15000);
    trackedInterval('Update', checkForUpdate, 6 * 3600e3, 90000);
    trackedInterval('Opleidingen', autoStartTraining, 5 * 60e3, 45000);
    trackedInterval('Kerstmannen', autoScanSantas, 2 * 60e3, 20000);
    trackedInterval('Brandweer-namen', runFireNaming, 5 * 60e3, 12000);
  }
