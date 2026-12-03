// ぜろくんでんせつ — ガジェット向けのトップページ（/g/）の動き
//  - ダーク/ライトの切り替え（選んだものはこの端末に保存。最初は端末の設定に合わせる）
//  - 内容は VRChat向けのページ（/v/）と同じファイルから読む:
//      ひとこと（content/hero-messages.txt）・PC環境とスマホ布陣（content/profile-*.txt）・
//      note記事（blog/articles.json）・GitHub の更新（blog/latest-links.json）
//    読めないときは、ページに書いてある内容をそのまま使う
//  - この端末について（ブラウザが公開している情報だけ）
//  - 更新のタブ、上のバー（スクロールで面が付く・今いる場所を示す）、画面に入るときのフェード
(() => {
  'use strict';
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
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
  };
  toggle.addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
    try { localStorage.setItem(THEME_KEY, root.dataset.theme); } catch {}
    showTheme();
    renderDevice();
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

  /* ---------- 更新のタブ（左右の矢印キーでも切り替え） ---------- */
  const tabs = [...document.querySelectorAll('.g-tabs [role="tab"]')];
  const selectTab = (tab, focus) => {
    tabs.forEach((item) => {
      const selected = item === tab;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      $(item.getAttribute('aria-controls')).hidden = !selected;
    });
    if (focus) tab.focus();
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

  /* ---------- 上のバー: スクロールすると面が付き、今いるセクションを示す ---------- */
  const top = $('top');
  const onScroll = () => top.classList.toggle('is-scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, {passive: true});
  onScroll();
  const navLinks = [...document.querySelectorAll('.g-nav a')];
  if ('IntersectionObserver' in window) {
    const sections = navLinks.map((link) => document.querySelector(link.getAttribute('href'))).filter(Boolean);
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        navLinks.forEach((link) => {
          if (link.getAttribute('href') === `#${entry.target.id}`) link.setAttribute('aria-current', 'true');
          else link.removeAttribute('aria-current');
        });
      });
    }, {rootMargin: '-45% 0px -50% 0px'});
    sections.forEach((section) => spy.observe(section));

    /* ---------- 画面に入るときに、そっと出てくる ---------- */
    const reveals = [...document.querySelectorAll('.g-reveal')];
    if (reducedMotion.matches) reveals.forEach((item) => item.classList.add('is-in'));
    else {
      const reveal = new IntersectionObserver((entries) => entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-in');
        reveal.unobserve(entry.target);
      }), {rootMargin: '0px 0px -8% 0px'});
      reveals.forEach((item) => reveal.observe(item));
    }
  } else {
    document.querySelectorAll('.g-reveal').forEach((item) => item.classList.add('is-in'));
  }
})();
