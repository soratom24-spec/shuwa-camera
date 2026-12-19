# ホーム・単語リスト・指文字リストのHTMLを作る（共通の枠を1か所で管理する）
import json
HEAD = '''<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title><link rel="icon" href="data:,">
<meta name="description" content="手話をカメラで読み取る仕組みの試作。手話カメラ、単語リスト、指文字リスト。">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=BIZ+UDPGothic:wght@400;700&family=Doto:wght@700&display=swap">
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
<div class="stat"><b>317</b><span class="tag">単語</span></div>
<div class="stat"><b>86</b><span class="tag">指文字</span></div>
<div class="stat"><b>5</b><span class="tag">まず試す言葉</span></div>
</div>
<div class="cards">
<a class="card g-green" href="camera/"><div><h2>手話カメラ</h2><p>手話を録って登録し、読み取れるかを確かめます。方言ごとの登録もできます。Google Chromeで開いてください。</p></div><span class="go">開く →</span></a>
<a class="card" href="words.html"><div><h2>単語リスト</h2><p>手話検定5級相当の317語。検索と、分類での絞り込みができます。</p></div><span class="go">開く →</span></a>
<a class="card g-orange" href="yubimoji.html"><div><h2>指文字リスト</h2><p>五十音・濁音・半濁音・拗音・つづり練習の86項目。</p></div><span class="go">開く →</span></a>
</div>
<p class="note">リストは暫定版です。手話の表し方は、ろう者に確認して直していきます。</p>
</main></div></body></html>
'''
open("index.html", "w").write(home)

words = HEAD.format(title="単語リスト｜手話データ集め") + side("list") + '''<main>
<h1>単語リスト</h1>
<p class="sub">手話検定5級相当の317語（暫定）。公式の単語リストではありません。手話検定の表し方は、日本手話と違うことがあります。</p>
<input id="q" class="search" type="search" placeholder="言葉を探す（例：ありがとう）" aria-label="言葉を探す">
<div class="chips" id="chips"></div>
<div class="bar"><span class="sub" id="count"></span><a class="btn" href="data/words.csv" download="検証単語リスト_5級相当.csv">CSVをダウンロード（確認欄つき）</a></div>
<div class="tiles" id="rows"></div>
</main></div>
<script>
const $ = (id) => document.getElementById(id);
let words = [], cat = "すべて";
function draw() {
  const q = $("q").value.trim();
  const hit = words.filter((w) => (cat === "すべて" || w.cat === cat) && (!q || w.word.includes(q)));
  $("count").textContent = hit.length + "語";
  $("rows").replaceChildren(...hit.map((w) => {
    const t = document.createElement("div"); t.className = "tile";
    const i = document.createElement("i"); i.textContent = w.id;
    const b = document.createElement("b"); b.textContent = w.word;
    const s = document.createElement("span"); s.textContent = w.cat;
    t.append(i, b, s); return t;
  }));
}
fetch("data/words.json").then((r) => r.json()).then((d) => {
  words = d;
  const cats = ["すべて", ...new Set(d.map((w) => w.cat))];
  $("chips").replaceChildren(...cats.map((c) => {
    const b = document.createElement("button");
    b.textContent = c === "すべて" ? "すべて（" + d.length + "）" : c + "（" + d.filter((w) => w.cat === c).length + "）";
    b.setAttribute("aria-pressed", String(c === cat));
    b.onclick = () => { cat = c; document.querySelectorAll("#chips button").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); draw(); };
    return b;
  }));
  draw();
});
$("q").oninput = draw;
</script></body></html>
'''
open("words.html", "w").write(words)

yubi = HEAD.format(title="指文字リスト｜手話データ集め") + side("grid") + '''<main>
<h1>指文字リスト</h1>
<p class="sub">86項目。手の形と動きは、ろう者に確認して、あとから入れます。</p>
<div class="bar" style="margin-top:18px"><a class="btn" href="data/yubimoji.csv" download="指文字リスト.csv">CSVをダウンロード（確認欄つき）</a></div>
<div id="groups"></div>
</main></div>
<script>
fetch("data/yubimoji.json").then((r) => r.json()).then((d) => {
  const by = new Map();
  for (const y of d) { if (!by.has(y.cat)) by.set(y.cat, []); by.get(y.cat).push(y); }
  document.getElementById("groups").replaceChildren(...[...by].flatMap(([cat, items]) => {
    const h = document.createElement("h3"); h.textContent = cat; const n = document.createElement("span"); n.textContent = items.length + "個"; h.append(n);
    const g = document.createElement("div"); g.className = "chars";
    g.append(...items.map((y) => { const t = document.createElement("div"); t.className = "tile"; const i = document.createElement("i"); i.textContent = y.id; const b = document.createElement("b"); b.textContent = y.ch; t.append(i, b); return t; }));
    return [h, g];
  }));
});
</script></body></html>
'''
open("yubimoji.html", "w").write(yubi)
print("built")
