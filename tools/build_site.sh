#!/bin/sh
# Builds the GitHub Pages site into dist/site (index.html at the root, only the files the game needs).
# The `site` branch holds exactly this folder; Pages serves it at https://goacompany.github.io/towngame/
set -e
cd "$(dirname "$0")/.."
OUT=dist/site
rm -rf "$OUT"
mkdir -p "$OUT/lib"
sed '/name="claude:search"/d' index.html > "$OUT/index.html"
cp game.js flowermodel.js pepmodel.js sfx.js sfx.mp3 goldcap.jpg menu.mp3 game.mp3 manifest.json share.jpg "$OUT/"
cp lib/three.module.min.js lib/three.LICENSE "$OUT/lib/"
touch "$OUT/.nojekyll"
du -sh "$OUT"
