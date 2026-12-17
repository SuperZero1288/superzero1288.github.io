import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// このファイルは scripts/ にあるので、サイトのいちばん上はひとつ上のフォルダ
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const noteProfileUrl = (process.env.NOTE_PROFILE_URL || 'https://note.com/zerrrrro_1288').replace(/\/$/, '');
const rssUrl = `${noteProfileUrl}/rss`;
const youtubeChannelUrl = 'https://www.youtube.com/@ZErrrrrO_VRC';
const youtubeFeedUrl = process.env.YOUTUBE_FEED_URL || 'https://www.youtube.com/feeds/videos.xml?channel_id=UCNmVWvED9bw_QJMNL2s1Erg';
const githubReposUrl = 'https://api.github.com/users/SuperZero1288/repos?sort=updated&per_page=6';
const ownRepositoryName = 'superzero1288.github.io';
const ownCommitsUrl = `https://api.github.com/repos/SuperZero1288/${ownRepositoryName}/commits?per_page=100`;
const syncBotName = 'github-actions[bot]';
const maxHomeArticles = 3;
const maxYoutubeVideos = 3;
const maxGithubRepositories = 3;
const browserUserAgent = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36';
const socialProfiles = [
  {
    name: 'X',
    pageUrl: 'https://x.com/ZErrrrrO_VRC',
    destination: 'social-x.jpg',
    findImage: extractMetaImage,
  },
  {
    name: 'YouTube',
    pageUrl: youtubeChannelUrl,
    destination: 'social-youtube.jpg',
    findImage: extractMetaImage,
  },
  {
    name: 'BOOTH',
    pageUrl: 'https://zerrrrro.booth.pm/items',
    destination: 'social-booth.jpg',
    findImage: (html) => decodeEntities(html.match(/https:\/\/booth\.pximg\.net\/c\/128x128\/users\/[^"'<> )]+/i)?.[0] || ''),
  },
  {
    name: 'VRChat',
    pageUrl: 'https://vrchat.com/home/user/usr_5c9a7a29-fe11-4162-9ae3-9774f0e129a6',
    destination: 'social-vrchat.png',
    findImage: extractMetaImage,
  },
  {
    name: 'GitHub',
    imageUrl: 'https://github.com/SuperZero1288.png?size=460',
    destination: 'social-github.png',
  },
];

const decodeEntities = (value = '') => value
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)));

const escapeHtml = (value = '') => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const escapeAttribute = escapeHtml;

function extractMetaImage(html) {
  for (const key of ['og:image', 'twitter:image']) {
    const propertyFirst = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`, 'i'));
    const contentFirst = html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`, 'i'));
    const image = propertyFirst?.[1] || contentFirst?.[1];
    if (image) return decodeEntities(image);
  }
  return '';
}

async function syncSocialImages() {
  const assetsDirectory = path.join(projectRoot, 'assets');
  await mkdir(assetsDirectory, { recursive: true });

  for (const profile of socialProfiles) {
    try {
      let imageUrl = profile.imageUrl;
      if (!imageUrl) {
        const html = await fetchText(profile.pageUrl, browserUserAgent);
        imageUrl = profile.findImage(html);
      }
      if (!imageUrl) throw new Error('公開プロフィール画像が見つかりませんでした');

      const response = await fetch(imageUrl, { headers: { 'User-Agent': browserUserAgent } });
      if (!response.ok) throw new Error(`画像の取得に失敗しました (${response.status})`);
      if (!(response.headers.get('content-type') || '').startsWith('image/')) {
        throw new Error('取得結果が画像ではありませんでした');
      }
      await writeFile(path.join(assetsDirectory, profile.destination), Buffer.from(await response.arrayBuffer()));
      console.log(`プロフィール画像を更新: ${profile.name}`);
    } catch (error) {
      console.warn(`プロフィール画像を更新できませんでした (${profile.name}): ${error.message}`);
    }
  }
}

function textFromHtml(value = '') {
  return decodeEntities(value.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function readTag(block, tagName) {
  const match = block.match(new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i'));
  return match ? decodeEntities(match[1]).trim() : '';
}

function parseRss(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map(([, item]) => {
    const link = readTag(item, 'link');
    const idMatch = link.match(/\/n\/([^/?#]+)/);
    return {
      id: idMatch?.[1] || createHash('sha1').update(link).digest('hex').slice(0, 16),
      title: textFromHtml(readTag(item, 'title')),
      description: textFromHtml(readTag(item, 'description')).replace(/続きをみる$/, '').trim(),
      thumbnail: readTag(item, 'media:thumbnail'),
      publishedAt: readTag(item, 'pubDate'),
      sourceUrl: link,
    };
  }).filter((article) => article.title && article.sourceUrl);
}

function parseYouTubeFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)].map(([, entry]) => {
    const linkTag = entry.match(/<link\b(?=[^>]*\brel=(?:"alternate"|'alternate'))[^>]*>/i)?.[0] || '';
    const thumbnailTag = entry.match(/<media:thumbnail\b[^>]*>/i)?.[0] || '';
    const videoId = readTag(entry, 'yt:videoId');
    return {
      id: videoId,
      title: textFromHtml(readTag(entry, 'title')),
      publishedAt: readTag(entry, 'published'),
      sourceUrl: getAttribute(linkTag, 'href') || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : ''),
      thumbnail: getAttribute(thumbnailTag, 'url') || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ''),
    };
  }).filter((video) => video.title && video.sourceUrl);
}

async function fetchText(url, userAgent = 'zero-portfolio-note-sync/1.0 (+GitHub Actions)') {
  const response = await fetch(url, {
    headers: {
      'User-Agent': userAgent,
      Accept: 'text/html,application/xml;q=0.9,*/*;q=0.8',
    },
  });
  if (!response.ok) throw new Error(`${url} の取得に失敗しました (${response.status})`);
  return response.text();
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'zero-portfolio-sync/1.0 (+GitHub Actions)',
      Accept: 'application/vnd.github+json',
    },
  });
  if (!response.ok) throw new Error(`${url} の取得に失敗しました (${response.status})`);
  return response.json();
}

function extractArticleBody(html) {
  const opening = /<div\b(?=[^>]*\bdata-name=(?:"body"|'body'))[^>]*>/i.exec(html);
  if (!opening) throw new Error('本文の開始位置を見つけられませんでした');

  const tagPattern = /<\/?div\b[^>]*>/gi;
  tagPattern.lastIndex = opening.index;
  let depth = 0;
  let openingEnd = -1;
  let match;

  while ((match = tagPattern.exec(html))) {
    const isClosing = /^<\/div/i.test(match[0]);
    if (!isClosing) {
      depth += 1;
      if (openingEnd < 0) openingEnd = tagPattern.lastIndex;
    } else {
      depth -= 1;
      if (depth === 0) return html.slice(openingEnd, match.index);
    }
  }
  throw new Error('本文の終了位置を見つけられませんでした');
}

function extractBlogPosting(html) {
  for (const match of html.matchAll(/<script[^>]+type=(?:"application\/ld\+json"|'application\/ld\+json')[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(match[1]);
      const entries = Array.isArray(data?.['@graph']) ? data['@graph'] : [data];
      const posting = entries.find((entry) => entry?.['@type'] === 'BlogPosting');
      if (posting) return posting;
    } catch {
      // 別のJSON-LDが壊れていても、次の候補を確認します。
    }
  }
  return {};
}

function extensionFromUrl(url) {
  try {
    const ext = path.extname(new URL(url).pathname).toLowerCase();
    return /^\.(?:avif|gif|jpe?g|png|webp)$/.test(ext) ? ext : '.jpg';
  } catch {
    return '.jpg';
  }
}

async function downloadImage(url, articleId, label = '') {
  if (!url || url.startsWith('data:')) return url;
  const absoluteUrl = new URL(url, 'https://note.com').href;
  const digest = createHash('sha256').update(absoluteUrl).digest('hex').slice(0, 14);
  const fileName = `${label ? `${label}-` : ''}${digest}${extensionFromUrl(absoluteUrl)}`;
  const relativeFromArticle = `assets/${articleId}/${fileName}`;
  const destination = path.join(projectRoot, 'blog', 'assets', articleId, fileName);

  const response = await fetch(absoluteUrl, { headers: { 'User-Agent': 'zero-portfolio-note-sync/1.0' } });
  if (!response.ok) throw new Error(`画像の取得に失敗しました (${response.status}): ${absoluteUrl}`);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, Buffer.from(await response.arrayBuffer()));
  return relativeFromArticle;
}

function getAttribute(tag, name) {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return match ? (match[1] ?? match[2] ?? '') : '';
}

function setAttribute(tag, name, value) {
  const attrPattern = new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`, 'i');
  const cleaned = tag.replace(attrPattern, '');
  return cleaned.replace(/\s*\/?\s*>$/, ` ${name}="${escapeAttribute(value)}">`);
}

async function localizeImages(bodyHtml, articleId, articleUrl) {
  const imageTags = [...bodyHtml.matchAll(/<img\b[^>]*>/gi)];
  let result = bodyHtml;

  for (let index = imageTags.length - 1; index >= 0; index -= 1) {
    const match = imageTags[index];
    const originalTag = match[0];
    const source = getAttribute(originalTag, 'data-src') || getAttribute(originalTag, 'src');
    if (!source) continue;

    try {
      const absoluteSource = new URL(source, articleUrl).href;
      const localSource = await downloadImage(absoluteSource, articleId, `image-${index + 1}`);
      let replacement = setAttribute(originalTag, 'src', `/blog/${localSource}`)
        .replace(/\s(?:data-src|data-original|srcset|data-srcset)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
        .replace(/\sloading\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
      replacement = setAttribute(replacement, 'loading', 'lazy');
      result = result.slice(0, match.index) + replacement + result.slice(match.index + originalTag.length);
    } catch (error) {
      console.warn(`画像を保存できなかったため元URLを使用します: ${error.message}`);
    }
  }
  return result;
}

function sanitizeArticleHtml(html, sourceUrl) {
  let result = html.replace(/<figure\b([^>]*\bembedded-service[^>]*)>[\s\S]*?<\/figure>/gi, (figure, attributes) => {
    const rawUrl = getAttribute(`<figure ${attributes}>`, 'data-src');
    if (!rawUrl) return figure;
    const absoluteUrl = new URL(decodeEntities(rawUrl), sourceUrl).href;
    const titleMatch = figure.match(/class=(?:"external-article-widget-title"|'external-article-widget-title')[^>]*>([\s\S]*?)<\/strong>/i);
    const url = new URL(absoluteUrl);
    const pathLabel = url.pathname.split('/').filter(Boolean).slice(0, 2).join(' / ');
    const label = titleMatch ? textFromHtml(titleMatch[1]) : (pathLabel || url.hostname);
    return `<a class="article-embed-card" href="${escapeAttribute(absoluteUrl)}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(url.hostname)} ↗</span></a>`;
  });

  result = result
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
    .replace(/\s(?:on\w+|srcdoc)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    .replace(/\sdata-v-[\w-]+(?:=(?:"[^"]*"|'[^']*'))?/gi, '')
    .replace(/\s(?:name|id)=(?:"[^"]*"|'[^']*')/gi, '');

  result = result.replace(/<a\b([^>]*)>/gi, (tag, attrs) => {
    const href = getAttribute(tag, 'href');
    if (!href || href.startsWith('#')) return tag;
    const absolute = new URL(href, sourceUrl).href;
    let next = setAttribute(tag, 'href', absolute);
    if (new URL(absolute).origin !== new URL(sourceUrl).origin) {
      next = setAttribute(next, 'target', '_blank');
      next = setAttribute(next, 'rel', 'noopener noreferrer');
    }
    return next;
  });
  return result;
}

// noteの目次は見出しのidへのリンクですが、sanitizeArticleHtmlでidを外すため、
// 目次の文字と同じ見出しにだけ、目次側のidを付け直します（英数字とハイフンのidだけ）。
function restoreTocAnchors(html) {
  const toc = html.match(/<div\b[^>]*data-table-of-contents[^>]*>[\s\S]*?<\/nav>\s*<\/div>/i);
  if (!toc) return html;
  const tocEnd = toc.index + toc[0].length;
  let rest = html.slice(tocEnd);
  for (const [, id, label] of toc[0].matchAll(/<a\b[^>]*href="#([\w-]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = textFromHtml(label);
    let done = false;
    rest = rest.replace(/<(h[2-4])\b([^>]*)>([\s\S]*?)<\/\1>/gi, (heading, tag, attributes, inner) => {
      if (done || /\sid=/i.test(attributes) || textFromHtml(inner) !== text) return heading;
      done = true;
      return `<${tag} id="${escapeAttribute(id)}"${attributes}>${inner}</${tag}>`;
    });
  }
  return html.slice(0, tocEnd) + rest;
}

function formatDate(dateString) {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date).replaceAll('/', '.');
}

const BODY_START = '<!-- ARTICLE_BODY_START -->';
const BODY_END = '<!-- ARTICLE_BODY_END -->';
const isoDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
};

// 今のデザインの記事ページ（/blog/記事ID.html）
function articleDocument(article, bodyHtml, coverPath) {
  const title = escapeHtml(article.title);
  const description = escapeAttribute(article.description.slice(0, 160));
  const publishedLabel = formatDate(article.publishedAt);
  const source = escapeAttribute(article.sourceUrl);
  const cover = coverPath ? `/blog/${coverPath}` : '';
  const coverMarkup = cover
    ? `<figure class="article-cover"><img src="${escapeAttribute(cover)}" alt="" fetchpriority="high" data-preload="記事の画像を読み込んでいます"></figure>`
    : '';

  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title} | ぜろくんでんせつ</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#fff7f8">
<link rel="canonical" href="${source}">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Dela+Gothic+One&family=Roboto+Flex:opsz,wdth,wght@8..144,25..151,100..1000&family=Zen+Maru+Gothic:wght@500;700;900&display=swap" data-look="v">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@700;800&family=Roboto:wght@700;800&family=Roboto+Mono:wght@700&display=swap" data-look="g">
<link rel="stylesheet" href="/site/shapes.css?v=20261106-2" data-look="v">
<link rel="stylesheet" href="/site/base.css?v=20261113-1" data-look="v">
<link rel="stylesheet" href="/site/pages.css?v=20261113-1" data-look="v">
<link rel="stylesheet" href="/site/gadget-pages.css?v=20261217-1" data-look="g">
<script src="/site/theme.js?v=20261217-1"></script>
<script src="/site/common.js?v=20261217-1" defer></script>
<script src="/site/search.js?v=20261217-1" defer></script>
</head>
<body class="page page-article">
<a class="skip-link" href="#main">本文へ移動</a>

<div class="site-loader" id="siteLoader" role="status" aria-live="polite" aria-label="ページを読み込んでいます">
<div class="loader-shape" aria-hidden="true"></div>
<div class="loader-meta"><p class="loader-status">記事を準備中</p><span class="loader-percent">0%</span></div>
<div class="loader-bar" role="progressbar" aria-label="読み込みの進捗" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></div>
</div>

<main id="main" class="page-main">
<article aria-labelledby="articleTitle">
<header class="page-hero article-hero">
<div class="page-hero-copy">
<p class="eyebrow">NOTE ARTICLE</p>
<h1 class="page-title article-title" id="articleTitle">${title}</h1>
<ul class="article-meta" aria-label="記事の情報"><li>ぜろ</li><li><time datetime="${escapeAttribute(isoDate(article.publishedAt))}">${publishedLabel}</time></li><li>noteから自動同期</li></ul>
<div class="page-actions">
<a class="btn btn-filled" href="${source}" target="_blank" rel="noopener">noteで見る <span aria-hidden="true">↗</span></a>
<a class="btn btn-tonal" href="/v/#content" data-home="content">ポートフォリオへ戻る</a>
</div>
</div>
${coverMarkup}
</header>
<div class="article-sheet">
<div class="article-body">
${BODY_START}${bodyHtml}${BODY_END}
</div>
<footer class="article-end"><a class="text-link" href="${source}" target="_blank" rel="noopener">元の記事をnoteで読む ↗</a><a class="btn btn-tonal" href="/blog/">記事一覧へ</a></footer>
</div>
</article>
<footer class="page-footer"><span>ZERO / NOTE</span><a href="/v/" data-home>ぜろくんでんせつ</a></footer>
</main>
</body>
</html>
`;
}

// 前のデザインの記事ページ（/legacy/blog/記事ID.html）。隠し要素として残しているデザインです。
function legacyArticleDocument(article, bodyHtml, coverPath) {
  const title = escapeHtml(article.title);
  const description = escapeAttribute(article.description.slice(0, 160));
  const publishedLabel = formatDate(article.publishedAt);
  const cover = coverPath ? `/blog/${coverPath}` : '';
  const coverMarkup = cover
    ? `<img class="article-cover" src="${escapeAttribute(cover)}" alt="" fetchpriority="high">`
    : '';
  const backdropStyle = cover ? ` style="background-image:url('${escapeAttribute(cover)}')"` : '';

  return `<!DOCTYPE html>
<html lang="ja" class="article-document">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex">
<title>${title} | ぜろくんでんせつ</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${escapeAttribute(article.sourceUrl)}">
<link rel="stylesheet" href="/legacy/style.css?v=20260921-thememotion7">
<link rel="stylesheet" href="/legacy/site-accessibility.css?v=20261010-a11y1">
<script src="/legacy/site-accessibility.js?v=20261010-a11y1" defer></script>
<script src="/legacy/site-loader.js?v=20260910-os1" defer></script>
<script src="/legacy/card-hover.js?v=20261010-a11y1" defer></script>
<script src="/legacy/page-bar.js?v=20261010-a11y1" defer></script>
<script src="/legacy/site-search.js?v=20261010-a11y1" defer></script>
</head>
<body class="style-default article-page">
<div class="site-loader" id="siteLoader" role="status" aria-live="polite" aria-label="画像を読み込んでいます">
<div class="site-loader-content">
<div class="site-loader-meta"><p class="site-loader-status">ページを準備中</p><span class="site-loader-percent">0%</span></div>
<div class="site-loader-progress" role="progressbar" aria-label="読み込みの進捗" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>
</div>
</div>
<div class="article-backdrop"${backdropStyle}></div>
<main class="article-shell">
<article class="article-card">
<nav class="article-nav" aria-label="記事ナビゲーション">
<a href="/legacy/#main-content">← portfolio</a>
<a href="${escapeAttribute(article.sourceUrl)}" target="_blank" rel="noopener">noteで見る ↗</a>
</nav>
${coverMarkup}
<h1 class="article-title">${title}</h1>
<div class="article-meta"><span>ぜろ</span><time datetime="${escapeAttribute(isoDate(article.publishedAt))}">${publishedLabel}</time><span>noteから自動同期</span></div>
<div class="article-body">${BODY_START}${bodyHtml}${BODY_END}</div>
<footer class="article-footer"><a href="${escapeAttribute(article.sourceUrl)}" target="_blank" rel="noopener">元の記事をnoteで読む ↗</a></footer>
</article>
</main>
</body>
</html>
`;
}

async function writeArticlePages(article, bodyHtml) {
  const body = restoreTocAnchors(bodyHtml);
  await mkdir(path.join(projectRoot, 'blog'), { recursive: true });
  await mkdir(path.join(projectRoot, 'legacy', 'blog'), { recursive: true });
  await writeFile(path.join(projectRoot, 'blog', `${article.id}.html`), articleDocument(article, body, article.coverPath));
  await writeFile(path.join(projectRoot, 'legacy', 'blog', `${article.id}.html`), legacyArticleDocument(article, body, article.coverPath));
}

// トップページのnote欄（今のデザイン）
function homeArticleMarkup(article) {
  const localUrl = article.generated ? `/blog/${article.id}.html` : article.sourceUrl;
  const thumbnail = article.coverPath ? `/blog/${article.coverPath}` : article.thumbnail;
  const image = thumbnail ? `\n<img src="${escapeAttribute(thumbnail)}" alt="" loading="lazy">` : '';
  const target = article.generated ? '' : ' target="_blank" rel="noopener"';
  return `<a class="note-card" href="${escapeAttribute(localUrl)}"${target}>${image}
<span class="note-copy"><time datetime="${escapeAttribute(article.publishedAt)}">${formatDate(article.publishedAt)}</time><strong>${escapeHtml(article.title)}</strong><small>${article.generated ? 'サイト内で読む →' : 'noteで読む ↗'}</small></span>
</a>`;
}

// ガジェット向けのトップページのnote欄（/g/index.html）
function gadgetHomeArticleMarkup(article) {
  const localUrl = article.generated ? `/blog/${article.id}.html` : article.sourceUrl;
  const thumbnail = article.coverPath ? `/blog/${article.coverPath}` : article.thumbnail;
  const image = thumbnail ? `<span class="g-note-media"><img src="${escapeAttribute(thumbnail)}" alt="" loading="lazy"></span>` : '<span class="g-note-media"></span>';
  const target = article.generated ? '' : ' target="_blank" rel="noopener"';
  return `<a class="g-note" href="${escapeAttribute(localUrl)}"${target}>${image}<span class="g-note-copy"><time datetime="${escapeAttribute(article.publishedAt)}">${formatDate(article.publishedAt)}</time><strong>${escapeHtml(article.title)}</strong><small>${article.generated ? 'サイト内で読む →' : 'noteで読む ↗'}</small></span></a>`;
}

// 前のデザインのトップページのnote欄（/legacy/index.html）
function legacyHomeArticleMarkup(article) {
  const localUrl = article.generated ? `/legacy/blog/${article.id}.html` : article.sourceUrl;
  const thumbnail = article.coverPath
    ? `/blog/${article.coverPath}`
    : article.thumbnail;
  const image = thumbnail
    ? `<img class="note-article-thumb" src="${escapeAttribute(thumbnail)}" alt="" loading="lazy">`
    : '';
  const target = article.generated ? '' : ' target="_blank" rel="noopener"';
  return `<a class="note-article" href="${escapeAttribute(localUrl)}"${target}>
${image}
<span class="note-article-copy">
<time datetime="${escapeAttribute(article.publishedAt)}">${formatDate(article.publishedAt)}</time>
<strong>${escapeHtml(article.title)}</strong>
<span>${article.generated ? 'サイト内で読む' : 'noteで読む'} →</span>
</span>
</a>`;
}

// 記事一覧ページ（/blog/）の1件ぶん
function articleListMarkup(article) {
  const localUrl = article.generated ? `/blog/${article.id}.html` : article.sourceUrl;
  const thumbnail = article.coverPath ? `/blog/${article.coverPath}` : article.thumbnail;
  const cover = thumbnail ? `<span class="article-card-cover"><img src="${escapeAttribute(thumbnail)}" alt="" loading="lazy"></span>\n` : '';
  const target = article.generated ? '' : ' target="_blank" rel="noopener"';
  const description = (article.description || '').replace(/\s+/g, ' ').trim();
  const excerpt = description.length > 140 ? `${description.slice(0, 140)}…` : description;
  return `<li><a class="article-card" href="${escapeAttribute(localUrl)}"${target}>
${cover}<span class="article-card-copy"><time datetime="${escapeAttribute(article.publishedAt)}">${formatDate(article.publishedAt)}</time><strong>${escapeHtml(article.title)}</strong><span class="article-card-desc">${escapeHtml(excerpt)}</span><small>${article.generated ? 'サイト内で読む →' : 'noteで読む ↗'}</small></span>
</a></li>`;
}

async function replaceBetweenMarkers(relativePath, startMarker, endMarker, content) {
  const filePath = path.join(projectRoot, relativePath);
  const current = await readFile(filePath, 'utf8');
  const start = current.indexOf(startMarker);
  const end = current.indexOf(endMarker);
  if (start < 0 || end < 0 || end < start) throw new Error(`${relativePath}のnote更新位置が見つかりません`);
  const next = current.slice(0, start) + `${startMarker}\n${content}\n${endMarker}` + current.slice(end + endMarker.length);
  await writeFile(filePath, next);
}

async function updateHomePage(articles) {
  const latest = articles.slice(0, maxHomeArticles);
  await replaceBetweenMarkers(path.join('v', 'index.html'), '<!-- NOTE_LIST_START -->', '<!-- NOTE_LIST_END -->', latest.map(homeArticleMarkup).join('\n'));
  await replaceBetweenMarkers(path.join('g', 'index.html'), '<!-- NOTE_LIST_START -->', '<!-- NOTE_LIST_END -->', latest.map(gadgetHomeArticleMarkup).join('\n'));
  await replaceBetweenMarkers(path.join('legacy', 'index.html'), '<!-- NOTE_ARTICLES_START -->', '<!-- NOTE_ARTICLES_END -->', latest.map(legacyHomeArticleMarkup).join('\n'));
  await replaceBetweenMarkers(path.join('blog', 'index.html'), '<!-- ARTICLE_LIST_START -->', '<!-- ARTICLE_LIST_END -->', articles.map(articleListMarkup).join('\n'));
}

// 同期のpushでこのリポジトリのpushed_atが変わると、次の同期でまた差分が出てコミットが止まりません。
// このリポジトリだけは、同期以外の最新コミットの日時を更新日として扱います。
async function withStableOwnDate(repositories, previousRepositories = []) {
  const own = repositories.find((repository) => repository.name === ownRepositoryName);
  if (!own) return repositories;

  let date = null;
  try {
    const commits = await fetchJson(ownCommitsUrl);
    date = commits.find((entry) => entry.commit.author.name !== syncBotName)?.commit.committer.date ?? null;
  } catch (error) {
    console.warn(`このリポジトリの更新日を取得できませんでした: ${error.message}`);
  }
  date ??= previousRepositories.find((repository) => repository.name === ownRepositoryName)?.pushed_at ?? own.pushed_at;

  return repositories
    .map((repository) => (repository === own ? { ...repository, pushed_at: date } : repository))
    .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at));
}

async function updateLatestLinksData(youtubeVideos, githubRepositories) {
  const outputPath = path.join(projectRoot, 'blog', 'latest-links.json');
  let previous = {};
  try {
    previous = JSON.parse(await readFile(outputPath, 'utf8'));
  } catch {
    // 初回同期では空のデータから作成します。
  }

  const repositories = githubRepositories
    ? await withStableOwnDate(githubRepositories, previous.githubRepositories)
    : previous.githubRepositories ?? [];
  const data = {
    youtubeVideos: (youtubeVideos ?? previous.youtubeVideos ?? []).slice(0, maxYoutubeVideos),
    githubRepositories: repositories.slice(0, maxGithubRepositories).map((repository) => ({
      name: repository.name,
      html_url: repository.html_url,
      description: repository.description,
      pushed_at: repository.pushed_at,
      language: repository.language,
    })),
  };
  await writeFile(outputPath, `${JSON.stringify(data, null, 2)}\n`);
}

async function syncArticle(article) {
  try {
    const html = await fetchText(article.sourceUrl);
    const metadata = extractBlogPosting(html);
    const rawBody = extractArticleBody(html);
    const sanitized = sanitizeArticleHtml(rawBody, article.sourceUrl);
    const body = await localizeImages(sanitized, article.id, article.sourceUrl);
    const coverUrl = article.thumbnail || metadata?.image?.url || metadata?.image;
    const coverPath = coverUrl ? await downloadImage(coverUrl, article.id, 'cover') : '';

    const enriched = {
      ...article,
      title: metadata.headline || article.title,
      description: metadata.description || article.description,
      coverPath,
      generated: true,
    };
    await writeArticlePages(enriched, body);
    console.log(`同期完了: ${enriched.title}`);
    return enriched;
  } catch (error) {
    console.warn(`記事を同期できませんでした: ${article.sourceUrl}\n${error.message}`);
    return { ...article, generated: false, coverPath: '' };
  }
}

async function main() {
  await syncSocialImages();
  const rss = await fetchText(rssUrl);
  const articles = parseRss(rss);
  if (!articles.length) throw new Error('公開記事がRSSに見つかりませんでした');

  let youtubeVideos = null;
  try {
    youtubeVideos = parseYouTubeFeed(await fetchText(youtubeFeedUrl));
  } catch (error) {
    console.warn(`YouTubeの更新情報を取得できませんでした: ${error.message}`);
  }

  let githubRepositories = null;
  try {
    const repositories = await fetchJson(githubReposUrl);
    githubRepositories = repositories.filter((repository) => !repository.fork && !repository.archived);
  } catch (error) {
    console.warn(`GitHubの更新情報を取得できませんでした: ${error.message}`);
  }

  const synced = [];
  for (const article of articles) synced.push(await syncArticle(article));
  await updateHomePage(synced);
  await updateLatestLinksData(youtubeVideos, githubRepositories);
  await writeFile(
    path.join(projectRoot, 'blog', 'articles.json'),
    `${JSON.stringify(synced.map(({ coverPath, generated, ...article }) => ({ ...article, coverPath, generated })), null, 2)}\n`,
  );
  console.log(`全${synced.length}件を確認しました。`);
}

// 保存済みの本文から、記事ページとトップページのnote欄だけを作り直します（通信しません）。
// デザインを変えたときに使います: node scripts/sync-note.mjs --rebuild
async function readSavedBody(articleId) {
  for (const relativePath of [path.join('blog', `${articleId}.html`), path.join('legacy', 'blog', `${articleId}.html`)]) {
    let html;
    try { html = await readFile(path.join(projectRoot, relativePath), 'utf8'); } catch { continue; }
    const start = html.indexOf(BODY_START);
    const end = html.indexOf(BODY_END);
    if (start >= 0 && end > start) return html.slice(start + BODY_START.length, end);
    // マーカーを入れる前に作った記事ページ
    const opening = '<div class="article-body">';
    const legacyStart = html.indexOf(opening);
    const legacyEnd = html.lastIndexOf('</div>\n<footer class="article-footer">');
    if (legacyStart >= 0 && legacyEnd > legacyStart) {
      return html.slice(legacyStart + opening.length, legacyEnd).replace(/(<img\b[^>]*\ssrc=")assets\//gi, '$1/blog/assets/');
    }
  }
  return null;
}

async function rebuild() {
  const articles = JSON.parse(await readFile(path.join(projectRoot, 'blog', 'articles.json'), 'utf8'));
  for (const article of articles.filter((entry) => entry.generated)) {
    const body = await readSavedBody(article.id);
    if (body === null) {
      console.warn(`保存済みの本文が見つからないため飛ばしました: ${article.id}`);
      continue;
    }
    await writeArticlePages(article, body);
    console.log(`作り直しました: ${article.title}`);
  }
  await updateHomePage(articles);
}

(process.argv.includes('--rebuild') ? rebuild() : main()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
