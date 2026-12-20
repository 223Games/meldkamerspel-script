  /* ------------------------------------------------------------------ */
  /* Police + ambulance: balance staff and vehicles between posts         */
  /* (same idea as the fire "Herverdelen", without the VRU numbering)      */
  /* ------------------------------------------------------------------ */

  const PA_CREW = 2; // basic police car / ambulance crew
  const PA_MIN_SOURCE = 10; // the game leaves at least this many people at the source post (same rule as for fire)

  /**
   * Pure. rows: [{ id, caption, kind: 'police'|'ambulance', slots, cars: [{id, caption}], staff: [{id, name, free, trained}] }].
   * 1) Staff: posts that have fewer people than 2 per vehicle get FREE untrained people from posts of the same kind that keep
   *    their own need and the minimum of 10 (every person is one of the weekly transfers).
   * 2) Vehicles: a post that is still short moves a basic car to a post of the same kind with a free parking slot and
   *    at least 2 spare people.
   * Returns { transfers: [{from, to, people}], moves: [{vehicle, from, to}], missing: [{post, missing}] }.
   */
  function planPaBalance(rows, remaining = 0) {
    const transfers = [];
    const moves = [];
    const missing = [];
    let left = remaining;
    ['police', 'ambulance'].forEach((kind) => {
      const posts = rows
        .filter((r) => r.kind === kind)
        .map((r) => ({ ...r, staff: [...r.staff], cars: [...r.cars], gave: new Set() }));
      const need = (p) => p.cars.length * PA_CREW;
      const deficit = (p) => Math.max(0, need(p) - p.staff.length);
      const spare = (p) => Math.max(0, p.staff.length - Math.max(need(p), PA_MIN_SOURCE));
      const movable = (p) => p.staff.filter((x) => x.free && !x.trained && !p.gave.has(x.id));

      [...posts].filter((p) => deficit(p) > 0).sort((a, b) => deficit(b) - deficit(a)).forEach((target) => {
        [...posts].filter((d) => d !== target && spare(d) > 0 && movable(d).length).sort((a, b) => spare(b) - spare(a)).forEach((donor) => {
          const n = Math.min(deficit(target), spare(donor), movable(donor).length, left);
          if (n <= 0) return;
          const people = movable(donor).slice(0, n);
          people.forEach((p) => donor.gave.add(p.id));
          donor.staff = donor.staff.filter((x) => !donor.gave.has(x.id));
          target.staff.push(...people);
          left -= n;
          transfers.push({ from: donor, to: target, people });
        });
      });

      // Still short: move a basic car to a post with a free slot and spare people
      [...posts].filter((p) => deficit(p) > 0).sort((a, b) => deficit(b) - deficit(a)).forEach((src) => {
        while (deficit(src) > 0 && src.cars.length > 1) {
          const dest = posts.find((d) => d !== src && d.cars.length < d.slots && d.staff.length - need(d) >= PA_CREW);
          const car = [...src.cars].reverse().find((c) => /Noodhulp|NH-O|Ambulance|\bNHT\b/i.test(c.caption || ''));
          if (!dest || !car) break;
          src.cars = src.cars.filter((c) => c !== car);
          dest.cars.push(car);
          moves.push({ vehicle: car, from: src, to: dest });
        }
        if (deficit(src) > 0) missing.push({ post: src, missing: deficit(src) });
      });
    });
    return { transfers, moves, missing };
  }

  async function loadPaRows() {
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
    const posts = buildings.filter((b) => EXPANSION_TYPES[b.building_type] === 'police' || EXPANSION_TYPES[b.building_type] === 'ambulance');
    const staff = await Promise.all(posts.map((b) => loadStationPersonnel(b, vehicles)));
    return posts.map((b, i) => ({
      id: b.id,
      caption: b.caption,
      kind: EXPANSION_TYPES[b.building_type],
      slots: (b.level || 0) + 1,
      cars: vehicles.filter((v) => v.building_id === b.id).map((v) => ({ id: v.id, caption: v.caption })),
      staff: staff[i].map((p) => ({ id: p.id, name: p.name, free: !p.boundVehicleId, trained: p.keys.length > 0 })),
    }));
  }

  /** Card body: staff + vehicle balance for police and ambulance, with a button per proposal. */
  async function renderPaBalance() {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<em>Politie- en ambulanceposten controleren…</em>';
    (async () => {
      try {
        const rows = await loadPaRows();
        const info = await loadTransferInfo(rows[0].id);
        const plan = planPaBalance(rows, info.remaining);
        wrap.innerHTML = '';
        if (!plan.transfers.length && !plan.moves.length && !plan.missing.length) {
          wrap.innerHTML = '<em>Politie en ambulance: personeel en voertuigen staan goed verdeeld. ✅</em>';
          return;
        }
        const line = (html, ...b) => wrap.append(makeRow(html, ...b));
        const done = () => { invalidatePersonnel(); };
        plan.transfers.forEach((t) =>
          line(
            `➡️ <b>${t.people.length}</b> personeel <small class="text-muted">(vrij, zonder opleiding)</small> van <b>${shortPost(t.from.caption)}</b> naar <b>${shortPost(t.to.caption)}</b> ${t.to.kind === 'police' ? '🚔' : '🚑'}`,
            makeActionButton('Verplaats', () => transferPersonnel(t.to.id, t.people.map((p) => p.id)), { cls: 'btn-warning', onDone: done, confirmText: `${t.people.length} personeel (${t.people.map((p) => p.name).join(', ')}) van ${t.from.caption.trim()} naar ${t.to.caption.trim()} verplaatsen?\n\nDit kan NIET ongedaan worden. Elk persoon telt als een van je wekelijkse verplaatsingen (nog ${info.remaining}).` }),
          ),
        );
        plan.moves.forEach((m) =>
          line(
            `🔀 <b>${escapeHtml(m.vehicle.caption.trim())}</b> <small class="text-muted">· nu ${shortPost(m.from.caption)}</small><br><small>→ <b>${shortPost(m.to.caption)}</b> (daar is een plek en personeel over; hier is personeel tekort)</small>`,
            makeActionButton('Verplaats + hernoem', async () => { await moveVehicle(m.vehicle.id, m.to.id); await forceRenameExpansion(m.to.id).catch(() => 0); }, { cls: 'btn-warning', onDone: done, confirmText: `${m.vehicle.caption.trim()} verplaatsen naar ${m.to.caption.trim()}?` }),
          ),
        );
        plan.missing.forEach((x) => line(`⚠️ <b>${shortPost(x.post.caption)}</b><br><small>Nog ${x.missing} personeel tekort en niemand over: werf meer (zie Tekorten & werving).</small>`));
        if (info.remaining <= 0) line('<small class="text-muted">Geen verplaatsingen meer deze week; voorstellen voor personeel kunnen pas later.</small>');
      } catch (e) {
        wrap.textContent = `Politie/ambulance herverdelen mislukt: ${e.message}`;
      }
    })();
    return wrap;
  }

