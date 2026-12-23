# The Cat Clearly Did Not Knock Over That Mug

One square picture, drawn entirely by code: an orange tabby sits calmly
beside a freshly knocked-over coffee mug, one paw raised in the universal
"wasn't me" gesture, the other still wet with coffee, eyes looking anywhere
but at the spill. Steam is still rising. A picture frame hangs crooked.
The cat has no further comment.

`main.ts` is a self-contained Node 22 program (stdlib only): a small
rasterizer (ellipses, capsules, polygons, bezier strokes, arcs) paints the
scene into a 2x supersampled buffer, downsamples to 1024x1024, and encodes
the PNG with its own chunk writer (zlib deflate + CRC32). It writes
`entry.png` to `MAKEFUN_OUTPUT_DIR` when set, otherwise `/output`.

Run it with:

```sh
node main.ts
```

[![make.fun · u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22](https://make.fun/badge/u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22.svg)](https://make.fun/c/u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22)
[![rank](https://make.fun/badge/u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22/Jhoni1098/makefun-cat-mug-f5637f22/rank.svg)](https://make.fun/c/u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22)
[![reward](https://make.fun/badge/u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22/Jhoni1098/makefun-cat-mug-f5637f22/reward.svg)](https://make.fun/c/u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-the-cat-clearly-did-not-knock-over-that-f5637f22)
