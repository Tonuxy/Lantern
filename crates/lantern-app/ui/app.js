/* Lantern user interface. Talks to the core only through Bridge.call / Bridge.onEvent. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const t = (k, v) => I18N.t(k, v);
  const esc = Markdown.esc;

  let dictation;
  const ICONS = {
    compose: '<svg viewBox="0 0 24 24"><path d="M12 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6"/><path d="m10 11 8-8a2.1 2.1 0 0 1 3 3l-8 8-4 1z"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>',
    cube: '<svg viewBox="0 0 24 24"><path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>',
    menu: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="m4 15 12-12a2.2 2.2 0 0 1 3 0l2 2a2.2 2.2 0 0 1 0 3L9 20l-6 1zM14 5l5 5"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M3 6h18m-13 0V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m-11 0 1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13m-9 4v7m4-7v7"/></svg>',
    chat: '<svg viewBox="0 0 24 24"><path d="M8 19 3 22V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4z"/></svg>',
    code: '<svg viewBox="0 0 24 24"><path d="m8 8-5 4 5 4M16 8l5 4-5 4M14 5l-4 14"/></svg>',
    image: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m5 18 5-5 4 4 2-2 3 3"/></svg>',
    eye: '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
    spark: '<svg viewBox="0 0 24 24"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5L20 7"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
    lock: '<svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',
    folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    book: '<svg viewBox="0 0 24 24"><path d="M4 19V5a2 2 0 0 1 2-2h14v18H6a2 2 0 0 1 0-4h14M11 3v9l3-2 3 2V3"/></svg>',
    forget: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M6 18 18 6"/></svg>',
  };
  const CHEV = '<svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg>';
  const COPY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';


  const THEMES = [
    ['warm-dark', 'theme.warm_dark'],
    ['warm-light', 'theme.warm_light'],
    ['modern-dark', 'theme.modern_dark'],
    ['modern-light', 'theme.modern_light'],
  ];
  const EFFORTS = ['low', 'medium', 'high', 'ultra'];
  const ACTION_LABEL = {
    search_files: 'activity.search', list_files: 'activity.list', read_file: 'activity.read', write_file: 'activity.write',
    make_dir: 'activity.mkdir', delete: 'activity.delete', run: 'activity.run', remember: 'activity.remember',
  };

  const S = {
    mode: 'chat', view: 'chat', convs: [], activeId: null, conv: null,
    settings: null, status: null, models: [], catalog: [], modelsLoaded: false,
    generating: false, query: '', stream: null, stopping: false, stopped: false,
    loadingName: null, importPct: null, version: '',
    // Use the lantern silhouette with a light frame on charcoal backgrounds.
    markImg: '<img src="lantern.png" alt="" draggable="false">' +
      '<svg class="night-mark" aria-hidden="true" viewBox="0 0 64 64">' +
      '<circle cx="32" cy="16" r="8" fill="none" stroke="currentColor" stroke-width="2.6"/>' +
      '<path fill="currentColor" d="M25 21a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v1l9 7a2 2 0 0 1-1 3h-4l-3 17q2 0 2 3a3 3 0 0 1 2 4H20a3 3 0 0 1 2-4q0-3 2-3l-3-17h-4a2 2 0 0 1-1-3l9-7z"/>' +
      '<path fill="#ffca55" d="M23.5 31h17l-3 17h-11Z" stroke="var(--bg)" stroke-width="1.5"/></svg>',
    menuOpen: false, accessOpen: false, downloads: {}, attachments: [], memories: [], stats: null, settingsTab: 'appearance', ctxId: null,
  };

  // ------------------------------------------------------------ helpers

  function toast(msg, isError) {
    const el = $('#toast'); el.textContent = msg; el.className = 'toast' + (isError ? ' error' : ''); el.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => { el.hidden = true; }, isError ? 6000 : 2600);
  }
  const fail = e => toast((e && e.message) || String(e), true);

  function dialog({ text, detail, input, ok, cancel, danger }) {
    return new Promise(resolve => {
      const back = $('#dialogBack'), inp = $('#dialogInput'), pre = $('#dialogDetail');
      $('#dialogText').textContent = text;
      pre.textContent = detail || ''; pre.hidden = !detail;
      inp.hidden = input === undefined; if (input !== undefined) inp.value = input;
      $('#dialogOk').textContent = ok || t('dlg.ok'); $('#dialogCancel').textContent = cancel || t('dlg.cancel');
      $('#dialogOk').classList.toggle('primary', !danger);
      back.hidden = false; (input === undefined ? $('#dialogOk') : inp).focus();
      const done = v => { back.hidden = true; cleanup(); resolve(v); };
      const onOk = () => done(input === undefined ? true : inp.value);
      const onCancel = () => done(input === undefined ? false : null);
      const onKey = e => { if (e.key === 'Escape') onCancel(); if (e.key === 'Enter' && !inp.hidden) onOk(); };
      const cleanup = () => { $('#dialogOk').onclick = $('#dialogCancel').onclick = null; document.removeEventListener('keydown', onKey); };
      $('#dialogOk').onclick = onOk; $('#dialogCancel').onclick = onCancel; document.addEventListener('keydown', onKey);
    });
  }

  function relTime(ts) {
    const d = new Date(ts * 1000), now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(I18N.get(), { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString(I18N.get(), { month: 'short', day: 'numeric' });
  }
  const fmtMB = mb => (mb == null ? '' : mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : Math.round(mb) + ' MB');
  const isText = k => k === 'chat' || k === 'code';
  const catalogFile = file => S.catalog.some(c => c.file.toLowerCase() === String(file).toLowerCase());

  function fmtBytes(n) {
    if (!n) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10 * 1024 ? 1 : 0) + ' KB';
    const gb = n / (1024 * 1024 * 1024);
    if (gb >= 1) return gb.toFixed(2) + ' GB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  // ------------------------------------------------------------ theme / language

  function applyTheme() {
    const theme = (S.settings && S.settings.theme) || 'warm-dark';
    document.documentElement.dataset.theme = theme;
  }
  function renderThemeGrid(box = $('#themeGrid'), theme = S.settings?.theme) {
    if (!box || !theme) return;
    box.innerHTML = THEMES.map(([value, key]) =>
      '<button type="button" class="theme-card' + (theme === value ? ' active' : '') + '" data-theme-value="' + esc(value) + '">' +
        '<span class="theme-preview ' + esc(value) + '"><span class="tp-side"></span><span class="tp-main">' +
          '<span class="tp-line"></span><span class="tp-line short"></span><span class="tp-dot"></span>' +
        '</span></span>' +
        '<span class="theme-name">' + esc(t(key)) + '</span></button>').join('');
  }
  function applyLanguage() {
    I18N.set(S.settings.language); I18N.apply(); Preview.labels(); dictation.render();
    $('#aboutLine').textContent = t('settings.about', { version: S.version || '' });
    renderAll(); showDrives();
    updateSidebarLabels();
  }
  function icons() { $$('[data-ico]').forEach(el => { el.innerHTML = ICONS[el.dataset.ico] || ''; }); }

  // ------------------------------------------------------------ views

  function showView(v) {
    dictation.cancel();
    S.view = v;
    $('#chatArea').hidden = v !== 'chat';
    ['chat', 'models', 'settings'].forEach(n => { $('#view-' + n).hidden = n !== v; });
    $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === v));
    setDrawer(false);
    closeMenu(); closeAccess(); closeConvMenu();
    if (v === 'models') { refreshModels(); refreshDrives(); }
    if (v === 'settings') { fillSettings(); renderSettingsTab(); refreshStats(); }
    if (v === 'chat') $('#input').focus();
  }

  function renderAll() {
    renderConvs(); renderChat(); renderPicker(); renderModels(); renderBanner();
    renderMenu(); renderThemeGrid(); updatePlaceholder();
    if (S.settingsTab === 'stats') renderStats();
  }

  // ------------------------------------------------------------ conversations list

  async function refreshConvs() {
    try { S.convs = await Bridge.call('conv_list', { query: S.query }); } catch (e) { fail(e); }
    renderConvs();
  }

  function updateConvScroll() {
    const list = $('#convList'), wrap = $('#convScroll');
    if (!list || !wrap) return;
    const max = list.scrollHeight - list.clientHeight;
    wrap.classList.toggle('fade-top', max > 1 && list.scrollTop > 1);
    wrap.classList.toggle('fade-bottom', max > 1 && list.scrollTop < max - 1);
  }

  function renderConvs() {
    hideTip();
    const list = $('#convList'); list.innerHTML = '';
    const items = S.convs;
    if (!items.length) {
      list.innerHTML = '<div class="empty-list">' + esc(t('chat.no_conv')) + '</div>';
      requestAnimationFrame(updateConvScroll);
      return;
    }
    for (const c of items) {
      const title = c.title || t('chat.untitled');
      const row = document.createElement('div');
      row.className = 'conv' + (c.id === S.activeId ? ' active' : ''); row.tabIndex = 0; row.dataset.id = c.id;
      row.dataset.tip = title; row.setAttribute('aria-label', title); row.setAttribute('aria-current', c.id === S.activeId ? 'true' : 'false');
      row.innerHTML = '<span class="side-ico conv-ico" aria-hidden="true">' + ICONS.chat + '</span>' +
        '<span class="conv-title">' + esc(title) + '</span>' +
        '<span class="conv-actions"><button class="icon-btn" data-act="rename" aria-label="' + esc(t('chat.rename')) + '" title="' + esc(t('chat.rename')) + '"><span class="ico">' + ICONS.edit + '</span></button>' +
        '<button class="icon-btn" data-act="delete" aria-label="' + esc(t('chat.delete')) + '" title="' + esc(t('chat.delete')) + '"><span class="ico">' + ICONS.trash + '</span></button></span>';
      list.appendChild(row);
    }
    requestAnimationFrame(updateConvScroll);
  }

  async function selectConv(id) {
    if (S.generating) return;
    try {
      Preview.close();
      S.conv = await Bridge.call('conv_get', { id }); S.activeId = id;
    } catch (e) { fail(e); return; }
    showView('chat'); renderConvs(); renderChat(); renderPicker(); renderMenu();
  }

  function newConversation() {
    if (S.generating) return;
    Preview.close();
    S.activeId = null; S.conv = null; showView('chat'); renderConvs(); renderChat(); renderPicker(); $('#input').focus();
  }

  // ------------------------------------------------------------ chat rendering

  function markHtml(cls) { return '<span class="' + cls + '" aria-hidden="true">' + S.markImg + '</span>'; }

  function actionIcon(name) {
    if (name === 'run') return ICONS.code;
    if (name === 'read_file' || name === 'preview') return ICONS.eye;
    if (name === 'delete') return ICONS.trash;
    if (name === 'search_files' || name === 'list_files') return ICONS.folder;
    if (name === 'make_dir') return ICONS.folder;
    if (name === 'remember') return ICONS.book;
    return ICONS.edit;
  }

  // ---- file changes: language logo, live counts, expandable highlighted diff

  function isChangeAction(a) {
    if (a.name !== 'write_file') return false;
    if (a.state === 'start') return true;
    return !!(a.diff && a.diff.length);
  }

  function langLogo(info) {
    return '<span class="lang-ico" style="--lang:' + esc(info.color) + '" aria-hidden="true">' + (info.logo || '') + '</span>';
  }

  function secsLabel(s) {
    const n = Number(s || 0);
    // Quick actions finish in milliseconds; a "0.0s" label would only be noise.
    if (!n || n < 0.05) return '';
    return n >= 10 ? Math.round(n) + 's' : n.toFixed(1) + 's';
  }

  function diffMarkup(a, info) {
    const rows = a.diff.map(ln => {
      const kind = ln.kind === 'add' ? 'add' : ln.kind === 'del' ? 'del' : ln.kind === 'hunk' ? 'hunk' : 'ctx';
      if (kind === 'hunk') {
        return '<div class="df hunk"><span class="df-g"></span><span class="df-g"></span><span class="df-s"></span><span class="df-code">' + esc(ln.text) + '</span></div>';
      }
      const sign = kind === 'add' ? '+' : kind === 'del' ? '-' : ' ';
      const code = Highlight.line(ln.text, info.id) || ' ';
      return '<div class="df ' + kind + '"><span class="df-g">' + (ln.old == null ? '' : ln.old) + '</span><span class="df-g">' + (ln.new == null ? '' : ln.new) +
        '</span><span class="df-s">' + sign + '</span><span class="df-code">' + code + '</span></div>';
    }).join('');
    return '<div class="change-body"><div class="diff">' + rows + '</div>' +
      (a.truncated ? '<div class="chg-more">' + esc(t('change.truncated')) + '</div>' : '') + '</div>';
  }

  function changeCard(a) {
    const running = a.state === 'start';
    const bad = !running && (a.denied || !a.ok);
    const info = Highlight.infoFor(a.target || '');
    const added = Number(a.added || 0), removed = Number(a.removed || 0);
    const hasDiff = !!(a.diff && a.diff.length);
    let counts = '';
    if (running) counts = '<span class="chg-wait">…</span>';
    else if (bad) counts = '<span class="chg-bad">' + esc(a.denied ? t('activity.denied') : t('activity.failed')) + '</span>';
    else {
      if (added) counts += '<span class="chg-add">+' + added + '</span>';
      if (removed) counts += '<span class="chg-del">-' + removed + '</span>';
      if (!added && !removed) counts += '<span class="chg-none">' + esc(t('change.no_changes')) + '</span>';
    }
    const kind = running ? t('change.writing') : a.denied ? t('activity.denied') : (!a.ok ? t('activity.failed')
      : a.deleted ? t('change.deleted') : a.created ? t('change.created') : t('change.edited'));
    const head = langLogo(info) +
      '<span class="chg-title"><span class="chg-lang">' + esc(info.name) + '</span><span class="chg-dot">·</span><span class="chg-file">' + esc(a.target || '') + '</span></span>' +
      '<span class="chg-kind">' + esc(kind) + '</span>' +
      '<span class="chg-meta">' + counts + '</span>' +
      (hasDiff && !bad ? '<span class="chev" aria-hidden="true">' + CHEV + '</span>' : '');
    if (hasDiff && !bad) {
      return '<details class="change' + (running ? ' running' : '') + '"><summary>' + head + '</summary>' + diffMarkup(a, info) + '</details>';
    }
    return '<div class="change static' + (bad ? ' bad' : '') + (running ? ' running' : '') + '" title="' + esc(a.summary || '') + '">' + head + '</div>';
  }

  // ---- compact activity indicators (one small row per thing Lantern did)

  function actionChip(a) {
    const running = a.state === 'start';
    const bad = !running && (a.denied || !a.ok);
    const dur = !running ? secsLabel(a.seconds) : '';

    // Remembered notes show the memory book instead of a tool row.
    if (a.name === 'remember') {
      const thing = String(a.target || '').trim();
      const label = running ? t('act.remembering', { thing })
        : bad ? t('act.remember_failed', { thing }) : t('act.remembered', { thing });
      return '<div class="act remembered' + (bad ? ' bad' : '') + (running ? ' running' : '') + '" title="' + esc(a.summary || '') + '">' +
        '<span class="act-book" aria-hidden="true">' + ICONS.book + '</span>' +
        '<span class="act-text"><span class="act-k">' + esc(label) + '</span></span>' +
        (running ? '<span class="act-dot" aria-hidden="true"></span>' : '') + '</div>';
    }

    let body = '', cmd = '', out = '';
    if (a.name === 'preview') {
      body = '<span class="act-k">' + esc(t('pv.title')) + '</span><code class="act-cmd">' + esc(a.target || '') + '</code>';
    } else if (a.name === 'run') {
      cmd = String(a.detail || a.target || '').trim();
      const first = String(a.target || cmd.split('\n')[0] || '').trim();
      body = '<span class="act-k">' + esc(t('act.run')) + '</span><code class="act-cmd">' + esc(first) + '</code>';
      if (!running && !bad) {
        const m = String(a.summary || '').match(/\(exit (-?\d+)\)/);
        body += '<span class="act-note">' + esc(m && m[1] !== '0' ? 'exit ' + m[1] : 'ok') + '</span>';
      }
      out = String(a.output || '').trim();
    } else if (a.name === 'read_file') {
      body = '<span class="act-k">' + esc(t('activity.read')) + '</span><code class="act-cmd">' + esc(a.target || '') + '</code>';
    } else if (a.name === 'search_files') {
      body = '<span class="act-k">' + esc(t('activity.search')) + '</span><code class="act-cmd">' + esc(a.target) + '</code>';
      out = String(a.output || '').trim();
    } else if (a.name === 'list_files') {
      body = '<span class="act-k">' + esc(t('act.list')) + '</span><code class="act-cmd">' + esc(a.target || '.') + '</code>';
      const m = String(a.summary || '').match(/^Listed (\d+)/);
      if (m) body += '<span class="act-note">' + esc(t('act.items', { n: m[1] })) + '</span>';
    } else if (a.name === 'make_dir') {
      body = '<span class="act-k">' + esc(t('act.mkdir')) + '</span><code class="act-cmd">' + esc(a.target || '') + '</code>';
    } else if (a.name === 'delete') {
      // Deleting reads as a sentence; the removed code lines are never shown.
      const target = String(a.target || '');
      const sentence = running ? t('act.deleting', { target })
        : bad ? t('act.delete_denied', { target }) : t('act.deleted', { target });
      body = '<span class="act-k">' + esc(sentence) + '</span>';
    } else if (a.name === 'write_file') {
      body = '<span class="act-k">' + esc(t('activity.write')) + '</span><code class="act-cmd">' + esc(a.target || '') + '</code>';
    } else {
      body = '<span class="act-k">' + esc(a.summary || a.name) + '</span>';
    }
    if (bad) body += '<span class="chg-bad">' + esc(a.denied ? t('activity.denied') : t('activity.failed')) + '</span>';
    else if (running) body += '<span class="act-note">' + esc(t('act.running')) + '</span>';
    if (dur) body += '<span class="act-time">' + esc(dur) + '</span>';
    const ico = running ? '<span class="act-dot" aria-hidden="true"></span>'
      : bad ? '<span class="act-x" aria-hidden="true">×</span>'
      : '<span class="act-ok" aria-hidden="true">' + ICONS.check + '</span>';
    const row = ico + '<span class="act-text">' + body + '</span>';
    if (cmd || out) {
      const full = cmd ? '<pre class="act-pre"><code>' + Highlight.code(cmd, 'powershell') + '</code></pre>' : '';
      const output = out ? '<div class="act-output-label">' + esc(t('act.output')) + '</div><pre class="act-pre act-out"><code>' + esc(out) + '</code></pre>' : '';
      return '<details class="act expandable' + (bad ? ' bad' : '') + '" title="' + esc(a.summary || '') + '"><summary>' + row +
        '<span class="chev" aria-hidden="true">' + CHEV + '</span></summary>' + full + output + '</details>';
    }
    return '<div class="act' + (bad ? ' bad' : '') + (running ? ' running' : '') + '" title="' + esc(a.summary || '') + '">' + row + '</div>';
  }

  // Visible reasoning from a tool round: a quiet collapsible "Thought 2.4s" row.
  function thoughtHtml(th) {
    const s = secsLabel(th.seconds || 0);
    const label = s ? t('act.thought_for', { s }) : t('act.thought');
    return '<details class="act expandable thought"><summary><span class="act-thought-ico" aria-hidden="true">' + ICONS.spark + '</span>' +
      '<span class="act-text"><span class="act-k">' + esc(label) + '</span></span><span class="chev" aria-hidden="true">' + CHEV + '</span></summary>' +
      '<pre class="act-pre act-thought-text"><code>' + esc(th.text || '') + '</code></pre></details>';
  }

  function actionView(a) {
    if (isChangeAction(a)) return changeCard(a);
    return actionChip(a);
  }
  function actionsHtml(actions) {
    if (!actions || !actions.length) return '';
    return '<div class="acts">' + actions.map(actionView).join('') + '</div>';
  }

  function renderChat() {
    const box = $('#messages'); box.innerHTML = '';
    const title = S.conv ? (S.conv.title || t('chat.untitled')) : t('chat.untitled');
    $('#chatTitle').textContent = title; $('#chatTitle').title = S.conv ? t('chat.rename') : '';
    const inner = document.createElement('div'); inner.className = 'messages-inner'; box.appendChild(inner);

    const fresh = !S.conv || !S.conv.messages.length;
    $('#view-chat').classList.toggle('is-new', fresh);
    if (fresh) {
      inner.innerHTML = '<div class="empty">' + markHtml('big-mark') + '<h2>' + esc(profileName() ? t('start.hello', {name:profileName()}) : t('empty.chat.title')) +
        '</h2></div>';
      return;
    }
    S.conv.messages.forEach((m, i) => inner.appendChild(messageEl(m, i === S.conv.messages.length - 1)));
    box.scrollTop = box.scrollHeight;
  }

  function messageEl(m, isLast) {
    const el = document.createElement('div'); el.className = 'msg ' + m.role;
    if (m.role === 'user') {
      const files = (m.files || []).map(n => '<span class="file-chip small">' + esc(n) + '</span>').join('');
      el.innerHTML = '<div class="bubble">' + esc(m.content) + (files ? '<div class="bubble-files">' + files + '</div>' : '') + '</div>';
    } else {
      el.innerHTML = markHtml('avatar') + '<div class="body">' +
        '<div class="who"><span class="who-name">' + esc(t('chat.lantern')) + '</span>' +
        (m.model ? '<span class="who-sep">·</span><span class="who-model">' + esc(m.model) + '</span>' : '') + '</div>' +
        '<div class="md">' + Markdown.render(m.content) + '</div>' + actionsHtml(m.actions) +
        '<div class="msg-actions"><button class="icon-btn copy-msg-btn" data-act="copy-msg" title="' + esc(t('chat.copy')) + '" aria-label="' + esc(t('chat.copy')) + '">' + ICONS.copy + '</button>' +
        (isLast ? '<button class="btn small-btn" data-act="regen">' + esc(t('chat.regenerate')) + '</button>' : '') + '</div></div>';
      el._raw = m.content;
    }
    return el;
  }

  function inner() { return $('#messages .messages-inner'); }

  function startAssistantPlaceholder(who) {
    const el = document.createElement('div'); el.className = 'msg assistant live';
    el.innerHTML = markHtml('avatar') + '<div class="body"><div class="who"></div>' +
      '<div class="live-parallel" hidden></div>' +
      '<div class="thinking" role="status"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="thinking-label"></span></div>' +
      '<div class="md" hidden></div>' +
      '<div class="live-changes" hidden></div>' +
      '<details class="live-log" hidden><summary><span class="live-log-title"></span><span class="live-log-count"></span>' +
      '<span class="chev" aria-hidden="true">' + CHEV + '</span></summary><div class="live-log-body"></div></details></div>';
    $('.who', el).textContent = who || '';
    $('.who', el).hidden = !who;
    inner().appendChild(el);
    const s = {
      el, md: $('.md', el), who: $('.who', el), thinking: $('.thinking', el), parallelEl: $('.live-parallel', el),
      changes: $('.live-changes', el), log: $('.live-log', el), actions: [], thoughts: [], parallel: null,
      text: '', raf: 0, tick: 0,
    };
    const started = Date.now();
    const label = $('.thinking-label', el);
    const tick = () => {
      if (S.stream !== s || !label) return;
      if (!S.stopping) label.textContent = (s.phase ? s.phase + ' · ' : '') + t('chat.working', { s: Math.floor((Date.now() - started) / 1000) });
    };
    label.textContent = t('chat.working', { s: 0 });
    s.tick = setInterval(tick, 1000);
    S.stream = s;
    renderLiveActivity(s);
    scrollDown(true);
  }

  function stepLabel(a) {
    const target = a.target || '';
    switch (a.name) {
      case 'read_file': return t('act.reading', { target });
      case 'search_files': return t('act.searching', { target });
      case 'list_files': return t('act.listing', { target: target || '.' });
      case 'run': return t('act.running_cmd', { cmd: target });
      case 'make_dir': return t('act.mkdir') + ' ' + target;
      case 'write_file': return t('change.writing') + ' ' + target;
      case 'delete': return t('activity.delete') + ' ' + target;
      default: return a.summary || a.name;
    }
  }

  function renderLiveActivity(s) {
    if (!s) return;
    const changes = s.actions.filter(isChangeAction);
    const others = s.actions.filter(a => !isChangeAction(a));
    const thoughts = s.thoughts || [];
    if (s.changes) {
      s.changes.hidden = !changes.length;
      if (changes.length) s.changes.innerHTML = changes.map(changeCard).join('');
    }
    if (s.log) {
      const total = others.length + thoughts.length;
      s.log.hidden = !total;
      if (total) {
        const current = others.find(a => a.state === 'start');
        $('.live-log-title', s.log).textContent = current ? stepLabel(current)
          : (total === 1 ? t('act.one_step') : t('act.steps', { n: total }));
        $('.live-log-count', s.log).textContent = current ? '…' : '';
        $('.live-log-body', s.log).innerHTML = thoughts.map(thoughtHtml).join('') + others.map(actionChip).join('');
      }
    }
    scrollDown();
  }

  // Compact progress indicator for Parallel AI: one row per independent answer, then the judge.
  function renderParallel(s) {
    const box = s && s.parallelEl;
    if (!box) return;
    const p = s.parallel;
    if (!p) { box.hidden = true; return; }
    box.hidden = false;
    const total = p.total || 0;
    const rows = [];
    for (let i = 0; i < total; i++) {
      const it = p.items[i] || {};
      const done = it.state === 'done';
      const failed = p.stopped && !done;
      const label = t('parallel.answer', { i: i + 1, n: total });
      let meta = '';
      if (done) meta = [secsLabel(it.seconds), it.tokens ? t('parallel.tokens', { n: it.tokens }) : ''].filter(Boolean).join(' · ');
      else if (it.state === 'start') meta = t('parallel.writing');
      else if (!failed && !(p.judge && p.judge.state === 'done')) meta = t('parallel.waiting');
      rows.push('<div class="par-row' + (done ? ' done' : '') + '">' +
        '<span class="par-name">' + esc(label) + '</span><span class="par-meta">' + esc(meta) + '</span></div>');
    }
    if (p.judge) {
      const j = p.judge, done = j.state === 'done' && j.winner >= 0;
      const label = done ? t('parallel.chosen', { i: j.winner + 1 }) : t('parallel.comparing', { n: total || j.total });
      rows.push('<div class="par-row judge' + (done ? ' done' : '') + '">' +
        '<span class="par-name">' + esc(label) + '</span><span class="par-meta">' + esc(done ? t('parallel.judge_name') : '') + '</span></div>');
    }
    const completed = p.items.filter(item => item.state === 'done').length;
    const percent = p.judge?.state === 'done' && p.judge.winner >= 0 ? 100 : Math.round(100 * completed / (total + 1));
    box.innerHTML = '<div class="par-head"><progress max="100" value="'+percent+'" aria-label="'+esc(t('parallel.title'))+'"></progress><span>'+percent+'%</span></div>' + rows.join('');
    scrollDown();
  }

  function pushAction(ev) {
    const s = S.stream; if (!s) return;
    const existing = ev.id ? s.actions.find(a => a.id === ev.id) : null;
    if (existing) Object.assign(existing, ev); else s.actions.push(ev);
    if (ev.state === 'start') showThinking(true);
    renderLiveActivity(s);
  }

  function scrollDown(force) {
    const b = $('#messages');
    if (force || b.scrollHeight - b.scrollTop - b.clientHeight < 140) b.scrollTop = b.scrollHeight;
  }

  function paintStream() {
    const s = S.stream; if (!s) return; s.raf = 0;
    s.md.innerHTML = Markdown.render(s.text) + '<span class="cursor"></span>'; scrollDown();
  }

  // ------------------------------------------------------------ sending

  function setGenerating(on) {
    S.generating = on;
    if (!on) { S.stopping = false; }
    dictation.setGenerating(on);
    if (on) { closeMenu(); closeAccess(); }
    $('#sendBtn').hidden = on; $('#stopBtn').hidden = !on;
    $('#stopBtn').disabled = on && S.stopping;
    $('#input').disabled = false;
    $('#newChat').disabled = on;
    $('#efficiencyToggle').disabled = $('#modelPicker').disabled = $('#resetEffort').disabled = $('#effortPicker').disabled = on; $('#accessPicker').disabled = on;
    renderPicker(); renderModels();
  }

  function hasUsableTextModel() {
    if (S.settings.chat_model) {
      const m = S.models.find(x => x.id === S.settings.chat_model);
      if (m && isText(m.kind)) return true;
    }
    return S.models.some(m => isText(m.kind));
  }

  // ------------------------------------------------------------ attachments

  function renderAttachments() {
    const box = $('#attachments'); if (!box) return;
    if (!S.attachments.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = S.attachments.map((a, i) => {
      const size = fmtBytes(a.size);
      const meta = [size, a.kind === 'image' ? t('attach.image_tag') : ''].filter(Boolean).join(' · ');
      return '<span class="file-chip' + (a.kind === 'image' ? ' image' : '') + '">' +
        (a.png ? '<img alt="" width="24" height="24" style="object-fit:cover;border-radius:4px" src="data:image/png;base64,'+a.png+'">' : '') +
        '<span class="file-chip-name">' + esc(a.name) + '</span>' +
        (meta ? '<span class="file-chip-meta">' + esc(meta) + '</span>' : '') +
        '<button type="button" class="file-chip-x" data-remove-attach="' + i + '" aria-label="' + esc(t('attach.remove')) + '">&times;</button></span>';
    }).join('');
  }

  async function readPickedFile(picked) {
    let file, blob;
    if (typeof picked === 'string') {
      file = await Bridge.call('file_read', { path: picked });
      if (file.kind !== 'image') return file;
      blob = new Blob([Uint8Array.from(atob(file.bytes), c=>c.charCodeAt(0))]);
    } else {
      file = picked;
      if (!picked.type.startsWith('image/')) return {name:file.name,size:file.size,kind:'text',text:await file.text()};
      blob = picked;
    }
    if (blob.size > 16*1024*1024) throw Error(t('attach.limit'));
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(1,1280/Math.max(bitmap.width,bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1,Math.round(bitmap.width*scale));
      canvas.height = Math.max(1,Math.round(bitmap.height*scale));
      const ctx = canvas.getContext('2d',{alpha:false});
      ctx.fillStyle = '#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      return {name:file.name,size:file.size,kind:'image',png:canvas.toDataURL('image/png').split(',')[1]};
    } finally { bitmap.close(); }
  }

  async function addAttachments(pasted) {
    if (S.generating) return;
    let picked;
    try { picked = pasted || await Bridge.pickFiles(t('attach.title')); } catch (e) { return fail(e); }
    let images = 0;
    for (const p of picked || []) {
      let f;
      try { f = await readPickedFile(p); } catch (e) { toast((e && e.message) || String(e), true); continue; }
      if (f.kind === 'binary') { toast(t('attach.unsupported', { name: f.name }), true); continue; }
      if (f.kind === 'image') {
        if (S.attachments.filter(a=>a.png).length>=3) {toast(t('attach.limit'),true);continue;}
        images++;
      }
      S.attachments.push(f);
    }
    renderAttachments();
    if (images && !S.catalog.some(c=>c.slot==='vision' && c.installed)) toast(t('attach.image_note'), true);
  }

  function attachmentsContext() {
    return S.attachments.filter(a=>!a.png).map(a => {
      return '### File: ' + a.name + '\n' + (a.text || '') + (a.truncated ? '\n[The file was long and was shortened.]' : '');
    }).join('\n\n');
  }

  async function send(text, regenerate, extra = {}) {
    if (S.generating || dictation.active()) return false;
    if (!hasUsableTextModel() && !extra.images?.length && !regenerate) {
      toast(t('model.need_chat'), true);
      openMenu();
      return false;
    }
    try {
      await pendingSettings;
      if (!S.activeId) {
        const c = await Bridge.call('conv_new', { mode: 'chat' });
        S.activeId = c.id; S.conv = c;
      }
      if (!regenerate) {
        const files = extra.files || [];
        S.conv.messages.push({ role: 'user', content: text, ts: Date.now() / 1000, model: '', files });
        if (S.conv.messages.length === 1) renderChat(); else inner().appendChild(messageEl(S.conv.messages.at(-1), false));
        const prev = $$('.msg.assistant:not(.live) [data-act="regen"]'); prev.forEach(b => b.remove());
      } else {
        const last = $$('.msg.assistant').at(-1); if (last) last.remove();
        if (S.conv.messages.at(-1)?.role === 'assistant') S.conv.messages.pop();
      }
      setGenerating(true);
      startAssistantPlaceholder('');
      await Bridge.call('chat_send', {
        id: S.activeId, text, regenerate: !!regenerate,
        context: regenerate ? '' : (extra.context || ''),
        files: regenerate ? [] : (extra.files || []),
        images: regenerate ? [] : (extra.images || []),
      });
      return true;
    } catch (e) { setGenerating(false); S.stream = null; fail(e); await reloadConv(); return false; }
  }

  // Design Mode asks the same chat pipeline to edit the real source. The hidden context
  // carries the selected element, its source and its styles so small models have the facts.
  window.LanternDesign = {
    isBusy: () => !!S.generating,
    async apply(detail) {
      if (S.generating) { toast(t('pv.design_busy'), true); return false; }
      if (!detail || !detail.instruction) return false;
      try { await Bridge.call('sandbox', { op: 'design-begin' }); }
      catch (e) { fail(e); return false; }
      return await send(detail.instruction, false, {
        context: detail.context || '',
        files: detail.files || [],
      });
    },
  };

  async function reloadConv() {
    if (!S.activeId) return;
    try { S.conv = await Bridge.call('conv_get', { id: S.activeId }); } catch (_) { S.conv = null; S.activeId = null; }
    await refreshConvs(); renderChat();
  }

  function showThinking(on) {
    const s = S.stream; if (!s) return;
    s.thinking.hidden = !on;
    s.md.hidden = on;
  }

  function onChatEvent(p) {
    if (p.id !== S.activeId || !S.stream) return;
    const ev = p.event;
    if (ev.type === 'loading_model') {
      S.loadingName = ev.name;
      S.stream.who.hidden = false;
      S.stream.who.textContent = t('chat.warming', { name: ev.name });
      renderLiveActivity(S.stream);
      showThinking(true);
    } else if (ev.type === 'started') {
      S.loadingName = null;
      S.stream.who.hidden = false;
      S.stream.who.innerHTML = '<span class="who-name">' + esc(t('chat.lantern')) + '</span><span class="who-sep">·</span><span class="who-model">' + esc(ev.model) + '</span>';
      renderLiveActivity(S.stream); refreshStatus();
    } else if (ev.type === 'progress') {
      S.stream.phase=ev.text;
      $('.thinking-label',S.stream.thinking).textContent=ev.text;
      if(window.lanternTalk?.active()) $('#talkStatus').textContent=ev.text;
      showThinking(true);
    } else if (ev.type === 'token') {
      showThinking(false);
      S.stream.text += ev.text;
      if (!S.stream.raf) S.stream.raf = requestAnimationFrame(paintStream);
    } else if (ev.type === 'clear') {
      S.stream.text = '';
      S.stream.actions = S.stream.actions.filter(a=>a.state==='done');
      S.stream.thoughts = [];
      renderLiveActivity(S.stream);
      showThinking(true);
      if (!S.stream.raf) S.stream.raf = requestAnimationFrame(paintStream);
    } else if (ev.type === 'preview') {
      Preview.attach(ev.path);
    } else if (ev.type === 'action') {
      pushAction(ev);
    } else if (ev.type === 'think') {
      S.stream.thoughts.push({ text: ev.text || '', seconds: ev.seconds || 0 });
      renderLiveActivity(S.stream);
    } else if (ev.type === 'parallel') {
      const p = S.stream.parallel || (S.stream.parallel = { total: ev.total, items: [] });
      p.total = ev.total; p.items[ev.index] = ev;
      renderParallel(S.stream);
      showThinking(false);
    } else if (ev.type === 'judge') {
      const p = S.stream.parallel || (S.stream.parallel = { total: ev.total, items: [] });
      p.total = p.total || ev.total; p.judge = ev;
      renderParallel(S.stream);
    } else if (ev.type === 'approval') {
      askApproval(ev);
    }
  }

  async function askApproval(ev) {
    Preview.restore();
    const allow = await dialog({
      text: t('dlg.action'),
      detail: ev.detail,
      ok: t('dlg.allow'),
      cancel: t('dlg.deny'),
    });
    try { await Bridge.call('action_answer', { id: ev.id, allow: !!allow }); }
    catch (e) { fail(e); }
    if (S.stream) showThinking(true);
  }

  async function onChatEnd(p) {
    S.loadingName = null;
    const err = p.error;
    if (S.stream) {
      cancelAnimationFrame(S.stream.raf);
      clearInterval(S.stream.tick);
      S.stream = null;
    }
    setGenerating(false);
    await reloadConv();
    const lastReply=S.conv?.messages.at(-1);
    window.lanternTalk?.reply(err || (lastReply?.role==='assistant' ? lastReply.content : ''));
    S.stopped = false;
    if (err) {
      const e = document.createElement('div'); e.className = 'msg assistant';
      e.innerHTML = markHtml('avatar') + '<div class="body"><div class="err"></div></div>'; $('.err', e).textContent = err;
      inner().appendChild(e); scrollDown(true);
    }
    Preview.designChatEnd(S.conv?.messages.at(-1)?.actions?.some(a=>a.name==='write_file' && a.ok));
    refreshStatus();
    if (S.view === 'settings' && S.settingsTab === 'stats') refreshStats();
  }

  // ------------------------------------------------------------ model picker & menu

  async function refreshStatus() {
    try { S.status = await Bridge.call('status'); } catch (_) { return; }
    if (S.status && S.status.downloading && !S.downloads[S.status.downloading]) {
      S.downloads[S.status.downloading] = { phase: 'downloading', percent: 0 };
    }
    renderPicker(); renderMenu(); renderSetupModels(); if (S.view === 'models') renderModels();
  }

  function pickerName(model) {
    const name = model.name.replace(/^Lantern /, '');
    return model.version ? name + ' ' + model.version : name;
  }

  function selectedChatId() { return (S.settings && S.settings.chat_model) || ''; }

  function renderPicker() {
    const btn = $('#modelPicker'), nameEl = $('#modelPickerName');
    if (!btn || !S.settings) return;
    let name = t('model.auto');
    const id = selectedChatId();
    if (id) {
      const m = S.catalog.find(x => x.model_id === id) || S.models.find(x => x.id === id);
      if (m) name = pickerName(m);
    }
    nameEl.textContent = name;
    $('#selectedModelName').textContent = name;
    $('#chooseModel').title = t('model.choose');
    $('#modelMenu').setAttribute('aria-label', t('model.choose'));
    $('#effortMenu').setAttribute('aria-label', t('effort.title'));
    btn.classList.remove('locked');
    btn.title = t('model.choose') + ' · ' + t('effort.title');
    renderEffortPicker();
    renderAccessPicker();
  }

  function currentEffort() { return (S.settings && S.settings.effort) || 'medium'; }
  function currentAccess() { return (S.settings && S.settings.access) || 'confirm'; }

  function previewEffort(position) {
    const slider = $('#effortPicker');
    const key = 'effort.' + EFFORTS[slider.value];
    const label = t(key);
    $('#effortPickerName').textContent = label;
    $('#effortSummary').textContent = label;
    slider.setAttribute('aria-valuetext', label);
    slider.title = t(key + '.desc');
    slider.parentElement.style.setProperty('--level', position ?? slider.value / slider.max);
  }

  function renderEffortPicker() {
    const slider = $('#effortPicker');
    const leaf = $('#efficiencyToggle');
    leaf.setAttribute('aria-pressed', String(!!S.settings.efficiency_mode));
    leaf.title = t('efficiency.help');
    $('#efficiencyNote').hidden = !S.settings.efficiency_mode;
    if (slider.parentElement.classList.contains('dragging')) return;
    slider.value = Math.max(0, EFFORTS.indexOf(currentEffort()));
    slider.setAttribute('aria-label', t('effort.title'));
    $('#resetEffort').title = t('effort.reset');
    $('#resetEffort').setAttribute('aria-label', t('effort.reset'));
    previewEffort();
  }

  function wireEffort() {
    const slider = $('#effortPicker');
    const rail = slider.parentElement;
    const track = $('.effort-track', rail);
    let pointer = null;
    const move = event => {
      if (event.pointerId !== pointer) return;
      const rect = track.getBoundingClientRect();
      const position = Math.min(1, Math.max(0, (rect.bottom - event.clientY) / rect.height));
      const step = Math.round(position * slider.max);
      slider.value = step;
      // Light detents around each stop, with a continuous thumb between them.
      const distance = position - step / slider.max;
      const weight = Math.max(0, 1 - Math.abs(distance) * 12);
      previewEffort(position - distance * weight * .65);
    };
    const finish = commit => {
      if (pointer === null) return;
      const id = pointer;
      pointer = null;
      rail.classList.remove('dragging');
      if (slider.hasPointerCapture(id)) slider.releasePointerCapture(id);
      if (!commit) return renderEffortPicker();
      previewEffort();
      if (EFFORTS[slider.value] !== currentEffort()) selectEffort(EFFORTS[slider.value]);
    };
    slider.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0 || pointer !== null) return;
      event.preventDefault();
      slider.focus({ preventScroll: true });
      pointer = event.pointerId;
      slider.setPointerCapture(pointer);
      rail.classList.add('dragging');
      move(event);
    };
    slider.onpointermove = move;
    slider.onpointerup = e => {
      if (e.pointerId === pointer) { move(e); finish(true); }
    };
    slider.onlostpointercapture = slider.onpointercancel = () => finish(false);
    slider.oninput = () => previewEffort();
    slider.onchange = () => { if (pointer === null) selectEffort(EFFORTS[slider.value]); };
    slider.onkeydown = e => {
      if (e.key === 'Escape') finish(false);
      if (!['ArrowUp','ArrowDown','ArrowRight','ArrowLeft','Home','End'].includes(e.key)) return;
      e.preventDefault();
      if (pointer !== null) return;
      const previous = slider.value;
      if (e.key === 'Home') slider.value = slider.min;
      else if (e.key === 'End') slider.value = slider.max;
      else slider.value = Number(previous) + (['ArrowRight','ArrowUp'].includes(e.key) ? 1 : -1);
      if (slider.value !== previous) {
        previewEffort();
        selectEffort(EFFORTS[slider.value]);
      }
    };
    $('#resetEffort').onclick = () => selectEffort('medium');
    $('#efficiencyToggle').onclick = async e => {
      const enabled = e.currentTarget.getAttribute('aria-pressed') !== 'true';
      e.currentTarget.setAttribute('aria-pressed', String(enabled));
      await saveSettings({ efficiency_mode: enabled });
      renderEffortPicker();
    };
  }

  function renderAccessPicker() {
    const el = $('#accessPickerName');
    if (el) el.textContent = t('access.' + currentAccess());
    const btn = $('#accessPicker');
    if (btn) {
      btn.title = t('access.' + currentAccess() + '.desc');
      btn.classList.toggle('full', currentAccess() === 'full');
      btn.setAttribute('aria-expanded', S.accessOpen ? 'true' : 'false');
    }
    renderAccessMenu();
  }

  function renderAccessMenu() {
    const menu = $('#accessMenu'); if (!menu) return;
    if (!S.accessOpen) { menu.hidden = true; return; }
    menu.innerHTML = ['confirm', 'full'].map(v => {
      const on = currentAccess() === v;
      return '<button type="button" class="pop-item' + (on ? ' selected' : '') + '" role="option" aria-selected="' + on + '" data-access="' + v + '">' +
        '<span class="pop-item-text"><span class="pop-item-name">' + esc(t('access.' + v)) + '</span>' +
        '<span class="pop-item-desc">' + esc(t('access.' + v + '.desc')) + '</span></span>' +
        (on ? '<span class="row-check">' + ICONS.check + '</span>' : '') + '</button>';
    }).join('');
    menu.hidden = false;
  }

  function updatePlaceholder() {
    const input = $('#input'); if (!input) return;
    input.placeholder = t('chat.placeholder');
  }

  function downloadMarkup(slot) {
    const d = S.downloads[slot];
    if (!d) return '';
    const pct = Math.max(0, Math.min(100, d.percent || 0));
    const label = d.phase === 'verifying' ? t('model.verifying', { pct }) : t('model.downloading', { pct });
    return '<span class="dl"><span class="dl-text">' + esc(label) + '</span><span class="progress"><span style="width:' + pct + '%"></span></span>' +
      '<button type="button" class="link-btn" data-cancel-download="' + esc(slot) + '">' + esc(t('model.cancel')) + '</button></span>';
  }

  function renderMenu() {
    const menu = $('#modelMenu');
    menu.hidden = !S.menuOpen;
    if (!S.menuOpen) return;

    const id = selectedChatId();
    const row = (name, value, selected, extra = '', desc = '') =>
      '<button type="button" class="model-row' + (selected ? ' selected' : '') +
      '" aria-pressed="' + selected + '" ' + (value ? 'data-select="' + esc(value) + '"' : extra) + '>' +
      '<span class="row-main"><span class="row-name">' + esc(name) + '</span>' +
      (desc ? '<span class="row-desc">' + esc(desc) + '</span>' : '') + '</span>' +
      (selected ? '<span class="row-check" aria-hidden="true">' + ICONS.check + '</span>' : '') + '</button>';

    let html = '<div class="menu-head">' + esc(t('model.choose')) + '</div>';
    html += row(t('model.auto'), 'auto', !id, '', t('model.auto.desc'));
    for (const c of S.catalog) {
      const value = c.installed && c.usable ? c.model_id : null;
      const fallback = c.usable ? 'data-manage title="' + esc(t('model.manage')) + '"' :
        'disabled title="' + esc(t('model.not_enabled')) + '"';
      html += row(pickerName(c), value, !!value && value === id, fallback);
    }
    menu.innerHTML = html;
    fitMenu();
  }

  function fitMenu() {
    const menu = S.menuOpen ? $('#modelMenu') : $('#effortMenu');
    if (!menu || menu.hidden) return;
    const rect = menu.parentElement.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    const down = rect.top < 300 && below > rect.top;
    menu.classList.toggle('below', down);
    menu.style.maxHeight = Math.min(344, Math.max(100, (down ? below : rect.top) - 22)) + 'px';
  }

  function closeAccess() { S.accessOpen = false; renderAccessMenu(); const b = $('#accessPicker'); if (b) b.setAttribute('aria-expanded', 'false'); }
  function openAccess() { closeMenu(); S.accessOpen = true; renderAccessMenu(); $('#accessPicker').setAttribute('aria-expanded', 'true'); }

  function openMenu() {
    closeAccess();
    $('#effortMenu').hidden = true;
    $('#chooseModel').setAttribute('aria-expanded', 'true');
    $('#modelPicker').setAttribute('aria-expanded', 'true');
    S.menuOpen = true;
    renderMenu();
    $('#modelMenu .model-row.selected')?.focus({ preventScroll: true });
  }
  function closeMenu() {
    S.menuOpen = false;
    $('#effortMenu').hidden = true;
    $('#chooseModel').setAttribute('aria-expanded', 'false');
    $('#modelPicker').setAttribute('aria-expanded', 'false');
    renderMenu();
  }
  function openEffort() {
    closeAccess();
    closeMenu();
    $('#effortMenu').hidden = false;
    $('#modelPicker').setAttribute('aria-expanded', 'true');
    fitMenu();
  }

  // Serialize full-settings writes so a quick drag followed by a toggle preserves both.
  let pendingSettings = Promise.resolve();
  function commitSettings(patch) {
    const next = pendingSettings.then(async () => {
      S.settings = await Bridge.call('settings_set', { settings: { ...S.settings, ...patch } });
    });
    pendingSettings = next.catch(() => {});
    return next;
  }

  async function selectModel(id) {
    if (id !== 'auto' && !S.catalog.some(c => c.installed && c.usable && c.model_id === id)) return;
    if (S.generating) return;
    const next = id === 'auto' ? '' : id;
    try {
      await commitSettings({ chat_model: next });
    } catch (e) { return fail(e); }
    closeMenu(); renderPicker(); renderMenu(); renderModels();
  }

  async function selectEffort(effort) {
    if (S.generating) return;
    try {
      await commitSettings({ effort });
    } catch (e) { renderEffortPicker(); return fail(e); }
    $('#setEffort').value = S.settings.effort;
    renderPicker();
  }

  async function selectAccess(access) {
    if (S.generating) return;
    try {
      await commitSettings({ access });
    } catch (e) { return fail(e); }
    const other = $('#setAccess'); if (other) other.value = S.settings.access;
    closeAccess(); renderPicker();
  }

  // ------------------------------------------------------------ downloads

  let storage = null, savingDrive = false, driveRequest = 0;
  function showDrives() {
    if (!storage) return;
    const { selected, drives } = storage;
    const current = drives.find(d => d.letter === selected);
    for (const row of $$('.model-drive')) {
      row.hidden = !selected && !drives.length;
      const select = $('select', row);
      const options = drives.map(d => new Option(d.letter + '  ·  ' + t('drive.free', {size: fmtMB(d.free_mb)}), d.letter));
      if (!current) {
        const offline = new Option(selected + '  ·  ' + t('drive.offline'), selected);
        offline.disabled = true;
        options.unshift(offline);
      }
      select.replaceChildren(...options);
      select.value = selected;
      select.disabled = savingDrive || !drives.length || Object.keys(S.downloads).length > 0;
      $('.help', row).textContent = current?.path || t('drive.offline');
    }
  }

  async function refreshDrives() {
    if (savingDrive) return;
    const request = ++driveRequest;
    try {
      const info = await Bridge.call('model_storage');
      if (request === driveRequest) { storage = info; showDrives(); }
    } catch (e) { fail(e); }
  }

  async function chooseDrive(event) {
    const drive = event.target.value;
    savingDrive = true;
    ++driveRequest;
    $$('.model-drive select').forEach(el => el.disabled = true);
    try {
      storage = await Bridge.call('model_drive_set', { drive });
      await refreshModels();
    } catch (e) { fail(e); }
    finally { savingDrive = false; showDrives(); }
  }

  function startDownload(slot) {
    if (savingDrive) return;
    if (storage?.selected && !storage.drives.some(d => d.letter === storage.selected)) {
      toast(t('drive.offline'), true); refreshDrives(); return;
    }
    if (S.downloads[slot]) return;
    S.downloads[slot] = { phase: 'downloading', percent: 0 };
    showDrives();
    renderMenu(); renderSetupModels(); if (S.view === 'models') renderModels();
    Bridge.call('model_download', { slot }).catch(e => {
      delete S.downloads[slot]; showDrives(); renderMenu(); renderModels(); fail(e);
    });
  }

  function cancelDownload() {
    Bridge.call('model_download_cancel').catch(fail);
  }

  function onDownloadProgress(p) {
    S.downloads[p.slot] = { phase: p.phase, percent: p.percent, done: p.done, total: p.total };
    const progress = $('#setupModels .progress span');
    if (!$('#setup').hidden && step === 2 && progress) {
      // Keep the cancel button mounted while progress events arrive.
      const pct = Math.max(0, Math.min(100, p.percent || 0));
      progress.style.width = pct + '%';
      $('#setupModels .dl-text').textContent = t(p.phase === 'verifying' ? 'model.verifying' : 'model.downloading', { pct });
      return;
    }
    renderMenu(); if (S.view === 'models') renderModels();
  }

  async function onDownloadDone(p) {
    delete S.downloads[p.slot];
    showDrives(); refreshDrives();
    if (p.error) {
      if (p.error === 'cancelled') toast(t('download.cancelled'));
      else fail(p.error);
    } else {
      toast(t('toast.downloaded', { name: (p.model && p.model.name) || '' }));
    }
    renderMenu(); await refreshModels();
  }

  // ------------------------------------------------------------ banner

  function renderBanner() {
    const b = $('#banner');
    const noText = S.modelsLoaded && !S.models.some(m => isText(m.kind)) && !S.catalog.some(c=>c.slot==='vision' && c.installed);
    if (noText) {
      b.hidden = false; b.className = 'banner error';
      b.textContent = t(S.catalog.some(c => c.slot === 'ember' && !c.installed) ? 'models.need_ember' : 'models.none');
    } else b.hidden = true;
  }

  // ------------------------------------------------------------ models view

  async function refreshModels() {
    try {
      const [models, catalog] = await Promise.all([Bridge.call('models_list'), Bridge.call('models_catalog')]);
      S.models = models; S.catalog = catalog; S.modelsLoaded = true;
      S.status = await Bridge.call('status');
      if (S.status && S.status.downloading && !S.downloads[S.status.downloading]) {
        S.downloads[S.status.downloading] = { phase: 'downloading', percent: 0 };
      }
    } catch (e) { fail(e); }
    renderModels(); renderPicker(); renderBanner(); renderMenu();
  }

  function catalogActions(c) {
    let a = '';
    if (S.downloads[c.slot]) {
      a += downloadMarkup(c.slot);
    } else if (!c.installed && c.usable) {
      a += '<button class="btn small-btn primary" data-download="' + esc(c.slot) + '">' + esc(t('model.download')) + '</button>';
    } else {
      const loaded = S.status && S.status.loaded_model_id === c.model_id;
      if (c.usable) {
        if (loaded) a += '<button class="btn small-btn" data-act="unload">' + esc(t('models.unload')) + '</button>';
        else a += '<button class="btn small-btn primary" data-act="load" ' + (S.generating ? 'disabled' : '') + '>' + esc(t('models.load')) + '</button>';
      }
      if (c.installed && c.model_id && c.model_id.startsWith('imported:')) {
        a += '<button class="btn small-btn" data-act="remove">' + esc(t('models.remove')) + '</button>';
      }
    }
    return a;
  }

  const modelGB = mb => (mb * 1048576 / 1e9).toLocaleString(I18N.get(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' GB';
  function cardForCatalog(c) {
    const card = document.createElement('div');
    card.className = 'card' + (c.installed ? ' installed' : '');
    const loaded = c.installed && c.model_id && S.status?.loaded_model_id === c.model_id;
    const icon = {chat: ICONS.chat, code: ICONS.code, image: ICONS.image, vision: ICONS.eye}[c.kind] || ICONS.cube;
    const info = [loaded ? t('models.loaded') : c.installed ? t('model.installed') : '',
      c.size_mb ? modelGB(c.size_mb) : '', !c.usable && (c.note || t('model.not_enabled'))].filter(Boolean);
    card.dataset.slot = c.slot;
    card.innerHTML = '<span class="ico model-icon" aria-hidden="true">' + icon + '</span>' +
      '<div class="model-copy"><h3>' + esc(c.name) + '</h3>' +
      '<div class="desc">' + esc(c.description || '') + '</div>' +
      (info.length ? '<div class="meta">' + esc(info.join(' · ')) + '</div>' : '') + '</div>' +
      '<div class="acts">' + catalogActions(c) + '</div>';
    return card;
  }

  function renderModels() {
    renderSetupModels();
    const list = $('#modelList'); if (!list) return;
    list.innerHTML = '';
    for (const c of S.catalog) list.appendChild(cardForCatalog(c));

    const dev = $('#deviceList'); dev.innerHTML = '';
    for (const d of (S.status ? S.status.devices : [])) {
      const c = document.createElement('div'); c.className = 'card device';
      c.innerHTML = '<h3>' + esc(d.description || d.name) + '</h3>' +
        (d.memory_total_mb ? '<div class="meta">' + esc(t('device.free', { free: fmtMB(d.memory_free_mb), total: fmtMB(d.memory_total_mb) })) + '</div>' : '');
      dev.appendChild(c);
    }
  }

  // ------------------------------------------------------------ settings view

  function fillSettings() {
    const s = S.settings;
    const sel = $('#setLang'); sel.innerHTML = I18N.languages().map(l => '<option value="' + l.code + '">' + esc(l.name) + '</option>').join('');
    sel.value = s.language; $('#setCompute').value = s.compute;
    $('#setCtx').value = String(s.context_size); $('#setTemp').value = s.temperature; $('#tempOut').textContent = Number(s.temperature).toFixed(2);
    $('#setEffort').value = s.effort || 'medium';
    $('#setAccess').value = s.access || 'confirm';
    const par = $('#setParallel'); if (par) par.checked = !!s.parallel_enabled;
    const pc = $('#setParallelCount'); if (pc) pc.value = String(s.parallel_count || 3);
    const pcf = $('#parallelCount'); if (pcf) pcf.hidden = !s.parallel_enabled;
    renderThemeGrid();
    updateAccessLabel();
  }

  function updateAccessLabel() {
    const other = $('#setAccess');
    if (other) other.value = currentAccess();
    renderAccessPicker();
  }

  function renderSettingsTab() {
    const tabs = ['appearance', 'model', 'memory', 'stats', 'general'];
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === S.settingsTab));
    tabs.forEach(n => { const el = $('#tab-' + n); if (el) el.hidden = S.settingsTab !== n; });
    if (S.settingsTab === 'stats') renderStats();
    if (S.settingsTab === 'memory') refreshMemories();
  }

  // ---- memory book settings tab

  async function refreshMemories() {
    try { S.memories = await Bridge.call('memory_list'); } catch (e) { fail(e); S.memories = []; }
    renderMemories();
    if (!S.conv?.messages.length) renderChat();
  }

  function renderMemories() {
    const box = $('#memoryList'); if (!box) return;
    const list = S.memories || [];
    const clear = $('#memoryClear'); if (clear) clear.hidden = !list.length;
    if (!list.length) {
      box.innerHTML = '<div class="memory-empty"><span class="memory-ico" aria-hidden="true">' + ICONS.book + '</span><span>' + esc(t('memory.empty')) + '</span></div>';
      return;
    }
    box.innerHTML = list.map(m =>
      '<div class="memory-row"><span class="memory-ico" aria-hidden="true">' + ICONS.book + '</span>' +
      '<div class="memory-main"><p class="memory-text">' + esc(m.id === 'profile-name' ? t('start.name') + ' · ' + m.text : m.text || '') + '</p>' +
      '<span class="memory-date">' + esc(t('memory.saved_on', { date: memoryDate(m.ts) })) + '</span></div>' +
      '<button type="button" class="icon-btn" data-forget="' + esc(m.id || '') + '" title="' + esc(t('memory.forget')) + '" aria-label="' + esc(t('memory.forget')) + '">' + ICONS.forget + '</button></div>'
    ).join('');
  }

  function memoryDate(ts) {
    if (!ts) return '';
    return new Date(Number(ts) * 1000).toLocaleDateString(I18N.get(), { year: 'numeric', month: 'short', day: 'numeric' });
  }

  async function refreshStats() {
    try { S.stats = await Bridge.call('stats_get'); } catch (e) { fail(e); return; }
    renderStats();
  }

  function compactNum(n) {
    n = Number(n || 0);
    if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (n >= 1e4) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return n.toLocaleString(I18N.get());
  }

  const dayIndexOf = key => Math.floor(Date.parse(key + 'T00:00:00Z') / 86400000);
  const keyOfDay = d => new Date(d * 86400000).toISOString().slice(0, 10);

  function bestStreak(days) {
    const nums = Object.keys(days).filter(k => Number(days[k]) > 0).map(dayIndexOf).sort((a, b) => a - b);
    let best = 0, run = 0, prev = null;
    for (const d of nums) {
      run = prev !== null && d === prev + 1 ? run + 1 : 1;
      if (run > best) best = run;
      prev = d;
    }
    return best;
  }

  function heatmap(days) {
    const endDay = Math.floor(Date.now() / 86400000);
    const dow = (endDay + 4) % 7;               // 0 = Sunday
    const startDay = endDay - 52 * 7 - dow;      // 53 weeks, ending this week
    const cols = 53;
    const values = Object.keys(days).map(k => Number(days[k]) || 0);
    const max = Math.max(1, ...values);
    let cells = '', months = '', lastMonth = -1;
    for (let c = 0; c < cols; c++) {
      const first = new Date((startDay + c * 7) * 86400000);
      const m = first.getUTCMonth();
      if (m !== lastMonth) {
        // The first (partial) month is skipped so its label cannot collide with the next one.
        months += c === 0 ? '<span></span>' : '<span>' + esc(first.toLocaleDateString(I18N.get(), { month: 'short' })) + '</span>';
        lastMonth = m;
      } else {
        months += '<span></span>';
      }
      for (let r = 0; r < 7; r++) {
        const d = startDay + c * 7 + r;
        if (d > endDay) { cells += '<span class="heat-cell future"></span>'; continue; }
        const key = keyOfDay(d);
        const v = Number(days[key]) || 0;
        let level = 0;
        if (v > 0) { const q = v / max; level = q > 0.75 ? 4 : q > 0.5 ? 3 : q > 0.25 ? 2 : 1; }
        const title = key + ' · ' + v.toLocaleString(I18N.get()) + ' ' + t('stats.hero').toLowerCase();
        cells += '<span class="heat-cell" data-level="' + level + '" title="' + esc(title) + '"></span>';
      }
    }
    const weekdays = ['', 'Mon', '', 'Wed', '', 'Fri', ''].map(x => '<span>' + x + '</span>').join('');
    return '<div class="heat-days">' + weekdays + '</div>' +
      '<div class="heat-main"><div class="heat-months">' + months + '</div>' +
      '<div class="heat-grid">' + cells + '</div></div>';
  }

  function renderStats() {
    const u = (S.stats && S.stats.usage) || {};
    const days = u.days || {};
    const total = (u.tokens_in || 0) + (u.tokens_out || 0);
    const big = $('#statBig'); if (!big) return;
    big.textContent = compactNum(total);
    const active = Object.keys(days).filter(k => Number(days[k]) > 0).length;
    $('#statStreak').textContent = bestStreak(days);
    $('#statActive').textContent = active;
    $('#statSessions').textContent = S.stats ? S.stats.conversations : 0;
    const mini = [
      ['stats.messages', u.messages_sent], ['stats.replies', u.replies],
      ['stats.tokens_in', u.tokens_in], ['stats.tokens_out', u.tokens_out],
    ];
    $('#statMini').innerHTML = mini.map(([k, v]) =>
      '<span class="stat-mini-item"><b>' + Number(v || 0).toLocaleString(I18N.get()) + '</b><span>' + esc(t(k)) + '</span></span>').join('');
    const heat = $('#heat');
    heat.innerHTML = heatmap(days);
    heat.scrollLeft = heat.scrollWidth;
    $('#statsSince').textContent = u.since
      ? t('stats.since', { date: new Date(u.since * 1000).toLocaleDateString(I18N.get(), { year: 'numeric', month: 'long', day: 'numeric' }) })
      : '';
    $('#statsWorkspace').textContent = (S.stats && S.stats.workspace) ? t('stats.workspace', { path: S.stats.workspace }) : '';
  }

  async function saveSettings(patch) {
    const before = S.settings.language;
    try {
      await commitSettings(patch);
      applyTheme(); renderThemeGrid();
      if (S.settings.language !== before) { applyLanguage(); fillSettings(); }
      renderPicker();
    } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------ wiring

  // Setup is a draft until Finish. Only explicitly started downloads run immediately.
  let step = 0, previewTheme, saving = false;
  const profileName = () => S.memories.find(m => m.id === 'profile-name')?.text || '';

  function openSetup() {
    $('#app').hidden = $('#toggleRail').hidden = true;
    $('#setup').hidden = false;
    previewTheme = S.settings.theme;
    const languages = $('#setupLang');
    languages.replaceChildren(...I18N.languages().map(l => new Option(l.name, l.code)));
    languages.value = I18N.get();
    $('#setupEffort').innerHTML = $('#setEffort').innerHTML;
    $('#setupEffort').value = currentEffort();
    $('#setupFast').checked = !!S.settings.efficiency_mode;
    $('#setupName').value = profileName();
    $('#setupPrompt').value = S.settings.custom_prompt || '';
    displayStep(0);
  }

  function displayStep(index) {
    step = index;
    I18N.set($('#setupLang').value);
    I18N.apply($('#setup'));
    if (step === 2) refreshDrives();
    renderThemeGrid($('#setupThemes'), previewTheme);
    $('#setupTitle').textContent = t(['start.welcome','start.profile','start.models'][step]);
    $('#setupIntro').textContent = t(['start.intro','start.personalize','start.hint'][step]);
    $('#setupBack').textContent = t(step ? 'start.back' : S.settings.setup_complete ? 'dlg.cancel' : 'start.skip');
    $('#setupNext').textContent = t(step === 2 ? 'start.finish' : 'start.next');
    document.querySelectorAll('.stage').forEach((el,i) => el.hidden = i !== step);
    document.querySelectorAll('#stepList li').forEach((el,i) => {
      el.classList.toggle('done', i < step);
      if (i === step) el.setAttribute('aria-current','step');
      else el.removeAttribute('aria-current');
    });
    renderSetupModels();
    $('#setupTitle').focus({preventScroll:true});
    $('#setup').scrollTop = 0;
  }

  function renderSetupModels() {
    if ($('#setup').hidden || step !== 2) return;
    const busy = Object.keys(S.downloads).length > 0;
    $('#setupHint').textContent = busy ? t('start.active') : '';
    $('#setupModels').innerHTML = S.catalog.filter(c => c.usable && (isText(c.kind) || c.kind==='vision')).map(c => {
      const action = c.installed ? '<span class="ready">' + esc(t('start.ready')) + '</span>' :
        S.downloads[c.slot] ? downloadMarkup(c.slot) :
        '<button class="btn" data-download="' + esc(c.slot) + '"' + (busy ? ' disabled' : '') + '>' + esc(t('model.download')) + '</button>';
      return '<div class="setup-model"><span class="ico">' + (c.kind === 'vision' ? ICONS.eye : c.kind === 'code' ? ICONS.code : ICONS.chat) +
        '</span><div><strong>' + esc(c.name) + '</strong><p class="help">' + esc(c.kind==='vision' ? c.description : t(c.kind === 'code' ? 'start.code' : 'start.chat')) +
        (c.size_mb ? ' · ' + esc(modelGB(c.size_mb)) : '') + '</p></div>' + action + '</div>';
    }).join('') || '<p class="help">' + esc(t('models.none')) + '</p>';
  }

  async function finishSetup(skip) {
    if (saving) return;
    saving = true;
    $('.setup-shell').inert = true;
    try {
      if (!skip) {
        const name = $('#setupName').value.trim();
        if (name !== profileName()) {
          await Bridge.call('memory_set_name', { name });
          await refreshMemories();
        }
        await commitSettings({ language: $('#setupLang').value, theme: previewTheme,
          effort: $('#setupEffort').value, efficiency_mode: $('#setupFast').checked,
          custom_prompt: $('#setupPrompt').value, setup_complete: true });
      } else if (!S.settings.setup_complete) {
        await commitSettings({ setup_complete: true });
      }
      $('#setup').hidden = true;
      $('#app').hidden = $('#toggleRail').hidden = false;
      applyTheme(); applyLanguage(); fillSettings();
      checkUpdates();
      if (S.view === 'chat') $('#input').focus();
      else $('#setupAgain').focus();
    } catch (e) { fail(e); }
    finally { saving = false; $('.setup-shell').inert = false; }
  }

  function wireSetup() {
    $('#setupLang').onchange = () => displayStep(step);
    $('#setupThemes').onclick = e => {
      const card = e.target.closest('[data-theme-value]');
      if (!card) return;
      document.documentElement.dataset.theme = previewTheme = card.dataset.themeValue;
      renderThemeGrid($('#setupThemes'), previewTheme);
      $('#setupThemes .active').focus();
    };
    $('#setupBack').onclick = () => step ? displayStep(step - 1) : finishSetup(true);
    $('#setupNext').onclick = () => step === 2 ? finishSetup(false) : displayStep(step + 1);
    $('#setupModels').onclick = e => {
      const btn = e.target.closest('button');
      if (btn?.dataset.download) startDownload(btn.dataset.download);
      else if (btn?.hasAttribute('data-cancel-download')) cancelDownload();
    };
    $('#setupAgain').onclick = async () => {
      await pendingSettings;
      await refreshMemories();
      openSetup();
    };
  }

  const narrowSidebar = () => matchMedia('(max-width: 760px)').matches;

  function updateSidebarLabels() {
    const app = $('#app'), rail = $('#toggleRail'); if (!rail) return;
    const collapsed = app.classList.contains('collapsed');
    const railLabel = t(collapsed ? 'sidebar.expand' : 'sidebar.collapse');
    rail.setAttribute('aria-label', railLabel);
    rail.title = railLabel + ' (Ctrl+B)';
    const convList = $('#convList'); if (convList) convList.setAttribute('aria-label', t('chat.history'));
    const newChat = $('#newChat'); if (newChat) newChat.dataset.tip = t('chat.new');
    const searchBox = $('#searchBox'); if (searchBox) searchBox.dataset.tip = t('chat.search');
    const search = $('#search'); if (search) search.setAttribute('aria-label', t('chat.search'));
    $$('.nav-btn').forEach(b => { b.dataset.tip = t(b.dataset.view === 'models' ? 'nav.models' : 'nav.settings'); });
    $$('.side-open-btn').forEach(b => b.setAttribute('aria-label', t('sidebar.menu')));
  }

  function setSidebarCollapsed(collapsed, persist) {
    const app = $('#app');
    app.classList.toggle('collapsed', collapsed);
    $('#toggleRail').setAttribute('aria-expanded', String(!collapsed));
    if (persist) localStorage.setItem('sidebar', collapsed ? 'collapsed' : 'open');
    hideTip();
    updateSidebarLabels();
    setTimeout(updateConvScroll, 280);
  }

  function setDrawer(open) {
    const sidebar = $('#sidebar');
    sidebar.classList.toggle('open', open);
    $$('.side-open-btn').forEach(b => b.setAttribute('aria-expanded', String(open)));
    closeConvMenu(); hideTip();
    if (open) requestAnimationFrame(updateConvScroll);
  }

  let tipNode;
  function hideTip() { if (tipNode) tipNode.classList.remove('show'); }
  function showTip(text, host) {
    if (!text || !host) return;
    tipNode = tipNode || $('#railTip'); if (!tipNode) return;
    tipNode.textContent = text;
    tipNode.classList.add('show');
    const edge = $('#sidebar').getBoundingClientRect().right;
    const row = host.getBoundingClientRect(), tip = tipNode.getBoundingClientRect();
    const left = Math.min(edge + 10, innerWidth - tip.width - 8);
    const top = Math.min(Math.max(8, row.top + (row.height - tip.height) / 2), innerHeight - tip.height - 8);
    tipNode.style.left = Math.round(left) + 'px';
    tipNode.style.top = Math.round(top) + 'px';
  }

  function closeConvMenu(focusRow) {
    const menu = $('#convMenu'); if (!menu || menu.hidden) { S.ctxId = null; return; }
    const id = S.ctxId;
    menu.hidden = true; S.ctxId = null;
    if (focusRow && id) {
      const row = Array.from(document.querySelectorAll('#convList .conv')).find(r => r.dataset.id === id);
      if (row) row.focus();
    }
  }
  function openConvMenu(id, x, y) {
    const menu = $('#convMenu'); if (!menu) return;
    hideTip(); S.ctxId = id; menu.hidden = false;
    const box = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, innerWidth - box.width - 8));
    const top = Math.max(8, Math.min(y, innerHeight - box.height - 8));
    menu.style.left = Math.round(left) + 'px'; menu.style.top = Math.round(top) + 'px';
    const first = menu.querySelector('button'); if (first) first.focus();
  }

  function wireSidebar() {
    const rail = $('#toggleRail'), app = $('#app'), sidebar = $('#sidebar'), search = $('#search');
    const stored = localStorage.getItem('sidebar') === 'collapsed';
    app.classList.toggle('collapsed', stored);
    rail.setAttribute('aria-expanded', String(!stored));
    updateSidebarLabels();

    rail.onclick = () => {
      if (narrowSidebar()) { setDrawer(!sidebar.classList.contains('open')); return; }
      setSidebarCollapsed(!app.classList.contains('collapsed'), true);
    };
    $$('.side-open-btn').forEach(b => { b.onclick = () => setDrawer(!sidebar.classList.contains('open')); });

    const searchBox = $('#searchBox');
    searchBox.addEventListener('pointerdown', e => {
      if (!narrowSidebar() && app.classList.contains('collapsed')) {
        e.preventDefault();
        setSidebarCollapsed(false, true);
        search.focus();
      }
    });
    search.addEventListener('focus', () => {
      if (!narrowSidebar() && app.classList.contains('collapsed')) setSidebarCollapsed(false, true);
    });

    const list = $('#convList');
    list.addEventListener('scroll', () => { updateConvScroll(); hideTip(); closeConvMenu(); }, { passive: true });
    window.addEventListener('resize', () => { hideTip(); updateConvScroll(); closeConvMenu(); });
    const mq = matchMedia('(max-width: 760px)');
    const onBreakpoint = () => {
      hideTip(); closeConvMenu();
      if (!mq.matches) setDrawer(false);
      setSidebarCollapsed(app.classList.contains('collapsed'), false);
      requestAnimationFrame(updateConvScroll);
    };
    if (mq.addEventListener) mq.addEventListener('change', onBreakpoint); else mq.addListener(onBreakpoint);

    const showTipFor = target => {
      if (mq.matches || !app.classList.contains('collapsed')) return;
      const host = target && target.closest ? target.closest('[data-tip]') : null;
      if (!host || !sidebar.contains(host)) return;
      showTip(host.dataset.tip, host);
    };
    sidebar.addEventListener('pointerover', e => showTipFor(e.target));
    sidebar.addEventListener('pointerout', e => {
      const host = e.target && e.target.closest ? e.target.closest('[data-tip]') : null;
      if (!host) return;
      if (e.relatedTarget && host.contains(e.relatedTarget)) return;
      hideTip();
    });
    sidebar.addEventListener('focusin', e => showTipFor(e.target));
    sidebar.addEventListener('focusout', hideTip);
    sidebar.addEventListener('pointerdown', hideTip);

    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && !app.hidden) {
        e.preventDefault();
        if (narrowSidebar()) setDrawer(!sidebar.classList.contains('open'));
        else rail.click();
      }
    });
  }

  function wire() {
    wireSetup(); wireSidebar();
    $('#checkUpdate').onclick = () => checkUpdates(true);
    $('#laterUpdate').onclick = () => $('#updateDialog').close();
    $('#updateDialog').onkeydown = event => event.stopPropagation();
    $('#updateDialog').oncancel = event => { if (installing) event.preventDefault(); };
    $('#getUpdate').onclick = installUpdate;
    $$('.model-drive select').forEach(el => el.onchange = chooseDrive);
    window.addEventListener('focus', () => {
      if (S.view === 'models' || (!$('#setup').hidden && step === 2)) refreshDrives();
    });
    $('#newChat').onclick = newConversation;
    $$('.nav-btn').forEach(b => b.onclick = () => showView(b.dataset.view));
    $('.main').addEventListener('pointerdown', () => setDrawer(false));
    let st; $('#search').oninput = e => { clearTimeout(st); st = setTimeout(() => { S.query = e.target.value; refreshConvs(); }, 150); };

    $('#convList').onclick = async e => {
      const row = e.target.closest('.conv'); if (!row) return;
      const act = e.target.closest('[data-act]')?.dataset.act, id = row.dataset.id;
      if (act === 'rename') return renameConv(id);
      if (act === 'delete') return deleteConv(id);
      selectConv(id);
    };
    $('#convList').onkeydown = e => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('conv')) {
        if (e.key === ' ') e.preventDefault();
        selectConv(e.target.dataset.id);
      }
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        const row = e.target.closest('.conv'); if (!row) return;
        e.preventDefault(); const r = row.getBoundingClientRect();
        openConvMenu(row.dataset.id, r.left + 24, r.bottom);
      }
    };
    $('#convList').addEventListener('contextmenu', e => {
      const row = e.target.closest('.conv'); if (!row) return;
      e.preventDefault(); const r = row.getBoundingClientRect();
      openConvMenu(row.dataset.id, e.clientX || r.left + 24, e.clientY || r.bottom);
    });
    $('#convMenu').onclick = e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const id = S.ctxId; closeConvMenu(); if (!id) return;
      if (b.dataset.act === 'rename') renameConv(id); else if (b.dataset.act === 'delete') deleteConv(id);
    };
    $('#convMenu').onkeydown = e => {
      if (e.key === 'Tab') { closeConvMenu(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const items = Array.from(e.currentTarget.querySelectorAll('button'));
      const at = items.indexOf(document.activeElement);
      items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    document.addEventListener('pointerdown', e => { if (!(e.target.closest && e.target.closest('#convMenu'))) closeConvMenu(); }, true);
    $('#chatTitle').onclick = () => { if (S.conv) renameConv(S.conv.id); };
    $('#chatTitle').onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') event.currentTarget.click();
    };

    $('#messages').onclick = async e => {
      const copy = e.target.closest('[data-copy]');
      if (copy) {
        const code = copy.closest('.codeblock').querySelector('code').textContent;
        if (await Bridge.copyText(code)) {
          copy.innerHTML = COPY_SVG + '<span>' + esc(t('chat.copied')) + '</span>';
          setTimeout(() => { copy.innerHTML = COPY_SVG + '<span>' + esc(t('chat.copy')) + '</span>'; }, 1400);
        }
        return;
      }
      const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
      const msg = e.target.closest('.msg');
      if (act === 'copy-msg') {
        const btn = e.target.closest('[data-act="copy-msg"]');
        if (await Bridge.copyText(msg._raw || '')) {
          btn.innerHTML = ICONS.check; btn.classList.add('done'); btn.title = t('chat.copied');
          setTimeout(() => { btn.innerHTML = ICONS.copy; btn.classList.remove('done'); btn.title = t('chat.copy'); }, 1400);
        }
      }
      if (act === 'regen') send('', true);
    };

    const input = $('#input');
    dictation = createDictation(input, toast);
    window.lanternTalk = createTalk(dictation, send, toast);
    const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 220) + 'px'; };
    input.oninput = grow;
    input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); } };
    $('#composer').onsubmit = e => {
      e.preventDefault();
      const text = input.value.trim();
      if ((!text && !S.attachments.length) || S.generating || dictation.active()) return;
      const images = S.attachments.filter(a=>a.png).map(a=>a.png);
      const vision = S.catalog.find(c=>c.slot==='vision');
      if(images.length && !vision?.installed) {
        toast(t('attach.image_note'),true);showView('models');return;
      }
      if(!images.length && selectedChatId()===vision?.model_id){toast(t('attach.vision_only'),true);return;}
      const context = attachmentsContext();
      const files = S.attachments.map(a => a.name);
      input.value = ''; grow();
      S.attachments = []; renderAttachments();
      send(text || t(images.length?'attach.describe':'attach.prompt'), false, { context, files, images });
    };
    $('#stopBtn').onclick = () => {
      if (!S.generating || S.stopping) return;
      S.stopping = true; S.stopped = true;
      $('#stopBtn').disabled = true;
      if (!$('#dialogBack').hidden) $('#dialogCancel').click();
      if (S.stream) {
        showThinking(true);
        const label = $('.thinking-label', S.stream.thinking);
        if (label) label.textContent = t('chat.stopping');
      }
      Bridge.call('chat_stop').catch(e => { S.stopping = false; S.stopped = false; $('#stopBtn').disabled = false; fail(e); });
    };

    // Attached files
    $('#attachBtn').onclick = () => addAttachments();
    input.addEventListener('paste', e=>{
      const pictures = Array.from(e.clipboardData?.files || []).filter(f=>f.type.startsWith('image/'));
      if (!pictures.length || S.generating) return;
      e.preventDefault(); addAttachments(pictures);
    });
    $('#attachments').onclick = e => {
      const b = e.target.closest('[data-remove-attach]'); if (!b) return;
      S.attachments.splice(Number(b.dataset.removeAttach), 1); renderAttachments();
    };

    // Model menu
    window.addEventListener('resize', fitMenu);
    $('#modelPicker').onclick = e => {
      if (S.menuOpen || !$('#effortMenu').hidden) closeMenu();
      else {
        openEffort();
        if (e.detail === 0) $('#effortPicker').focus();
      }
    };
    $('#chooseModel').onclick = openMenu;
    $('.model-slot').addEventListener('focusout', e => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) closeMenu();
    });
    $('#modelMenu').onclick = e => {
      if (e.target.closest('[data-manage]')) return showView('models');
      const row = e.target.closest('[data-select]');
      if (row) selectModel(row.dataset.select);
    };
    $('#modelMenu').onkeydown = e => {
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      const items = Array.from(e.currentTarget.querySelectorAll('button:enabled'));
      const index = items.indexOf(document.activeElement);
      items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    wireEffort();
    // Access: the two modes, in the same small style as effort.
    $('#accessPicker').onclick = e => { e.stopPropagation(); S.accessOpen ? closeAccess() : openAccess(); };
    $('#accessMenu').onclick = e => {
      e.stopPropagation();
      const item = e.target.closest('[data-access]');
      if (item) selectAccess(item.dataset.access);
    };
    document.addEventListener('click', e => {
      if (!e.target.closest('.model-slot')) closeMenu();
      if (S.accessOpen && !e.target.closest('#accessMenu') && !e.target.closest('#accessPicker')) closeAccess();
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (!$('#convMenu').hidden) { closeConvMenu(true); return; }
      setDrawer(false);
      if (S.menuOpen) {
        openEffort();
        $('#chooseModel').focus();
      } else if (!$('#effortMenu').hidden) {
        closeMenu();
        $('#modelPicker').focus();
      } else if (S.accessOpen) closeAccess();
      else dictation.cancel();
    });

    async function modelAction(e, container) {
      const cancel = e.target.closest('[data-cancel-download]');
      if (cancel) { cancelDownload(); return; }
      const dl = e.target.closest('[data-download]');
      if (dl) { startDownload(dl.dataset.download); return; }
      const card = e.target.closest('.card'); if (!card) return;
      const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
      const slot = card.dataset.slot;
      // Catalog cards know their slot; imported/bundled cards know their model id.
      const catalogEntry = slot ? S.catalog.find(c => c.slot === slot) : null;
      const id = card.dataset.id || (catalogEntry && catalogEntry.model_id) || '';
      try {
        if (act === 'load') {
          const m = S.models.find(x => x.id === id); S.loadingName = m ? m.name : '';
          await Bridge.call('model_load', { id });
        }
        if (act === 'unload') { await Bridge.call('model_unload'); await refreshStatus(); await refreshModels(); }
        if (act === 'remove') {
          const m = S.models.find(x => x.id === id);
          if (!await dialog({ text: t('dlg.remove_model', { name: m ? m.name : id }), ok: t('models.remove'), danger: true })) return;
          await Bridge.call('model_remove', { id }); await refreshModels();
        }
      } catch (err) { S.loadingName = null; renderPicker(); fail(err); }
    }
    $('#modelList').onclick = e => modelAction(e, $('#modelList'));

    $$('.tab').forEach(b => b.onclick = () => {
      S.settingsTab = b.dataset.tab; renderSettingsTab();
      if (S.settingsTab === 'stats') refreshStats();
    });
    $('#setAccess').onchange = e => selectAccess(e.target.value);
    $('#setParallel').onchange = e => saveSettings({ parallel_enabled: e.target.checked })
      .then(() => { const pcf = $('#parallelCount'); if (pcf) pcf.hidden = !S.settings.parallel_enabled; });
    $('#setParallelCount').onchange = e => saveSettings({ parallel_count: Number(e.target.value) });
    $('#memoryList').onclick = async e => {
      const b = e.target.closest('[data-forget]'); if (!b) return;
      if (!await dialog({ text: t('dlg.forget'), ok: t('dlg.forget_ok'), danger: true })) return;
      try { await Bridge.call('memory_delete', { id: b.dataset.forget }); } catch (err) { return fail(err); }
      refreshMemories();
    };
    $('#memoryClear').onclick = async () => {
      if (!await dialog({ text: t('dlg.clear_memory'), ok: t('dlg.clear_ok'), danger: true })) return;
      try { await Bridge.call('memory_clear'); } catch (err) { return fail(err); }
      refreshMemories();
    };
    $('#themeGrid').onclick = e => {
      const b = e.target.closest('[data-theme-value]'); if (!b) return;
      saveSettings({ theme: b.dataset.themeValue });
    };

    $('#setLang').onchange = e => saveSettings({ language: e.target.value });
    $('#setEffort').onchange = e => selectEffort(e.target.value);
    $('#setCompute').onchange = e => saveSettings({ compute: e.target.value });
    $('#setCtx').onchange = e => saveSettings({ context_size: Number(e.target.value) });
    $('#setTemp').oninput = e => { $('#tempOut').textContent = Number(e.target.value).toFixed(2); };
    $('#setTemp').onchange = e => saveSettings({ temperature: Number(e.target.value) });
    $('#wipeBtn').onclick = async () => {
      if (!await dialog({ text: t('dlg.wipe'), ok: t('dlg.delete'), danger: true })) return;
      try { await Bridge.call('conv_delete_all'); } catch (e) { return fail(e); }
      S.activeId = null; S.conv = null; await refreshConvs(); renderChat(); toast(t('toast.deleted'));
    };

    Bridge.onEvent((name, p) => {
      if (name === 'update_progress' && installing) {
        $('#updateProgress').value = p;
        $('#updateStatus').textContent = p === 100 ? t('update.restart') : t('model.downloading', {pct:p});
      }
      else if (name === 'chat') onChatEvent(p);
      else if (name === 'chat_end') onChatEnd(p);
      else if (name === 'model_loaded') { S.loadingName = null; refreshModels(); toast(t('toast.loaded', { name: (S.models.find(x => x.id === p.id) || {}).name || '' })); }
      else if (name === 'model_error') { S.loadingName = null; renderPicker(); toast(p.error, true); refreshModels(); }
      else if (name === 'model_download_progress') onDownloadProgress(p);
      else if (name === 'model_download_done') onDownloadDone(p);
    });
  }

  async function deleteConv(id) {
    if (!await dialog({ text: t('dlg.delete_conv'), ok: t('dlg.delete'), danger: true })) return;
    try { await Bridge.call('conv_delete', { id }); } catch (e) { return fail(e); }
    if (S.activeId === id) { dictation.cancel(); S.activeId = null; S.conv = null; renderChat(); }
    refreshConvs();
  }

  async function renameConv(id) {
    const cur = (S.convs.find(c => c.id === id) || S.conv || {}).title || '';
    const v = await dialog({ text: t('dlg.rename'), input: cur, ok: t('dlg.save') });
    if (v === null || !v.trim()) return;
    try { await Bridge.call('conv_rename', { id, title: v }); if (S.conv && S.conv.id === id) S.conv.title = v.trim(); refreshConvs(); renderChat(); } catch (e) { fail(e); }
  }

  // ------------------------------------------------------------ start

  let startupChecked = false, installing = false, releaseVersion = '';
  const updateBusy = () => S.generating || S.loadingName || dictation.active() || Object.keys(S.downloads).length;
  async function installUpdate() {
    if (installing) return;
    const message = $('#updateStatus'), bar = $('#updateProgress');
    if (updateBusy()) { message.textContent = t('update.busy'); return; }
    installing = true;
    $('#laterUpdate').disabled = $('#getUpdate').disabled = true;
    bar.hidden = false; bar.value = 0;
    message.textContent = t('model.downloading', {pct:0});
    try {
      await pendingSettings;
      localStorage.setItem('updateDraft', JSON.stringify({
        id:S.activeId, text:$('#input').value, attachments:S.attachments
      }));
      await Bridge.call('install_update', { version:releaseVersion });
      message.textContent = t('update.restart');
    } catch (e) {
      installing = false;
      bar.hidden = true;
      $('#laterUpdate').disabled = $('#getUpdate').disabled = false;
      message.textContent = t('update.failed');
      localStorage.removeItem('updateDraft');
    }
  }

  async function restoreDraft() {
    const saved = localStorage.getItem('updateDraft');
    if (!saved) return;
    const draft = JSON.parse(saved);
    if (draft.id) await selectConv(draft.id);
    $('#input').value = draft.text;
    $('#input').dispatchEvent(new Event('input'));
    S.attachments = draft.attachments;
    renderAttachments();
    localStorage.removeItem('updateDraft');
  }

  async function checkUpdates(manual = false) {
    if (!manual && (startupChecked || !Bridge.isDesktop)) return;
    const button = $('#checkUpdate'), popup = $('#updateDialog');
    if (button.disabled || popup.open) return;
    startupChecked = true;
    button.disabled = true;
    try {
      const update = await Bridge.call('update_check');
      if (!update) { if (manual) toast(t('update.current')); return; }
      if (!$('#setup').hidden || !$('#dialogBack').hidden || (!manual && S.generating)) return;
      releaseVersion = update.version;
      $('#getUpdate').disabled = !update.bytes;
      $('#updateStatus').textContent = update.bytes ? t('update.save') : t('update.missing');
      $('#updateSize').textContent = update.bytes ? fmtBytes(update.bytes) : '';
      $('#installedVersion').textContent = 'v' + S.version;
      $('#nextVersion').textContent = 'v' + update.version;
      $('#releaseDetails').hidden = !update.notes.length;
      $('#releaseNotes').replaceChildren(...update.notes.map(line => {
        const li = document.createElement('li');
        li.textContent = line;
        return li;
      }));
      popup.showModal();
    } catch (e) { if (manual) toast(t('update.error'), true); }
    finally { button.disabled = false; }
  }

  async function init() {
    Bridge.windowControls();
    icons();
    $('#brandMark').innerHTML = S.markImg;
    try {
      S.version = (await Bridge.call('app_info')).version;
      $('#appVersion').textContent = 'v' + S.version;
      S.settings = await Bridge.call('settings_get');
    } catch (e) { document.body.textContent = String(e); return; }
    applyTheme(); wire();
    try {
      const [models, catalog] = await Promise.all([Bridge.call('models_list'), Bridge.call('models_catalog')]);
      S.models = models; S.catalog = catalog; S.modelsLoaded = true;
      S.status = await Bridge.call('status');
    } catch (e) { fail(e); }
    await refreshMemories();
    if (S.status?.downloading) S.downloads[S.status.downloading] = { phase: 'downloading', percent: 0 };
    applyLanguage();
    await refreshConvs();
    if (!S.settings.setup_complete) openSetup();
    else {
      $('#app').hidden = $('#toggleRail').hidden = false;
      await restoreDraft();
      $('#input').focus();
      checkUpdates();
    }
  }
  window.addEventListener('DOMContentLoaded', init);
})();
