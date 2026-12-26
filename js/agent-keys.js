/* 설정 화면의 'AI 연결' 카드. AI마다 키를 따로 만들고 끊는다.
 * 키는 만든 직후 한 번만 보여 준다. 서버(functions/agent-api.js)에는 해시만 남는다.
 */
(() => {
  let keys = null;      // null = 아직 못 불러옴
  let newKey = '';
  let busy = false;
  let uid = null;
  const el = id => document.getElementById(id);
  const call = async (name, data = {}) => (await cloudFunctions.httpsCallable(name)(data)).data;

  function ensureSection() {
    let section = el('agentSection');
    if (section) return section;
    const settings = el('settingsView');
    if (!settings) return null;
    section = document.createElement('section');
    section.id = 'agentSection';
    section.className = 'card gcal-card';
    section.setAttribute('aria-labelledby', 'agentTitle');
    section.innerHTML = '<div class="ui-section-head"><h3 id="agentTitle">AI 연결</h3></div>'
      + '<p class="ui-meta" id="agentStatus" role="status" aria-live="polite"></p>'
      + '<ul class="agent-list" id="agentList"></ul>'
      + '<div class="agent-new" id="agentNew" hidden><label class="ui-meta" for="agentKey">새 키예요. 지금 한 번만 보여 드려요.</label>'
      + '<input type="text" id="agentKey" class="agent-input" readonly>'
      + '<div class="gcal-actions"><button type="button" class="ui-button primary" id="agentCopy">키 복사</button>'
      + '<button type="button" class="ui-button" id="agentHide">저장했어요</button></div></div>'
      + '<form id="agentForm"><label class="ui-meta" for="agentLabel">AI 이름</label>'
      + '<input type="text" id="agentLabel" class="agent-input" maxlength="30" placeholder="예: 클로드" autocomplete="off" required>'
      + '<label class="agent-check"><input type="checkbox" id="agentWrite"> 개인 일정 추가·수정·삭제 허용</label>'
      + '<div class="gcal-actions"><button type="submit" class="ui-button">키 만들기</button></div></form>'
      + '<p class="ui-meta gcal-note">연결한 AI는 내 일정과 공유 일정을 볼 수 있어요. 공유 일정은 고칠 수 없고, 일기와 독서 기록은 볼 수 없어요.</p>';
    const before = el('gcalSection') || settings.querySelector('.share-card');
    if (before) before.after(section); else settings.append(section);
    el('agentForm').addEventListener('submit', create);
    el('agentCopy').addEventListener('click', copy);
    el('agentHide').addEventListener('click', () => { newKey = ''; render(); });
    return section;
  }

  function day(ms) { const d = new Date(ms); return `${d.getMonth() + 1}월 ${d.getDate()}일`; }

  function render() {
    const section = ensureSection();
    if (!section) return;
    el('agentStatus').textContent = !uid ? '로그인하면 쓸 수 있어요.' : !keys ? '연결 목록을 불러오지 못했어요.' : keys.length ? `${keys.length}개 연결됨` : '아직 연결한 AI가 없어요.';
    el('agentList').replaceChildren(...(keys || []).map(key => {
      const row = document.createElement('li');
      const text = document.createElement('span');
      const name = document.createElement('b');
      name.textContent = key.label;
      const meta = document.createElement('span');
      meta.className = 'ui-meta';
      meta.textContent = `${key.write ? '읽기·쓰기' : '읽기만'} · ${key.lastUsedAt ? `${day(key.lastUsedAt)} 사용` : '아직 사용 안 함'}`;
      text.append(name, meta);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ui-button';
      button.textContent = '끊기';
      button.setAttribute('aria-label', `${key.label} 연결 끊기`);
      button.addEventListener('click', () => revoke(key));
      row.append(text, button);
      return row;
    }));
    el('agentNew').hidden = !newKey;
    el('agentKey').value = newKey;
    section.querySelectorAll('button').forEach(button => { button.disabled = busy || !uid; });
  }

  async function load() {
    const owner = uid;
    try {
      const data = await call('agentKeyList');
      if (owner === uid) keys = data.keys;
    } catch (error) { console.warn('AI 연결 목록:', error); }
    if (owner === uid) render();
  }

  async function run(task) {
    if (busy) return;
    busy = true; render();
    try { await task(); await load(); } catch (error) {
      console.warn('AI 연결:', error);
      toast((error && error.message) || '잠시 뒤 다시 시도해 주세요.');
    } finally { busy = false; render(); }
  }

  function create(event) {
    event.preventDefault();
    const label = el('agentLabel').value.trim();
    if (!label) return;
    const owner = uid;
    run(async () => {
      const data = await call('agentKeyCreate', { label, write: el('agentWrite').checked });
      if (owner !== uid) return;
      newKey = data.key;
      el('agentForm').reset();
    });
  }

  function revoke(key) {
    if (!confirm(`'${key.label}' 연결을 끊을까요?\n이 AI는 바로 일정을 볼 수 없게 돼요.`)) return;
    run(async () => { await call('agentKeyRevoke', { keyId: key.keyId }); toast('연결을 끊었어요.'); });
  }

  async function copy() {
    try { await navigator.clipboard.writeText(newKey); toast('키를 복사했어요.'); }
    catch (error) { el('agentKey').select(); toast('키를 길게 눌러 복사해 주세요.'); }
  }

  function start() {
    render();
    auth.onAuthStateChanged(user => {
      uid = user ? user.uid : null;
      keys = null; newKey = '';
      render();
      if (uid) load();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
