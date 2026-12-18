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
      const pick = people.filter((p) => p.free).slice(0, Math.min(MAX_COURSE_PEOPLE, Math.max(1, q.people || 1)));
      if (!pick.length) return { ok: false, text: `geen vrij personeel op ${shortPost(station.caption)} (iedereen is al opgeleid, in een les of aan een voertuig gebonden)` };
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
    if (!setting('autoTrain') || document.hidden) return 0;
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
