  /* ------------------------------------------------------------------ */
  /* One crew plan for every post (fire, police, ambulance)              */
  /* Fixed crew per vehicle: the right education first, topped up with    */
  /* untrained people, plus a reserve so a course never leaves a gap      */
  /* ------------------------------------------------------------------ */

  const CREW_RESERVE = 1; // extra people bound per vehicle when the post has enough staff
  const CREW_SPECIALIST_MIN = 1; // a vehicle that needs an education needs just one person with it

  /**
   * Crew plan for ONE post (pure). `people`: { id, name, keys[], boundVehicleId (null = free, >0 vehicle, -1 unknown), status }.
   * `vehicles`: { id, caption, base (crew the vehicle needs), max (seats), key (education key or null) }.
   * People in a course, or bound to a vehicle we do not manage, are never touched.
   * restructure=false: only free people are used and nobody is moved (for a vehicle that was just bought).
   * Returns { steps: [{ personId, name, from, to, caption }], perVehicle: [{ id, caption, now, final, base, short }], free } where
   * `to`/`from` are vehicle ids or null (null = becomes free).
   */
  function planPostCrew({ people, vehicles, reserve = CREW_RESERVE, restructure = true }) {
    const managed = new Set(vehicles.map((v) => v.id));
    const inCourse = (p) => /opleiding|school|cursus/i.test(p.status || '');
    // A free person must show as available: someone on a task or in transit is not offered on the vehicle's assignment page
    const available = (p) => p.boundVehicleId != null || !p.status || /beschikbaar/i.test(p.status);
    const usable = people.filter((p) => !inCourse(p) && available(p) && p.boundVehicleId !== -1 && (p.boundVehicleId == null || managed.has(p.boundVehicleId)));
    const movable = (p) => p.boundVehicleId == null || restructure;
    const final = new Map(vehicles.map((v) => [v.id, []]));
    const taken = new Set();
    const give = (v, p) => {
      final.get(v.id).push(p);
      taken.add(p.id);
    };
    const hasKey = (p, v) => !!v.key && p.keys.includes(v.key);
    // Preference when filling a slot: already here, then free untrained, free trained, moved untrained, moved trained
    const rank = (p, v) => (p.boundVehicleId === v.id ? 0 : p.boundVehicleId == null ? (p.keys.length ? 2 : 1) : p.keys.length ? 4 : 3);
    const pick = (v, filter) =>
      usable
        .filter((p) => !taken.has(p.id) && (p.boundVehicleId === v.id || movable(p)) && filter(p))
        .sort((a, b) => rank(a, v) - rank(b, v))[0];
    const order = [...vehicles].sort((a, b) => Number(!!b.key) - Number(!!a.key) || a.id - b.id);

    // 1. specialists: the person with the education first (already bound here, free, or taken from another vehicle)
    order
      .filter((v) => v.key)
      .forEach((v) => {
        for (let i = 0; i < Math.min(CREW_SPECIALIST_MIN, v.base); i += 1) {
          const p = pick(v, (x) => hasKey(x, v));
          if (p) give(v, p);
        }
      });
    // 2. everybody's base crew; trained people are kept for later (education-less slots take untrained people first)
    order.forEach((v) => {
      while (final.get(v.id).length < Math.min(v.base, v.max)) {
        const p = pick(v, () => true);
        if (!p) break;
        give(v, p);
      }
    });
    // 3. reserve: only people who are free (or already bound here), never taken from another vehicle
    if (reserve > 0) {
      order.forEach((v) => {
        const target = Math.min(v.max, v.base + reserve);
        while (final.get(v.id).length < target) {
          const p = pick(v, (x) => x.boundVehicleId == null || x.boundVehicleId === v.id);
          if (!p) break;
          give(v, p);
        }
      });
    }
    // Diff against now. A person who was bound here and is not needed in the final crew goes free again
    const steps = [];
    const caption = new Map(vehicles.map((v) => [v.id, v.caption]));
    usable.forEach((p) => {
      const to = [...final.entries()].find(([, list]) => list.includes(p))?.[0] ?? null;
      const from = p.boundVehicleId ?? null;
      if (to === from) return;
      if (to == null && !restructure) return;
      steps.push({ personId: p.id, name: p.name, from, to, caption: caption.get(to ?? from) || '' });
    });
    const perVehicle = vehicles.map((v) => ({
      id: v.id,
      caption: v.caption,
      now: people.filter((p) => p.boundVehicleId === v.id).length,
      final: final.get(v.id).length,
      base: v.base,
      short: Math.max(0, Math.min(v.base, v.max) - final.get(v.id).length),
    }));
    return { steps, perVehicle, free: usable.filter((p) => !taken.has(p.id) && p.boundVehicleId == null).length };
  }

  /** Vehicle spec for the crew plan, or null when we do not manage it (specials without a known education, vehicles on a mission). */
  function crewSpecOf(v, building, typeInfo, keyOf) {
    if (![1, 2, 6].includes(v.fms_real)) return null;
    if (building.building_type === BUILDING.FIRE) {
      const info = typeInfo[v.vehicle_type];
      if (!info) return null;
      if (!v.max_personnel_override && !info.maxCrew) return null; // trailers (VIA, RIA, WOA…) have no crew: nobody can be bound
      const max = v.max_personnel_override || info.maxCrew;
      const key = info.education ? keyOf(info.education) : null;
      if (info.education && !key) return null; // education unknown: leave it to the specialist plan
      return { id: v.id, caption: v.caption, base: Math.min(max, info.minCrew > 0 ? info.minCrew : max), max, key };
    }
    if (!BASIC_CREW_CAPTION.test(v.caption || '')) return null; // OvD-P, ME, drone…: specialist job
    const max = v.max_personnel_override || CREW_PER_VEHICLE[building.building_type] || 2;
    return { id: v.id, caption: v.caption, base: max, max, key: null };
  }

  /** Reads everything the crew plan needs (people per post, vehicle types, education keys). */
  async function loadCrewData(onlyBuildingIds = null) {
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings', { fresh: true }), fetchJson('/api/vehicles', { fresh: true })]);
    const posts = buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type) && (!onlyBuildingIds || onlyBuildingIds.has(b.id)));
    const fire = buildings.find((b) => b.building_type === BUILDING.FIRE);
    const typeInfo = fire ? await loadVehicleTypeInfo(fire.id) : {};
    const people = await Promise.all(posts.map((b) => loadStationPersonnel(b, vehicles)));
    const educated = posts.filter((b, i) => b.building_type === BUILDING.FIRE && people[i].some((p) => p.keys.length));
    const eduKeys = educated.length ? await loadEducationKeys(educated.slice(0, 3)) : {};
    const keyOf = (name) => eduKeys[name] || null;
    return { posts, vehicles, typeInfo, keyOf, peopleOf: (b) => people[posts.indexOf(b)] };
  }

  /** Plan for all posts: [{ building, plan }]. Pure given the loaded data. */
  const crewBadPeople = new Map(); // personId -> until: people the vehicle's assignment page does not offer (sick, away, in transit); skipped for an hour
  function planAllCrews(data, options = {}) {
    return data.posts
      .map((building) => {
        const vehicles = data.vehicles
          .filter((v) => v.building_id === building.id && (!options.onlyVehicleIds || options.onlyVehicleIds.has(v.id)))
          .map((v) => crewSpecOf(v, building, data.typeInfo, data.keyOf))
          .filter(Boolean);
        if (!vehicles.length) return null;
        const people = data.peopleOf(building).filter((p) => (crewBadPeople.get(String(p.id)) || 0) < Date.now());
        return { building, plan: planPostCrew({ people, vehicles, ...options }) };
      })
      .filter(Boolean);
  }

  /** Runs the plan's steps (unbind first, then bind). `onProgress(done, total)`; returns the number of failed steps. */
  async function runCrewSteps(plans, onProgress = () => {}) {
    const all = plans.flatMap(({ plan }) => plan.steps);
    let done = 0;
    let failed = 0;
    const unbinds = all.filter((s) => s.to == null).length;
    log(`Bemanning: ${all.length} stappen (${unbinds} los, ${all.length - unbinds} koppelen)`);
    for (const s of all) {
      try {
        if (s.from != null) await unbindPerson(s.from, s.personId);
        if (s.to != null) await bindPerson(s.to, s.personId);
      } catch (e) {
        failed += 1;
        if (/niet gevonden/.test(String(e.message || e))) crewBadPeople.set(String(s.personId), Date.now() + 3600e3);
        log('crew step failed', s.name, `(${s.from != null ? `los van ${s.from}` : 'vrij'} → ${s.to != null ? `${s.to} ${s.caption || ''}` : 'vrij'})`, e);
      }
      done += 1;
      onProgress(done, all.length);
    }
    return failed;
  }

  /** New vehicles without any crew, any type: the right-educated person first, topped up with untrained (autopilot). */
  async function autoCrewNewVehicles() {
    const vehicles = await fetchJson('/api/vehicles', { fresh: true });
    const buildings = await fetchJson('/api/buildings');
    const staffed = new Set(buildings.filter((b) => STAFFED_BUILDINGS.includes(b.building_type)).map((b) => b.id));
    const fresh = vehicles.filter((v) => staffed.has(v.building_id) && v.assigned_personnel_count == null && [1, 2, 6].includes(v.fms_real));
    const buildingType = new Map(buildings.map((b) => [b.id, b.building_type]));
    const mine = (v) => buildingType.get(v.building_id) === BUILDING.FIRE || BASIC_CREW_CAPTION.test(v.caption || '');
    const retryOk = fresh.filter((v) => mine(v) && (crewShortUntil.get(v.id) || 0) < Date.now());
    if (!retryOk.length) return 0;
    const data = await loadCrewData(new Set(retryOk.map((v) => v.building_id)));
    const plans = planAllCrews(data, { reserve: 0, restructure: false, onlyVehicleIds: new Set(retryOk.map((v) => v.id)) });
    const planned = new Set(plans.flatMap((p) => p.plan.perVehicle.map((x) => x.id)));
    retryOk.filter((v) => !planned.has(v.id)).forEach((v) => crewShortUntil.set(v.id, Date.now() + 10 * 60e3)); // not ours to crew (unknown type or education)
    const steps = plans.reduce((n, p) => n + p.plan.steps.length, 0);
    plans.forEach(({ plan }) => plan.perVehicle.filter((x) => x.short > 0).forEach((x) => crewShortUntil.set(x.id, Date.now() + 10 * 60e3)));
    if (!steps) return 0;
    const failed = await runCrewSteps(plans);
    activityNote('Bemanning', `${steps - failed} mensen gekoppeld aan nieuwe voertuigen (${formatClock(Date.now())})`);
    return steps - failed;
  }

  /**
   * Advies card: one button that plans fixed crews everywhere, shows it per post, and runs it after confirmation.
   */
  function crewAllCard() {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<div class="mks-crew-note"><small class="text-muted">Elk voertuig vast personeel: eerst iemand met de juiste opleiding, aangevuld met onopgeleid personeel, plus 1 reserve als de post genoeg mensen heeft. Wie in een opleiding zit blijft ongemoeid. Je ziet eerst het plan.</small></div>';
    const out = document.createElement('div');
    const plan = document.createElement('a');
    plan.href = '#';
    plan.className = 'btn btn-xs btn-primary';
    plan.style.margin = '6px 6px 6px 0';
    plan.textContent = '👷 Plan maken voor alle voertuigen';
    plan.addEventListener('click', async (e) => {
      e.preventDefault();
      plan.textContent = 'Personeel lezen…';
      try {
        const data = await loadCrewData();
        const plans = planAllCrews(data);
        renderCrewPlan(out, plans);
        plan.textContent = '👷 Plan opnieuw maken';
      } catch (err) {
        plan.textContent = '👷 Plan maken voor alle voertuigen';
        out.textContent = `Mislukt: ${err.message}`;
      }
    });
    wrap.append(plan, out);
    return wrap;
  }

  /** Table per post + run button. */
  function renderCrewPlan(out, plans) {
    const total = plans.reduce((n, p) => n + p.plan.steps.length, 0);
    const short = plans.reduce((n, p) => n + p.plan.perVehicle.filter((x) => x.short > 0).length, 0);
    const rows = plans
      .map(({ building, plan }) => {
        const lacking = plan.perVehicle.filter((x) => x.short > 0);
        return `<tr><td>${escapeHtml(building.caption.trim())}</td><td>${plan.perVehicle.length}</td><td>${plan.free}</td><td>${plan.steps.length}</td><td>${lacking.length ? `⚠️ ${lacking.length} voertuig${lacking.length > 1 ? 'en' : ''} te weinig: ${escapeHtml(lacking.slice(0, 3).map((x) => x.caption).join(', '))}${lacking.length > 3 ? '…' : ''}` : '✅'}</td></tr>`;
      })
      .join('');
    out.innerHTML = `<div style="margin:4px 0"><b>${total}</b> koppelingen in het plan${short ? ` · ${short} voertuigen blijven onderbezet (te weinig personeel op de post)` : ''}</div>
      <div style="max-height:260px;overflow:auto"><table class="table table-condensed" style="font-size:11px"><thead><tr><th>Post</th><th>Voertuigen</th><th>Vrij na plan</th><th>Koppelingen</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    if (!total) return;
    const run = document.createElement('a');
    run.href = '#';
    run.className = 'btn btn-xs btn-success';
    run.textContent = `✅ Uitvoeren (${total} koppelingen)`;
    run.addEventListener('click', async (e) => {
      e.preventDefault();
      run.style.pointerEvents = 'none';
      const failed = await runCrewSteps(plans, (d, t) => (run.textContent = `Bezig… ${d}/${t}`));
      run.textContent = failed ? `Klaar, ${failed} mislukt: maak het plan opnieuw` : '✅ Klaar: maak het plan opnieuw om te controleren';
    });
    out.append(run);
  }
