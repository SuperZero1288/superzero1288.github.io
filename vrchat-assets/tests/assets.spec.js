const {test, expect} = require('@playwright/test');
const {AxeBuilder} = require('@axe-core/playwright');
const fs = require('node:fs');
const path = require('node:path');
const tree = require('./fixtures/catalog-tree.json');
const infos = require('./fixtures/catalog-infos.json');
const transparentPNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG9sAAAAASUVORK5CYII=', 'base64');
const assetCount = tree.tree.filter((entry) => entry.type === 'tree' && entry.path.endsWith('.ast')).length;
const assetPath = 'Avatar.cat/Aura.cat/Illusionary.ast';
const rootPath = path.resolve(__dirname, '..');

const runtimeErrors = new WeakMap();
test.beforeEach(async ({page}) => {
  const errors = [];
  runtimeErrors.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(async ({page}) => {
  if (test.info().status === test.info().expectedStatus) expect(runtimeErrors.get(page)).toEqual([]);
});
async function mockNetwork(page) {
  const state = {catalogStatus: 200, infoStatus: 200, delayedInfo: false, pending: [], infoBodies: {...infos}};
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(url.hostname)) return route.continue();
    if (url.hostname === 'api.github.com' && url.pathname.includes('/Zeroichiba-Workshop/git/trees/')) {
      return route.fulfill({status: state.catalogStatus, contentType: 'application/json', body: JSON.stringify(tree)});
    }
    if (url.hostname === 'raw.githubusercontent.com' && url.pathname.includes('/Zeroichiba-Workshop/main/')) {
      const name = decodeURIComponent(url.pathname.split('/Zeroichiba-Workshop/main/')[1]);
      if (name.endsWith('/info.txt')) {
        if (state.delayedInfo) await new Promise((resolve) => state.pending.push(resolve));
        return route.fulfill({status: state.infoStatus, contentType: 'text/plain; charset=utf-8', body: state.infoBodies[name] || ''});
      }
    }
    if (route.request().resourceType() === 'image') return route.fulfill({status: 200, contentType: 'image/png', body: transparentPNG});
    // Tests do not depend on external services, feeds, sound servers or API quotas.
    return route.abort('blockedbyclient');
  });
  return state;
}

async function ready(page, url = '/vrchat-assets/') {
  await page.goto(url);
  await expect(page.locator('#siteLoader')).toHaveCount(0);
  await expect(page.locator('#catalogFileList')).toHaveAttribute('aria-busy', 'false');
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

async function expectNoHorizontalOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

test('catalogue can be opened with Enter and Back restores the selected card', async ({page}) => {
  await mockNetwork(page);
  await ready(page);
  const category = page.locator('[data-open-category="Avatar.cat"]');
  await category.focus();
  await category.press('Enter');
  await expect(page.locator('[data-catalog-focus]').first()).toHaveText('Avatar');
  await expect(page.locator('[data-catalog-focus]').first()).toBeFocused();
  await page.locator('[data-open-category="Avatar.cat/Aura.cat"]').press('Enter');
  await expect(page.locator('[data-catalog-focus]').first()).toHaveText('Aura');
  const asset = page.locator(`[data-open-asset="${assetPath}"]`);
  await asset.press('Enter');
  await expect(page).toHaveURL(/\?asset=Avatar.cat%2FAura.cat%2FIllusionary.ast$/);
  await expect(page.locator('.catalog-detail h3')).toBeFocused();
  await expect(page.locator('.catalog-info-sections')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.catalog-dependency')).toHaveCount(5);
  const download = page.locator('.catalog-download-link');
  await expect(download).toHaveAttribute('target', '_blank');
  await expect(download).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(download).toHaveAttribute('href', /Illusionary_VRC\.unitypackage\?download=1$/);
  await page.locator('#catalogBack').click();
  await expect(asset).toBeFocused();
  await expect(page).toHaveURL(/\?category=Avatar.cat%2FAura.cat$/);
  await page.goForward();
  await expect(page.locator('.catalog-detail h3')).toBeFocused();
});

test('direct asset links, parent navigation and invalid paths are handled', async ({page}) => {
  await mockNetwork(page);
  await ready(page, `/vrchat-assets/?asset=${encodeURIComponent(assetPath)}`);
  await expect(page.locator('.catalog-detail')).toHaveCount(1);
  await page.locator('#catalogBack').click();
  await expect(page).toHaveURL(/\?category=Avatar.cat%2FAura.cat$/);
  await page.locator('#catalogBack').click();
  await expect(page).toHaveURL(/\?category=Avatar.cat$/);
  await ready(page, '/vrchat-assets/?asset=missing.ast');
  await expect(page.locator('.catalog-item-card')).toHaveCount(assetCount);
  await expect(page).toHaveURL(/\/vrchat-assets\/$/);
});

test('the library shows a divider between sections and enlarges its leading cards', async ({page}) => {
  await mockNetwork(page);
  await ready(page);
  const order = await page.locator('#catalogFileList > *').evaluateAll((nodes) => nodes.map((node) => {
    if (node.matches('.catalog-section-divider')) return 'divider';
    if (node.matches('.catalog-category-grid')) return 'categories';
    if (node.matches('.catalog-item-grid')) return 'assets';
    return node.querySelector('h3').textContent;
  }));
  expect(order).toEqual(['カテゴリから探す', 'categories', 'divider', 'すべてのアセット', 'assets']);
  expect(await page.locator('.catalog-section-divider').evaluate((element) => element.getBoundingClientRect().width > 0)).toBe(true);
  const featured = page.locator('.catalog-category-card.is-featured');
  await expect(featured).toHaveCount(2);
  expect(await featured.evaluateAll((cards) => cards.every((card) => card.getBoundingClientRect().height >= 146))).toBe(true);
  // The category cards keep their name and count only; the explanatory line is gone.
  await expect(page.locator('.catalog-category-copy > span')).toHaveCount(0);
  await expect(page.locator('.catalog-brand')).toHaveText('VRChat向けアセット');
  await expect(page.locator('.catalog-kicker')).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toContain('いつもの空間に');
  await expectNoHorizontalOverflow(page);
});

test('download section has a keyboard-accessible jump target', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await mockNetwork(page);
  await ready(page, `/vrchat-assets/?asset=${encodeURIComponent(assetPath)}`);
  await expect(page.locator('.catalog-info-sections')).toHaveAttribute('aria-busy', 'false');
  await page.locator('.catalog-primary-link').press('Enter');
  await expect(page.locator('.catalog-download-link')).toBeFocused();
  await expect(page.locator('.catalog-download-link')).toBeInViewport();
  await expectNoHorizontalOverflow(page);
});

test('API failure offers retry; a failed refresh retains the previous catalogue', async ({page}) => {
  const network = await mockNetwork(page);
  network.catalogStatus = 403;
  await ready(page);
  await expect(page.locator('#catalogFileList')).toContainText('アクセス上限');
  await expect(page.locator('#catalogRefresh')).toBeEnabled();
  network.catalogStatus = 200;
  await page.getByRole('button', {name: 'もう一度読み込む'}).click();
  await expect(page.locator('.catalog-item-card')).toHaveCount(assetCount);
  network.catalogStatus = 429;
  await page.locator('#catalogRefresh').click();
  await expect(page.locator('#catalogStatus')).toContainText('前回取得したカタログ');
  await expect(page.locator('.catalog-item-card')).toHaveCount(assetCount);
  await expect(page.locator('#catalogRefresh')).toBeEnabled();
});

test('info.txt failure does not hide downloads or strand focus', async ({page}) => {
  const network = await mockNetwork(page);
  network.infoStatus = 500;
  await ready(page, `/vrchat-assets/?asset=${encodeURIComponent(assetPath)}`);
  await expect(page.locator('.catalog-info-sections')).toContainText('説明を読み込めませんでした');
  await expect(page.locator('.catalog-download-link')).toHaveCount(1);
  network.infoStatus = 200;
  await page.getByRole('button', {name: '説明を再読み込み'}).click();
  await expect(page.locator('.catalog-detail h3')).toBeFocused();
  await expect(page.locator('.catalog-info-sections')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.catalog-dependency')).toHaveCount(5);
});

test('late detail responses cannot replace a directory after navigating back', async ({page}) => {
  const network = await mockNetwork(page);
  network.delayedInfo = true;
  await ready(page);
  await page.locator(`[data-open-asset="${assetPath}"]`).click();
  await expect.poll(() => network.pending.length).toBe(1);
  await page.locator('#catalogBack').click();
  await expect(page.locator('.catalog-item-card')).toHaveCount(assetCount);
  network.delayedInfo = false;
  network.pending.forEach((resolve) => resolve());
  await page.waitForTimeout(150);
  await expect(page.locator('.catalog-detail')).toHaveCount(0);
  await expect(page.locator(`[data-open-asset="${assetPath}"]`)).toBeFocused();
});

test('local previews match source SHAs and stay small', async ({page}) => {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootPath, 'previews/manifest.json')));
  for (const [name, preview] of Object.entries(manifest)) {
    expect(tree.tree.find((entry) => entry.path === name)?.sha).toBe(preview.sha);
    for (const key of ['small', 'large']) {
      const file = path.join(rootPath, preview[key].replace('/vrchat-assets/', ''));
      expect(fs.statSync(file).size).toBeLessThan(120000);
    }
  }
  await mockNetwork(page);
  await ready(page);
  await expect.poll(() => page.locator('.catalog-item-art img').evaluateAll((images) => images.every((image) => image.naturalWidth > 0))).toBe(true);
  expect(await page.locator('.catalog-item-art img').evaluateAll((images) => images.every((image) => image.src.includes('/vrchat-assets/previews/')))).toBe(true);
});

test('the legacy library in the main repository uses the previews kept here', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/legacy/vrchat-assets/');
  await expect.poll(() => page.locator('.catalog-item-art img').evaluateAll((images) => images.length > 0
    && images.every((image) => image.naturalWidth > 0 && image.src.includes('/vrchat-assets/previews/')))).toBe(true);
});

for (const viewport of [{width: 320, height: 640}, {width: 390, height: 844}, {width: 768, height: 1024}, {width: 844, height: 390}, {width: 1440, height: 900}]) {
  test(`catalogue layout and detail fit ${viewport.width}×${viewport.height}`, async ({page}) => {
    await page.setViewportSize(viewport);
    await mockNetwork(page);
    await ready(page);
    await expectNoHorizontalOverflow(page);
    await expect(page.locator('#catalogRefresh svg')).toBeVisible();
    await page.locator(`[data-open-asset="${assetPath}"]`).click();
    await expect(page.locator('.catalog-info-sections')).toHaveAttribute('aria-busy', 'false');
    await expectNoHorizontalOverflow(page);
    await page.locator('.catalog-primary-link').click();
    await expect(page.locator('.catalog-download-link')).toBeInViewport();
  });
}

const colourModes = ['light', 'dark'].flatMap((mode) => [5, 255, 165, 300, 55].map((hue) => ({mode, hue})));
for (const appearance of colourModes) {
  test(`catalogue contrast and semantics: ${appearance.mode} hue ${appearance.hue}`, async ({page}) => {
    await mockNetwork(page);
    await page.addInitScript((state) => localStorage.setItem('zero-next-appearance', JSON.stringify(state)), appearance);
    await ready(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', appearance.mode);
    expect(await audit(page)).toEqual([]);
    await page.locator(`[data-open-asset="${assetPath}"]`).click();
    await expect(page.locator('.catalog-info-sections')).toHaveAttribute('aria-busy', 'false');
    expect(await audit(page)).toEqual([]);
  });
}

test('reduced motion also disables catalogue entering animations', async ({page}) => {
  await mockNetwork(page);
  await page.emulateMedia({reducedMotion: 'reduce'});
  await ready(page);
  await page.locator(`[data-open-asset="${assetPath}"]`).click();
  expect(await page.locator('#catalogFileList').evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
});

test('an offline reload uses the previously cached tree', async ({page}) => {
  const network = await mockNetwork(page);
  await ready(page);
  network.catalogStatus = 503;
  await page.reload();
  await expect(page.locator('#siteLoader')).toHaveCount(0);
  await expect(page.locator('.catalog-item-card')).toHaveCount(assetCount);
  await expect(page.locator('#catalogStatus')).toContainText('前回取得したカタログ');
});

test('repository descriptions cannot inject HTML or javascript links', async ({page}) => {
  const network = await mockNetwork(page);
  network.infoBodies[`${assetPath}/info.txt`] = '# Safe title\n<script>window.catalogUnsafe = true</script>\n[unsafe](javascript:alert(1))\n[valid](https://example.com/)';
  await ready(page, `/vrchat-assets/?asset=${encodeURIComponent(assetPath)}`);
  await expect(page.locator('.catalog-info-sections')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.catalog-markdown')).toContainText('<script>');
  await expect(page.locator('.catalog-info-sections script, .catalog-info-sections a[href^="javascript:"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.catalogUnsafe)).toBeUndefined();
  await expect(page.locator('.catalog-markdown a')).toHaveAttribute('href', 'https://example.com/');
});

test('the shared toolbar clock and calendar work', async ({page, context}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mockNetwork(page);
  await ready(page);
  const clock = page.locator('#clock');
  await expect(clock).toHaveText(/^\d{2}:\d{2}$/);
  await clock.click();
  await expect(clock).toHaveText(/^(AM|PM) \d{1,2}:\d{2}$/);
  await clock.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.calendar-day[aria-current="date"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#snackbar')).toContainText('コピーしました');
  await page.keyboard.press('Escape');
  await expect(clock).toBeFocused();
});

/* ===== ホバー: 持ち上がらず、角丸も0にならない ===== */
async function hoverSample(page, locator) {
  await locator.scrollIntoViewIfNeeded();
  await page.mouse.move(1, 1);
  await page.waitForTimeout(700);
  const box = await locator.boundingBox();
  const sampling = locator.evaluate((element) => new Promise((resolve) => {
    const startedAt = performance.now();
    // Measure the centre so that rotating or scaling on hover does not count as lifting.
    const centre = () => { const rect = element.getBoundingClientRect(); return rect.top + rect.height / 2; };
    const start = centre();
    let minRadius = Infinity;
    let lift = 0;
    const tick = () => {
      minRadius = Math.min(minRadius, parseFloat(getComputedStyle(element).borderTopLeftRadius));
      lift = Math.max(lift, start - centre());
      if (performance.now() - startedAt < 1000) requestAnimationFrame(tick); else resolve({minRadius, lift});
    };
    tick();
  }));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(500);
  await page.mouse.move(1, 1);
  return sampling;
}

for (const {url, selectors} of [
  {url: '/vrchat-assets/', selectors: ['.catalog-category-card', '.catalog-item-card', '#catalogRefresh']},
  {url: `/vrchat-assets/?asset=${encodeURIComponent(assetPath)}`, selectors: ['.catalog-download-link', '.catalog-primary-link']},
]) {
  test(`hovering on ${url} neither lifts cards nor flattens their corners`, async ({page}) => {
    await mockNetwork(page);
    await ready(page, url);
    await page.evaluate(() => document.querySelectorAll('.reveal').forEach((item) => item.classList.add('is-visible')));
    for (const selector of selectors) {
      const result = await hoverSample(page, page.locator(selector).first());
      expect(result.lift, `${selector} lift`).toBeLessThan(0.5);
      expect(result.minRadius, `${selector} radius`).toBeGreaterThan(4);
    }
  });
}

/* ===== 来たほうのトップページの見た目で表示する（アドレスは同じ） ===== */
const lookOf = (page) => page.evaluate(() => ({
  look: document.documentElement.classList.contains('g-look') ? 'g' : 'v',
  // 使わないほうの見た目の CSS は止まっている
  active: [...document.querySelectorAll('link[data-look]')].filter((link) => link.media !== 'not all').map((link) => link.dataset.look),
  home: sessionStorage.getItem('zero-home'),
}));

for (const width of [390, 1440]) {
  for (const theme of ['dark', 'light']) {
    test(`after the gadget homepage, the library uses the Prism theme at ${width}px (${theme})`, async ({page}) => {
      await page.setViewportSize({width, height: 900});
      await page.emulateMedia({colorScheme: 'light'});
      await page.addInitScript((value) => {
        sessionStorage.setItem('zero-home', 'g');
        if (value === 'light') localStorage.setItem('zero-gadget-theme', 'light');
      }, theme);
      await mockNetwork(page);
      await ready(page);
      expect(await lookOf(page)).toEqual({look: 'g', active: ['g', 'g'], home: 'g'});
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(theme === 'dark' ? 'rgb(16, 20, 24)' : 'rgb(247, 249, 255)');
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', theme === 'dark' ? '#101418' : '#f7f9ff');
      // /g/ にない、背景の図形・テーマカラーのボタン・ロード画面は出さない。検索と時計はそのまま
      await expect(page.locator('.stage')).toHaveCount(0);
      await expect(page.locator('#hueButton')).toBeHidden();
      await expect(page.locator('#searchButton')).toBeVisible();
      await expect(page.locator('#clock')).toBeVisible();
      await expect(page.locator('#toolbar a[data-home]')).toHaveAttribute('href', '/g/');
      // 後ろが透けてぼけるガラスは、画面に浮かぶツールバーだけ
      expect(await page.locator('body *').evaluateAll((items) => items.filter((item) => item.checkVisibility() && getComputedStyle(item).backdropFilter !== 'none').map((item) => item.id || item.className))).toEqual(['toolbar']);
      // 形の飾り（M3 Expressive の図形）は使わない
      expect(await page.locator('body *').evaluateAll((items) => items.filter((item) => item.checkVisibility() && /polygon/.test(getComputedStyle(item).clipPath)).map((item) => item.className))).toEqual([]);
      // 文字はすべて太字（700 以上）で、ページの名前は 800
      expect(await page.locator('body *').evaluateAll((items) => items
        .filter((item) => item.checkVisibility() && [...item.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()))
        .filter((item) => Number(getComputedStyle(item).fontWeight) < 700)
        .map((item) => `${item.tagName.toLowerCase()}.${item.className}`))).toEqual([]);
      expect(await page.locator('h1').evaluate((title) => getComputedStyle(title).fontWeight)).toBe('800');
      await expectNoHorizontalOverflow(page);
      expect(await audit(page)).toEqual([]);
    });
  }
}

test('?g and ?v choose the look, and so does the homepage last opened in this tab', async ({page}) => {
  await mockNetwork(page);
  await ready(page);
  expect(await lookOf(page)).toEqual({look: 'v', active: ['v', 'v', 'v', 'v', 'v'], home: null});
  await ready(page, '/vrchat-assets/?g');
  expect(await lookOf(page)).toEqual({look: 'g', active: ['g', 'g'], home: 'g'});
  await ready(page, '/vrchat-assets/?v');
  expect(await lookOf(page)).toEqual({look: 'v', active: ['v', 'v', 'v', 'v', 'v'], home: 'v'});
  await page.goto('/g/');
  await ready(page);
  expect((await lookOf(page)).look).toBe('g');
});
