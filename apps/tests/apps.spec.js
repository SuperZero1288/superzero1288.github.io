const {test, expect} = require('@playwright/test');
const {AxeBuilder} = require('@axe-core/playwright');
const transparentPNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG9sAAAAASUVORK5CYII=', 'base64');

const runtimeErrors = new WeakMap();
test.beforeEach(async ({page}) => {
  const errors = [];
  runtimeErrors.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(async ({page}) => {
  if (test.info().status === test.info().expectedStatus) expect(runtimeErrors.get(page)).toEqual([]);
});
// 外のサービス（フォントなど）にはつながず、画像は透明な1pxに置きかえる
async function mockNetwork(page) {
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
    if (route.request().resourceType() === 'image') return route.fulfill({status: 200, contentType: 'image/png', body: transparentPNG});
    return route.abort('blockedbyclient');
  });
}

async function ready(page, url) {
  await page.goto(url);
  await expect(page.locator('#siteLoader')).toHaveCount(0);
}

async function audit(page) {
  // Give view-enter transitions time to finish before measuring color contrast.
  await page.waitForTimeout(250);
  // Wait for finite transitions (for example the toolbar fading as the page scrolls); looping decorations are ignored.
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running'
    || animation.effect?.getTiming().iterations === Infinity), null, {timeout: 3000}).catch(() => {});
  const result = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return result.violations.map((item) => ({id: item.id, targets: item.nodes.map((node) => node.target)}));
}

// 名前だけのカード: 長い名前でも、カードの外へはみ出さない（狭い画面や、文字の幅が違う環境でも）
async function expectFeatureTitlesInside(page) {
  expect(await page.locator('.fl-feature').evaluateAll((items) => items.filter((item) => {
    const card = item.getBoundingClientRect();
    const title = item.querySelector('h3').getBoundingClientRect();
    return title.right > card.right - parseFloat(getComputedStyle(item).paddingRight) + 0.5;
  }).map((item) => item.textContent))).toEqual([]);
}

async function expectNoHorizontalOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

/* ===== 配布アプリ（/apps/）と F Launcher のページ（/f-launcher/） ===== */
test('the right menu opens the app list, which lists F Launcher by its icon and name', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  await page.locator('#rightTab').click();
  await page.locator('#rightSheet a[href="/apps/"]').click();
  await expect(page).toHaveURL(/\/apps\/$/);
  await expect(page.locator('#siteLoader')).toHaveCount(0);
  await expect(page.locator('h1')).toHaveText('配布アプリ');
  // リストの行は、アイコンと名前だけ。くわしい情報は閉じている
  const card = page.locator('#fLauncherCard');
  await expect(card).toHaveJSProperty('tagName', 'BUTTON');
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  // ストアのように、アイコン・名前・ひとこと・種類と、右に「詳細」のボタン
  await expect(card.locator('.app-name')).toHaveText('F Launcher');
  await expect(card.locator('.app-sub')).toHaveText('自分らしく整える、穏やかなホーム画面');
  await expect(card.locator('.app-meta')).toHaveText('Android・ホームアプリ');
  await expect(card.locator('.app-get')).toHaveText('詳細');
  await expect(card.locator('.app-icon')).toBeVisible();
  await expect(page.locator('#fLauncherDetail')).toBeHidden();
  expect(await page.locator('html').getAttribute('data-world')).toBeNull();
  expect(await audit(page)).toEqual([]);
});

test('choosing F Launcher opens its details below and turns the app list into its calm M3E world of floating shapes', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/apps/');
  const html = page.locator('html');
  const world = page.locator('#flWorld');
  const card = page.locator('#fLauncherCard');
  const detail = page.locator('#fLauncherDetail');
  const preview = page.locator('#appPreview');
  const surface = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  // 選んでも、選んだ行より上の部品の位置と大きさは変わらない（行は下へのびる）
  const boxes = () => page.evaluate(() => ['.apps-hero', '.page-title', '.page-lead', '.page-actions .btn', '.card-title', '#fLauncherCard'].map((selector) => {
    const rect = document.querySelector(selector).getBoundingClientRect();
    return [selector, Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)];
  }));
  // 書体と太さ（世界に入っても、いつものまま）
  const TYPE = ['.page-title', '.page-lead', '.card-title', '.card-sub', '#fLauncherCard .app-name', '#fLauncherCard .app-sub', '#fLauncherCard .app-meta'];
  const type = () => page.evaluate((selectors) => selectors.map((selector) => { const style = getComputedStyle(document.querySelector(selector)); return `${selector}: ${style.fontFamily} ${style.fontWeight}`; }), TYPE);
  const typeBefore = await type();
  const before = await surface();
  const layout = await boxes();
  const closedHeight = (await page.locator('#fLauncherItem').boundingBox()).height;
  await expect(world).toBeHidden();

  // カーソルを乗せただけでは変わらない（押すと選ぶ）
  const box = await card.boundingBox();
  await page.mouse.move(box.x + 140, box.y + box.height / 2);
  await page.waitForTimeout(250);
  await expect(html).not.toHaveAttribute('data-world', /.+/);

  await page.mouse.click(box.x + 140, box.y + box.height / 2);
  // 上から波が押し寄せて、波が通ったところから F Launcher のテーマに置きかわる（View Transitions）
  await expect(html).toHaveClass(/fl-wave/);
  await expect(card).toHaveAttribute('aria-expanded', 'true');
  await expect(html).toHaveAttribute('data-world', 'f');
  await expect(world).toBeVisible();
  await expect(html).not.toHaveClass(/fl-wave/);
  // 行が下へのびて、情報（対応OS・価格・バージョン）・見本・説明と、F Launcher のページを開くボタンが出る
  await expect(detail).toBeVisible();
  await expect.poll(async () => (await page.locator('#fLauncherItem').boundingBox()).height).toBeGreaterThan(closedHeight + 300);
  await expect(detail.locator('.app-facts dt')).toHaveText(['対応OS', '価格', 'バージョン']);
  await expect(detail.locator('.app-facts dd')).toHaveText(['Android 4.4〜Android 17', '無料', '未公開']);
  await expect(detail.getByRole('link', {name: /F Launcher のページを開く/})).toHaveAttribute('href', '/f-launcher/');
  // 色・角丸・面は F Launcher（M3E）のものに変わり、書体と太さはいつものまま（すべて太字）
  await expect.poll(surface).toBe('rgb(0, 0, 0)');
  await expect(page.locator('.content-screen')).toHaveCSS('border-top-left-radius', '32px');
  await expect(page.locator('#fLauncherItem')).toHaveCSS('border-top-left-radius', '28px');
  expect(await type()).toEqual(typeBefore);
  expect(await page.locator('.page-lead, .card-sub, #fLauncherItem :is(.app-sub, .app-meta, .app-desc, .app-facts dd, .app-get)').evaluateAll((elements) => elements.map((element) => Number(getComputedStyle(element).fontWeight)).filter((weight) => weight < 700))).toEqual([]);
  expect(await page.locator('.page-title').evaluate((element) => getComputedStyle(element).fontFamily)).not.toContain('Google Sans Flex');
  expect(await boxes()).toEqual(layout);
  // 見出しにはカードの面を付けない
  expect(await page.locator('.apps-hero').evaluate((element) => getComputedStyle(element, '::before').content)).toBe('none');
  // 後ろは落ち着いた黒い背景に、アイコンやウィジェットの形が浮かぶだけ（ステータスバーや壁紙の図形はない）
  await expect(world).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(world.locator('.fl-status, .fl-wall, .fl-space, .fl-shape')).toHaveCount(0);
  expect(await world.locator('.fl-float-icon').count()).toBeGreaterThanOrEqual(6);
  expect(await world.locator('.fl-float-pill, .fl-float-ring, .fl-float-apps').count()).toBeGreaterThanOrEqual(4);
  await expect(world.locator('.fl-float').first()).toHaveCSS('opacity', '1');
  // 文字は使わない
  expect(await world.evaluate((element) => element.textContent.trim())).toBe('');
  expect(await preview.evaluate((element) => element.textContent.trim())).toBe('');
  // 浮かぶアイコンは、ときどき M3E の別の形へ変わる
  const shapes = () => world.locator('.fl-float-icon').evaluateAll((elements) => elements.map((element) => element.style.getPropertyValue('--shape')).join());
  const firstShapes = await shapes();
  await expect.poll(shapes, {timeout: 8000}).not.toBe(firstShapes);
  // 見本のスマホは、テンプレート・アイコンの並びが自動でランダムに入れかわる
  await expect.poll(() => preview.evaluate((element) => element.querySelector('.fl-space').dataset.template), {timeout: 8000}).not.toBe('deck');
  await expect.poll(() => preview.evaluate((element) => [...element.querySelectorAll('.fl-lower-grid > *')].some((item) => item.style.gridArea)), {timeout: 8000}).toBe(true);
  expect(await audit(page)).toEqual([]);

  // もう一度押すと閉じて、いつものテーマに戻る
  await page.mouse.click(box.x + 140, box.y + box.height / 2);
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await expect(html).not.toHaveAttribute('data-world', /.+/);
  await expect(world).toBeHidden();
  await expect(detail).toBeHidden();
  await expect.poll(surface).toBe(before);
  expect(await boxes()).toEqual(layout);

  // キーボード: Enter で開き、Esc で閉じる
  await card.focus();
  await page.keyboard.press('Enter');
  await expect(html).toHaveAttribute('data-world', 'f');
  await expect(detail.getByRole('link', {name: /F Launcher のページを開く/})).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(preview).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await expect(html).not.toHaveAttribute('data-world', /.+/);
});

test('on phones, tapping F Launcher opens its details and the home screen preview', async ({browser}) => {
  const context = await browser.newContext({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true});
  const page = await context.newPage();
  await mockNetwork(page);
  await ready(page, '/apps/');
  await page.locator('#fLauncherCard').dispatchEvent('pointerenter', {pointerType: 'touch'});
  await page.waitForTimeout(250);
  await expect(page.locator('html')).not.toHaveAttribute('data-world', /.+/);
  await expectNoHorizontalOverflow(page);
  await page.locator('#fLauncherCard').tap();
  await expect(page.locator('html')).toHaveAttribute('data-world', 'f');
  const preview = page.locator('#appPreview');
  await expect(preview).toBeVisible();
  await expect.poll(async () => (await preview.boundingBox()).height).toBeGreaterThan(400);
  const rect = await preview.boundingBox();
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(390);
  await expect(page.getByRole('link', {name: /F Launcher のページを開く/})).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(await audit(page)).toEqual([]);
  await context.close();
});

test('the second space and the icon area keep square cells: 1x1, 2x2 and 3x3 widgets are squares', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await mockNetwork(page);
  await ready(page, '/f-launcher/');
  const phone = page.locator('#flPhone');
  const ratio = (selector) => phone.locator(selector).evaluate((element) => { const rect = element.getBoundingClientRect(); return Math.round((rect.width / rect.height) * 100) / 100; });
  const use = (template) => phone.evaluate((element, name) => { element.querySelector('.fl-space').dataset.template = name; }, template);
  await expect(phone.locator('.fl-space')).toHaveAttribute('data-template', 'deck');
  for (const selector of ['.fl-t-c1', '.fl-t-c2', '.fl-t-c3', '.fl-t-c4', '.fl-apps']) expect(await ratio(selector), selector).toBeCloseTo(1, 1);
  // 2x1 は横長の帯
  for (const selector of ['.fl-weather', '.fl-ai']) expect(await ratio(selector), selector).toBeGreaterThan(1.9);
  await use('bedside');
  for (const selector of ['.fl-t-bed', '.fl-t-b1', '.fl-t-b2', '.fl-t-b3']) expect(await ratio(selector), selector).toBeCloseTo(1, 1);
  await use('clock');
  for (const selector of ['.fl-t-r1', '.fl-t-r2']) expect(await ratio(selector), selector).toBeCloseTo(1, 1);
  expect(await ratio('.fl-t-face')).toBeCloseTo(1.5, 1);
  // 新しいテンプレートがそろっている
  expect(await phone.locator('.fl-template').evaluateAll((elements) => elements.map((element) => element.className.replace('fl-template fl-tpl-', '')))).toEqual(['deck', 'blank', 'clock', 'stripe', 'bedside', 'three', 'radial', 'dot']);
});

test('the icons are rearranged at random, only inside their own half of the home screen', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/f-launcher/');
  const phone = page.locator('#flPhone');
  await expect.poll(() => phone.evaluate((element) => [...element.querySelectorAll('.fl-lower-grid > *')].some((item) => item.style.gridArea)), {timeout: 8000}).toBe(true);
  await page.waitForTimeout(500);
  await phone.click();
  await expect(phone).toHaveAttribute('aria-label', /止めています/);
  await page.waitForTimeout(500);
  const result = await phone.evaluate((element) => {
    const box = (node) => node.getBoundingClientRect();
    const lower = box(element.querySelector('.fl-lower'));
    const space = box(element.querySelector('.fl-space'));
    const items = [...element.querySelectorAll('.fl-lower-grid > *')].map(box);
    const inside = items.every((rect) => rect.left >= lower.left - 1 && rect.right <= lower.right + 1 && rect.top >= lower.top - 1 && rect.bottom <= lower.bottom + 1);
    const overlap = items.some((a, i) => items.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
    return {inside, overlap, separate: lower.top >= space.bottom};
  });
  expect(result).toEqual({inside: true, overlap: false, separate: true});
});

for (const width of [320, 1440]) {
  test(`the F Launcher page is its own M3E homepage and its home screen customizes itself at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    await mockNetwork(page);
    await ready(page, '/apps/');
    await page.locator('#fLauncherCard').click();
    await page.getByRole('link', {name: /F Launcher のページを開く/}).click();
    await expect(page).toHaveURL(/\/f-launcher\/$/);
    expect(new URL(page.url()).pathname).toBe('/f-launcher/');
    await expect(page.locator('h1')).toHaveText('F Launcher');
    await expect(page.locator('.fl-tagline')).toHaveText('自分らしく整える、穏やかなホーム画面');
    // サイトのツールバーやテーマ・タグは使わない
    await expect(page.locator('#toolbar')).toHaveCount(0);
    await expect(page.locator('.md-assist-chip, .app-chip')).toHaveCount(0);
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)');
    // まだ配布していないので、ダウンロードは押せない
    await expect(page.getByRole('button', {name: /ダウンロード/})).toBeDisabled();
    // 主な機能は名前だけ（説明の文章は置かない）
    await expect(page.locator('.fl-feature h3').first()).toHaveText('セカンドスペース');
    await expect(page.locator('.fl-feature p')).toHaveCount(0);
    await expectFeatureTitlesInside(page);
    // 文字はすべて太字
    expect(await page.locator('h1, .fl-tagline, .fl-lead, .fl-feature h3, .fl-section-label, .fl-intro :is(h2, p), .fl-spec :is(dt, dd), .fl-actions :is(a, button), .fl-appbar a, .fl-footer').evaluateAll((elements) => elements.filter((element) => Number(getComputedStyle(element).fontWeight) < 700).map((element) => element.textContent.trim()))).toEqual([]);
    // 配布情報は、対応OS・バージョン・価格だけ
    await expect(page.locator('.fl-spec dt')).toHaveText(['対応OS', 'バージョン', '価格']);
    await expect(page.locator('.fl-spec dd')).toHaveText(['Android 4.4〜Android 17', '未公開', '無料']);
    // ホーム画面の見本: 文字は使わず、下の操作部品もない。カメラはパンチホール（丸）
    const phone = page.locator('#flPhone');
    expect(await phone.evaluate((element) => element.textContent.trim())).toBe('');
    await expect(page.locator('#flNow, #flAutoplay, input[name="flTemplate"], input[name="flStyle"]')).toHaveCount(0);
    const punch = await phone.locator('.fl-phone-punch').evaluate((element) => { const rect = element.getBoundingClientRect(); return [Math.round(rect.width), Math.round(rect.height), getComputedStyle(element).borderTopLeftRadius]; });
    expect(punch[0]).toBe(punch[1]);
    expect(punch[2]).toBe('50%');
    // 壁紙・テーマ・テンプレート・アイコンの並びが、それぞれ自動でランダムに入れかわる
    const state = (name) => phone.evaluate((element, key) => (key === 'template' ? element.querySelector('.fl-space').dataset.template : element.dataset[key]), name);
    await expect.poll(() => state('template'), {timeout: 8000}).not.toBe('deck');
    await expect.poll(() => state('style'), {timeout: 12000}).not.toBe('material');
    await expect.poll(() => state('wall'), {timeout: 14000}).not.toBe('puffy');
    // 自動で動き続けるので、見本を押すと止まる（もう一度押すと動く）
    await phone.click();
    await expect(phone).toHaveAttribute('aria-label', /止めています/);
    const snapshot = () => phone.evaluate((element) => `${element.dataset.wall}/${element.dataset.style}/${element.querySelector('.fl-space').dataset.template}/${[...element.querySelectorAll('.fl-lower-grid > *, .fl-dock > *')].map((item) => item.style.gridArea).join()}`);
    const paused = await snapshot();
    await page.waitForTimeout(5500);
    expect(await snapshot()).toBe(paused);
    await expectNoHorizontalOverflow(page);
    expect(await audit(page)).toEqual([]);
    await page.getByRole('navigation', {name: 'ほかのページ'}).getByRole('link', {name: '配布アプリ'}).click();
    await expect(page).toHaveURL(/\/apps\/$/);
    await expect(page.locator('html')).not.toHaveAttribute('data-world', /.+/);
  });
}

test('choosing DroidHub opens its details and turns the app list into its green world, and only one app opens at a time', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/apps/');
  const html = page.locator('html');
  const surface = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const fCard = page.locator('#fLauncherCard');
  const card = page.locator('#droidHubCard');
  const detail = page.locator('#droidHubDetail');
  const world = page.locator('#dhWorld');
  const preview = page.locator('#dhPreview');
  // 行は、アイコンと名前だけ
  await expect(card.locator('.app-name')).toHaveText('DroidHub');
  await expect(card.locator('.app-meta')).toHaveText('Windows・開発ツール');
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await expect(detail).toBeHidden();

  await card.click();
  await expect(card).toHaveAttribute('aria-expanded', 'true');
  await expect(html).toHaveAttribute('data-world', 'dh');
  await expect(world).toBeVisible();
  await expect(page.locator('#flWorld')).toBeHidden();
  await expect(detail).toBeVisible();
  await expect(detail.locator('.app-facts dt')).toHaveText(['対応OS', '価格', 'バージョン']);
  await expect(detail.locator('.app-facts dd')).toHaveText(['Windows', '無料', '未公開']);
  await expect(detail.getByRole('link', {name: /DroidHub のページを開く/})).toHaveAttribute('href', '/droidhub/');
  // DroidHub の画面と同じ色（深い緑の黒・ミントのタイトル）
  await expect.poll(surface).toBe('rgb(15, 21, 19)');
  await expect(page.locator('.page-title')).toHaveCSS('color', 'rgb(91, 219, 174)');
  await expect(page.locator('.apps-hero .eyebrow-swap.is-dh')).toHaveCSS('opacity', '1');
  // 後ろの世界と見本には文字を使わない。見本は自動で動く
  expect(await world.evaluate((element) => element.textContent.trim())).toBe('');
  expect(await preview.evaluate((element) => element.textContent.trim())).toBe('');
  await expect.poll(() => preview.evaluate((element) => element.dataset.screen), {timeout: 8000}).toBe('1');
  expect(await audit(page)).toEqual([]);

  // F Launcher を選ぶと、DroidHub は閉じて F Launcher の世界になる
  await fCard.click();
  await expect(fCard).toHaveAttribute('aria-expanded', 'true');
  await expect(card).toHaveAttribute('aria-expanded', 'false');
  await expect(html).toHaveAttribute('data-world', 'f');
  await expect(page.locator('#flWorld')).toBeVisible();
  await expect(world).toBeHidden();
  await expect(detail).toBeHidden();
  await expect.poll(surface).toBe('rgb(0, 0, 0)');
  await fCard.click();
  await expect(html).not.toHaveAttribute('data-world', /.+/);
  await expect(page.locator('.fl-world.is-on')).toHaveCount(0);
});

test('pressing a row in the app list gives immediate feedback before the theme changes', async ({page}) => {
  // 対応する端末で震えるかを確かめるため、振動の呼び出しを記録する
  await page.addInitScript(() => { window.vibrations = []; navigator.vibrate = (pattern) => { window.vibrations.push(pattern); return true; }; });
  await mockNetwork(page);
  await ready(page, '/apps/');
  const card = page.locator('#fLauncherCard');
  const box = await card.boundingBox();
  await page.mouse.move(box.x + 200, box.y + box.height / 2);
  await page.mouse.down();
  // 押した瞬間: 行が沈み、押した場所から波紋が広がる
  await expect(card).toHaveClass(/is-pressed/);
  await expect(card.locator('.app-ripple')).toHaveCount(1);
  expect(await card.locator('.app-ripple').evaluate((element) => [element.style.getPropertyValue('--rx'), element.style.getPropertyValue('--ry')])).toEqual(['200px', `${Math.round(box.height / 2)}px`]);
  await expect.poll(() => card.evaluate((element) => getComputedStyle(element).scale)).not.toBe('1');
  await page.mouse.up();
  // 離すと: アイコンが弾み、「詳細」のボタンが少しつぶれ、短く震える。そのあとでテーマが波で変わる
  await expect(card).not.toHaveClass(/is-pressed/);
  await expect(card.locator('.app-icon')).toHaveClass(/is-bump/);
  await expect(card.locator('.app-get')).toHaveClass(/is-bump/);
  expect(await page.evaluate(() => window.vibrations)).toEqual([12]);
  await expect(page.locator('html')).toHaveAttribute('data-world', 'f');
  await expect(card.locator('.app-ripple')).toHaveCount(0);
  await expect(card.locator('.app-icon')).not.toHaveClass(/is-bump/);
  // キーボードで押したときも、行の真ん中から波紋が出る
  await page.locator('#droidHubCard').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#droidHubCard .app-ripple')).toHaveCount(1);
  await expect(page.locator('html')).toHaveAttribute('data-world', 'dh');
});

test('while the wave runs, the tapped row stays in place and the page cannot be scrolled', async ({page}) => {
  // 上の行が閉じた分だけ上へスクロールできる高さの画面（スクロールできる分が足りないときは、行は上へ動く）
  await page.setViewportSize({width: 1440, height: 520});
  await mockNetwork(page);
  await ready(page, '/apps/');
  const html = page.locator('html');
  // F Launcher を開いてから下へスクロールし、DroidHub を押す（上の F Launcher は閉じる）
  await page.locator('#fLauncherCard').click();
  await expect(html).toHaveAttribute('data-world', 'f');
  await expect(html).not.toHaveClass(/fl-lock/);
  // 開いている F Launcher の詳細が画面の上に見えていて、DroidHub の行が画面の下にある
  await page.evaluate(() => document.getElementById('droidHubCard').scrollIntoView({block: 'end', behavior: 'instant'}));
  await expect.poll(() => page.locator('#fLauncherDetail').evaluate((element) => Math.round(element.getBoundingClientRect().bottom))).toBeGreaterThan(200);
  const card = page.locator('#droidHubCard');
  const top = () => card.evaluate((element) => Math.round(element.getBoundingClientRect().top));
  const before = await top();
  const box = await card.boundingBox();
  await page.mouse.click(box.x + 140, box.y + box.height / 2);
  // 演出のあいだはスクロールできない（ホイール・タッチ・キーを止め、ページのスクロールも止める）
  await expect(html).toHaveClass(/fl-lock/);
  expect(await page.evaluate(() => [
    getComputedStyle(document.documentElement).overflowY,
    !window.dispatchEvent(new WheelEvent('wheel', {deltaY: 300, cancelable: true})),
    !window.dispatchEvent(new KeyboardEvent('keydown', {key: 'PageDown', cancelable: true})),
  ])).toEqual(['hidden', true, true]);
  await page.mouse.wheel(0, 600);
  await expect(html).toHaveAttribute('data-world', 'dh');
  await expect(html).not.toHaveClass(/fl-wave/);
  await expect(html).not.toHaveClass(/fl-lock/);
  // 押した行は、押したときと同じ場所にある（上の行が閉じても動かない）
  expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(2);
  await expect(page.locator('#fLauncherCard')).toHaveAttribute('aria-expanded', 'false');
  // 演出が終わったら、またスクロールできる
  const scrolled = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(scrolled);
});

for (const width of [320, 1440]) {
  test(`the DroidHub page uses the colors of the app and its window preview runs by itself at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    await mockNetwork(page);
    await ready(page, '/apps/');
    await page.locator('#droidHubCard').click();
    await page.getByRole('link', {name: /DroidHub のページを開く/}).click();
    await expect(page).toHaveURL(/\/droidhub\/$/);
    await expect(page.locator('h1')).toHaveText('DroidHub');
    await expect(page.locator('#toolbar')).toHaveCount(0);
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(15, 21, 19)');
    await expect(page.getByRole('button', {name: 'ダウンロード（準備中）'})).toBeDisabled();
    await expect(page.locator('.fl-feature h3').first()).toHaveText('エミュレーターの作成・起動・管理');
    await expect(page.locator('.fl-feature p')).toHaveCount(0);
    await expectFeatureTitlesInside(page);
    // 文字はすべて太字
    expect(await page.locator('h1, .fl-tagline, .fl-lead, .fl-feature h3, .fl-section-label, .fl-intro :is(h2, p), .fl-spec :is(dt, dd), .fl-actions :is(a, button), .fl-appbar a, .fl-footer').evaluateAll((elements) => elements.filter((element) => Number(getComputedStyle(element).fontWeight) < 700).map((element) => element.textContent.trim()))).toEqual([]);
    // 配布情報は、対応OS（Windows のみ）・バージョン・価格だけ
    await expect(page.locator('.fl-spec dt')).toHaveText(['対応OS', 'バージョン', '価格']);
    await expect(page.locator('.fl-spec dd')).toHaveText(['Windows', '未公開', '無料']);
    // 画面の見本: 文字は使わず、ダウンロード・端末の起動と画面・ナビゲーションが自動で動く
    const demo = page.locator('#dhDemo');
    expect(await demo.evaluate((element) => element.textContent.trim())).toBe('');
    await expect.poll(() => demo.evaluate((element) => element.dataset.screen), {timeout: 8000}).toBe('1');
    await expect.poll(() => demo.evaluate((element) => element.dataset.stage), {timeout: 14000}).not.toBe('0');
    await expect.poll(() => demo.evaluate((element) => element.dataset.rail), {timeout: 12000}).toBe('1');
    // 見本を押すと止まる
    await demo.click();
    await expect(demo).toHaveAttribute('aria-label', /止めています/);
    const snapshot = () => demo.evaluate((element) => `${element.dataset.stage}/${element.dataset.rail}/${element.dataset.screen}/${element.dataset.mirror}/${element.style.getPropertyValue('--dl')}/${[...element.querySelectorAll('.dh-card.is-device')].map((device) => device.dataset.run).join('')}`);
    const paused = await snapshot();
    await page.waitForTimeout(5500);
    expect(await snapshot()).toBe(paused);
    await expectNoHorizontalOverflow(page);
    expect(await audit(page)).toEqual([]);
    await page.getByRole('navigation', {name: 'ほかのページ'}).getByRole('link', {name: '配布アプリ'}).click();
    await expect(page).toHaveURL(/\/apps\/$/);
    await expect(page.locator('html')).not.toHaveAttribute('data-world', /.+/);
  });
}

test('with reduced motion, the DroidHub window preview starts paused', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await mockNetwork(page);
  await ready(page, '/droidhub/');
  await expect(page.locator('#dhDemo')).toHaveAttribute('aria-label', /止めています/);
});

test('the old F Launcher address moves to /f-launcher/', async ({page}) => {
  await mockNetwork(page);
  await page.goto('/apps/f-launcher/');
  await expect(page).toHaveURL(/\/f-launcher\/$/);
  expect(new URL(page.url()).pathname).toBe('/f-launcher/');
  await expect(page.locator('h1')).toHaveText('F Launcher');
});

test('the icons follow the theme of the F Launcher home screen', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await mockNetwork(page);
  await ready(page, '/f-launcher/');
  const phone = page.locator('#flPhone');
  const icon = phone.locator('.fl-lower-grid > .fl-icon').first();
  const look = () => icon.evaluate((element) => [getComputedStyle(element).borderTopLeftRadius, getComputedStyle(element).backgroundColor]);
  const material = await look();
  expect(material[0]).toBe('50%');
  await phone.evaluate((element) => { element.dataset.style = 'glass'; });
  await expect.poll(look).not.toEqual(material);
  await expect.poll(async () => (await look())[0]).toBe('26%');
});

test('with reduced motion, the F Launcher home screen starts paused', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await mockNetwork(page);
  await ready(page, '/f-launcher/');
  await expect(page.locator('#flPhone')).toHaveAttribute('aria-label', /止めています/);
});

test('the app list keeps its own look after the gadget homepage', async ({page}) => {
  await page.emulateMedia({colorScheme: 'dark'});
  await page.addInitScript(() => {
    sessionStorage.setItem('zero-home', 'g');
    localStorage.setItem('zero-gadget-theme', 'light');
  });
  await mockNetwork(page);
  await ready(page, '/apps/');
  await expect(page.locator('html')).not.toHaveClass(/g-look/);
  // ダーク/ライトも、/v/ と同じ設定のまま（ガジェット向けの設定は使わない）
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#hueButton')).toBeVisible();
  await expect(page.locator('#toolbar a[data-home]')).toHaveAttribute('href', '/g/');
});

test('the app pages lead back to the homepage the visitor came from', async ({page}) => {
  await mockNetwork(page);
  for (const home of ['/g/', '/v/']) {
    await ready(page, home);
    for (const url of ['/f-launcher/', '/droidhub/']) {
      await ready(page, url);
      await expect(page.locator('.fl-footer a[data-home]')).toHaveAttribute('href', home);
    }
  }
});
