  /* ------------------------------------------------------------------ */
  /* Start a course: pick the course + free staff of the post, then post  */
  /* the academy form (by hand per queue row, or automatically)           */
  /* ------------------------------------------------------------------ */

  const MAX_COURSE_PEOPLE = 10; // the game takes at most 10 people per course
  const courseRetryAt = new Map();

  /** Course picker of an academy page (pure): [{ name, value, days }] — empty while no classroom is free. */
  function parseCoursePicker(doc) {
    return [...doc.querySelectorAll('#education_select option')]
      .filter((o) => o.value)
      .map((o) => {
        const m = o.textContent.replace(/\s+/g, ' ').trim().match(/^(.*?)\s*\((\d+) dagen?\)$/);
        return { name: (m ? m[1] : o.textContent).trim(), value: o.value, days: m ? Number(m[2]) : null };
      });
  }

  /** Posts whose staff can follow this academy's courses (pure). */
  const academyHosts = (doc) => new Set([...doc.querySelectorAll('.personal-select-heading[building_id]')].map((e) => Number(e.getAttribute('building_id'))));

  /**
   * Staff list of one post (pure). The game marks a person who already has an education with key="true" on the checkbox;
   * `free` = not trained in it yet, not in a course, not bound to a vehicle (training would take that crew member away).
   */
  function parseSchoolingPeople(doc, courseValue) {
    const key = String(courseValue).split(':')[0];
    return [...doc.querySelectorAll('input.schooling_checkbox')].map((cb) => {
      const cells = [...(cb.closest('tr')?.cells || [])].map((c) => c.textContent.replace(/\s+/g, ' ').trim());
      const trained = cb.getAttribute(key) === 'true';
      const inCourse = /in opleiding/i.test(cells[2] || '');
      const bound = Boolean(cells[3]);
      return { id: cb.value, name: cells[1] || '', trained, inCourse, bound, free: !trained && !inCourse && !bound && !cb.disabled };
    });
  }

  /** Everything the course form needs (pure): urlencoded body for POST /buildings/<academy>/education. */
  function courseFormBody(token, courseValue, personIds) {
    const body = new URLSearchParams();
    body.append('utf8', '✓');
    body.append('authenticity_token', token);
    body.append('building_rooms_use', '1');
    body.append('education_select', courseValue);
    body.append('alliance[duration]', '0');
    body.append('alliance[cost]', '0');
    personIds.forEach((id) => body.append('personal_ids[]', id));
    body.append('commit', 'Opleiden');
    return body.toString();
  }

  /**
   * Unbinds up to `need` reserve people of a post (beyond the base crew of their vehicle, not yet trained in this course,
   * not in a course) so a course can take them. Returns the freed person ids. Side effects: crew bindings change.
   */
  async function freeReservePeople(station, courseValue, schoolingPeople, need) {
    const key = String(courseValue).split(':')[0];
    const data = await loadCrewData(new Set([station.id]));
    const people = data.peopleOf(data.posts[0] || station) || [];
    const eligible = new Set(schoolingPeople.filter((p) => !p.trained && !p.inCourse).map((p) => p.id));
    const freed = [];
    for (const v of data.vehicles.filter((x) => x.building_id === station.id)) {
      const spec = crewSpecOf(v, station, data.typeInfo, data.keyOf);
      if (!spec) continue;
      const crew = people.filter((p) => p.boundVehicleId === v.id);
      // reserve = people beyond the base crew; those with the education the vehicle needs stay
      const spare = crew.filter((p) => eligible.has(String(p.id)) && !(spec.key && p.keys.includes(spec.key)));
      const extra = Math.max(0, crew.length - spec.base);
      for (const p of spare.slice(0, extra)) {
        if (freed.length >= need) return freed;
        log(`Opleiding: reserve vrijmaken ${p.name || p.id} van ${v.caption || v.id}`);
        await unbindPerson(v.id, p.id);
        freed.push(String(p.id));
      }
    }
    return freed;
  }

  /**
   * Starts the course for one queue row: finds the academy that offers it for this post (classroom free), picks free
   * staff of the post and posts the form. Returns { ok, text }. Side effects: a course starts (costs credits in the game).
   */
  async function startTraining(q, buildings) {
    const station = q.station;
    if (!station?.id) return { ok: false, text: 'geen post bekend om personeel van te nemen' };
    const academies = buildings.filter((b) => [BUILDING.FIRE_ACADEMY, BUILDING.POLICE_ACADEMY, BUILDING.MEDICAL_FACULTY].includes(b.building_type));
    for (const a of academies) {
      const doc = await fetchDoc(`/buildings/${a.id}`);
      const course = parseCoursePicker(doc).find((c) => c.name.toLowerCase() === q.education.toLowerCase());
      if (!course || !academyHosts(doc).has(station.id)) continue;
      const people = parseSchoolingPeople(await fetchDoc(`/buildings/${station.id}/schooling_personal_select`), course.value);
      const wanted = Math.min(MAX_COURSE_PEOPLE, Math.max(1, q.people || 1));
      const pick = people.filter((p) => p.free).slice(0, wanted);
      if (pick.length < wanted) {
        // Not enough free staff: take reserve people (bound beyond the base crew of their vehicle) off their vehicle first
        const freed = await freeReservePeople(station, course.value, people, wanted - pick.length).catch((e) => { log('reserve vrijmaken mislukt', e); return []; });
        freed.forEach((id) => { const p = people.find((x) => x.id === String(id)); if (p && !pick.includes(p)) pick.push(p); });
      }
      if (!pick.length) return { ok: false, text: `geen vrij personeel op ${shortPost(station.caption)} (iedereen is al opgeleid, in een les of nodig voor de basisbezetting van een voertuig)` };
      const token = doc.querySelector('form[action$="/education"] input[name="authenticity_token"]')?.value || document.querySelector('meta[name="csrf-token"]')?.content || '';
      const res = await fetch(`/buildings/${a.id}/education`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: courseFormBody(token, course.value, pick.map((p) => p.id)),
      });
      if (!res.ok) return { ok: false, text: `het spel weigerde de les (HTTP ${res.status})` };
      const after = parseAcademyPage(await fetchDoc(`/buildings/${a.id}`));
      const started = after.running.some((r) => r.name.toLowerCase() === q.education.toLowerCase());
      if (started) academyLoadedAt = 0; // force a fresh read next time
      return started ? { ok: true, text: `${q.education}: ${pick.length} personen van ${shortPost(station.caption)} gestart`, people: pick.length } : { ok: false, text: 'les niet in de lijst met lopende lessen verschenen' };
    }
    return { ok: false, text: 'geen academie met een vrij klaslokaal die deze opleiding voor deze post aanbiedt' };
  }

  /** Autopilot: start the first queued course of vehicles that already stand idle, at most one per round. Off by default. */
  async function autoStartTraining() {
    if (!setting('autoTrain')) return 0;
    const { queue, buildings } = await loadTrainingQueue();
    for (const q of queue.filter((x) => x.owned && !x.running)) {
      const key = `${q.education}:${q.station?.id}`;
      if ((courseRetryAt.get(key) || 0) > Date.now()) continue;
      const res = await startTraining(q, buildings).catch((e) => ({ ok: false, text: String(e.message || e) }));
      courseRetryAt.set(key, Date.now() + (res.ok ? 6 * 3600e3 : 30 * 60e3));
      if (res.ok) {
        activityNote('Opleiding', res.text);
        showToast(`Opleiding gestart: ${res.text}`);
        return 1;
      }
    }
    return 0;
  }
