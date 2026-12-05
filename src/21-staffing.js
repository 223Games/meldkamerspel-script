
  /* ------------------------------------------------------------------ */
  /* Staffing per post (fire, police, ambulance)                        */
  /* ------------------------------------------------------------------ */

  /**
   * Staffing per post: need = crew per vehicle (police/ambulance 2, fire 1 as a minimum).
   * `short` = fewer staff than vehicles (a vehicle cannot be alerted at all); `thin` = below the target but still 1 per vehicle.
   */
  function staffingStatus(buildings, vehicles) {
    const perCar = CREW_PER_VEHICLE;
    return buildings
      .filter((b) => perCar[b.building_type])
      .map((b) => {
        const cars = vehicles.filter((v) => v.building_id === b.id).length;
        const have = b.personal_count || 0;
        const need = cars * perCar[b.building_type];
        return { b, cars, have, need, missing: Math.max(0, need - have), short: have < cars };
      })
      .filter((r) => r.cars && r.missing > 0)
      .sort((x, y) => Number(y.short) - Number(x.short) || y.missing - x.missing);
  }

  /**
   * Posts (fire, police, ambulance) that own more vehicles than staff: those vehicles cannot be alerted
   * ("geen geschikt personeel"). Pure; returns HTML lines, worst shortage first.
   */
  function staffingLines(buildings, vehicles) {
    const types = new Set(STAFFED_BUILDINGS);
    return buildings
      .filter((b) => types.has(b.building_type))
      .map((b) => ({ b, cars: vehicles.filter((v) => v.building_id === b.id).length }))
      .filter((r) => r.cars > (r.b.personal_count || 0))
      .sort((x, y) => y.cars - (y.b.personal_count || 0) - (x.cars - (x.b.personal_count || 0)))
      .map(({ b, cars }) => {
        const hiring = b.hiring_phase ? `werving loopt (${b.hiring_phase}d), personeel komt geleidelijk` : '⚠️ werving staat uit, zet werven aan';
        return `👥 ${escapeHtml(b.caption.trim())}: ${b.personal_count || 0} personeel voor ${cars} voertuigen — ${hiring}.`;
      });
  }
