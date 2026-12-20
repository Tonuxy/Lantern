/* Markdown renderer for chat replies: headings, lists, tables, quotes, links, inline
   formatting and fenced code blocks with syntax highlighting (see highlight.js).
   All text is HTML-escaped, so model output can never inject markup or scripts. */
(function () {
  'use strict';
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const tr = (k, fallback) => (window.I18N && window.I18N.t(k) !== k ? window.I18N.t(k) : fallback);
  const H = () => window.Highlight;

  function unstash(s, stash) {
    let guard = 0;
    while (s.indexOf('\u0000') !== -1 && guard++ < 8) {
      s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => stash[+i] || '');
    }
    return s;
  }

  function anchor(url, labelHtml) {
    const safe = /^https?:\/\//i.test(url) ? url : '#';
    return '<a href="' + esc(safe) + '" target="_blank" rel="noopener noreferrer">' + labelHtml + '</a>';
  }

  function inline(text) {
    const stash = [];
    const put = html => '\u0000' + (stash.push(html) - 1) + '\u0000';
    // Inline code keeps its exact text.
    text = text.replace(/`([^`\n]+)`/g, (_, c) => put('<code class="inline-code">' + esc(c) + '</code>'));
    // Images are shown as links: remote pictures are never loaded automatically.
    text = text.replace(/!\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g, (_, alt, url) => put(anchor(url, esc(alt || url))));
    // Markdown links.
    text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => put(anchor(url, esc(label))));
    // Bare web links.
    text = text.replace(/(^|[\s(])(https?:\/\/[^\s<)\u0000]+)/g, (_, pre, url) => pre + put(anchor(url, esc(url))));
    text = esc(text);
    text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
               .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
               .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
               .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
               .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    return unstash(text, stash);
  }

  const FENCE_OPEN = /^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_+#.-]*)[^`]*$/;
  const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
  const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const TASK_RE = /^\[([ xX])\]\s+(.*)$/;

  function splitRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map(c => c.trim());
  }
  function tableAlign(cell) {
    const left = cell.startsWith(':'), right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return '';
  }
  function renderTable(header, aligns, rows) {
    const cell = (tag, text, idx) => {
      const al = aligns[idx] ? ' class="al-' + aligns[idx] + '"' : '';
      return '<' + tag + al + '>' + inline(text) + '</' + tag + '>';
    };
    let html = '<div class="table-wrap"><table><thead><tr>' + header.map((c, i) => cell('th', c, i)).join('') + '</tr></thead>';
    if (rows.length) html += '<tbody>' + rows.map(r => '<tr>' + header.map((_, i) => cell('td', r[i] || '', i)).join('') + '</tr>').join('') + '</tbody>';
    return html + '</table></div>';
  }

  function renderList(lines, start, out) {
    const stack = [];
    let i = start, html = '';
    while (i < lines.length) {
      const line = lines[i];
      const m = line.match(LIST_RE);
      if (m) {
        const indent = m[1].replace(/\t/g, '    ').length;
        const tag = /\d/.test(m[2]) ? 'ol' : 'ul';
        while (stack.length && indent < stack[stack.length - 1].indent) {
          const s = stack.pop();
          if (s.open) html += '</li>';
          html += '</' + s.tag + '>';
        }
        if (!stack.length || indent > stack[stack.length - 1].indent) {
          html += '<' + tag + '>';
          stack.push({ indent, tag, open: false });
        } else if (stack[stack.length - 1].tag !== tag) {
          const prev = stack.pop();
          if (prev.open) html += '</li>';
          html += '</' + prev.tag + '><' + tag + '>';
          stack.push({ indent, tag, open: false });
        }
        const top = stack[stack.length - 1];
        if (top.open) html += '</li>';
        let body = m[3], cls = '';
        const task = body.match(TASK_RE);
        if (task) {
          cls = ' class="task"';
          body = '<span class="task-box' + (task[1] === ' ' ? '' : ' done') + '" aria-hidden="true"></span>' + inline(task[2]);
        } else {
          body = inline(body);
        }
        html += '<li' + cls + '>' + body;
        top.open = true;
        i++; continue;
      }
      // An indented continuation line belongs to the list item above it.
      if (stack.length && line.trim() && /^\s+/.test(line) && !FENCE_OPEN.test(line) && !/^\s*(#{1,6}\s|>)/.test(line)) {
        html += '<br>' + inline(line.trim());
        i++; continue;
      }
      break;
    }
    while (stack.length) {
      const s = stack.pop();
      if (s.open) html += '</li>';
      html += '</' + s.tag + '>';
    }
    out.push(html);
    return i;
  }

  const COPY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';

  function renderCodeBlock(langRaw, codeLines, closed) {
    const h = H();
    const info = h ? h.infoFor(langRaw || 'text') : { id: 'text', name: 'Code', color: '#6b7280', logo: '' };
    const known = !!(h && langRaw && info.id !== 'text');
    const label = known ? info.name : (langRaw || 'Code');
    const source = codeLines.join('\n');
    const body = h ? h.code(source, info.id) : esc(source);
    const copy = tr('chat.copy', 'Copy');
    return '<div class="codeblock' + (closed ? '' : ' streaming') + '">' +
      '<div class="codeblock-head"><span class="codeblock-lang">' +
      '<span class="lang-ico" style="--lang:' + esc(info.color || '') + '" aria-hidden="true">' + (info.logo || '') + '</span>' +
      esc(label) + '</span>' +
      '<button type="button" class="copy-btn" data-copy>' + COPY_SVG + '<span>' + esc(copy) + '</span></button></div>' +
      '<pre><code class="lang-' + esc(info.id) + '">' + body + '</code></pre></div>';
  }

  function render(src) {
    src = String(src == null ? '' : src).replace(/\r\n?/g, '\n');
    const lines = src.split('\n');
    const out = [];
    const para = [];
    const flushPara = () => {
      if (!para.length) return;
      out.push('<p>' + inline(para.join('\n')).replace(/\n/g, '<br>') + '</p>');
      para.length = 0;
    };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      const fence = line.match(FENCE_OPEN);
      if (fence) {
        flushPara();
        const ch = fence[1][0], minLen = fence[1].length;
        const closeRe = new RegExp('^\\s*' + (ch === '`' ? '`' : '~') + '{' + minLen + ',}\\s*$');
        const code = [];
        i++;
        while (i < lines.length && !closeRe.test(lines[i])) code.push(lines[i++]);
        const closed = i < lines.length;
        if (closed) i++;
        out.push(renderCodeBlock(fence[2] || '', code, closed));
        continue;
      }

      if (!line.trim()) { flushPara(); i++; continue; }

      if (HR_RE.test(line)) { flushPara(); out.push('<hr>'); i++; continue; }

      let m = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
      if (m) {
        flushPara();
        const n = m[1].length;
        out.push('<h' + n + '>' + inline(m[2]) + '</h' + n + '>');
        i++; continue;
      }

      // Table: a header row followed by a separator row such as | --- | :---: |.
      if (line.indexOf('|') !== -1 && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
        flushPara();
        const header = splitRow(line);
        const aligns = splitRow(lines[i + 1]).map(tableAlign);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') !== -1 && !FENCE_OPEN.test(lines[i])) rows.push(splitRow(lines[i++]));
        out.push(renderTable(header, aligns, rows));
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        flushPara();
        const buf = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
        out.push('<blockquote>' + buf.map(l => inline(l)).join('<br>') + '</blockquote>');
        continue;
      }

      if (LIST_RE.test(line)) {
        flushPara();
        i = renderList(lines, i, out);
        continue;
      }

      para.push(line);
      i++;
    }
    flushPara();
    return out.join('');
  }

  window.Markdown = { render, inline, esc };
})();
