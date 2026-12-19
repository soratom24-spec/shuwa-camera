# ホーム・単語リスト・指文字リストのHTMLを作る（共通の枠を1か所で管理する）
import json
HEAD = '''<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title><link rel="icon" href="data:,">
<meta name="description" content="手話をカメラで読み取る仕組みの試作。手話カメラ、単語リスト、指文字リスト。">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=BIZ+UDPGothic:wght@400;700&display=swap">
<link rel="stylesheet" href="site.css"></head><body><div class="shell">'''
ICON = {
 "home": '<svg viewBox="0 0 24 24"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
 "cam": '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-2h6l2 2h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
 "list": '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/></svg>',
 "grid": '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2"/></svg>',
}
def side(cur):
    items = [("home", "./", "ホーム", ""), ("cam", "camera/", "手話カメラ", ""), ("list", "words.html", "単語リスト", "317"), ("grid", "yubimoji.html", "指文字リスト", "86")]
    html = '<aside class="side"><div class="logo">手話データ集め<small>試作</small></div>'
    for key, href, label, n in items:
        c = ' aria-current="page"' if key == cur else ""
        em = f"<em>{n}</em>" if n else ""
        html += f'<a class="pill" href="{href}"{c}>{ICON[key]}{label}{em}</a>'
    html += '<div class="sidenote"><span class="tag">録画はこの端末の中だけ</span><br>映像や録画は、このサイトに送られません。録画は、本人から同意をもらった分だけにしてください。</div></aside>'
    return html

home = HEAD.format(title="手話データ集め（試作）") + side("home") + '''<main>
<h1>手話データ集め</h1>
<p class="sub">手話をカメラで読み取る仕組みの試作です。道具とリストを、ここから開けます。</p>
<div class="stats">
<div class="stat"><b id="nUsers">–</b><span class="tag">ユーザー数</span></div>
<div class="stat"><b id="nKinds">–</b><span class="tag">登録された単語の種類数</span></div>
<div class="stat"><b id="nTotal">–</b><span class="tag">登録された単語本数</span></div>
</div>
<p class="sub" style="margin-top:4px">このブラウザの中にある登録の数です（指文字も含みます）。保存フォルダをつないでいるときは、手話カメラを一度開くと、フォルダの分も入ります。</p>
<div class="cards">
<a class="card g-green" href="camera/"><div><h2>手話カメラ</h2><p>手話を録って登録し、読み取れるかを確かめます。方言ごとの登録もできます。Google Chromeで開いてください。</p></div><span class="go">開く →</span></a>
<a class="card" href="words.html"><div><h2>単語リスト</h2><p>手話検定5級相当の317語。検索と、分類での絞り込みができます。</p></div><span class="go">開く →</span></a>
<a class="card g-orange" href="yubimoji.html"><div><h2>指文字リスト</h2><p>五十音・濁音・半濁音・拗音・つづり練習の86項目。</p></div><span class="go">開く →</span></a>
</div>
<p class="note">リストは暫定版です。手話の表し方は、ろう者に確認して直していきます。</p>
</main></div>
<script type="module">
import { openDb, allSamples, getUsers } from "./camera/store.js";
try {
  const db = await openDb();
  const samples = await allSamples(db);
  const users = new Set([...(await getUsers(db)).map((u) => u.speakerId), ...samples.map((s) => s.speakerId)]);
  document.getElementById("nUsers").textContent = users.size;
  document.getElementById("nKinds").textContent = new Set(samples.map((s) => s.word)).size;
  document.getElementById("nTotal").textContent = samples.length;
} catch (e) { console.error(e); for (const id of ["nUsers", "nKinds", "nTotal"]) document.getElementById(id).textContent = "0"; }
</script></body></html>
'''
open("index.html", "w").write(home)

words = HEAD.format(title="単語リスト｜手話データ集め") + side("list") + '''<main>
<h1>単語リスト</h1>
<p class="sub">手話検定5級相当の317語（暫定）。公式の単語リストではありません。手話検定の表し方は、日本手話と違うことがあります。</p>
<div class="stats" id="stats"></div>
<div class="note" id="empty" hidden>まだ登録したデータがありません。<a href="camera/">手話カメラ</a>で録ると、ここに本数が出ます。保存フォルダを使っているときは、手話カメラを一度開くと、フォルダのデータが反映されます。</div>
<input id="q" class="search" type="search" placeholder="言葉を探す（例：ありがとう）" aria-label="言葉を探す">
<div class="chips" id="status"></div>
<div class="chips" id="chips"></div>
<div class="bar"><span class="sub" id="count"></span><a class="btn" href="data/words.csv" download="検証単語リスト_5級相当.csv">CSVをダウンロード（確認欄つき）</a></div>
<div class="tiles" id="rows"></div>
<div id="extra"></div>
</main></div>
<script type="module">
import { openDb, allSamples } from "./camera/store.js";
const $ = (id) => document.getElementById(id);
let words = [], cat = "すべて", stat = "すべて";
const info = new Map();   // 言葉 -> { n: 本数, people: Set, dialects: Map }
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

async function loadCounts() {
  try {
    const db = await openDb();
    for (const s of await allSamples(db)) {
      if (s.word.startsWith("指文字・")) continue;   // 指文字は、指文字リストのほうで数える
      if (!info.has(s.word)) info.set(s.word, { n: 0, people: new Set(), dialects: new Map() });
      const x = info.get(s.word);
      x.n++; x.people.add(s.speakerId);
      const d = s.dialect || "共通・不明";
      x.dialects.set(d, (x.dialects.get(d) ?? 0) + 1);
    }
  } catch (e) { console.error(e); }
}

function tile(word, id, category) {
  const x = info.get(word);
  const t = mk("div", "tile" + (x ? " done" : ""));
  const top = mk("div", "top");
  top.append(mk("i", "", id), x ? mk("em", "ok", "✓ " + x.n + "本") : mk("em", "no", "未登録"));
  t.append(top, mk("b", "", word));
  if (x) {
    const dl = [...x.dialects].filter(([d]) => d !== "共通・不明").map(([d, n]) => d.replace(/（.*）/, "") + n).join("・");
    t.append(mk("p", "meta", x.people.size + "人" + (dl ? "・" + dl : "")));
  }
  if (category) t.append(mk("span", "", category));
  return t;
}

function draw() {
  const q = $("q").value.trim();
  const hit = words.filter((w) => (cat === "すべて" || w.cat === cat) && (!q || w.word.includes(q))
    && (stat === "すべて" || (stat === "登録ずみ") === info.has(w.word)));
  $("count").textContent = hit.length + "語";
  $("rows").replaceChildren(...hit.map((w) => tile(w.word, w.id, w.cat)));
}

function chips(box, labels, current, pick) {
  box.replaceChildren(...labels.map(([value, label]) => {
    const b = mk("button", "", label);
    b.setAttribute("aria-pressed", String(value === current()));
    b.onclick = () => { pick(value); box.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); draw(); };
    return b;
  }));
}

const [d] = await Promise.all([fetch("data/words.json").then((r) => r.json()), loadCounts()]);
words = d;
const listSet = new Set(d.map((w) => w.word));
const done = d.filter((w) => info.has(w.word)).length;
const total = [...info.values()].reduce((a, x) => a + x.n, 0);
$("stats").replaceChildren(...[[done + "/" + d.length, "登録ずみの語"], [String(total), "合計の本数"]].map(([n, l]) => {
  const s = mk("div", "stat"); s.append(mk("b", "", n), mk("span", "tag", l)); return s;
}));
$("empty").hidden = total > 0;
chips($("status"), [["すべて", "すべて"], ["登録ずみ", "✓ 登録ずみ（" + done + "）"], ["未登録", "未登録（" + (d.length - done) + "）"]], () => stat, (v) => { stat = v; });
const cats = ["すべて", ...new Set(d.map((w) => w.cat))];
chips($("chips"), cats.map((c) => [c, c === "すべて" ? "全分類（" + d.length + "）" : c + "（" + d.filter((w) => w.cat === c).length + "）"]), () => cat, (v) => { cat = v; });
const extra = [...info.keys()].filter((w) => !listSet.has(w));
if (extra.length) {
  const h = mk("h3", "", "リストにない登録語"); h.append(mk("span", "", extra.length + "語"));
  const g = mk("div", "tiles"); g.append(...extra.map((w) => tile(w, "", "")));
  $("extra").append(h, g);
}
$("q").oninput = draw;
draw();
</script></body></html>
'''
open("words.html", "w").write(words)

yubi = HEAD.format(title="指文字リスト｜手話データ集め") + side("grid") + '''<main>
<h1>指文字リスト</h1>
<p class="sub">86項目。手の形と動きは、ろう者に確認して、あとから入れます。登録は、手話カメラの「言葉」から「指文字　あ」のように選びます。</p>
<div class="stats" id="stats"></div>
<div class="chips" id="status"></div>
<div class="bar" style="margin-top:18px"><a class="btn" href="data/yubimoji.csv" download="指文字リスト.csv">CSVをダウンロード（確認欄つき）</a></div>
<div id="groups"></div>
</main></div>
<script type="module">
import { openDb, allSamples } from "./camera/store.js";
const PREFIX = "指文字・";
const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const info = new Map();   // 文字 -> 本数
try {
  const db = await openDb();
  for (const s of await allSamples(db)) if (s.word.startsWith(PREFIX)) info.set(s.word.slice(PREFIX.length), (info.get(s.word.slice(PREFIX.length)) ?? 0) + 1);
} catch (e) { console.error(e); }
const d = await fetch("data/yubimoji.json").then((r) => r.json());
const done = d.filter((y) => info.has(y.ch)).length;
const total = [...info.values()].reduce((a, n) => a + n, 0);
{
  const box = document.getElementById("stats");
  box.replaceChildren(...[[done + "/" + d.length, "登録ずみの指文字"], [String(total), "合計の本数"]].map(([n, l]) => { const s = mk("div", "stat"); s.append(mk("b", "", n), mk("span", "tag", l)); return s; }));
}
let stat = "すべて";
function draw() {
  const by = new Map();
  for (const y of d) {
    if (stat !== "すべて" && (stat === "登録ずみ") !== info.has(y.ch)) continue;
    if (!by.has(y.cat)) by.set(y.cat, []);
    by.get(y.cat).push(y);
  }
  document.getElementById("groups").replaceChildren(...[...by].flatMap(([cat, items]) => {
    const h = mk("h3", "", cat); h.append(mk("span", "", items.length + "個"));
    const g = mk("div", "chars");
    g.append(...items.map((y) => {
      const n = info.get(y.ch);
      const t = mk("div", "tile" + (n ? " done" : ""));
      t.append(mk("i", "", y.id), mk("b", "", y.ch));
      if (n) t.append(mk("em", "ok", "✓ " + n + "本"));
      return t;
    }));
    return [h, g];
  }));
}
const chipBox = document.getElementById("status");
for (const [value, text] of [["すべて", "すべて"], ["登録ずみ", "✓ 登録ずみ（" + done + "）"], ["未登録", "未登録（" + (d.length - done) + "）"]]) {
  const b = mk("button", "", text);
  b.setAttribute("aria-pressed", String(value === stat));
  b.onclick = () => { stat = value; chipBox.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); draw(); };
  chipBox.append(b);
}
draw();
</script></body></html>
'''
open("yubimoji.html", "w").write(yubi)
print("built")
