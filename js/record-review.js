// 개인 기록은 창을 열었을 때만 읽고, 창을 닫거나 계정이 바뀌면 버린다.
const recordReview = (() => {
  const el = id => document.getElementById(id);
  let search = null, report = null;
  const day = key => normalizeDateKey(key) === key && !!key;
  function pastKeys(now) {
    return [1, 12].map(offset => {
      const first = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const end = new Date(first.getFullYear(), first.getMonth() + 1, 0);
      first.setDate(Math.min(now.getDate(), end.getDate()));
      return dateKey(first);
    });
  }
  async function diaries(uid, months) {
    if (Number(userData.diaryStorage || 0) < 2) return userData.diary || {};
    const ref = db.collection('users').doc(uid).collection('diaryMonths');
    const docs = months
      ? await Promise.all(months.map(month => ref.doc(month).get()))
      : (await ref.get()).docs;
    return DiaryMonths.mergeMonths(docs.map(doc => doc.data()));
  }
  function clearSearch() {
    search = null;
    el('searchResults').replaceChildren();
    el('searchInput').value = '';
    el('recordStatus').textContent = '';
    el('recordKind').value = '';
  }
  function clearReport() {
    report = null;
    el('personalReview').replaceChildren();
  }
  function books() {
    return Object.entries(userData.readingNotes || {}).map(([id,note]) => {
      const form = note?.form || {};
      return {id, key:form.finishedDate || '', kind:'독서', text:form.bookTitle || '제목 없는 기록',
        fields:[form.bookAuthor, form.quote, form.reflection, form.emotion]};
    });
  }
  function records(session) {
    const hits = [];
    const personal = scheduleFilter !== 'shared';
    for (const key of session.past || allDayKeys()) {
      const data = getDay(key);
      for (const item of data.todos.filter(isScheduleVisible)) {
        hits.push({key, kind:'일정', text:item.text, done:item.done, fields:[item.location,item.notes]});
      }
      if (session.past) {
        for (const rule of getRecurringFor(new Date(key + 'T12:00:00')).filter(isScheduleVisible)) {
          hits.push({key, kind:'일정', text:rule.text, done:data.recDone[rule.id], fields:[rule.location,rule.notes]});
        }
      }
      if (!personal) continue;
      for (const note of Object.values(getDayNotes(data))) {
        for (const line of String(note || '').split(/\n+/)) {
          if (line.trim()) hits.push({key,kind:'메모',text:line.trim()});
        }
      }
    }
    if (personal) {
      for (const [key,entry] of Object.entries(session.entries)) {
        if (day(key) && entry) hits.push({key,kind:'일기',text:entry.text || entry.mood || '일기'});
      }
      hits.push(...books());
    }
    return hits;
  }
  function render(reset = true) {
    const session = search;
    if (!session || session.uid !== currentUser?.uid || !userData) return;
    const q = el('searchInput').value.trim().toLowerCase();
    const kind = el('recordKind').value;
    const box = el('searchResults');
    box.replaceChildren();
    if (reset) { session.limit = 30; box.scrollTop = 0; }
    if (!q && !session.past) {
      el('recordStatus').textContent = '검색어를 입력하거나 지난 오늘을 열어 보세요.';
      return;
    }
    if ((!kind || kind === '일기') && !session.requested && scheduleFilter !== 'shared') {
      session.requested = true;
      session.loading = true;
      diaries(session.uid,session.past?.map(k => k.slice(0,7)))
        .then(entries => { session.entries = entries; })
        .catch(() => { session.failed = true; })
        .finally(() => {
          session.loading = false;
          if (search === session) render(false);
        });
    }
    const hits = records(session).filter(hit => (!kind || hit.kind === kind)
      && (!session.past || session.past.includes(hit.key))
      && [hit.text,hit.key,...(hit.fields || [])].some(v => String(v || '').toLowerCase().includes(q)))
      .sort((a,b) => b.key.localeCompare(a.key));
    const status = el('recordStatus');
    status.textContent = [session.past?.join(' · '), hits.length ? `${hits.length}건` : '해당 기록이 없어요.',
      session.loading && '일기 불러오는 중…',session.failed && '일기를 불러오지 못했어요.',
      scheduleFilter === 'shared' && '공유 일정만 표시 중'].filter(Boolean).join(' · ');
    if (session.failed) {
      const retry = document.createElement('button');
      retry.className = 'small-btn'; retry.textContent = '다시 시도';
      retry.onclick = () => load(!!session.past);
      status.append(' ', retry);
    }
    for (const hit of hits.slice(0,session.limit)) {
      const link = hit.kind === '독서' || hit.kind === '일기';
      const row = document.createElement(link ? 'a' : 'button');
      row.className = 'search-hit';
      if (link) row.href = hit.kind === '독서' ? 'reading.html#note=' + encodeURIComponent(hit.id) : 'diary.html#day=' + hit.key;
      else row.onclick = () => { closeSearchModal(); openWeekAgendaDay(hit.key); };
      const text = String(hit.text || '');
      const start = Math.max(0, text.toLowerCase().indexOf(q) - 12);
      for (const [cls,value] of [['date',day(hit.key) ? hit.key : '날짜 없음'],['text', (start ? '…' : '') + text.slice(start,start+100)],['kind',hit.kind + (hit.done ? ' · 완료' : '')]]) {
        const span = document.createElement('span');
        span.className = 'search-hit-' + cls;
        span.textContent = value;
        row.append(span);
      }
      box.append(row);
    }
    if (hits.length > session.limit) {
      const more = document.createElement('button');
      more.className = 'small-btn'; more.textContent = '결과 더 보기';
      more.onclick = () => {
        const next = session.limit;
        session.limit += 30;
        render(false);
        box.children[next]?.focus();
      };
      box.append(more);
    }
  }
  function load(past) {
    if (!userData || !currentUser) return;
    search = {uid:currentUser.uid, past:past ? pastKeys(new Date()) : null, entries:{}};
    el('pastToggle').setAttribute('aria-pressed',String(past));
    el('searchTitle').textContent = past ? '지난 오늘' : '통합 검색';
    el('searchInput').placeholder = scheduleFilter === 'shared' ? '공유 일정 검색…' : past ? '지난 기록에서 검색…' : '일정, 메모, 일기, 독서 검색…';
    render();
  }
  function togglePast() {
    el('searchInput').value = '';
    load(!search?.past);
  }
  async function monthly(base) {
    clearReport();
    if (!userData || !currentUser || scheduleFilter === 'shared') return;
    const session = report = {uid:currentUser.uid};
    const month = dateKey(base).slice(0,7);
    const within = key => day(key) && key.startsWith(month + '-');
    const panel = el('personalReview');
    panel.textContent = '개인 기록 불러오는 중…';
    let entries;
    try { entries = await diaries(session.uid,[month]); } catch { entries = null; }
    if (report !== session || currentUser?.uid !== session.uid || !userData) return;
    const dates = Object.keys(entries || {}).filter(within).sort();
    const moods = dates.map(k => entries[k]?.mood).filter(Boolean);
    const stats = [['스페인어 공부',new Set((userData.studiedDates || []).filter(within)).size + '일'],
      ['독서 기록',books().filter(b => within(b.key)).length + '건'],['개인 일기',entries ? dates.length + '편' : '확인 불가']];
    panel.innerHTML = '<h3>나의 월간 회고</h3><div class="report-stats"></div><p class="ui-meta"></p>';
    for (const [label,value] of stats) {
      const cell = document.createElement('div');
      cell.className = 'report-stat';
      cell.innerHTML = '<div class="num"></div><div class="label"></div>';
      cell.firstChild.textContent = value; cell.lastChild.textContent = label;
      panel.querySelector('.report-stats').append(cell);
    }
    panel.querySelector('p').textContent = (moods.length ? '기분 기록 순서  ' + moods.join(' ') + ' · ' : '') + '개인 회고는 복사에서 제외돼요.';
    if (!entries) {
      const retry = document.createElement('button');
      retry.textContent = '일기 다시 불러오기'; retry.className = 'small-btn';
      retry.onclick = () => monthly(base);
      panel.append(retry);
    }
  }
  return {load,render,togglePast,monthly,clearReport,clearSearch};
})();
