// 描画の前に、保存したダーク/ライトとテーマカラーを反映します（<head>で同期的に読み込みます）。
document.documentElement.classList.add('js');
try {
  const saved = JSON.parse(localStorage.getItem('zero-next-appearance') || '{}');
  // 選んだことがなければ、ダークから始める（右上のボタンでライトにでき、選んだものは保存される）
  document.documentElement.dataset.theme = saved.mode === 'light' ? 'light' : 'dark';
  if (typeof saved.hue === 'number') document.documentElement.style.setProperty('--h', saved.hue);
} catch {
  document.documentElement.dataset.theme = 'dark';
}
