  /* ------------------------------------------------------------------ */
  /* Update check: tell when a newer version of this script is published  */
  /* ------------------------------------------------------------------ */

  const UPDATE_URL = 'https://raw.githubusercontent.com/223Games/meldkamerspel-script/main/meldkamerspel.user.js';

  /** "7.10.2" vs "7.9.0": true when `a` is newer than `b` (pure). */
  function isNewerVersion(a, b) {
    const pa = String(a).split('.').map(Number);
    const pb = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i += 1) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    }
    return false;
  }

  const currentVersion = () => (typeof GM_info !== 'undefined' && GM_info?.script?.version) || null;

  /** Reads the published @version (pure). */
  const versionFromSource = (text) => String(text).match(/@version\s+(\d+\.\d+\.\d+)/)?.[1] || null;

  async function checkForUpdate() {
    const mine = currentVersion();
    if (!mine) return null;
    const text = await new Promise((resolve, reject) =>
      GM_xmlhttpRequest({ method: 'GET', url: `${UPDATE_URL}?t=${Date.now()}`, timeout: 15000, onload: (r) => resolve(r.responseText || ''), onerror: reject, ontimeout: reject }),
    );
    const latest = versionFromSource(text.slice(0, 2000));
    if (latest && isNewerVersion(latest, mine) && storage.get('update_notified') !== latest) {
      storage.set('update_notified', latest);
      showToast(`⬆️ Nieuwe scriptversie ${latest} (jij hebt ${mine}). Tampermonkey → Dashboard → dit script → "Op updates controleren", of <a href="${UPDATE_URL}" target="_blank">installeer direct</a>.`);
    }
    return latest;
  }
