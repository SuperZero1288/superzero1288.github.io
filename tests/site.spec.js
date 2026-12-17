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
  if (url.includes('/vrchat-assets/')) await expect(page.locator('#catalogFileList')).toHaveAttribute('aria-busy', 'false');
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

test('the legacy photo-first hero, existing article link and loader remain in place', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/legacy/');
  expect(await page.locator('.slides').count()).toBe(13);
  expect(await page.locator('#hero h1, #hero h2, #hero a, #hero button').count()).toBe(0);
  expect(await page.locator('#snapContainer').evaluate((element) => element.scrollTop)).toBe(0);
  await expect(page.locator('#noteArticles a').first()).toHaveAttribute('href', /^\/legacy\/blog\/n[0-9a-f]+\.html$/);
  await expect(page.locator('script[src^="site-loader.js"]')).toHaveAttribute('src', /^site-loader\.js\?v=/);
});

function heroPhotoRequests(page) {
  const requested = [];
  page.on('request', (request) => {
    const {pathname} = new URL(request.url());
    if (pathname.startsWith('/assets/hero/')) requested.push(pathname.replace('/assets/hero/', ''));
  });
  return requested;
}

test('legacy hero photos are hosted here and load one at a time ahead of their turn', async ({page}) => {
  expect(fs.readFileSync(path.join(rootPath, 'legacy/style.css'), 'utf8')).not.toContain('i.ibb.co');
  const requested = heroPhotoRequests(page);
  await mockNetwork(page);
  await ready(page, '/legacy/');
  expect(requested[0]).toBe('01-wide.webp');
  expect(requested).not.toContain('05-wide.webp');
  const second = page.locator('.slides').nth(1);
  await expect.poll(() => second.evaluate((element) => getComputedStyle(element).backgroundImage)).toContain('/assets/hero/02-wide.webp');
  expect(await page.locator('.slides').first().evaluate((element) => getComputedStyle(element).backgroundImage)).toContain('/assets/hero/01-wide.webp');
});

test('legacy portrait screens use the cropped hero photos', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  const requested = heroPhotoRequests(page);
  await mockNetwork(page);
  await ready(page, '/legacy/');
  await expect.poll(() => requested.includes('02-tall.webp')).toBe(true);
  expect(requested.filter((name) => name.endsWith('-wide.webp'))).toEqual([]);
});

test('legacy reduced motion only downloads the first hero photo', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  const requested = heroPhotoRequests(page);
  await mockNetwork(page);
  await ready(page, '/legacy/');
  await page.waitForTimeout(1500);
  expect(requested).toEqual(['01-wide.webp']);
});

test('the homepage can be shared and crawled', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /ポートフォリオ/);
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://superzero1288.github.io/v/');
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  const shareImage = await page.locator('meta[property="og:image"]').getAttribute('content');
  expect(shareImage).toBe('https://superzero1288.github.io/assets/og-image.jpg');
  for (const file of ['assets/og-image.jpg', 'favicon.ico', 'apple-touch-icon.png']) {
    expect(fs.existsSync(path.join(rootPath, file))).toBe(true);
  }
  const robots = await page.request.get('/robots.txt');
  expect(await robots.text()).toContain('Sitemap: https://superzero1288.github.io/sitemap.xml');
  const sitemap = await page.request.get('/sitemap.xml');
  expect(await sitemap.text()).toContain('<loc>https://superzero1288.github.io/vrchat-assets/</loc>');
});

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

for (const base of ['', '/legacy']) {
  test(`the library shows a divider between sections and enlarges its leading cards${base ? ' (legacy)' : ''}`, async ({page}) => {
  await mockNetwork(page);
  await ready(page, `${base}/vrchat-assets/`);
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
  if (!base) return;
  // Catalogue cards react through the shared home page tilt rather than a local lift.
  expect(await page.locator('.catalog-item-card').first()
    .evaluate((element) => getComputedStyle(element).transform)).not.toBe('none');
  await page.locator('.catalog-item-card').first().hover();
  await expect.poll(() => page.locator('.catalog-item-card').first()
    .evaluate((element) => element.style.getPropertyValue('--card-scale'))).toBe('1.06');
  });
}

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
  const manifest = JSON.parse(fs.readFileSync(path.join(rootPath, 'vrchat-assets/previews/manifest.json')));
  for (const [name, preview] of Object.entries(manifest)) {
    expect(tree.tree.find((entry) => entry.path === name)?.sha).toBe(preview.sha);
    for (const key of ['small', 'large']) {
      const file = path.join(rootPath, preview[key].replace(/^\//, ''));
      expect(fs.statSync(file).size).toBeLessThan(120000);
    }
  }
  await mockNetwork(page);
  await ready(page);
  await expect.poll(() => page.locator('.catalog-item-art img').evaluateAll((images) => images.every((image) => image.naturalWidth > 0))).toBe(true);
  expect(await page.locator('.catalog-item-art img').evaluateAll((images) => images.every((image) => image.src.includes('/vrchat-assets/previews/')))).toBe(true);
});

for (const base of ['', '/legacy']) for (const viewport of [{width: 320, height: 640}, {width: 390, height: 844}, {width: 768, height: 1024}, {width: 844, height: 390}, {width: 1440, height: 900}]) {
  test(`catalogue layout and detail fit ${viewport.width}×${viewport.height}${base ? ' (legacy)' : ''}`, async ({page}) => {
    await page.setViewportSize(viewport);
    await mockNetwork(page);
    await ready(page, `${base}/vrchat-assets/`);
    await expectNoHorizontalOverflow(page);
    await expect(page.locator('#catalogRefresh svg')).toBeVisible();
    if (base && viewport.width === 1440) await expect(page.locator('.catalog-item-copy strong').last()).toBeInViewport();
    await page.locator(`[data-open-asset="${assetPath}"]`).click();
    await expect(page.locator('.catalog-info-sections')).toHaveAttribute('aria-busy', 'false');
    await expectNoHorizontalOverflow(page);
    await page.locator('.catalog-primary-link').click();
    await expect(page.locator('.catalog-download-link')).toBeInViewport();
  });
}

const appearances = [
  {style: 'style-default', light: false}, {style: 'style-default', light: true},
  {style: 'style-material', light: false}, {style: 'style-material', light: true},
  {style: 'style-liquidglass', light: false}, {style: 'style-liquidglass', light: true},
  {style: 'style-fluent', light: false}, {style: 'style-fluent', light: true},
  {style: 'style-vrchat', light: false}, {style: 'style-unity', light: false}
];
for (const appearance of appearances) {
  test(`legacy catalogue contrast and semantics: ${appearance.style} ${appearance.light ? 'light' : 'dark'}`, async ({page}) => {
    await mockNetwork(page);
    await page.addInitScript((state) => localStorage.setItem('zero-site-appearance', JSON.stringify(state)), appearance);
    await ready(page, '/legacy/vrchat-assets/');
    expect(await audit(page)).toEqual([]);
    await page.locator(`[data-open-asset="${assetPath}"]`).click();
    await expect(page.locator('.catalog-info-sections')).toHaveAttribute('aria-busy', 'false');
    expect(await audit(page)).toEqual([]);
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

test('mobile profile contains Tab/Shift+Tab, excludes background and restores its opener', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await mockNetwork(page);
  await ready(page, '/legacy/#main-content');
  const opener = page.locator('[data-open-profile]');
  await opener.press('Enter');
  const close = page.locator('[data-close-profile]');
  const scroll = page.locator('.profile-modal-body');
  await expect(close).toBeFocused();
  expect(await page.locator('#snapContainer').evaluate((element) => element.inert)).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect(scroll).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(scroll).toBeFocused();
  expect(await audit(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
  expect(await page.locator('#snapContainer').evaluate((element) => element.inert)).toBe(false);
});

test('search modal traps focus, handles bookmark cancellation and restores its toggle', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/legacy/links.html');
  const toggle = page.locator('.floating-search-toggle');
  await toggle.press('Enter');
  const surface = page.locator('.floating-search-surface');
  const input = surface.locator('input[type="search"]');
  await expect(input).toBeFocused();
  const last = surface.locator('.floating-bookmark-add');
  await last.focus();
  await page.keyboard.press('Tab');
  await expect(surface.locator('.floating-search-close')).toBeFocused();
  await surface.locator('.floating-bookmark-add').click();
  await expect(surface.locator('[name="bookmarkName"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(surface.locator('.floating-bookmark-add')).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(await page.locator('.floating-search-panel').evaluate((element) => element.inert)).toBe(true);
});

for (const width of [390, 1440]) {
  test(`legacy hero tabs can be reached with the keyboard and closed with Esc at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    await mockNetwork(page);
    await ready(page, '/legacy/');
    const tab = page.locator('#navigationWingTab');
    await page.keyboard.press('Tab');
    await tab.focus();
    await expect.poll(() => tab.evaluate((element) => getComputedStyle(element).opacity)).toBe('1');
    await tab.press('Enter');
    await expect(page.locator('#navigationCard')).toHaveAttribute('aria-hidden', 'false');
    await expect(page.locator('#navigationCard [data-close-edge-card]')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement.closest('#navigationCard')))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(tab).toBeFocused();
    await expect(page.locator('#navigationCard')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('#navigationCard')).toHaveAttribute('inert', '');
    expect(await page.locator('#snapContainer').evaluate((element) => element.inert)).toBe(false);
  });
}

test('legacy device panel uses valid definition lists and contains keyboard focus', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/legacy/');
  await page.locator('#deviceWingTab').press('Enter');
  await expect(page.locator('#deviceCard')).toHaveAttribute('aria-hidden', 'false');
  expect(await audit(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.locator('#deviceWingTab')).toBeFocused();
});

for (const url of ['/legacy/', '/legacy/links.html']) {
  test(`clock and calendar work without a mouse on ${url}`, async ({page, context}) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await mockNetwork(page);
    await ready(page, url);
    const clock = page.locator('.clock-button');
    await expect(clock).toHaveAccessibleName(/\d{1,2}:\d{2}/);
    await clock.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.calendar-day-cell.is-today')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    expect(await page.evaluate(() => document.activeElement.matches('button.calendar-day-cell'))).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.locator('.toast-notification')).toContainText('コピーしました');
    await page.keyboard.press('Escape');
    await expect(clock).toBeFocused();
    await expect(clock).toHaveAttribute('aria-expanded', 'false');
  });
}

test('legacy minimized and closed apps leave no hidden focused controls', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/legacy/');
  await page.keyboard.press('Control+Alt+t');
  const command = page.getByRole('textbox', {name: 'コマンド'});
  await expect(command).toBeFocused();
  await command.fill('help');
  await command.press('Enter');
  await expect(page.locator('.terminal-output')).toContainText('利用できるコマンド');
  await page.locator('.app-window [data-window-action="minimize"]').click();
  await expect(page.locator('.desktop-task-item')).toBeFocused();
  await expect(page.locator('.app-window')).toHaveAttribute('inert', '');
  await page.locator('.desktop-task-item').press('Enter');
  await expect(command).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.app-window')).toHaveCount(0);
  expect(await page.evaluate(() => Boolean(document.activeElement.closest('[inert]')))).toBe(false);
});

test('legacy reduced motion retains a photo, stops idle animation and clears pointer tilts', async ({page}) => {
  await mockNetwork(page);
  await page.emulateMedia({reducedMotion: 'reduce'});
  await ready(page, '/legacy/');
  const motion = () => page.evaluate(() => ({
    slides: [...document.querySelectorAll('.slides')].map((element) => ({animation: getComputedStyle(element).animationName, opacity: getComputedStyle(element).opacity})),
    guide: getComputedStyle(document.querySelector('#scrollIndicator')).animationName,
    arrow: getComputedStyle(document.querySelector('.scroll-arrow')).animationName,
    scroll: getComputedStyle(document.querySelector('#snapContainer')).scrollBehavior
  }));
  const reduced = await motion();
  expect(reduced.slides.every((slide) => slide.animation === 'none')).toBe(true);
  expect(reduced.slides[0].opacity).toBe('1');
  expect(reduced.slides.slice(1).every((slide) => slide.opacity === '0')).toBe(true);
  expect(reduced.guide).toBe('none');
  expect(reduced.arrow).toBe('none');
  expect(reduced.scroll).toBe('auto');
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await expect.poll(async () => (await motion()).slides[0].animation).toBe('slideAnimation');
  await page.locator('#gallery-twitter').hover();
  await page.emulateMedia({reducedMotion: 'reduce'});
  await expect.poll(() => page.locator('#gallery-twitter').evaluate((element) => element.style.getPropertyValue('--card-scale'))).toBe('1');
});

test('reduced motion also disables catalogue entering animations', async ({page}) => {
  await mockNetwork(page);
  await page.emulateMedia({reducedMotion: 'reduce'});
  await ready(page);
  await page.locator(`[data-open-asset="${assetPath}"]`).click();
  expect(await page.locator('#catalogFileList').evaluate((element) => getComputedStyle(element).animationName)).toBe('none');
});

for (const url of ['/links.html', '/blog/n8d41d4a76214.html', '/404.html', '/legacy/links.html', '/legacy/blog/n8d41d4a76214.html', '/legacy/404.html']) {
  test(`shared page remains accessible: ${url}`, async ({page}) => {
    await mockNetwork(page);
    await ready(page, url);
    expect(await audit(page)).toEqual([]);
  });
}


test('AetherOS windows restore focus and respect reduced-motion screensaver settings', async ({page}) => {
  await mockNetwork(page);
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.clock.install();
  await page.addInitScript(() => sessionStorage.setItem('aether-boot-ticket', JSON.stringify({expiresAt: Date.now() + 120000})));
  await page.goto('/os/aether/');
  await page.clock.runFor(25000);
  await expect(page.locator('#aether-desktop')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.aether-window')).toHaveCount(0);
  const icon = page.locator('.aether-icon[data-aether-app="notepad"]');
  await icon.press('Enter');
  const editor = page.locator('.aether-window textarea');
  await expect(editor).toBeFocused();
  await page.locator('.aether-window [data-window-action="minimize"]').click();
  await expect(page.locator('.aether-task-button')).toBeFocused();
  await expect(page.locator('.aether-window')).toHaveAttribute('inert', '');
  await page.locator('.aether-task-button').press('Enter');
  await expect(editor).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.aether-window')).toHaveCount(0);
  await expect(icon).toBeFocused();
  await page.clock.runFor(121000);
  await expect(page.locator('.aether-screensaver')).toBeHidden();
  await page.emulateMedia({reducedMotion: 'no-preference'});
  await page.clock.runFor(121000);
  // The MediaQueryList change event reaches the page as a separate task, so the idle timer can be
  // (re)scheduled after the clock has already moved. Advance once more before asserting.
  await page.clock.runFor(121000);
  await expect(page.locator('.aether-screensaver')).toBeVisible();
  await page.emulateMedia({reducedMotion: 'reduce'});
  await expect(page.locator('.aether-screensaver')).toBeHidden();
});

test('Vastique windows are keyboard-usable and the Dock restores minimized documents', async ({page}) => {
  await mockNetwork(page);
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.addInitScript(() => sessionStorage.setItem('vastique-boot-ticket', JSON.stringify({expiresAt: Date.now() + 120000})));
  await page.goto('/os/vastique/');
  await expect(page.locator('#vDesktop')).toBeVisible();
  const dock = page.locator('.v-dock [data-v-app="textedit"]');
  await dock.press('Enter');
  const editor = page.locator('textarea[aria-label="TextEdit document"]');
  await expect(editor).toBeFocused();
  await editor.fill('Keyboard document');
  const window = page.locator('.v-window').filter({has: editor});
  await window.locator('[data-v-window="min"]').click();
  await expect(dock).toBeFocused();
  await expect(window).toHaveAttribute('inert', '');
  await dock.press('Enter');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('Keyboard document');
  await expect(page.locator('.v-window')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(page.locator('.v-window')).toHaveCount(1);
  expect(await page.evaluate(() => document.activeElement.closest('.v-window') !== null)).toBe(true);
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

test('legacy: closing an app while another is minimized returns to the remaining task button', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/legacy/');
  await page.keyboard.press('Control+Alt+t');
  await page.locator('.app-window [data-window-action="minimize"]').click();
  await page.keyboard.press('Control+Alt+t');
  await expect(page.locator('.app-window')).toHaveCount(2);
  await expect(page.locator('.app-window:not([inert]) input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.app-window')).toHaveCount(1);
  await expect(page.locator('.desktop-task-item')).toBeFocused();
  await page.locator('.desktop-task-item').press('Enter');
  await expect(page.locator('.app-window input')).toBeFocused();
});


test('bookmark limit and deletion do not leave focus in hidden or removed controls', async ({page}) => {
  await mockNetwork(page);
  await page.addInitScript(() => localStorage.setItem('zero-browser-bookmarks', JSON.stringify(Array.from({length: 11}, (_, index) => ({name: `Site ${index}`, url: `https://example.com/?item=${index}`})))));
  await ready(page, '/legacy/links.html');
  await page.locator('.floating-search-toggle').press('Enter');
  await page.locator('.floating-bookmark-add').click();
  await page.locator('[name="bookmarkName"]').fill('Last site');
  await page.locator('[name="bookmarkUrl"]').fill('https://example.com/last');
  await page.locator('.floating-bookmark-editor button[type="submit"]').click();
  await expect(page.locator('.floating-bookmark-add')).toBeDisabled();
  await expect(page.locator('.floating-bookmark-item').last().locator('a')).toBeFocused();
  await page.locator('.floating-bookmark-item').last().locator('button').press('Enter');
  await expect(page.locator('.floating-bookmark-add')).toBeFocused();
  await expect(page.locator('.floating-bookmark-item')).toHaveCount(11);
  expect(await page.locator('.floating-bookmark-add').evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('solid');
});


test('legacy search and calendar remain visible and usable while a modeless app is open', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/legacy/');
  await page.keyboard.press('Control+Alt+t');
  await expect(page.getByRole('textbox', {name: 'コマンド'})).toBeFocused();
  await page.locator('.clock-button').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.calendar-day-cell.is-today')).toBeFocused();
  const date = page.locator('button.calendar-day-cell').last();
  await date.focus();
  expect(await date.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === element;
  })).toBe(true);
  await page.keyboard.press('Escape');
  await page.locator('.floating-search-toggle').press('Enter');
  const search = page.locator('.floating-search-surface input[type="search"]');
  await expect(search).toBeFocused();
  expect(await search.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === element;
  })).toBe(true);
  await expect(page.locator('#desktopLayer')).toHaveAttribute('inert', '');
  await page.keyboard.press('Escape');
  await expect(page.locator('.floating-search-toggle')).toBeFocused();
  expect(await page.locator('#desktopLayer').evaluate((element) => element.inert)).toBe(false);
  await expect(page.locator('.app-window')).toHaveCount(1);
});

test('the legacy second coming-next card opens the current design', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/legacy/');
  const card = page.locator('.future-action[href="/v/"]');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('02');
  await expect(card).toHaveAccessibleName(/新デザイン/);
});

for (const width of [320, 390, 1440]) {
  test(`the homepage is accessible without horizontal scroll at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    await mockNetwork(page);
    await ready(page, '/v/');
    await expect(page.locator('h1')).toHaveAccessibleName('ぜろくんでんせつ');
    await expect(page.locator('#noteList .note-card').first()).toHaveAttribute('href', /^\/blog\/n[0-9a-f]+\.html$/);
    await expect(page.locator('#repoList a').first()).toHaveAttribute('href', /^https:\/\/github\.com\//);
    await expectNoHorizontalOverflow(page);
    await page.evaluate(() => document.querySelectorAll('.reveal').forEach((item) => item.classList.add('is-visible')));
    await page.waitForTimeout(800);
    expect(await audit(page)).toEqual([]);
    await page.locator('#content').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect(await audit(page)).toEqual([]);
  });
}

test('the homepage keeps the familiar controls: side sheets, clock, profile and update tabs', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  const leftTab = page.locator('#leftTab');
  await leftTab.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#leftSheet')).toHaveAttribute('aria-hidden', 'false');
  await expect(page.locator('#leftSheet [data-close-sheet]')).toBeFocused();
  await expect(page.locator('#deviceList dt').first()).toHaveText('OS');
  expect(await page.locator('#main').evaluate((element) => element.inert)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#leftSheet')).toHaveAttribute('aria-hidden', 'true');
  await expect(leftTab).toBeFocused();

  await page.locator('#rightTab').click();
  await expect(page.locator('#rightSheet a[href="/links.html"]')).toBeVisible();
  await expect(page.locator('#rightSheet a[href*="note.com"]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  const clock = page.locator('#clock');
  await clock.click();
  await expect(clock).toHaveText(/^(AM|PM) \d{1,2}:\d{2}$/);
  await clock.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.calendar-day[aria-current="date"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(clock).toBeFocused();

  const profileButton = page.locator('#profileButton');
  await profileButton.click();
  await expect(page.locator('#profileDialog')).toBeVisible();
  await expect(page.locator('#profileDialog')).toContainText('Ryzen 7 3700X');
  await page.keyboard.press('Escape');
  await expect(page.locator('#profileDialog')).toBeHidden();
  await expect(profileButton).toBeFocused();

  await page.locator('#repoTab').click();
  await expect(page.locator('#repoPanel')).toBeVisible();
  await expect(page.locator('#notePanel')).toBeHidden();
  await page.locator('#repoTab').press('ArrowLeft');
  await expect(page.locator('#noteTab')).toBeFocused();
  await expect(page.locator('#notePanel')).toBeVisible();
  // 「あたらしいもの」の note は、サイト内の記事一覧へ（同じタブで開く）
  const allArticles = page.locator('#notePanel a.text-link');
  await expect(allArticles).toHaveText('記事一覧で全部見る →');
  await expect(allArticles).toHaveAttribute('href', '/blog/');
  await expect(allArticles).not.toHaveAttribute('target', /.+/);
});

test('the site starts dark and remembers light mode, dark mode and the theme colour', async ({page}) => {
  await page.emulateMedia({colorScheme: 'light'});
  await mockNetwork(page);
  await ready(page, '/v/');
  // 選んだことがなければ、端末がライトでもダークから始まる
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#themeButton')).toHaveAttribute('aria-label', 'ライトモードにする');
  await page.locator('#themeButton').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await ready(page, '/v/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.locator('#themeButton').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('#hueButton').click();
  // The colour switches inside an animated view transition, so wait for it to land.
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--h').trim())).not.toBe('5');
  const hue = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--h').trim());
  await ready(page, '/v/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--h').trim())).toBe(hue);
  await page.evaluate(() => document.querySelectorAll('.reveal').forEach((item) => item.classList.add('is-visible')));
  await page.waitForTimeout(800);
  expect(await audit(page)).toEqual([]);
});

test('the homepage stops its motion when reduced motion is requested', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await mockNetwork(page);
  await ready(page, '/v/');
  const state = await page.evaluate(() => ({
    shapes: [...document.querySelectorAll('.stage-shape, .stage-dots, .marquee-track, .hero-avatar, .footer-shape, .scroll-arrow')].map((element) => getComputedStyle(element).animationName),
    hidden: [...document.querySelectorAll('.reveal')].filter((element) => getComputedStyle(element).opacity !== '1').length
  }));
  expect(state.shapes.length).toBeGreaterThan(5);
  expect(state.shapes.every((name) => name === 'none')).toBe(true);
  expect(state.hidden).toBe(0);
});

test('the terminal only takes half-width letters, numbers and symbols, even with Japanese input on', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  await page.evaluate(() => localStorage.setItem('zero-terminal-history', JSON.stringify(['ｌｓ　ーａ'])));
  await page.locator('#leftTab').click();
  await page.locator('[data-launch-app="terminal"]').click();
  const terminal = page.locator('.app-window[data-app="terminal"]');
  const prompt = terminal.locator('input');
  await expect(prompt).toBeFocused();
  // スマホでは英字のキーボードを出す
  await expect(prompt).toHaveAttribute('inputmode', 'email');

  // 日本語入力（IME）を Chrome DevTools Protocol で再現する
  const cdp = await page.context().newCDPSession(page);
  const imeKey = async (code, composing) => {
    await cdp.send('Input.dispatchKeyEvent', {type: 'rawKeyDown', key: 'Process', code, windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229});
    await cdp.send('Input.imeSetComposition', {text: composing, selectionStart: composing.length, selectionEnd: composing.length});
    await cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Process', code, windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229});
  };
  const imeCommit = async (text) => {
    await cdp.send('Input.dispatchKeyEvent', {type: 'rawKeyDown', key: 'Process', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229});
    await cdp.send('Input.insertText', {text});
    await cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13});
  };

  // 日本語入力のまま「cat」と打つと「かt」になるが、押したキーから cat に戻す
  await imeKey('KeyC', 'c');
  await imeKey('KeyA', 'か');
  await imeKey('KeyT', 'かt');
  await imeCommit('かt');
  await expect(prompt).toHaveValue('cat');

  // スペースで漢字に変換してしまっても、押したキーから戻す
  await prompt.fill('');
  for (const [code, composing] of [['KeyE', 'え'], ['KeyC', 'えc'], ['KeyH', 'えch'], ['KeyO', 'えちょ'], ['Space', '絵帳'], ['KeyH', '絵帳h'], ['KeyI', '絵帳ひ']]) await imeKey(code, composing);
  await imeCommit('絵帳ひ');
  await expect(prompt).toHaveValue('echo hi');

  // 途中で消したときなど、キーから戻せないときは、かなをローマ字にする
  await prompt.fill('');
  for (const [code, composing] of [['KeyK', 'k'], ['KeyA', 'か'], ['KeyI', 'かい'], ['Backspace', 'か'], ['KeyO', 'かお']]) await imeKey(code, composing);
  await imeCommit('かお');
  await expect(prompt).toHaveValue('kao');

  // 貼り付け: 全角の英数字・記号は半角に、かなはローマ字に、漢字は消す
  await prompt.fill('');
  await cdp.send('Input.insertText', {text: 'ｈｅｌｐ　こんにちは　ﾃｽﾄ　漢字ー１２３'});
  await expect(prompt).toHaveValue('help konnnichiha tesuto -123');

  // 全角で入れたコマンドも、半角になって動く
  await prompt.fill('ｌｓ');
  await expect(prompt).toHaveValue('ls');
  await prompt.press('Enter');
  await expect(terminal.locator('.terminal-output')).toContainText('apps/');

  // 前に全角で打った履歴も、呼び出すと半角
  await prompt.press('ArrowUp');
  await prompt.press('ArrowUp');
  await expect(prompt).toHaveValue('ls -a');
});

test('the terminal opens the note sync on GitHub so the articles can be updated by hand', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  await page.evaluate(() => { window.__opened = []; window.open = (url) => { window.__opened.push(String(url)); return null; }; });
  await page.locator('#leftTab').click();
  await page.locator('[data-launch-app="terminal"]').click();
  const terminal = page.locator('.app-window[data-app="terminal"]');
  const prompt = terminal.locator('input');
  await expect(prompt).toBeFocused();
  await prompt.fill('note sy');
  await prompt.press('Tab');
  await expect(prompt).toHaveValue('note sync ');
  await prompt.press('Enter');
  await expect(terminal.locator('.terminal-output')).toContainText('「note記事を同期」を新しいタブで開きました');
  await expect(terminal.locator('.terminal-output')).toContainText('Run workflow');
  expect(await page.evaluate(() => window.__opened)).toEqual(['https://github.com/SuperZero1288/superzero1288.github.io/actions/workflows/sync-note.yml']);
});

test('homepage desktop apps open from the side sheet and can be driven with the keyboard', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  await page.locator('#leftTab').click();
  await page.locator('[data-launch-app="terminal"]').click();
  const terminal = page.locator('.app-window[data-app="terminal"]');
  await expect(terminal).toBeVisible();
  await expect(page.locator('#leftSheet')).toHaveAttribute('aria-hidden', 'true');
  const prompt = terminal.locator('input');
  await expect(prompt).toBeFocused();
  await prompt.fill('ls');
  await prompt.press('Enter');
  await expect(terminal.locator('.terminal-output')).toContainText('apps/');
  await prompt.fill('bootmgr');
  await prompt.press('Enter');
  await prompt.fill('1');
  await prompt.press('Enter');
  await expect(terminal.locator('.terminal-output')).toContainText('AetherOS 1.0 (aetheros)');
  // Vastique is no longer listed in the current design (it can still be booted by typing its codename).
  await expect(terminal.locator('.terminal-output')).not.toContainText('Vastique');
  await prompt.fill('2');
  await prompt.press('Enter');
  await expect(terminal.locator('.terminal-output')).toContainText('Boot Manager exited.');

  await prompt.fill('calc');
  await prompt.press('Enter');
  const calculator = page.locator('.app-window[data-app="calculator"]');
  const display = calculator.locator('.calc-display input');
  await expect(display).toBeFocused();
  await display.fill('1+2×3');
  await display.press('Enter');
  await expect(display).toHaveValue('7');
  await expect(page.locator('.task-item')).toHaveCount(2);

  await calculator.locator('[data-window-action="minimize"]').click();
  await expect(calculator).toBeHidden();
  const calculatorTask = page.locator('.task-item', {hasText: '電卓'});
  await expect(calculatorTask).toHaveAttribute('aria-label', /を復元$/);
  await calculatorTask.click();
  await expect(calculator).toBeVisible();
  await expect(display).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(display).toHaveValue('0');
  await page.keyboard.press('Escape');
  await expect(calculator).toHaveCount(0);
  await expect(prompt).toBeFocused();

  await page.keyboard.press('Control+Alt+T');
  await expect(page.locator('.app-window[data-app="terminal"]')).toHaveCount(2);
  await expect(page.locator('.task-count')).toHaveText('2');
  expect(await audit(page)).toEqual([]);
});

test('homepage apps share saved data with the legacy site and explore the virtual files', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  await page.locator('#leftTab').click();
  await page.locator('[data-launch-app="notepad"]').click();
  const notepad = page.locator('.app-window[data-app="notepad"]');
  await notepad.locator('textarea').fill('新デザインから書いたメモ');
  await notepad.locator('[data-window-action="close"]').click();
  expect(await page.evaluate(() => localStorage.getItem('zero-notepad-document'))).toBe('新デザインから書いたメモ');

  await page.locator('#leftTab').click();
  await page.locator('[data-launch-app="explorer"]').click();
  const explorer = page.locator('.app-window[data-app="explorer"]');
  await expect(explorer.locator('.explorer-item')).toContainText(['profile', 'links', 'blog']);
  await explorer.locator('.explorer-item', {hasText: 'apps'}).click();
  await expect(explorer.locator('.explorer-view h2')).toHaveText('アプリ');
  await explorer.locator('.explorer-item', {hasText: 'notepad'}).click();
  await expect(page.locator('.app-window[data-app="notepad"] textarea')).toHaveValue('新デザインから書いたメモ');
});

for (const viewport of [{width: 320, height: 640}, {width: 375, height: 667}, {width: 390, height: 844}]) {
  test(`homepage phone hero shows the name and photo without scrolling at ${viewport.width}x${viewport.height}`, async ({page}) => {
    await page.setViewportSize(viewport);
    await mockNetwork(page);
    await ready(page, '/v/');
    const layout = await page.evaluate(() => ({
      title: document.querySelector('.hero-title').getBoundingClientRect().bottom,
      photo: document.querySelector('.photo-frame').getBoundingClientRect().bottom,
      lead: document.querySelector('.hero-lead').getBoundingClientRect().top,
      height: innerHeight
    }));
    expect(layout.title).toBeLessThanOrEqual(layout.height);
    expect(layout.photo).toBeLessThanOrEqual(layout.height);
    expect(layout.lead).toBeGreaterThan(layout.photo);
    expect(layout.lead).toBeLessThan(layout.height);
    await expect(page.locator('#hero .assist-chip')).toHaveCount(0);
    // The two buttons sit side by side in the middle of the screen.
    const buttons = await page.locator('.hero-actions .btn').evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect()));
    expect(buttons).toHaveLength(2);
    expect(Math.abs(buttons[0].top - buttons[1].top)).toBeLessThan(1);
    expect(Math.abs(buttons[0].left - (viewport.width - buttons[1].right))).toBeLessThan(3);
    expect(buttons[0].right).toBeLessThan(buttons[1].left);
    await expectNoHorizontalOverflow(page);
  });
}

/* ===== トップページの隠し要素: 「でんせつ」が押すたびに変わる ===== */
const LEGEND_WORDS = ['でんせつ', '伝説', 'Legend', '传说', '전설'];
const LEGEND_RARE = ['縺ｧ繧薙○縺､', 'e4bc9de8aaac'];

test('clicking でんせつ swaps it for another of the seven words, with the garbled ones rarer', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  const legend = page.locator('#heroLegend');
  await expect(legend).toHaveText('でんせつ');
  const seen = await legend.evaluate((element) => {
    const texts = [];
    for (let i = 0; i < 600; i += 1) {
      element.click();
      texts.push(element.textContent);
    }
    return texts;
  });
  const counts = Object.fromEntries([...LEGEND_WORDS, ...LEGEND_RARE].map((word) => [word, seen.filter((text) => text === word).length]));
  expect(seen.every((text) => text in counts)).toBe(true);
  expect(seen.every((text, index) => text !== (index ? seen[index - 1] : 'でんせつ'))).toBe(true);
  for (const word of [...LEGEND_WORDS, ...LEGEND_RARE]) expect(counts[word]).toBeGreaterThan(0);
  for (const rare of LEGEND_RARE) for (const word of LEGEND_WORDS) expect(counts[rare]).toBeLessThan(counts[word]);
  expect((counts[LEGEND_RARE[0]] + counts[LEGEND_RARE[1]]) / seen.length).toBeLessThan(0.15);
  // The heading itself keeps the real name for screen readers.
  await expect(page.locator('h1')).toHaveAccessibleName('ぜろくんでんせつ');
});

for (const width of [320, 1440]) {
  test(`the longest でんせつ variants stay on one line inside the hero at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: width === 320 ? 640 : 900});
    await mockNetwork(page);
    await ready(page, '/v/');
    const legend = page.locator('#heroLegend');
    const height = await legend.evaluate((element) => element.offsetHeight);
    // 0.999 picks the hex string from でんせつ, then 0.99 picks the garbled text from the hex string.
    for (const random of [0.999, 0.99]) {
      await page.evaluate((value) => {
        const original = Math.random;
        Math.random = () => value;
        document.getElementById('heroLegend').click();
        Math.random = original;
      }, random);
      await expect(legend).toHaveText(new RegExp(`^(${LEGEND_RARE.join('|')})$`));
      const box = await legend.evaluate((element) => ({
        width: element.offsetWidth,
        available: element.parentElement.clientWidth,
        height: element.offsetHeight,
        lines: Math.round(element.querySelector('.hero-legend-text').getClientRects().length),
      }));
      expect(box.width).toBeLessThanOrEqual(box.available + 1);
      expect(box.height).toBe(height);
      expect(box.lines).toBe(1);
      await expectNoHorizontalOverflow(page);
    }
  });
}

/* ===== 404の隠し扉と、前のデザイン（/legacy/） ===== */
test('pressing the 0 of the 404 five times reveals the door to the legacy site', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/404.html');
  const zero = page.getByRole('button', {name: '0', exact: true});
  const door = page.locator('#legacyDoor');
  await expect(door).toBeHidden();
  for (let i = 0; i < 4; i += 1) await zero.click();
  await expect(door).toBeHidden();
  await zero.press('Enter');
  await expect(door).toBeVisible();
  await expect(door).toBeFocused();
  await expect(door).toHaveAttribute('href', '/legacy/');
  expect(await audit(page)).toEqual([]);
  await door.click();
  await expect(page).toHaveURL(/\/legacy\/$/);
  await expect(page.locator('#siteLoader')).toHaveCount(0);
  await expect(page.locator('.slides')).toHaveCount(13);
});

for (const url of ['/legacy/', '/legacy/links.html', '/legacy/vrchat-assets/', '/legacy/blog/n8d41d4a76214.html', '/legacy/404.html']) {
  test(`the legacy page ${url} is hidden from search and stays inside /legacy/`, async ({page}) => {
    const missing = [];
    page.on('response', (response) => {
      const target = new URL(response.url());
      if (['127.0.0.1', 'localhost'].includes(target.hostname) && response.status() >= 400) missing.push(target.pathname);
    });
    await mockNetwork(page);
    await ready(page, url);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    const internal = await page.locator('a[href]').evaluateAll((links) => links
      .map((link) => new URL(link.href))
      .filter((target) => target.origin === location.origin && target.pathname !== location.pathname)
      .map((target) => target.pathname));
    // "/v/" is the legacy home's link to the current design; /blog-list/ was already a placeholder in the legacy site.
    expect(internal.filter((pathname) => !pathname.startsWith('/legacy/') && !['/v/', '/blog-list/'].includes(pathname))).toEqual([]);
    expect(missing).toEqual([]);
  });
}

test('the old /next/ address forwards to the VRChat homepage', async ({page}) => {
  await mockNetwork(page);
  await page.goto('/next/');
  await expect(page).toHaveURL(/\/v\/$/);
  await expect(page.locator('#heroLegend')).toBeVisible();
});

/* ===== 今のデザインのリンク集・記事・アセット配布 ===== */
for (const width of [320, 390, 1440]) {
  test(`the link directory fits ${width}px and shows the synced updates`, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    await mockNetwork(page);
    await ready(page, '/links.html');
    await expect(page.locator('#toolbar a[href="/v/"]')).toHaveAccessibleName('トップページへ戻る');
    await expect(page.locator('#latestNoteFeed .note-card').first()).toHaveAttribute('href', /^\/blog\/n[0-9a-f]+\.html$/);
    await expect(page.locator('#latestGithubFeed a')).toHaveCount(3);
    await expect(page.locator('#latestYoutubeFeed .video-card').first()).toHaveAttribute('href', /^https:\/\/www\.youtube\.com\//);
    await expect(page.locator('.link-row[target="_blank"]')).toHaveCount(10);
    await expectNoHorizontalOverflow(page);
  });
}

for (const mode of ['light', 'dark']) {
  for (const url of ['/links.html', '/blog/n8d41d4a76214.html', '/404.html']) {
    test(`${url} passes the accessibility audit in ${mode} mode`, async ({page}) => {
      await page.emulateMedia({colorScheme: mode});
      // 最初はダーク。ライトは、選んで保存したときだけ
      if (mode === 'light') await page.addInitScript(() => localStorage.setItem('zero-next-appearance', JSON.stringify({mode: 'light'})));
      await mockNetwork(page);
      await ready(page, url);
      await expect(page.locator('#themeButton')).toHaveAccessibleName(mode === 'dark' ? 'ライトモードにする' : 'ダークモードにする');
      expect(await audit(page)).toEqual([]);
    });
  }
}

test('the synced article uses the current design and its table of contents links work', async ({page}) => {
  await page.setViewportSize({width: 320, height: 640});
  await mockNetwork(page);
  await ready(page, '/blog/n8d41d4a76214.html');
  await expect(page.locator('link[rel="stylesheet"][href^="/site/pages.css"]')).toHaveCount(1);
  await expect(page.locator('h1')).toContainText('305SH');
  const targets = await page.locator('[data-table-of-contents] a[href^="#"]').evaluateAll((links) => links.map((link) => link.getAttribute('href').slice(1)));
  expect(targets.length).toBeGreaterThan(3);
  expect(await page.evaluate((ids) => ids.every((id) => document.getElementById(id)?.matches('.article-body h2, .article-body h3, .article-body h4')), targets)).toBe(true);
  expect(await page.locator('.article-body img').evaluateAll((images) => images.every((image) => new URL(image.src).pathname.startsWith('/blog/assets/')))).toBe(true);
  await expectNoHorizontalOverflow(page);
});

for (const url of ['/links.html', '/vrchat-assets/', '/blog/n8d41d4a76214.html', '/404.html']) {
  test(`the shared toolbar clock and calendar work on ${url}`, async ({page, context}) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await mockNetwork(page);
    await ready(page, url);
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
}

test('light mode and the theme colour carry over to every page', async ({page}) => {
  await page.emulateMedia({colorScheme: 'dark'});
  await mockNetwork(page);
  await ready(page, '/links.html');
  // 最初はダーク。ライトに切り替えると、ほかのページもライトになる
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('#themeButton').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.locator('#hueButton').click();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--h').trim())).not.toBe('5');
  const hue = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--h').trim());
  for (const url of ['/v/', '/vrchat-assets/', '/blog/n8d41d4a76214.html', '/404.html', '/apps/']) {
    await ready(page, url);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--h').trim())).toBe(hue);
  }
});

test('the homepage passes the accessibility audit with the mint theme colour in light mode', async ({page}) => {
  await mockNetwork(page);
  await page.addInitScript(() => localStorage.setItem('zero-next-appearance', JSON.stringify({mode: 'light', hue: 165})));
  await ready(page, '/v/');
  await page.evaluate(() => document.querySelectorAll('.reveal').forEach((item) => item.classList.add('is-visible')));
  await page.locator('#content').scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  expect(await audit(page)).toEqual([]);
});

/* ===== content/ のテキストファイル ===== */
const contentLines = (name) => fs.readFileSync(path.join(rootPath, 'content', name), 'utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

test('the hero message comes from content/hero-messages.txt and changes on every reload', async ({page}) => {
  const messages = contentLines('hero-messages.txt');
  expect(messages.length).toBeGreaterThan(1);
  await mockNetwork(page);
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    await ready(page, '/v/');
    const text = await page.locator('.hero-message').textContent();
    expect(messages).toContain(text);
    await expect(page.locator('.footer-text')).toHaveText(text);
    seen.push(text);
  }
  expect(seen.every((text, index) => !index || text !== seen[index - 1])).toBe(true);
  expect(await page.locator('body').innerText()).not.toContain('つくって、あそぶ');
});

test('the profile lists are read from the content text files', async ({page}) => {
  await mockNetwork(page);
  await page.route('**/content/profile-phones.txt', (route) => route.fulfill({status: 200, contentType: 'text/plain; charset=utf-8', body: 'MAIN: テスト端末\n\nWATCH：Galaxy Watch\n'}));
  await ready(page, '/v/');
  await page.locator('#profileButton').click();
  const pc = contentLines('profile-pc.txt').map((line) => line.split(/\s*[:：]\s*/));
  await expect(page.locator('[data-spec-source$="profile-pc.txt"] dt')).toHaveText(pc.map(([label]) => label));
  await expect(page.locator('[data-spec-source$="profile-pc.txt"] dd')).toHaveText(pc.map(([, value]) => value));
  await expect(page.locator('[data-spec-source$="profile-phones.txt"] dt')).toHaveText(['MAIN', 'WATCH']);
  await expect(page.locator('[data-spec-source$="profile-phones.txt"] dd')).toHaveText(['テスト端末', 'Galaxy Watch']);
  expect(await audit(page)).toEqual([]);
});

/* ===== 隠し要素: 写真をリズムよく押すとBPM ===== */
test('tapping the photo at a steady beat shows the BPM, and it goes back after a pause', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await mockNetwork(page);
  await ready(page, '/v/');
  const counter = page.locator('#photoCounter');
  // Uneven taps do not count as a beat.
  await page.locator('#photoFrame').evaluate(async (element) => {
    for (const wait of [150, 900, 300, 1200]) { element.click(); await new Promise((resolve) => setTimeout(resolve, wait)); }
  });
  await expect(counter).toHaveText(/^PHOTO \d{2} \/ 13$/);
  await page.waitForTimeout(3000);
  await page.locator('#photoFrame').evaluate(async (element) => {
    for (let i = 0; i < 6; i += 1) { element.click(); await new Promise((resolve) => setTimeout(resolve, 500)); }
  });
  await expect(counter).toHaveText(/^♪ (11[0-9]|12[0-9]|130) BPM$/);
  await expect(counter).toHaveClass(/is-bpm/);
  await expect(page.locator('#photoBpm')).toHaveText(/^\d+ BPM$/);
  await expect(counter).toHaveText(/^PHOTO \d{2} \/ 13$/, {timeout: 6000});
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
  {url: '/v/', selectors: ['#noteList .note-card', '.slot-live', '.footer-links a', '.hero-actions .btn-filled', '#rightTab']},
  {url: '/links.html', selectors: ['.link-row', '#latestNoteFeed .note-card', '#latestGithubFeed a']},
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

/* ===== テーマカラーの演出・スクロール・リンク集の並び ===== */
test('changing the theme colour plays the shape reveal, except with reduced motion', async ({page}) => {
  await mockNetwork(page);
  await page.addInitScript(() => {
    window.revealCount = 0;
    const original = document.startViewTransition?.bind(document);
    if (original) document.startViewTransition = (callback) => { window.revealCount += 1; return original(callback); };
  });
  await ready(page, '/links.html');
  await page.locator('#hueButton').click();
  await expect.poll(() => page.evaluate(() => window.revealCount)).toBe(1);
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('is-hue-reveal'))).toBe(false);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--h').trim())).toBe('255');
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.locator('#hueButton').click();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--h').trim())).toBe('165');
  expect(await page.evaluate(() => window.revealCount)).toBe(1);
});

test('on phones the homepage scrolls freely without snapping back to the top', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await mockNetwork(page);
  await ready(page, '/v/');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollSnapType)).toBe('none');
  await page.evaluate(() => scrollTo(0, 140));
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => scrollY)).toBe(140);
});

for (const width of [1440, 820]) {
  test(`the latest updates line up row by row at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    await mockNetwork(page);
    await ready(page, '/links.html');
    await expect(page.locator('#latestYoutubeFeed .note-card')).toHaveCount(1);
    const rows = await page.evaluate(() => ['#latestNoteFeed', '#latestYoutubeFeed', '#latestGithubFeed'].map((id) => {
      const first = document.querySelector(`${id} > *`).getBoundingClientRect();
      const list = document.querySelector(id).getBoundingClientRect();
      const image = document.querySelector(`${id} img`)?.getBoundingClientRect();
      return {top: Math.round(first.top), height: Math.round(first.height), list: Math.round(list.height), image: image && Math.round(image.height)};
    }));
    const [note, youtube, github] = rows;
    const close = (a, b) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    close(youtube.top, note.top);
    close(youtube.height, note.height);
    close(youtube.image, note.image);
    close(youtube.list, note.list);
    if (width === 1440) {
      close(github.top, note.top);
      close(github.height, note.height);
      // Three rows are reserved for note even while fewer articles exist.
      close(github.list, note.list);
    }
  });
}

test('on PC a small wheel turn snaps from the hero to the band, and back', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollSnapType)).toBe('y mandatory');
  const bandTop = await page.locator('#content').evaluate((element) => element.getBoundingClientRect().top + scrollY);
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, 120);
  await expect.poll(() => page.evaluate((top) => Math.abs(scrollY - top) < 2, bandTop)).toBe(true);
  await expect(page.locator('.profile-card')).toBeInViewport();
  await page.mouse.wheel(0, -120);
  await expect.poll(() => page.evaluate(() => scrollY < 2)).toBe(true);
});

test('the background stays the full screen height so it does not move with the address bar', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await mockNetwork(page);
  await ready(page, '/v/');
  const stage = await page.locator('.stage').evaluate((element) => {
    const style = getComputedStyle(element);
    return {position: style.position, top: style.top, height: element.getBoundingClientRect().height};
  });
  expect(stage).toEqual({position: 'fixed', top: '0px', height: 844});
  // Fewer decorative shapes on phones.
  for (const selector of ['.s-pill', '.s-gem', '.s-tri', '.stage-dots']) await expect(page.locator(selector)).toBeHidden();
});

test('the AetherOS page shows the AetherOS logo as its tab icon', async ({page}) => {
  await mockNetwork(page);
  await page.addInitScript(() => sessionStorage.setItem('aether-boot-ticket', JSON.stringify({expiresAt: Date.now() + 120000})));
  await page.goto('/os/aether/');
  const icon = page.locator('link[rel="icon"]');
  await expect(icon).toHaveAttribute('href', '/assets/aether/aetheros-logo.svg');
  const response = await page.request.get('/assets/aether/aetheros-logo.svg');
  expect(response.ok()).toBe(true);
  expect(await response.text()).toContain('<title>AetherOS</title>');
});

/* ===== ツールバーの検索（新しいタブ） ===== */
for (const url of ['/v/', '/links.html', '/blog/n8d41d4a76214.html']) {
  test(`the toolbar search opens a new-tab search on ${url}, shared with the legacy site`, async ({page}) => {
    await mockNetwork(page);
    await page.addInitScript(() => {
      window.openedUrls = [];
      window.open = (target) => { window.openedUrls.push(String(target)); return null; };
      localStorage.setItem('zero-browser-recent', JSON.stringify(['前のデザインで検索した言葉']));
    });
    await ready(page, url);
    const button = page.locator('#searchButton');
    await expect(button).toHaveAccessibleName('新しいタブを開く');
    await button.click();
    const dialog = page.locator('#searchDialog');
    await expect(dialog).toBeVisible();
    const input = dialog.getByRole('searchbox', {name: 'Googleで検索'});
    await expect(input).toBeFocused();
    await expect(dialog.locator('.search-recent-chip')).toHaveText(['前のデザインで検索した言葉']);
    expect(await audit(page)).toEqual([]);
    await input.fill('Sol\'s RNG aura');
    await input.press('Enter');
    expect(await page.evaluate(() => window.openedUrls)).toEqual(['https://www.google.com/search?q=Sol%27s+RNG+aura']);
    await dialog.locator('select[name="engine"]').selectOption('duckduckgo');
    await expect(dialog.locator('#searchTitle')).toHaveText('DuckDuckGoで検索');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('zero-browser-settings')).engine)).toBe('duckduckgo');
    await dialog.locator('.search-bookmark-add').click();
    await expect(dialog.locator('[name="bookmarkName"]')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.search-bookmark-add')).toBeFocused();
    await dialog.locator('.search-bookmark-add').click();
    await expect(dialog.locator('[name="bookmarkName"]')).toBeFocused();
    await dialog.locator('[name="bookmarkName"]').fill('ぜろいちば');
    await dialog.locator('[name="bookmarkUrl"]').fill('zerrrrro.booth.pm');
    await dialog.locator('.search-bookmark-editor button[type="submit"]').click();
    await expect(dialog.locator('.search-bookmark a')).toHaveAttribute('href', 'https://zerrrrro.booth.pm/');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('zero-browser-bookmarks')))).toEqual([{name: 'ぜろいちば', url: 'https://zerrrrro.booth.pm/'}]);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
  });
}

/* ===== スマホではホバー演出なし ===== */
test('touch screens get no hover effects after a tap', async ({browser}) => {
  const context = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  const page = await context.newPage();
  await mockNetwork(page);
  await ready(page, '/v/');
  expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(false);
  const frame = page.locator('#photoFrame');
  await frame.tap();
  // The press animation settles back to normal size; a hover effect would keep it at 1.03.
  await expect.poll(() => frame.evaluate((element) => getComputedStyle(element).scale)).toBe('none');
  await page.waitForTimeout(400);
  expect(await frame.evaluate((element) => getComputedStyle(element).scale)).toBe('none');
  const legend = page.locator('#heroLegend');
  await legend.tap();
  await page.waitForTimeout(800);
  expect(await legend.evaluate((element) => getComputedStyle(element).rotate)).toBe('-3deg');
  await context.close();
});

test('on PC the same elements still react to hover', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  await page.locator('#photoFrame').hover();
  await expect.poll(() => page.locator('#photoFrame').evaluate((element) => getComputedStyle(element).scale)).toBe('1.03');
});

/* ===== coming next: できた場所（VRChatアセット・note記事一覧・配布アプリ）と、まだの場所 ===== */
test('coming next lists the VRChat assets, the note article list and the app list before the COMING SOON slots', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  const live = page.locator('.next-card .slot-live');
  await expect(live).toHaveCount(3);
  await expect(live.locator('strong')).toHaveText(['VRChatアセット', 'note記事一覧', '配布アプリ']);
  await expect(live.locator('.slot-num')).toHaveText(['01', '02', '03']);
  expect(await live.evaluateAll((links) => links.map((link) => link.getAttribute('href')))).toEqual(['/vrchat-assets/', '/blog/', '/apps/']);
  await expect(page.locator('.next-card .slot-soon .slot-num')).toHaveText(['04', '05', '06']);
  await live.nth(2).scrollIntoViewIfNeeded();
  await live.nth(2).click();
  await expect(page).toHaveURL(/\/apps\/$/);
  await expect(page.locator('h1')).toHaveText('配布アプリ');
});

/* ===== COMING SOON は404へ ===== */
test('the COMING SOON slots lead to the 404 page', async ({page}) => {
  await mockNetwork(page);
  const notFound = fs.readFileSync(path.join(rootPath, '404.html'), 'utf8');
  // GitHub Pages answers unknown paths with 404.html; the local test server does not, so imitate it.
  await page.route('**/coming-soon/**', (route) => route.fulfill({status: 404, contentType: 'text/html; charset=utf-8', body: notFound}));
  await ready(page, '/v/');
  const slots = page.locator('.slot-soon');
  await expect(slots).toHaveCount(3);
  await expect(slots.first()).toHaveAccessibleName('04 COMING SOON');
  expect(await slots.evaluateAll((links) => links.map((link) => link.getAttribute('href')))).toEqual(['04', '05', '06'].map((number) => `/coming-soon/${number}/`));
  await slots.nth(0).scrollIntoViewIfNeeded();
  await slots.nth(0).click();
  await expect(page).toHaveURL(/\/coming-soon\/04\/$/);
  await expect(page.locator('#errorTitle')).toHaveText('このページは、まだ存在しないみたいです。');
  await expect(page.locator('#errorPath')).toHaveText('/coming-soon/04/');
  await expect(page.locator('#errorZero')).toBeVisible();
});

/* ===== 検索エンジンの公式ロゴと、時計のピル ===== */
test('the toolbar search shows the official logo of each search engine', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/links.html');
  await page.locator('#searchButton').click();
  const icon = page.locator('#searchDialog .search-engine-icon');
  for (const engine of ['google', 'duckduckgo', 'brave', 'bing', 'mojeek']) {
    await page.locator('#searchDialog select[name="engine"]').selectOption(engine);
    await expect(icon).toHaveAttribute('src', `/assets/search-engines/official/${engine}.svg`);
    await expect.poll(() => icon.evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
  }
  // The legacy site keeps its own single-colour icons.
  expect(fs.readFileSync(path.join(rootPath, 'legacy/site-search.js'), 'utf8')).toContain("'/assets/search-engines/google.svg'");
});

for (const width of [320, 1440]) {
  test(`the clock pill keeps one line and the same width in 24h and 12h mode at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 800});
    await mockNetwork(page);
    await ready(page, '/v/');
    const clock = page.locator('#clock');
    const measure = () => clock.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return {lines: range.getClientRects().length, width: element.getBoundingClientRect().width, fits: range.getBoundingClientRect().width <= element.clientWidth - 2 * parseFloat(getComputedStyle(element).paddingLeft) + 0.5};
    });
    const twentyFour = await measure();
    await clock.click();
    await expect(clock).toHaveText(/^(AM|PM) \d{1,2}:\d{2}$/);
    // Also try the widest possible 12-hour text.
    await clock.evaluate((element) => { element.textContent = 'PM 10:08'; });
    const twelve = await measure();
    expect(twentyFour).toEqual({lines: 1, width: twelve.width, fits: true});
    expect(twelve.lines).toBe(1);
    expect(twelve.fits).toBe(true);
    await expectNoHorizontalOverflow(page);
    const toolbar = await page.locator('#toolbar').boundingBox();
    expect(toolbar.x).toBeGreaterThanOrEqual(0);
    expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(width);
  });
}

/* ===== 右のメニュー: note記事（記事一覧）と配布アプリ ===== */
test('the right menu offers the article list and the (upcoming) app list', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/v/');
  await page.locator('#rightTab').click();
  const nav = page.locator('#rightSheet .sheet-nav a');
  await expect(nav.locator('strong')).toHaveText(['リンク集', 'VRChat向けアセット', 'note記事', '配布アプリ']);
  await expect(page.locator('#rightSheet a', {hasText: '最新の記事'})).toHaveCount(0);
  await expect(nav.nth(2)).toHaveAttribute('href', '/blog/');
  await expect(nav.nth(3)).toHaveAttribute('href', '/apps/');
  expect(await audit(page)).toEqual([]);
});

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

test('the app pages are in the sitemap', async () => {
  const sitemap = fs.readFileSync(path.join(rootPath, 'sitemap.xml'), 'utf8');
  expect(sitemap).toContain('<loc>https://superzero1288.github.io/apps/</loc>');
  expect(sitemap).toContain('<loc>https://superzero1288.github.io/f-launcher/</loc>');
  expect(sitemap).toContain('<loc>https://superzero1288.github.io/droidhub/</loc>');
  expect(sitemap).not.toContain('/apps/f-launcher/');
});

for (const width of [320, 1440]) {
  test(`the note article list shows every synced article at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    const articles = JSON.parse(fs.readFileSync(path.join(rootPath, 'blog/articles.json'), 'utf8'));
    await mockNetwork(page);
    await ready(page, '/blog/');
    await expect(page.locator('h1')).toHaveText('note記事');
    const cards = page.locator('#articleList .article-card');
    await expect(cards).toHaveCount(articles.length);
    await expect(cards.locator('strong')).toHaveText(articles.map((article) => article.title));
    expect(await cards.evaluateAll((links) => links.map((link) => link.getAttribute('href'))))
      .toEqual(articles.map((article) => (article.generated ? `/blog/${article.id}.html` : article.sourceUrl)));
    await expectNoHorizontalOverflow(page);
    await cards.first().click();
    await expect(page).toHaveURL(new RegExp(`/blog/${articles[0].id}\\.html$`));
    await expect(page.locator('#siteLoader')).toHaveCount(0);
    await page.locator('.article-end a[href="/blog/"]').click();
    await expect(page).toHaveURL(/\/blog\/$/);
  });
}

for (const mode of ['light', 'dark']) {
  test(`the note article list passes the accessibility audit in ${mode} mode`, async ({page}) => {
    await page.emulateMedia({colorScheme: mode});
    if (mode === 'light') await page.addInitScript(() => localStorage.setItem('zero-next-appearance', JSON.stringify({mode: 'light'})));
    await mockNetwork(page);
    await ready(page, '/blog/');
    expect(await audit(page)).toEqual([]);
  });
}

/* ===== トップページは2つ: VRChat向け（/v/）とガジェット向け（/g/）。いちばん上（/）は2つを選ぶハブ ===== */
for (const width of [320, 390, 1440]) {
  test(`the site root is a dark hub that mixes both designs and leads to /v/ and /g/ at ${width}px`, async ({page}) => {
    await page.setViewportSize({width, height: 900});
    await mockNetwork(page);
    await ready(page, '/');
    const html = page.locator('html');
    await expect(page.locator('h1')).toHaveAccessibleName('ぜろくんでんせつ');
    await expect(html).toHaveAttribute('data-hub', 'mix');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(18, 17, 19)');
    // 名前は「VRChat」「ガジェット」（「〜向け」は付けない）
    await expect(page.locator('.hub-card-name')).toHaveText(['VRChat', 'ガジェット']);
    expect(await page.locator('.hub-card').evaluateAll((cards) => cards.map((card) => card.textContent).join(''))).not.toMatch(/向け|ページです/);
    await expect(page.locator('.hub-card-v')).toHaveAttribute('href', '/v/');
    await expect(page.locator('.hub-card-g')).toHaveAttribute('href', '/g/');
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://superzero1288.github.io/');
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    expect(await audit(page)).toEqual([]);
  });
}

test('on a PC, hovering a choice on the hub turns the page into that homepage theme without moving anything', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/');
  const html = page.locator('html');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const boxes = () => page.evaluate(() => ['.hub-head', '.hub-title', '.hub-lead', '.hub-card-v', '.hub-card-g'].map((selector) => {
    const rect = document.querySelector(selector).getBoundingClientRect();
    return [selector, Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)];
  }));
  // 何もしていないときは、2つを混ぜたダークの見た目。PC では2枚が横に並び、スクロールの案内は出さない
  await expect.poll(background).toBe('rgb(18, 17, 19)');
  await expect(page.locator('.hub-layer-mix')).toHaveCSS('opacity', '1');
  await expect(page.locator('.hub-hint')).toBeHidden();
  const [vBox, gBox] = [await page.locator('.hub-card-v').boundingBox(), await page.locator('.hub-card-g').boundingBox()];
  expect(Math.round(vBox.y)).toBe(Math.round(gBox.y));
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollSnapType)).toBe('none');
  const layout = await boxes();
  // VRChat のカードにカーソルを当てると、/v/ のテーマ（深いピンクの面・ポップな見出し）
  await page.mouse.move(vBox.x + vBox.width / 2, vBox.y + vBox.height / 2);
  await expect(html).toHaveAttribute('data-hub', 'v');
  await expect(page.locator('.hub-title .hub-swap.is-v')).toHaveCSS('opacity', '1');
  await expect.poll(() => page.locator('.hub-layer-v').evaluate((element) => getComputedStyle(element).opacity)).toBe('1');
  await expect.poll(background).not.toBe('rgb(18, 17, 19)');
  expect(await audit(page)).toEqual([]);
  // ガジェットのカードへ移ると、/g/ のテーマ「Prism」（M3 の面の色・水色）
  await page.mouse.move(gBox.x + gBox.width / 2, gBox.y + gBox.height / 2, {steps: 8});
  await expect(html).toHaveAttribute('data-hub', 'g');
  await expect.poll(background).toBe('rgb(16, 20, 24)');
  await expect(page.locator('.hub-title .hub-swap.is-g')).toHaveCSS('opacity', '1');
  expect(await audit(page)).toEqual([]);
  // カードから離れると、混ぜた見た目に戻る。どの状態でも、見出しとカードの位置と大きさは変わらない
  await page.mouse.move(5, 5, {steps: 4});
  await expect(html).toHaveAttribute('data-hub', 'mix');
  await expect.poll(background).toBe('rgb(18, 17, 19)');
  await expect.poll(boxes).toEqual(layout);
  // キーボードで選んだときも変わる
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator('.hub-card-v')).toBeFocused();
  await expect(html).toHaveAttribute('data-hub', 'v');
  await page.keyboard.press('Tab');
  await expect(page.locator('.hub-card-g')).toBeFocused();
  await expect(html).toHaveAttribute('data-hub', 'g');
});

test('on a PC, scrolling the hub does not change the theme', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 520});
  await mockNetwork(page);
  await ready(page, '/');
  await page.mouse.move(5, 5);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await page.waitForTimeout(400);
  await expect(page.locator('html')).toHaveAttribute('data-hub', 'mix');
});

test('on phones, scrolling the hub picks the card in the middle of the screen, stops it there and uses its theme', async ({browser}) => {
  const context = await browser.newContext({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true});
  const page = await context.newPage();
  await mockNetwork(page);
  await ready(page, '/');
  const html = page.locator('html');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  // カードの真ん中と、画面の真ん中のずれ
  const offset = (selector) => page.locator(selector).evaluate((card) => { const rect = card.getBoundingClientRect(); return Math.round(rect.top + rect.height / 2 - innerHeight / 2); });
  // ページの中での位置と大きさ（テーマで変わらない）
  const boxes = () => page.evaluate(() => ['.hub-title', '.hub-lead', '.hub-card-v', '.hub-card-g'].map((selector) => {
    const rect = document.querySelector(selector).getBoundingClientRect();
    return [selector, Math.round(rect.x), Math.round(rect.y + scrollY), Math.round(rect.width), Math.round(rect.height)];
  }));
  // いちばん上は、2つを混ぜたダークの見た目と「スクロールして選ぶ」の案内
  await expect(html).toHaveAttribute('data-hub', 'mix');
  await expect.poll(background).toBe('rgb(18, 17, 19)');
  await expect(page.locator('.hub-hint')).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollSnapType)).toBe('y mandatory');
  await expectNoHorizontalOverflow(page);
  const layout = await boxes();
  // 下へスクロールすると、VRChat のカードが真ん中で止まり、/v/ のテーマになる
  await page.mouse.wheel(0, 500);
  await expect(html).toHaveAttribute('data-hub', 'v');
  await expect.poll(async () => Math.abs(await offset('.hub-card-v')), {timeout: 4000}).toBeLessThanOrEqual(2);
  await expect(page.locator('.hub-title .hub-swap.is-v')).toHaveCSS('opacity', '1');
  await expect.poll(background).not.toBe('rgb(18, 17, 19)');
  await page.waitForTimeout(900);
  expect(await audit(page)).toEqual([]);
  // さらに下へ: ガジェットのカードが真ん中で止まり、/g/ のテーマになる
  await page.mouse.wheel(0, 500);
  await expect(html).toHaveAttribute('data-hub', 'g');
  await expect.poll(async () => Math.abs(await offset('.hub-card-g')), {timeout: 4000}).toBeLessThanOrEqual(2);
  await expect.poll(background).toBe('rgb(16, 20, 24)');
  await page.waitForTimeout(900);
  expect(await audit(page)).toEqual([]);
  await expectNoHorizontalOverflow(page);
  // いちばん上へ戻ると、混ぜた見た目。どのテーマでも、見出しとカードの位置と大きさは変わらない
  await page.evaluate(() => scrollTo({top: 0, behavior: 'instant'}));
  await expect(html).toHaveAttribute('data-hub', 'mix');
  await expect.poll(boxes).toEqual(layout);
  // キーボードで選んだカードも、真ん中へ動いてテーマが変わる
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator('.hub-card-v')).toBeFocused();
  await expect(html).toHaveAttribute('data-hub', 'v');
  await expect.poll(async () => Math.abs(await offset('.hub-card-v')), {timeout: 4000}).toBeLessThanOrEqual(2);
  await page.keyboard.press('Tab');
  await expect(page.locator('.hub-card-g')).toBeFocused();
  await expect(html).toHaveAttribute('data-hub', 'g');
  // 押すと、そのページが開く
  await page.locator('.hub-card-g').tap();
  await expect(page).toHaveURL(/\/g\/$/);
  await context.close();
});

test('unknown pages show the 404 page with links to both homepages', async ({page}) => {
  const notFound = fs.readFileSync(path.join(rootPath, '404.html'), 'utf8');
  await mockNetwork(page);
  await page.route('**/no-such-page/**', (route) => route.fulfill({status: 404, contentType: 'text/html; charset=utf-8', body: notFound}));
  await ready(page, '/no-such-page/');
  await expect(page.locator('#errorTitle')).toHaveText('このページは、まだ存在しないみたいです。');
  await expect(page.getByRole('link', {name: 'VRChat向けのページへ'})).toHaveAttribute('href', '/v/');
  await expect(page.getByRole('link', {name: 'ガジェット向けのページへ'})).toHaveAttribute('href', '/g/');
  const sitemap = fs.readFileSync(path.join(rootPath, 'sitemap.xml'), 'utf8');
  for (const url of ['', 'v/', 'g/']) expect(sitemap).toContain(`<loc>https://superzero1288.github.io/${url}</loc>`);
});

test('the repository root keeps only the files that must live there', () => {
  // アイコンは assets/icons/、隠しOSの起動は os/、仮想ファイルは site/、noteの同期は scripts/ にまとめる
  const loose = fs.readdirSync(rootPath).filter((name) => /\.(svg|png|jpe?g|webp|js|mjs)$/.test(name));
  expect(loose.sort()).toEqual(['apple-touch-icon.png', 'playwright.config.js']);
  // いちばん上の index.html は、2つのページを選ぶハブ
  expect(fs.readFileSync(path.join(rootPath, 'index.html'), 'utf8')).toContain('data-hub-target="g"');
  for (const icon of ['booth.svg', 'fanbox.png', 'github.svg', 'mercari.svg', 'note.svg', 'vrc-meikan.png', 'vrchat.svg', 'x.svg', 'yahoo-fleamarket.svg', 'youtube.svg']) {
    expect(fs.existsSync(path.join(rootPath, 'assets', 'icons', icon)), icon).toBe(true);
  }
  for (const file of ['os/aether-boot.js', 'os/vastique-boot.js', 'site/zero-filesystem.js', 'scripts/sync-note.mjs']) {
    expect(fs.existsSync(path.join(rootPath, file)), file).toBe(true);
  }
  expect(fs.readFileSync(path.join(rootPath, '.github/workflows/sync-note.yml'), 'utf8')).toContain('node scripts/sync-note.mjs');
});

test('the link directories load their service icons from assets/icons/', async ({page}) => {
  const missing = [];
  page.on('response', (response) => {
    const target = new URL(response.url());
    if (['127.0.0.1', 'localhost'].includes(target.hostname) && response.status() >= 400) missing.push(target.pathname);
  });
  await mockNetwork(page);
  for (const url of ['/links.html', '/legacy/links.html']) {
    await ready(page, url);
    const icons = await page.locator('img[src^="/assets/icons/"]').evaluateAll((images) => images.map((image) => image.complete && image.naturalWidth > 0));
    expect(icons.length, url).toBeGreaterThan(5);
    expect(icons.every(Boolean), url).toBe(true);
  }
  expect(missing).toEqual([]);
});

for (const width of [320, 390, 1440]) {
  for (const theme of ['dark', 'light']) {
    test(`the gadget homepage (/g/) shows the same content in the Prism theme at ${width}px (${theme})`, async ({page}) => {
      await page.setViewportSize({width, height: 900});
      // 端末の設定がライトでも、最初はダーク。ライトは、切り替えて保存したときだけ
      await page.emulateMedia({colorScheme: 'light'});
      if (theme === 'light') await page.addInitScript(() => localStorage.setItem('zero-gadget-theme', 'light'));
      await mockNetwork(page);
      await ready(page, '/g/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      // ガジェット用のアカウント（アイコン・名前・ひとこと）
      await expect(page.locator('h1')).toHaveText('ぜろくんでんせつ');
      await expect(page.locator('.g-handle')).toHaveText('@ZErrrrrO_1288');
      await expect(page.locator('.g-bio')).toContainText('スマホ好きの成れの果て');
      await expect.poll(() => page.locator('.g-avatar').evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
      // /v/ と同じ内容: プロフィール・PC環境とスマホ布陣（content/ のファイル）・端末・リンク・note・GitHub・これから
      await expect(page.locator('.g-about-desc')).toHaveText('趣味でUnityをしている一般高校生！いろんなことをしたいです');
      await expect(page.locator('.g-tags li')).toHaveText(['Unity', 'VRChat', 'アセット配布', 'ガジェット']);
      const pcLines = fs.readFileSync(path.join(rootPath, 'content/profile-pc.txt'), 'utf8').split(/\r?\n/).filter((line) => line.trim());
      const phoneLines = fs.readFileSync(path.join(rootPath, 'content/profile-phones.txt'), 'utf8').split(/\r?\n/).filter((line) => line.trim());
      await expect(page.locator('[data-spec-source="/content/profile-pc.txt"] div')).toHaveCount(pcLines.length);
      await expect(page.locator('[data-spec-source="/content/profile-phones.txt"] div')).toHaveCount(phoneLines.length);
      await expect(page.locator('#deviceList div')).toHaveCount(12);
      await expect(page.locator('.g-link').first()).toHaveAttribute('href', 'https://x.com/ZErrrrrO_1288');
      expect(await page.locator('.g-link').evaluateAll((links) => links.map((link) => link.getAttribute('href')))).toEqual(expect.arrayContaining(['https://x.com/ZErrrrrO_VRC', 'https://www.youtube.com/@ZErrrrrO_VRC', 'https://zerrrrro.booth.pm/', 'https://github.com/SuperZero1288', '/links.html']));
      await expect(page.locator('#noteList .g-note').first()).toHaveAttribute('href', /^\/blog\/n[0-9a-f]+\.html$/);
      await expect(page.locator('.g-next:not(.is-soon)')).toHaveCount(3);
      expect(await page.locator('.g-next').evaluateAll((links) => links.map((link) => link.getAttribute('href')))).toEqual(['/vrchat-assets/', '/blog/', '/apps/', '/coming-soon/04/', '/coming-soon/05/', '/coming-soon/06/']);
      await page.locator('#repoTab').click();
      await expect(page.locator('#repoList a')).toHaveCount(3);
      await page.locator('#noteTab').click();
      // 色は通常の Material 3 の surface（Tonal Spot 2021。アイコンの髪の水色 #9cc6ee から作った配色）。ピンクは使わない
      expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(theme === 'dark' ? 'rgb(16, 20, 24)' : 'rgb(247, 249, 255)');
      // テーマ「Prism」: 内容のカードは、M3 の面の色（透けない）に Fluent の 1px の縁と影。グラデーションや粒の飾りはない
      const alpha = (color) => {
        const legacy = color.match(/^rgba?\(([^)]*)\)$/);
        if (legacy) { const parts = legacy[1].split(',').map(Number); return parts.length === 4 ? parts[3] : 1; }
        const modern = color.match(/\/\s*([\d.]+)\s*\)$/);
        return modern ? Number(modern[1]) : 1;
      };
      const surfaces = await page.locator('.g-card, .g-links, .g-note, .g-next:not(.is-soon)').evaluateAll((items, source) => {
        const alpha = new Function(`return ${source}`)();
        return items.filter((item) => item.checkVisibility()).map((item) => {
          const style = getComputedStyle(item);
          return {
            name: item.classList[0],
            opaque: alpha(style.backgroundColor) === 1,
            plain: style.backgroundImage === 'none',
            stroke: style.borderTopWidth === '1px' && style.borderTopStyle === 'solid',
            shadow: style.boxShadow !== 'none' && !style.boxShadow.includes('inset'),
          };
        });
      }, alpha.toString());
      expect(surfaces.length).toBeGreaterThan(10);
      expect(surfaces.filter((surface) => !(surface.opaque && surface.plain && surface.stroke && surface.shadow))).toEqual([]);
      // 後ろが透けてぼけるガラス（Liquid Glass）は、画面に浮かぶバーだけ（PC は上のバー、スマホは上のバーと下のタブバー）
      const glass = width > 860 ? ['g-top-inner'] : ['g-top-inner', 'g-tabbar-inner'];
      expect(await page.locator('.g-glass').evaluateAll((items) => items.filter((item) => item.checkVisibility()).map((item) => item.classList[0]))).toEqual(glass);
      expect(await page.locator('body *').evaluateAll((items) => items.filter((item) => item.checkVisibility() && getComputedStyle(item).backdropFilter !== 'none').map((item) => item.classList[0]))).toEqual(glass);
      expect(await page.locator('.g-glass').evaluateAll((items, source) => {
        const alpha = new Function(`return ${source}`)();
        return items.filter((item) => item.checkVisibility()).every((item) => /blur\(/.test(getComputedStyle(item).backdropFilter) && alpha(getComputedStyle(item).backgroundColor) < 1);
      }, alpha.toString())).toBe(true);
      // 飾り（土台のぼかし・粒・レンズ・スクロールの端のぼかし）は使わない
      await expect(page.locator('.g-mica, .g-edge, #g-lens')).toHaveCount(0);
      expect(await page.locator('body *').evaluateAll((items) => items.some((item) => /feTurbulence/.test(getComputedStyle(item).backgroundImage)))).toBe(false);
      // 更新の切り替え（M3 のセグメントボタン）: 選んだ側のしずくは M3 の secondary container
      expect(await page.locator('.g-tabs').evaluate((tabs) => getComputedStyle(tabs, '::before').backgroundColor)).toBe(theme === 'dark' ? 'rgb(57, 72, 87)' : 'rgb(212, 228, 246)');
      // 文字はすべて太字（700 以上）で、見出しはさらに太い（800）
      expect(await page.locator('body *').evaluateAll((items) => items
        .filter((item) => item.checkVisibility() && [...item.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()))
        .filter((item) => Number(getComputedStyle(item).fontWeight) < 700)
        .map((item) => `${item.tagName.toLowerCase()}.${item.className}`))).toEqual([]);
      expect(await page.locator('h1, h2').evaluateAll((items) => items.every((item) => getComputedStyle(item).fontWeight === '800'))).toBe(true);
      // Material 3 は Expressive ではない通常のもの（形の変わるアイコンや見出しの形は使わない）
      await expect(page.locator('link[href*="shapes.css"]')).toHaveCount(0);
      expect(await page.locator('.g-index-tile, .g-next-num, .g-avatar, .g-avatar-wrap').evaluateAll((items) => items.every((item) => getComputedStyle(item).clipPath === 'none'))).toBe(true);
      await expectNoHorizontalOverflow(page);
      await page.evaluate(() => document.querySelectorAll('.g-reveal').forEach((item) => item.classList.add('is-in')));
      await page.waitForTimeout(700);
      expect(await audit(page)).toEqual([]);
    });
  }
}

test('on phones, the gadget homepage has a Liquid Glass tab bar whose drop slides to the current section and that shrinks while scrolling down', async ({browser}) => {
  const context = await browser.newContext({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true});
  const page = await context.newPage();
  await mockNetwork(page);
  await ready(page, '/g/');
  const tabbar = page.locator('#tabbar');
  await expect(tabbar).toBeVisible();
  await expect(page.locator('.g-nav')).toBeHidden();
  await expect(tabbar.locator('a')).toHaveText(['Profile', 'Spec', 'Links', 'Updates', 'Next']);
  await expect(tabbar).not.toHaveClass(/is-min/);
  // いちばん上では、どこも選んでいない（しずくは出さない）
  await expect(tabbar.locator('a[aria-current="true"]')).toHaveCount(0);
  await expect(page.locator('.g-tab-indicator')).toHaveCSS('opacity', '0');
  // しずく（M3 のアクティブインジケーター）は1つだけで、選んでいるアイコンの真後ろへ滑ってくる
  const dropGap = () => page.evaluate(() => {
    const drop = document.querySelector('.g-tab-indicator').getBoundingClientRect();
    const icon = document.querySelector('.g-tabbar a[aria-current="true"] .g-tab-icon').getBoundingClientRect();
    return Math.round(Math.abs(drop.left + drop.width / 2 - (icon.left + icon.width / 2)) + Math.abs(drop.top + drop.height / 2 - (icon.top + icon.height / 2)) + Math.abs(drop.width - icon.width));
  });
  // 下へスクロールすると小さくなり（文字がたたまれる）、今いる場所は塗りのアイコンで示す
  for (let i = 0; i < 6; i += 1) await page.mouse.wheel(0, 300);
  await expect(tabbar).toHaveClass(/is-min/);
  await expect(tabbar.locator('a[aria-current="true"]')).toHaveCount(1);
  await expect(tabbar.locator('a[aria-current="true"] .g-ico-filled')).toBeVisible();
  await expect(tabbar.locator('a[aria-current="true"] .g-ico-regular')).toBeHidden();
  await expect.poll(dropGap).toBeLessThanOrEqual(1);
  await expect(page.locator('.g-tab-indicator')).toHaveCSS('opacity', '1');
  expect(await page.locator('.g-tab-indicator').evaluate((drop) => getComputedStyle(drop).backgroundColor)).toBe('rgb(57, 72, 87)');
  await expect(page.locator('html')).toHaveClass(/g-scrolled/);
  // 上へ戻すと、元の大きさに
  await page.mouse.wheel(0, -200);
  await expect(tabbar).not.toHaveClass(/is-min/);
  // 押すと、その場所へ移る
  await tabbar.getByRole('link', {name: 'Links'}).tap();
  await expect(page).toHaveURL(/#links$/);
  await expect.poll(() => page.locator('#links').evaluate((section) => Math.round(section.getBoundingClientRect().top))).toBeLessThan(140);
  // しずくは押した場所へ移り、スクロールのあいだもバーは小さくならない
  await expect(tabbar.locator('a[aria-current="true"]')).toHaveText('Links');
  await expect.poll(dropGap).toBeLessThanOrEqual(1);
  await expect(tabbar).not.toHaveClass(/is-min/);
  await expectNoHorizontalOverflow(page);
  await page.evaluate(() => document.querySelectorAll('.g-reveal').forEach((item) => item.classList.add('is-in')));
  await page.waitForTimeout(700);
  expect(await audit(page)).toEqual([]);
  await context.close();
});

test('the gadget homepage drops the glass when transparency or motion should be reduced', async ({page}) => {
  await page.emulateMedia({reducedMotion: 'reduce'});
  await page.addInitScript(() => {
    // 「透明度を下げる」は Playwright で切り替えられないので、メディアクエリの答えを差し替える
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query) => (/prefers-reduced-transparency/.test(query) ? {matches: true, media: query, addEventListener() {}, removeEventListener() {}} : original(query));
  });
  await mockNetwork(page);
  await ready(page, '/g/');
  // 動きを減らす: 出てくる動きも、カードが浮く動きもない。押しても波紋は出ない
  expect(await page.locator('.g-reveal').evaluateAll((items) => items.every((item) => getComputedStyle(item).opacity === '1'))).toBe(true);
  expect(await page.locator('.g-note').first().evaluate((note) => getComputedStyle(note).transitionDuration)).toBe('0s');
  await page.locator('.g-btn-tonal').dispatchEvent('pointerdown', {button: 0, clientX: 10, clientY: 10});
  await expect(page.locator('.g-ripple')).toHaveCount(0);
  // 「透明度を下げる」のときのガラスは CSS で不透明になる（ここではルールがあることを確かめる）
  const rule = await page.evaluate(() => [...document.styleSheets].flatMap((sheet) => { try { return [...sheet.cssRules]; } catch { return []; } })
    .some((rule) => rule.media && /prefers-reduced-transparency/.test(rule.media.mediaText) && /backdrop-filter:\s*none/.test(rule.cssText)));
  expect(rule).toBe(true);
});

test('on a PC, the gadget homepage marks the current section with a Fluent line that moves to the chosen link, and ripples where it is pressed', async ({page}) => {
  await page.setViewportSize({width: 1440, height: 900});
  await mockNetwork(page);
  await ready(page, '/g/');
  const nav = page.locator('.g-nav');
  const line = page.locator('.g-nav-indicator');
  // いちばん上では、どこも選んでいない（線は出さない）
  await expect(nav.locator('a[aria-current="true"]')).toHaveCount(0);
  await expect(line).toHaveCSS('opacity', '0');
  // 押すとその場所へ移り、選んだ文字の下に Fluent の線（M3 の primary）が来る
  const gap = () => page.evaluate(() => {
    const mark = document.querySelector('.g-nav-indicator').getBoundingClientRect();
    const link = document.querySelector('.g-nav a[aria-current="true"]').getBoundingClientRect();
    return Math.round(Math.abs(mark.left - (link.left + 16)) + Math.abs(mark.right - (link.right - 16)));
  });
  await nav.getByRole('link', {name: 'Spec'}).click();
  await expect(nav.locator('a[aria-current="true"]')).toHaveText('Spec');
  await expect.poll(gap).toBeLessThanOrEqual(1);
  await expect(line).toHaveCSS('opacity', '1');
  expect(await line.evaluate((mark) => getComputedStyle(mark).backgroundColor)).toBe('rgb(154, 204, 250)');
  // 遠くを選んでも、途中の場所には寄り道しない
  await page.evaluate(() => {
    window.visited = [];
    new MutationObserver(() => window.visited.push(document.querySelector('.g-nav a[aria-current="true"]')?.textContent)).observe(document.querySelector('.g-nav'), {attributes: true, subtree: true, attributeFilter: ['aria-current']});
  });
  await nav.getByRole('link', {name: 'Next'}).click();
  await expect(page).toHaveURL(/#next$/);
  await expect(nav.locator('a[aria-current="true"]')).toHaveText('Next');
  await expect.poll(gap).toBeLessThanOrEqual(1);
  await page.waitForTimeout(300);
  expect([...new Set(await page.evaluate(() => window.visited))]).toEqual(['Next']);
  // カーソルを当てると M3 の状態レイヤー（8%）。押すと、M3 の波紋が押した場所から広がり、離すと消える
  await page.evaluate(() => document.querySelectorAll('.g-reveal').forEach((item) => item.classList.add('is-in')));
  const link = page.locator('.g-link').nth(1);
  await link.scrollIntoViewIfNeeded();
  const box = await link.boundingBox();
  await page.mouse.move(box.x + 30, box.y + 20);
  await expect.poll(() => link.evaluate((item) => getComputedStyle(item, '::before').opacity)).toBe('0.08');
  await page.mouse.down();
  await expect(link.locator('.g-ripple')).toHaveCount(1);
  await page.mouse.up();
  await expect(link.locator('.g-ripple')).toHaveCount(0);
});

test('the gadget homepage remembers the chosen theme and the other pages lead back to it', async ({page}) => {
  await page.emulateMedia({colorScheme: 'dark'});
  await mockNetwork(page);
  await ready(page, '/g/');
  const toggle = page.locator('#themeToggle');
  await expect(toggle).toHaveAccessibleName('ライトモードにする');
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(toggle).toHaveAccessibleName('ダークモードにする');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  // ガジェット向けのページから来たときは、ほかのページの「戻る」も /g/ へ
  await page.locator('.g-footer-nav a[href="/links.html"]').click();
  await expect(page).toHaveURL(/\/links\.html$/);
  await expect(page.locator('#toolbar a[data-home]')).toHaveAttribute('href', '/g/');
  await expect(page.locator('.page-actions a[data-home]')).toHaveAttribute('href', '/g/#content');
  await expect(page.locator('.page-footer a[data-home]')).toHaveAttribute('href', '/g/');
  await page.goto('/f-launcher/');
  await expect(page.locator('.fl-footer a[data-home]')).toHaveAttribute('href', '/g/');
  // VRChat向けのページから来たときは /v/ へ
  await ready(page, '/v/');
  await ready(page, '/blog/');
  await expect(page.locator('#toolbar a[data-home]')).toHaveAttribute('href', '/v/');
  await expect(page.locator('.page-footer a[data-home]')).toHaveAttribute('href', '/v/');
});

// 下のページ（リンク集・note記事・アセット配布・404）は、来たほうのトップページの見た目で表示する（アドレスは同じ）
const sharedPages = ['/links.html', '/blog/', '/blog/n8d41d4a76214.html', '/vrchat-assets/', '/404.html'];
const lookOf = (page) => page.evaluate(() => ({
  look: document.documentElement.classList.contains('g-look') ? 'g' : 'v',
  // 使わないほうの見た目の CSS は止まっている
  active: [...document.querySelectorAll('link[data-look]')].filter((link) => link.media !== 'not all').map((link) => link.dataset.look),
  home: sessionStorage.getItem('zero-home'),
}));

for (const width of [390, 1440]) {
  for (const theme of ['dark', 'light']) {
    for (const url of sharedPages) {
      test(`after the gadget homepage, ${url} uses the Prism theme at ${width}px (${theme})`, async ({page}) => {
        await page.setViewportSize({width, height: 900});
        await page.emulateMedia({colorScheme: 'light'});
        await page.addInitScript((value) => {
          sessionStorage.setItem('zero-home', 'g');
          if (value === 'light') localStorage.setItem('zero-gadget-theme', 'light');
        }, theme);
        await mockNetwork(page);
        await ready(page, url);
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
}

test('a shared page picks its look from ?g / ?v, then the address of a 404, then the homepage last opened in this tab', async ({page}) => {
  const notFound = fs.readFileSync(path.join(rootPath, '404.html'), 'utf8');
  await mockNetwork(page);
  await page.route(/\/[gv]\/no-such-page\/$/, (route) => route.fulfill({status: 404, contentType: 'text/html; charset=utf-8', body: notFound}));
  // 何も開いていないタブでは、VRChat向けの見た目
  await ready(page, '/links.html');
  expect(await lookOf(page)).toEqual({look: 'v', active: ['v', 'v', 'v', 'v'], home: null});
  await expect(page.locator('#hueButton')).toBeVisible();
  // ?g で、ガジェット向けに。このタブで覚えて、ほかのページも同じ見た目になる
  await ready(page, '/links.html?g');
  expect(await lookOf(page)).toEqual({look: 'g', active: ['g', 'g'], home: 'g'});
  await ready(page, '/blog/');
  expect(await lookOf(page)).toEqual({look: 'g', active: ['g', 'g'], home: 'g'});
  await expect(page.locator('.page-actions a[data-home]').first()).toHaveAttribute('href', '/g/#content');
  // ?v で、VRChat向けに戻す
  await ready(page, '/vrchat-assets/?v');
  expect(await lookOf(page)).toEqual({look: 'v', active: ['v', 'v', 'v', 'v', 'v'], home: 'v'});
  await ready(page, '/404.html');
  expect((await lookOf(page)).look).toBe('v');
  // 404 は、アドレスが /g/… なら、覚えている見た目よりそちらを優先する
  await ready(page, '/g/no-such-page/');
  expect(await lookOf(page)).toEqual({look: 'g', active: ['g', 'g'], home: 'g'});
  await expect(page.locator('#toolbar a[data-home]')).toHaveAttribute('href', '/g/');
  await ready(page, '/v/no-such-page/');
  expect(await lookOf(page)).toEqual({look: 'v', active: ['v', 'v', 'v', 'v'], home: 'v'});
  // /g/ を開くと、そのあとのページはガジェット向け。/v/ を開くと VRChat向け
  await ready(page, '/g/');
  await ready(page, '/vrchat-assets/');
  expect((await lookOf(page)).look).toBe('g');
  await ready(page, '/v/');
  await expect(page.locator('html')).not.toHaveClass(/g-look/);
  await ready(page, '/links.html');
  expect((await lookOf(page)).look).toBe('v');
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

test('in the gadget look, the theme button of a shared page uses the gadget homepage setting and its circle reveal', async ({page}) => {
  await page.emulateMedia({colorScheme: 'dark'});
  await mockNetwork(page);
  await ready(page, '/blog/n8d41d4a76214.html?g');
  const button = page.locator('#themeButton');
  await expect(button).toHaveAccessibleName('ライトモードにする');
  await expect(page.locator('#themeIcon path')).toHaveAttribute('d', /^M12 2c\.41/);
  await page.evaluate(() => {
    window.__morph = false;
    new MutationObserver(() => { if (document.documentElement.classList.contains('g-theme-morph')) window.__morph = true; })
      .observe(document.documentElement, {attributes: true, attributeFilter: ['class']});
  });
  await button.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(button).toHaveAccessibleName('ダークモードにする');
  expect(await page.evaluate(() => window.__morph)).toBe(true);
  await expect(page.locator('html')).not.toHaveClass(/g-theme-morph/);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f7f9ff');
  expect(await page.evaluate(() => [localStorage.getItem('zero-gadget-theme'), localStorage.getItem('zero-next-appearance')])).toEqual(['light', null]);
  // /g/ もライトになり、VRChat向けの見た目のページはダークのまま
  await ready(page, '/g/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await ready(page, '/links.html?v');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('in the gadget look, pressing a link row spreads a ripple from the pointer', async ({page}) => {
  await mockNetwork(page);
  await ready(page, '/links.html?g');
  const row = page.locator('.link-row').first();
  const box = await row.boundingBox();
  await page.mouse.move(box.x + 40, box.y + 20);
  await expect.poll(() => row.evaluate((item) => getComputedStyle(item, '::after').opacity)).toBe('0.08');
  await page.mouse.down();
  await expect(row.locator('.g-ripple')).toHaveCount(1);
  await page.mouse.up();
  await expect(row.locator('.g-ripple')).toHaveCount(0);
});

test('the note sync script writes new articles with both looks', () => {
  const script = fs.readFileSync(path.join(rootPath, 'scripts/sync-note.mjs'), 'utf8');
  for (const file of ['blog/n8d41d4a76214.html', 'blog/n2047bebac9f0.html']) {
    const page = fs.readFileSync(path.join(rootPath, file), 'utf8');
    const head = (html) => html.slice(html.indexOf('<link rel="preconnect"'), html.indexOf('</head>'));
    expect(head(page), file).toBe(head(script.slice(script.indexOf('function articleDocument'))));
  }
  expect(script).toContain('/site/gadget-pages.css?v=');
});
