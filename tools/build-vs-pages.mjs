#!/usr/bin/env node
/* 生成 vs-* 对比页（ComfyUI / Midjourney / Draw Things × zh / en / ja）。
   用法：node tools/build-vs-pages.mjs
   内容唯一来源 = tools/content/vs-pages.json；导航与页脚从 index.html 提取，保证与主页一致。
   生成后请再跑 node tools/build-variants.mjs 以刷新 sitemap.xml 与语言页。 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://supervergil.github.io/vibepix-site";
const VERIFICATION = "wSzDYCdOSFF8aV_gzUVaZ5NLugTuyZM8E5A3YcoXRs4";
const WIN_URL = "https://github.com/supervergil/vibepix-site/releases/latest/download/VibePix-portable.zip";
const MAC_URL = "https://github.com/supervergil/vibepix-site/releases/latest/download/VibePix-aarch64.dmg";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/* ---- 从 index.html 借用：i18n 字典、导航、页脚 ---- */
function extractDict(html) {
  const anchor = html.indexOf("var D = {");
  if (anchor < 0) throw new Error("index.html 中未找到 var D = {");
  const open = html.indexOf("{", anchor);
  let depth = 0, quote = null, escCh = false, end = -1;
  for (let i = open; i < html.length; i++) {
    const c = html[i];
    if (escCh) { escCh = false; continue; }
    if (quote) { if (c === "\\") { escCh = true; continue; } if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) throw new Error("i18n 字典大括号未闭合");
  const dict = new Function("return (" + html.slice(open, end) + ")")();
  if (!dict || !dict.zh || !dict.en || !dict.ja) throw new Error("字典缺少 zh/en/ja");
  return dict;
}

function replaceI18nText(html, dict) {
  return html.replace(
    /(<([a-zA-Z][\w-]*)\b[^>]*?\bdata-i18n="([^"]+)"[^>]*>)([^<]*)(<\/\2>)/g,
    (m, open, tag, key, _t, close) => (dict[key] == null ? m : open + esc(dict[key]) + close)
  );
}

function replaceI18nAttrs(html, dict) {
  return html.replace(
    /(<[a-zA-Z][\w-]*\b[^>]*?\b(data-i18n-title|data-i18n-alt)="([^"]+)"[^>]*>)/g,
    (m, open, attr, key) => {
      if (dict[key] == null) return m;
      const name = attr.replace(/^data-i18n-/, "");
      return open.replace(new RegExp(`(^|\\s)${name}="[^"]*"`), (_m, lead) => lead + name + '="' + esc(dict[key]) + '"');
    }
  );
}

function setLangSwitchCurrent(html, langKey) {
  const block = html.match(/<div class="lang-sw"[\s\S]*?<\/div>/);
  if (!block) throw new Error("未找到 .lang-sw 语言切换块");
  let b = block[0].replace(/ aria-current="page"/g, "");
  const file = langKey === "zh" ? "./" : langKey + ".html";
  b = b.replace(new RegExp('(<a href="' + file.replace(".", "\\.") + '")[^>]*>'), (m) => m.replace(/>$/, "") + ' aria-current="page">');
  return html.replace(block[0], b);
}

function cjkResidue(html, langKey) {
  const stripped = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const out = [];
  for (const line of stripped.split("\n")) {
    const text = line.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    if (!text || !/[\u4e00-\u9fff\u3040-\u30ff]/.test(text)) continue;
    if (langKey === "en" && (text === "中" || text === "日" || text === "EN")) continue;
    out.push(text);
  }
  return out;
}

const indexHtml = readFileSync(resolve(ROOT, "index.html"), "utf8");
const dict = extractDict(indexHtml);
const navSource = /<nav>[\s\S]*?<\/nav>/.exec(indexHtml)[0];
const footSource = /<footer>[\s\S]*?<\/footer>/.exec(indexHtml)[0];

const content = JSON.parse(readFileSync(resolve(ROOT, "tools/content/vs-pages.json"), "utf8"));
const slugs = Object.keys(content.pages);

const LANGS = [
  { key: "zh", suffix: "", htmlLang: "zh-CN", ogLocale: "zh_CN" },
  { key: "en", suffix: "-en", htmlLang: "en", ogLocale: "en_US" },
  { key: "ja", suffix: "-ja", htmlLang: "ja", ogLocale: "ja_JP" },
];

const TEMPLATE = `<!DOCTYPE html>
<html lang="{{HTML_LANG}}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{{TITLE}}</title>
<meta name="description" content="{{DESC}}">
<meta name="robots" content="index,follow">
<meta name="google-site-verification" content="{{VERIFICATION}}" />
<meta name="theme-color" content="#0A0714">
<link rel="canonical" href="{{CANONICAL}}">
{{HREFLANG}}
<meta property="og:title" content="{{TITLE}}">
<meta property="og:description" content="{{DESC}}">
<meta property="og:image" content="{{BASE}}/assets/icon.png">
<meta property="og:image:alt" content="{{OG_ALT}}">
<meta property="og:url" content="{{CANONICAL}}">
<meta property="og:site_name" content="VibePix">
<meta property="og:locale" content="{{OG_LOCALE}}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="{{TITLE}}">
<meta name="twitter:description" content="{{DESC}}">
<meta name="twitter:image" content="{{BASE}}/assets/icon.png">
<link rel="icon" type="image/png" href="assets/icon-256.png">
<link rel="apple-touch-icon" href="assets/icon-256.png">
<link rel="stylesheet" href="assets/site.css">
<script type="application/ld+json">
{{JSONLD}}
</script>
</head>
<body>
{{NAV}}
<main>
  <div class="wrap">
    <nav class="crumb" aria-label="Breadcrumb"><a href="./">{{CRUMB_HOME}}</a><span>/</span><span>{{CRUMB_HERE}}</span></nav>
  </div>
  <header class="vs-hero"><div class="wrap">
    <h1>{{H1}}</h1>
    <p class="vs-lede">{{LEDE}}</p>
  </div></header>

  <section class="vs-sec"><div class="wrap">
    <h2>{{TABLE_HEADING}}</h2>
    <p class="sec-sub">{{TABLE_SUB}}</p>
    <div class="vs-table-wrap"><table class="vs-table">
      <thead><tr><th>{{TH_DIM}}</th><th>VibePix</th><th>{{TH_THEIRS}}</th></tr></thead>
      <tbody>
{{ROWS}}
      </tbody>
    </table></div>
  </div></section>

  <section class="vs-sec"><div class="wrap">
    <h2>{{FIT_HEADING}}</h2>
    <div class="vs-cards">
      <div class="vs-card"><h3>{{FIT_OURS_TITLE}}</h3>
        <ul>
{{FIT_OURS}}
        </ul>
      </div>
      <div class="vs-card"><h3>{{FIT_THEIRS_TITLE}}</h3>
        <ul>
{{FIT_THEIRS}}
        </ul>
      </div>
    </div>
  </div></section>

  <section class="vs-sec"><div class="wrap">
    <h2>{{ADVICE_HEADING}}</h2>
    <p class="vs-lede">{{ADVICE}}</p>
  </div></section>

  <section class="vs-sec"><div class="wrap">
    <h2>{{FAQ_HEADING}}</h2>
    <div class="faq-list">
{{FAQ_ITEMS}}
    </div>
  </div></section>

  <section class="dl" id="download"><div class="wrap">
    <h2>{{CTA_HEADING}}</h2>
    <div class="cta-row">
      <a class="btn btn-primary rel-dl" data-asset="win" href="{{WIN_URL}}" data-track="dl-win-vs"><span>{{DL_WIN}}</span></a>
      <a class="btn btn-ghost rel-dl" data-asset="mac" href="{{MAC_URL}}" title="Apple Silicon" data-track="dl-mac-vs"><span>{{DL_MAC}}</span></a>
    </div>
    <div class="req">{{CTA_NOTE}}</div>
  </div></section>

  <section class="vs-sec"><div class="wrap">
    <div class="vs-links">
      <span>{{MORE}}</span>
{{OTHER_LINKS}}
      <a href="./">{{HOME_LINK}}</a>
    </div>
  </div></section>
</main>
{{FOOT}}
</body>
</html>
`;

const report = [];

for (const slug of slugs) {
  const page = content.pages[slug];
  for (const lang of LANGS) {
    const d = page.i18n[lang.key];
    const url = BASE + "/vs-" + slug + lang.suffix + ".html";
    const h1 = d.title.split(" — ")[0] || d.title;
    const thTheirs = page.name;

    /* 导航与页脚：套用该语言的字典，并把语言切换当前项挪到对应主页 */
    let nav = replaceI18nText(navSource, dict[lang.key]);
    nav = replaceI18nAttrs(nav, dict[lang.key]);
    nav = setLangSwitchCurrent(nav, lang.key);
    let foot = replaceI18nText(footSource, dict[lang.key]);
    foot = replaceI18nAttrs(foot, dict[lang.key]);

    const hreflang = [
      `<link rel="alternate" hreflang="zh-CN" href="${BASE}/vs-${slug}.html">`,
      `<link rel="alternate" hreflang="en" href="${BASE}/vs-${slug}-en.html">`,
      `<link rel="alternate" hreflang="ja" href="${BASE}/vs-${slug}-ja.html">`,
      `<link rel="alternate" hreflang="x-default" href="${BASE}/vs-${slug}.html">`,
    ].join("\n");

    const jsonLd = JSON.stringify(
      {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "WebPage",
            name: d.title,
            description: d.desc,
            url: url,
            inLanguage: lang.htmlLang,
            isPartOf: { "@type": "WebSite", name: "VibePix", url: BASE + "/" },
          },
          {
            "@type": "BreadcrumbList",
            itemListElement: [
              { "@type": "ListItem", position: 1, name: d.crumbHome, item: BASE + "/" },
              { "@type": "ListItem", position: 2, name: h1, item: url },
            ],
          },
          {
            "@type": "FAQPage",
            mainEntity: d.faq.map(([q, a]) => ({
              "@type": "Question",
              name: q,
              acceptedAnswer: { "@type": "Answer", text: a },
            })),
          },
        ],
      },
      null,
      2
    );

    const rows = d.rows
      .map(
        (r) =>
          '        <tr><td class="dim-col">' +
          esc(r[0]) +
          '</td><td class="ours">' +
          esc(r[1]) +
          "</td><td>" +
          esc(r[2]) +
          "</td></tr>"
      )
      .join("\n");

    const listItems = (arr) =>
      arr.map((t) => "          <li>" + esc(t) + "</li>").join("\n");

    const faqItems = d.faq
      .map(
        ([q, a]) =>
          '      <details class="faq-item"><summary>' +
          esc(q) +
          '</summary><p class="faq-a">' +
          esc(a) +
          "</p></details>"
      )
      .join("\n");

    const otherLinks = slugs
      .filter((s) => s !== slug)
      .map((s) => '      <a href="vs-' + s + lang.suffix + '.html">vs ' + esc(content.pages[s].name) + "</a>")
      .join("\n");

    let html = TEMPLATE;
    const fill = {
      HTML_LANG: lang.htmlLang,
      TITLE: esc(d.title),
      DESC: esc(d.desc),
      VERIFICATION: VERIFICATION,
      CANONICAL: url,
      HREFLANG: hreflang,
      BASE: BASE,
      OG_ALT: esc(dict[lang.key]["og.imageAlt"]),
      OG_LOCALE: lang.ogLocale,
      JSONLD: jsonLd,
      NAV: nav,
      CRUMB_HOME: esc(d.crumbHome),
      CRUMB_HERE: esc("vs " + page.name),
      H1: esc(h1),
      LEDE: esc(d.lede),
      TABLE_HEADING: esc(d.tableHeading),
      TABLE_SUB: esc(d.tableSub),
      TH_DIM: esc(d.thDim),
      TH_THEIRS: esc(thTheirs),
      ROWS: rows,
      FIT_HEADING: esc(d.fitHeading),
      FIT_OURS_TITLE: esc(d.fitOursTitle),
      FIT_OURS: listItems(d.fitOurs),
      FIT_THEIRS_TITLE: esc(d.fitTheirsTitle),
      FIT_THEIRS: listItems(d.fitTheirs),
      ADVICE_HEADING: esc(d.adviceHeading),
      ADVICE: esc(d.advice),
      FAQ_HEADING: esc(d.faqHeading),
      FAQ_ITEMS: faqItems,
      CTA_HEADING: esc(d.ctaHeading),
      WIN_URL: WIN_URL,
      MAC_URL: MAC_URL,
      DL_WIN: esc(dict[lang.key]["dl.win"]),
      DL_MAC: esc(dict[lang.key]["dl.mac"]),
      CTA_NOTE: esc(d.ctaNote),
      MORE: esc(d.more),
      OTHER_LINKS: otherLinks,
      HOME_LINK: esc(d.homeLink),
      FOOT: foot,
    };
    for (const [k, v] of Object.entries(fill)) html = html.split("{{" + k + "}}").join(v);

    const leftover = html.match(/\{\{[A-Z_]+\}\}/g);
    if (leftover) throw new Error("未填充占位符：" + [...new Set(leftover)].join(", "));

    const file = "vs-" + slug + lang.suffix + ".html";
    writeFileSync(resolve(ROOT, file), html);
    report.push({ file, bytes: Buffer.byteLength(html), langKey: lang.key, residue: cjkResidue(html, lang.key) });
  }
}

for (const r of report) {
  const tag =
    r.residue.length === 0
      ? "无残留"
      : r.langKey === "en"
        ? "疑似漏翻译 " + r.residue.length + " 处"
        : "含 " + r.residue.length + " 条本语言文本（预期）";
  console.log("[" + r.file + "] " + r.bytes + " bytes · " + tag);
  if (r.langKey === "en" && r.residue.length) for (const line of r.residue.slice(0, 6)) console.log("  - " + line);
}
console.log("对比页共 " + report.length + " 个；请再跑 node tools/build-variants.mjs 刷新 sitemap。");