#!/bin/bash
# 手話カメラの本体（~/shuwa-camera）から、公開サイト用に必要なファイルだけをコピーする。
# 書き出したデータ（shuwa-data-*）は絶対に入れない。
set -e
cd "$(dirname "$0")"
mkdir -p camera
for f in index.html app.js core.js; do cp "$HOME/shuwa-camera/$f" camera/; done
# カメラの画面にホームへ戻るリンクを足す
sed -i '' 's#<h1>手話カメラ（試作）</h1>#<h1>手話カメラ（試作）</h1><a href="../" style="font-size:13px;color:var(--accent)">← ホームへ</a>#' camera/index.html
echo synced
