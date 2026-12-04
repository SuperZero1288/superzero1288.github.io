// ぜろくんでんせつ — ガジェット向けのトップページ（/g/）の動き
//  - ダーク/ライトの切り替え（選んだものはこの端末に保存。最初はダーク）
//  - テーマ「Prism」（Material 3・Fluent 2・Liquid Glass を溶かした新しいテーマ）の動き:
//      ダーク/ライトはボタンから円が広がって切り替わる・押した場所から広がる波紋（M3）・
//      今いる場所の目印（上のバーは Fluent の線、下のタブバーと更新の切り替えは、伸びながら滑るしずく）・
//      下へスクロールするとタブバーが小さくなる・リストの行は上から順に少しずつ遅れて出てくる
//  - 内容は VRChat向けのページ（/v/）と同じファイルから読む:
//      ひとこと（content/hero-messages.txt）・PC環境とスマホ布陣（content/profile-*.txt）・
//      note記事（blog/articles.json）・GitHub の更新（blog/latest-links.json）
//    読めないときは、ページに書いてある内容をそのまま使う
//  - この端末について（ブラウザが公開している情報だけ）
//  - 更新のタブ、上のバー（スクロールで影が深くなる・今いる場所を示す）、画面に入るときのフェード
(() => {
  'use strict';
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  // M3 の decelerate のカーブ
  const DECELERATE = 'cubic-bezier(.05,.7,.1,1)';
  const element = (tag, className = '', text = '') => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const formatDate = (value) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value || '');
    return new Intl.DateTimeFormat('ja-JP', {timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'}).format(date).replaceAll('/', '.');
  };
  const safeUrl = (value, fallback) => {
    try {
      const url = new URL(value, location.href);
      return url.protocol === 'https:' || url.origin === location.origin ? url.href : fallback;
    } catch { return fallback; }
  };
  const loadJson = (url) => fetch(url, {cache: 'no-cache'}).then((response) => {
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
  });
  const readLines = (url) => fetch(url, {cache: 'no-cache'}).then((response) => {
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.text();
  }).then((text) => text.replace(/^﻿/, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean));

  /* ---------- ダーク/ライト ---------- */
  const THEME_KEY = 'zero-gadget-theme';
  const toggle = $('themeToggle');
  const showTheme = () => {
    const dark = root.dataset.theme !== 'light';
    toggle.setAttribute('aria-label', dark ? 'ライトモードにする' : 'ダークモードにする');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101418' : '#f7f9ff');
  };
  const applyTheme = () => {
    root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
    try { localStorage.setItem(THEME_KEY, root.dataset.theme); } catch {}
    showTheme();
    renderDevice();
  };
  toggle.addEventListener('click', () => {
    if (!document.startViewTransition || reducedMotion.matches) { applyTheme(); return; }
    // ボタンの場所から、新しい色が円で広がる
    const rect = toggle.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.classList.add('g-theme-morph');
    const transition = document.startViewTransition(applyTheme);
    transition.ready.then(() => root.animate(
      {clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`]},
      {duration: 560, easing: 'cubic-bezier(.2,0,0,1)', pseudoElement: '::view-transition-new(root)'},
    )).catch(() => {});
    transition.finished.catch(() => {}).finally(() => root.classList.remove('g-theme-morph'));
  });
  showTheme();

  /* ---------- ひとこと（/v/ と同じファイル。前回と同じ行は続けて出さない） ---------- */
  const randomTargets = [...document.querySelectorAll('[data-random-line]')];
  const sources = [...new Set(randomTargets.map((target) => target.dataset.randomLine))];
  sources.forEach((source) => readLines(source).then((lines) => {
    if (!lines.length) return;
    const memoryKey = `zero-random-line:${source}`;
    let previous = null;
    try { previous = localStorage.getItem(memoryKey); } catch {}
    const choices = lines.length > 1 ? lines.filter((line) => line !== previous) : lines;
    const line = choices[Math.floor(Math.random() * choices.length)];
    try { localStorage.setItem(memoryKey, line); } catch {}
    randomTargets.filter((target) => target.dataset.randomLine === source).forEach((target) => { target.textContent = line; });
  }).catch((error) => console.warn('文章ファイルを読み込めなかったため、ページ内の文章を使います', error)));

  /* ---------- PC環境とスマホ布陣（「見出し: 内容」を1行ずつ） ---------- */
  document.querySelectorAll('[data-spec-source]').forEach((list) => {
    readLines(list.dataset.specSource).then((lines) => {
      const rows = lines.map((line) => {
        const match = line.match(/^(.*?)\s*[:：]\s*(.*)$/);
        const row = element('div');
        row.append(element('dt', '', match ? match[1] : ''), element('dd', '', match ? match[2] : line));
        return row;
      });
      if (rows.length) list.replaceChildren(...rows);
    }).catch((error) => console.warn('プロフィールのファイルを読み込めなかったため、ページ内の内容を使います', error));
  });

  /* ---------- この端末について ---------- */
  const browserName = () => {
    const ua = navigator.userAgent;
    if (/Edg\//.test(ua)) return 'Microsoft Edge';
    if (/Firefox\//.test(ua)) return 'Mozilla Firefox';
    if (/Chrome\//.test(ua)) return 'Google Chrome';
    if (/Safari\//.test(ua)) return 'Safari';
    return '不明なブラウザ';
  };
  const osName = () => {
    const ua = navigator.userAgent;
    if (/Windows NT/.test(ua)) return 'Windows';
    if (/Android/.test(ua)) return 'Android';
    if (/iPhone|iPad|iPod/.test(ua)) return 'iOS / iPadOS';
    if (/Mac OS X/.test(ua)) return 'macOS';
    if (/CrOS/.test(ua)) return 'ChromeOS';
    if (/Linux/.test(ua)) return 'Linux';
    return '不明';
  };
  const renderDevice = () => {
    const connection = navigator.connection;
    const rows = [
      ['OS', osName()],
      ['ブラウザ', browserName()],
      ['画面', `${screen.width} × ${screen.height}`],
      ['表示領域', `${innerWidth} × ${innerHeight}`],
      ['ピクセル比', `${Math.round(devicePixelRatio * 100) / 100}x`],
      ['CPU', navigator.hardwareConcurrency ? `${navigator.hardwareConcurrency} スレッド` : '不明'],
      ['メモリ', navigator.deviceMemory ? `${navigator.deviceMemory} GB 以上` : '不明'],
      ['言語', navigator.language || '不明'],
      ['タッチ', navigator.maxTouchPoints > 0 ? `${navigator.maxTouchPoints}点対応` : '非対応'],
      ['通信', connection?.effectiveType ? connection.effectiveType.toUpperCase() : (navigator.onLine ? 'オンライン' : 'オフライン')],
      ['時刻帯', Intl.DateTimeFormat().resolvedOptions().timeZone || '不明'],
      ['テーマ', root.dataset.theme === 'light' ? 'ライト' : 'ダーク'],
    ];
    $('deviceList').replaceChildren(...rows.map(([label, value]) => {
      const row = element('div');
      row.append(element('dt', '', label), element('dd', '', value));
      return row;
    }));
  };
  renderDevice();
  let resizeTimer = 0;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderDevice, 150); }, {passive: true});
  addEventListener('online', renderDevice);
  addEventListener('offline', renderDevice);

  /* ---------- note記事と GitHub の更新 ---------- */
  const noteCard = (article) => {
    const link = element('a', 'g-note');
    link.href = article.generated ? `/blog/${article.id}.html` : safeUrl(article.sourceUrl, 'https://note.com/zerrrrro_1288');
    if (!article.generated) { link.target = '_blank'; link.rel = 'noopener'; }
    const media = element('span', 'g-note-media');
    const cover = article.coverPath ? `/blog/${article.coverPath}` : article.thumbnail;
    if (cover) {
      const image = element('img');
      image.src = safeUrl(cover, '');
      image.alt = '';
      image.loading = 'lazy';
      media.append(image);
    }
    const copy = element('span', 'g-note-copy');
    const time = element('time', '', formatDate(article.publishedAt));
    time.dateTime = article.publishedAt;
    copy.append(time, element('strong', '', article.title), element('small', '', article.generated ? 'サイト内で読む →' : 'noteで読む ↗'));
    link.append(media, copy);
    return link;
  };
  loadJson('/blog/articles.json').then((articles) => {
    if (!articles.length) return;
    $('noteList').replaceChildren(...articles.slice(0, 3).map(noteCard));
  }).catch((error) => console.warn('note記事はページ内の表示を使います', error));
  loadJson('/blog/latest-links.json').then((latest) => {
    const repositories = latest.githubRepositories?.slice(0, 3) || [];
    if (!repositories.length) return;
    $('repoList').replaceChildren(...repositories.map((repository) => {
      const item = element('li');
      const link = element('a');
      link.href = safeUrl(repository.html_url, 'https://github.com/SuperZero1288');
      link.target = '_blank';
      link.rel = 'noopener';
      link.append(element('strong', '', repository.name), element('small', '', [formatDate(repository.pushed_at), repository.language].filter(Boolean).join(' / ')));
      item.append(link);
      return item;
    }));
  }).catch((error) => console.warn('GitHubの更新情報はページ内の表示を使います', error));

  /* ---------- リストの行が、上から順に少しずつ遅れて出てくる ---------- */
  const riseItems = (list) => {
    if (!list || reducedMotion.matches) return;
    [...list.children].forEach((item, index) => item.animate(
      [{opacity: 0, translate: '0 12px'}, {opacity: 1, translate: '0 0'}],
      {duration: 420, delay: Math.min(index, 6) * 36, easing: DECELERATE, fill: 'backwards'},
    ));
  };

  /* ---------- 更新のタブ（左右の矢印キーでも切り替え）。しずくは伸びながら滑り、中身は下から出てくる ---------- */
  const tabList = document.querySelector('.g-tabs');
  const tabs = [...document.querySelectorAll('.g-tabs [role="tab"]')];
  const selectTab = (tab, focus) => {
    const changed = tab.getAttribute('aria-selected') !== 'true';
    tabs.forEach((item) => {
      const selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      $(item.getAttribute('aria-controls')).hidden = !selected;
    });
    if (focus) tab.focus();
    if (!changed || reducedMotion.matches) return;
    tabList.animate(
      [{scale: '1 1'}, {scale: '1.12 .9', offset: .3}, {scale: '.97 1.03', offset: .68}, {scale: '1 1'}],
      {duration: 500, easing: 'cubic-bezier(.3,0,.2,1)', pseudoElement: '::before'},
    );
    const panel = $(tab.getAttribute('aria-controls'));
    panel.animate([{opacity: 0}, {opacity: 1}], {duration: 220, easing: 'linear'});
    riseItems(panel.querySelector('.g-notes, .g-repos'));
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab, false));
    tab.addEventListener('keydown', (event) => {
      const step = {ArrowRight: 1, ArrowLeft: -1}[event.key];
      if (!step) return;
      event.preventDefault();
      selectTab(tabs[(index + step + tabs.length) % tabs.length], true);
    });
  });

  /* ---------- 今いる場所の目印 ----------
     上のバー（PC）: 選んでいる場所の下の Fluent の線。進む向きの端が先に伸び、あとの端が追いつく（CSS の --l / --r）
     下のタブバー（スマホ）: しずくが1つだけあり、選んだ場所へバネで滑る。遠くへ行くほど横に伸びて、縦に縮む（CSS の --i） */
  const sectionIds = ['profile', 'spec', 'links', 'updates', 'next'];
  const sections = sectionIds.map((id) => $(id));
  const navLinks = [...document.querySelectorAll('.g-nav a, .g-tabbar a')];
  const nav = document.querySelector('.g-nav');
  const navMark = nav?.querySelector('.g-nav-indicator');
  const navItems = [...(nav?.querySelectorAll('a') || [])];
  const tabbar = $('tabbar');
  const tabInner = tabbar?.querySelector('.g-tabbar-inner');
  const tabMark = tabbar?.querySelector('.g-tab-indicator');
  // 動かさずに置きなおす（最初に出るとき・画面の大きさが変わったとき）
  const place = (mark, update) => {
    mark.classList.add('is-jump');
    update();
    mark.getBoundingClientRect();
    mark.classList.remove('is-jump');
  };
  const placeNav = (index, previous) => {
    if (!navMark) return;
    if (index < 0) { nav.classList.remove('has-current'); return; }
    const link = navItems[index];
    const update = () => {
      nav.style.setProperty('--l', `${link.offsetLeft}px`);
      nav.style.setProperty('--r', `${nav.clientWidth - link.offsetLeft - link.offsetWidth}px`);
    };
    if (previous < 0 || !nav.classList.contains('has-current')) place(navMark, update);
    else {
      nav.dataset.dir = index > previous ? 'next' : 'prev';
      update();
    }
    nav.classList.add('has-current');
  };
  const moveTabMark = (index, previous) => {
    if (!tabMark) return;
    if (index < 0) { tabInner.classList.remove('has-current'); return; }
    if (previous < 0) {
      place(tabMark, () => tabInner.style.setProperty('--i', index));
      tabInner.classList.add('has-current');
      return;
    }
    tabInner.style.setProperty('--i', index);
    if (reducedMotion.matches || !tabMark.checkVisibility()) return;
    const distance = Math.abs(index - previous);
    const stretch = 1 + Math.min(.12 + .14 * distance, .6);
    tabMark.animate(
      [{scale: '1 1'}, {scale: `${stretch} ${(1 / Math.sqrt(stretch)).toFixed(3)}`, offset: .3}, {scale: '.96 1.05', offset: .66}, {scale: '1 1'}],
      {duration: 480 + 40 * distance, easing: 'cubic-bezier(.3,0,.2,1)'},
    );
  };
  let current = -1;
  const setCurrent = (index) => {
    if (index === current) return;
    const previous = current;
    current = index;
    navLinks.forEach((link) => {
      if (index >= 0 && link.getAttribute('href') === `#${sectionIds[index]}`) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
    placeNav(index, previous);
    moveTabMark(index, previous);
  };
  // 今いる場所: 画面の上から 40% の線を越えた、最後のセクション（いちばん下まで来たら、最後のセクション）
  const pick = () => {
    if (scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 4) return sections.length - 1;
    const line = innerHeight * .4;
    let index = -1;
    sections.forEach((section, i) => { if (section && section.getBoundingClientRect().top <= line) index = i; });
    return index;
  };
  // 押した場所へスクロールしているあいだは、目印を途中の場所に寄り道させない
  // （タブバーも、そのあいだは小さくしない）。着いたとき・自分でスクロールしたとき・時間がたったときに戻す
  let locked = false;
  let lockedTo = -1;
  let lockTimer = 0;
  let lastY = scrollY;
  let travel = 0;
  const unlock = (force) => {
    if (!locked || (!force && pick() !== lockedTo)) return;
    locked = false;
    // ロック中に進んだ分は、タブバーを小さくする動きに数えない
    lastY = scrollY;
    travel = 0;
    clearTimeout(lockTimer);
    setCurrent(pick());
  };
  navLinks.forEach((link) => link.addEventListener('click', () => {
    const index = sectionIds.indexOf(link.getAttribute('href').slice(1));
    if (index < 0) return;
    setCurrent(index);
    locked = true;
    lockedTo = index;
    clearTimeout(lockTimer);
    lockTimer = setTimeout(() => unlock(true), 1800);
  }));
  addEventListener('scrollend', () => unlock(false));
  addEventListener('wheel', () => unlock(true), {passive: true});
  addEventListener('touchstart', (event) => { if (!event.target.closest?.('.g-tabbar')) unlock(true); }, {passive: true});

  /* ---------- スクロール: 上のバーの影を深くする・下へ進むとタブバーを小さく、上へ戻すと元に・今いる場所 ---------- */
  let frame = 0;
  const onScroll = () => {
    frame = 0;
    const y = scrollY;
    root.classList.toggle('g-scrolled', y > 8);
    const delta = y - lastY;
    lastY = y;
    if (locked) return;
    // 少しの揺れでは変えない（同じ向きに 24px 進んだら）
    travel = Math.sign(delta) === Math.sign(travel) ? travel + delta : delta;
    if (y < 80) tabbar?.classList.remove('is-min');
    else if (travel > 24) tabbar?.classList.add('is-min');
    else if (travel < -24) tabbar?.classList.remove('is-min');
    setCurrent(pick());
  };
  addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(onScroll); }, {passive: true});
  onScroll();
  // 画面の大きさや文字が変わったら、上のバーの線を置きなおす
  const replaceNav = () => { if (current >= 0) placeNav(current, -1); };
  addEventListener('resize', replaceNav, {passive: true});
  document.fonts?.ready.then(replaceNav);
  // タブバーを押したら、元の大きさに
  tabbar?.addEventListener('pointerdown', () => tabbar.classList.remove('is-min'));
  tabbar?.addEventListener('focusin', () => tabbar.classList.remove('is-min'));

  /* ---------- M3 の波紋: 押した場所から広がる（下のタブバーは、しずくと同じ大きさの中で） ---------- */
  const PRESSABLE = '.g-btn,.g-icon-btn,.g-nav a,.g-tabbar a,.g-tabs button,.g-link,.g-note,.g-repos a,.g-next:not(.is-soon),.g-more,.g-brand';
  document.addEventListener('pointerdown', (event) => {
    const target = event.target.closest?.(PRESSABLE);
    if (!target || reducedMotion.matches || event.button > 0) return;
    const host = target.querySelector(':scope > .g-tab-icon') || target;
    const rect = host.getBoundingClientRect();
    const size = Math.hypot(rect.width, rect.height) * 2;
    const ripple = element('span', 'g-ripple');
    ripple.style.cssText = `width:${size}px;height:${size}px;left:${event.clientX - rect.left - size / 2}px;top:${event.clientY - rect.top - size / 2}px`;
    host.append(ripple);
    const release = () => {
      ripple.classList.add('is-out');
      setTimeout(() => ripple.remove(), 320);
    };
    addEventListener('pointerup', release, {once: true});
    addEventListener('pointercancel', release, {once: true});
  });

  /* ---------- 画面に入るときに、そっと出てくる（リストは行が順に） ---------- */
  const reveals = [...document.querySelectorAll('.g-reveal')];
  if (reducedMotion.matches || !('IntersectionObserver' in window)) reveals.forEach((item) => item.classList.add('is-in'));
  else {
    const reveal = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const item = entry.target;
      item.classList.add('is-in');
      if (item.classList.contains('g-stagger')) riseItems(item.querySelector('.g-notes') || item);
      reveal.unobserve(item);
    }), {rootMargin: '0px 0px -8% 0px'});
    reveals.forEach((item) => reveal.observe(item));
  }
})();
