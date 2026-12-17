  /* ------------------------------------------------------------------ */
  /* Shortage-driven advice: unique vehicles that open missions wait for  */
  /* ------------------------------------------------------------------ */

  // Shop prices (credits) read from the vehicle shop, Dec 2026; other kinds fall back to an estimate
  const SHORTAGE_PRICE = { mobile_command_vehicles: 25500, elw3: 27500 };
  const SHORTAGE_TRAINING = { mobile_command_vehicles: 'Hoofd Officier van Dienst - Brandweer (brandweeracademie)', elw3: 'speciale opleiding (zie de winkel)' };
  const SHORTAGE_MIN_WAITING = 3; // at least this many open missions must wait for the same kind
  const SHORTAGE_MAX_EXTRA = 6;

  /**
   * Kinds of fire vehicles that several open missions wait for while you own fewer than that. The realistic VRU set
   * (2 HOvD, 2 CO) is not enough for the game: each mission that misses one keeps all its other vehicles standing there.
   * Returns plan steps (kind 'special', same shape as the expansion steps). Pure.
   */
  function shortageSteps(missions, vehicles, buildings, stationOf = (v) => v.building_id) {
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
    return Object.entries(waiting)
      .filter(([k, n]) => n >= SHORTAGE_MIN_WAITING && n > (owned[k] || 0))
      .map(([k, n]) => {
        const extra = Math.min(SHORTAGE_MAX_EXTRA, n - (owned[k] || 0));
        const label = DISPATCH_CATEGORIES[k]?.label || k;
        const home = vehicles.find((v) => vehicleCategories(v).includes(k));
        const host = buildings.find((b) => b.id === (home && stationOf(home))) || buildings.find((b) => b.building_type === BUILDING.FIRE);
        return {
          tier: 1, kind: 'special', key: 'fire', icon: '🚨', title: `Tekort ${label}`, b: host,
          value: 20 + 8 * n + Math.min(40, (locked[k] || 0) / 2), cost: extra * SHORTAGE_PRICE[k],
          action: `${extra} extra ${label} kopen`,
          why: `${n} open meldingen wachten op een ${label} en je hebt er ${owned[k] || 0}: ${locked[k] || 0} voertuigen staan daardoor vast · ${formatCredits(SHORTAGE_PRICE[k])} per stuk · 🎓 ${SHORTAGE_TRAINING[k]}: eerst personeel opleiden`,
          url: host ? `/buildings/${host.id}/vehicles/new` : '/',
        };
      });
  }
