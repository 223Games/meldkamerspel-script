
  /* ---------- Build form: VRU station picker + TS + remember for hiring ---------- */

  function watchBuildForm() {
    const check = () => {
      const form = document.getElementById('new_building');
      if (form && !form.dataset.mksVru) {
        form.dataset.mksVru = '1';
        enhanceBuildForm(form);
      }
    };
    check();
    onBodyChange(check);
  }

  async function enhanceBuildForm(form) {
    const nameInput = form.querySelector('#building_name');
    const typeSelect = form.querySelector('#building_building_type');
    const addressInput = form.querySelector('#building_address');
    if (!nameInput || !typeSelect) return;

    const fire = (el) => el.dispatchEvent(new Event('change', { bubbles: true }));

    // Default start vehicle: TS for both station sizes
    ['#building_start_vehicle_feuerwache', '#building_start_vehicle_feuerwache_kleinwache'].forEach((sel) => {
      const select = form.querySelector(sel);
      if (select && !select.value) {
        select.value = String(CONFIG.vru.startVehicleTypeId);
        fire(select);
      }
    });

    // Stations not built yet
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
    const fireStations = buildings.filter((b) => stationCodeFromName(b.caption));
    const builtCodes = new Set(buildings.map((b) => stationCodeFromName(b.caption)).filter(Boolean));
    const openCodes = Object.keys(VRU_STATIONS)
      .map((c) => String(c).padStart(2, '0'))
      .filter((c) => !builtCodes.has(c))
      .sort();

    // Picker UI
    const box = document.createElement('div');
    box.className = 'form-group';
    box.style.cssText = 'background:#fff3cd;padding:6px 8px;border-radius:4px;color:#5c4400';
    box.innerHTML = `
      <label style="margin-bottom:4px;color:#5c4400">VRU-post (${openCodes.length} nog te bouwen)</label>
      <select class="form-control input-sm"><option value="">— kies een post —</option>${openCodes
        .map((c) => `<option value="${c}">09-${c} ${VRU_STATIONS[c][0]}</option>`)
        .join('')}</select>
      <small class="mks-vru-hint" style="display:block;margin-top:3px;color:#7a5d00"></small>`;
    nameInput.closest('.form-group, div')?.before(box);

    // Police / ambulance / ME get their own picker; hide the fire station one for those types
    const expansionBox = addExpansionPicker(form, expansionStatus(fireStations, buildings), (isExpansion) => {
      box.style.display = isExpansion ? 'none' : '';
    });
    const picker = box.querySelector('select');
    const hint = box.querySelector('.mks-vru-hint');
    let autoFilledName = '';
    let userChose = false; // picked by hand or from the panel: no address suggestions

    const applyStation = (code, reason) => {
      picker.value = code;
      if (!code) return;
      // Only overwrite a name the user hasn't typed themselves
      if (!nameInput.value || nameInput.value === autoFilledName) {
        autoFilledName = stationName(code);
        nameInput.value = autoFilledName;
      }
      if (!typeSelect.value) {
        typeSelect.value = String(CONFIG.vru.defaultBuildingType);
        fire(typeSelect);
      }
      const vehicles = VRU_STATIONS[code][1].map(([s, t]) => `${s} ${labelOf(t)}`).join(', ');
      hint.textContent = `${reason ? reason + ' — ' : ''}Voertuigen volgens VRU: ${vehicles}`;
    };

    picker.addEventListener('change', () => {
      userChose = true;
      applyStation(picker.value, '');
    });

    // Advice: best next station
    const advice = rankUnbuiltStations(buildings, vehicles)[0];
    if (advice) {
      const brings = advice.specialists.length ? advice.specialists.map(([, t]) => labelOf(t)).join(', ') : 'alleen TS';
      const line = document.createElement('small');
      line.style.cssText = 'display:block;margin-top:3px';
      line.innerHTML = `⭐ Advies: <b>09-${advice.code} ${VRU_STATIONS[advice.code][0]}</b> (brengt ${brings}) <a href="#">kiezen</a>`;
      line.querySelector('a').addEventListener('click', (e) => {
        e.preventDefault();
        userChose = true;
        applyStation(advice.code, 'Advies');
      });
      hint.before(line);
    }

    // Station picked in the VRU panel
    const preselect = storage.get('preselect_station');
    if (preselect && openCodes.includes(preselect)) {
      storage.set('preselect_station', null);
      userChose = true;
      applyStation(preselect, 'Gekozen in het VRU-paneel');
    }

    // Suggest a station from the address of the chosen map location
    const placeKey = (place) =>
      place
        .replace(/\s*\(.*\)/, '')
        .replace(/\s+(Hoofdpost|Nevenpost|Noord|Zuid)$/, '')
        .split('-')[0]
        .trim()
        .toLowerCase();
    let lastAddress = '';
    const addressPoll = setInterval(() => {
      if (!form.isConnected) return clearInterval(addressPoll); // build window closed
      const address = (addressInput?.value || '').toLowerCase();
      if (!address || address === lastAddress) return;
      lastAddress = address;
      const match = openCodes.find((c) => new RegExp(`\\b${placeKey(VRU_STATIONS[c][0])}\\b`).test(address));
      if (expansionBox && expansionBox.style.display !== 'none') return; // police/ambulance chosen: no fire post suggestions
      if (match && !userChose && (!picker.value || nameInput.value === autoFilledName))
        applyStation(match, 'Voorgesteld op basis van adres');
    }, 800);

    // Remember what is being built, so we can start hiring once it exists
    form.addEventListener(
      'submit',
      () => {
        const name = nameInput.value.trim();
        const isFireStation = ['0', '17'].includes(typeSelect.value) || !!EXPANSION_TYPES[typeSelect.value]; // Kazerne / klein, or police / ambulance / ME
        if (!name || !isFireStation || !CONFIG.vru.autoHireDays) return;
        storage.set('pending_hire', { name, ts: Date.now() });
        log('Pending hire for', name);
        pollPendingHire();
      },
      true,
    );
  }

  /* ---------- Hiring: start N days of recruitment for a newly built station ---------- */

  let hirePolling = false;
  async function pollPendingHire() {
    if (hirePolling) return;
    hirePolling = true;
    try {
      for (let i = 0; i < 30; i++) {
        if (await processPendingHire()) break;
        await new Promise((r) => setTimeout(r, 4000));
      }
    } finally {
      hirePolling = false;
    }
  }

  async function processPendingHire() {
    const pending = storage.get('pending_hire');
    if (!pending) return true;
    if (Date.now() - pending.ts > 10 * 60e3) {
      storage.set('pending_hire', null); // too old, give up
      return true;
    }
    const buildings = await fetchJson('/api/buildings', { fresh: true });
    const building = buildings.find((b) => (b.caption || '').trim() === pending.name);
    if (!building) return false;

    storage.set('pending_hire', null);
    if (building.hiring_phase > 0) return true; // already hiring
    const ok = await startHiring(building.id, CONFIG.vru.autoHireDays);
    log(`Hiring ${CONFIG.vru.autoHireDays} days for ${building.caption}`, ok);
    return true;
  }
