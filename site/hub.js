// ぜろくんでんせつ — いちばん上のページ（/）の動き
// カードにカーソルを当てる（キーボードで選ぶ）と、ページがそのページのテーマに変わる。離すと混ぜた見た目に戻る。
// 新しいテーマは、カーソルの場所から円で広がる（View Transitions）。通り過ぎただけでは変えない（少し待つ）。
// 切り替えのあいだはカーソルの出入りが正しく届かないので、終わってから本当の位置で決め直す。
// スマホなど、カーソルのない端末では切り替えない（押すとそのままページを開く）。
(() => {
  'use strict';
  const root = document.documentElement;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const cards = [...document.querySelectorAll('[data-hub-target]')];
  const current = () => root.dataset.hub || 'mix';
  let desired = current();
  let running = null;
  let pointer = null;
  let origin = null;
  let timer = 0;
  const isMouse = (event) => event.pointerType === 'mouse' || event.pointerType === 'pen';
  const center = (card) => {
    const rect = card.getBoundingClientRect();
    return [rect.left + rect.width / 2, rect.top + rect.height / 2];
  };
  const apply = (theme) => {
    root.dataset.hub = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', {mix: '#f3f1f2', v: '#fdf0f2', g: '#0b0c0e'}[theme]);
  };
  // 今のテーマを、なってほしいテーマに合わせる（切り替えの途中なら、終わってから合わせる）
  const sync = () => {
    if (running || desired === current()) return;
    const next = desired;
    if (!document.startViewTransition || reducedMotion.matches || document.hidden) { apply(next); return; }
    const [x, y] = origin || [innerWidth / 2, innerHeight / 2];
    root.classList.add('hub-morph');
    const transition = document.startViewTransition(() => apply(next));
    running = transition;
    transition.ready.then(() => {
      const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      root.animate({clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`]},
        {duration: 520, easing: 'cubic-bezier(.05,.7,.1,1)', pseudoElement: '::view-transition-new(root)'});
    }).catch(() => {});
    transition.finished.catch(() => {}).finally(() => {
      root.classList.remove('hub-morph');
      running = null;
      // 切り替えのあいだにカーソルが動いていたら、本当の位置で決め直す
      if (pointer) {
        const focused = document.activeElement?.closest?.('[data-hub-target]');
        const hovered = document.elementFromPoint(pointer[0], pointer[1])?.closest('[data-hub-target]');
        const wanted = hovered?.dataset.hubTarget || (focused?.matches(':focus-visible') ? focused.dataset.hubTarget : 'mix');
        if (wanted !== desired) { clearTimeout(timer); desired = wanted; origin = pointer; }
      }
      sync();
    });
  };
  const want = (theme, delay) => {
    clearTimeout(timer);
    timer = setTimeout(() => { desired = theme; sync(); }, delay);
  };
  addEventListener('pointermove', (event) => { if (isMouse(event)) pointer = [event.clientX, event.clientY]; }, {passive: true});
  cards.forEach((card) => {
    card.addEventListener('pointerenter', (event) => {
      if (!isMouse(event)) return;
      origin = pointer = [event.clientX, event.clientY];
      if (running) return;
      want(card.dataset.hubTarget, 60);
    });
    card.addEventListener('pointerleave', (event) => {
      if (!isMouse(event)) return;
      origin = pointer = [event.clientX, event.clientY];
      if (running || card.matches(':focus-visible')) return;
      want('mix', 140);
    });
    // キーボードで選んだときは、カードの真ん中から
    card.addEventListener('focus', () => {
      if (!card.matches(':focus-visible')) return;
      origin = center(card);
      want(card.dataset.hubTarget, 0);
    });
    card.addEventListener('blur', () => {
      if (card.matches(':hover')) return;
      origin = center(card);
      want('mix', 0);
    });
  });
  // 戻るボタンで戻ってきたときは、混ぜた見た目から
  addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    clearTimeout(timer);
    desired = 'mix';
    apply('mix');
  });
})();
