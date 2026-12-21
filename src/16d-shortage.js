  /* ------------------------------------------------------------------ */
  /* Shortage-driven advice: unique vehicles that open missions wait for  */
  /* ------------------------------------------------------------------ */

  // Shop prices (credits) read from the vehicle shop, Dec 2026; other kinds fall back to an estimate
  const SHORTAGE_PRICE = { mobile_command_vehicles: 25500, elw3: 27500, water_tankers: 17000, gwmess: 18300, hazmat_vehicles: 19200, spokesman: 15000, diver_units: 10000, diver_trailer: 9000 };
  // Education the shop names for the vehicle (blue bar); null = none needed, anyone can drive it (WT/SL)
  const SHORTAGE_TRAINING = {
    mobile_command_vehicles: 'Hoofd Officier van Dienst - Brandweer (brandweeracademie)',
    elw3: 'Brandweerchauffeur-zwaar (brandweeracademie)',
    hazmat_vehicles: 'Adviseur Gevaarlijke Stoffen (brandweeracademie)',
    gwmess: 'Verkenningseenheid Brandweer (brandweeracademie)',
    spokesman: 'Voorlichter (brandweeracademie)',
    diver_units: 'Duiker/Duikploegleider (brandweeracademie, bemanning min. 4)',
    diver_trailer: null,
    water_tankers: null,
  };
  const SHORTAGE_MIN_BY_KIND = { diver_trailer: 1 }; // cheap trailer that one mission waits for forever: buy at once
  const SHORTAGE_MIN_WAITING = 3; // at least this many open missions must wait for the same kind
  const SHORTAGE_MAX_EXTRA = 6;
// Kinds that can only be bought at a station that has this building extension (STATION_EXTENSIONS typeId; 6 = Waterongevallenbestrijding, 400.000)
const SHORTAGE_EXTENSION = { diver_units: 6, diver_trailer: 6 };

  /**
   * Kinds of fire vehicles that several open missions wait for while you own fewer than that. The realistic VRU set
   * (2 HOvD, 2 CO) is not enough for the game: each mission that misses one keeps all its other vehicles standing there.
   * Returns plan steps (kind 'special', same shape as the expansion steps). Pure.
   */
  function shortageSteps(missions, vehicles, buildings, stationOf = (v) => v.building_id, stats7 = {}) {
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
    const stations = buildings.filter((b) => b.building_type === BUILDING.FIRE || b.building_type === BUILDING.FIRE_SMALL);
    const freeSlotsOf = (b) => Math.max(0, (b.level || 0) + 1 - vehicles.filter((v) => v.building_id === b.id).length);
    const parking = {
      stations,
      free: stations.reduce((n, b) => n + freeSlotsOf(b), 0),
      withFree: [...stations].sort((x, y) => freeSlotsOf(y) - freeSlotsOf(x))[0],
      levelHost: [...stations].filter((b) => !b.small_building && (b.level || 0) < 23).sort((x, y) => (x.level || 0) - (y.level || 0))[0],
      levelsUsed: 0,
      claimed: {}, // building id -> free slots already used by an earlier step (extension stations)
      extLevels: {}, // building id -> levels already added by an earlier step (extension stations)
    };
    return Object.entries(waiting)
      .filter(([k, n]) => n >= (SHORTAGE_MIN_BY_KIND[k] || SHORTAGE_MIN_WAITING) && n > (owned[k] || 0))
      .map(([k, n]) => {
        const extra = Math.min(SHORTAGE_MAX_EXTRA, n - (owned[k] || 0));
        const label = DISPATCH_CATEGORIES[k]?.label || k;
        // Parking is shared by all steps: free slots are used up in plan order, then one station levels up (100.000 per level)
        const ext = SHORTAGE_EXTENSION[k] ? STATION_EXTENSIONS.find((e) => e.typeId === SHORTAGE_EXTENSION[k]) : null;
        const extHosts = ext ? stations.filter((b) => (b.extensions || []).some((e) => e.type_id === ext.typeId)) : [];
        let host;
        let levelHost;
        let levelsNeeded;
        let levelBase;
        let extCost = 0;
        if (ext && extHosts.length) {
          // Only stations that already have the extension: no 400.000 again, and use their free slots first
          const room = (b) => Math.max(0, freeSlotsOf(b) - (parking.claimed[b.id] || 0));
          const freeHere = extHosts.reduce((n, b) => n + room(b), 0);
          levelsNeeded = Math.max(0, extra - freeHere);
          levelHost = extHosts.filter((b) => !b.small_building && (b.level || 0) < 23).sort((x, y) => (x.level || 0) - (y.level || 0))[0];
          host = extHosts.find((b) => room(b) > 0) || levelHost || extHosts[0];
          let take = Math.min(extra, freeHere);
          extHosts.forEach((b) => {
            const t = Math.min(take, room(b));
            if (t > 0) parking.claimed[b.id] = (parking.claimed[b.id] || 0) + t;
            take -= t;
          });
          parking.free = Math.max(0, parking.free - Math.min(extra, freeHere));
          levelBase = levelHost ? (levelHost.level || 0) + (parking.extLevels[levelHost.id] || 0) : 0;
          if (levelHost) parking.extLevels[levelHost.id] = (parking.extLevels[levelHost.id] || 0) + levelsNeeded;
        } else {
          levelsNeeded = Math.max(0, extra - parking.free);
          parking.free = Math.max(0, parking.free - extra);
          host = parking.withFree && freeSlotsOf(parking.withFree) > 0 && levelsNeeded === 0 ? parking.withFree : parking.levelHost || parking.stations[0];
          levelHost = parking.levelHost;
          levelBase = (levelHost?.level || 0) + parking.levelsUsed;
          parking.levelsUsed += levelsNeeded;
          if (ext) extCost = ext.price; // nobody has the extension yet: it has to be bought first
        }
        let levelCost = 0;
        for (let i = 0; i < levelsNeeded && levelHost; i++) levelCost += levelStepPrice(levelBase + i);
        const levelNote = levelsNeeded && levelHost
          ? ` · ⚠️ ${ext && extHosts.length ? 'de kazernes met de uitbreiding' : 'alle kazernes'} zitten vol: eerst ${levelsNeeded}× level omhoog op ${shortPost(levelHost.caption)} (level ${levelBase} → ${levelBase + levelsNeeded}, ${formatCredits(levelCost)})`
          : levelsNeeded && ext && extHosts.length
            ? ' · ⚠️ de kazernes met de uitbreiding zitten vol en kunnen niet verder uitbouwen'
            : '';
        const extNote = extCost ? ` · 🏗️ eerst uitbreiding ${ext.name} op ${shortPost(host?.caption || '')} (${formatCredits(extCost)})` : ext && extHosts.length ? ` · ✅ ${ext.name} al aanwezig op ${shortPost(host?.caption || '')}` : '';
        return {
          tier: 1, kind: 'special', key: 'fire', shortage: true, icon: '🚨', title: `Tekort ${label}`, b: host,
          value: 20 + 8 * n + Math.min(40, (locked[k] || 0) / 2), cost: extra * SHORTAGE_PRICE[k] + levelCost + extCost,
          action: `${extra} extra ${label} kopen${levelsNeeded ? ` (+ ${levelsNeeded}× kazerne uitbouwen)` : ''}${extCost ? ' (+ uitbreiding)' : ''}`,
          why: `${n} meldingen (open of de laatste 7 dagen) misten een ${label} en je hebt er ${owned[k] || 0}: ${locked[k] || 0} voertuigen staan daardoor vast · ${formatCredits(SHORTAGE_PRICE[k])} per stuk · ${SHORTAGE_TRAINING[k] ? `🎓 ${SHORTAGE_TRAINING[k]}: eerst personeel opleiden` : (k === 'diver_trailer' ? '🔗 aanhanger: hangt achter een WO of TS 8/9, geen eigen bemanning' : '👷 geen speciale opleiding nodig')}${levelNote}${extNote}`,
          url: host ? (levelsNeeded && levelHost ? `/buildings/${levelHost.id}/expand` : `/buildings/${host.id}/vehicles/new`) : '/',
        };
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
