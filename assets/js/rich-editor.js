/* Визуальный редактор для существующего формата материалов сайта.
   Исходный текст не изменяется до первого редактирования. В буфер обмена
   попадает только обычный текст; произвольный HTML не сохраняется. */
window.SmenaRichEditor = (function () {
  'use strict';
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function inline(text) {
    return escapeHtml(text)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>');
  }
  function toHtml(source) {
    return String(source || '').split(/\n{2,}/).map(function (block) {
      if (block.indexOf('## ') === 0) return '<h2>' + inline(block.slice(3)) + '</h2>';
      if (block.indexOf('> ') === 0) return '<blockquote>' + inline(block.slice(2)) + '</blockquote>';
      if (block.indexOf('- ') === 0) return '<ul><li>' + inline(block.slice(2)) + '</li></ul>';
      return '<p>' + inline(block) + '</p>';
    }).join('');
  }
  function inlineText(node, depth) {
    if (node.nodeType === 3) return node.nodeValue.replace(/\u00a0/g, ' ');
    if (node.nodeType !== 1) return '';
    var tag = node.tagName.toLowerCase();
    if (tag === 'br') return '\n';
    if (/^(script|style|img|iframe|object|svg)$/.test(tag)) throw new Error('В тексте есть неподдерживаемый объект. Удалите его и добавьте медиа через поля ниже.');
    if (node.querySelector && node.querySelector('p,div,h1,h2,h3,blockquote,ul,ol')) throw new Error('Сложная структура текста не поддерживается. Упростите вложенные абзацы или используйте исходный текст.');
    if (tag === 'span' && node.getAttribute('style')) {
      var bold = /^(bold|[6-9]00)$/i.test(node.style.fontWeight || '');
      var italic = node.style.fontStyle === 'italic';
      if (bold && italic) throw new Error('Вложенное форматирование пока не поддерживается. Уберите один из стилей или используйте исходный текст.');
      if (bold) tag = 'strong';
      if (italic) tag = 'em';
    }
    var marked = /^(strong|b|em|i|a)$/.test(tag);
    if (marked && depth) throw new Error('Вложенное форматирование пока не поддерживается. Уберите один из стилей или используйте исходный текст.');
    var value = Array.prototype.map.call(node.childNodes, function (child) { return inlineText(child, depth + (marked ? 1 : 0)); }).join('');
    if (!value) return '';
    if (/^(strong|b|em|i)$/.test(tag)) {
      if (value.indexOf('*') !== -1 || value.indexOf('\n') !== -1) throw new Error('Звёздочки и переносы внутри выделения нельзя сохранить как форматирование.');
      var match = value.match(/^(\s*)([\s\S]*?)(\s*)$/);
      if (!match || !match[2]) return value;
      var marker = /^(strong|b)$/.test(tag) ? '**' : '*';
      return match[1] + marker + match[2] + marker + match[3];
    }
    if (tag === 'a') {
      var href = node.getAttribute('href') || '';
      if (!/^https?:\/\/[^\s)]+$/i.test(href) || /[\[\]\n]/.test(value)) throw new Error('Ссылка должна начинаться с http:// или https:// и не содержать пробелов и скобки.');
      return '[' + value + '](' + href + ')';
    }
    return value;
  }
  function toMarkdown(root) {
    var blocks = [], pending = [];
    function flush() {
      if (pending.length) { blocks.push(pending.join('')); pending = []; }
    }
    function walk(node) {
      if (node.nodeType !== 1) { pending.push(inlineText(node, 0)); return; }
      var tag = node.tagName.toLowerCase();
      if (tag === 'ul' || tag === 'ol') {
        flush();
        Array.prototype.forEach.call(node.children, function (li) {
          if (li.tagName.toLowerCase() === 'li') blocks.push('- ' + inlineText(li, 0).replace(/\n+$/, ''));
        });
      } else if (/^(p|div|h1|h2|h3|blockquote)$/.test(tag)) {
        flush();
        var content = inlineText(node, 0).replace(/\n+$/, '');
        if (content) blocks.push((/^h[1-3]$/.test(tag) ? '## ' : tag === 'blockquote' ? '> ' : '') + content);
      } else pending.push(inlineText(node, 0));
    }
    Array.prototype.forEach.call(root.childNodes, walk);
    flush();
    return blocks.join('\n\n').trim();
  }
  function mount(textarea, toolbar, status) {
    if (!textarea || !toolbar || typeof document.execCommand !== 'function') return null;
    var visual = document.createElement('div');
    visual.className = 'write-rich';
    visual.contentEditable = 'true';
    visual.setAttribute('role', 'textbox');
    visual.setAttribute('aria-multiline', 'true');
    visual.setAttribute('aria-label', 'Текст материала');
    visual.setAttribute('data-placeholder', 'Начните писать материал…');
    visual.innerHTML = toHtml(textarea.value);
    textarea.parentNode.insertBefore(visual, textarea);
    textarea.hidden = true;
    var dirty = false;
    var sourceMode = false;
    function compatible(source) {
      var probe = document.createElement('div');
      probe.innerHTML = toHtml(source);
      try { return toMarkdown(probe) === String(source || '').trim(); } catch (e) { return false; }
    }
    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'md-btn';
    toggle.textContent = 'Исходный текст';
    toggle.setAttribute('aria-pressed', 'false');
    toolbar.appendChild(toggle);
    function report(message) { if (status) { status.textContent = message; status.className = 'write-status is-error'; } }
    function sync() {
      if (sourceMode || !dirty) return true;
      try { textarea.value = toMarkdown(visual); dirty = false; return true; }
      catch (e) { report(e.message || 'Не удалось сохранить форматирование.'); return false; }
    }
    toggle.addEventListener('click', function () {
      if (!sourceMode && !sync()) return;
      if (sourceMode && !compatible(textarea.value)) {
        report('Этот текст содержит форматирование, которое визуальный редактор пока не может точно сохранить. Продолжайте редактировать исходный текст.');
        return;
      }
      sourceMode = !sourceMode;
      if (!sourceMode) { visual.innerHTML = toHtml(textarea.value); dirty = false; }
      textarea.hidden = !sourceMode;
      visual.hidden = sourceMode;
      toggle.textContent = sourceMode ? 'Визуальный редактор' : 'Исходный текст';
      toggle.setAttribute('aria-pressed', sourceMode ? 'true' : 'false');
      Array.prototype.forEach.call(toolbar.querySelectorAll('[data-md]'), function (button) { button.disabled = sourceMode; });
    });
    if (!compatible(textarea.value)) {
      sourceMode = true;
      textarea.hidden = false;
      visual.hidden = true;
      toggle.textContent = 'Визуальный редактор';
      toggle.setAttribute('aria-pressed', 'true');
      Array.prototype.forEach.call(toolbar.querySelectorAll('[data-md]'), function (button) { button.disabled = true; });
      report('Этот текст содержит сложное форматирование. Чтобы ничего не потерять, открыт исходный текст.');
    }
    visual.addEventListener('input', function () { dirty = true; });
    visual.addEventListener('drop', function (e) { e.preventDefault(); report('Вставьте текст из буфера обмена; файлы добавляются через поля ниже.'); });
    visual.addEventListener('paste', function (e) {
      e.preventDefault();
      var text = e.clipboardData && e.clipboardData.getData('text/plain');
      if (text) { document.execCommand('insertText', false, text); dirty = true; }
    });
    toolbar.addEventListener('mousedown', function (e) { if (e.target.closest('[data-md]')) e.preventDefault(); });
    toolbar.addEventListener('click', function (e) {
      var button = e.target.closest('[data-md]');
      if (!button || sourceMode) return;
      e.preventDefault();
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount || !visual.contains(sel.anchorNode) || !visual.contains(sel.focusNode)) {
        try { visual.focus({ preventScroll: true }); } catch (err) { visual.focus(); }
      }
      var kind = button.getAttribute('data-md');
      var command = { bold: 'bold', italic: 'italic', h2: 'formatBlock', quote: 'formatBlock', paragraph: 'formatBlock', list: 'insertUnorderedList', link: 'createLink' }[kind];
      var value = kind === 'h2' ? 'h2' : kind === 'quote' ? 'blockquote' : kind === 'paragraph' ? 'p' : null;
      if (kind === 'link') {
        var savedRange = sel && sel.rangeCount && visual.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
        value = window.prompt('Адрес ссылки (https:// или http://):', 'https://');
        if (value === null) return;
        if (!/^https?:\/\/[^\s)]+$/i.test(value)) { report('Введите адрес ссылки целиком: https://… или http://…'); return; }
        if (savedRange) { sel.removeAllRanges(); sel.addRange(savedRange); }
      }
      if (kind === 'paragraph') document.execCommand('removeFormat', false, null);
      if (command) { document.execCommand(command, false, value); dirty = true; }
    });
    return { sync: sync, visual: visual };
  }
  return { mount: mount, toHtml: toHtml, toMarkdown: toMarkdown };
})();
