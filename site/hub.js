// ぜろくんでんせつ — いちばん上のページ（/）の動き
// スクロールしてカードが画面の真ん中に来ると、そのカードのページのテーマに変わる（ピックアップ）。
// いちばん上（見出しのあたり）では、2つを混ぜた見た目。カードが真ん中で止まる位置合わせは CSS のスクロールスナップ。
// キーボードでカードを選んだときは、そのカードを画面の真ん中へ動かす。
(() => {
  'use strict';
  const root = document.documentElement;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const cards = [...document.querySelectorAll('[data-hub-target]')];
  const COLORS = {mix: '#121113', v: '#1c1617', g: '#0b0c0e'};
  const apply = (theme) => {
    if (root.dataset.hub === theme) return;
    root.dataset.hub = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', COLORS[theme]);
  };
  // 画面の真ん中にいちばん近いカードを選ぶ。どのカードも真ん中から離れていれば、混ぜた見た目
  const pick = () => {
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
  pick();
  // キーボードで選んだカードは、画面の真ん中へ
  cards.forEach((card) => card.addEventListener('focus', () => {
    if (!card.matches(':focus-visible')) return;
    card.scrollIntoView({block: 'center', behavior: reducedMotion.matches ? 'instant' : 'smooth'});
  }));
  // 戻るボタンで戻ってきたときも、今の位置で選び直す
  addEventListener('pageshow', pick);
})();
