  /* ------------------------------------------------------------------ */
  /* Police / ambulance buildings: naming, auto-rename, auto-hire, costs  */
  /* ------------------------------------------------------------------ */

  /** Building name: "POL 42 Utrecht Noord", "AMB 09-111 Utrecht Diakonessenhuis", "POL ME Utrecht Centrum". */
  function expansionBuildingName(key, spot) {
    if (key === 'me') return `POL ME ${spot.name}`;
    if (key === 'police') {
      const nr = (spot.calls || '').match(/MD (\d+)/)?.[1];
      return nr ? `POL ${nr} ${spot.name}` : `POL ${spot.name}`;
    }
    const first = callNumbers(spot)[0];
    return first ? `AMB ${first} ${spot.name}` : `AMB ${spot.name}`;
  }

  /** Real ambulance call numbers of a place ("09-111, 114, 115 (+ Sololance …)" -> ['09-111','09-114','09-115']). */
  function callNumbers(spot) {
    const list = (spot.calls || '').split('(')[0];
    return [...list.matchAll(/(?:09-)?(\d{3})/g)].map((m) => `09-${m[1]}`);
  }

  const EXPANSION_NAME_RE = /^(POL|AMB) /;

  /**
   * What to do for police/ambulance buildings (pure): rename vehicles that still carry the game's default name to
   * "POL 42-01 DA Noodhulp" / "AMB 09-114 <type>", and start hiring where nobody is recruiting and crew is short.
   * `done` = { hired: {buildingId: ts} } so a failed call is not repeated every few seconds.
   */
  function planExpansionOps(buildings, vehicles, now, done = {}) {
    const renames = [];
    const hires = [];
    buildings
      .filter((b) => EXPANSION_NAME_RE.test(b.caption || '') && EXPANSION_TYPES[b.building_type])
      .forEach((b) => {
        const own = vehicles.filter((v) => v.building_id === b.id);
        const m = b.caption.match(/^(POL|AMB) (\S+)(?: (.*))?$/);
        if (!m) return;
        const [, prefix, code, rest] = m;
        const key = EXPANSION_TYPES[b.building_type];
        const spot = EXPANSION_PLAN.find((p) => p.key === key)?.spots.find((sp) => sp.name === (prefix === 'AMB' ? rest : code === 'ME' ? rest : (m[3] || '')));
        const used = new Set(own.map((v) => (v.caption || '').match(/^(?:POL|AMB) (\S+?)(?:-(\d\d))? /)?.[0]).filter(Boolean));
        const free = prefix === 'AMB' && spot ? callNumbers(spot).map((c) => `AMB ${c} `).filter((c) => !used.has(c)) : [];
        let seq = own.length;
        own
          .filter((v) => !EXPANSION_NAME_RE.test(v.caption || ''))
          .forEach((v) => {
            const label = (v.caption || '').trim() || 'Voertuig';
            let to;
            if (prefix === 'AMB' && free.length) to = `${free.shift()}${label}`;
            else {
              do seq += 1;
              while (used.has(`${prefix} ${code}-${String(seq).padStart(2, '0')} `));
              to = `${prefix} ${code}-${String(seq).padStart(2, '0')} ${label}`;
              used.add(`${prefix} ${code}-${String(seq).padStart(2, '0')} `);
            }
            renames.push({ id: v.id, from: v.caption, to });
          });
        const crew = Math.max(2, own.length * 2);
        const last = done.hired?.[b.id] || 0;
        if (!b.hiring_phase && !b.hiring_automatic && (b.personal_count || 0) < crew && now - last > 6 * 3600e3) hires.push(b.id);
      });
    return { renames, hires };
  }

  let expansionOpsBusy = false;
  async function runExpansionOps() {
    if (expansionOpsBusy || !CONFIG.vru.enabled) return;
    expansionOpsBusy = true;
    try {
      const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
      const done = storage.get('expansion_ops') || { hired: {} };
      const { renames, hires } = planExpansionOps(buildings, vehicles, Date.now(), done);
      for (const r of renames) await renameVehicle(r.id, r.to).catch((e) => log('rename failed', e));
      for (const id of hires) {
        done.hired[id] = Date.now();
        if (CONFIG.vru.autoHireDays) await fetch(`/buildings/${id}/hire_do/${CONFIG.vru.autoHireDays}`, { credentials: 'include' }).catch(() => {});
      }
      if (hires.length) storage.set('expansion_ops', done);
      if (renames.length || hires.length) log(`Police/ambulance: ${renames.length} renamed, ${hires.length} hiring started`);
    } catch (e) {
      log('expansion ops', e);
    } finally {
      expansionOpsBusy = false;
    }
  }

  function startExpansionOps() {
    setTimeout(runExpansionOps, 5000);
    setInterval(runExpansionOps, 5 * 60e3);
  }

  /**
   * Costs read from the game itself (building page of a police bureau, Dec 2026). Vehicle slots: a new bureau holds 1 vehicle;
   * "level" adds more (Groot politiebureau +10 slots, only 1 per 10 bureaus).
   */
  const EXPANSION_COSTS = {
    levels: [['1', 10000], ['2', 60000], ['3', 160000], ['4', 260000], ['5', 360000]],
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

  function renderExpansionCosts() {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<small>
      <b>Per politiebureau verder uitbreiden</b> (kosten uit het spel):<br>
      Level omhoog (meer voertuigplekken): ${EXPANSION_COSTS.levels.map(([l, c]) => `level ${l} ${formatCredits(c)}`).join(' · ')}<br>
      ${EXPANSION_COSTS.vehicles.map(([n, p, note]) => `• <b>${escapeHtml(n)}</b> ${p} <span class="text-muted">(${escapeHtml(note)})</span>`).join('<br>')}<br>
      <span class="text-muted">Uitbreidingen: ${escapeHtml(EXPANSION_COSTS.extensions)}.</span></small>`;
    return wrap;
  }
