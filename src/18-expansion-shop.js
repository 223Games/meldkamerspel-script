  /* ------------------------------------------------------------------ */
  /* Vehicle shop of police bureaus / ambulance posts: what belongs here   */
  /* ------------------------------------------------------------------ */

  /** Sololance numbers from the call-sign text ("(+ Sololance 09-340/342/344–347)") -> ['09-340', '09-342', '09-344', …]. */
  function soloNumbers(spot) {
    const m = (spot.calls || '').match(/Sololance ([\d\-–/]+)/);
    if (!m) return [];
    const out = [];
    m[1].split('/').forEach((part) => {
      const r = part.replace(/^09-/, '').split(/[–-]/);
      const a = Number(r[0]);
      const b = Number(r[1] || r[0]);
      for (let n = a; n <= b; n++) out.push(`09-${n}`);
    });
    return out;
  }

  /** Reads the shop cards of the building's "Voertuig kopen" page into plain data. */
  function parseShopCards(doc) {
    return [...doc.querySelectorAll('.vehicle_type')]
      .map((card) => {
        const a = card.querySelector('a[href*="/credits"]');
        const text = card.textContent.replace(/\s+/g, ' ').trim();
        const href = a?.getAttribute('href') || '';
        const typeId = Number(href.match(/vehicle\/\d+\/(\d+)\//)?.[1] || 0);
        const need = text.match(/Benodigd vanaf (\d+) ([a-zà-ÿ]+)/i);
        return {
          typeId,
          name: (card.querySelector('h3')?.textContent || '').trim(),
          href,
          price: Number((card.querySelector('.purchase')?.dataset.creditsUnit || '0')),
          maxCrew: Number(text.match(/Max\. (\d+) personen/)?.[1] || 0),
          education: text.match(/speciale opleiding op een school\. \(([^)]+)\)/)?.[1] || null,
          need: need ? { n: Number(need[1]), kind: need[2] } : null,
        };
      })
      .filter((c) => c.typeId && c.name);
  }

  /**
   * What should stand at this bureau / post, with the final names (pure).
   * Police: one numbered DA Noodhulp per slot ("POL 42-01 …"), then optional extras.
   * Ambulance: the real call numbers of that standplaats ("AWB 09-114 Ambulance", Sololance as "RR"), then optional extras.
   */
  function expansionShopModel(building, buildings, vehicles, cards) {
    const key = EXPANSION_TYPES[building.building_type];
    const m = (building.caption || '').match(/^(POL|AWB) (\S+)(?: (.*))?$/);
    if (!key || !m) return null;
    const [, prefix, code, rest] = m;
    const own = vehicles.filter((v) => v.building_id === building.id);
    const slots = (building.level || 0) + 1;
    const byName = (n) => cards.find((c) => c.name === n);
    const has = (cap) => own.some((v) => (v.caption || '').startsWith(cap));
    const rows = [];
    if (prefix === 'POL') {
      for (let i = 1; i <= slots; i++) {
        const nn = String(i).padStart(2, '0');
        rows.push({ name: `POL ${code}-${nn} DA Noodhulp`, card: byName('DA Noodhulp'), present: own.some((v) => new RegExp(`^POL ${code}-${nn} `).test(v.caption || '')) });
      }
    } else {
      const spot = EXPANSION_PLAN.find((p) => p.key === 'ambulance').spots.find((sp) => sp.name === rest);
      callNumbers(spot || {}).forEach((nr) => rows.push({ name: `AWB ${nr} Ambulance`, card: byName('Ambulance'), present: has(`AWB ${nr} `) }));
      soloNumbers(spot || {}).forEach((nr) => rows.push({ name: `AWB ${nr} RR`, card: byName('RR'), present: has(`AWB ${nr} `) }));
      if (!rows.length) rows.push({ name: `AWB ${code}-01 Ambulance`, card: byName('Ambulance'), present: own.length > 0 });
    }
    const free = Math.max(0, slots - own.length);
    let freeLeft = free;
    rows.forEach((r) => {
      r.state = r.present ? 'present' : !r.card ? 'na' : freeLeft > 0 ? 'buy' : 'noslot';
      if (r.state === 'buy') freeLeft -= 1;
    });
    const ownCount = buildings.filter((b) => EXPANSION_TYPES[b.building_type] === key).length;
    const extras = cards
      .filter((c) => !rows.some((r) => r.card?.typeId === c.typeId) && !['DB Noodhulp', 'NH-O', 'Zorgambulance', 'MC-Ambulance'].includes(c.name))
      .map((c) => ({ ...c, locked: !!(c.need && ownCount < c.need.n), needText: c.need ? `vanaf ${c.need.n} ${c.need.kind} (je hebt er ${ownCount})` : '' }));
    return { key, prefix, code, slots, own: own.length, free, rows, extras };
  }

  async function enhanceExpansionShop(doc) {
    const buildingId = doc.location.pathname.match(/^\/buildings\/(\d+)\/vehicles\/new/)?.[1];
    if (!buildingId) return;
    const [buildings, vehicles] = await Promise.all([fetchJson('/api/buildings'), fetchJson('/api/vehicles')]);
    const building = buildings.find((b) => String(b.id) === buildingId);
    if (!building || !EXPANSION_TYPES[building.building_type]) return;
    const model = expansionShopModel(building, buildings, vehicles, parseShopCards(doc));
    const box = doc.createElement('div');
    box.className = 'alert alert-warning';
    box.style.cssText = 'padding:6px 10px;';
    (doc.querySelector('.nav-tabs') || doc.body.firstElementChild).before(box);
    if (!model) {
      box.innerHTML = `<b>${escapeHtml(building.caption)}</b><br><small>Deze naam begint nog niet met POL of AWB. Het script hernoemt het gebouw binnen enkele minuten; ververs daarna deze pagina.</small>`;
      return;
    }
    const staff = building.personal_count || 0;
    const crew = model.own * 2;
    const hiring = building.hiring_phase ? `werving loopt nog ${building.hiring_phase}d` : 'geen werving actief';
    const kind = model.key === 'police' ? 'politiebureau' : 'standplaats';
    const rowHtml = (r) => {
      const c = r.card;
      const action =
        r.state === 'present'
          ? '<span class="label label-success">aanwezig</span>'
          : r.state === 'buy'
          ? `<a href="#" class="btn btn-xs btn-success mks-exp-buy" data-href="${escapeHtml(c.href)}" data-type="${c.typeId}" data-name="${escapeHtml(r.name)}">Kopen</a>`
          : r.state === 'noslot'
          ? '<span class="label label-default" title="Eerst een level omhoog">geen plek (level omhoog)</span>'
          : '<span class="label label-default">niet te koop hier</span>';
      const price = c && r.state !== 'present' ? ` <small class="text-muted">${formatCredits(c.price)} · bemanning ${c.maxCrew}</small>` : '';
      return `<tr><td><b style="font-size:15px">${escapeHtml(r.name)}</b>${price}</td><td style="white-space:nowrap">${action}</td></tr>`;
    };
    const extraHtml = model.extras
      .map(
        (c) => `<tr><td>${escapeHtml(c.name)} <small class="text-muted">${formatCredits(c.price)}${c.need ? ` · ${escapeHtml(c.needText)}` : ''}${c.education ? ` · opleiding ${escapeHtml(c.education)}` : ''}</small></td><td style="white-space:nowrap">${
          c.locked ? '<span class="label label-default">nog niet</span>' : '<small class="text-muted">zie lijst hieronder</small>'
        }</td></tr>`,
      )
      .join('');
    box.innerHTML = `<b style="font-size:15px">${escapeHtml(building.caption)}</b> — dit hoort op dit ${kind} te staan; kopen geeft meteen de juiste naam<br>
      <small>👷 Personeel <b>${staff}</b> · nodig voor huidige voertuigen ${crew}${staff < crew ? ' ⚠️' : ''} · ${hiring} · plekken ${model.own}/${model.slots}${model.free ? ` (<b>${model.free} vrij</b>)` : ' (vol: level omhoog)'}</small>
      <table class="table table-condensed" style="margin:4px 0 0;background:transparent">${model.rows.map(rowHtml).join('')}</table>
      ${extraHtml ? `<div style="margin-top:6px"><b>Extra voertuigen</b> <small class="text-muted">(optioneel, niet standaard voor deze plek)</small></div><table class="table table-condensed" style="margin:2px 0 0;background:transparent">${extraHtml}</table>` : ''}`;
    const force = doc.createElement('a');
    force.href = '#';
    force.className = 'btn btn-xs btn-warning';
    force.style.marginTop = '6px';
    force.textContent = '🔁 Alle voertuigen hier nu hernoemen';
    force.addEventListener('click', async (e) => {
      e.preventDefault();
      force.textContent = 'Bezig…';
      const n = await forceRenameExpansion(Number(buildingId)).catch(() => -1);
      force.textContent = n < 0 ? 'Mislukt, probeer opnieuw' : `${n} hernoemd — pagina wordt ververst`;
      if (n >= 0) setTimeout(() => doc.location.reload(), 1200);
    });
    box.append(force);
    const own = vehicles.filter((v) => String(v.building_id) === buildingId);
    box.querySelectorAll('.mks-exp-buy').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        storage.set('pending_rename', { buildingId, typeId: Number(btn.dataset.type), name: btn.dataset.name, knownIds: own.map((v) => v.id), ts: Date.now() });
        doc.location.href = btn.dataset.href; // the game's own buy link
      }),
    );
  }
