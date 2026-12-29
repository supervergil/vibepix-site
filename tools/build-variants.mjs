#!/usr/bin/env node
/* 从 index.html 派生 en.html / ja.html 静态语言页，并同步 sitemap.xml。
   用法：node tools/build-variants.mjs
   文案唯一来源 = index.html 里的 i18n 字典（var D）与正文节点；改完 index.html 重跑本脚本即可。
   变体页正文静态写进 HTML（不依赖 JS 切换），head/canonical/hreflang/JSON-LD 各指自己。 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://supervergil.github.io/vibepix-site";
const SRC = resolve(ROOT, "index.html");

const LANGS = [
  { key: "en", file: "en.html", path: "/en.html", htmlLang: "en", ogLocale: "en_US" },
  { key: "ja", file: "ja.html", path: "/ja.html", htmlLang: "ja", ogLocale: "ja_JP" },
];

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const must = (html, from, to, label) => {
  if (!html.includes(from)) throw new Error(`未找到待替换片段：${label}`);
  return html.split(from).join(to);
};

/* 提取 index.html 里的 i18n 字典（大括号计数 + 引号/转义跟踪） */
function extractDict(html) {
  const anchor = html.indexOf("var D = {");
  if (anchor < 0) throw new Error("index.html 中未找到 var D = {");
  const open = html.indexOf("{", anchor);
  let depth = 0, quote = null, escCh = false, end = -1;
  for (let i = open; i < html.length; i++) {
    const c = html[i];
    if (escCh) { escCh = false; continue; }
    if (quote) {
      if (c === "\\") { escCh = true; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  if (end < 0) throw new Error("i18n 字典大括号未闭合");
  const txt = html.slice(open, end);
  const dict = new Function("return (" + txt + ")")();
  if (!dict || !dict.zh || !dict.en || !dict.ja) throw new Error("字典缺少 zh/en/ja 任一语言");
  return dict;
}

/* data-i18n 节点：整段纯文本替换 */
function replaceI18nText(html, dict) {
  let hits = 0;
  const out = html.replace(
    /(<([a-zA-Z][\w-]*)\b[^>]*?\bdata-i18n="([^"]+)"[^>]*>)([^<]*)(<\/\2>)/g,
    (m, open, tag, key, _text, close) => {
      const v = dict[key];
      if (v == null) return m;
      hits++;
      return open + esc(v) + close;
    }
  );
  return { html: out, hits };
}

/* data-i18n-title / data-i18n-alt 节点：只替换开标签里对应的 title / alt 属性 */
function replaceI18nAttrs(html, dict) {
  let hits = 0;
  const out = html.replace(
    /(<[a-zA-Z][\w-]*\b[^>]*?\b(data-i18n-title|data-i18n-alt)="([^"]+)"[^>]*>)/g,
    (m, open, attr, key) => {
      const v = dict[key];
      if (v == null) return m;
      const name = attr.replace(/^data-i18n-/, "");
      hits++;
      return open.replace(
        new RegExp(`(^|\\s)${name}="[^"]*"`),
        (_m, lead) => lead + name + '="' + esc(v) + '"'
      );
    }
  );
  return { html: out, hits };
}

/* 语言链接组：把 aria-current 移到当前语言 */
function setLangSwitchCurrent(html, lang) {
  const block = html.match(/<div class="lang-sw"[\s\S]*?<\/div>/);
  if (!block) throw new Error("未找到 .lang-sw 语言切换块");
  let b = block[0].replace(/ aria-current="page"/g, "");
  const file = lang === "zh" ? "./" : `${lang}.html`;
  b = b.replace(
    new RegExp(`(<a href="${file.replace(".", "\\.")}")[^>]*>`),
    (m) => `${m.replace(/>$/, "")} aria-current="page">`
  );
  return html.replace(block[0], b);
}

/* FAQPage 结构化数据：Q/A 直接取自字典，保证与页面可见文本逐字一致 */
function buildFaqJsonLd(d, pageUrl) {
  const qs = [1, 2, 3, 4, 5, 6].map((i) => ({
    "@type": "Question",
    name: d["faq.q" + i],
    acceptedAnswer: { "@type": "Answer", text: d["faq.a" + i] },
  }));
  return (
    '<script type="application/ld+json" id="faqJsonLd">\n' +
    JSON.stringify(
      { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: qs, url: pageUrl },
      null,
      2
    ) +
    "\n</script>"
  );
}

/* 残留 CJK 自检（排除脚本与注释）。
   en 页：只允许语言切换按钮的「中 / 日」，其余含汉字/假名的可见文本都算漏翻译。
   ja 页：日文本身大量使用汉字，逐行比对噪音过大，只报计数。 */
function cjkResidue(html, langKey) {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const out = [];
  for (const line of stripped.split("\n")) {
    const text = line.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (!/[\u4e00-\u9fff\u3040-\u30ff]/.test(text)) continue;
    if (langKey === "en" && (text === "中" || text === "日" || text === "EN")) continue;
    out.push(text);
  }
  return out;
}

/* 0. 版本号同步：JSON-LD 的 softwareVersion 跟随 release-status.json 的 tag，
   母版 index.html 一并回写，避免母版与语言页版本不一致。 */
const STATUS_FILE = resolve(ROOT, "release-status.json");
function readVersion() {
  try {
    const st = JSON.parse(readFileSync(STATUS_FILE, "utf8"));
    if (st && typeof st.tag === "string" && st.tag.trim()) return st.tag.trim().replace(/^v/, "");
  } catch { /* release-status.json 缺失或损坏时保持页面原值 */ }
  return null;
}
function syncVersion(html, version) {
  const re = /("softwareVersion":\s*)"[^"]*"/;
  if (!re.test(html)) return { html, changed: false };
  const next = html.replace(re, `$1"${version}"`);
  return { html: next, changed: next !== html };
}

let src = readFileSync(SRC, "utf8");
const version = readVersion();
if (version) {
  const synced = syncVersion(src, version);
  src = synced.html;
  if (synced.changed) {
    writeFileSync(SRC, src);
    console.log(`[version] index.html softwareVersion → ${version}（来自 release-status.json）`);
  } else {
    console.log(`[version] softwareVersion 已是 ${version}`);
  }
} else {
  console.log("[version] release-status.json 无 tag，跳过版本同步");
}

const dict = extractDict(src);

let report = [];

for (const lang of LANGS) {
  const url = BASE + lang.path;
  let html = src;

  /* 1. 正文与属性静态化 */
  const text = replaceI18nText(html, dict[lang.key]);
  html = text.html;
  const attrs = replaceI18nAttrs(html, dict[lang.key]);
  html = attrs.html;

  /* 2. head：lang / title / description / canonical / og / twitter */
  html = must(html, '<html lang="zh-CN">', `<html lang="${lang.htmlLang}">`, "html lang");
  html = must(
    html,
    /<title>[\s\S]*?<\/title>/.exec(html)[0],
    `<title>${esc(dict[lang.key]["meta.title"])}</title>`,
    "title"
  );
  html = must(
    html,
    /<meta name="description" content="[^"]*">/.exec(html)[0],
    `<meta name="description" content="${esc(dict[lang.key]["meta.desc"])}">`,
    "meta description"
  );
  html = must(
    html,
    /<link rel="canonical" href="[^"]*">/.exec(html)[0],
    `<link rel="canonical" href="${url}">`,
    "canonical"
  );
  for (const [prop, key] of [["og:title", "meta.title"], ["og:description", "meta.desc"], ["twitter:title", "meta.title"], ["twitter:description", "meta.desc"]]) {
    html = must(
      html,
      new RegExp(`<meta (property|name)="${prop}" content="[^"]*">`).exec(html)[0],
      `<meta ${prop.startsWith("og:") ? "property" : "name"}="${prop}" content="${esc(dict[lang.key][key])}">`,
      prop
    );
  }
  html = must(
    html,
    /<meta property="og:url" content="[^"]*">/.exec(html)[0],
    `<meta property="og:url" content="${url}">`,
    "og:url"
  );
  html = must(
    html,
    /<meta property="og:locale" content="[^"]*">/.exec(html)[0],
    `<meta property="og:locale" content="${lang.ogLocale}">`,
    "og:locale"
  );
  html = must(
    html,
    /<meta property="og:image:alt" content="[^"]*">/.exec(html)[0],
    `<meta property="og:image:alt" content="${esc(dict[lang.key]["og.imageAlt"])}">`,
    "og:image:alt"
  );

  /* 3. JSON-LD：语言与 URL 指向变体页 */
  const descRe = /"description": "([^"]*)",\n(\s*)"url": "https:\/\/supervergil\.github\.io\/vibepix-site\/",/;
  const descMatch = descRe.exec(html);
  if (!descMatch) throw new Error("未找到 JSON-LD 的 description/url 片段");
  html = html.replace(
    descRe,
    (_m, _old, indent) =>
      '"description": "' + esc(dict[lang.key]["meta.desc"]) + '",\n' + indent + '"url": "' + url + '",'
  );
  html = must(
    html,
    /"url": "https:\/\/supervergil\.github\.io\/vibepix-site\/"/.exec(html)[0],
    `"url": "${url}"`,
    "JSON-LD WebSite url"
  );
  html = must(
    html,
    /"applicationCategory": "MultimediaApplication",/.exec(html)[0],
    `"applicationCategory": "MultimediaApplication",\n      "inLanguage": "${lang.htmlLang}",`,
    "JSON-LD inLanguage"
  );

  /* 3b. FAQPage 结构化数据：与可见 FAQ 文本逐字一致（取自同一字典） */
  html = must(
    html,
    /<script type="application\/ld\+json" id="faqJsonLd">[\s\S]*?<\/script>/.exec(html)[0],
    buildFaqJsonLd(dict[lang.key], url),
    "FAQPage JSON-LD"
  );

  /* 4. 语言链接组当前项 */
  html = setLangSwitchCurrent(html, lang.key);

  /* 5. 锁定运行期语言（避免 localStorage / navigator 把静态英文页改回中文） */
  html = must(html, "var lang = detect();", `var lang = "${lang.key}";`, "lang 锁定");

  writeFileSync(resolve(ROOT, lang.file), html);
  report.push({
    file: lang.file,
    langKey: lang.key,
    bytes: Buffer.byteLength(html),
    i18nTextHits: text.hits,
    i18nAttrHits: attrs.hits,
    cjkResidue: cjkResidue(html, lang.key),
  });
}

/* sitemap.xml：三语主页 + 全部对比页（对比页清单来自 tools/content/vs-pages.json） */
const today = new Date().toISOString().slice(0, 10);
const urlEntry = (loc, prio) =>
  `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>${prio}</priority>\n  </url>`;
let vsSlugs = [];
try {
  vsSlugs = Object.keys(
    JSON.parse(readFileSync(resolve(ROOT, "tools/content/vs-pages.json"), "utf8")).pages || {}
  );
} catch { /* 对比页内容源缺失时只列主页 */ }
const entries = [
  urlEntry(BASE + "/", "1.0"),
  urlEntry(BASE + "/en.html", "0.9"),
  urlEntry(BASE + "/ja.html", "0.9"),
];
for (const slug of vsSlugs) {
  entries.push(urlEntry(`${BASE}/vs-${slug}.html`, "0.8"));
  entries.push(urlEntry(`${BASE}/vs-${slug}-en.html`, "0.7"));
  entries.push(urlEntry(`${BASE}/vs-${slug}-ja.html`, "0.7"));
}
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join("\n")}
</urlset>
`;
writeFileSync(resolve(ROOT, "sitemap.xml"), sitemap);
report.push({ file: "sitemap.xml", bytes: Buffer.byteLength(sitemap) });

for (const r of report) {
  if (r.cjkResidue == null) {
    console.log(`[${r.file}] ${r.bytes} bytes`);
    continue;
  }
  if (r.langKey === "ja") {
    console.log(`[${r.file}] ${r.bytes} bytes · 文本节点 ${r.i18nTextHits} · 属性 ${r.i18nAttrHits} · 含假名/汉字文本 ${r.cjkResidue.length} 条（日文预期）`);
    continue;
  }
  if (r.cjkResidue.length) {
    console.log(`\n[${r.file}] 疑似漏翻译 ${r.cjkResidue.length} 处：`);
    for (const line of r.cjkResidue) console.log(`  - ${line}`);
  } else {
    console.log(`[${r.file}] ${r.bytes} bytes · 文本节点 ${r.i18nTextHits} · 属性 ${r.i18nAttrHits} · 无残留中文`);
  }
}