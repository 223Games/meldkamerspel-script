
  /* ------------------------------------------------------------------ */
  /* Hospital choice: answers ambulance radio requests                  */
  /* ------------------------------------------------------------------ */

  /**
   * Best hospital on a vehicle's "Spraakaanvraag" page: free beds, matching department ("Ja") first,
   * then the shortest distance weighted by the cost percentage. Returns the "Aanrijden" href or null. Pure.
   */
  function pickHospitalLink(doc) {
    const num = (t) => parseFloat(String(t).replace(/\./g, '').replace(',', '.')) || 0;
    const rows = [...doc.querySelectorAll('table tr')]
      .map((row) => {
        const link = row.querySelector('a[href*="/patient/"]');
        const href = link?.getAttribute('href') || '';
        if (!link || /\/patient\/-1$/.test(href)) return null;
        const cells = [...row.querySelectorAll('td.hidden-xs')].map((c) => c.textContent.replace(/\s+/g, ' ').trim());
        const [km, beds, cost] = cells;
        const free = parseInt(String(beds).split('/')[0], 10) || 0;
        return { href, km: num(km), free, cost: num(cost), dept: !!row.querySelector('.label-success') };
      })
      .filter((r) => r && r.free > 0);
    rows.sort((a, b) => Number(b.dept) - Number(a.dept) || a.km * (1 + a.cost / 100) - b.km * (1 + b.cost / 100));
    return rows[0]?.href || null;
  }

  /**
   * Cell link (not "release") on a police vehicle's radio-request page, or the release link when there is no cell. Pure.
   * `{ cell, release }`: hrefs or null.
   */
  function pickPrisonerLinks(doc) {
    const links = [...doc.querySelectorAll('a[href*="/gefangene/"], a[href*="/prisoner"]')].map((a) => a.getAttribute('href'));
    return {
      cell: links.find((h) => !/entlassen/.test(h)) || null,
      release: links.find((h) => /entlassen/.test(h)) || null,
    };
  }

  /**
   * Police vehicle with a prisoner waiting for a cell choice. A cell is taken when offered; with no police station
   * (cells) at all the prisoner is released so the vehicle is free again (setting autoReleasePrisoners).
   */
  async function answerPrisonerRequest(vehicle) {
    const html = await fetch(`/vehicles/${vehicle.id}`, { credentials: 'include' }).then((r) => r.text());
    const { cell, release } = pickPrisonerLinks(new DOMParser().parseFromString(html, 'text/html'));
    const href = cell || (setting('autoReleasePrisoners') ? release : null);
    if (!href) return;
    await fetch(href, { credentials: 'include' });
    log(cell ? 'cell chosen for' : 'prisoner released for', vehicle.caption, href);
    activityNote('Ziekenhuis/cel', `${vehicle.caption}: ${cell ? 'cel gekozen' : 'arrestant vrijgelaten'} (${formatClock(Date.now())})`);
    if (!cell) showToast(`👮 ${escapeHtml(vehicle.caption)}: arrestant vrijgelaten (je hebt geen cel). Bouw een politiebureau om arrestanten te vervoeren.`);
  }

  let hospitalBusy = false;
  /** Answers every pending ambulance radio request (status 5) by itself. */
  async function answerHospitalRequests() {
    if (hospitalBusy || document.hidden || !CONFIG.vru.autoHospital) return;
    hospitalBusy = true;
    try {
      const vehicles = await fetchJson('/api/vehicles', { fresh: true });
      const pending = vehicles.filter((x) => x.fms_real === FMS.RADIO_REQUEST);
      for (const v of pending.filter((x) => x.vehicle_type !== VEHICLE_TYPE.AMBULANCE)) await answerPrisonerRequest(v);
      for (const v of pending.filter((x) => x.vehicle_type === VEHICLE_TYPE.AMBULANCE)) {
        const html = await fetch(`/vehicles/${v.id}`, { credentials: 'include' }).then((r) => r.text());
        const href = pickHospitalLink(new DOMParser().parseFromString(html, 'text/html'));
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
