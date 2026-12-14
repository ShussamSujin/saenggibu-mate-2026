// 생기부 메이트 2026 — 화면 로직
// 데이터(점검 규칙, 주의사항, 문구 은행 등)는 rules.js, 서버 주소는 config.js 에 있다.

// =========================================================================
// 0. 저장소·공통 유틸
// =========================================================================
const store = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, value); return true; } catch { return false; }
  },
};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// NEIS 바이트 계산 (한글 3B, 줄바꿈 2B, 영문·숫자·공백 1B)
function calculateNeisBytes(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10) bytes += 2;
    else if (code === 13) bytes += 0; // \r\n 은 \n 에서 2바이트로 계산
    else if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else bytes += 3;
  }
  return bytes;
}

function showToast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  const bg = type === 'error' ? 'bg-red-600 text-white' : 'bg-ink text-white';
  toast.className = `pointer-events-auto px-4 py-2.5 rounded-2xl border-2 border-ink shadow-[3px_3px_0px_#222] font-display text-sm ${bg} transition-all duration-300 max-w-sm`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    setTimeout(() => toast.remove(), 300);
  }, type === 'error' ? 4200 : 2800);
}

function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
  if (!MODAL_IDS.some(m => !document.getElementById(m).classList.contains('hidden'))) {
    document.body.style.overflow = '';
  }
}

const MODAL_IDS = ['guideModal', 'bookmarkModal', 'deleteConfirmModal', 'settingsModal'];

async function copyToClipboard(text) {
  text = oneParagraph(text);
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const temp = document.createElement('textarea');
      temp.value = text;
      temp.style.position = 'fixed';
      temp.style.left = '-9999px';
      document.body.appendChild(temp);
      temp.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(temp);
      if (!ok) throw new Error('copy failed');
    }
    showToast('클립보드에 복사되었습니다! (나이스에 붙여넣기 하세요)');
  } catch {
    showToast('복사에 실패했습니다. 직접 선택해 복사해 주세요.', 'error');
  }
}

function copyEditorText(textareaId) {
  const text = document.getElementById(textareaId).value;
  if (!text.trim()) {
    showToast('복사할 내용이 없습니다.', 'error');
    return;
  }
  copyToClipboard(text);
}

// =========================================================================
// 1. AI 서버 연결 (Claude · 서버 함수 경유, 스트리밍)
// =========================================================================
const CONFIG = window.SAENGGIBU_CONFIG || {};
const AI_URL = new URL('api/ai', CONFIG.apiBase ? CONFIG.apiBase.replace(/\/?$/, '/') : document.baseURI).toString();
const ACCESS_CODE_KEY = 'saenggibu_mate_2026_access_code';
const CLIENT_ID_KEY = 'saenggibu_mate_2026_client_id';

const aiState = { status: 'checking', codeRequired: false }; // checking | ready | offline
let aiBusy = null; // { controller, key }

function getAccessCode() {
  return (store.get(ACCESS_CODE_KEY) || '').trim();
}

function getClientId() {
  let id = store.get(CLIENT_ID_KEY);
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
    store.set(CLIENT_ID_KEY, id);
  }
  return id;
}

function renderAiStatus() {
  const badge = document.getElementById('aiStatusBadge');
  const base = 'px-2.5 py-0.5 text-xs font-display rounded-full border-2 ';
  if (aiState.status === 'ready') {
    const needCode = aiState.codeRequired && !getAccessCode();
    badge.textContent = needCode ? 'AI 접근 코드 필요' : 'AI 사용 가능';
    badge.className = base + (needCode
      ? 'bg-orange-100 text-orange-700 border-orange-500'
      : 'bg-emerald-100 text-emerald-700 border-emerald-600');
  } else if (aiState.status === 'offline') {
    badge.textContent = 'AI 미연결 (점검·북마크만 사용)';
    badge.className = base + 'bg-neutral-100 text-neutral-600 border-neutral-400';
  } else {
    badge.textContent = 'AI 확인 중…';
    badge.className = base + 'bg-cream text-neutral-600 border-neutral-400';
  }
}

async function checkAiStatus() {
  try {
    const res = await fetch(AI_URL, { method: 'GET', headers: { accept: 'application/json' } });
    const data = res.ok ? await res.json() : null;
    if (data && data.ok) {
      aiState.status = 'ready';
      aiState.codeRequired = Boolean(data.codeRequired);
    } else {
      aiState.status = 'offline';
    }
  } catch {
    aiState.status = 'offline';
  }
  renderAiStatus();
}

function openSettingsModal() {
  document.getElementById('accessCodeInput').value = getAccessCode();
  const text = document.getElementById('settingsStatusText');
  if (aiState.status === 'offline') {
    text.textContent = '지금은 AI 서버에 연결되어 있지 않습니다. 금지어 점검과 북마크는 그대로 쓸 수 있습니다.';
  } else if (aiState.codeRequired) {
    text.textContent = 'AI 초안 작성·다듬기는 접근 코드를 입력한 선생님만 사용할 수 있습니다.';
  } else {
    text.textContent = 'AI 초안 작성·다듬기를 바로 사용할 수 있습니다. 접근 코드를 받으셨다면 아래에 입력해 주세요.';
  }
  openModal('settingsModal');
}

function saveSettings() {
  store.set(ACCESS_CODE_KEY, document.getElementById('accessCodeInput').value.trim());
  closeModal('settingsModal');
  renderAiStatus();
  showToast('설정을 저장했습니다.');
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

// 서버가 보내는 NDJSON({"t":…} / {"done":true} / {"error":…})을 읽어 onText로 글자를 넘긴다.
async function streamAI(payload, signal, onText) {
  const res = await fetch(AI_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-access-code': getAccessCode(),
      'x-client-id': getClientId(),
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    let message = data.error || `요청 오류 (${res.status})`;
    if (res.status === 404 || res.status === 405) message = 'AI 서버가 아직 연결되지 않았습니다. 운영자에게 문의해 주세요.';
    const err = new Error(message);
    err.status = res.status;
    err.retryable = res.status === 429 || res.status >= 500;
    throw err;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  const handleLine = (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.t) onText(msg.t);
    else if (msg.error) {
      const err = new Error(msg.error);
      err.retryable = Boolean(msg.retryable);
      throw err;
    } else if (msg.done) finished = true;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      handleLine(line);
    }
  }
  handleLine(buffer);
  if (!finished) {
    const err = new Error('AI 응답이 중간에 끊겼습니다. 다시 시도해 주세요.');
    err.retryable = true;
    throw err;
  }
}

// AI가 만든 문구와 복사하는 문구는 줄바꿈 없이 한 문단으로 만든다.
// (기재요령상 문단 단위 줄바꿈은 허용되므로 점검기에서는 오류로 잡지 않는다.)
function oneParagraph(text) {
  return String(text).replace(/[ \t]*\r?\n\s*/g, ' ').replace(/ {2,}/g, ' ').trim();
}

function cleanAiText(text) {
  return oneParagraph(text).replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '').trim();
}

// 편집기 4곳(세특·창체·행특·점검기)의 공통 정보
const EDITORS = {
  seteuk: { textarea: 'seteukOutput', limit: () => 1500, refresh: () => handleLiveEditorChange('seteuk', 1500), category: () => '교과 세특' },
  changche: { textarea: 'changcheOutput', limit: () => getChangcheLimit(), refresh: () => handleLiveEditorChange('changche', getChangcheLimit()), category: () => currentChangcheSub },
  haengteuk: { textarea: 'haengteukOutput', limit: () => 900, refresh: () => handleLiveEditorChange('haengteuk', 900), category: () => '행동특성 및 종합의견' },
  jujae: { textarea: 'jujaeOutput', limit: () => 3000, refresh: () => handleLiveEditorChange('jujae', 3000), category: () => '자유학기 주제선택' },
  checker: {
    textarea: 'checkerInput',
    limit: () => getCheckerLimit(),
    refresh: () => runStandaloneChecker(),
    category: () => document.getElementById('checkerLimitSelect').value,
  },
};

// 점검기 탭: 선택한 영역(값)과 그 영역의 바이트 제한(data-limit)
function getCheckerLimit() {
  const sel = document.getElementById('checkerLimitSelect');
  return parseInt(sel.selectedOptions[0].dataset.limit, 10);
}

function setBusyUi(key, busy, statusText) {
  document.querySelectorAll('.ai-btn').forEach(b => { b.disabled = busy; });
  const strip = document.getElementById(`${key}Status`);
  if (strip) {
    strip.classList.toggle('hidden', !busy);
    if (statusText) strip.querySelector('[data-status-text]').textContent = statusText;
  }
  if (!busy) document.getElementById(`${key}Loader`).classList.add('hidden');
}

function cancelAI() {
  if (aiBusy) aiBusy.controller.abort();
}

// AI 작업 실행: 글자가 오는 대로 편집기에 흘려 넣고 혼잡 시 자동 재시도한다.
async function runAI(key, payload, { successMessage, onDone } = {}) {
  if (aiBusy) {
    showToast('다른 AI 작업이 진행 중입니다. 끝난 뒤 다시 눌러 주세요.', 'error');
    return;
  }
  if (aiState.status === 'offline') {
    showToast('AI 서버가 아직 연결되지 않았습니다. 금지어 점검과 북마크는 사용할 수 있습니다.', 'error');
    return;
  }
  if (aiState.codeRequired && !getAccessCode()) {
    showToast('AI를 쓰려면 접근 코드를 먼저 입력해 주세요.', 'error');
    openSettingsModal();
    return;
  }

  const editor = EDITORS[key];
  const textarea = document.getElementById(editor.textarea);
  const loader = document.getElementById(`${key}Loader`);
  const previous = textarea.value;
  const controller = new AbortController();
  aiBusy = { controller, key };
  setBusyUi(key, true, 'AI가 작성하고 있습니다…');
  loader.classList.remove('hidden');
  textarea.readOnly = true;

  let text = '';
  let lastRefresh = 0;
  const MAX_ATTEMPTS = 3;
  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      text = '';
      try {
        await streamAI(payload, controller.signal, (chunk) => {
          if (!text) loader.classList.add('hidden');
          text += chunk;
          textarea.value = text;
          textarea.scrollTop = textarea.scrollHeight;
          const now = Date.now();
          if (now - lastRefresh > 250) {
            lastRefresh = now;
            editor.refresh();
          }
        });
        break;
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        if (err.retryable && !text && attempt < MAX_ATTEMPTS) {
          setBusyUi(key, true, `이용자가 많아 잠시 기다리는 중… (재시도 ${attempt}/${MAX_ATTEMPTS - 1})`);
          await sleep(1500 * attempt + Math.random() * 2000, controller.signal);
          setBusyUi(key, true, 'AI가 작성하고 있습니다…');
          continue;
        }
        throw err;
      }
    }

    text = cleanAiText(text);
    if (!text) throw new Error('AI 응답이 비어 있습니다. 다시 시도해 주세요.');
    if (onDone) onDone(text);
    else textarea.value = text;
    editor.refresh();
    if (payload.action !== 'draft') showAiDiff(key, previous, textarea.value);
    else clearAiDiff(key);

    const { matches } = analyzeText(textarea.value, editor.category());
    const over = calculateNeisBytes(textarea.value) > editor.limit();
    if (over) showToast('완료했지만 바이트 제한을 넘습니다. ‘✂️ 바이트 맞춰 줄이기’를 눌러 보세요.', 'error');
    else if (matches.length > 0) showToast(`완료! 주의 표현 ${matches.length}건이 남아 있으니 아래 점검 결과를 확인해 주세요.`);
    else showToast(successMessage || 'AI 작업이 완료되었습니다! 반드시 관찰 사실에 맞게 다듬어 주세요.');
  } catch (err) {
    textarea.value = previous;
    editor.refresh();
    if (err.name === 'AbortError') {
      showToast('AI 작업을 중지했습니다.');
    } else if (err.status === 401) {
      showToast('접근 코드가 올바르지 않습니다. 다시 입력해 주세요.', 'error');
      openSettingsModal();
    } else {
      showToast(err.message || 'AI 작업 중 오류가 발생했습니다.', 'error');
    }
  } finally {
    textarea.readOnly = false;
    aiBusy = null;
    setBusyUi(key, false);
  }
}

// 편집기 아래 버튼 줄(복사·다듬기·줄이기·저장·수정 요청)을 그린다.
function renderEditorActions() {
  const theme = { seteuk: 'bg-skyPouch', changche: 'bg-sunPouch', haengteuk: 'bg-pinkPouch', checker: 'bg-mintPouch', jujae: 'bg-mintPouch' };
  document.querySelectorAll('[data-editor-actions]').forEach(wrap => {
    const key = wrap.dataset.editorActions;
    const ta = EDITORS[key].textarea;
    const isChecker = key === 'checker';
    wrap.className = 'space-y-2.5';
    wrap.innerHTML = `
      <div id="${key}Status" class="hidden flex items-center justify-between gap-2 px-3 py-2 rounded-xl border-2 border-ink bg-butterPouch">
        <span class="flex items-center gap-2 text-sm font-bold">
          <span class="inline-block w-3.5 h-3.5 border-2 border-ink border-t-transparent rounded-full animate-spin"></span>
          <span data-status-text>AI가 작성하고 있습니다…</span>
        </span>
        <button type="button" onclick="cancelAI()" class="pouch-btn bg-white px-3 py-1 rounded-lg font-display text-xs">■ 중지</button>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" onclick="aiPolishEditor('${key}')" class="ai-btn pouch-btn bg-mintPouch hover:bg-[#bdd8a6] px-4 py-2 rounded-xl font-display text-sm ${isChecker ? 'flex-1' : ''}">
          🪄 ${isChecker ? 'AI로 오류 한 번에 안전하게 교정하기' : 'AI 안전 다듬기 (금지어 교정)'}
        </button>
        <button type="button" onclick="aiFitEditor('${key}')" class="ai-btn pouch-btn bg-white hover:bg-cream px-4 py-2 rounded-xl font-display text-sm">
          ✂️ 바이트 맞춰 줄이기
        </button>
        <button type="button" onclick="aiSpellCheck('${key}')" class="ai-btn pouch-btn bg-white hover:bg-cream px-4 py-2 rounded-xl font-display text-sm">
          🔤 맞춤법 검사
        </button>
        <button type="button" onclick="openNaraSpeller('${ta}')" class="pouch-btn bg-white hover:bg-cream px-4 py-2 rounded-xl font-display text-sm" title="문구를 복사하고 바른한글 맞춤법 검사기를 새 창으로 엽니다">
          🔎 바른한글에서 확인
        </button>
        <button type="button" onclick="copyEditorText('${ta}')" class="pouch-btn ${theme[key]} px-4 py-2 rounded-xl font-display text-sm">
          📋 원클릭 복사
        </button>
        <button type="button" onclick="openSaveBookmarkModal(EDITORS['${key}'].category(), '${ta}')" class="pouch-btn bg-butterPouch hover:bg-[#f9df7b] px-4 py-2 rounded-xl font-display text-sm">
          ⭐ 북마크 저장
        </button>
        ${isChecker ? `<button type="button" onclick="clearChecker()" class="pouch-btn bg-red-50 hover:bg-red-100 text-red-600 px-3.5 py-2 rounded-xl font-display text-sm">🗑️ 지우기</button>` : ''}
      </div>
      <div class="flex flex-col sm:flex-row gap-2">
        <input id="${key}Instruction" type="text" maxlength="500" aria-label="AI 수정 요청"
          placeholder="수정 요청 (예: 발표 장면을 더 구체적으로, 조금 더 담백하게)"
          onkeydown="if(event.key==='Enter'){event.preventDefault();aiRefineEditor('${key}');}"
          class="flex-1 px-3 py-2 rounded-xl border-2 border-ink bg-cream focus:outline-none focus:bg-white text-sm" />
        <button type="button" onclick="aiRefineEditor('${key}')" class="ai-btn pouch-btn bg-white hover:bg-butterPouch px-4 py-2 rounded-xl font-display text-sm shrink-0">
          ✏️ 요청대로 고치기
        </button>
      </div>
      <div id="${key}Diff" class="hidden rounded-2xl border-2 border-ink bg-white p-3.5 space-y-2.5"></div>
      <div id="${key}Spell" class="hidden rounded-2xl border-2 border-ink bg-white p-3.5 space-y-2.5"></div>
    `;
  });
}

// AI가 고친 내용을 고치기 전과 비교해 보여 준다. (낱말 단위 비교)
const aiDiffPrevious = {};

function diffWords(before, after) {
  const a = before.split(/\s+/).filter(Boolean);
  const b = after.split(/\s+/).filter(Boolean);
  const n = a.length, m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ t: 'same', w: a[i] }); i++; j++; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) ops.push({ t: 'del', w: a[i++] });
    else ops.push({ t: 'add', w: b[j++] });
  }
  while (i < n) ops.push({ t: 'del', w: a[i++] });
  while (j < m) ops.push({ t: 'add', w: b[j++] });
  return ops;
}

function clearAiDiff(key) {
  const box = document.getElementById(`${key}Diff`);
  if (!box) return;
  box.classList.add('hidden');
  box.innerHTML = '';
  delete aiDiffPrevious[key];
}

function showAiDiff(key, before, after) {
  const box = document.getElementById(`${key}Diff`);
  if (!box) return;
  before = before.trim();
  after = after.trim();
  if (!before || before === after) {
    box.classList.remove('hidden');
    box.innerHTML = '<p class="text-sm font-bold text-emerald-800">✅ AI가 고칠 곳을 찾지 못해 문구를 그대로 두었습니다.</p>';
    return;
  }
  aiDiffPrevious[key] = before;
  const ops = diffWords(before, after);

  // 바뀐 곳을 '고치기 전 → 고친 뒤' 묶음으로 모은다.
  const changes = [];
  let cur = null;
  for (const op of ops) {
    if (op.t === 'same') { cur = null; continue; }
    if (!cur) { cur = { del: [], add: [] }; changes.push(cur); }
    cur[op.t].push(op.w);
  }
  const changeRows = changes.map(c => {
    const from = c.del.join(' '), to = c.add.join(' ');
    if (from && to) return `<li><span class="bg-red-100 text-red-700 line-through px-1 rounded">${escapeHtml(from)}</span> → <span class="bg-emerald-100 text-emerald-800 font-bold px-1 rounded">${escapeHtml(to)}</span></li>`;
    if (from) return `<li><span class="bg-red-100 text-red-700 line-through px-1 rounded">${escapeHtml(from)}</span> → <span class="text-neutral-500">삭제</span></li>`;
    return `<li><span class="text-neutral-500">추가</span> → <span class="bg-emerald-100 text-emerald-800 font-bold px-1 rounded">${escapeHtml(to)}</span></li>`;
  }).join('');

  const beforeHtml = ops.filter(o => o.t !== 'add').map(o => o.t === 'del'
    ? `<span class="bg-red-100 text-red-700 line-through rounded px-0.5">${escapeHtml(o.w)}</span>` : escapeHtml(o.w)).join(' ');
  const afterHtml = ops.filter(o => o.t !== 'del').map(o => o.t === 'add'
    ? `<span class="bg-emerald-100 text-emerald-800 font-bold rounded px-0.5">${escapeHtml(o.w)}</span>` : escapeHtml(o.w)).join(' ');

  // 고치기 전 문구에서 점검기가 잡았던 항목과 수정 제안도 함께 보여 준다.
  const { grouped } = analyzeText(before, EDITORS[key].category());
  const ruleRows = Object.values(grouped).map(({ rule, words }) =>
    `<li><strong>${rule.category}</strong> ${Array.from(words).map(w => `<span class="bg-red-100 text-red-700 px-1 rounded">${escapeHtml(w)}</span>`).join(' ')}<br/><span class="text-emerald-800">💡 ${rule.suggestion}</span></li>`
  ).join('');

  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="font-display text-base">🪄 AI가 고친 내용 (${changes.length}곳)</div>
      <button type="button" onclick="undoAiDiff('${key}')" class="pouch-btn bg-white hover:bg-cream px-3 py-1 rounded-xl font-display text-xs">↩️ 고치기 전으로 되돌리기</button>
    </div>
    <ul class="text-xs sm:text-sm space-y-1.5 list-disc pl-5 max-h-[220px] overflow-y-auto">${changeRows}</ul>
    ${ruleRows ? `<details class="rounded-xl border-2 border-orange-400 bg-orange-50 p-2.5" open>
      <summary class="cursor-pointer font-display text-sm">고치기 전 문구에서 점검기가 잡은 항목과 수정 제안</summary>
      <ul class="mt-2 text-xs space-y-1.5 list-disc pl-5">${ruleRows}</ul>
    </details>` : ''}
    <details class="rounded-xl border-2 border-ink bg-cream p-2.5">
      <summary class="cursor-pointer font-display text-sm">고치기 전과 고친 뒤 전체 비교</summary>
      <div class="mt-2 space-y-2 text-xs sm:text-sm leading-relaxed">
        <div><div class="font-bold text-red-700 mb-0.5">고치기 전</div><div class="break-words">${beforeHtml}</div></div>
        <div><div class="font-bold text-emerald-800 mb-0.5">고친 뒤</div><div class="break-words">${afterHtml}</div></div>
      </div>
    </details>
    <p class="text-xs text-neutral-500">AI가 바꾼 곳이 관찰한 사실과 맞는지 꼭 확인해 주세요.</p>
  `;
}

function undoAiDiff(key) {
  if (aiBusy) return showToast('AI 작업이 끝난 뒤 눌러 주세요.', 'error');
  const before = aiDiffPrevious[key];
  if (before === undefined) return;
  document.getElementById(EDITORS[key].textarea).value = before;
  EDITORS[key].refresh();
  clearAiDiff(key);
  showToast('고치기 전 문구로 되돌렸습니다.');
}

// 문구를 복사한 뒤 바른한글(구 부산대 맞춤법 검사기)을 새 창으로 연다. 붙여 넣기는 선생님이 직접 한다.
const NARA_SPELLER_URL = 'https://nara-speller.co.kr/speller/';
function openNaraSpeller(textareaId) {
  const text = document.getElementById(textareaId).value.trim();
  if (!text) return showToast('확인할 문구가 비어 있습니다.', 'error');
  const win = window.open(NARA_SPELLER_URL, '_blank', 'noopener');
  const done = (ok) => showToast(ok
    ? '문구를 복사했습니다. 새 창의 원문 칸에 Ctrl+V로 붙여 넣고 검사하기를 눌러 주세요.'
    : '문구를 자동으로 복사하지 못했습니다. 직접 복사해 붙여 넣어 주세요.', ok ? undefined : 'error');
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => done(true), () => done(false));
  else done(false);
  if (!win) showToast('새 창이 차단되었습니다. 팝업 허용 후 다시 눌러 주세요.', 'error');
}

// ---------- 맞춤법 검사 (틀린 곳 표시 + 교정 목록) ----------
const spellState = {};

async function aiSpellCheck(key) {
  const text = editorText(key);
  if (!text) return showToast('검사할 문구가 비어 있습니다.', 'error');
  if (aiBusy) return showToast('다른 AI 작업이 진행 중입니다. 끝난 뒤 다시 눌러 주세요.', 'error');
  if (aiState.status === 'offline') return showToast('AI 서버가 아직 연결되지 않았습니다.', 'error');
  if (aiState.codeRequired && !getAccessCode()) {
    showToast('AI를 쓰려면 접근 코드를 먼저 입력해 주세요.', 'error');
    return openSettingsModal();
  }
  const controller = new AbortController();
  aiBusy = { controller, key };
  setBusyUi(key, true, '맞춤법을 검사하고 있습니다…');
  try {
    let out = '';
    await streamAI({ action: 'spell', text }, controller.signal, (chunk) => { out += chunk; });
    const items = out.split('\n').map(l => l.split('||').map(p => cleanAiText(p)))
      .filter(p => p.length >= 2 && p[0] && p[1] && p[0] !== p[1] && text.includes(p[0]))
      .map(p => ({ wrong: p[0], right: p[1], help: p[2] || '', done: false }));
    spellState[key] = { items };
    renderSpell(key);
    showToast(items.length ? `맞춤법 오류 후보 ${items.length}건을 찾았습니다.` : '맞춤법 오류를 찾지 못했습니다.');
  } catch (err) {
    if (err.name === 'AbortError') showToast('맞춤법 검사를 중지했습니다.');
    else if (err.status === 401) { showToast('접근 코드가 올바르지 않습니다. 다시 입력해 주세요.', 'error'); openSettingsModal(); }
    else showToast(err.message || '맞춤법 검사 중 오류가 발생했습니다.', 'error');
  } finally {
    aiBusy = null;
    setBusyUi(key, false);
  }
}

function renderSpell(key) {
  const box = document.getElementById(`${key}Spell`);
  const st = spellState[key];
  if (!box) return;
  if (!st) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.classList.remove('hidden');
  const text = document.getElementById(EDITORS[key].textarea).value;
  if (!st.items.length) {
    box.innerHTML = `<div class="flex items-center justify-between gap-2"><p class="text-sm font-bold text-emerald-800">✅ 맞춤법과 띄어쓰기 오류를 찾지 못했습니다.</p><button type="button" onclick="closeSpell('${key}')" class="pouch-btn bg-white px-3 py-1 rounded-xl font-display text-xs">닫기</button></div>`;
    return;
  }
  // 원문에 틀린 곳을 번호와 함께 표시한다.
  const marks = [];
  st.items.forEach((it, i) => {
    if (it.done) return;
    const at = text.indexOf(it.wrong);
    if (at >= 0 && !marks.some(m => at < m.end && at + it.wrong.length > m.start)) marks.push({ start: at, end: at + it.wrong.length, i });
  });
  marks.sort((a, b) => a.start - b.start);
  let html = '', pos = 0;
  marks.forEach(m => {
    html += escapeHtml(text.slice(pos, m.start));
    html += `<span class="bg-red-100 text-red-700 font-bold underline decoration-wavy decoration-red-500 rounded px-0.5">${escapeHtml(text.slice(m.start, m.end))}<sup class="ml-0.5 text-[10px]">${m.i + 1}</sup></span>`;
    pos = m.end;
  });
  html += escapeHtml(text.slice(pos));
  const left = st.items.filter(it => !it.done).length;
  box.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="font-display text-base">🔤 맞춤법 검사 결과 <span class="font-sans text-xs text-neutral-500">남은 교정 ${left}건</span></div>
      <span class="flex gap-1.5">
        ${left ? `<button type="button" onclick="applySpell('${key}', -1)" class="pouch-btn bg-mintPouch px-3 py-1 rounded-xl font-display text-xs">모두 적용</button>` : ''}
        <button type="button" onclick="closeSpell('${key}')" class="pouch-btn bg-white px-3 py-1 rounded-xl font-display text-xs">닫기</button>
      </span>
    </div>
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
      <div class="rounded-xl border-2 border-ink bg-cream p-3">
        <div class="font-display text-sm mb-1.5">원문</div>
        <div class="text-sm leading-relaxed break-words whitespace-pre-wrap">${html}</div>
      </div>
      <div class="space-y-2 max-h-[22rem] overflow-y-auto pr-1">
        ${st.items.map((it, i) => `
          <div class="rounded-xl border-2 border-ink ${it.done ? 'bg-emerald-50 opacity-70' : 'bg-white'} p-2.5 text-xs sm:text-sm">
            <div class="grid grid-cols-[4.5rem_1fr] gap-y-1 items-start">
              <span class="font-display text-red-700">${i + 1}. 입력 내용</span><span class="text-red-700 font-bold break-words">${escapeHtml(it.wrong)}</span>
              <span class="font-display text-emerald-800">대치어</span><span class="break-words">${it.done
                ? `<span class="text-emerald-800 font-bold">${escapeHtml(it.right)} ✓ 적용됨</span>`
                : `<button type="button" onclick="applySpell('${key}', ${i})" class="text-left px-2 py-0.5 rounded-lg border-2 border-ink bg-mintPouch font-bold hover:bg-emerald-300">${escapeHtml(it.right)}</button> <span class="text-neutral-500">누르면 바뀝니다</span>`}</span>
              ${it.help ? `<span class="font-display">도움말</span><span class="text-neutral-700 break-words">${escapeHtml(it.help)}</span>` : ''}
            </div>
          </div>`).join('')}
      </div>
    </div>
    <p class="text-xs text-neutral-500">AI가 찾은 후보입니다. 대치어가 맞는지 확인하고 적용해 주세요. 정식 맞춤법 검사기와 결과가 다를 수 있습니다.</p>`;
}

function applySpell(key, idx) {
  if (aiBusy) return showToast('AI 작업이 끝난 뒤 눌러 주세요.', 'error');
  const st = spellState[key];
  const ta = document.getElementById(EDITORS[key].textarea);
  let n = 0;
  st.items.forEach((it, i) => {
    if (it.done || (idx >= 0 && i !== idx)) return;
    if (ta.value.includes(it.wrong)) { ta.value = ta.value.replace(it.wrong, () => it.right); n++; }
    it.done = true;
  });
  EDITORS[key].refresh();
  renderSpell(key);
  showToast(n ? `${n}곳을 고쳤습니다.` : '원문이 바뀌어 고칠 곳을 찾지 못했습니다.');
}

function closeSpell(key) {
  delete spellState[key];
  renderSpell(key);
}

function editorText(key) {
  return document.getElementById(EDITORS[key].textarea).value.trim();
}

// 점검기가 잡은 항목을 AI에 함께 보내 빠짐없이 고치게 한다.
function polishIssues(key, text) {
  const { grouped } = analyzeText(text, EDITORS[key].category());
  return Object.values(grouped).map(({ rule, words }) => ({
    category: rule.category,
    words: Array.from(words).map(w => `'${w}'`).join(', '),
    suggestion: rule.suggestion,
  }));
}

async function aiPolishEditor(key) {
  const original = editorText(key);
  if (!original) return showToast('다듬을 문구가 비어 있습니다.', 'error');
  const payload = (text) => ({ action: 'polish', text, maxBytes: EDITORS[key].limit(), issues: polishIssues(key, text) });
  await runAI(key, payload(original), { successMessage: 'AI 안전 다듬기가 완료되었습니다!' });
  // 고친 뒤에도 점검기에 걸리는 표현이 남으면 남은 항목만 짚어 한 번 더 고친다.
  let lastTried = original;
  for (let pass = 0; pass < 2; pass++) {
    const now = editorText(key);
    if (!now || now === original || aiBusy) break;
    if (!polishIssues(key, now).length || now === lastTried) break;
    lastTried = now;
    await runAI(key, payload(now), { successMessage: 'AI 안전 다듬기가 완료되었습니다!' });
  }
  const final = editorText(key);
  if (final && final !== original) showAiDiff(key, original, final);
}

function aiFitEditor(key) {
  const text = editorText(key);
  if (!text) return showToast('줄일 문구가 비어 있습니다.', 'error');
  const limit = EDITORS[key].limit();
  if (calculateNeisBytes(text) <= limit) return showToast('이미 바이트 제한 안에 있습니다.');
  runAI(key, { action: 'fit', text, maxBytes: limit }, { successMessage: '바이트 제한에 맞게 줄였습니다!' });
}

function aiRefineEditor(key) {
  const text = editorText(key);
  const input = document.getElementById(`${key}Instruction`);
  const instruction = input.value.trim();
  if (!text) return showToast('먼저 초안을 만들거나 문구를 입력해 주세요.', 'error');
  if (!instruction) {
    input.focus();
    return showToast('어떻게 고칠지 수정 요청을 적어 주세요.', 'error');
  }
  runAI(key, { action: 'refine', text, instruction, maxBytes: EDITORS[key].limit() }, { successMessage: '수정 요청을 반영했습니다!' });
}

// 분량 선택 (간결·보통·가득)
const LENGTH_OPTIONS = [
  { id: 'short', label: '간결', ratio: 0.45 },
  { id: 'normal', label: '보통', ratio: 0.65 },
  { id: 'full', label: '가득', ratio: 0.88 },
];
const lengthChoice = { seteuk: 'normal', changche: 'normal', haengteuk: 'normal', jujae: 'short' };

function renderLengthPickers() {
  document.querySelectorAll('[data-length-picker]').forEach(wrap => {
    const key = wrap.dataset.lengthPicker;
    const limit = EDITORS[key].limit();
    wrap.className = 'flex items-center justify-between gap-2 bg-cream p-2.5 rounded-xl border-2 border-ink';
    wrap.innerHTML = `
      <span class="font-display text-sm pl-1">분량</span>
      <div class="flex gap-1.5">
        ${LENGTH_OPTIONS.map(o => {
          const chars = Math.round((limit / 3) * o.ratio / 10) * 10;
          const active = lengthChoice[key] === o.id;
          return `<button type="button" onclick="setLength('${key}','${o.id}')" aria-pressed="${active}" class="px-2.5 py-1 rounded-lg border-2 border-ink font-display text-xs ${active ? 'bg-butterPouch' : 'bg-white'}">${o.label} <span class="font-sans">약 ${chars}자</span></button>`;
        }).join('')}
      </div>
    `;
  });
}

function setLength(key, id) {
  lengthChoice[key] = id;
  renderLengthPickers();
}

// =========================================================================
// 2. 금지어·오류 실시간 점검 엔진 (규칙은 rules.js 의 CHECK_RULES)
// =========================================================================
// area: 영역 이름(rules.js 의 AREA 값). 영역 전용 규칙(rule.areas)은 해당 영역에서만 검사한다.
const SEVERITY_ORDER = { critical: 0, warn: 1, recommend: 2 };
function markClass(sev) { return sev === 'critical' ? 'err-mark-critical' : sev === 'recommend' ? 'err-mark-recommend' : 'err-mark-warn'; }

function analyzeText(text, area) {
  if (!text || !text.trim()) return { matches: [], highlightedHtml: '', grouped: {} };

  const rawMatches = [];
  // 공문에서 정한 기재 문구는 통째로 점검에서 뺀다.
  const allowedSpans = [];
  for (const re of (typeof ALLOWED_PHRASES !== 'undefined' ? ALLOWED_PHRASES : [])) {
    const r = new RegExp(re.source, re.flags);
    let m;
    while ((m = r.exec(text)) !== null) { allowedSpans.push([m.index, m.index + m[0].length]); if (!m[0].length) r.lastIndex++; }
  }
  const inAllowed = (s, e) => allowedSpans.some(([a, b]) => s >= a && e <= b);
  for (const rule of CHECK_RULES) {
    if (rule.areas && !rule.areas.includes(area)) continue;
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
    let m;
    while ((m = regex.exec(text)) !== null) {
      if (m[0].length === 0) {
        regex.lastIndex++;
        continue;
      }
      if (rule.allow && rule.allow.test(m[0])) continue;
      if (inAllowed(m.index, m.index + m[0].length)) continue;
      rawMatches.push({ start: m.index, end: m.index + m[0].length, word: m[0], rule });
    }
  }

  rawMatches.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.rule.severity !== b.rule.severity) return SEVERITY_ORDER[a.rule.severity] - SEVERITY_ORDER[b.rule.severity];
    return (b.end - b.start) - (a.end - a.start);
  });

  const resolved = [];
  let lastEnd = 0;
  for (const item of rawMatches) {
    if (item.start >= lastEnd) {
      resolved.push(item);
      lastEnd = item.end;
    }
  }

  let html = '';
  let cursor = 0;
  const grouped = {};
  for (const item of resolved) {
    if (item.start > cursor) html += escapeHtml(text.slice(cursor, item.start));
    const cls = markClass(item.rule.severity);
    const titleAttr = escapeHtml(`[${item.rule.category}] ${item.rule.reason}`);
    html += `<mark class="${cls}" title="${titleAttr}">${escapeHtml(item.word)}</mark>`;
    cursor = item.end;
    if (!grouped[item.rule.id]) grouped[item.rule.id] = { rule: item.rule, words: new Set() };
    grouped[item.rule.id].words.add(item.word);
  }
  if (cursor < text.length) html += escapeHtml(text.slice(cursor));

  return { matches: resolved, highlightedHtml: html, grouped };
}

function renderCompactCheckPanel(containerId, text, area) {
  const container = document.getElementById(containerId);
  if (!text.trim()) {
    container.innerHTML = `<p class="text-sm text-neutral-500">문구를 입력하거나 생성하면 실시간 금지어·오류 점검 결과가 여기에 표시됩니다.</p>`;
    container.className = 'rounded-2xl border-2 border-ink bg-cream p-4';
    return;
  }

  const { matches, highlightedHtml, grouped } = analyzeText(text, area);
  if (matches.length === 0) {
    container.className = 'rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-4';
    container.innerHTML = `
      <div class="flex items-center gap-2 font-display text-emerald-700 text-base">
        <span>✅</span>
        <span>발견된 금지어 및 주요 실수 표현이 없습니다!</span>
      </div>
      <p class="text-xs text-emerald-800 mt-1">자동 점검은 보조 도구입니다. 최종 입력 전 오탈자·띄어쓰기와 실제 관찰 사실 일치 여부를 한 번 더 확인해 주세요.</p>
    `;
    return;
  }

  container.className = 'rounded-2xl border-2 border-red-500 bg-red-50 p-4 space-y-3';
  const badgesHtml = Object.values(grouped).map(({ rule, words }) => {
    const wordList = Array.from(words).map(w => `"${escapeHtml(w)}"`).join(', ');
    return `
      <div class="bg-white border-2 border-red-300 rounded-xl p-2.5 text-xs">
        <div class="flex flex-wrap items-center gap-1.5 mb-1">
          <span class="px-2 py-0.5 rounded-md ${rule.severity === 'critical' ? 'bg-red-600 text-white' : rule.severity === 'recommend' ? 'bg-sky-600 text-white' : 'bg-orange-500 text-white'} font-bold">${rule.category}</span>
          <span class="font-bold text-red-700">${wordList}</span>
        </div>
        <p class="text-neutral-700">${rule.reason}</p>
        <p class="text-emerald-700 font-bold mt-0.5">💡 제안: ${rule.suggestion}</p>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <span class="font-display text-red-700 text-base">🚨 주의·금지 표현 ${matches.length}건 발견! (놓치지 마세요)</span>
    </div>
    <div class="bg-white border-2 border-red-300 rounded-xl p-3 text-sm leading-loose whitespace-pre-wrap break-words">${highlightedHtml}</div>
    <div class="space-y-2">${badgesHtml}</div>
  `;
}

function handleLiveEditorChange(prefix, maxBytes) {
  const text = document.getElementById(`${prefix}Output`).value;
  const bytes = calculateNeisBytes(text);
  const labelEl = document.getElementById(`${prefix}ByteLabel`);
  const barEl = document.getElementById(`${prefix}ByteBar`);

  labelEl.textContent = `${bytes.toLocaleString()} / ${maxBytes.toLocaleString()} Byte`;
  barEl.style.width = `${Math.min(100, Math.round((bytes / maxBytes) * 100))}%`;

  if (bytes > maxBytes) {
    labelEl.className = 'font-display text-base text-red-600';
    barEl.className = 'h-full bg-red-600 transition-all duration-200';
  } else if (bytes > maxBytes * 0.88) {
    labelEl.className = 'font-display text-base text-orange-600';
    barEl.className = 'h-full bg-orange-400 transition-all duration-200';
  } else {
    labelEl.className = 'font-display text-base text-ink';
    const colorMap = { seteuk: 'bg-sky-500', changche: 'bg-orange-400', haengteuk: 'bg-pink-400', jujae: 'bg-emerald-400' };
    barEl.className = `h-full ${colorMap[prefix]} transition-all duration-200`;
  }

  renderCompactCheckPanel(`${prefix}CheckResult`, text, EDITORS[prefix].category());
}

// =========================================================================
// 3. 탭 전환
// =========================================================================
const TAB_BG_MAP = {
  seteuk: 'bg-skyPouch',
  changche: 'bg-apricotPouch',
  jujae: 'bg-mintPouch',
  officer: 'bg-sunPouch',
  haengteuk: 'bg-pinkPouch',
  checker: 'bg-mintPouch',
  mistakes: 'bg-butterPouch',
  pdfcheck: 'bg-skyPouch',
  reading: 'bg-mustardPouch',
  bookmarks: 'bg-butterPouch',
};

function switchMainTab(tabId) {
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
  document.getElementById(`tab-${tabId}`).classList.remove('hidden');

  document.querySelectorAll('.tab-btn').forEach(b => {
    Object.values(TAB_BG_MAP).forEach(cls => b.classList.remove(cls));
    b.classList.add('bg-white');
    b.setAttribute('aria-selected', String(b.dataset.tab === tabId));
  });
  // 주제선택은 교과 세특 탭 안에서 고르는 화면이라 세특 탭 버튼을 켜 둔다.
  const navId = tabId === 'jujae' ? 'seteuk' : tabId;
  const activeBtn = document.querySelector(`.tab-btn[data-tab="${navId}"]`);
  if (activeBtn) {
    activeBtn.setAttribute('aria-selected', 'true');
    activeBtn.classList.remove('bg-white');
    activeBtn.classList.add(TAB_BG_MAP[navId]);
  }

  if (tabId === 'bookmarks') {
    renderBookmarkFilters();
    renderBookmarks();
  }
  if (tabId === 'checker') runStandaloneChecker();
  if (tabId === 'mistakes') { renderMistakes(); renderSchoolChecklist(); }
  if (tabId === 'pdfcheck' && typeof initPdfDrop === 'function') initPdfDrop();
}

// =========================================================================
// 4. 탭 1: 교과 세특
// =========================================================================
let selectedSeteukKeywords = new Set(['탐구심', '논리적 발표']);
let seteukVersionCount = 1;
let seteukVersions = [];

function chipButton(label, active, onclick, activeBg) {
  return `<button type="button" onclick="${onclick}" aria-pressed="${active}" class="px-3 py-1.5 rounded-xl border-2 border-ink text-xs font-bold transition ${active ? `${activeBg} shadow-[2px_2px_0px_#222]` : 'bg-cream hover:bg-white'}">${label}</button>`;
}

function initSeteukChips() {
  document.getElementById('seteukChips').innerHTML = SETEUK_KEYWORDS
    .map(kw => chipButton(kw, selectedSeteukKeywords.has(kw), `toggleSeteukChip('${kw}')`, 'bg-skyPouch'))
    .join('');
}

function toggleSeteukChip(kw) {
  if (selectedSeteukKeywords.has(kw)) selectedSeteukKeywords.delete(kw);
  else selectedSeteukKeywords.add(kw);
  initSeteukChips();
}

function loadSeteukExample() {
  document.getElementById('seteukSubject').value = '국어';
  document.getElementById('seteukCustomSubject').classList.add('hidden');
  selectedSeteukKeywords = new Set(['논리적 발표', '자료 분석', '협력적 소통']);
  initSeteukChips();
  document.getElementById('seteukMemo').value =
    '주장하는 글쓰기 단원에서 학교 내 분리배출 실태를 직접 조사하고 통계 자료를 인용해 설득력 있는 글을 완성함. 모둠 토의에서 친구들의 반론을 메모하며 경청하고 핵심 논거를 알기 쉽게 정리하여 발표하는 모습이 돋보임.';
  showToast('교과 세특 예시 메모를 불러왔습니다!');
}

function renderSeteukVersionTabs() {
  const wrap = document.getElementById('seteukVersionTabs');
  if (seteukVersions.length <= 1) {
    wrap.classList.add('hidden');
    return;
  }
  wrap.classList.remove('hidden');
  const labels = ['버전 1 (탐구형)', '버전 2 (협업형)', '버전 3 (성장형)'];
  wrap.innerHTML = seteukVersions.map((_, idx) => `
    <button type="button" onclick="selectSeteukVersion(${idx})" class="seteuk-vtab px-2.5 py-1 rounded-lg border-2 border-ink font-display text-xs ${idx === 0 ? 'bg-skyPouch' : 'bg-white'}">
      ${labels[idx] || `버전 ${idx + 1}`}
    </button>
  `).join('');
}

function selectSeteukVersion(idx) {
  if (aiBusy) return;
  document.getElementById('seteukOutput').value = seteukVersions[idx];
  document.querySelectorAll('.seteuk-vtab').forEach((b, i) => {
    b.classList.toggle('bg-skyPouch', i === idx);
    b.classList.toggle('bg-white', i !== idx);
  });
  handleLiveEditorChange('seteuk', 1500);
}

// =========================================================================
// 5. 탭 2: 창체 특기사항
// =========================================================================
let currentChangcheSub = '자율·자치활동';
let selectedChangcheChips = new Set();

// 활동 진행 방식: 실제로 한 방식만 AI가 서술하도록 서버에 함께 보낸다. (값은 functions/api/ai.js 의 MODES 와 같아야 함)
const CHANGCHE_MODES = ['강연 청취', '영상 시청', '활동지 작성', '토의·토론', '발표', '체험·실습', '캠페인·행사 참여'];
const LECTURE_MODES = ['강연 청취', '영상 시청', '활동지 작성'];
// 자율·자치와 진로는 강연·영상 시청 후 활동지 작성이 대부분이라 기본으로 선택해 둔다.
const changcheModesBySub = {
  '자율·자치활동': new Set(LECTURE_MODES),
  '동아리활동': new Set(),
  '진로활동': new Set(LECTURE_MODES),
};

function renderChangcheModeChips() {
  const selected = changcheModesBySub[currentChangcheSub];
  document.getElementById('changcheModeChips').innerHTML = CHANGCHE_MODES
    .map(m => chipButton(m, selected.has(m), `toggleChangcheMode('${m}')`, 'bg-mintPouch'))
    .join('');
}

function toggleChangcheMode(mode) {
  const selected = changcheModesBySub[currentChangcheSub];
  if (selected.has(mode)) selected.delete(mode);
  else selected.add(mode);
  renderChangcheModeChips();
}
// ① 활동 고르기: 자율·자치는 교육별 문구, 동아리는 우리 학교 동아리, 진로는 진로 활동 목록에서 고른다.
let activeJayulBankCat = JAYUL_TEMPLATE_BANK[0].category;
const pickedJayul = new Set();      // 'gi-idx'
let pickedClub = '';                // 동아리 이름
const pickedCareer = new Set();     // 진로 활동 문구
let activeCareerGrade = '1학년';
const pickedAttitudes = new Set();  // 참여 모습

function getChangcheLimit() {
  return CHANGCHE_CONFIG[currentChangcheSub].limit;
}

function renderCcPick() {
  const body = document.getElementById('ccPickBody');
  const help = document.getElementById('ccPickHelp');
  const title = document.getElementById('ccPickTitle');
  const sum = document.getElementById('ccPickedSummary');

  if (currentChangcheSub === '자율·자치활동') {
    title.textContent = '학생이 참여한 교육과 활동 고르기';
    help.innerHTML = '교육 종류를 누르고 학생에게 맞는 문구를 고르세요. 여러 교육에서 여러 개를 골라도 됩니다. <strong class="text-red-700">그 교육이 있던 날 결석한 학생에게는 고르지 마세요.</strong>';
    const gi = Math.max(0, JAYUL_TEMPLATE_BANK.findIndex(g => g.category === activeJayulBankCat));
    body.innerHTML = `
      <div class="flex flex-wrap gap-1.5">${JAYUL_TEMPLATE_BANK.map((g, i) => {
        const active = i === gi;
        const n = g.items.filter((_, idx) => pickedJayul.has(`${i}-${idx}`)).length;
        return `<button type="button" onclick="selectJayulBankCat(${i})" aria-pressed="${active}" class="px-3 py-1.5 rounded-xl border-2 border-ink font-display text-xs transition ${active ? 'bg-sunPouch shadow-[2px_2px_0px_#222]' : 'bg-cream hover:bg-white'}">${escapeHtml(g.category)}${n ? ` <span class="ml-1 px-1.5 rounded-full bg-ink text-white font-sans">${n}</span>` : ''}</button>`;
      }).join('')}</div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">${JAYUL_TEMPLATE_BANK[gi].items.map((item, idx) => {
        const on = pickedJayul.has(`${gi}-${idx}`);
        return `<button type="button" onclick="toggleJayulPick(${gi}, ${idx})" aria-pressed="${on}" class="text-left rounded-2xl border-2 border-ink p-3.5 space-y-1.5 transition ${on ? 'bg-sunPouch shadow-[3px_3px_0px_#222]' : 'bg-cream hover:bg-white'}">
          <span class="inline-block px-2 py-0.5 rounded-lg bg-white border border-ink font-display text-xs">${on ? '✅ 골랐음' : '⬜ 고르기'} · ${escapeHtml(item.tag)}</span>
          <span class="block text-xs sm:text-sm text-neutral-800 leading-relaxed">${escapeHtml(item.text)}</span>
        </button>`;
      }).join('')}</div>`;
    const picked = Array.from(pickedJayul).map(k => { const [g, i] = k.split('-').map(Number); return JAYUL_TEMPLATE_BANK[g].items[i].tag; });
    sum.innerHTML = picked.length
      ? `<strong>고른 활동 ${picked.length}개:</strong> ${picked.map(escapeHtml).join(', ')} <button type="button" onclick="pickedJayul.clear();renderCcPick()" class="ml-1 underline font-bold">모두 지우기</button>`
      : '아직 고른 활동이 없습니다. 위에서 학생이 참여한 교육을 골라 주세요.';
  } else if (currentChangcheSub === '동아리활동') {
    title.textContent = '학생의 동아리 고르기';
    help.textContent = '우리 학교 동아리 목록에서 고르면 그 동아리에서 한 활동이 초안에 반영됩니다.';
    const club = CLUB_LIST.find(c => c.name === pickedClub);
    body.innerHTML = `
      <select id="clubSelect" onchange="pickedClub=this.value;renderCcPick()" aria-label="동아리 선택" class="w-full sm:w-96 px-3 py-2.5 rounded-xl border-2 border-ink bg-white font-bold text-sm">
        <option value="">동아리를 골라 주세요 (${CLUB_LIST.length}개)</option>
        ${CLUB_LIST.map(c => `<option value="${escapeHtml(c.name)}" ${c.name === pickedClub ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(c.grades)})</option>`).join('')}
      </select>`;
    sum.innerHTML = club
      ? `<strong>${escapeHtml(club.name)}에서 한 활동:</strong> ${escapeHtml(club.desc)}<br/><span class="text-neutral-500">동아리 전체가 한 활동입니다. 이 학생이 맡은 역할이나 만든 작품이 있으면 아래 ②의 더 적고 싶은 내용에 적어 주세요.</span>`
      : '아직 고른 동아리가 없습니다.';
  } else {
    title.textContent = '학생이 참여한 진로 활동 고르기';
    help.innerHTML = '학생이 실제로 참여한 활동을 모두 고르세요. <strong class="text-red-700">결석한 날의 활동은 고르지 마세요.</strong>';
    body.innerHTML = `
      <div class="flex flex-wrap gap-1.5">${['1학년', '2학년', '3학년'].map(g => {
        const active = g === activeCareerGrade;
        return `<button type="button" onclick="activeCareerGrade='${g}';renderCcPick()" aria-pressed="${active}" class="px-4 py-1.5 rounded-xl border-2 border-ink font-display text-sm transition ${active ? 'bg-sunPouch shadow-[2px_2px_0px_#222]' : 'bg-cream hover:bg-white'}">${g}</button>`;
      }).join('')}</div>` + (activeCareerGrade !== '1학년' ? tripGuideHtml() : '') + CAREER_GROUPS.filter(g => g.grade === activeCareerGrade || g.grade === '공통').map(g => `
      <div>
        <div class="font-display text-sm mb-1.5">${escapeHtml(g.group)}</div>
        <div class="flex flex-col gap-1.5">${g.items.map(a => {
          const on = pickedCareer.has(a);
          return `<button type="button" onclick="toggleCareerPick(${CAREER_ACTIVITIES.indexOf(a)})" aria-pressed="${on}" class="text-left px-3 py-2 rounded-xl border-2 border-ink text-xs sm:text-sm transition ${on ? 'bg-sunPouch shadow-[2px_2px_0px_#222] font-bold' : 'bg-cream hover:bg-white'}">${on ? '✅' : '⬜'} ${escapeHtml(a)}</button>`;
        }).join('')}</div>
      </div>`).join('');
    sum.innerHTML = pickedCareer.size ? `<strong>고른 활동 ${pickedCareer.size}개</strong> <button type="button" onclick="pickedCareer.clear();renderCcPick()" class="ml-1 underline font-bold">모두 지우기</button><br/><span class="text-neutral-500">다른 학년에서 고른 것도 함께 들어갑니다.</span>` : '아직 고른 활동이 없습니다. 학년을 누르고 학생이 참여한 활동을 골라 주세요.';
  }

  body.insertAdjacentHTML('afterbegin', currentActivityDateBox());
  if (currentChangcheSub === '자율·자치활동' && pickedJayul.size) {
    const cats = [...new Set(Array.from(pickedJayul).map(k => JAYUL_TEMPLATE_BANK[Number(k.split('-')[0])].category))];
    sum.insertAdjacentHTML('beforeend', `<div class="mt-1.5 text-red-800"><strong>📅 출결 확인할 날짜</strong> ${cats.map(c => `${escapeHtml(c)}: ${(ACTIVITY_DATES.jayul[c] || []).map(fmtActivityDate).join(', ')}`).join(' / ')}</div>`);
  }

  document.getElementById('ccAttitudeChips').innerHTML = CHANGCHE_ATTITUDES.map((a, i) =>
    chipButton(a, pickedAttitudes.has(a), `toggleAttitudePick(${i})`, 'bg-sunPouch')).join('');
}

// ---------- 2학년 수련활동과 3학년 테마형 교육활동 기재 안내 ----------
function tripGuideHtml() {
  const g = TRIP_GUIDE;
  return `<details class="rounded-2xl border-2 border-red-500 bg-red-50 p-3 text-xs sm:text-sm">
    <summary class="cursor-pointer font-display text-red-700 text-sm">🏕️ 2학년 수련활동과 3학년 테마형 교육활동 기재 안내 (참여한 학생만)</summary>
    <div class="mt-3 space-y-3">
      <p class="text-red-900">본교 2학년 수련활동과 3학년 테마형 교육활동은 학교교육계획에서 진로활동으로 편성되어 있어 참여한 학생의 <strong>진로활동 특기사항</strong>에 입력할 수 있습니다.</p>
      <div>
        <div class="font-display text-ink mb-1">입력 근거</div>
        <ul class="space-y-1">${g.basis.map(([k, v, p]) => `<li class="rounded-xl bg-white border-2 border-ink px-2.5 py-1.5"><strong>${escapeHtml(k)}</strong> ${escapeHtml(v)} <span class="text-neutral-500">(${p})</span></li>`).join('')}</ul>
      </div>
      <div>
        <div class="font-display text-red-700 mb-1">입력할 때 꼭 지킬 것</div>
        <ul class="space-y-1 text-red-900">${g.rules.map(([k, v]) => `<li>• <strong>${escapeHtml(k)}</strong>: ${escapeHtml(v)}</li>`).join('')}</ul>
      </div>
      <div>
        <div class="font-display text-ink mb-1">예시 문장 <span class="font-sans text-neutral-600">(참고용입니다. 그대로 붙여 넣지 말고 학생의 실제 활동과 모습으로 바꾸어 주세요)</span></div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2">${g.examples.map((e, i) => `
          <div class="rounded-xl bg-white border-2 border-ink p-2.5 flex flex-col justify-between gap-2">
            <div><span class="inline-block px-2 py-0.5 rounded-lg bg-cream border border-ink font-display text-xs">${escapeHtml(e.tag)}</span>
            <p class="mt-1.5 leading-relaxed text-neutral-800">${escapeHtml(e.text)}</p></div>
            <div class="flex flex-wrap gap-1.5">
              <button type="button" onclick="useTripExample(${i}, 'copy')" class="pouch-btn bg-white hover:bg-sunPouch px-2.5 py-1 rounded-xl font-display text-xs">📋 복사</button>
              <button type="button" onclick="useTripExample(${i}, 'memo')" class="pouch-btn bg-sunPouch hover:bg-[#f5cf3d] px-2.5 py-1 rounded-xl font-display text-xs">🧡 진로 메모에 담기</button>
            </div>
          </div>`).join('')}</div>
      </div>
      <div>
        <div class="font-display text-ink mb-1">입력 전 점검</div>
        <ul class="space-y-0.5">${g.checklist.map(c => `<li>☐ ${escapeHtml(c)}</li>`).join('')}</ul>
      </div>
    </div>
  </details>`;
}

function useTripExample(idx, how) {
  const e = TRIP_GUIDE.examples[idx];
  if (!e) return;
  if (how === 'copy') return copyToClipboard(e.text);
  const memo = document.getElementById('changcheMemo');
  memo.value = memo.value.trim() ? `${memo.value.trim()}\n${e.text}` : e.text;
  memo.focus();
  showToast('예시 문장을 메모에 담았습니다. 학생의 실제 모습으로 고쳐 주세요.');
}

// ---------- 활동 실시일 표시 (출결 확인용) ----------
function fmtActivityDate(d) {
  if (Array.isArray(d)) return `${fmtActivityDate(d[0])}~${fmtActivityDate(d[1])}`;
  const [m, day] = d.split('-').map(Number);
  const w = '일월화수목금토'[new Date(2026, m - 1, day).getDay()];
  return `${m}.${day}.(${w})`;
}

function activityDateBox(rows, note) {
  const body = rows.filter(r => r.dates.length).map(r =>
    `<div>${r.label ? `<strong>${escapeHtml(r.label)}</strong> ` : ''}${r.dates.map(d => `<span class="inline-block px-2 py-0.5 m-0.5 rounded-lg bg-white border-2 border-ink font-bold">${fmtActivityDate(d)}</span>`).join('')}</div>`).join('');
  if (!body) return '';
  return `<div class="rounded-2xl border-2 border-red-500 bg-red-50 px-3.5 py-2.5 text-xs sm:text-sm text-red-900">
    <div class="font-display mb-1">📅 2026학년도 실시일 · 이 학생이 이 날 결석이나 지각, 조퇴를 하지 않았는지 확인하세요</div>
    ${body}${note ? `<div class="mt-1 text-red-800">${escapeHtml(note)}</div>` : ''}
    <div class="mt-1 text-neutral-600">학사일정 기준이며 날짜는 확인용입니다. 생기부 문구에는 들어가지 않습니다.</div>
  </div>`;
}

function currentActivityDateBox() {
  if (currentChangcheSub === '자율·자치활동') {
    return activityDateBox([{ label: activeJayulBankCat, dates: ACTIVITY_DATES.jayul[activeJayulBankCat] || [] }], ACTIVITY_DATES.jayulNote[activeJayulBankCat]);
  }
  if (currentChangcheSub === '동아리활동') return activityDateBox([{ label: '동아리활동', dates: ACTIVITY_DATES.club }]);
  return activityDateBox(ACTIVITY_DATES.career[activeCareerGrade] || [], ({
    '1학년': '5.27.~5.29. 진로탐색활동은 창체 진로활동이 아니라 자유학기 진로탐색활동입니다. 이때 한 활동은 자유학기활동상황의 진로탐색활동에 적습니다.',
    '3학년': '3학년 진로체험의 날 등 학사일정에 없는 날짜는 운영 계획서에서 확인해 주세요.',
  })[activeCareerGrade] || '');
}

function selectJayulBankCat(gi) {
  activeJayulBankCat = JAYUL_TEMPLATE_BANK[gi].category;
  renderCcPick();
}

function toggleJayulPick(gi, idx) {
  const k = `${gi}-${idx}`;
  if (pickedJayul.has(k)) pickedJayul.delete(k); else pickedJayul.add(k);
  renderCcPick();
}

function toggleCareerPick(i) {
  const a = CAREER_ACTIVITIES[i];
  if (pickedCareer.has(a)) pickedCareer.delete(a); else pickedCareer.add(a);
  renderCcPick();
}

function toggleAttitudePick(i) {
  const a = CHANGCHE_ATTITUDES[i];
  if (pickedAttitudes.has(a)) pickedAttitudes.delete(a); else pickedAttitudes.add(a);
  renderCcPick();
}

// 고른 내용과 덧붙인 메모를 AI에 보낼 자료로 합친다.
function buildChangcheMemo() {
  const extra = document.getElementById('changcheMemo').value.trim();
  const parts = [];
  if (currentChangcheSub === '자율·자치활동') {
    const texts = Array.from(pickedJayul).sort().map(k => { const [g, i] = k.split('-').map(Number); return JAYUL_TEMPLATE_BANK[g].items[i].text; });
    if (texts.length) parts.push(`[학생이 참여한 활동]\n${texts.join('\n')}`);
  } else if (currentChangcheSub === '동아리활동') {
    const club = CLUB_LIST.find(c => c.name === pickedClub);
    if (club) parts.push(`[동아리 전체가 한 활동]\n${club.desc}`);
  } else if (pickedCareer.size) {
    parts.push(`[학생이 참여한 진로 활동]\n${Array.from(pickedCareer).join('\n')}`);
  }
  const hasActivity = parts.length > 0 || !!extra;
  if (pickedAttitudes.size) parts.push(`[교사가 본 학생의 참여 모습]\n${Array.from(pickedAttitudes).join(', ')}`);
  if (extra) parts.push(`[교사 메모]\n${extra}`);
  return hasActivity ? parts.join('\n\n') : '';
}

// ---------- 주제선택 탭 ----------
const JUJAE_MODES = ['강의 듣기', '영상 시청', '활동지 작성', '실습', '만들기', '모둠 활동', '발표'];
const pickedJujaeModes = new Set(['강의 듣기', '활동지 작성']);
const pickedJujaeAttitudes = new Set();

function renderJujaeChips() {
  document.getElementById('jujaeModeChips').innerHTML = JUJAE_MODES.map((m, i) =>
    chipButton(m, pickedJujaeModes.has(m), `toggleJujaePick('mode',${i})`, 'bg-mintPouch')).join('');
  document.getElementById('jujaeAttitudeChips').innerHTML = CHANGCHE_ATTITUDES.map((a, i) =>
    chipButton(a, pickedJujaeAttitudes.has(a), `toggleJujaePick('attitude',${i})`, 'bg-mintPouch')).join('');
}

function toggleJujaePick(kind, i) {
  const set = kind === 'mode' ? pickedJujaeModes : pickedJujaeAttitudes;
  const v = kind === 'mode' ? JUJAE_MODES[i] : CHANGCHE_ATTITUDES[i];
  if (set.has(v)) set.delete(v); else set.add(v);
  renderJujaeChips();
}

let jujaeVersions = [];

function renderJujaeVersions() {
  const wrap = document.getElementById('jujaeVersions');
  if (!jujaeVersions.length) return;
  wrap.className = 'space-y-2 max-h-[28rem] overflow-y-auto pr-1';
  wrap.innerHTML = jujaeVersions.map((t, i) => {
    const warn = analyzeText(t, '자유학기 주제선택').matches.length;
    return `<div class="rounded-2xl border-2 border-ink bg-cream p-3">
      <div class="flex items-center justify-between gap-2 mb-1.5">
        <span class="font-display text-sm">${i + 1}번 <span class="font-sans text-xs text-neutral-500">${calculateNeisBytes(t)} Byte${warn ? ` · ⚠️ 점검 ${warn}건` : ''}</span></span>
        <span class="flex gap-1.5">
          <button type="button" onclick="useJujaeVersion(${i})" class="pouch-btn bg-mintPouch px-2.5 py-1 rounded-lg font-display text-xs">고치기</button>
          <button type="button" onclick="copyJujaeVersion(${i})" class="pouch-btn bg-white px-2.5 py-1 rounded-lg font-display text-xs">복사</button>
        </span>
      </div>
      <p class="text-sm leading-relaxed">${escapeHtml(t)}</p>
    </div>`;
  }).join('');
}

function useJujaeVersion(i) {
  document.getElementById('jujaeOutput').value = jujaeVersions[i];
  clearAiDiff('jujae');
  handleLiveEditorChange('jujae', 3000);
  showToast(`${i + 1}번 문구를 편집창으로 옮겼습니다.`);
}

function copyJujaeVersion(i) {
  navigator.clipboard.writeText(jujaeVersions[i]).then(
    () => showToast(`${i + 1}번 문구를 복사했습니다.`),
    () => showToast('복사하지 못했습니다. 문구를 직접 선택해 복사해 주세요.', 'error'));
}

function buildJujaeMemo() {
  const name = document.getElementById('jujaeName').value.trim();
  const activity = document.getElementById('jujaeActivity').value.trim();
  const extra = document.getElementById('jujaeMemo').value.trim();
  if (!name || !activity) return '';
  const parts = [];
  if (name) parts.push(`[주제선택 수업 이름]\n${name}`);
  if (activity) parts.push(`[수업에서 반 전체가 한 활동]\n${activity}`);
  if (pickedJujaeModes.size) parts.push(`[수업 진행 방식]\n${Array.from(pickedJujaeModes).join(', ')}`);
  if (pickedJujaeAttitudes.size) parts.push(`[교사가 본 학생의 참여 모습]\n${Array.from(pickedJujaeAttitudes).join(', ')}`);
  if (extra) parts.push(`[교사 메모]\n${extra}`);
  return parts.join('\n\n');
}

function loadJujaeExample() {
  document.getElementById('jujaeName').value = '생활 속 통계 이야기';
  document.getElementById('jujaeActivity').value = '우리 반 친구들의 수면 시간을 조사해 표와 그래프로 나타냄. 신문 기사 속 그래프를 읽고 활동지에 해석을 적음.';
  document.getElementById('jujaeMemo').value = '그래프의 눈금을 스스로 고쳐 다시 그림.';
  pickedJujaeModes.clear(); ['강의 듣기', '활동지 작성', '실습'].forEach(m => pickedJujaeModes.add(m));
  pickedJujaeAttitudes.clear(); CHANGCHE_ATTITUDES.slice(0, 2).forEach(a => pickedJujaeAttitudes.add(a));
  renderJujaeChips();
  showToast('예시를 채웠습니다. ② 버튼을 눌러 보세요!');
}

function switchChangcheSub(sub) {
  currentChangcheSub = sub;
  selectedChangcheChips.clear();

  document.querySelectorAll('.cc-sub-btn').forEach(b => {
    const active = b.dataset.sub === sub;
    b.classList.toggle('bg-sunPouch', active);
    b.classList.toggle('bg-white', !active);
    b.setAttribute('aria-pressed', String(active));
  });

  const cfg = CHANGCHE_CONFIG[sub];
  document.getElementById('ccFormTitle').textContent = `${sub} 정보 입력`;
  document.getElementById('ccSubLimitName').textContent = sub;
  document.getElementById('changcheCautionBox').innerHTML = cfg.cautionHtml;
  document.getElementById('changcheMemo').placeholder = cfg.memoPlaceholder;
  document.getElementById('officerLinkHint').classList.toggle('hidden', sub !== '자율·자치활동');
  renderCcPick();

  renderChangcheChips();
  renderChangcheModeChips();
  renderLengthPickers();
  handleLiveEditorChange('changche', cfg.limit);
}

function renderChangcheChips() {
  document.getElementById('changcheChips').innerHTML = CHANGCHE_CONFIG[currentChangcheSub].chips
    .map(kw => chipButton(kw, selectedChangcheChips.has(kw), `toggleChangcheChip('${kw}')`, 'bg-sunPouch'))
    .join('');
}

function toggleChangcheChip(kw) {
  if (selectedChangcheChips.has(kw)) selectedChangcheChips.delete(kw);
  else selectedChangcheChips.add(kw);
  renderChangcheChips();
}

function renderOfficerPresets() {
  document.getElementById('officerPresets').innerHTML = OFFICER_PRESETS.map((p, i) => p.wide
    ? `<button type="button" onclick="insertOfficerPresetByIndex(${i})" class="sm:col-span-2 pouch-btn bg-sunPouch hover:bg-[#f5cf3d] px-2.5 py-1.5 rounded-xl font-display text-xs text-center">${escapeHtml(p.label)} (${p.term}) 바로 삽입</button>`
    : `<button type="button" onclick="insertOfficerPresetByIndex(${i})" class="pouch-btn bg-white hover:bg-sunPouch px-2.5 py-1.5 rounded-xl font-display text-xs text-left">${escapeHtml(p.label)}<br/><span class="font-sans font-normal text-[11px] ${p.highlight ? 'text-red-600' : 'text-neutral-600'}">(${p.term})</span></button>`
  ).join('');
}

function renderOfficerBank() {
  document.getElementById('officerBankCards').innerHTML = OFFICER_TEMPLATE_BANK.map((item, idx) => `
    <div class="rounded-2xl border-2 border-ink bg-cream p-3.5 flex flex-col justify-between gap-2.5">
      <div class="space-y-1.5">
        <span class="inline-block px-2 py-0.5 rounded-lg bg-white border border-ink font-display text-xs text-ink">${escapeHtml(item.tag)}</span>
        <p class="text-xs sm:text-sm text-neutral-800 leading-relaxed">${escapeHtml(item.text)}</p>
      </div>
      <div class="flex flex-wrap gap-1.5 pt-1">
        <button type="button" onclick="copyToClipboard(OFFICER_TEMPLATE_BANK[${idx}].text)" class="pouch-btn bg-white hover:bg-sunPouch px-2.5 py-1 rounded-xl font-display text-xs">📋 복사</button>
        <button type="button" onclick="sendOfficerTemplateToChangche(${idx})" class="pouch-btn bg-sunPouch hover:bg-[#f5cf3d] px-2.5 py-1 rounded-xl font-display text-xs">🧡 자율 및 자치 메모에 담기</button>
      </div>
    </div>
  `).join('');
}

function renderHelperBank() {
  const box = document.getElementById('helperBankCards');
  if (!box) return;
  const termSel = document.getElementById('helperTerm');
  if (!termSel.options.length) {
    termSel.innerHTML = HELPER_TERMS.map((t, i) => `<option value="${i}">${escapeHtml(t.label)} (${t.term})</option>`).join('');
  }
  const texts = helperTexts(document.getElementById('helperRole').value, Number(termSel.value));
  box.innerHTML = texts.map((text, idx) => `
    <div class="rounded-2xl border-2 border-ink bg-cream p-3.5 flex flex-col justify-between gap-2.5">
      <p class="text-xs sm:text-sm text-neutral-800 leading-relaxed">${escapeHtml(text)}</p>
      <div class="flex flex-wrap gap-1.5 pt-1">
        <button type="button" onclick="useHelperText(${idx}, 'copy')" class="pouch-btn bg-white hover:bg-sunPouch px-2.5 py-1 rounded-xl font-display text-xs">📋 복사</button>
        <button type="button" onclick="useHelperText(${idx}, 'memo')" class="pouch-btn bg-sunPouch hover:bg-[#f5cf3d] px-2.5 py-1 rounded-xl font-display text-xs">🧡 자율 및 자치 메모에 담기</button>
        <button type="button" onclick="useHelperText(${idx}, 'ai')" class="ai-btn pouch-btn bg-apricotPouch hover:bg-[#f9aa75] px-2.5 py-1 rounded-xl font-display text-xs">✨ AI로 고쳐 담기</button>
      </div>
    </div>
  `).join('');
}

// 예시 문구를 이 학생에게 맞게 AI로 고쳐 창체 자율 메모에 담는다. 담임이 본 모습을 적으면 그 내용만 반영한다.
async function aiTailorToMemo(text, obsId, label) {
  if (aiBusy) return showToast('다른 AI 작업이 진행 중입니다. 끝난 뒤 다시 눌러 주세요.', 'error');
  if (aiState.status === 'offline') return showToast('AI 서버가 아직 연결되지 않았습니다.', 'error');
  if (aiState.codeRequired && !getAccessCode()) {
    showToast('AI를 쓰려면 접근 코드를 먼저 입력해 주세요.', 'error');
    return openSettingsModal();
  }
  const obs = (document.getElementById(obsId)?.value || '').trim();
  const instruction = [
    obs ? `담임교사가 이 학생에게서 직접 본 모습: ${obs}. 이 내용을 반영해 이 학생에게 맞는 문장으로 고쳐 주세요. 적힌 것 말고 다른 활동이나 성과는 더하지 않습니다.`
        : '같은 뜻과 사실은 그대로 두고 다른 학생 문구와 겹치지 않도록 표현과 문장 구성을 바꿔 주세요. 새 활동이나 성과는 더하지 않습니다.',
    '괄호 안의 활동 기간은 글자 하나 바꾸지 말고 그대로 둡니다. 결과는 한두 문장으로 쓰고 문장만 답합니다.',
  ].join(' ');
  const controller = new AbortController();
  aiBusy = { controller, key: 'changche' };
  document.querySelectorAll('.ai-btn').forEach(b => { b.disabled = true; });
  showToast(`${label} 문구를 AI가 고치고 있습니다…`);
  try {
    let out = '';
    await streamAI({ action: 'refine', text, instruction, maxBytes: 1500 }, controller.signal, (chunk) => { out += chunk; });
    out = cleanAiText(out);
    if (!out) throw new Error('AI가 문구를 돌려주지 않았습니다. 다시 눌러 주세요.');
    switchMainTab('changche');
    switchChangcheSub('자율·자치활동');
    const memo = document.getElementById('changcheMemo');
    memo.value = memo.value.trim() ? `${memo.value.trim()}\n${out}` : out;
    memo.focus();
    showToast(`AI가 고친 ${label} 문구를 자율 및 자치 메모에 담았습니다. 사실과 맞는지 확인해 주세요.`);
  } catch (err) {
    if (err.name === 'AbortError') showToast('AI 작업을 중지했습니다.');
    else if (err.status === 401) { showToast('접근 코드가 올바르지 않습니다. 다시 입력해 주세요.', 'error'); openSettingsModal(); }
    else showToast(err.message || 'AI 작업 중 오류가 발생했습니다.', 'error');
  } finally {
    aiBusy = null;
    document.querySelectorAll('.ai-btn').forEach(b => { b.disabled = false; });
  }
}

function renderReadingLeaderBank() {
  const box = document.getElementById('readingLeaderCards');
  if (!box) return;
  box.innerHTML = READING_LEADER_BANK.map((text, idx) => `
    <div class="rounded-2xl border-2 border-ink bg-cream p-3.5 flex flex-col justify-between gap-2.5">
      <p class="text-xs sm:text-sm text-neutral-800 leading-relaxed">${escapeHtml(text)}</p>
      <div class="flex flex-wrap gap-1.5 pt-1">
        <button type="button" onclick="useReadingLeaderText(${idx}, 'copy')" class="pouch-btn bg-white hover:bg-sunPouch px-2.5 py-1 rounded-xl font-display text-xs">📋 복사</button>
        <button type="button" onclick="useReadingLeaderText(${idx}, 'memo')" class="pouch-btn bg-sunPouch hover:bg-[#f5cf3d] px-2.5 py-1 rounded-xl font-display text-xs">🧡 자율 및 자치 메모에 담기</button>
        <button type="button" onclick="useReadingLeaderText(${idx}, 'ai')" class="ai-btn pouch-btn bg-apricotPouch hover:bg-[#f9aa75] px-2.5 py-1 rounded-xl font-display text-xs">✨ AI로 고쳐 담기</button>
      </div>
    </div>
  `).join('');
}

function useReadingLeaderText(idx, how) {
  const text = READING_LEADER_BANK[idx];
  if (!text) return;
  if (how === 'copy') return copyToClipboard(text);
  if (how === 'ai') return aiTailorToMemo(text, 'readingLeaderObs', '독서부장');
  switchMainTab('changche');
  switchChangcheSub('자율·자치활동');
  const memo = document.getElementById('changcheMemo');
  memo.value = memo.value.trim() ? `${memo.value.trim()}
${text}` : text;
  memo.focus();
  showToast('독서부장 문구를 자율 및 자치 메모에 담았습니다. 관찰한 내용에 맞게 고쳐 주세요.');
}

function useHelperText(idx, how) {
  const text = helperTexts(document.getElementById('helperRole').value, Number(document.getElementById('helperTerm').value))[idx];
  if (!text) return;
  if (how === 'copy') return copyToClipboard(text);
  if (how === 'ai') return aiTailorToMemo(text, 'helperObs', '도우미');
  switchMainTab('changche');
  switchChangcheSub('자율·자치활동');
  const memo = document.getElementById('changcheMemo');
  memo.value = memo.value.trim() ? `${memo.value.trim()}
${text}` : text;
  memo.focus();
  showToast('도우미 학생용 문구를 자율 및 자치 메모에 담았습니다.');
}

// 학교 점검 리스트: 차수(1·2·3차)마다 항목별 ○/× 표시를 이 브라우저에 저장한다.
let schoolCheckRound = Number(store.get('schoolCheckRound')) || 1;
let schoolCheckOnlyX = false;
function schoolCheckMarks() {
  try { return JSON.parse(store.get(`schoolCheck${schoolCheckRound}`) || '{}'); } catch { return {}; }
}
function setSchoolCheck(key, mark) {
  const marks = schoolCheckMarks();
  if (marks[key] === mark) delete marks[key]; else marks[key] = mark;
  store.set(`schoolCheck${schoolCheckRound}`, JSON.stringify(marks));
  renderSchoolChecklist();
}
function setSchoolCheckRound(n) {
  schoolCheckRound = n;
  store.set('schoolCheckRound', String(n));
  renderSchoolChecklist();
}
function toggleSchoolCheckOnlyX() {
  schoolCheckOnlyX = !schoolCheckOnlyX;
  renderSchoolChecklist();
}
function resetSchoolChecklist() {
  if (!confirm(`${schoolCheckRound}차 점검 표시를 모두 지울까요?`)) return;
  store.set(`schoolCheck${schoolCheckRound}`, '{}');
  renderSchoolChecklist();
}
function renderSchoolChecklist() {
  const box = document.getElementById('schoolChecklist');
  if (!box) return;
  const marks = schoolCheckMarks();
  const total = SCHOOL_CHECKLIST.reduce((n, g) => n + g.items.length, 0);
  const o = Object.values(marks).filter(v => v === 'o').length;
  const x = Object.values(marks).filter(v => v === 'x').length;
  document.getElementById('schoolCheckSummary').textContent = `${schoolCheckRound}차 · ○ ${o} · × ${x} · 남은 항목 ${total - o - x}`;
  const btn = (on, cls) => `pouch-btn px-3 py-1 rounded-xl font-display text-xs ${on ? cls : 'bg-white hover:bg-cream'}`;
  const head = `
    <div class="flex flex-wrap items-center gap-2">
      ${[1, 2, 3].map(n => `<button type="button" onclick="setSchoolCheckRound(${n})" aria-pressed="${n === schoolCheckRound}" class="${btn(n === schoolCheckRound, 'bg-butterPouch')}">${n}차 점검</button>`).join('')}
      <button type="button" onclick="toggleSchoolCheckOnlyX()" aria-pressed="${schoolCheckOnlyX}" class="${btn(schoolCheckOnlyX, 'bg-red-100')}">× 표시만 보기</button>
      <button type="button" onclick="resetSchoolChecklist()" class="${btn(false)} ml-auto">${schoolCheckRound}차 표시 지우기</button>
    </div>`;
  const groups = SCHOOL_CHECKLIST.map((g, gi) => {
    const rows = g.items.map((t, ii) => {
      const key = `${gi}-${ii}`, m = marks[key];
      if (schoolCheckOnlyX && m !== 'x') return '';
      return `
        <li class="flex items-start gap-2 py-1.5 border-t border-dashed border-neutral-300 first:border-t-0">
          <span class="flex-1 text-xs sm:text-sm leading-relaxed ${m === 'o' ? 'text-neutral-400' : 'text-neutral-800'}">${escapeHtml(t)}</span>
          <span class="shrink-0 flex gap-1">
            <button type="button" onclick="setSchoolCheck('${key}', 'o')" aria-pressed="${m === 'o'}" aria-label="확인함" class="w-8 h-8 rounded-lg border-2 border-ink font-bold ${m === 'o' ? 'bg-emerald-200' : 'bg-white hover:bg-cream'}">○</button>
            <button type="button" onclick="setSchoolCheck('${key}', 'x')" aria-pressed="${m === 'x'}" aria-label="수정 필요" class="w-8 h-8 rounded-lg border-2 border-ink font-bold ${m === 'x' ? 'bg-red-200' : 'bg-white hover:bg-cream'}">×</button>
          </span>
        </li>`;
    }).join('');
    if (!rows.trim()) return '';
    const done = g.items.filter((_, ii) => marks[`${gi}-${ii}`]).length;
    return `
      <div class="rounded-2xl border-2 border-ink bg-white p-3">
        <div class="font-display text-sm flex justify-between gap-2"><span>${escapeHtml(g.area)}</span><span class="font-sans text-xs text-neutral-500">${done}/${g.items.length}</span></div>
        <ul class="mt-1">${rows}</ul>
      </div>`;
  }).join('');
  box.innerHTML = head + `<div class="grid grid-cols-1 lg:grid-cols-2 gap-3 mt-3">${groups || '<p class="text-sm text-neutral-500">× 표시한 항목이 없습니다.</p>'}</div>`;
}

// 생기부 점검 탭: 영역을 고르면 자주 틀리는 부분을 틀린 예와 고친 예로 보여 준다.
let mistakeAreaIdx = 0;
function renderMistakes(idx) {
  if (typeof idx === 'number') mistakeAreaIdx = idx;
  const chips = document.getElementById('mistakeAreaChips');
  if (!chips) return;
  chips.innerHTML = MISTAKE_BANK.map((g, i) => `
    <button type="button" onclick="renderMistakes(${i})" aria-pressed="${i === mistakeAreaIdx}"
      class="pouch-btn px-3 py-1.5 rounded-xl font-display text-xs sm:text-sm ${i === mistakeAreaIdx ? 'bg-butterPouch' : 'bg-white hover:bg-cream'}">
      ${g.icon} ${escapeHtml(g.area)} <span class="font-sans font-normal text-[11px] text-neutral-500">${g.items.length}</span>
    </button>`).join('');
  const group = MISTAKE_BANK[mistakeAreaIdx];
  document.getElementById('mistakeCards').innerHTML = group.items.map((m, i) => `
    <div class="pouch-card rounded-3xl bg-white p-4 sm:p-5 space-y-2.5">
      <div class="font-display text-sm sm:text-base"><span class="inline-block w-6 h-6 leading-6 text-center rounded-full bg-ink text-white text-xs mr-1.5">${i + 1}</span>${escapeHtml(m.t)}</div>
      <div class="rounded-xl bg-red-50 border border-red-300 px-3 py-2 text-xs sm:text-sm text-red-900 leading-relaxed"><strong class="text-red-700">✗ 틀린 예</strong><br/>${escapeHtml(m.x)}</div>
      <div class="rounded-xl bg-emerald-50 border border-emerald-300 px-3 py-2 text-xs sm:text-sm text-emerald-900 leading-relaxed"><strong class="text-emerald-700">✓ 고친 예</strong><br/>${escapeHtml(m.o)}</div>
      <p class="text-xs text-neutral-600 leading-relaxed">${escapeHtml(m.n)}</p>
    </div>`).join('');
}

// =========================================================================
// 독서활동 탭: 국립중앙도서관 ISBN 서지정보에서 찾고, 없으면 카카오 책 검색에서 책을 찾아 '도서명(저자)'로 담는다.
// =========================================================================
const BOOK_URL = AI_URL.replace(/api\/ai$/, 'api/book');
let bookResults = [];
let bookQuery = { q: '', by: 'title', page: 1, total: 0, size: 20, source: '' };

// '지은이: 홍길동 ; 옮긴이: 김철수', '헤르만 헤세 지음 ; 전영애 옮김' 같은 표기에서 지은이만 남긴다. 두 명 이상이면 'OOO 외'.
function cleanBookAuthor(raw) {
  const ROLE = /\s*(?:지음|지은이|저자|글\s?[·,]?\s?그림|글|저|著|편저|공저|공편|엮음|편역|편|원작|원저|씀)$/;
  const NOT_AUTHOR = /옮김|옮긴이|역자|번역|그림|그린이|감수|사진|해설|낭독|편집자|역$/;
  const LABEL = /^(?:(?:AI\s*)?(?:지은이|저자|글쓴이|글|원작자?|원저자|엮은이|편저자|저)\s*[:：]\s*)+/;
  // '[저]', '[원작]'처럼 역할에 씌운 괄호는 벗긴다.
  const parts = String(raw || '').replace(/\[\s*(저|지음|글|편|엮음|원작|원저|옮김|역|그림)\s*\]/g, '$1').split(/[;；]/).map(p => p.replace(/\s+번역\s*[:：].*$/, '').replace(/\s+/g, ' ').trim()).filter(p => /[0-9A-Za-z가-힣ぁ-んァ-ヶ一-龥]/.test(p));
  // '저자 : 가;저자 : 나;역자 : 다'처럼 사람마다 '저자'를 붙인 목록은 저자만 모두 모은다.
  const labeled = parts.filter(p => /^(?:AI\s*)?(?:지은이|저자|글쓴이)\s*[:：]/.test(p));
  let part = labeled.length ? labeled.map(p => p.replace(LABEL, '')).join(', ')
    : parts.find(p => /지음|저$|글|著|엮음|편저|원작/.test(p) && !/^(?:옮긴이|그린이|역자|감수)/.test(p))
      || parts.find(p => !NOT_AUTHOR.test(p)) || parts.find(p => !/^(?:옮긴이|역자|번역|그린이|그림|감수|낭독자?|편집자)\s*[:：]/.test(p)) || '';
  part = part.replace(LABEL, '');
  let names = part.split(/\s*(?:,|ㆍ|·|\/|\s&\s)\s*/).filter(Boolean);
  // '신현주 글/ 조혜진 그림'처럼 한 칸에 섞여 있으면 그린이와 옮긴이는 뺀다.
  const authors = names.filter(n => /글\s?[·,]?\s?그림$/.test(n) || !/(?:옮김|그림|감수|사진|해설|\s역)$/.test(n));
  if (authors.length) names = authors;
  names = names.map(n => n.replace(ROLE, '').replace(/\s*외\s*\d*\s*(?:인|명)?$/, '').trim()).filter(Boolean);
  if (!names.length) return '';
  const many = names.length > 1 || /외\s*\d*\s*(?:인|명)?$/.test(part.replace(ROLE, '').trim());
  return many ? `${names[0]} 외` : names[0];
}

// 서점 목록의 제목에는 '(미니미니북)(초판본)' 같은 판 설명이 괄호로 붙는다. 독서활동에는 도서명만 적으므로 떼어 낸다.
// '(상)', '(하)', '(1)', '(2권)'처럼 몇 권째인지 알려 주는 괄호는 남긴다.
function cleanBookTitle(raw) {
  const KEEP = /^[\(\[（]\s*(?:[상중하上中下]|제?\d{1,3}\s?(?:권|부|편|집)?|[IVXⅠ-Ⅹ]{1,4})\s*[\)\]）]$/;
  let t = String(raw || '').replace(/\s+/g, ' ').trim().replace(/^(?:오디오북|전자책)_/, '');
  const out = t.replace(/\s*[\(\[（][^\(\)\[\]（）]*[\)\]）]/g, m => (KEEP.test(m.trim()) ? m.trim() : '')).trim();
  return out || t;
}

// '010', '0195' 같은 총서 번호, 점자책을 나눈 '2-2', 제목에 이미 들어 있는 권수는 붙이지 않는다.
function bookVol(b) {
  const vol = String(b.vol || '').trim();
  return /^0|^\d{3,}$|^\d+-\d+$/.test(vol) || cleanBookTitle(b.title).split(' ').includes(vol) ? '' : vol;
}

function formatBook(b) {
  const title = [cleanBookTitle(b.title), bookVol(b)].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  const author = cleanBookAuthor(b.author);
  return author ? `${title}(${author})` : title;
}

// 같은 책(도서명과 저자가 같은 책)은 하나로 묶고, 국립중앙도서관 결과는 제목이 똑같은 책과 여러 번 나온 책을 앞에 둔다.
const bookNorm = s => String(s || '').toLowerCase().replace(/[^0-9a-z가-힣ぁ-んァ-ヶ一-龥]/g, '');

// books.js 목록에 있는 책인지 본다. 제목이 같거나(부제는 달라도 됨) 저자의 성이 들어 있어야 한다.
function isPopularBook(b) {
  const title = bookNorm(cleanBookTitle(b.title)), author = bookNorm(cleanBookAuthor(b.author));
  if (!author) return false;
  return POPULAR_BOOKS.some(p => {
    const want = bookNorm(p.title);
    const sameTitle = title === want || (want.length >= 2 && cleanBookTitle(b.title).split(/\s*[:：\-–—]\s*|\s+(?=\d+(?:권)?$)/).some((x, i) => i === 0 && bookNorm(x) === want));
    return sameTitle && author.includes(bookNorm(p.author.split(' ').pop()));
  });
}

function groupBooks(items, q, by, source, popular = []) {
  const norm = bookNorm;
  const groups = new Map();
  // 도서관 목록의 첫 100건에 들지 못한 유명한 책은 카카오 검색 결과에서 가져와 채운다.
  const plain = b => norm(cleanBookTitle(b.title)) + '|' + norm(cleanBookAuthor(b.author).replace(/ 외$/, '').split(' ').pop());
  const have = new Set(items.map(plain));
  const missing = popular.filter(p => p.isbn && isPopularBook(p) && !have.has(plain(p)));
  [...items, ...missing].forEach(b => {
    const key = norm(cleanBookTitle(b.title)) + '|' + norm(bookVol(b)) + '|' + norm(cleanBookAuthor(b.author));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  });
  const want = norm(q);
  const list = [...groups.values()].map(g => {
    // 띄어쓰기가 다른 표기가 섞이면 가장 많이 쓰인 표기를 보여 준다.
    const count = {};
    g.forEach(b => { const t = formatBook(b); count[t] = (count[t] || 0) + 1; });
    const best = g.reduce((a, b) => (count[formatBook(b)] > count[formatBook(a)] ? b : a));
    return { ...best, same: g.length, known: isPopularBook(best) };
  });
  // 카카오 검색에서 몇 번째로 나온 책인지. 없으면 맨 뒤로 본다.
  const order = new Map();
  popular.forEach((p, i) => {
    const key = norm(cleanBookTitle(p.title)) + '|' + norm(cleanBookAuthor(p.author).replace(/ 외$/, ''));
    if (!order.has(key)) order.set(key, i);
  });
  list.forEach(b => {
    const t = norm(cleanBookTitle(b.title));
    const k = order.get(t + '|' + norm(cleanBookAuthor(b.author).replace(/ 외$/, '')));
    b.hot = k === undefined ? 999 : k;
    const exact = by !== 'title' || (t === want && !bookVol(b));
    const near = by !== 'title' ? 0 : t === want ? 1 : t.startsWith(want) ? 2 : 3;
    if (by === 'title' && !t.includes(want)) b.known = false; // 검색어가 다른 곳에 들어 있는 책은 앞세우지 않는다.
    b.tier = b.known && exact ? 0 : b.known ? 1 : exact && b.hot < 999 ? 2 : exact ? 3 : (b.hot < 999 ? 4 : 5) + near;
  });
  // 많이 읽는 책 → 제목이 똑같고 많이 찾는 책 → 제목이 똑같은 책 → 나머지
  return source === 'nl'
    ? list.sort((a, b) => a.tier - b.tier || (a.known && b.known ? b.same - a.same : 0) || a.hot - b.hot || b.same - a.same)
    : list.sort((a, b) => Number(b.known) - Number(a.known));
}

// 도서관이 한 번에 주는 목록에 들지 못한 유명한 책도 바로 찾을 수 있게 제목이나 저자가 맞는 책을 단추로 보여 준다.
function popularMatches(q, by) {
  const want = bookNorm(q);
  if (by === 'isbn' || want.length < 2) return [];
  const shown = new Set(bookResults.filter(b => b.known).map(b => bookNorm(cleanBookTitle(b.title))));
  return POPULAR_BOOKS.filter(p => bookNorm(by === 'author' ? p.author : p.title).includes(want) && !shown.has(bookNorm(p.title))).slice(0, 12);
}

function searchPopular(title) {
  document.getElementById('bookBy').value = 'title';
  document.getElementById('bookQuery').value = title;
  searchBooks();
}

async function searchBooks(page = 1) {
  const q = document.getElementById('bookQuery').value.trim();
  const by = document.getElementById('bookBy').value;
  const status = document.getElementById('bookStatus');
  if (q.length < (by === 'title' ? 1 : 2)) return showToast(q ? '검색어를 두 글자 이상 입력해 주세요.' : '검색어를 입력해 주세요.', 'error');
  status.textContent = '책을 찾는 중입니다…';
  // 다음 쪽은 앞에서 찾은 곳에서 이어 찾는다.
  const src = page > 1 && q === bookQuery.q && by === bookQuery.by && bookQuery.source ? `&src=${bookQuery.source}` : '';
  try {
    const res = await fetch(`${BOOK_URL}?by=${encodeURIComponent(by)}&page=${page}&q=${encodeURIComponent(q)}${src}`, {
      headers: { accept: 'application/json', 'x-access-code': getAccessCode() },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `검색 오류 (${res.status})`);
    bookResults = groupBooks(data.items || [], q, by, data.source, data.popular);
    bookQuery = { q, by, page, total: data.total || 0, size: data.size || 20, source: data.source || '' };
    status.textContent = bookResults.length
      ? `모두 ${bookQuery.total.toLocaleString()}건 가운데 ${page}쪽을 보고 있습니다.${{ nl: ' (국립중앙도서관)', kakao: ' (카카오 책 검색)' }[bookQuery.source] || ''}`
      : '찾는 책이 없습니다. 제목을 줄이거나 ISBN으로 다시 찾아보세요. 정기간행물은 나오지 않습니다.';
  } catch (e) {
    bookResults = [];
    status.textContent = e.message || '검색하지 못했습니다.';
  }
  renderBookResults();
}

function renderBookResults() {
  const box = document.getElementById('bookResults');
  const more = bookQuery.page === 1 ? popularMatches(bookQuery.q, bookQuery.by) : [];
  const chips = more.length ? `
    <div class="rounded-2xl border-2 border-ink bg-white p-3 space-y-2">
      <div class="text-xs font-bold">⭐ 많이 읽는 책에서 찾기</div>
      <div class="flex flex-wrap gap-2">${more.map(p => `<button type="button" data-title="${escapeHtml(p.title)}" onclick="searchPopular(this.dataset.title)" class="pouch-btn bg-mustardPouch px-3 py-1 rounded-xl text-xs font-bold">${escapeHtml(p.title)}(${escapeHtml(p.author)})</button>`).join('')}</div>
    </div>` : '';
  box.innerHTML = chips + bookResults.map((b, i) => `
    <div class="rounded-2xl border-2 border-ink bg-cream p-3 flex items-start justify-between gap-3">
      <div class="min-w-0 space-y-0.5">
        <div class="font-bold text-sm sm:text-base break-words">${escapeHtml(formatBook(b))}${b.known ? ' <span class="inline-block align-middle text-[11px] font-bold px-2 py-0.5 rounded-full border border-ink bg-mustardPouch">⭐ 많이 읽는 책</span>' : ''}</div>
        ${cleanBookTitle(b.title) !== b.title ? `<div class="text-[11px] text-neutral-500 break-words">목록의 제목: ${escapeHtml(b.title)}</div>` : ''}
        <div class="text-xs text-neutral-600 break-words">${escapeHtml([b.author, b.publisher, b.date ? b.date.slice(0, 4) : ''].filter(Boolean).join(' | '))}</div>
        <div class="text-[11px] text-neutral-500">ISBN ${escapeHtml(b.isbn || '확인 필요')}${b.same > 1 ? ` · 같은 책의 다른 판 ${b.same - 1}건을 묶었습니다` : ''}</div>
      </div>
      <button type="button" onclick="addBook(${i})" class="pouch-btn bg-mustardPouch hover:bg-sunPouch px-3 py-1.5 rounded-xl font-display text-xs shrink-0">＋ 담기</button>
    </div>`).join('');
  const pager = document.getElementById('bookPager');
  const last = Math.min(20, Math.ceil(bookQuery.total / bookQuery.size));
  pager.innerHTML = bookResults.length && last > 1 ? `
    <button type="button" ${bookQuery.page <= 1 ? 'disabled' : ''} onclick="searchBooks(${bookQuery.page - 1})" class="pouch-btn bg-white px-3 py-1 rounded-xl font-display text-xs disabled:opacity-40">◀ 이전</button>
    <span class="text-xs font-bold">${bookQuery.page} / ${last}</span>
    <button type="button" ${bookQuery.page >= last ? 'disabled' : ''} onclick="searchBooks(${bookQuery.page + 1})" class="pouch-btn bg-white px-3 py-1 rounded-xl font-display text-xs disabled:opacity-40">다음 ▶</button>` : '';
}

function addBook(i) {
  const b = bookResults[i];
  if (!b) return;
  const out = document.getElementById('readingOutput');
  const text = formatBook(b);
  const list = out.value.split(/\s*,\s*(?![^()]*\))/).map(s => s.trim()).filter(Boolean);
  const again = list.includes(text);
  list.push(text);
  out.value = list.join(', ');
  refreshReadingBytes();
  showToast(again
    ? '같은 책을 한 번 더 담았습니다. 다시 읽고 낸 증빙자료가 앞의 것과 다를 때만 입력합니다.'
    : '담았습니다. 도서명과 저자를 한 번 확인해 주세요.');
}

function refreshReadingBytes() {
  const limit = parseInt(document.getElementById('readingLimit').value, 10);
  const text = document.getElementById('readingOutput').value;
  let bytes = 0;
  for (const ch of text) bytes += ch === '\n' ? 1 : (ch.charCodeAt(0) > 127 ? 3 : 1);
  const label = document.getElementById('readingByteLabel');
  label.textContent = `${bytes.toLocaleString()} / ${limit.toLocaleString()} Byte`;
  label.classList.toggle('text-red-600', bytes > limit);
  const warn = [];
  if (/['"‘’“”「」『』]/.test(text)) warn.push('도서명 앞뒤의 따옴표나 낫표는 빼 주세요.');
  if (bytes > limit) warn.push('입력할 수 있는 글자 수를 넘습니다.');
  document.getElementById('readingWarn').textContent = warn.join(' ');
}

function copyReading() {
  const text = document.getElementById('readingOutput').value.trim();
  if (!text) return showToast('먼저 책을 담아 주세요!', 'error');
  copyToClipboard(text);
}

function clearReading() {
  document.getElementById('readingOutput').value = '';
  refreshReadingBytes();
}

function sendOfficerTemplateToChangche(idx) {
  const item = OFFICER_TEMPLATE_BANK[idx];
  if (!item) return;
  switchMainTab('changche');
  switchChangcheSub('자율·자치활동');
  const memo = document.getElementById('changcheMemo');
  memo.value = memo.value.trim() ? `${memo.value.trim()}
${item.text}` : item.text;
  memo.focus();
  showToast('임원 학생용 문구를 자율 및 자치 메모에 담았습니다.');
}

function insertOfficerPresetByIndex(i) {
  const p = OFFICER_PRESETS[i];
  insertOfficerPreset(p.term, p.scope || null);
}

function insertOfficerPreset(termStr, forceScope = null) {
  const scopeSelect = document.getElementById('officerScope');
  if (forceScope) scopeSelect.value = forceScope;
  officerPhrase = `${scopeSelect.value}(${termStr})`;
  const box = document.getElementById('officerResult');
  box.textContent = officerPhrase;
  box.classList.remove('text-neutral-500');
  showToast('임원 문구를 만들었습니다. 복사하거나 자율·자치 메모에 넣으세요.');
}

// 임원 기록 탭에서 만든 문구 (임원인 학생에게만 쓰므로 창체 작성 화면과 분리)
let officerPhrase = '';

function copyOfficerPhrase() {
  if (!officerPhrase) return showToast('먼저 임원 종류와 기간을 골라 주세요!', 'error');
  copyToClipboard(officerPhrase);
}

function sendOfficerToChangche() {
  if (!officerPhrase) return showToast('먼저 임원 종류와 기간을 골라 주세요!', 'error');
  switchMainTab('changche');
  switchChangcheSub('자율·자치활동');
  const memo = document.getElementById('changcheMemo');
  memo.value = `${officerPhrase}으로서 ${memo.value}`.trimEnd() + (memo.value ? '' : ' ');
  memo.focus();
  showToast('자율·자치 메모 맨 앞에 임원 문구를 넣었습니다. 이어서 활동 내용을 적어 주세요.');
}

function insertCustomOfficerTerm() {
  const startVal = document.getElementById('customOfficerStart').value;
  const endVal = document.getElementById('customOfficerEnd').value;
  if (!startVal || !endVal) return showToast('시작일과 종료일을 모두 선택해 주세요!', 'error');
  if (endVal < startVal) return showToast('종료일이 시작일보다 빠릅니다.', 'error');
  const fmt = (d) => d.replace(/-/g, '.') + '.';
  insertOfficerPreset(`${fmt(startVal)}-${fmt(endVal)}`);
}

function insertAtCursor(textarea, text) {
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? textarea.value.length;
  const before = textarea.value.substring(0, start);
  const after = textarea.value.substring(end);
  const spacer = before.length > 0 && !before.endsWith(' ') && !before.endsWith('\n') ? ' ' : '';
  textarea.value = before + spacer + text + (after.startsWith(' ') ? '' : ' ') + after;
  const newPos = start + spacer.length + text.length + 1;
  textarea.focus();
  textarea.setSelectionRange(newPos, newPos);
}

function loadChangcheExample() {
  pickedAttitudes.clear();
  if (currentChangcheSub === '자율·자치활동') {
    pickedJayul.clear();
    ['0-1', '2-1', '3-0'].forEach(k => pickedJayul.add(k));
    ['성실하게 참여함', '활동지를 꼼꼼히 작성함'].forEach(a => pickedAttitudes.add(a));
  } else if (currentChangcheSub === '동아리활동') {
    pickedClub = CLUB_LIST[11].name;
    ['맡은 역할을 끝까지 해냄', '작품이나 결과물을 끝까지 완성함'].forEach(a => pickedAttitudes.add(a));
  } else {
    pickedCareer.clear();
    const ex = CAREER_GROUPS.filter(g => g.grade === activeCareerGrade).flatMap(g => g.items);
    [ex[0], ex[ex.length - 1]].forEach(a => pickedCareer.add(a));
    ['활동지를 꼼꼼히 작성함'].forEach(a => pickedAttitudes.add(a));
  }
  document.getElementById('changcheMemo').value = '';
  renderCcPick();
  showToast('예시로 골라 두었습니다. ② AI 초안 만들기를 눌러 보세요.');
}

// =========================================================================
// 6. 탭 3: 행동특성 및 종합의견
// =========================================================================
let selectedHaengteukTraits = new Set(['따뜻한 배려심', '솔선수범', '원만한 교우관계']);

function renderHaengteukChips() {
  document.getElementById('haengteukChipsContainer').innerHTML = HAENGTEUK_CATEGORIES.map(cat => `
    <div>
      <div class="text-xs font-display text-neutral-700 mb-1">${cat.label}</div>
      <div class="flex flex-wrap gap-1.5">
        ${cat.items.map(item => chipButton(item, selectedHaengteukTraits.has(item), `toggleHaengteukTrait('${item}')`, 'bg-pinkPouch')).join('')}
      </div>
    </div>
  `).join('');
}

function toggleHaengteukTrait(item) {
  if (selectedHaengteukTraits.has(item)) selectedHaengteukTraits.delete(item);
  else selectedHaengteukTraits.add(item);
  renderHaengteukChips();
}

let activeSoftCat = 0;

function renderSoftBank() {
  document.getElementById('softBankCats').innerHTML = HAENGTEUK_SOFT_BANK.map((g, gi) => {
    const active = gi === activeSoftCat;
    return `<button type="button" onclick="activeSoftCat=${gi};renderSoftBank()" aria-pressed="${active}" class="px-3 py-1.5 rounded-xl border-2 border-ink font-display text-xs transition ${active ? 'bg-pinkPouch shadow-[2px_2px_0px_#222]' : 'bg-cream hover:bg-white'}">${escapeHtml(g.category)}</button>`;
  }).join('');
  document.getElementById('softBankCards').innerHTML = HAENGTEUK_SOFT_BANK[activeSoftCat].items.map((text, idx) => `
    <div class="rounded-2xl border-2 border-ink bg-cream p-3.5 flex flex-col justify-between gap-2.5">
      <p class="text-xs sm:text-sm text-neutral-800 leading-relaxed">${escapeHtml(text)}</p>
      <div class="flex flex-wrap gap-1.5">
        <button type="button" onclick="appendSoftTemplate(${idx}, 'memo')" class="pouch-btn bg-pinkPouch hover:bg-[#ebb1bc] px-2.5 py-1 rounded-xl font-display text-xs">➕ 메모에 담기</button>
        <button type="button" onclick="appendSoftTemplate(${idx}, 'output')" class="pouch-btn bg-white hover:bg-mintPouch px-2.5 py-1 rounded-xl font-display text-xs">📝 초안에 그대로 넣기</button>
      </div>
    </div>
  `).join('');
}

function appendSoftTemplate(idx, target) {
  const text = HAENGTEUK_SOFT_BANK[activeSoftCat]?.items[idx];
  if (!text) return;
  if (target === 'memo') {
    const el = document.getElementById('haengteukMemo');
    el.value = el.value.trim() ? `${el.value.trim()} ${text}` : text;
    showToast('메모에 담았습니다. 실제 모습에 맞게 고친 뒤 AI 초안을 만들어 보세요.');
  } else {
    if (aiBusy) return showToast('AI 작업이 끝난 뒤 넣어 주세요.', 'error');
    const el = document.getElementById('haengteukOutput');
    el.value = el.value.trim() ? `${el.value.trim()} ${text}` : text;
    EDITORS.haengteuk.refresh();
    showToast('초안에 넣었습니다. 실제 모습에 맞게 고쳐 주세요.');
  }
  document.getElementById(target === 'memo' ? 'haengteukMemo' : 'haengteukOutput').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function loadHaengteukExample() {
  // 선택한 특성에 맞는 예시를 조합한다. 아무것도 고르지 않았으면 기본 세 가지로 보여 준다.
  if (selectedHaengteukTraits.size === 0) {
    selectedHaengteukTraits = new Set(['따뜻한 배려심', '솔선수범', '꾸준한 발전']);
    renderHaengteukChips();
  }
  const lines = Array.from(selectedHaengteukTraits).map(t => HAENGTEUK_TRAIT_EXAMPLES[t]).filter(Boolean);
  document.getElementById('haengteukMemo').value = lines.join(' ');
  showToast(`선택한 특성 ${lines.length}개에 맞는 예시 메모를 불러왔습니다. 실제 관찰 내용으로 바꿔 쓰세요.`);
}

// =========================================================================
// 7. AI 초안 생성
// =========================================================================
function generateDraft(type) {
  if (type === 'seteuk') {
    const subjSel = document.getElementById('seteukSubject').value;
    const subject = subjSel === '직접입력' ? (document.getElementById('seteukCustomSubject').value.trim() || '교과') : subjSel;
    const memo = document.getElementById('seteukMemo').value.trim();
    if (!memo) return showToast('수업 활동 및 관찰 메모를 먼저 입력해 주세요!', 'error');
    const versions = seteukVersionCount;
    seteukVersions = [];
    renderSeteukVersionTabs();
    return runAI('seteuk', {
      action: 'draft', area: 'seteuk', subject, memo, versions,
      keywords: Array.from(selectedSeteukKeywords), length: lengthChoice.seteuk,
    }, {
      onDone: (text) => {
        const parts = versions === 3 ? text.split(/\s*={2,}\s*버전\s*구분\s*={2,}\s*/).map(cleanAiText).filter(Boolean) : [text];
        seteukVersions = parts.length >= 2 ? parts : [];
        renderSeteukVersionTabs();
        document.getElementById('seteukOutput').value = parts[0];
      },
      successMessage: versions === 3 ? '3가지 버전이 생성되었습니다! 위 버튼으로 비교해 보세요.' : undefined,
    });
  }

  if (type === 'changche') {
    const memo = buildChangcheMemo();
    if (!memo) return showToast('① 에서 학생이 참여한 활동을 먼저 골라 주세요!', 'error');
    return runAI('changche', {
      action: 'draft', area: currentChangcheSub, memo,
      keywords: Array.from(selectedChangcheChips), length: lengthChoice.changche,
      modes: Array.from(changcheModesBySub[currentChangcheSub]),
    });
  }

  if (type === 'jujae') {
    const memo = buildJujaeMemo();
    if (!memo) return showToast('① 에서 수업 이름과 수업에서 한 활동을 먼저 적어 주세요!', 'error');
    return runAI('jujae', { action: 'draft', area: '주제선택', memo, keywords: [], length: 'short', versions: 10 }, {
      onDone: (text) => {
        const parts = text.split(/\s*={2,}\s*버전\s*구분\s*={2,}\s*/).map(cleanAiText).filter(Boolean);
        jujaeVersions = parts;
        renderJujaeVersions();
        document.getElementById('jujaeOutput').value = parts[0] || '';
        handleLiveEditorChange('jujae', 3000);
      },
      successMessage: '서로 다른 문구가 만들어졌습니다! 마음에 드는 문구를 골라 보세요.',
    });
  }

  if (type === 'haengteuk') {
    const memo = document.getElementById('haengteukMemo').value.trim();
    const traits = Array.from(selectedHaengteukTraits);
    if (!memo && traits.length === 0) return showToast('학생 특성이나 관찰 메모를 입력해 주세요!', 'error');
    return runAI('haengteuk', { action: 'draft', area: 'haengteuk', memo, keywords: traits, length: lengthChoice.haengteuk });
  }
}

// =========================================================================
// 8. 탭 4: 금지어·오류 점검기
// =========================================================================
function runStandaloneChecker() {
  const text = document.getElementById('checkerInput').value;
  const limit = getCheckerLimit();
  const area = document.getElementById('checkerLimitSelect').value;
  const bytes = calculateNeisBytes(text);

  const byteLabel = document.getElementById('checkerByteLabel');
  const byteBar = document.getElementById('checkerByteBar');
  byteLabel.textContent = `${bytes.toLocaleString()} / ${limit.toLocaleString()} Byte`;
  byteBar.style.width = `${Math.min(100, Math.round((bytes / limit) * 100))}%`;
  byteBar.className = bytes > limit ? 'h-full bg-red-600 transition-all' : 'h-full bg-emerald-500 transition-all';
  byteLabel.className = bytes > limit ? 'font-display text-base text-red-600' : 'font-display text-base text-ink';

  const previewBox = document.getElementById('checkerPreviewBox');
  const findingsList = document.getElementById('checkerFindingsList');
  const summaryBadge = document.getElementById('checkerSummaryBadge');

  if (!text.trim()) {
    previewBox.innerHTML = `<span class="text-neutral-500">왼쪽에 문구를 입력하면 문제가 되는 표현이 붉은 하이라이트로 표시됩니다.</span>`;
    findingsList.innerHTML = '';
    summaryBadge.textContent = '대기 중';
    summaryBadge.className = 'px-3 py-1 rounded-full border-2 border-ink bg-cream font-display text-xs';
    return;
  }

  const { matches, highlightedHtml, grouped } = analyzeText(text, area);
  previewBox.innerHTML = highlightedHtml;

  if (matches.length === 0) {
    summaryBadge.textContent = '✅ 통과 (오류 0건)';
    summaryBadge.className = 'px-3 py-1 rounded-full border-2 border-emerald-700 bg-emerald-100 text-emerald-800 font-display text-xs';
    findingsList.innerHTML = `
      <div class="rounded-2xl border-2 border-emerald-600 bg-emerald-50 p-4 text-center">
        <div class="text-2xl mb-1">🎉</div>
        <p class="font-display text-emerald-800 text-base">금지어 및 자주 실수하는 표현이 발견되지 않았습니다!</p>
        <p class="text-xs text-emerald-700 mt-1">자동 점검은 보조 도구입니다. 오탈자와 띄어쓰기, 학생 개별 특성 반영 여부를 최종 확인해 주세요.</p>
      </div>
    `;
    return;
  }

  summaryBadge.textContent = `🚨 주의·금지 ${matches.length}건 발견`;
  summaryBadge.className = 'px-3 py-1 rounded-full border-2 border-red-600 bg-red-100 text-red-700 font-display text-xs';

  findingsList.innerHTML = Object.values(grouped).map(({ rule, words }) => {
    const wordPills = Array.from(words).map(w =>
      `<span class="inline-block px-2 py-0.5 rounded-md bg-red-100 text-red-700 border border-red-400 font-bold text-xs">"${escapeHtml(w)}"</span>`
    ).join(' ');
    const critical = rule.severity === 'critical';
    const rec = rule.severity === 'recommend';
    return `
      <div class="rounded-2xl border-2 ${critical ? 'border-red-500 bg-red-50/70' : rec ? 'border-sky-400 bg-sky-50/70' : 'border-orange-400 bg-orange-50/70'} p-3.5 space-y-1.5">
        <div class="flex flex-wrap items-center gap-2">
          <span class="px-2.5 py-0.5 rounded-lg ${critical ? 'bg-red-600' : rec ? 'bg-sky-600' : 'bg-orange-500'} text-white font-display text-xs">${rule.category}</span>
          <div class="flex flex-wrap gap-1">${wordPills}</div>
        </div>
        <p class="text-xs text-neutral-800 leading-relaxed">${rule.reason}</p>
        <p class="text-xs text-emerald-800 font-bold bg-white/80 rounded-lg px-2.5 py-1.5 border border-emerald-300">💡 수정 제안: ${rule.suggestion}</p>
      </div>
    `;
  }).join('');
}

function loadCheckerTestExample() {
  if (aiBusy) return;
  document.getElementById('checkerInput').value = CHECKER_TEST_EXAMPLE;
  runStandaloneChecker();
  showToast('1학기 최다 실수 표현이 담긴 테스트 문장을 불러왔습니다!');
}

function clearChecker() {
  if (aiBusy) return;
  document.getElementById('checkerInput').value = '';
  clearAiDiff('checker');
  runStandaloneChecker();
}

// =========================================================================
// 9. 탭 5: 북마크 (localStorage + JSON 백업/복원, 영역별 필터·묶어 보기)
// =========================================================================
const STORAGE_KEY = 'saenggibu_mate_2026_bookmarks_v1';
const BM_AREAS = ['교과 세특', '자율·자치활동', '동아리활동', '진로활동', '자유학기 주제선택', '행동특성 및 종합의견'];
const BM_AREA_STYLE = {
  '교과 세특': { color: 'bg-skyPouch', icon: '📘' },
  '자율·자치활동': { color: 'bg-sunPouch', icon: '🗳️' },
  '동아리활동': { color: 'bg-apricotPouch', icon: '🎨' },
  '진로활동': { color: 'bg-amber-200', icon: '🧭' },
  '자유학기 주제선택': { color: 'bg-mintPouch', icon: '🧩' },
  '행동특성 및 종합의견': { color: 'bg-pinkPouch', icon: '🩷' },
  '기타': { color: 'bg-butterPouch', icon: '📎' },
};
let activeBmFilter = '전체';

function bmArea(item) {
  return BM_AREAS.includes(item.category) ? item.category : '기타';
}

function getBookmarks() {
  const raw = store.get(STORAGE_KEY);
  if (!raw) {
    store.set(STORAGE_KEY, JSON.stringify(DEFAULT_BOOKMARKS));
    return DEFAULT_BOOKMARKS.map(b => ({ ...b }));
  }
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(x => x && typeof x.content === 'string') : [];
  } catch {
    return [];
  }
}

function setBookmarks(list) {
  if (!store.set(STORAGE_KEY, JSON.stringify(list))) {
    showToast('브라우저 저장 공간에 쓸 수 없습니다. (사생활 보호 모드인지 확인해 주세요)', 'error');
  }
  updateBookmarkBadge();
}

function updateBookmarkBadge() {
  document.getElementById('navBookmarkCount').textContent = getBookmarks().length;
}

function bookmarkQuery() {
  return (document.getElementById('bookmarkSearchInput').value || '').trim().toLowerCase();
}

function matchesQuery(item, query) {
  return !query || String(item.student || '').toLowerCase().includes(query) || String(item.title || '').toLowerCase().includes(query) || item.content.toLowerCase().includes(query);
}

// 영역별 필터 버튼 (영역마다 저장 개수 표시)
function renderBookmarkFilters() {
  const query = bookmarkQuery();
  const list = getBookmarks().filter(item => matchesQuery(item, query));
  const counts = { '전체': list.length };
  list.forEach(item => { counts[bmArea(item)] = (counts[bmArea(item)] || 0) + 1; });
  const areas = ['전체', ...BM_AREAS, ...(counts['기타'] ? ['기타'] : [])];
  if (!areas.includes(activeBmFilter)) activeBmFilter = '전체';

  document.getElementById('bookmarkFilterBtns').innerHTML = areas.map(area => {
    const active = activeBmFilter === area;
    const icon = area === '전체' ? '🗂️' : BM_AREA_STYLE[area].icon;
    const n = counts[area] || 0;
    return `
      <button type="button" onclick="setBmFilter('${area}')" aria-pressed="${active}"
        class="px-3 py-1.5 rounded-xl border-2 border-ink font-display text-xs transition flex items-center gap-1.5 ${active ? 'bg-butterPouch shadow-[2px_2px_0px_#222]' : 'bg-cream hover:bg-white'} ${n === 0 && !active ? 'opacity-60' : ''}">
        <span>${icon} ${area}</span>
        <span class="px-1.5 py-0.5 rounded-full text-[11px] font-sans font-bold ${active ? 'bg-ink text-white' : 'bg-white border border-ink'}">${n}</span>
      </button>
    `;
  }).join('');
}

function setBmFilter(area) {
  activeBmFilter = area;
  renderBookmarkFilters();
  renderBookmarks();
}

function bookmarkCardHtml(item) {
  const bytes = calculateNeisBytes(item.content);
  const { matches } = analyzeText(item.content, item.category);
  const area = bmArea(item);
  return `
    <article class="pouch-card rounded-3xl bg-white p-5 flex flex-col justify-between gap-3">
      <div class="space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="px-2.5 py-0.5 rounded-full border-2 border-ink font-display text-xs ${BM_AREA_STYLE[area].color}">${escapeHtml(item.category || area)}</span>
            <span class="px-2 py-0.5 rounded-full bg-cream border border-ink text-[11px] font-bold">${bytes.toLocaleString()} Byte</span>
            ${matches.length > 0
              ? `<span class="px-2 py-0.5 rounded-full bg-red-100 text-red-700 border border-red-400 text-[11px] font-bold">🚨 주의 ${matches.length}건</span>`
              : `<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-400 text-[11px] font-bold">✅ 안전</span>`}
          </div>
          <span class="text-xs text-neutral-500">${escapeHtml(item.createdAt || '')}</span>
        </div>
        ${item.student ? `<div><span class="inline-block px-2.5 py-0.5 rounded-full bg-ink text-white font-display text-xs">👤 ${escapeHtml(item.student)}</span></div>` : ''}
        <h4 class="font-display text-lg text-ink">${escapeHtml(item.title || '')}</h4>
        <textarea id="bmText-${item.id}" rows="5" maxlength="3000" aria-label="북마크 문구 바로 고치기" oninput="onBookmarkInlineInput('${item.id}')"
          class="w-full text-sm text-neutral-800 leading-relaxed bg-cream p-3 rounded-2xl border-2 border-ink/20 focus:border-ink focus:bg-white focus:outline-none resize-y">${escapeHtml(item.content)}</textarea>
        <div id="bmHint-${item.id}" class="text-[11px] text-neutral-500">✏️ 문구를 눌러 바로 고칠 수 있습니다.</div>
        <div id="bmDirty-${item.id}" class="hidden flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-ink bg-butterPouch px-3 py-1.5">
          <span id="bmBytes-${item.id}" class="text-xs font-bold"></span>
          <span class="flex gap-1.5">
            <button type="button" onclick="saveBookmarkInline('${item.id}')" class="pouch-btn bg-mintPouch px-3 py-1 rounded-lg font-display text-xs">💾 고친 내용 저장</button>
            <button type="button" onclick="renderBookmarks()" class="pouch-btn bg-white px-3 py-1 rounded-lg font-display text-xs">취소</button>
          </span>
        </div>
      </div>
      <div class="flex flex-wrap gap-1.5 pt-1">
        <button type="button" onclick="copyTextDirect('${item.id}')" class="pouch-btn bg-butterPouch hover:bg-[#f9df7b] px-3 py-1.5 rounded-xl font-display text-xs">📋 복사</button>
        <button type="button" onclick="openNaraSpeller('bmText-${item.id}')" class="pouch-btn bg-white hover:bg-cream px-3 py-1.5 rounded-xl font-display text-xs" title="문구를 복사하고 바른한글 맞춤법 검사기를 새 창으로 엽니다">🔎 바른한글에서 확인</button>
        <button type="button" onclick="sendBookmarkToChecker('${item.id}')" class="pouch-btn bg-mintPouch hover:bg-[#bad8a1] px-3 py-1.5 rounded-xl font-display text-xs">🚨 점검기로 보내기</button>
        <button type="button" onclick="openEditBookmarkModal('${item.id}')" class="pouch-btn bg-white hover:bg-skyPouch px-3 py-1.5 rounded-xl font-display text-xs">✏️ 수정</button>
        <button type="button" onclick="requestDeleteBookmark('${item.id}')" class="pouch-btn bg-red-50 hover:bg-red-100 text-red-600 px-3 py-1.5 rounded-xl font-display text-xs">🗑️ 삭제</button>
      </div>
    </article>
  `;
}

function renderBookmarks() {
  renderBookmarkFilters();
  const query = bookmarkQuery();
  const sort = document.getElementById('bookmarkSortSelect').value;
  const all = getBookmarks();
  let filtered = all.filter(item => matchesQuery(item, query) && (activeBmFilter === '전체' || bmArea(item) === activeBmFilter));
  if (sort === 'oldest') filtered = filtered.slice().reverse();
  else if (sort === 'title') filtered = filtered.slice().sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'ko'));
  else if (sort === 'student') filtered = filtered.slice().sort((a, b) => (a.student ? 0 : 1) - (b.student ? 0 : 1) || String(a.student || '').localeCompare(String(b.student || ''), 'ko'));

  const summary = document.getElementById('bookmarkResultSummary');
  const grid = document.getElementById('bookmarksGrid');
  summary.textContent = `${activeBmFilter === '전체' ? '전체 영역' : activeBmFilter} · ${filtered.length}개 표시 (저장된 북마크 ${all.length}개)${query ? ` · 검색어 "${query}"` : ''}`;

  if (filtered.length === 0) {
    const filtering = query || activeBmFilter !== '전체';
    grid.innerHTML = `
      <div class="pouch-card rounded-3xl bg-white p-10 text-center space-y-2">
        <div class="text-4xl">🐶</div>
        <p class="font-display text-xl text-ink">${filtering ? '조건에 맞는 북마크가 없습니다.' : '저장된 북마크가 없습니다.'}</p>
        <p class="text-sm text-neutral-600">${filtering
          ? `다른 영역을 고르거나 검색어를 지워 보세요.`
          : `초안을 작성하고 '⭐ 북마크 저장' 버튼을 누르거나 새 문구를 직접 추가해 보세요!`}</p>
        ${filtering ? `<button type="button" onclick="resetBookmarkFilters()" class="pouch-btn bg-butterPouch px-4 py-1.5 rounded-xl font-display text-sm">전체 보기</button>` : ''}
      </div>
    `;
    return;
  }

  // '전체'에서는 영역별로 묶어서, 특정 영역을 고르면 그 영역만 보여 준다.
  const groups = activeBmFilter === '전체'
    ? [...BM_AREAS, '기타'].map(area => ({ area, items: filtered.filter(item => bmArea(item) === area) })).filter(g => g.items.length)
    : [{ area: activeBmFilter, items: filtered }];

  grid.innerHTML = groups.map(({ area, items }) => `
    <section class="space-y-3">
      <div class="flex items-center gap-2">
        <span class="px-3 py-1 rounded-xl border-2 border-ink font-display text-sm ${BM_AREA_STYLE[area].color}">${BM_AREA_STYLE[area].icon} ${area}</span>
        <span class="text-xs font-bold text-neutral-600">${items.length}개</span>
        <span class="flex-1 border-t-2 border-dashed border-ink/30"></span>
        ${activeBmFilter === '전체' ? `<button type="button" onclick="setBmFilter('${area}')" class="text-xs font-bold underline underline-offset-2 text-neutral-700 hover:text-ink">이 영역만 보기</button>` : ''}
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">${items.map(bookmarkCardHtml).join('')}</div>
    </section>
  `).join('');
}

function resetBookmarkFilters() {
  document.getElementById('bookmarkSearchInput').value = '';
  setBmFilter('전체');
}

function openSaveBookmarkModal(defaultCategory, sourceTextareaId) {
  const content = sourceTextareaId ? document.getElementById(sourceTextareaId).value.trim() : '';
  if (sourceTextareaId && !content) return showToast('저장할 문구가 비어 있습니다.', 'error');
  document.getElementById('bmEditId').value = '';
  document.getElementById('bookmarkModalTitle').textContent = '⭐ 북마크 저장하기';
  document.getElementById('bmCategory').value = BM_AREAS.includes(defaultCategory) ? defaultCategory : '교과 세특';
  document.getElementById('bmStudent').value = '';
  document.getElementById('bmTitle').value = '';
  document.getElementById('bmContent').value = content;
  openModal('bookmarkModal');
  document.getElementById('bmStudent').focus();
}

function openEditBookmarkModal(id) {
  const item = getBookmarks().find(b => b.id === id);
  if (!item) return;
  document.getElementById('bmEditId').value = item.id;
  document.getElementById('bookmarkModalTitle').textContent = '✏️ 북마크 수정하기';
  document.getElementById('bmCategory').value = BM_AREAS.includes(item.category) ? item.category : '교과 세특';
  document.getElementById('bmStudent').value = item.student || '';
  document.getElementById('bmTitle').value = item.title || '';
  document.getElementById('bmContent').value = item.content;
  openModal('bookmarkModal');
}

function todayStamp() {
  const d = new Date();
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}.`;
}

function newBookmarkId() {
  return 'bm-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function saveBookmarkFromModal() {
  const editId = document.getElementById('bmEditId').value;
  const category = document.getElementById('bmCategory').value;
  const student = document.getElementById('bmStudent').value.trim();
  const title = document.getElementById('bmTitle').value.trim() || `${category} 문구`;
  const content = document.getElementById('bmContent').value.trim();
  if (!content) return showToast('저장할 문구를 입력해 주세요!', 'error');

  const list = getBookmarks();
  if (editId) {
    const idx = list.findIndex(b => b.id === editId);
    if (idx !== -1) list[idx] = { ...list[idx], category, student, title, content };
    showToast('북마크가 수정되었습니다!');
  } else {
    list.unshift({ id: newBookmarkId(), category, student, title, content, createdAt: todayStamp() });
    showToast(`'${category}' 영역에 저장되었습니다!`);
  }

  setBookmarks(list);
  closeModal('bookmarkModal');
  renderBookmarks();
}

function requestDeleteBookmark(id) {
  document.getElementById('deleteTargetId').value = id;
  openModal('deleteConfirmModal');
}

function confirmDeleteBookmark() {
  const id = document.getElementById('deleteTargetId').value;
  setBookmarks(getBookmarks().filter(b => b.id !== id));
  closeModal('deleteConfirmModal');
  renderBookmarks();
  showToast('북마크가 삭제되었습니다.');
}

function copyTextDirect(id) {
  const item = getBookmarks().find(b => b.id === id);
  if (item) copyToClipboard(item.content);
}

// 북마크 카드에서 문구를 바로 고친다.
function onBookmarkInlineInput(id) {
  const item = getBookmarks().find(b => b.id === id);
  const value = document.getElementById(`bmText-${id}`).value;
  const dirty = !!item && value !== item.content;
  document.getElementById(`bmDirty-${id}`).classList.toggle('hidden', !dirty);
  document.getElementById(`bmHint-${id}`).classList.toggle('hidden', dirty);
  const warn = analyzeText(value, item ? item.category : '').matches.length;
  document.getElementById(`bmBytes-${id}`).textContent = `고치는 중 · ${calculateNeisBytes(value).toLocaleString()} Byte${warn ? ` · 🚨 주의 ${warn}건` : ''}`;
}

function saveBookmarkInline(id) {
  const value = document.getElementById(`bmText-${id}`).value.trim();
  if (!value) return showToast('문구가 비어 있습니다. 지우려면 삭제 버튼을 눌러 주세요.', 'error');
  const list = getBookmarks();
  const item = list.find(b => b.id === id);
  if (!item) return;
  item.content = value;
  setBookmarks(list);
  renderBookmarks();
  showToast('고친 문구를 저장했습니다.');
}

function sendBookmarkToChecker(id) {
  if (aiBusy) return showToast('AI 작업이 끝난 뒤 보내 주세요.', 'error');
  const item = getBookmarks().find(b => b.id === id);
  if (!item) return;
  document.getElementById('checkerInput').value = item.content;
  const sel = document.getElementById('checkerLimitSelect');
  sel.value = [...sel.options].some(o => o.value === item.category) ? item.category : '교과 세특';
  switchMainTab('checker');
  showToast('금지어·오류 점검기로 문구를 보냈습니다!');
}

function exportBookmarks() {
  const blob = new Blob([JSON.stringify(getBookmarks(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `생기부메이트_북마크_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('북마크가 JSON 파일로 백업되었습니다!');
}

function importBookmarks(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const imported = JSON.parse(e.target.result);
      if (!Array.isArray(imported)) throw new Error('Invalid format');
      const existing = getBookmarks();
      const seen = new Set(existing.map(b => `${b.category}\u0000${b.content}`));
      const usedIds = new Set(existing.map(b => b.id));
      const added = [];
      for (const x of imported) {
        if (!x || typeof x.content !== 'string' || !x.content.trim()) continue;
        const category = BM_AREAS.includes(x.category) ? x.category : '교과 세특';
        const key = `${category}\u0000${x.content}`;
        if (seen.has(key)) continue; // 같은 영역의 같은 문구는 건너뜀
        seen.add(key);
        let id = typeof x.id === 'string' && /^[\w-]{1,40}$/.test(x.id) && !usedIds.has(x.id) ? x.id : newBookmarkId();
        usedIds.add(id);
        added.push({
          id,
          category,
          student: typeof x.student === 'string' ? x.student.trim().slice(0, 30) : '',
          title: typeof x.title === 'string' && x.title.trim() ? x.title.trim().slice(0, 80) : '불러온 문구',
          content: x.content,
          createdAt: typeof x.createdAt === 'string' ? x.createdAt.slice(0, 20) : '',
        });
      }
      setBookmarks([...added, ...existing]);
      renderBookmarks();
      showToast(`${added.length}개의 북마크를 불러왔습니다!${imported.length > added.length ? ' (중복·빈 항목 제외)' : ''}`);
    } catch {
      showToast('올바른 북마크 JSON 파일이 아닙니다.', 'error');
    }
    event.target.value = '';
  };
  reader.readAsText(file);
}

// =========================================================================
// 10. 초기화
// =========================================================================
window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('guideModalBody').innerHTML = GUIDE_HTML;
  renderEditorActions();
  renderOfficerPresets();
  renderOfficerBank();
  renderHelperBank();
  renderReadingLeaderBank();
  renderSoftBank();
  initSeteukChips();
  renderCcPick();
  renderJujaeChips();
  switchChangcheSub('자율·자치활동'); // 분량 선택 버튼도 여기서 그려진다
  renderHaengteukChips();
  renderBookmarkFilters();
  updateBookmarkBadge();
  renderBookmarks();
  renderAiStatus();
  checkAiStatus();

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchMainTab(btn.dataset.tab));
  });

  document.getElementById('seteukSubject').addEventListener('change', (e) => {
    const customInput = document.getElementById('seteukCustomSubject');
    customInput.classList.toggle('hidden', e.target.value !== '직접입력');
    if (e.target.value === '직접입력') customInput.focus();
  });

  document.querySelectorAll('.seteuk-ver-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      seteukVersionCount = parseInt(btn.dataset.ver, 10);
      document.querySelectorAll('.seteuk-ver-btn').forEach(b => {
        b.classList.toggle('bg-skyPouch', b === btn);
        b.classList.toggle('bg-white', b !== btn);
      });
    });
  });

  document.getElementById('openGuideModalBtn').addEventListener('click', () => openModal('guideModal'));

  MODAL_IDS.forEach(id => {
    document.getElementById(id).addEventListener('click', (e) => {
      if (e.target.id === id) closeModal(id);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = MODAL_IDS.filter(id => !document.getElementById(id).classList.contains('hidden')).pop();
    if (open) closeModal(open);
  });
});
