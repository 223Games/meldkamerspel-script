  /* ------------------------------------------------------------------ */
  /* Shortage-driven advice: unique vehicles that open missions wait for  */
  /* ------------------------------------------------------------------ */

  // Shop prices (credits) read from the vehicle shop, Dec 2026; other kinds fall back to an estimate
  const SHORTAGE_PRICE = { platform_trucks: 10000, mobile_command_vehicles: 25500, elw3: 27500, water_tankers: 17000, gwmess: 18300, hazmat_vehicles: 19200, spokesman: 15000, diver_units: 10000, diver_trailer: 9000, thatched_firefighting: 31000, livestock_hoist: 31000 };
  // DB-RI and DB-VI are bought together with their trailer (RIA / VIA, 6.000 each): 25.000 + 6.000 per set, 2 parking slots
  const SHORTAGE_TRAILER = { thatched_firefighting: 'RIA', livestock_hoist: 'VIA' };
  const SHORTAGE_SLOTS = { thatched_firefighting: 2, livestock_hoist: 2 };
  // Education the shop names for the vehicle (blue bar); null = none needed, anyone can drive it (WT/SL)
  const SHORTAGE_TRAINING = {
    platform_trucks: null,
    mobile_command_vehicles: 'Hoofd Officier van Dienst - Brandweer (brandweeracademie)',
    elw3: 'Brandweerchauffeur-zwaar (brandweeracademie)',
    hazmat_vehicles: 'Adviseur Gevaarlijke Stoffen (brandweeracademie)',
    gwmess: 'Verkenningseenheid Brandweer (brandweeracademie)',
    spokesman: 'Voorlichter (brandweeracademie)',
    diver_units: 'Duiker/Duikploegleider (brandweeracademie, bemanning min. 4)',
    diver_trailer: null,
    water_tankers: null,
    thatched_firefighting: 'Specialist Rietdakbrandbestrijder (brandweeracademie, min. 2 personen)',
    livestock_hoist: 'Veeredder (brandweeracademie, min. 4 personen)',
  };
  const SHORTAGE_MIN_BY_KIND = { diver_trailer: 1 }; // cheap trailer that one mission waits for forever: buy at once
  const SHORTAGE_MIN_WAITING = 3; // at least this many open missions must wait for the same kind
  const SHORTAGE_MAX_EXTRA = 2; // per kind per round; the advice is recalculated after every purchase
  // Kinds that can only be bought at a station that has this building extension (STATION_EXTENSIONS typeId; 6 = Waterongevallenbestrijding, 400.000)
  const SHORTAGE_EXTENSION = { diver_units: 6, diver_trailer: 6, thatched_firefighting: 26, livestock_hoist: 27 };

  const SMALL_STATION_MAX_LEVEL = 5; // a "klein" post stops at level 5 (Bilthoven: no Uitbouwen option left), a normal one goes much higher
  const maxLevelOf = (b) => (b.small_building ? SMALL_STATION_MAX_LEVEL : 23);

  /**
   * Where people are already trained for a shortage kind: { kind: [{ station, trained, spare, crewPer }] }. `spare` = trained
   * people of that post minus what the vehicles there already need of that education; `crewPer` = minimum crew of one new
   * vehicle (at least 1). Needs the personnel analysis (people with education keys). Pure.
   */
  function shortageTrained(personnel, vehicles) {
    const out = {};
    if (!personnel?.keyOf || !personnel.people) return out;
    Object.entries(SHORTAGE_TRAINING).forEach(([kind, label]) => {
      if (!label) return;
      const sample = vehicles.find((v) => vehicleCategories(v).includes(kind));
      // The shop's education text of an owned vehicle of this kind (exactly what the transfer lists use); else the text we know
      const key = personnel.keyOf(personnel.typeInfo?.[sample?.vehicle_type]?.education) || personnel.keyOf(label.replace(/\s*\(.*$/, '').trim());
      if (!key) return;
      const crewPer = Math.max(1, personnel.typeInfo?.[sample?.vehicle_type]?.minCrew || 1);
      out[kind] = (personnel.stations || [])
        .map((station) => {
          const trained = personnel.people.filter((p) => p.buildingId === station.id && p.keys.includes(key)).length;
          const used = vehicles
            .filter((v) => v.building_id === station.id && personnel.keyOf(personnel.typeInfo?.[v.vehicle_type]?.education) === key)
            .reduce((n, v) => n + Math.max(1, personnel.typeInfo?.[v.vehicle_type]?.minCrew || 1), 0);
          return { station, trained, spare: Math.max(0, trained - used), crewPer };
        })
        .filter((r) => r.spare >= crewPer);
    });
    return out;
  }

  /**
   * Kinds of fire vehicles that several open missions wait for while you own fewer than that. The realistic VRU set
   * (2 HOvD, 2 CO) is not enough for the game: each mission that misses one keeps all its other vehicles standing there.
   * `trained` (see shortageTrained): posts that already have trained people come first, so no new course is needed there;
   * each such post gets its own step (free slot, or level up that post, then buy there). Returns plan steps (kind
   * 'special', same shape as the expansion steps). Pure.
   */
  function shortageSteps(missions, vehicles, buildings, stationOf = (v) => v.building_id, stats7 = {}, trained = {}) {
    const owned = {};
    vehicles.forEach((v) => vehicleCategories(v).forEach((k) => (owned[k] = (owned[k] || 0) + 1)));
    const waiting = {};
    const locked = {};
    const scene = sceneCounts(vehicles);
    missions
      .filter((m) => m.state !== 'green' && m.missing)
      .forEach((m) =>
        Object.entries(m.missing.missing || {}).forEach(([k, n]) => {
          if (!(n > 0) || !(k in SHORTAGE_PRICE)) return;
          waiting[k] = (waiting[k] || 0) + 1;
          locked[k] = (locked[k] || 0) + (scene[m.id] || 0);
        }),
      );
    // Kinds you were short of repeatedly in the last 7 days count too, also when nothing waits for them right now
    Object.keys(SHORTAGE_PRICE).forEach((k) => {
      const m7 = stats7[k]?.missions || 0;
      if (m7 >= (SHORTAGE_MIN_BY_KIND[k] || SHORTAGE_MIN_WAITING) && m7 > (waiting[k] || 0)) waiting[k] = m7;
    });
    // Busy-based shortage: nearly all of a kind are out (long incidents, exercises) while several open missions still miss it.
    // The count above cannot see that (12 AL and 12 missions look balanced), so add a small step: at most +2 per round.
    const openCount = {};
    const freeOwned = {};
    missions.filter((m) => m.state !== 'green' && m.missing).forEach((m) => Object.entries(m.missing.missing || {}).forEach(([k, n]) => n > 0 && (openCount[k] = (openCount[k] || 0) + 1)));
    vehicles.filter((v) => FREE_FMS.has(v.fms_real) && isStaffed(v)).forEach((v) => vehicleCategories(v).forEach((k) => (freeOwned[k] = (freeOwned[k] || 0) + 1)));
    const busyExtra = {};
    Object.keys(SHORTAGE_PRICE).forEach((k) => {
      if (!owned[k] || (openCount[k] || 0) < (SHORTAGE_MIN_BY_KIND[k] || SHORTAGE_MIN_WAITING) || (freeOwned[k] || 0) > Math.floor(owned[k] * 0.1)) return;
      busyExtra[k] = Math.min(2, Math.ceil(openCount[k] / 4));
      if (owned[k] + busyExtra[k] > (waiting[k] || 0)) waiting[k] = owned[k] + busyExtra[k];
    });
    const stations = buildings.filter((b) => b.building_type === BUILDING.FIRE || b.building_type === BUILDING.FIRE_SMALL);
    const claimed = {}; // building id -> free slots already used by an earlier step
    const extLevels = {}; // building id -> levels already added by an earlier step
    const roomOf = (b) => Math.max(0, (b.level || 0) + 1 - vehicles.filter((v) => v.building_id === b.id).length - (claimed[b.id] || 0));
    const levelsLeft = (b) => Math.max(0, maxLevelOf(b) - (b.level || 0) - (extLevels[b.id] || 0));
    const levelPriceFor = (b, n) => {
      let cost = 0;
      for (let i = 0; i < n; i++) cost += levelStepPrice((b.level || 0) + (extLevels[b.id] || 0) + i);
      return cost;
    };
    /** Takes `count` vehicles at `b`: free slots first, then levels. Returns { count, levels, levelCost } (count may be lower than asked). */
    const takeAt = (b, count) => {
      const room = roomOf(b);
      const levels = Math.min(Math.max(0, count - room), levelsLeft(b));
      const got = Math.min(count, room + levels);
      if (got <= 0) return { count: 0, levels: 0, levelCost: 0 };
      const levelCost = levelPriceFor(b, levels);
      claimed[b.id] = (claimed[b.id] || 0) + Math.min(got, room);
      extLevels[b.id] = (extLevels[b.id] || 0) + levels;
      return { count: got, levels, levelCost };
    };
    const extBought = {}; // `${building id}:${extension type}` or extension type -> already counted in an earlier step
    return Object.entries(waiting)
      .filter(([k, n]) => n >= (SHORTAGE_MIN_BY_KIND[k] || SHORTAGE_MIN_WAITING) && n > (owned[k] || 0))
      .flatMap(([k, n]) => {
        const busyOnly = !!busyExtra[k] && n <= (owned[k] || 0) + busyExtra[k];
        let remaining = Math.min(busyOnly ? busyExtra[k] : SHORTAGE_MAX_EXTRA, n - (owned[k] || 0));
        const label = DISPATCH_CATEGORIES[k]?.label || k;
        const ext = SHORTAGE_EXTENSION[k] ? [...STATION_EXTENSIONS, ...PLAN_EXTENSIONS].find((e) => e.typeId === SHORTAGE_EXTENSION[k]) : null;
        const slots = SHORTAGE_SLOTS[k] || 1;
        const trailer = SHORTAGE_TRAILER[k];
        const hasExt = (b) => !!ext && (b.extensions || []).some((e) => e.type_id === ext.typeId);
        const value = 20 + 8 * n + Math.min(40, (locked[k] || 0) / 2);
        const why = busyOnly ? `${openCount[k]} open meldingen missen een ${label}; van je ${owned[k]} zijn er ${freeOwned[k] || 0} vrij, de rest is bezet: ${locked[k] || 0} voertuigen staan daardoor vast · ${formatCredits(SHORTAGE_PRICE[k])} per stuk` : `${n} meldingen (open of de laatste 7 dagen) misten een ${label} en je hebt er ${owned[k] || 0}: ${locked[k] || 0} voertuigen staan daardoor vast · ${formatCredits(SHORTAGE_PRICE[k])} per stuk`;
        const steps = [];
        const push = (host, count, levels, levelCost, extCost, note, urlHost = host) =>
          steps.push({
            tier: 1, kind: 'special', key: 'fire', shortage: true, icon: '🚨', title: `Tekort ${label}`, b: host, value,
            cost: count * SHORTAGE_PRICE[k] + levelCost + extCost,
            action: `${count} extra ${label}${trailer ? ` + ${trailer}` : ''} kopen${levels ? ` (+ ${levels}× kazerne uitbouwen)` : ''}${extCost ? ' (+ uitbreiding)' : ''}`,
            why: `${why} · ${note}`,
            url: urlHost ? (levels ? `/buildings/${urlHost.id}/expand` : `/buildings/${urlHost.id}/vehicles/new`) : '/',
          });
        // 1. Posts where people are already trained for it: no new course, buy (and level up) right there
        (trained[k] || [])
          .map((t) => ({ ...t, b: stations.find((s) => s.id === t.station.id) }))
          .filter((t) => t.b)
          .sort((x, y) => Number(hasExt(y.b)) - Number(hasExt(x.b)) || Number(roomOf(y.b) > 0) - Number(roomOf(x.b) > 0) || y.spare - x.spare || (x.b.level || 0) - (y.b.level || 0))
          .forEach((t) => {
            if (remaining <= 0) return;
            const got = takeAt(t.b, Math.min(remaining, Math.floor(t.spare / t.crewPer)) * slots);
            const units = Math.floor(got.count / slots);
            if (!units) return;
            remaining -= units;
            // The extension is bought once per post, at the first step there
            const extKey = ext ? `${t.b.id}:${ext.typeId}` : '';
            const extCost = ext && !hasExt(t.b) && !extBought[extKey] ? ext.price : 0;
            if (extCost) extBought[extKey] = true;
            push(t.b, units, got.levels, got.levelCost, extCost, `🎓 al ${t.trained} opgeleid op ${shortPost(t.b.caption)}${extCost ? ` · 🏗️ daar eerst uitbreiding ${ext.name} (${formatCredits(extCost)})` : ext && !hasExt(t.b) ? ` · uitbreiding ${ext.name} volgt in een eerdere stap` : ''}${got.levels ? ` · kazerne daar eerst uitbouwen (level ${(t.b.level || 0) + (extLevels[t.b.id] || 0) - got.levels} → ${(t.b.level || 0) + (extLevels[t.b.id] || 0)}, ${formatCredits(got.levelCost)})` : ' · er is nog plek'}`);
          });
        if (remaining <= 0) return steps;
        // 2. The rest: a post with the needed building extension (WO/WOA), else any post with room, else level one up
        const pool = ext ? stations.filter(hasExt) : stations;
        let extCost = 0;
        let host;
        let levels = 0;
        let levelCost = 0;
        let note = '';
        if (ext && !pool.length) {
          // nobody has the extension yet: it has to be bought first
          host = [...stations].sort((x, y) => roomOf(y) - roomOf(x))[0];
          extCost = extBought[ext.typeId] ? 0 : ext.price;
          extBought[ext.typeId] = true;
          const got = takeAt(host, remaining * slots);
          levels = got.levels;
          levelCost = got.levelCost;
          note = `🏗️ eerst uitbreiding ${ext.name} op ${shortPost(host?.caption || '')} (${formatCredits(extCost)})`;
        } else {
          const candidates = (pool.length ? pool : stations).filter((b) => roomOf(b) > 0 || levelsLeft(b) > 0);
          host = candidates.sort((x, y) => Number(roomOf(y) > 0) - Number(roomOf(x) > 0) || (x.level || 0) - (y.level || 0))[0] || stations[0];
          const got = host ? takeAt(host, remaining * slots) : { count: 0, levels: 0, levelCost: 0 };
          levels = got.levels;
          levelCost = got.levelCost;
          if (ext) note = `✅ ${ext.name} al aanwezig op ${shortPost(host?.caption || '')}`;
        }
        const training = SHORTAGE_TRAINING[k] ? `🎓 ${SHORTAGE_TRAINING[k]}: eerst personeel opleiden` : k === 'diver_trailer' ? '🔗 aanhanger: hangt achter een WO of TS 8/9, geen eigen bemanning' : '👷 geen speciale opleiding nodig';
        const levelNote = levels && host ? `⚠️ ${ext ? 'de kazernes met de uitbreiding' : 'alle kazernes'} zitten vol: eerst ${levels}× level omhoog op ${shortPost(host.caption)} (${formatCredits(levelCost)})` : '';
        push(host, remaining, levels, levelCost, extCost, [training, levelNote, note].filter(Boolean).join(' · '));
        return steps;
      });
  }

  /**
   * Per category you were short of in the last 7 days: how many missions, what you own and at which posts, and which
   * OPEN missions miss it right now. Pure (vehicles, buildings and missions are passed in).
   */
  function shortageOverview(stats, vehicles, buildings, missions) {
    const name = Object.fromEntries(buildings.map((b) => [b.id, b.caption]));
    return Object.entries(stats)
      .map(([cat, st]) => {
        const mine = vehicles.filter((v) => vehicleCategories(v).includes(cat));
        const perPost = {};
        mine.forEach((v) => (perPost[name[v.building_id] || '?'] = (perPost[name[v.building_id] || '?'] || 0) + 1));
        const open = missions
          .filter((m) => m.state !== 'green' && (m.missing?.missing?.[cat] || 0) > 0)
          .map((m) => ({ id: m.id, caption: m.caption, missing: m.missing.missing[cat] }));
        return { cat, label: shortageLabel(cat), full: SHORTAGE_NAMES[cat] || shortageLabel(cat), missions: st.missions, vehicles: st.vehicles, owned: mine.length, perPost, open };
      })
      .sort((a, b) => b.open.length - a.open.length || b.missions - a.missions);
  }

  async function renderShortageOverview(cell) {
    const [vehicles, buildings] = await Promise.all([fetchJson('/api/vehicles'), fetchJson('/api/buildings')]);
    const rows = shortageOverview(shortageStats(), vehicles, buildings, readMissionList('#mission_list'));
    if (!rows.length) {
      cell.textContent = 'geen';
      return;
    }
    const short = (c) => c.replace(/^BRW 09-/, '');
    cell.innerHTML = rows
      .map((r) => {
        const posts = Object.entries(r.perPost).map(([c, n]) => `${short(c)}${n > 1 ? ` (${n}×)` : ''}`).join(', ');
        const open = r.open.length ? `<br><small>🔴 nu open (${r.open.length}): ${r.open.slice(0, 6).map((m) => `${escapeHtml(m.caption)}${m.missing > 1 ? ` (${m.missing}×)` : ''}`).join(' · ')}${r.open.length > 6 ? ' …' : ''}</small>` : '';
        return `<div style="margin-bottom:4px"><b>${escapeHtml(r.label)}</b> ${r.missions}× <small class="text-muted">(${escapeHtml(r.full)}) · jij hebt er ${r.owned}${posts ? `: ${escapeHtml(posts)}` : ''}</small>${open}</div>`;
      })
      .join('');
  }
