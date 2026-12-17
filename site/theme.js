// 描画の前に、見た目とダーク/ライト・テーマカラーを決めます（<head>で、CSS の <link> のあとに同期的に読み込みます）。
//
// 下のページ（リンク集・note記事・アセット配布・404）は、来たほうのトップページの見た目で表示します。
// アドレスは同じまま、VRChat向け（/v/）とガジェット向け（/g/）の CSS を両方読み込んでおき、使わないほうを止めます。
//   1. アドレスに ?g か ?v が付いていれば、その見た目（このタブで覚える）
//   2. 404 で、アドレスが /g/… か /v/… なら、その見た目（このタブで覚える）
//   3. このタブで最後に開いたトップページ（sessionStorage の zero-home。/v/ と /g/ が入れる）
//   4. どれもなければ VRChat向け
// 見た目ごとの CSS とフォントは <link data-look="v|g">。<link data-look> がないページ（/v/・/apps/ など）は、今までどおり。
(() => {
  const root = document.documentElement;
  root.classList.add('js');
  const HOME_KEY = 'zero-home';
  const looks = document.querySelectorAll('link[data-look]');
  let look = 'v';
  if (looks.length) {
    const params = new URLSearchParams(location.search);
    const asked = params.has('g') ? 'g' : params.has('v') ? 'v' : '';
    const fromPath = (location.pathname.match(/^\/([gv])\//) || [])[1] || '';
    let saved = null;
    try { saved = sessionStorage.getItem(HOME_KEY); } catch {}
    look = asked || fromPath || (saved === 'g' ? 'g' : 'v');
    if (asked || fromPath) { try { sessionStorage.setItem(HOME_KEY, look); } catch {} }
    // CSS はこのスクリプトより前に読み終わっているので、ここで切り替えれば、ちらつかない
    looks.forEach((link) => { link.media = link.dataset.look === look ? 'all' : 'not all'; });
    if (look === 'g') root.classList.add('g-look');
  }

  if (look === 'g') {
    // ガジェット向け: /g/ と同じ保存場所。選んだことがなければダーク
    let theme = null;
    try { theme = localStorage.getItem('zero-gadget-theme'); } catch {}
    root.dataset.theme = theme === 'light' ? 'light' : 'dark';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f7f9ff' : '#101418');
    return;
  }
  try {
    const saved = JSON.parse(localStorage.getItem('zero-next-appearance') || '{}');
    // 選んだことがなければ、ダークから始める（右上のボタンでライトにでき、選んだものは保存される）
    root.dataset.theme = saved.mode === 'light' ? 'light' : 'dark';
    if (typeof saved.hue === 'number') root.style.setProperty('--h', saved.hue);
  } catch {
    root.dataset.theme = 'dark';
  }
})();
