# omkar.firley.net

My personal site. Plain HTML, CSS and JavaScript with no build step and no libraries.

It opens on a boat at sea. Press things on it, raise a different signal to change the weather, or pull the sun down. Scroll and you pass her keel, sink through open water and find the work hanging on sailcloth. Below the surface the sentences run the page. Marked words play their moment on the cloth beside them, and the stitching under a word shows how far along it is.

- `index.html`: every sentence, link and table row
- `js/site.js`: what each marked word plays, and how the stages work
- `js/deck.js`: the surface and the dive, meaning the camera, the sun and what each thing on the boat does
- `js/boat.js`: the lettering on the boat, and how every part of her moves
- `tools/boat.py`: builds the boat plank by plank in Blender and writes `assets/boat.json` (`pip install bpy`, then `python3 tools/boat.py`)
- `js/cloth.js`: the sailcloth, yards and lead line that carry the videos and photos
- `js/sea.js`: the sea it floats on, drawn with WebGL2 (FFT waves, scattering sky, storm, night, reflections)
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
