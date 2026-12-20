
  /* ------------------------------------------------------------------ */
  /* Hospital choice: answers ambulance radio requests                  */
  /* ------------------------------------------------------------------ */

  /**
   * Best hospital on a vehicle's "Spraakaanvraag" page: free beds, matching department ("Ja") first,
   * then the shortest distance weighted by the cost percentage. Returns the "Aanrijden" href or null. Pure.
   * `ownIds`: your own hospitals. One with a free bed always wins: a short trip keeps the few ambulances available,
   * which matters more than a matching department 40 km away.
   */
  function pickHospitalLink(doc, ownIds = new Set()) {
    const num = (t) => parseFloat(String(t).replace(/\./g, '').replace(',', '.')) || 0;
    const rows = [...doc.querySelectorAll('table tr')]
      .map((row) => {
        const link = row.querySelector('a[href*="/patient/"]');
        const href = link?.getAttribute('href') || '';
        if (!link || /\/patient\/-1$/.test(href)) return null;
        const cells = [...row.querySelectorAll('td.hidden-xs')].map((c) => c.textContent.replace(/\s+/g, ' ').trim());
        const [km, beds, cost] = cells;
        const free = parseInt(String(beds).split('/')[0], 10) || 0;
        const hospitalId = href.match(/\/patient\/(\d+)/)?.[1];
        return { href, km: num(km), free, cost: num(cost), dept: !!row.querySelector('.label-success'), own: ownIds.has(hospitalId) };
      })
      .filter((r) => r && r.free > 0);
    rows.sort((a, b) => Number(b.own) - Number(a.own) || Number(b.dept) - Number(a.dept) || a.km * (1 + a.cost / 100) - b.km * (1 + b.cost / 100));
    return rows[0]?.href || null;
  }

  /**
   * Cell link (not "release") on a police vehicle's radio-request page, or the release link when there is no cell. Pure.
   * `{ cell, release }`: hrefs or null.
   */
  function pickPrisonerLinks(doc) {
    const anchors = [...doc.querySelectorAll('a[href*="/gefangene/"], a[href*="/prisoner"]')];
    const cell = anchors.find((a) => !/entlassen/.test(a.getAttribute('href')));
    const release = anchors.find((a) => /entlassen/.test(a.getAttribute('href')));
    return {
      cell: cell?.getAttribute('href') || null,
      release: release?.getAttribute('href') || null,
      // the game's links may carry data-method (rails-ujs); a plain GET would then be ignored
      cellMethod: (cell?.getAttribute('data-method') || 'get').toUpperCase(),
      releaseMethod: (release?.getAttribute('data-method') || 'get').toUpperCase(),
    };
  }

  /**
   * Police vehicle with a prisoner waiting for a cell choice. A cell is taken when offered; with no police station
   * (cells) at all the prisoner is released so the vehicle is free again (setting autoReleasePrisoners).
   */
  async function answerPrisonerRequest(vehicle) {
    const html = await fetch(`/vehicles/${vehicle.id}`, { credentials: 'include' }).then((r) => r.text());
    const links = pickPrisonerLinks(new DOMParser().parseFromString(html, 'text/html'));
    const href = links.cell || (setting('autoReleasePrisoners') ? links.release : null);
    if (!href) {
      activityNote('Ziekenhuis/cel', `${vehicle.caption} wacht op cel, geen link gevonden`);
      return;
    }
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
    const res = await fetch(href, {
      method: links.cell ? links.cellMethod : links.releaseMethod,
      credentials: 'include',
      headers: { 'X-CSRF-Token': csrf, 'X-Requested-With': 'XMLHttpRequest' },
    });
    // Check the result instead of assuming: is the vehicle still waiting?
    // The game needs a moment to update the status: look a few times before calling it failed
    let done = false;
    for (let i = 0; i < 4 && res.ok && !done; i += 1) {
      await new Promise((r) => setTimeout(r, i ? 1500 : 800));
      const after = (await fetchJson('/api/vehicles', { fresh: true })).find((x) => x.id === vehicle.id);
      done = after?.fms_real !== FMS.RADIO_REQUEST;
    }
    const answer = await res.clone().text().catch(() => '');
    log(links.cell ? 'cell chosen for' : 'prisoner released for', vehicle.caption, href, res.status, done, `antwoord: ${answer.replace(/\s+/g, ' ').slice(0, 160)}`);
    activityNote('Ziekenhuis/cel', `${vehicle.caption}: ${done ? (links.cell ? 'cel gekozen' : 'arrestant vrijgelaten') : `mislukt (HTTP ${res.status}), nog in wacht`} (${formatClock(Date.now())})`);
    if (!done) return;
    if (!links.cell) showToast(`👮 ${escapeHtml(vehicle.caption)}: arrestant vrijgelaten (je hebt geen cel). Bouw een politiebureau om arrestanten te vervoeren.`);
  }

  let hospitalBusy = false;
  /** Answers every pending ambulance radio request (status 5) by itself. */
  async function answerHospitalRequests() {
    if (hospitalBusy || !CONFIG.vru.autoHospital) return;
    hospitalBusy = true;
    try {
      const vehicles = await fetchJson('/api/vehicles', { fresh: true });
      const ownHospitals = new Set((await fetchJson('/api/buildings')).filter((b) => b.building_type === BUILDING.HOSPITAL).map((b) => String(b.id)));
      const pending = vehicles.filter((x) => x.fms_real === FMS.RADIO_REQUEST);
      for (const v of pending.filter((x) => x.vehicle_type !== VEHICLE_TYPE.AMBULANCE)) await answerPrisonerRequest(v);
      for (const v of pending.filter((x) => x.vehicle_type === VEHICLE_TYPE.AMBULANCE)) {
        const html = await fetch(`/vehicles/${v.id}`, { credentials: 'include' }).then((r) => r.text());
        const href = pickHospitalLink(new DOMParser().parseFromString(html, 'text/html'), ownHospitals);
        if (href) {
          await fetch(href, { credentials: 'include' });
          log('hospital chosen for', v.caption, href);
          activityNote('Ziekenhuis/cel', `${v.caption} naar ziekenhuis (${formatClock(Date.now())})`);
        }
      }
    } catch (e) {
      log('hospital answer failed', e);
    } finally {
      hospitalBusy = false;
    }
  }


  /**
   * "Begrepen" buttons of radio messages that only say an incident grew ("Het incident … heeft zich uitgebreid"). Those sit in
   * the important-messages list until someone confirms them; nothing has to be decided, so the script confirms them. Other
   * radio messages (hospital choice, prisoners) are never touched. Pure: returns the buttons.
   */
  function escalationAckButtons(root = document) {
    return [...root.querySelectorAll('.radio_message')]
      .filter((m) => /heeft zich uitgebreid/i.test(m.textContent))
      .map((m) => m.querySelector('.radio_message_close'))
      .filter(Boolean);
  }

  /** Confirms the "incident has expanded" radio messages (at most 20 per round). */
  function acknowledgeEscalations() {
    if (!setting('autoAckRadio')) return 0;
    const buttons = escalationAckButtons(document).slice(0, 20);
    buttons.forEach((b) => b.click());
    if (buttons.length) {
      activityNote('Radio', `${buttons.length} "incident uitgebreid"-bericht(en) begrepen, autopilot kijkt direct of er genoeg voertuigen zijn (${formatClock(Date.now())})`);
      // The incident now needs more: check right away what exists and can be freed (recall / alarm), not at the next 45 s round
      setTimeout(() => runSmartDispatch().catch(() => {}), 3000);
    }
    return buttons.length;
  }
