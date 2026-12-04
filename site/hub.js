// ぜろくんでんせつ — いちばん上のページ（/）の動き
// 選んだカードのページのテーマに変わる。選び方は端末で違う。
//  - PC（カーソルのある端末）: カードにカーソルを当てる（キーボードで選ぶ）と、そのテーマに。離すと混ぜた見た目に戻る。
//    新しいテーマは、カーソルの場所から円で広がる（View Transitions）。通り過ぎただけでは変えない（少し待つ）。
//    切り替えのあいだはカーソルの出入りが正しく届かないので、終わってから本当の位置で決め直す。
//  - スマホ（指で操作する端末）: スクロールしてカードが画面の真ん中に来ると、そのテーマに（ピックアップ）。
//    いちばん上（見出しのあたり）では、混ぜた見た目。カードが真ん中で止まる位置合わせは CSS のスクロールスナップ。
//    キーボードでカードを選んだときは、そのカードを画面の真ん中へ動かす。
(() => {
  'use strict';
  const root = document.documentElement;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  // hub.css の「スマホ」と同じ条件
  const touchScreen = matchMedia('(hover: none) and (pointer: coarse)');
  const cards = [...document.querySelectorAll('[data-hub-target]')];
  const COLORS = {mix: '#121113', v: '#1c1617', g: '#0b0c0e'};
  const current = () => root.dataset.hub || 'mix';
  const apply = (theme) => {
    if (current() === theme) return;
    root.dataset.hub = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', COLORS[theme]);
  };
  const center = (card) => {
    const rect = card.getBoundingClientRect();
    return [rect.left + rect.width / 2, rect.top + rect.height / 2];
  };

  /* ---------- スマホ: 画面の真ん中にいちばん近いカードを選ぶ。どのカードも真ん中から離れていれば、混ぜた見た目 ---------- */
  const pick = () => {
    if (!touchScreen.matches) return;
    const middle = innerHeight / 2;
    let chosen = 'mix';
    let closest = Infinity;
    cards.forEach((card) => {
      const rect = card.getBoundingClientRect();
      const distance = Math.abs(rect.top + rect.height / 2 - middle);
      if (distance < rect.height / 2 + innerHeight * 0.12 && distance < closest) {
        closest = distance;
        chosen = card.dataset.hubTarget;
      }
    });
    apply(chosen);
  };
  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; pick(); });
  };
  addEventListener('scroll', schedule, {passive: true});
  addEventListener('resize', schedule, {passive: true});

  /* ---------- PC: カーソルを当てたカードを選ぶ ---------- */
  let desired = current();
  let running = null;
  let pointer = null;
  let origin = null;
  let timer = 0;
  const isMouse = (event) => event.pointerType === 'mouse' || event.pointerType === 'pen';
  // 今のテーマを、なってほしいテーマに合わせる（切り替えの途中なら、終わってから合わせる）
  const sync = () => {
    if (touchScreen.matches || running || desired === current()) return;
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
      if (touchScreen.matches || !isMouse(event)) return;
      origin = pointer = [event.clientX, event.clientY];
      if (running) return;
      want(card.dataset.hubTarget, 60);
    });
    card.addEventListener('pointerleave', (event) => {
      if (touchScreen.matches || !isMouse(event)) return;
      origin = pointer = [event.clientX, event.clientY];
      if (running || card.matches(':focus-visible')) return;
      want('mix', 140);
    });
    card.addEventListener('focus', () => {
      if (!card.matches(':focus-visible')) return;
      // スマホ: 選んだカードを画面の真ん中へ（テーマはスクロールで変わる）
      if (touchScreen.matches) {
        card.scrollIntoView({block: 'center', behavior: reducedMotion.matches ? 'instant' : 'smooth'});
        return;
      }
      // PC: カードの真ん中から
      origin = center(card);
      want(card.dataset.hubTarget, 0);
    });
    card.addEventListener('blur', () => {
      if (touchScreen.matches || card.matches(':hover')) return;
      origin = center(card);
      want('mix', 0);
    });
  });

  /* ---------- はじめ・端末の切り替え・戻るボタン ---------- */
  const reset = () => {
    clearTimeout(timer);
    desired = 'mix';
    apply('mix');
    pick();
  };
  // 画面の向きや、PC のタッチ操作などで「スマホ」かどうかが変わったら、混ぜた見た目から選び直す
  touchScreen.addEventListener('change', reset);
  // 戻るボタンで戻ってきたときも、混ぜた見た目から（スマホは今の位置で選び直す）
  addEventListener('pageshow', (event) => { if (event.persisted || touchScreen.matches) reset(); });
  pick();
})();
