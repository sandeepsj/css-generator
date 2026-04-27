const iframe = document.getElementById('preview');
const selectorLabel = document.getElementById('selector');
const propertiesPanel = document.getElementById('properties');
const cssOutput = document.getElementById('css-output');
const viewportSelect = document.getElementById('viewport');

const undoBtn = document.getElementById('undo-btn');
const redoBtn = document.getElementById('redo-btn');
const resetBtn = document.getElementById('reset-btn');
const copyBtn = document.getElementById('copy-btn');
const exportBtn = document.getElementById('export-btn');

const EDITABLE_PROPS = [
  { key: 'color', label: 'Text color', type: 'color' },
  { key: 'background-color', label: 'Background', type: 'color' },
  { key: 'font-size', label: 'Font size', type: 'text' },
  { key: 'font-weight', label: 'Font weight', type: 'select',
    options: ['normal', 'bold', '300', '400', '500', '600', '700', '800', '900'] },
  { key: 'font-family', label: 'Font family', type: 'text' },
  { key: 'line-height', label: 'Line height', type: 'text' },
  { key: 'text-align', label: 'Text align', type: 'select',
    options: ['left', 'center', 'right', 'justify'] },
  { key: 'padding', label: 'Padding', type: 'text' },
  { key: 'margin', label: 'Margin', type: 'text' },
  { key: 'border', label: 'Border', type: 'text' },
  { key: 'border-radius', label: 'Border radius', type: 'text' },
  { key: 'display', label: 'Display', type: 'select',
    options: ['block', 'inline', 'inline-block', 'flex', 'grid', 'none'] },
  { key: 'opacity', label: 'Opacity', type: 'text' },
];
const COLOR_PROPS = new Set(EDITABLE_PROPS.filter((p) => p.type === 'color').map((p) => p.key));

let iframeDoc, iframeWin;
let currentElement = null;
let currentSelector = null;
let rules = {};
let history = [JSON.stringify({})];
let historyIndex = 0;

let lastClickTarget = null;
let clickChain = [];
let chainIndex = 0;

iframe.addEventListener('load', initIframe);
if (iframe.contentDocument && iframe.contentDocument.readyState === 'complete') {
  initIframe();
}

function initIframe() {
  iframeDoc = iframe.contentDocument;
  iframeWin = iframe.contentWindow;

  if (iframeDoc.getElementById('editor-overrides')) {
    applyRules();
    return;
  }

  const overrides = iframeDoc.createElement('style');
  overrides.id = 'editor-overrides';
  iframeDoc.head.appendChild(overrides);

  const overlayStyle = iframeDoc.createElement('style');
  overlayStyle.textContent = `
    .__editor-hover { outline: 2px dashed #06f !important; outline-offset: -2px; cursor: pointer !important; }
    .__editor-selected { outline: 2px solid #f06 !important; outline-offset: -2px; }
  `;
  iframeDoc.head.appendChild(overlayStyle);

  iframeDoc.addEventListener('mouseover', onHover);
  iframeDoc.addEventListener('mouseout', onHoverOut);
  iframeDoc.addEventListener('click', onClick, true);

  applyRules();
}

function onHover(e) {
  if (e.target === iframeDoc.body || e.target === iframeDoc.documentElement) return;
  e.target.classList.add('__editor-hover');
}

function onHoverOut(e) {
  e.target.classList.remove('__editor-hover');
}

function onClick(e) {
  e.preventDefault();
  e.stopPropagation();
  if (e.target === iframeDoc.body || e.target === iframeDoc.documentElement) return;

  if (e.target !== lastClickTarget) {
    lastClickTarget = e.target;
    clickChain = buildClickChain(e.target);
    chainIndex = 0;
  } else {
    chainIndex = Math.min(chainIndex + 1, clickChain.length - 1);
  }
  selectElement(clickChain[chainIndex]);
}

function buildClickChain(el) {
  const path = [];
  let node = el;
  while (node && node !== iframeDoc.body && node !== iframeDoc.documentElement) {
    path.unshift(node);
    node = node.parentElement;
  }
  const filtered = path.filter((n, i) => {
    if (i === path.length - 1) return true;
    if (n.id) return true;
    const classes = [...n.classList].filter((c) => !c.startsWith('__editor'));
    return classes.length > 0;
  });
  return filtered.length ? filtered : [el];
}

function selectElement(el) {
  if (currentElement) currentElement.classList.remove('__editor-selected');
  currentElement = el;
  el.classList.add('__editor-selected');
  el.classList.remove('__editor-hover');

  currentSelector = buildSelector(el);

  const depth = `${chainIndex + 1} / ${clickChain.length}`;
  selectorLabel.innerHTML = '';
  const sel = document.createElement('span');
  sel.textContent = currentSelector;
  selectorLabel.appendChild(sel);
  if (clickChain.length > 1) {
    const hint = document.createElement('span');
    hint.className = 'depth-hint';
    hint.textContent = chainIndex + 1 < clickChain.length
      ? `  · depth ${depth} (click again to go deeper)`
      : `  · depth ${depth}`;
    selectorLabel.appendChild(hint);
  }
  selectorLabel.classList.remove('placeholder');

  renderPropertiesPanel();
}

function getClassPart(el) {
  if (el.id) return `#${el.id}`;
  const classes = [...el.classList].filter((c) => !c.startsWith('__editor'));
  return classes.length ? '.' + classes.join('.') : null;
}

function buildSelector(el) {
  const own = getClassPart(el);
  if (own) return own;

  let node = el.parentElement;
  while (node && node !== iframeDoc.body && node !== iframeDoc.documentElement) {
    const part = getClassPart(node);
    if (part) return `${part} ${el.tagName.toLowerCase()}`;
    node = node.parentElement;
  }
  return el.tagName.toLowerCase();
}

function findVariables(el) {
  const found = new Map();
  for (const sheet of [...iframeDoc.styleSheets]) {
    let sheetRules;
    try { sheetRules = sheet.cssRules; } catch { continue; }
    if (!sheetRules) continue;
    for (const rule of [...sheetRules]) {
      if (rule.type !== 1) continue;
      let selectorText;
      try { selectorText = rule.selectorText; } catch { continue; }
      if (!selectorText || selectorText.includes('__editor')) continue;
      let matches = false;
      try { matches = el.matches(selectorText); } catch { continue; }
      if (!matches) continue;

      const cssText = rule.style.cssText;
      if (!cssText || !cssText.includes('var(')) continue;
      for (const m of cssText.matchAll(/([\w-]+)\s*:\s*[^;]*?var\(\s*(--[\w-]+)/g)) {
        const propName = m[1];
        const name = m[2];
        if (found.has(name)) continue;
        const current = iframeWin.getComputedStyle(iframeDoc.documentElement).getPropertyValue(name).trim();
        const type = current && CSS.supports('color', current) ? 'color' : 'text';
        found.set(name, { name, value: current, type, sourceProp: propName });
      }
    }
  }
  return [...found.values()];
}

function makeInput(type, value, options, onChange) {
  let input;
  if (type === 'color') {
    input = document.createElement('input');
    input.type = 'color';
    input.value = toHex(value);
    input.addEventListener('input', () => onChange(input.value));
  } else if (type === 'select') {
    input = document.createElement('select');
    for (const opt of options) {
      const o = document.createElement('option');
      o.value = opt;
      o.textContent = opt;
      if (opt === value) o.selected = true;
      input.appendChild(o);
    }
    input.addEventListener('change', () => onChange(input.value));
  } else {
    input = document.createElement('input');
    input.type = 'text';
    input.value = value;
    input.addEventListener('change', () => onChange(input.value));
  }
  return input;
}

function renderPropertiesPanel() {
  propertiesPanel.innerHTML = '';
  const computed = iframeWin.getComputedStyle(currentElement);
  const overrides = rules[currentSelector] || {};
  const rootOverrides = rules[':root'] || {};

  const vars = findVariables(currentElement);
  if (vars.length) {
    const header = document.createElement('div');
    header.className = 'section-header';
    header.innerHTML = `Variables <span class="hint">editing these affects every element that uses them</span>`;
    propertiesPanel.appendChild(header);

    for (const v of vars) {
      const row = document.createElement('div');
      row.className = 'prop-row';
      const label = document.createElement('label');
      label.textContent = v.name;
      label.title = `affects ${v.sourceProp}`;
      row.appendChild(label);
      const current = rootOverrides[v.name] ?? v.value;
      row.appendChild(makeInput(v.type, current, null, (val) => setRule(':root', v.name, val)));
      propertiesPanel.appendChild(row);
    }

    const divider = document.createElement('div');
    divider.className = 'section-header';
    divider.innerHTML = `Element overrides <span class="hint">applies only to <code>${currentSelector}</code></span>`;
    propertiesPanel.appendChild(divider);
  }

  for (const prop of EDITABLE_PROPS) {
    const row = document.createElement('div');
    row.className = 'prop-row';
    const label = document.createElement('label');
    label.textContent = prop.label;
    row.appendChild(label);
    const raw = overrides[prop.key] ?? computed.getPropertyValue(prop.key).trim();
    row.appendChild(makeInput(prop.type, raw, prop.options, (val) => setRule(currentSelector, prop.key, val)));
    propertiesPanel.appendChild(row);
  }
}

function setRule(selector, property, value) {
  if (!rules[selector]) rules[selector] = {};
  if (value === '') {
    delete rules[selector][property];
    if (Object.keys(rules[selector]).length === 0) delete rules[selector];
  } else {
    rules[selector][property] = value;
  }
  pushHistory();
  applyRules();
}

function applyRules() {
  if (!iframeDoc) return;
  const styleTag = iframeDoc.getElementById('editor-overrides');
  if (styleTag) styleTag.textContent = serializeCSS();
  updateCssOutput();
}

function boostSpecificity(selector) {
  if (selector === ':root') return selector;
  return selector.split(/(\s*[>+~]\s*|\s+)/).map((part) => {
    if (/^(\s*[>+~]\s*|\s+)$/.test(part) || !part) return part;
    const atoms = part.match(/#[\w-]+|\.[\w-]+/g);
    if (atoms && atoms.length) return part + atoms[atoms.length - 1];
    return part;
  }).join('');
}

function serializeCSS() {
  let css = '';
  for (const [sel, props] of Object.entries(rules)) {
    const entries = Object.entries(props);
    if (entries.length === 0) continue;
    css += `${boostSpecificity(sel)} {\n`;
    for (const [k, v] of entries) css += `  ${k}: ${v};\n`;
    css += `}\n\n`;
  }
  return css;
}

function updateCssOutput() {
  cssOutput.textContent = serializeCSS();
}

function pushHistory() {
  history = history.slice(0, historyIndex + 1);
  history.push(JSON.stringify(rules));
  historyIndex = history.length - 1;
}

function undo() {
  if (historyIndex > 0) {
    historyIndex--;
    rules = JSON.parse(history[historyIndex]);
    applyRules();
    if (currentElement) renderPropertiesPanel();
  }
}

function redo() {
  if (historyIndex < history.length - 1) {
    historyIndex++;
    rules = JSON.parse(history[historyIndex]);
    applyRules();
    if (currentElement) renderPropertiesPanel();
  }
}

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);

resetBtn.addEventListener('click', () => {
  if (!confirm('Discard all CSS changes?')) return;
  rules = {};
  pushHistory();
  applyRules();
  if (currentElement) renderPropertiesPanel();
});

copyBtn.addEventListener('click', async () => {
  await navigator.clipboard.writeText(serializeCSS());
  const prev = copyBtn.textContent;
  copyBtn.textContent = 'Copied!';
  setTimeout(() => (copyBtn.textContent = prev), 1200);
});

exportBtn.addEventListener('click', () => {
  const blob = new Blob([serializeCSS()], { type: 'text/css' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'custom.css';
  a.click();
  URL.revokeObjectURL(url);
});

viewportSelect.addEventListener('change', () => {
  iframe.className = `viewport-${viewportSelect.value}`;
});

document.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod) return;
  if (e.key === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if ((e.key === 'z' && e.shiftKey) || e.key === 'y') { e.preventDefault(); redo(); }
});

function toHex(value) {
  if (!value) return '#000000';
  value = value.trim();
  if (value.startsWith('#')) {
    if (value.length === 4) return '#' + [...value.slice(1)].map((c) => c + c).join('');
    return value.slice(0, 7);
  }
  const m = value.match(/\d+(\.\d+)?/g);
  if (!m || m.length < 3) return '#000000';
  return '#' + m.slice(0, 3).map((n) => Math.round(parseFloat(n)).toString(16).padStart(2, '0')).join('');
}
