/* The only file that knows how the UI reaches Lantern's core.
   - In the desktop app: Tauri commands and events.
   - In a plain browser (development harness only): HTTP to the dev server. */
(function () {
  const tauri = window.__TAURI__;
  const listeners = [];

  async function call(cmd, args = {}) {
    if (tauri) {
      try { return await tauri.core.invoke('call', { cmd, args }); }
      catch (e) { throw new Error(typeof e === 'string' ? e : (e && e.message) || String(e)); }
    }
    const r = await fetch('/api/call/' + cmd, { method: 'POST', body: JSON.stringify(args) });
    const j = await r.json();
    if (j.err !== undefined) throw new Error(j.err);
    return j.ok;
  }

  function onEvent(fn) {
    listeners.push(fn);
    if (listeners.length > 1) return;
    if (tauri) {
      tauri.event.listen('lantern', e => listeners.forEach(f => f(e.payload.name, e.payload.payload)));
    } else {
      let since = 0;
      setInterval(async () => {
        try {
          const list = await (await fetch('/api/events?since=' + since)).json();
          for (const ev of list) { since = ev.n; listeners.forEach(f => f(ev.name, ev.payload)); }
        } catch (_) { /* server restarting */ }
      }, 60);
    }
  }

  /** Ask the person to pick files the assistant should read. Returns paths (desktop) or File objects (browser). */
  async function pickFiles(title) {
    if (tauri && tauri.dialog) {
      const r = await tauri.dialog.open({ title, multiple: true, directory: false });
      return Array.isArray(r) ? r : (r ? [r] : []);
    }
    return await new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file'; input.multiple = true;
      input.onchange = () => resolve(Array.from(input.files || []));
      input.oncancel = () => resolve([]);
      input.click();
    });
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) {
      const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (_) {} t.remove(); return ok;
    }
  }

  function dictate(bytes) {
    if (!tauri) throw new Error('voice.missing');
    return tauri.core.invoke('dictate', bytes);
  }

  function windowControls() {
    const win = tauri?.window?.getCurrentWindow();
    if (!win) return;
    document.getElementById('winMin').onclick = () => win.minimize();
    document.getElementById('winMax').onclick = () => win.toggleMaximize();
    document.getElementById('winClose').onclick = () => win.close();
  }

  window.Bridge = { windowControls, dictate, call, onEvent, pickFiles, copyText, isDesktop: !!tauri };
})();
