  /* ------------------------------------------------------------------ */
  /* Kerstverzamelaar: hidden santas in mission windows                  */
  /* ------------------------------------------------------------------ */

  // A mission window can hold <a id="easter-egg-link" href="/missions/<id>/claim_found_object_sync"><img santa_item_1.png></a>;
  // the game claims it with a plain GET and shows a blue box at the bottom right (seen live Dec 2026)
  const santaScanned = new Set();

  /** Claim links of hidden santas / eggs in a mission document (pure). */
  function santaClaimLinks(doc) {
    return [...doc.querySelectorAll('#easter-egg-link, a[href$="/claim_found_object_sync"]')].map((a) => a.getAttribute('href')).filter(Boolean);
  }

  /** Looks through the open missions (each one once) for hidden santas and claims them. Returns the number claimed. */
  async function scanSantas({ claim = true, max = 30 } = {}) {
    const ids = [...document.querySelectorAll('.missionSideBarEntry[mission_id]')].map((e) => e.getAttribute('mission_id')).filter((id) => !santaScanned.has(id));
    let found = 0;
    for (const id of ids.slice(0, max)) {
      santaScanned.add(id);
      try {
        const links = santaClaimLinks(await fetchDoc(`/missions/${id}`));
        for (const href of links) {
          found += 1;
          if (claim) await fetch(href, { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } }).catch(() => {});
        }
      } catch (e) {
        santaScanned.delete(id); // try again next round
      }
    }
    if (found) activityNote('Kerstmannen', `${found} kerstman${found > 1 ? 'nen' : ''} ${claim ? 'verzameld' : 'gevonden'} in ${ids.slice(0, max).length} meldingen (${formatClock(Date.now())})`);
    return found;
  }

  async function autoScanSantas() {
    if (!setting('autoSanta')) return 0;
    return scanSantas({ claim: true });
  }
