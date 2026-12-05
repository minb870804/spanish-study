(() => {
  // 테마 버튼 아이콘 — 모든 페이지가 이 함수 하나로 그린다.
  // 페이지 끝의 인라인 loadTheme() 은 이 파일(defer)보다 먼저 실행되므로, 여기서 초기화 때 한 번 더 그려 덮는다.
  // 달 = 지금 밝음(누르면 어두워짐), 해 = 지금 어두움(누르면 밝아짐)
  const THEME_SUN = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"/></svg>';
  const THEME_MOON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a6.5 6.5 0 0 0 9 9 9 9 0 1 1-9-9z"/></svg>';
  // 현재 테마에 맞춰 모바일 브라우저 상단바 색(theme-color)을 동기화한다.
  window.syncThemeColor = function syncThemeColor() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', document.body.classList.contains('dark') ? '#101112' : '#F5F3EE');
  };
  window.renderThemeToggle = function renderThemeToggle() {
    const btn = document.getElementById('themeToggle');
    const isDark = document.body.classList.contains('dark');
    window.syncThemeColor();
    if (!btn) return;
    btn.innerHTML = isDark ? THEME_SUN : THEME_MOON;
    btn.setAttribute('aria-label', '테마 바꾸기');
    btn.setAttribute('title', '테마 바꾸기');
    btn.setAttribute('aria-pressed', String(isDark));
  };
  // 저장된 수동 선택이 없으면 기기 다크모드(prefers-color-scheme)를 따른다.
  window.applyAppTheme = function applyAppTheme() {
    let saved = null;
    try { saved = localStorage.getItem('theme'); } catch { /* 저장소 접근 불가 시 시스템 설정 사용 */ }
    const systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.body.classList.toggle('dark', saved ? saved === 'dark' : !!systemDark);
    window.renderThemeToggle();
  };
  window.toggleAppTheme = function toggleAppTheme() {
    const isDark = document.body.classList.toggle('dark');
    try { localStorage.setItem('theme', isDark ? 'dark' : 'light'); } catch { /* 저장 실패해도 화면 전환 유지 */ }
    window.renderThemeToggle();
  };
  const icons = {
    home:'<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z"/>',
    study:'<path d="M12 5v16M3 3c4 0 7 1 9 3 2-2 5-3 9-3v15c-4 0-7 1-9 3-2-2-5-3-9-3Z"/>',
    reading:'<path d="M5 4.5h10.5A3.5 3.5 0 0 1 19 8v12H8.5A3.5 3.5 0 0 0 5 23.5Z"/><path d="M5 4.5v19M8.5 20A3.5 3.5 0 0 0 5 23.5"/><path d="M9 9h6M9 13h6"/>',
    diary:'<rect x="5" y="3" width="15" height="18" rx="2"/><path d="M9 3v18M3 7h4M3 12h4M3 17h4M12 8h5M12 12h5"/>',
    shared:'<path d="M21 11c0 5-9 10-9 10S3 16 3 11a5 5 0 0 1 9-3 5 5 0 0 1 9 3Z"/>',
    settings:'<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>'
  };
  // 스터디 안의 분류: 스페인어 / 바이브코딩대학 뿌리 강의 / AI 독학.
  // 페이지에 <nav data-study-cats> 자리가 있으면 그린다. 강의 페이지는 ?course= 로 분류를 고른다.
  const STUDY_CATS=[['spanish','스페인어','study.html'],['vibe-roots','바이브코딩대학 뿌리 강의','lectures.html?course=vibe-roots'],['ai-self','AI 독학','lectures.html?course=ai-self']];
  let studyCat=null;
  window.setStudyCategory=function setStudyCategory(id){
    studyCat=id;
    document.querySelectorAll('[data-study-cats] a').forEach(a=>{ if(a.dataset.cat===id)a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current'); });
  };
  function renderStudyCats(){
    const slot=document.querySelector('[data-study-cats]');
    if(!slot)return;
    slot.classList.add('study-cats');
    slot.setAttribute('aria-label','스터디 분류');
    slot.innerHTML=STUDY_CATS.map(([id,label,href])=>`<a href="${href}" data-cat="${id}">${label}</a>`).join('');
    const isLectures=/\/lectures(\.html)?$/.test(location.pathname);
    window.setStudyCategory(studyCat||(isLectures?(new URLSearchParams(location.search).get('course')||'vibe-roots'):'spanish'));
    // 고정(sticky)일 때만 그 높이만큼 아래 고정 메뉴를 내린다. 휴대폰 폭에서는 고정하지 않으므로 0.
    const setH=()=>document.documentElement.style.setProperty('--study-cats-h',(getComputedStyle(slot).position==='sticky'?slot.offsetHeight:0)+'px');
    setH();
    if(window.ResizeObserver)new ResizeObserver(setH).observe(slot);
    window.addEventListener('resize',setH);
  }
  function init() {
    renderStudyCats();
    const nav=document.createElement('nav'); nav.className='app-nav'; nav.setAttribute('aria-label','주요 메뉴');
    const links=[['home','홈','./'],['study','스터디','study.html'],['reading','독서','reading.html'],['diary','일기','diary.html'],['shared','교환일기','shared-diary.html'],['settings','설정','./#settings']];
    nav.innerHTML=links.map(([id,label,href])=>`<a href="${href}" data-page="${id}"><svg viewBox="0 0 24 24" class="ui-icon" aria-hidden="true">${icons[id]}</svg><span>${label}</span></a>`).join('');
    const header=document.querySelector('body > header');
    if(header)header.after(nav); else document.body.prepend(nav);
    const update=()=>{
      const path=location.pathname.replace(/\.html$/,'');
      const current=path.endsWith('/shared-diary')?'shared':path.endsWith('/reading')?'reading':path.endsWith('/diary')?'diary':(path.endsWith('/study')||path.endsWith('/lectures'))?'study':location.hash==='#settings'?'settings':'home';
      nav.querySelectorAll('a').forEach(a=>{ if(a.dataset.page===current)a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current'); });
    };
    update(); window.addEventListener('hashchange',update);
    window.applyAppTheme();
    if(window.matchMedia){
      const mq=window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener?.('change',()=>{
        let saved=null;
        try { saved=localStorage.getItem('theme'); } catch {}
        if(!saved) window.applyAppTheme();
      });
    }
    window.addEventListener('storage',e=>{ if(e.key==='theme') window.applyAppTheme(); });
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init); else init();
})();
