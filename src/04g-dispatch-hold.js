
  /* ------------------------------------------------------------------ */
  /* Dispatch assistant: all-or-nothing (skip missions that cannot be     */
  /* completed with the vehicles that are free right now)                 */
  /* ------------------------------------------------------------------ */

  /** Text for what is short, e.g. "1× HOvD, 2× AL". Pure. */
  const shortText = (short) =>
    Object.entries(short)
      .map(([k, n]) => `${n}× ${DISPATCH_CATEGORIES[k]?.label || k}`)
      .join(', ');

  /**
   * Unticks everything, marks the mission as skipped (the worklist leaves it alone for 10 min) and, after a short
   * pause, opens the next mission of your priority list. "Toch deels alarmeren" cancels this and sends what is free.
   */
  async function holdMission(doc, panel, short, onForce) {
    doc.querySelectorAll('#mission-form .vehicle_checkbox:checked').forEach((box) => box.click());
    const currentId = (doc.location?.pathname || '').match(/\/missions\/(\d+)/)?.[1];
    if (currentId) {
      const done = sessionRead(WORKLIST_DONE, {});
      done[currentId] = Date.now();
      sessionWrite(WORKLIST_DONE, done);
    }
    const next = currentId ? await worklistNext(currentId).catch(() => null) : null;
    panel.setHtml(
      `<b>⏸ Overgeslagen: niet alles is nu beschikbaar</b> (${shortText(short)}). Er is niets gealarmeerd, je voertuigen blijven vrij voor andere meldingen.${
        next ? ` Volgende: <b>${escapeHtml(next.caption)}</b>…` : ' Geen andere melding in je lijst.'
      }`,
      'warning',
    );
    const mk = (label, cls, fn) => {
      const a = doc.createElement('a');
      a.href = '#';
      a.className = `btn btn-xs ${cls}`;
      a.style.cssText = 'margin:4px 4px 0 0';
      a.textContent = label;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        doc.documentElement.dataset.mksHoldCancel = '1';
        fn();
      });
      return a;
    };
    const row = doc.createElement('div');
    row.append(mk('Toch (deels) alarmeren', 'btn-warning', onForce));
    if (next) row.append(mk('Volgende nu', 'btn-primary', () => (doc.location.href = `/missions/${next.id}`)));
    panel.append(row);
    if (next)
      setTimeout(() => {
        if (!doc.documentElement.dataset.mksHoldCancel) doc.location.href = `/missions/${next.id}`;
      }, 2500);
  }
