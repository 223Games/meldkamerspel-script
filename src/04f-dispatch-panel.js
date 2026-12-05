
  /* ------------------------------------------------------------------ */
  /* Dispatch assistant: result panel and memory hint                   */
  /* ------------------------------------------------------------------ */

  function createPanel(doc, onRetry) {
    const box = doc.createElement('div');
    box.className = 'alert alert-info';
    box.style.cssText = 'margin:6px 0;padding:6px 10px;font-size:13px;';

    const content = doc.createElement('span');
    const retry = doc.createElement('a');
    retry.href = '#';
    retry.textContent = ' ↻ opnieuw';
    retry.style.marginLeft = '8px';
    retry.addEventListener('click', (e) => {
      e.preventDefault();
      onRetry();
    });

    box.append(content, retry);
    const form = doc.getElementById('mission-form');
    form.parentNode.insertBefore(box, form);

    return {
      setText(text, level = 'info') {
        box.className = `alert alert-${level}`;
        content.textContent = text;
      },
      setHtml(html, level = 'info') {
        box.className = `alert alert-${level}`;
        content.innerHTML = html;
      },
      append(node) {
        content.append(node);
      },
      appendHtml(html) {
        content.insertAdjacentHTML('beforeend', `<br>${html}`);
      },
    };
  }

  function renderResult(panel, selected, short, notOwned, info, queued = {}, resources = [], enRoute = {}) {
    const fmt = (obj) =>
      Object.entries(obj)
        .map(([k, n]) => `${n}× ${DISPATCH_CATEGORIES[k].label}`)
        .join(', ');

    const lines = [];
    lines.push(
      Object.keys(selected).length
        ? `<b>Geselecteerd:</b> ${fmt(selected)}`
        : '<b>Niets extra nodig</b> volgens de eisen',
    );
    if (Object.keys(enRoute).length)
      lines.push(`<b>Al onderweg</b> (telt pas als "aanwezig" bij aankomst): ${fmt(enRoute)}`);
    if (Object.keys(short).length) lines.push(`<b>Niet beschikbaar:</b> ${fmt(short)}`);
    if (Object.keys(queued).length) lines.push(`<b>Dooralarmeren</b> (na huidige inzet): ${fmt(queued)}`);
    resources.forEach((r) => lines.push(r.text));
    if (notOwned.length) lines.push(`<b>Niet in je korps:</b> ${notOwned.join(', ')} — overweeg vrijgeven in team`);
    if (info.length) lines.push(info.join('<br>'));

    const level = Object.keys(short).length || notOwned.length || resources.some((r) => !r.ok) ? 'warning' : 'success';
    panel.setHtml(lines.join('<br>'), level);
  }

  /** Counts per category: assigned (driving + on scene), selected, and what the game says is missing. */
  function snapshotWindow(doc, typeId) {
    const assigned = countRows([...doc.querySelectorAll('#mission_vehicle_driving tbody tr, #mission_vehicle_at_mission tbody tr')]);
    const selectedCaptions = [...doc.querySelectorAll('#mission-form .vehicle_checkbox:checked')].map(
      (c) => c.closest('tr')?.getAttribute('vehicle_type') || ''
    );
    const used = countByCategory(selectedCaptions);
    Object.entries(assigned).forEach(([k, n]) => (used[k] = (used[k] || 0) + n));
    const atMission = countRows([...doc.querySelectorAll('#mission_vehicle_at_mission tbody tr')]);
    const missing = parseMissingText(doc)?.missing || {};
    // What the game required in total = on scene + still missing (only for categories it reports missing)
    const required = Object.fromEntries(Object.entries(missing).map(([k, n]) => [k, n + (atMission[k] || 0)]));
    const name = (doc.getElementById('missionH1')?.textContent || '').replace(/\s+/g, ' ').trim();
    return { typeId, name, used, required };
  }

  /** AAO buttons in this window, with their vehicle counts (attributes = AAO field names). */
  function readAaoButtons(doc) {
    const aaos = [...doc.querySelectorAll('a.aao_btn')].map((btn) => {
      const counts = {};
      Object.entries(AAO_KEY_BY_CATEGORY).forEach(([cat, key]) => (counts[cat] = parseInt(btn.getAttribute(key) || '0', 10) || 0));
      return { id: btn.getAttribute('aao_id') || btn.id, caption: btn.textContent.replace(/\s+/g, ' ').trim(), counts, btn };
    });
    if (aaos.length) memWrite('mks_mem_aaos_win_v1', { ts: Date.now(), data: aaos.map(({ btn, ...a }) => a) });
    return aaos;
  }

  async function renderMemoryHint(doc, panel, typeId) {
    const missionId = (doc.location?.pathname || '').match(/\/missions\/(\d+)/)?.[1];
    if (!missionId) return;
    rememberMissionSnapshot(missionId, snapshotWindow(doc, typeId));
    if (!doc.body.dataset.mksMemSubmit) {
      // Also remember what the player finally sent
      doc.body.dataset.mksMemSubmit = '1';
      doc.getElementById('mission-form')?.addEventListener('submit', () => rememberMissionSnapshot(missionId, snapshotWindow(doc, typeId)), true);
    }

    const est = estimateMinimum(typeId, await loadMissionTypes());
    const aaos = readAaoButtons(doc);
    const best = aaos.length ? pickAao(est.min, aaos) : null;
    aaos.forEach((a) => (a.btn.style.boxShadow = ''));
    if (best) {
      best.a.btn.style.boxShadow = '0 0 0 3px #f0ad4e';
      best.a.btn.title = 'Inzetvoorstel volgens het inzetgeheugen';
    }

    const seen = est.stats?.n || 0;
    const parts = [`<b>📚 Minimaal:</b> ${formatNeeds(est.min)}`];
    if (est.sometimes.length) parts.push(`soms: ${est.sometimes.map((x) => `${CATEGORY_LABELS[x.k]} ${x.chance}%`).join(', ')}`);
    if (est.learned.length) parts.push(`<span class="text-warning">geleerd: +${escapeHtml(est.learned.join(', '))}</span>`);
    if (est.usual && seen) parts.push(`meestal gestuurd: ${formatNeeds(est.usual)}`);
    parts.push(seen ? `${seen}× afgerond` : 'nog niet eerder afgerond');
    if (best) parts.push(`👉 <b>${escapeHtml(best.a.caption)}</b>${best.missing ? ' (dekt niet alles)' : ''}`);
    panel.appendHtml(parts.join(' · '));
  }
