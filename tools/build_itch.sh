#!/bin/sh
# Builds the itch.io HTML5 upload: dist/towngame-itch.zip (index.html at the zip root)
set -e
cd "$(dirname "$0")/.."
OUT=dist/itch
rm -rf "$OUT" dist/towngame-itch.zip
mkdir -p "$OUT/lib"
sed '/manifest.json/d' index.html > "$OUT/index.html"
cp game.js flowermodel.js pepmodel.js sfx.js sfx.mp3 goldcap.jpg menu.mp3 game.mp3 "$OUT/"
cp lib/three.module.min.js lib/three.LICENSE "$OUT/lib/"
(cd "$OUT" && zip -qr9 ../towngame-itch.zip .)
ls -l dist/towngame-itch.zip
