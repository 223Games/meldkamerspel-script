  /* ------------------------------------------------------------------ */
  /* Fire vehicles that do not belong to a post's official VRU list      */
  /* (a DA-VL in De Bilt, a DB-VI in Oudewater): give them a fitting name */
  /* ------------------------------------------------------------------ */

  // Specialist kinds that get a call sign "09-<post><suffix>" like the VRU's own (09-0497 CO, 09-0289 VEB, 09-5129 AGS)
  const FIRE_SPECIALIST_TYPES = new Set([3, 19, 24, 31, 5, 11, 56, 10, 34, 153, 154, 155]);
  // WOA (Waterongevallenaanhanger): its game type id is not known up front, so it is recognised by its caption
  const isWoaCaption = (caption) => /\bWOA\b|Waterongevallenaanhanger/i.test(caption || '');
  // Suffix guesses for kinds nobody named yet: continues the VRU's trailer numbering (DB-RI 67, RIA 68 → DB-VI 69)
  const FIRE_SUFFIX_GUESS = { ...SPECIALIST_SUFFIX, 3: '01', 10: '62', 34: '69', 153: '67', 154: '68', 155: '69', woa: '70' };

  /** Most used call-sign suffix per vehicle type, learned from vehicles that already have a VRU name on their own post. Pure. */
  function learnSuffixes(buildings, vehicles) {
    const codeOf = Object.fromEntries(buildings.map((b) => [b.id, stationCodeFromName(b.caption)]));
    const counts = {};
    vehicles.forEach((v) => {
      const m = (v.caption || '').match(/09-(\d{2})(\d{2})\b/);
      if (!m || m[1] !== codeOf[v.building_id]) return;
      const byType = (counts[v.vehicle_type] ||= {});
      byType[m[2]] = (byType[m[2]] || 0) + 1;
    });
    return Object.fromEntries(
      Object.entries(counts).map(([type, bySuffix]) => [type, Object.entries(bySuffix).sort((a, b) => b[1] - a[1])[0][0]]),
    );
  }

  /**
   * Renames for unnamed specialist vehicles on fire posts. `to` = "BRW 09-0895 VL": post number + the suffix this kind
   * already uses elsewhere (else the VRU table / a guess); a taken number moves up by one. Pure.
   */
  function planFireRenames(buildings, vehicles) {
    const suffixes = { ...FIRE_SUFFIX_GUESS, ...learnSuffixes(buildings, vehicles) };
    const posts = Object.fromEntries(buildings.filter((b) => b.building_type === BUILDING.FIRE || b.building_type === BUILDING.FIRE_SMALL).map((b) => [b.id, stationCodeFromName(b.caption)]));
    const used = new Set(vehicles.map((v) => (v.caption || '').match(/09-(\d{4})\b/)?.[1]).filter(Boolean));
    const plan = [];
    vehicles
      .filter((v) => (FIRE_SPECIALIST_TYPES.has(v.vehicle_type) || isWoaCaption(v.caption)) && posts[v.building_id] && !/09-\d{4}/.test(v.caption || ''))
      .forEach((v) => {
        const code = posts[v.building_id];
        const woa = isWoaCaption(v.caption);
        let n = parseInt(woa ? suffixes.woa : suffixes[v.vehicle_type], 10);
        if (!Number.isFinite(n)) return;
        while (n <= 99 && used.has(`${code}${String(n).padStart(2, '0')}`)) n += 1;
        if (n > 99) return;
        const suffix = `${code}${String(n).padStart(2, '0')}`;
        used.add(suffix);
        const label = woa ? 'WOA' : labelOf(v.vehicle_type) || (v.caption || '').trim();
        plan.push({ id: v.id, from: v.caption, to: `${CONFIG.vru.prefix} 09-${suffix} ${label}`.trim() });
      });
    // Two vehicles with exactly the same call sign (a bought AL and HW both got "09-0952 AL"): the newer one moves up to the next free number
    const firstOf = new Map();
    [...vehicles].sort((a, b) => a.id - b.id).forEach((v) => {
      const m = (v.caption || '').match(/^(.*09-)(\d{2})(\d{2})\b(.*)$/);
      if (!m || !posts[v.building_id] || m[2] !== posts[v.building_id]) return;
      const key = `${m[2]}${m[3]}`;
      if (!firstOf.has(key)) return firstOf.set(key, v.id);
      let n = parseInt(m[3], 10) + 1;
      while (n <= 99 && used.has(`${m[2]}${String(n).padStart(2, '0')}`)) n += 1;
      if (n > 99) return;
      const suffix = `${m[2]}${String(n).padStart(2, '0')}`;
      used.add(suffix);
      firstOf.set(suffix, v.id);
      plan.push({ id: v.id, from: v.caption, to: `${m[1]}${suffix}${m[4]}` });
    });
    return plan;
  }

  async function runFireNaming() {
    if (!CONFIG.vru.enabled || !setting('autoFireNames')) return;
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles', { fresh: true })]);
    const plan = planFireRenames(buildings, vehicles);
    for (const r of plan) {
      if (await renameVehicle(r.id, r.to).catch(() => false)) {
        activityNote('Brandweer-namen', `${r.from.trim()} → ${r.to}`);
        showToast(`🏷️ Hernoemd: ${escapeHtml(r.from.trim())} → <b>${escapeHtml(r.to)}</b>`);
      }
    }
  }
