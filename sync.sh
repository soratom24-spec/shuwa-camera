#!/bin/bash
# 手話カメラの本体（~/shuwa-camera）から、公開サイト用に必要なファイルだけをコピーする。
# 書き出したデータ（shuwa-data-*）は絶対に入れない。
set -e
cd "$(dirname "$0")"
mkdir -p camera
for f in index.html app.js core.js store.js; do cp "$HOME/shuwa-camera/$f" camera/; done
# カメラの画面にホームへ戻るリンクを足す
sed -i '' 's#<h1>手話カメラ（試作）</h1>#<h1>手話カメラ（試作）</h1><a href="../">← ホーム</a>#' camera/index.html
# 古い版がブラウザに残らないよう、ファイルの中身から版の印を作り、読み込み先に付ける
V=$(cat "$HOME/shuwa-camera/index.html" "$HOME/shuwa-camera/app.js" "$HOME/shuwa-camera/core.js" "$HOME/shuwa-camera/store.js" | shasum | cut -c1-8)
sed -i '' "s#src=\"app.js\"#src=\"app.js?v=$V\"#" camera/index.html
sed -i '' "s#from \"./core.js\"#from \"./core.js?v=$V\"#; s#from \"./store.js\"#from \"./store.js?v=$V\"#" camera/app.js camera/store.js
sed -i '' "s#<p id=\"loginMsg\" class=\"err\" role=\"alert\"></p>#&<p class=\"sub\" style=\"text-align:right\">版 $V</p>#" camera/index.html
sed -i '' "s#\./camera/store.js[?v=0-9a-f]*\"#./camera/store.js?v=$V\"#" words.html yubimoji.html index.html
echo "synced v=$V"
