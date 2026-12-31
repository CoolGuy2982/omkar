# omkar.firley.net

My personal site. Plain HTML, CSS and JavaScript with no build step and no libraries.

The sentences run the page. Marked words play their moment on the stage beside them, and the colour behind a word shows how far along it is.

- `index.html`: every sentence, link and table row
- `js/site.js`: what each marked word plays, and how the stages work
- `js/sea.js`: the sea at the end, drawn with WebGL2 (FFT waves, scattering sky, ripples from the pointer)
- `js/sound.js`: its sound, made on the fly
- `m/`: short clips and their first frames
- `assets/`: whole films, photos and video covers

To add a moment, mark a word in `index.html` with `data-k="name"` and give `name` a clip, photo or video in the list at the top of `js/site.js`.

## Running locally

```
python3 -m http.server 8000
```

## Deploying

GitHub Pages serves `main` at omkar.firley.net. The `CNAME` file sets the domain.
