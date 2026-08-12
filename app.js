/* ═══════════════════════════════════════════════════════
   Case Assistant - DfM  |  Web App  |  app.js
   ═══════════════════════════════════════════════════════ */

const MAX_HISTORY = 20;
const IMG_MAX_W = 700;   // max width; height is always proportional
const STORAGE_KEY = 'dfm_history';

/* ── Incognito detection ── */
async function isIncognito() {
  // Method 1: Try writing to localStorage — in some Incognito modes this throws
  try {
    const testKey = '__incognito_test__';
    localStorage.setItem(testKey, '1');
    localStorage.removeItem(testKey);
  } catch {
    return true;
  }

  // Method 2: FileSystem API — unavailable in Incognito on most Chromium browsers
  if (typeof window.webkitRequestFileSystem !== 'undefined') {
    return await new Promise(resolve => {
      window.webkitRequestFileSystem(
        window.TEMPORARY, 1,
        () => resolve(false),   // success = not Incognito
        () => resolve(true)     // error   = Incognito
      );
    });
  }

  // Method 3: Storage quota — Edge/Chrome reduce it in Incognito
  if ('storage' in navigator && 'estimate' in navigator.storage) {
    try {
      const { quota } = await navigator.storage.estimate();
      if (quota < 120 * 1024 * 1024) return true;
    } catch { /* ignore */ }
  }

  // Method 4: IndexedDB open test — blocked in some Incognito modes
  try {
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('__incognito_test__');
      req.onerror   = () => reject();
      req.onsuccess = (e) => { e.target.result.close(); indexedDB.deleteDatabase('__incognito_test__'); resolve(); };
    });
  } catch {
    return true;
  }

  return false;
}

/* ── Image resize ────────────────────────────────────── */
function resizeImageDataUrl(dataUrl) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      // Only scale down if wider than MAX_W; never upscale
      const scale = img.width > IMG_MAX_W ? IMG_MAX_W / img.width : 1;
      const w = Math.round(img.width  * scale);
      const h = Math.round(img.height * scale);
      const canvas = document.createElement('canvas');
      canvas.width  = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.88));
    };
    img.src = dataUrl;
  });
}

/* Resize all <img> elements inside an editor clone */
async function resizeEditorImages(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  const imgs = Array.from(tmp.querySelectorAll('img'));
  for (const img of imgs) {
    const resized = await resizeImageDataUrl(img.src);
    img.src = resized;
    img.style.cssText = 'max-width:100%;height:auto;display:block;margin:4px 0;';
    img.removeAttribute('width');
    img.removeAttribute('height');
  }
  return tmp.innerHTML;
}

/* ── HTML / text helpers ─────────────────────────────── */
function escapeHtml(str) {
  return (str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function getEditorHTML(el) { return el.innerHTML.trim(); }

function htmlToPlainText(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  tmp.querySelectorAll('img').forEach(img => img.replaceWith(document.createTextNode('[image]')));
  return tmp.textContent || '';
}

/* ── Word-wrap helper: insert <wbr> every 15 words in plain-text runs ── */
function wrapLongText(html) {
  // Only process text nodes inside the html, leave tags intact
  return html.replace(/>([\s\S]*?)</g, (match, text) => {
    if (!text.trim()) return match;
    const wrapped = text.split('\n').map(line => {
      const words = line.split(/(\s+)/);
      let count = 0;
      return words.map(chunk => {
        if (/\S/.test(chunk)) count++;
        if (count > 0 && count % 15 === 0 && /\S/.test(chunk)) return chunk + '<wbr>';
        return chunk;
      }).join('');
    }).join('\n');
    return '>' + wrapped + '<';
  });
}

function buildHTMLTable(rows) {
  const base = 'border:1px solid #ccc;padding:6px 10px;vertical-align:top;word-break:break-word;overflow-wrap:anywhere;max-width:600px;';
  const th = base + 'background:#f0f4fa;font-weight:700;white-space:nowrap;max-width:180px;';
  const td = base + 'white-space:pre-wrap;';
  let html = '<table style="border-collapse:collapse;table-layout:fixed;width:100%;font-family:Segoe UI,Arial,sans-serif;font-size:13px;">';
  for (const [label, content] of rows) {
    const safeContent = content ? wrapLongText(content) : '<em style="color:#aaa">—</em>';
    html += `<tr><td style="${th}">${escapeHtml(label)}</td><td style="${td}">${safeContent}</td></tr>`;
  }
  return html + '</table>';
}

/* ── Insert image into editor ────────────────────────── */
function insertImage(editor, dataUrl) {
  const img = document.createElement('img');
  img.src = dataUrl;
  const sel = window.getSelection();
  if (sel && sel.rangeCount && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    const range = sel.getRangeAt(0);
    range.deleteContents();
    range.insertNode(img);
    range.setStartAfter(img);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  } else {
    editor.appendChild(img);
  }
}

/* ── Error helpers ───────────────────────────────────── */
function setError(errId, wrapId, show) {
  const e = document.getElementById(errId);
  const w = wrapId ? document.getElementById(wrapId) : null;
  e.classList.toggle('hidden', !show);
  w && w.classList.toggle('error', show);
}

/* ── History (localStorage) ──────────────────────────── */
function loadHistory(cb) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    cb(raw ? JSON.parse(raw) : []);
  } catch {
    cb([]);
  }
}
function saveHistory(list, cb) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch (err) {
    console.error('localStorage save failed:', err);
  }
  if (cb) cb();
}

/* ── Toast ───────────────────────────────────────────── */
function showToast(id, msg, isError = false) {
  const t = document.getElementById(id);
  t.textContent = msg;
  t.className = 'toast' + (isError ? ' error-toast' : '');
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 2600);
}

/* ══════════════════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => {

  /* ── Element refs ── */
  const contactDateEl = document.getElementById('contactDate');
  const scopeEl = document.getElementById('scopeAgreed');
  const contactTypeEl = document.getElementById('contactType');
  const subsequentScopeWrap = document.getElementById('subsequentScopeWrap');
  const subsequentScopeEl = document.getElementById('subsequentScope');
  const contactMethodEl = document.getElementById('contactMethod');
  const contactMethodOtherWrap = document.getElementById('contactMethodOtherWrap');
  const contactMethodOtherEl = document.getElementById('contactMethodOtherText');
  const issueEl   = document.getElementById('issue');
  const actionEl  = document.getElementById('action');
  const envEl = document.getElementById('environmentDetails');
  const planEl    = document.getElementById('actionplan');
  const selectEl  = document.getElementById('pendingSelect');
  const othersW   = document.getElementById('othersWrap');
  const othersEl  = document.getElementById('othersText');
  const nextContactEl = document.getElementById('nextdate');

  // Business Impact refs
  const biUsers     = document.getElementById('bi-users');
  const biFinancial = document.getElementById('bi-financial');
  const biFinWrap   = document.getElementById('bi-financial-wrap');
  const biFinDetail = document.getElementById('bi-financial-detail');
  const biDeadline  = document.getElementById('bi-deadline');
  const biClient    = document.getElementById('bi-client');
  const biFirsttime = document.getElementById('bi-firsttime');
  const biComments  = document.getElementById('bi-comments');

  /* ── IST date helpers ── */
  function istDate(offsetDays = 0) {
    const now = new Date();
    const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
    const d = new Date(utc + (5.5 * 60 * 60 * 1000));
    d.setDate(d.getDate() + offsetDays);
    return d;
  }
  function dateToInputValue(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  function todayISTDateStr() { return dateToInputValue(istDate(0)); }
  function nextContactDateStr() {
    const d = istDate(0);
    const dow = d.getDay(); // 0=Sun, 5=Fri, 6=Sat
    if (dow === 5) d.setDate(d.getDate() + 3);
    else if (dow === 6) d.setDate(d.getDate() + 2);
    else if (dow === 0) d.setDate(d.getDate() + 1);
    else d.setDate(d.getDate() + 1);
    return dateToInputValue(d);
  }
  function displayDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  function setDefaultDatesIfBlank() {
    if (!contactDateEl.value) contactDateEl.value = todayISTDateStr();
    if (!nextContactEl.value) nextContactEl.value = nextContactDateStr();
  }
  setDefaultDatesIfBlank();

  /* ── Views ── */
  function showView(id) {
    document.querySelectorAll('#tab1 .view').forEach(v => v.classList.remove('active'));
    document.getElementById(id).classList.add('active');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ── Incognito banner ── */
  (async () => {
    if (await isIncognito()) {
      const banner = document.getElementById('incognitoBanner');
      const link   = document.getElementById('incognitoRegularLink');
      link.href = window.location.href;
      banner.classList.remove('hidden');
      document.getElementById('incognitoDismiss').addEventListener('click', () => banner.classList.add('hidden'));
    }
  })();

  /* ── History badge ── */
  function updateBadge(list) {
    const badge = document.getElementById('histBadge');
    badge.textContent = list.length;
    badge.classList.toggle('hidden', list.length === 0);
  }
  loadHistory(updateBadge);

  /* ── Attach-image buttons ── */
  document.querySelectorAll('.attach-btn').forEach(btn => {
    const target = btn.dataset.target;
    const fileIn = document.getElementById(`file-${target}`);
    const editor = document.getElementById(target);
    btn.addEventListener('click', () => fileIn.click());
    fileIn.addEventListener('change', () => {
      Array.from(fileIn.files).forEach(file => {
        const r = new FileReader();
        r.onload = e => insertImage(editor, e.target.result);
        r.readAsDataURL(file);
      });
      fileIn.value = '';
    });
  });

  /* ── Paste images (Issue, Troubleshooting, Pending Action) ── */
  [issueEl, actionEl, planEl].forEach(editor => {
    editor.addEventListener('paste', e => {
      const items = e.clipboardData?.items || [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          const r = new FileReader();
          r.onload = ev => insertImage(editor, ev.target.result);
          r.readAsDataURL(item.getAsFile());
        }
      }
    });
    editor.addEventListener('input', () => setError(`err-${editor.id}`, `wrap-${editor.id}`, false));
  });

  /* ── Field behavior ── */
  function toggleSubsequentScope() {
    subsequentScopeWrap.classList.toggle('hidden', contactTypeEl.value !== 'Subsequent');
    if (contactTypeEl.value !== 'Subsequent') subsequentScopeEl.value = 'Same';
  }
  function toggleContactMethodOther() {
    contactMethodOtherWrap.classList.toggle('hidden', contactMethodEl.value !== 'Something Else');
    if (contactMethodEl.value !== 'Something Else') {
      contactMethodOtherEl.value = '';
      contactMethodOtherEl.classList.remove('error');
      setError('err-contactMethodOther', null, false);
    }
  }
  contactTypeEl.addEventListener('change', () => { contactTypeEl.classList.remove('error'); setError('err-contactType', null, false); toggleSubsequentScope(); });
  subsequentScopeEl.addEventListener('change', () => { subsequentScopeEl.classList.remove('error'); setError('err-subsequentScope', null, false); });
  contactMethodEl.addEventListener('change', () => { contactMethodEl.classList.remove('error'); setError('err-contactMethod', null, false); toggleContactMethodOther(); });
  contactMethodOtherEl.addEventListener('input', () => { contactMethodOtherEl.classList.remove('error'); setError('err-contactMethodOther', null, false); });
  [contactDateEl, nextContactEl].forEach(el => el.addEventListener('change', () => { el.classList.remove('error'); setError(`err-${el.id}`, null, false); }));
  [scopeEl, envEl].forEach(el => el.addEventListener('input', () => { el.classList.remove('error'); setError(`err-${el.id}`, null, false); }));
  toggleSubsequentScope();
  toggleContactMethodOther();

  /* ── Dropdown: Others reveal ── */
  selectEl.addEventListener('change', () => {
    othersW.classList.toggle('hidden', selectEl.value !== 'Others');
    if (selectEl.value === 'Others') othersEl.focus();
    else { othersEl.value = ''; othersEl.classList.remove('error'); setError('err-others', null, false); }
    selectEl.classList.remove('error');
    setError('err-pending', null, false);
  });
  othersEl.addEventListener('input', () => { othersEl.classList.remove('error'); setError('err-others', null, false); });

  /* ── Financial Risk → show specify ── */
  biFinancial.addEventListener('change', () => {
    biFinWrap.classList.toggle('hidden', biFinancial.value !== 'Yes');
    if (biFinancial.value !== 'Yes') { biFinDetail.value = ''; biFinDetail.classList.remove('error'); setError('err-bi-financial-detail', null, false); }
    biFinancial.classList.remove('error'); setError('err-bi-financial', null, false);
  });
  [biUsers, biDeadline, biClient, biFirsttime].forEach(el => el.addEventListener('change', () => el.classList.remove('error')));

  /* ── Validation ── */
  function validate() {
    let ok = true;
    const reqInput = (el, errId) => {
      const empty = !String(el.value || '').trim();
      setError(errId, null, empty); el.classList.toggle('error', empty); if (empty) ok = false;
    };
    reqInput(contactDateEl, 'err-contactDate');
    reqInput(scopeEl, 'err-scopeAgreed');
    reqInput(contactTypeEl, 'err-contactType');
    if (contactTypeEl.value === 'Subsequent') reqInput(subsequentScopeEl, 'err-subsequentScope');
    reqInput(contactMethodEl, 'err-contactMethod');
    if (contactMethodEl.value === 'Something Else') reqInput(contactMethodOtherEl, 'err-contactMethodOther');
    reqInput(envEl, 'err-environmentDetails');
    reqInput(nextContactEl, 'err-nextdate');

    const issueEmpty = !issueEl.innerText.trim() && !issueEl.querySelector('img');
    setError('err-issue', 'wrap-issue', issueEmpty); if (issueEmpty) ok = false;

    const actionEmpty = !actionEl.innerText.trim() && !actionEl.querySelector('img');
    setError('err-action', 'wrap-action', actionEmpty); if (actionEmpty) ok = false;

    const pendingActionEmpty = !planEl.innerText.trim() && !planEl.querySelector('img');
    setError('err-actionplan', 'wrap-actionplan', pendingActionEmpty); if (pendingActionEmpty) ok = false;

    const pendEmpty = !selectEl.value;
    setError('err-pending', null, pendEmpty); selectEl.classList.toggle('error', pendEmpty); if (pendEmpty) ok = false;
    if (selectEl.value === 'Others' && !othersEl.value.trim()) { setError('err-others', null, true); othersEl.classList.add('error'); ok = false; }

    if (biFinancial.value === 'Yes' && !biFinDetail.value.trim()) { setError('err-bi-financial-detail', null, true); biFinDetail.classList.add('error'); ok = false; }
    else { setError('err-bi-financial-detail', null, false); biFinDetail.classList.remove('error'); }
    return ok;
  }

  /* ── Collect current state ── */
  function currentState() {
    const bi = {
      users: biUsers.value,
      financial: biFinancial.value,
      financialDetail: biFinDetail.value.trim(),
      deadline: biDeadline.value,
      client: biClient.value,
      firsttime: biFirsttime.value,
      comments: biComments.value.trim(),
    };
    return {
      contactDate: contactDateEl.value,
      scopeAgreed: scopeEl.value.trim() || 'NA',
      contactType: contactTypeEl.value,
      subsequentScope: contactTypeEl.value === 'Subsequent' ? subsequentScopeEl.value : '',
      contactMethod: contactMethodEl.value,
      contactMethodOther: contactMethodOtherEl.value.trim(),
      issue: getEditorHTML(issueEl),
      bi: bi,
      environmentDetails: envEl.value.trim() || 'NA',
      action: getEditorHTML(actionEl),
      pending: selectEl.value,
      others: othersEl.value.trim(),
      plan: getEditorHTML(planEl),
      nextContactDate: nextContactEl.value,
      savedAt: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })
    };
  }

  function pendingLabel(s) { return s.pending === 'Others' && s.others ? `Others — ${s.others}` : s.pending; }
  function contactMethodLabel(s) { return s.contactMethod === 'Something Else' && s.contactMethodOther ? `Something Else — ${s.contactMethodOther}` : s.contactMethod; }

  /* ── Clear fields ── */
  function clearFields() {
    contactDateEl.value = todayISTDateStr();
    scopeEl.value = 'NA';
    contactTypeEl.value = 'Subsequent';
    subsequentScopeEl.value = 'Same';
    contactMethodEl.value = 'Email';
    contactMethodOtherEl.value = '';
    issueEl.innerHTML = '';
    envEl.value = 'NA';
    actionEl.innerHTML = '';
    planEl.innerHTML = '';
    selectEl.value = '';
    othersEl.value = '';
    nextContactEl.value = nextContactDateStr();
    othersW.classList.add('hidden');
    toggleSubsequentScope();
    toggleContactMethodOther();
    document.querySelectorAll('#tab1 .field-error').forEach(e => e.classList.add('hidden'));
    document.querySelectorAll('#tab1 .error').forEach(e => e.classList.remove('error'));
    biUsers.value = '≤10'; biFinancial.value = 'No'; biDeadline.value = 'No'; biClient.value = 'No'; biFirsttime.value = 'No';
    biFinDetail.value = ''; biComments.value = ''; biFinWrap.classList.add('hidden');
  }

  /* ── Restore state into fields ── */
  function restoreState(s) {
    contactDateEl.value = s.contactDate || s.contactDateIso || todayISTDateStr();
    scopeEl.value = s.scopeAgreed || 'NA';
    contactTypeEl.value = s.contactType || 'Subsequent';
    subsequentScopeEl.value = s.subsequentScope || 'Same';
    contactMethodEl.value = s.contactMethod || '';
    contactMethodOtherEl.value = s.contactMethodOther || '';
    issueEl.innerHTML  = s.issue  || '';
    envEl.value = s.environmentDetails || 'NA';
    actionEl.innerHTML = s.action || '';
    planEl.innerHTML   = s.plan   || '';
    selectEl.value     = s.pending || '';
    othersEl.value     = s.others  || '';
    nextContactEl.value = s.nextContactDate || s.date || nextContactDateStr();
    othersW.classList.toggle('hidden', s.pending !== 'Others');
    toggleSubsequentScope();
    toggleContactMethodOther();
    const bi = s.bi || {};
    biUsers.value     = bi.users     || '≤10';
    biFinancial.value = bi.financial || 'No';
    biFinDetail.value = bi.financialDetail || '';
    biDeadline.value  = bi.deadline  || 'No';
    biClient.value    = bi.client    || 'No';
    biFirsttime.value = bi.firsttime || 'No';
    biComments.value  = bi.comments  || '';
    biFinWrap.classList.toggle('hidden', (bi.financial || 'No') !== 'Yes');
  }

  /* ══ SAVE (explicit + dedupe across ALL fields — only merges on exact match) ══ */
  function entryKey(s) {
    const norm = (html) => htmlToPlainText(html || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const bi = s.bi || {};
    return [
      s.contactDate || '', (s.scopeAgreed || '').toLowerCase(), s.contactType || '', s.subsequentScope || '',
      s.contactMethod || '', (s.contactMethodOther || '').toLowerCase(), norm(s.issue),
      bi.users || '', bi.financial || '', bi.financialDetail || '', bi.deadline || '', bi.client || '', bi.firsttime || '', bi.comments || '',
      (s.environmentDetails || '').toLowerCase(), norm(s.action), (s.pending || '').toLowerCase(), (s.others || '').toLowerCase(), norm(s.plan), s.nextContactDate || s.date || ''
    ].join('|||');
  }

  function saveCurrentToHistory(onDone) {
    const s = currentState();
    if (!s.issue && !s.action && !s.plan && !s.pending) { if (onDone) onDone('empty'); return; }
    loadHistory(list => {
      const key = entryKey(s);
      const dupeIdx = list.findIndex(e => entryKey(e) === key);
      let merged = false;
      if (dupeIdx !== -1) { list = list.filter(e => entryKey(e) !== key); merged = true; }
      list.unshift(s);
      if (list.length > MAX_HISTORY) list = list.slice(0, MAX_HISTORY);
      saveHistory(list, () => { updateBadge(list); if (onDone) onDone(merged ? 'merged' : 'saved'); });
    });
  }

  document.getElementById('btnSave').addEventListener('click', () => {
    saveCurrentToHistory(result => {
      if (result === 'merged') showToast('toast', '🔄 Similar entry found. Keeping the latest copy and deleting older entries.');
      else if (result === 'saved') showToast('toast', '✅ Saved to history!');
      else showToast('toast', 'Nothing to save.', true);
    });
  });

  document.getElementById('btnClear').addEventListener('click', () => {
    if (!confirm('Save to history and clear all fields?')) return;
    saveCurrentToHistory(result => {
      clearFields();
      if (result === 'merged') showToast('toast', '🔄 Similar entry found. Keeping the latest copy and deleting older entries.');
      else showToast('toast', '🗑️ Cleared. State saved to history.');
    });
  });

  /* ══ COPY TO CLIPBOARD ══ */
  document.getElementById('btnCopy').addEventListener('click', async () => {
    if (!validate()) return;
    const s = currentState();
    const issueResized = await resizeEditorImages(s.issue);
    const actionResized = await resizeEditorImages(s.action);
    const planResized = await resizeEditorImages(s.plan);
    const bi = s.bi || {};
    const contactTypeText = s.contactType === 'Initial' ? 'Initial Contact' : 'Subsequent Contact';
    const financialText = `${bi.financial || 'No'}${bi.financial === 'Yes' && bi.financialDetail ? ` (${bi.financialDetail})` : ''}`;
    const businessImpactPlain = [
      `Users Impacted: ${bi.users || '≤10'}`,
      `Financial Risk: ${financialText}`,
      `Deadline at Risk: ${bi.deadline || 'No'}`,
      `Client Acquisition / Project Loss Risk: ${bi.client || 'No'}`,
      `First Time Implementation: ${bi.firsttime || 'No'}`,
      bi.comments ? `Comments: ${bi.comments}` : '',
    ].filter(Boolean).join('\n');
    const businessImpactHtml = businessImpactPlain.split('\n').map(escapeHtml).join('<br>');

    const htmlContent = `
      <div style="font-family:Segoe UI,Arial,sans-serif;font-size:13px;line-height:1.55;">
        <p><strong>1. Contact Date:</strong><br>${escapeHtml(displayDate(s.contactDate))}</p>
        <p><strong>2. Scope Agreed with Customer:</strong><br>${escapeHtml(s.scopeAgreed)}</p>
        <p><strong>3. Contact Type:</strong><br>${escapeHtml(contactTypeText)}${s.contactType === 'Subsequent' ? `<br>&nbsp;&nbsp;&nbsp;- If Subsequent: Scope same or changed?<br>&nbsp;&nbsp;&nbsp;${escapeHtml(s.subsequentScope)}` : ''}</p>
        <p><strong>4. Contact Method:</strong><br>${escapeHtml(contactMethodLabel(s))}</p>
        <p><strong>5. Issue:</strong><br>${issueResized || '—'}</p>
        <p><strong>6. Business Impact:</strong><br>${businessImpactHtml}</p>
        <p><strong>7. Environment Details:</strong><br>${escapeHtml(s.environmentDetails)}</p>
        <p><strong>8. Troubleshooting Performed:</strong><br>${actionResized || '—'}</p>
        <p><strong>9. Current Status:</strong><br>
          &nbsp;&nbsp;&nbsp;- Pending On:<br>
          &nbsp;&nbsp;&nbsp;${escapeHtml(pendingLabel(s))}<br>
          &nbsp;&nbsp;&nbsp;- Pending Action:<br>
          &nbsp;&nbsp;&nbsp;${planResized || '—'}<br>
          &nbsp;&nbsp;&nbsp;- Next Contact Date:<br>
          &nbsp;&nbsp;&nbsp;${escapeHtml(displayDate(s.nextContactDate))}
        </p>
      </div>
    `.trim();

    const plain = [
      `1. Contact Date:\n${displayDate(s.contactDate)}`,
      `2. Scope Agreed with Customer:\n${s.scopeAgreed || '—'}`,
      `3. Contact Type:\n${contactTypeText}${s.contactType === 'Subsequent' ? `\n   - If Subsequent: Scope same or changed?\n   ${s.subsequentScope || '—'}` : ''}`,
      `4. Contact Method:\n${contactMethodLabel(s) || '—'}`,
      `5. Issue:\n${htmlToPlainText(issueResized) || '—'}`,
      `6. Business Impact:\n${businessImpactPlain}`,
      `7. Environment Details:\n${s.environmentDetails || '—'}`,
      `8. Troubleshooting Performed:\n${htmlToPlainText(actionResized) || '—'}`,
      `9. Current Status:\n   - Pending On:\n   ${pendingLabel(s) || '—'}\n   - Pending Action:\n   ${htmlToPlainText(planResized) || '—'}\n   - Next Contact Date:\n   ${displayDate(s.nextContactDate) || '—'}`,
    ].join('\n\n');

    try {
      if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html':  new Blob([htmlContent], { type: 'text/html' }),
          'text/plain': new Blob([plain],     { type: 'text/plain' }),
        })]);
      } else {
        const ta = document.createElement('textarea');
        ta.value = plain; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      saveCurrentToHistory(result => {
        if (result === 'merged') showToast('toast', '✅ Copied. 🔄 Similar entry found — keeping latest in history.');
        else showToast('toast', '✅ Copied to clipboard!');
      });
    } catch (err) {
      console.error(err);
      showToast('toast', '❌ Copy failed. Try again.', true);
    }
  });

  /* ══ CREATE EMAIL ══ */
  document.getElementById('btnEmail').addEventListener('click', async () => {
    if (!validate()) return;
    const s = currentState();
    const issueHTML = await resizeEditorImages(s.issue);
    const actionHTML = await resizeEditorImages(s.action);
    const planHTML = await resizeEditorImages(s.plan);
    const label = (t) => `<p><strong>${t}</strong></p>`;
    const line = (t) => `<p>${t}</p>`;
    const bi = s.bi;
    const biBlock = bi ? label('Business Impact') + line(escapeHtml([
      `Users Impacted: ${bi.users}`,
      `Financial Risk: ${bi.financial}${bi.financial === 'Yes' && bi.financialDetail ? ` (${bi.financialDetail})` : ''}`,
      `Deadline at Risk: ${bi.deadline}`,
      `Client Acquisition / Project Loss Risk: ${bi.client}`,
      `First Time Implementation: ${bi.firsttime}`,
      bi.comments ? `Additional Comments: ${bi.comments}` : '',
    ].filter(Boolean).join('\n')).replace(/\n/g, '<br>')) : '';
    const emailHTML = `
      ${line('Hi,')}
      ${line('Hope you are doing well. Please find below a quick update on the case.')}
      ${label('Contact Details')}
      ${line(`Contact Date: ${escapeHtml(displayDate(s.contactDate))}<br>Scope Agreed with Customer: ${escapeHtml(s.scopeAgreed)}<br>Contact Type: ${escapeHtml(s.contactType)}${s.contactType === 'Subsequent' ? `<br>Scope Same or Changed: ${escapeHtml(s.subsequentScope)}` : ''}<br>Contact Method: ${escapeHtml(contactMethodLabel(s))}`)}
      ${label('Issue')}${issueHTML || '—'}
      ${biBlock}
      ${label('Environment Details')}${line(escapeHtml(s.environmentDetails))}
      ${label('Troubleshooting Performed')}${actionHTML || '—'}
      ${label('Current Status')}
      ${line(`Pending On: ${escapeHtml(pendingLabel(s))}<br>Pending Action: ${planHTML || '—'}<br>Next Contact Date: ${escapeHtml(displayDate(s.nextContactDate))}`)}
      ${line('Please feel free to reach out if you have any questions.')}
      ${line('Regards')}
    `.trim();
    const preview = document.getElementById('emailPreview');
    preview.innerHTML = emailHTML;
    preview._htmlContent = emailHTML;
    showView('viewEmail');
  });

  document.getElementById('btnCopyEmail').addEventListener('click', async () => {
    const preview = document.getElementById('emailPreview');
    const htmlContent = preview._htmlContent || preview.innerHTML;
    const plainText = htmlToPlainText(htmlContent);
    try {
      if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([htmlContent], { type: 'text/html' }),
          'text/plain': new Blob([plainText], { type: 'text/plain' }),
        })]);
      } else { await navigator.clipboard.writeText(plainText); }
      showToast('toastEmail', '✅ Email copied!');
    } catch { showToast('toastEmail', '❌ Could not copy.', true); }
  });

  /* ══ HISTORY view ══ */
  document.getElementById('btnHistory').addEventListener('click', () => { document.getElementById('historySearch').value = ''; renderHistory(); showView('viewHistory'); });
  document.getElementById('btnBackMain').addEventListener('click', () => showView('viewMain'));
  document.getElementById('btnBackEmail').addEventListener('click', () => showView('viewMain'));
  document.getElementById('btnBackEmail2').addEventListener('click', () => showView('viewMain'));
  document.getElementById('historySearch').addEventListener('input', renderHistory);

  document.getElementById('btnExportHistory').addEventListener('click', () => {
    loadHistory(list => {
      if (list.length === 0) { showToast('toast', 'No history to export.', true); return; }
      const blob = new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `case-history-${new Date().toISOString().slice(0,10)}.json`; a.click();
      URL.revokeObjectURL(url);
      showToast('toast', '✅ History exported!');
    });
  });

  document.getElementById('importFileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const imported = JSON.parse(ev.target.result);
        if (!Array.isArray(imported)) throw new Error('Invalid format');
        loadHistory(existing => {
          const merged = [...imported, ...existing];
          const seen = new Set();
          const deduped = merged.filter(item => { const k = entryKey(item); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, MAX_HISTORY);
          saveHistory(deduped, () => { updateBadge(deduped); renderHistory(); showToast('toast', `✅ Imported ${imported.length} entries — merged with existing history.`); });
        });
      } catch { showToast('toast', '❌ Invalid file. Please use a previously exported JSON file.', true); }
    };
    reader.readAsText(file); e.target.value = '';
  });

  document.getElementById('btnClearHistory').addEventListener('click', () => {
    if (!confirm('Clear all history?')) return;
    saveHistory([], () => { updateBadge([]); renderHistory(); });
  });

  function renderHistory() {
    const query = (document.getElementById('historySearch').value || '').trim().toLowerCase();
    loadHistory(list => {
      const container = document.getElementById('historyList');
      container.innerHTML = '';
      const filtered = query ? list.filter(item => [item.issue, item.action, item.plan, item.scopeAgreed, item.environmentDetails].some(v => htmlToPlainText(v || '').toLowerCase().includes(query))) : list;
      if (list.length === 0) { container.innerHTML = '<div class="history-empty">No history yet.<br>Save or copy a note to see it here.</div>'; return; }
      if (filtered.length === 0) { container.innerHTML = `<div class="history-empty">No results for "${escapeHtml(query)}".</div>`; return; }
      filtered.forEach((item) => {
        const origIdx = list.indexOf(item);
        const card = document.createElement('div');
        card.className = 'history-card';
        const issueSnippet = htmlToPlainText(item.issue || '').slice(0, 70) || '—';
        const actionSnippet = htmlToPlainText(item.action || '').slice(0, 70) || '—';
        const planSnippet = htmlToPlainText(item.plan || '').slice(0, 70) || '—';
        const bi = item.bi || { users: '≤10', financial: 'No', deadline: 'No', client: 'No', firsttime: 'No', financialDetail: '', comments: '' };
        const biSnippet = `${bi.users || '≤10'} users · Financial: ${bi.financial || 'No'}${bi.financial === 'Yes' && bi.financialDetail ? ` (${bi.financialDetail})` : ''} · Deadline: ${bi.deadline || 'No'} · Client Risk: ${bi.client || 'No'} · First Time: ${bi.firsttime || 'No'}${bi.comments ? ` · Comments: ${bi.comments}` : ''}`;
        card.innerHTML = `
          <div class="history-card-header">
            <span class="history-card-time">${item.savedAt || ''}</span>
            <button class="history-card-del" title="Delete"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>
          </div>
          <div class="history-card-body">
            <div class="history-row"><span class="history-label">Contact</span><span class="history-value">${escapeHtml(displayDate(item.contactDate || item.contactDateIso || ''))} · ${escapeHtml(contactMethodLabel(item) || '—')} · ${escapeHtml(item.contactType || '—')}</span></div>
            <div class="history-row"><span class="history-label">Scope</span><span class="history-value">${escapeHtml(item.scopeAgreed || 'NA')}${item.contactType === 'Subsequent' ? ` · ${escapeHtml(item.subsequentScope || 'Same')}` : ''}</span></div>
            <div class="history-row"><span class="history-label">Issue</span><span class="history-value">${escapeHtml(issueSnippet)}${item.issue && item.issue.length > 70 ? '…' : ''}</span></div>
            <div class="history-row"><span class="history-label">Impact</span><span class="history-value">${escapeHtml(biSnippet)}</span></div>
            <div class="history-row"><span class="history-label">Env</span><span class="history-value">${escapeHtml(item.environmentDetails || 'NA')}</span></div>
            <div class="history-row"><span class="history-label">Troubleshooting</span><span class="history-value">${escapeHtml(actionSnippet)}${item.action && item.action.length > 70 ? '…' : ''}</span></div>
            <div class="history-row"><span class="history-label">Current Status</span><span class="history-value">Pending On: ${escapeHtml(pendingLabel(item) || '—')} · Pending Action: ${escapeHtml(planSnippet)} · Next Contact Date: ${escapeHtml(displayDate(item.nextContactDate || item.date || ''))}</span></div>
          </div>`;
        const restore = () => { restoreState(item); showView('viewMain'); };
        card.querySelector('.history-card-body').addEventListener('click', restore);
        card.querySelector('.history-card-header').addEventListener('click', e => { if (!e.target.closest('.history-card-del')) restore(); });
        card.querySelector('.history-card-del').addEventListener('click', e => {
          e.stopPropagation();
          loadHistory(l => { l.splice(origIdx, 1); saveHistory(l, () => { updateBadge(l); renderHistory(); }); });
        });
        container.appendChild(card);
      });
    });
  }
});

/* ═══════════════════════════════════════════════════════
   TAB SWITCHING + INTERNAL TITLE GENERATOR
   ═══════════════════════════════════════════════════════ */

/* ── Tab switching ── */
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const tabId = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => { c.classList.remove('active'); c.classList.add('hidden'); });
    btn.classList.add('active');
    const tc = document.getElementById(tabId);
    tc.classList.remove('hidden');
    tc.classList.add('active');
  });
});

/* ═══════════════════════════════════════════════════════
   INTERNAL TITLE GENERATOR — Tab 2
   ═══════════════════════════════════════════════════════ */
(function() {
  const ITG_STORAGE_KEY = 'dfm_itg_history';
  const ITG_MAX = 10;

  /* ── Date helpers (system timezone) ── */
  function localDateStr(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    // Format as YYYY-MM-DD in LOCAL time (not UTC) for the date input
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  // Next weekday: Fri/Sat/Sun → Mon, otherwise tomorrow
  function nextWeekdayDateStr() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const dow = d.getDay(); // 0=Sun, 5=Fri, 6=Sat
    if (dow === 5) d.setDate(d.getDate() + 3);      // Fri → Mon
    else if (dow === 6) d.setDate(d.getDate() + 2); // Sat → Mon
    else if (dow === 0) d.setDate(d.getDate() + 1); // Sun → Mon
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  // Format a YYYY-MM-DD string as MM/DD/YY
  function fmtDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${m}/${d}/${String(y).slice(2)}`;
  }

  /* ── Element refs ── */
  const lcEl       = document.getElementById('itg-lastContact');
  const ncEl       = document.getElementById('itg-nextContact');
  const statusEl   = document.getElementById('itg-status');
  const icmEl      = document.getElementById('itg-icm');
  const fqrEl      = document.getElementById('itg-fqr');
  const ftsEl      = document.getElementById('itg-fts');
  const sapEl      = document.getElementById('itg-sap');
  const commentsEl  = document.getElementById('itg-comments');
  const preview     = document.getElementById('itg-preview');
  const suggestedEl = document.getElementById('itg-suggested-status');

  /* ── Suggested DfM Case Status mapping ── */
  function suggestedStatus() {
    const s = statusEl.value;
    if (/^(troubleshooting|pending log analysis)$/i.test(s))
      return 'Troubleshooting';
    if (/^(pending closure confirmation|pending recovery|action plan shared|action plan provided)$/i.test(s))
      return 'Waiting for Customer Confirmation';
    if (/^(pending pg|pending bug fix)$/i.test(s))
      return 'Waiting for Product Team';
    if (/^issue resolved, rca pending$/i.test(s))
      return 'Mitigated';
    if (/^(pending csa alignment|csa involved)$/i.test(s))
      return 'Waiting for Customer Confirmation';
    // Unresponsive cx, Pending cx to share..., anything else
    return 'Pending Customer Response';
  }

  /* ── Set defaults ── */
  lcEl.value = localDateStr(0);   // today
  ncEl.value = nextWeekdayDateStr();   // next weekday

  /* ── Build the output string ── */
  function buildOutput() {
    const lc     = fmtDate(lcEl.value);
    const nc     = fmtDate(ncEl.value);
    const status = statusEl.value;
    const icm    = icmEl.value;
    const fqr    = fqrEl.value;
    const fts    = ftsEl.value;
    const sap    = sapEl.value;
    const comments = commentsEl.value.trim();
    const base = `LC: ${lc} | NC: ${nc} | Status: ${status} | IsFQR: ${fqr} | IsIcM: ${icm} | IsFTSfromotherregion: ${fts} | IsSAPCorrect: ${sap}`;
    return comments ? `${base} | Comments: ${comments}` : base;
  }

  /* ── Live preview ── */
  function updatePreview() {
    preview.textContent = buildOutput();
    suggestedEl.textContent = suggestedStatus();
  }
  [lcEl, ncEl, statusEl, icmEl, fqrEl, ftsEl, sapEl].forEach(el =>
    el.addEventListener('change', updatePreview)
  );
  commentsEl.addEventListener('input', updatePreview);
  updatePreview(); // initial render

  /* ── Toast ── */
  function showToastITG(msg, isError = false) {
    const t = document.getElementById('itg-toast');
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' error-toast' : '');
    t.classList.remove('hidden');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  /* ── History helpers ── */
  function itgLoadHistory(cb) {
    try { cb(JSON.parse(localStorage.getItem(ITG_STORAGE_KEY) || '[]')); }
    catch { cb([]); }
  }
  function itgSaveHistory(list, cb) {
    try { localStorage.setItem(ITG_STORAGE_KEY, JSON.stringify(list)); }
    catch(e) { console.error(e); }
    if (cb) cb();
  }

  function itgUpdateBadge(list) {
    const b = document.getElementById('itg-histBadge');
    b.textContent = list.length;
    b.classList.toggle('hidden', list.length === 0);
  }
  itgLoadHistory(itgUpdateBadge);

  /* ── Current state ── */
  function itgCurrentState() {
    return {
      lc:                 lcEl.value,
      nc:                 ncEl.value,
      status:             statusEl.value,
      icm:                icmEl.value,
      fqr:                fqrEl.value,
      fts:                ftsEl.value,
      sap:                sapEl.value,
      comments:           commentsEl.value.trim(),
      suggestedDfmStatus: suggestedStatus(),
      output:             buildOutput(),
      savedAt: new Date().toLocaleString('en-IN', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' })
    };
  }

  /* ── Dedup key: all fields ── */
  function itgKey(s) {
    return [s.lc, s.nc, s.status, s.icm, s.fqr, s.fts, s.sap, (s.comments||'').toLowerCase(), (s.suggestedDfmStatus||'')].join('|||');
  }

  /* ── Save with dedup ── */
  function itgSaveToHistory(onDone) {
    const s = itgCurrentState();
    itgLoadHistory(list => {
      const key = itgKey(s);
      const isDupe = list.some(e => itgKey(e) === key);
      let merged = false;
      if (isDupe) {
        list = list.filter(e => itgKey(e) !== key);
        merged = true;
      }
      list.unshift(s);
      if (list.length > ITG_MAX) list = list.slice(0, ITG_MAX);
      itgSaveHistory(list, () => {
        itgUpdateBadge(list);
        if (onDone) onDone(merged ? 'merged' : 'saved');
      });
    });
  }

  /* ── Restore state ── */
  function itgRestoreState(s) {
    lcEl.value     = s.lc     || localDateStr(0);
    ncEl.value     = s.nc     || nextWeekdayDateStr();
    statusEl.value = s.status || statusEl.options[0].value;
    icmEl.value    = s.icm    || 'No';
    fqrEl.value    = s.fqr    || 'Yes';
    ftsEl.value    = s.fts    || 'No';
    sapEl.value      = s.sap      || 'Yes';
    commentsEl.value = s.comments || '';
    updatePreview();
  }

  /* ── Reset to defaults ── */
  function itgClearFields() {
    lcEl.value     = localDateStr(0);
    ncEl.value     = nextWeekdayDateStr();
    statusEl.value = statusEl.options[0].value;
    icmEl.value    = 'No';
    fqrEl.value    = 'Yes';
    ftsEl.value    = 'No';
    sapEl.value      = 'Yes';
    commentsEl.value = '';
    updatePreview();
  }

  /* ── Views ── */
  function itgShowView(id) {
    document.querySelectorAll('#tab2 .view').forEach(v => v.classList.remove('active'));
    document.getElementById(id).classList.add('active');
  }

  /* ── Copy ── */
  document.getElementById('itg-btnCopy').addEventListener('click', async () => {
    const text = buildOutput();
    try {
      await navigator.clipboard.writeText(text);
      itgSaveToHistory(result => {
        if (result === 'merged') showToastITG('✅ Copied. 🔄 Duplicate found — updated in history.');
        else showToastITG('✅ Copied to clipboard!');
      });
    } catch {
      showToastITG('❌ Copy failed. Try again.', true);
    }
  });

  /* ── Save ── */
  document.getElementById('itg-btnSave').addEventListener('click', () => {
    itgSaveToHistory(result => {
      if (result === 'merged') showToastITG('🔄 Duplicate found. Keeping the latest entry.');
      else showToastITG('✅ Saved to history!');
    });
  });

  /* ── Clear ── */
  document.getElementById('itg-btnClear').addEventListener('click', () => {
    if (!confirm('Save to history and reset all fields?')) return;
    itgSaveToHistory(result => {
      itgClearFields();
      if (result === 'merged') showToastITG('🔄 Duplicate found. Keeping the latest entry.');
      else showToastITG('🗑️ Cleared. State saved to history.');
    });
  });

  /* ── History ── */
  document.getElementById('itg-btnHistory').addEventListener('click', () => {
    itgRenderHistory();
    itgShowView('itg-viewHistory');
  });
  document.getElementById('itg-btnBackMain').addEventListener('click', () => itgShowView('itg-viewMain'));

  document.getElementById('itg-btnClearHistory').addEventListener('click', () => {
    if (!confirm('Clear all ITG history?')) return;
    itgSaveHistory([], () => { itgUpdateBadge([]); itgRenderHistory(); });
  });

  function itgRenderHistory() {
    itgLoadHistory(list => {
      const container = document.getElementById('itg-historyList');
      container.innerHTML = '';
      if (list.length === 0) {
        container.innerHTML = '<div class="history-empty">No history yet.<br>Copy or Save an entry to see it here.</div>';
        return;
      }
      list.forEach((item, idx) => {
        const card = document.createElement('div');
        card.className = 'history-card';
        card.innerHTML = `
          <div class="history-card-header">
            <span class="history-card-time">${item.savedAt || ''}</span>
            <button class="history-card-del" data-idx="${idx}" title="Delete">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
            </button>
          </div>
          <div class="history-card-body">
            <div class="history-row"><span class="history-label">LC</span><span class="history-value">${fmtDate(item.lc)}</span></div>
            <div class="history-row"><span class="history-label">NC</span><span class="history-value">${fmtDate(item.nc)}</span></div>
            <div class="history-row"><span class="history-label">Status</span><span class="history-value">${item.status || '—'}</span></div>
            ${item.suggestedDfmStatus ? `<div class="history-row"><span class="history-label">DfM Status</span><span class="history-value" style="color:#1a5e1a;font-weight:600">${item.suggestedDfmStatus}</span></div>` : ''}
            <div class="history-row"><span class="history-label">Output</span><span class="history-value" style="white-space:normal;font-size:11px;font-family:monospace">${item.output || '—'}</span></div>
            ${item.comments ? `<div class="history-row"><span class="history-label">Comments</span><span class="history-value">${item.comments}</span></div>` : ''}
          </div>`;

        const restore = () => { itgRestoreState(item); itgShowView('itg-viewMain'); };
        card.querySelector('.history-card-body').addEventListener('click', restore);
        card.querySelector('.history-card-header').addEventListener('click', e => {
          if (!e.target.closest('.history-card-del')) restore();
        });
        card.querySelector('.history-card-del').addEventListener('click', e => {
          e.stopPropagation();
          itgLoadHistory(l => {
            l.splice(idx, 1);
            itgSaveHistory(l, () => { itgUpdateBadge(l); itgRenderHistory(); });
          });
        });
        container.appendChild(card);
      });
    });
  }

})();
