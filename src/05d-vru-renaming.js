
  /* ---------- Renaming ---------- */

  async function renameVehicle(vehicleId, caption) {
    const doc = await fetchDoc(`/vehicles/${vehicleId}/edit`);
    const form = doc.querySelector(`form[action="/vehicles/${vehicleId}"]`);
    if (!form) throw new Error('edit form not found');
    form.querySelector('[name="vehicle[caption]"]').value = caption;
    const res = await fetch(form.getAttribute('action'), {
      method: 'POST',
      body: new FormData(form),
      credentials: 'include',
    });
    log(`Renamed ${vehicleId} → ${caption}`, res.status);
    return res.ok;
  }

  let renamePolling = false;
  async function processPendingRename() {
    if (renamePolling) return;
    renamePolling = true;
    try {
      // The bought vehicle may take a moment to show up in the API
      for (let i = 0; i < 6; i++) {
        const pending = storage.get('pending_rename');
        if (!pending) return;
        if (Date.now() - pending.ts > 10 * 60e3) return storage.set('pending_rename', null);

        const vehicles = await fetchJson('/api/vehicles', { fresh: true });
        const bought = vehicles.find(
          (v) =>
            String(v.building_id) === pending.buildingId &&
            v.vehicle_type === pending.typeId &&
            !pending.knownIds.includes(v.id)
        );
        if (bought) {
          storage.set('pending_rename', null);
          // Never reuse a call sign another vehicle already carries (an AL and a HW both map to "AL")
          const taken = new Set(vehicles.filter((v) => v.id !== bought.id).map((v) => (v.caption || '').trim()));
          let name = pending.name;
          const m = name.match(/^(.*09-)(\d{2})(\d{2})\b(.*)$/);
          for (let n = m ? parseInt(m[3], 10) : 0; m && taken.has(name) && n < 99; ) name = `${m[1]}${m[2]}${String(++n).padStart(2, '0')}${m[4]}`;
          await renameVehicle(bought.id, name);
          return;
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
    } finally {
      renamePolling = false;
    }
  }

  /* ---------- Building page: rename existing vehicles to VRU names ---------- */

  async function enhanceBuildingPage(doc) {
    const buildingId = doc.location.pathname.match(/^\/buildings\/(\d+)\/?$/)?.[1];
    if (!buildingId) return;

    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
    const building = buildings.find((b) => String(b.id) === buildingId);
    const code = stationCodeFromName(building?.caption);
    if (!code || !VRU_STATIONS[code]) return;

    const own = vehicles.filter((v) => String(v.building_id) === buildingId);
    const used = new Set(own.map((v) => (v.caption || '').match(/09-(\d{4})/)?.[1]).filter(Boolean));

    // Vehicles without a VRU number get the first free callsign of the same kind
    const plan = [];
    own
      .filter((v) => !/09-\d{4}/.test(v.caption || ''))
      .forEach((v) => {
        const free = VRU_STATIONS[code][1].find(
          ([suffix, typeId]) => !used.has(suffix) && labelOf(typeId) === labelOf(v.vehicle_type),
        );
        if (!free) return;
        used.add(free[0]);
        plan.push({ id: v.id, from: v.caption, to: vehicleName(free[0], v.vehicle_type) });
      });

    if (!plan.length) return;

    const box = doc.createElement('div');
    box.className = 'alert alert-warning';
    box.style.cssText = 'padding:6px 10px;';
    box.innerHTML = `<b>VRU-namen</b>: ${plan.map((p) => `${p.from} → ${p.to}`).join(', ')}
      <a href="#" class="btn btn-xs btn-success" style="margin-left:8px">Toepassen</a>`;
    (doc.querySelector('.nav-tabs') || doc.body.firstElementChild).before(box);

    box.querySelector('a').addEventListener('click', async (e) => {
      e.preventDefault();
      e.target.textContent = 'Bezig…';
      for (const p of plan) await renameVehicle(p.id, p.to);
      box.className = 'alert alert-success';
      box.textContent = `${plan.length} voertuig(en) hernoemd. Herlaad de pagina om de nieuwe namen te zien.`;
    });
  }
