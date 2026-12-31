/*
 * The sentences run the page. Every marked word is tied to a moment, and the
 * stage beside the sentence plays it. Left alone, a sentence plays itself from
 * the first word to the last. The fill behind a word is that moment's playhead.
 */
(() => {
  'use strict';

  const still = matchMedia('(prefers-reduced-motion: reduce)'), hover = matchMedia('(hover: hover)');
  const thrifty = !!(navigator.connection && navigator.connection.saveData);      // asked to spare their data: clips wait for a press
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

  const clip = (name, label) => ({ clip: `m/${name}`, label });
  const photo = (src, label) => ({ photo: `assets/${src}.webp`, label });
  const youtube = (id, poster, label, time) => ({ youtube: id, photo: `assets/media/${poster}.webp`, label, time });
  const code = (...lines) => ({ code: lines });

  const MOMENTS = {
    me: { ...photo('media/omkar', 'Omkar smiling in a dark jacket and white shirt'), aside: true },      // shows when asked for, and never takes a turn
    lamp: clip('lamp', 'The Prism lamp'),
    piano: clip('piano', 'Prism lighting the next key on a piano'),
    math: clip('math', 'Prism marking up long division in a paper notebook'),
    cook: clip('cook', 'Prism reading a pasta box and running a timer on a kitchen counter'),
    record: clip('record', 'A hand on a record player projected on a desk'),
    read: clip('read', 'Turning the page of a projected book'),
    hockey: clip('hockey', 'Two people playing projected air hockey'),
    box: clip('box', 'A projector held to a storage box with blue tape, above a notebook'),
    shade: photo('prism/prototype', 'A lampshade projecting a record player onto a round wooden table'),

    watch: code(0),
    small: code(3),
    large: code(4),
    notes: code(5),
    loop: code(8, 9, 10),

    board: clip('board', 'Writing an integral on the CalcGPT whiteboard'),
    game: clip('game', 'A hot air balloon game CalcGPT made to teach related rates'),
    quiz: clip('quiz', 'Answering a CalcGPT quiz on integration by parts'),
    graph: clip('graph', 'A 3D surface turning in CalcGPT'),
    paper: clip('notes', 'Sending a page of handwritten notes to CalcGPT with a phone'),
    dlp: youtube('2QcAVUF1WH4', 'dlp', 'my Dream Learn Pitch video', '5:00'),
    check: photo('media/check', 'Omkar holding a $10,000 check made out to CalcGPT'),
    second: photo('media/second', 'Omkar holding a 2nd place certificate at the Dream Learn Pitch finale'),
    cranes: photo('media/cranes', 'A flock of folded paper cranes on a desk'),
    crane: clip('crane', 'The page the paper cranes opened, with a crane that turns and the words So you’ve unfolded me'),
    film: youtube('RINb7-2_pzs', 'crane-film', 'the video from the paper cranes', '2:28'),

    talk: youtube('kZlaFQ9HnKc', 'talk-omkar', 'my AAPT talk', '11:11'),
    poster: photo('media/poster', 'Omkar beside a poster titled Students’ AI Literacy and Chatbot Preferences'),

    ecolens: youtube('tBsuwcZe7NM', 'ecolens', 'the EcoLens video', ''),
    blood: photo('media/microlens-blood', 'MicroLens marking and explaining red cells, white cells and platelets'),
    tissue: photo('media/microlens-tissue', 'Stained tissue with regions marked in red, blue and green'),
    scorpion: youtube('sKg3Hx33xwo', 'scorpion', 'the robot scorpion video', ''),
    proto: photo('media/hackathon', 'Omkar and two teammates with their hackathon prizes'),
    saasy: photo('media/saasy', 'A chat with SaaSy about a new app idea'),
  };

  // How Saguaro is set up, from demo.py in its repository.
  const SAGUARO = [
    'eyes = ScreenStreamer(interval=5.0)',
    '',
    'kernel = SaguaroKernel(',
    '    slm_model_name="gemini-2.5-flash-lite",',
    '    llm_model_name="gemini-2.5-pro",',
    '    memory_path="my_brain.md"',
    ')',
    '',
    'await kernel.run_proactive_loop(',
    '    context_stream=eyes.stream()',
    ')',
  ];

  const HOLD = 3400;                     // how long a photo stays, in ms

  // Marked words behave like buttons but wrap like text.
  function wordButton(node, press) {
    node.classList.add('w');
    node.setAttribute('role', 'button');
    node.tabIndex = 0;
    node.addEventListener('click', press);
    node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(e); } });
  }

  class Stage {
    constructor(section) {
      this.root = section.querySelector('.stage');
      this.words = [...section.querySelectorAll('[data-k]')].map((node, i) => ({ node, i, ...MOMENTS[node.dataset.k] }));
      this.at = -1; this.seen = false; this.held = false; this.paused = still.matches || thrifty; this.film = null; this.clock = 0; this.last = 0;

      this.words.forEach(w => {
        wordButton(w.node, () => this.press(w));
        w.node.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && !this.film) { this.held = true; if (this.at !== w.i) this.show(w.i); } });
        w.node.addEventListener('pointerleave', () => { this.held = false; if (w.aside && this.at === w.i) this.clock = HOLD - 900; });
        w.node.addEventListener('keydown', e => {
          const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const next = this.words[(w.i + step + this.words.length) % this.words.length];
          next.node.focus(); this.show(next.i);
        });
      });
      section.querySelectorAll('[data-film]').forEach(b => b.addEventListener('click', () => this.play(b.dataset.film)));
      this.scrubbing();
      this.show(this.after(-1));
    }

    // Build a moment the first time it is needed.
    build(w) {
      if (w.view) return w.view;
      if (w.clip) {
        w.view = el('video', { muted: true, playsInline: true, preload: 'none', poster: `${w.clip}.webp`, src: `${w.clip}.mp4`, ariaLabel: w.label });
        w.view.disableRemotePlayback = true;
        w.view.addEventListener('ended', () => { if (this.words[this.at] === w) this.done(); });
      } else if (w.youtube) {
        w.view = el('button', { type: 'button', className: 'yt', ariaLabel: `Play ${w.label}` }, el('img', { src: w.photo, alt: '', draggable: false }), el('span', { textContent: w.time ? `Play, ${w.time}` : 'Play' }));
        w.view.addEventListener('click', () => this.watch(w));
      } else if (w.photo) {
        w.view = el('img', { src: w.photo, alt: w.label, draggable: false });
      } else {
        w.view = this.listing || (this.listing = el('pre', {}, ...SAGUARO.map(t => el('span', { textContent: t || ' ' }))));
      }
      if (!w.view.isConnected) this.root.append(w.view);
      return w.view;
    }

    after(i) { do i = (i + 1) % this.words.length; while (this.words[i].aside); return i; }

    show(i) {
      this.close();
      const old = this.words[this.at], w = this.words[i], view = this.build(w);
      if (old && old !== w) {
        if (old.clip) old.view.pause();
        old.view.classList.remove('now');
        old.node.classList.remove('on', 'full'); old.node.style.removeProperty('--p'); old.node.removeAttribute('aria-pressed');
      }
      this.at = i; this.clock = 0;
      view.classList.add('now');
      w.node.classList.add('on'); w.node.setAttribute('aria-pressed', 'true');
      if (w.code) [...view.children].forEach((line, n) => line.classList.toggle('lit', w.code.includes(n)));
      if (w.clip) { view.currentTime = 0; if (!this.paused) view.preload = 'auto'; }
      this.root.classList.toggle('scrubs', !!w.clip);
      this.run();
      if (this.seen && !this.paused) { const n = this.words[this.after(i)], v = this.build(n); if (n.clip) v.preload = 'auto'; }
    }

    // A press plays the moment even when motion is reduced. Pressing a video word opens the video.
    press(w) {
      if (w.youtube && this.at === w.i && !this.film) return this.watch(w);
      this.paused = false; this.show(w.i);
      if (still.matches || thrifty) this.once = true;
    }

    run() {
      const w = this.words[this.at];
      if (!w || !w.clip) return;
      if (this.seen && !this.paused && !this.film && !this.drag) { const p = w.view.play(); if (p) p.then(() => { w.stuck = false; }, e => { if (e.name === 'NotAllowedError') w.stuck = true; }); } else w.view.pause();      // a phone saving power may refuse, and then the still picture takes its turn
    }

    done() {
      if (this.once) { this.once = false; this.paused = true; return; }
      if (this.held || this.drag) { const w = this.words[this.at]; this.clock = 0; if (w.clip && !this.drag) { w.view.currentTime = 0; this.run(); } return; }
      this.show(this.after(this.at));
    }

    // Called every frame while the stage is on screen.
    tick(now) {
      const dt = Math.min(100, now - this.last); this.last = now;
      if (this.film) return;
      const w = this.words[this.at];
      let p;
      if (w.clip && !w.stuck) p = w.view.duration ? w.view.currentTime / w.view.duration : 0;
      else { if (!this.paused && !this.held) this.clock += dt; p = this.held || this.paused ? 1 : this.clock / HOLD; if (this.clock >= HOLD) return this.done(); }
      w.node.style.setProperty('--p', Math.min(1, p).toFixed(4));
      w.node.classList.toggle('full', p > 0.995);
    }

    // Press the picture to pause. Drag across it to move through the clip.
    scrubbing() {
      let x0 = 0, t0 = 0, moved = false;
      this.root.addEventListener('pointerdown', e => {
        const w = this.words[this.at];
        if (this.film || w.youtube || e.button) return;
        x0 = e.clientX; t0 = w.clip ? w.view.currentTime : 0; moved = false; this.drag = true;
        this.root.setPointerCapture(e.pointerId);
      });
      this.root.addEventListener('pointermove', e => {
        const w = this.words[this.at];
        if (!this.drag || !w.clip || !w.view.duration) return;
        const dx = e.clientX - x0;
        if (!moved && Math.abs(dx) < 4) return;
        if (!moved) { moved = true; w.view.pause(); }
        const d = w.view.duration;
        w.view.currentTime = Math.min(d - 0.05, Math.max(0, t0 + dx / this.root.clientWidth * d * 1.25));
      });
      const up = e => { if (!this.drag) return; this.drag = false; if (!moved && e.type === 'pointerup') this.paused = !this.paused; this.run(); };
      this.root.addEventListener('pointerup', up);
      this.root.addEventListener('pointercancel', up);
    }

    // Whole films, with sound.
    open(node) {
      stages.forEach(s => s.close());
      const w = this.words[this.at];
      if (w.clip) w.view.pause();
      w.view.classList.remove('now'); w.node.classList.remove('on', 'full'); w.node.style.removeProperty('--p');
      this.film = node; node.classList.add('now', 'film'); this.root.classList.remove('scrubs'); this.root.append(node);
      if (this.root.getBoundingClientRect().top < 0) this.root.scrollIntoView({ block: 'start' });
    }
    close() { if (this.film) { this.film.remove(); this.film = null; } }
    play(src) {
      const v = el('video', { src: `${src}.mp4`, poster: `${src}.webp`, controls: true, playsInline: true });
      v.addEventListener('ended', () => { if (this.film === v) this.show(this.at); });
      this.open(v); v.play().catch(() => {});
    }
    watch(w) {
      const page = `https://www.youtube.com/watch?v=${w.youtube}`;
      if (document.documentElement.hasAttribute('data-no-embed')) { window.open(page, '_blank', 'noopener'); return; }
      this.at = w.i;
      this.open(el('iframe', { src: `https://www.youtube-nocookie.com/embed/${w.youtube}?autoplay=1&rel=0`, title: w.label, allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin' }));
    }
  }

  const stages = [...document.querySelectorAll('section')].filter(s => s.querySelector('.stage')).map(s => new Stage(s));

  // ---- the sailcloth. Each stage's current view is thrown onto a sail that hangs where the stage is.
  const sheet = document.querySelector('#cloth'), sails = [];
  let cloth = null, laid = null, lastY = scrollY, pull = 0, tugged = 0, pointer = [-1e4, -1e4];
  addEventListener('pointermove', e => { pointer = [e.clientX, e.clientY]; }, { passive: true });

  // Lines of code are lettered straight onto the canvas.
  function lettered(lit) {
    const c = el('canvas', { width: 1440, height: 810 }), g = c.getContext('2d');
    g.fillStyle = '#0c2a31'; g.fillRect(0, 0, 1440, 810); g.font = "500 37px ui-monospace, 'SF Mono', 'Cascadia Code', Consolas, Menlo, monospace"; g.textBaseline = 'middle';
    SAGUARO.forEach((t, i) => { const y = 405 + (i - (SAGUARO.length - 1) / 2) * 64, on = lit.includes(i); if (on) { g.fillStyle = '#6cf0c4'; g.fillRect(64, y - 32, 1312, 64); } g.fillStyle = on ? '#06251b' : '#dfeae6'; g.fillText(t, 88, y + 2, 1264); });
    return c;
  }
  // A picture for the cloth: the poster first, then every frame of the video.
  function feed(w) {
    if (!w.tex) {
      w.tex = cloth.texture(); w.shape = 16 / 9;
      if (w.code) cloth.put(w.tex, lettered(w.code), true);
      else { const i = new Image(); i.crossOrigin = 'anonymous'; i.onerror = () => { w.bare = w.ready = true; }; i.onload = () => { if (!w.rolling) try { cloth.put(w.tex, i, true); if (!w.clip && !w.youtube) w.shape = i.naturalWidth / i.naturalHeight; else w.whole = i.naturalWidth / i.naturalHeight; } catch (e) { w.bare = true; } w.ready = true; }; i.src = w.clip ? `${w.clip}.webp` : w.photo; }
      if (w.code) w.ready = true;
    }
    const v = w.clip && w.view;
    if (v && v.readyState >= 2 && !v.seeking && v.currentTime !== w.shownAt) {
      try { cloth.put(w.tex, v); if (!w.rolling) { cloth.gl.texParameteri(cloth.gl.TEXTURE_2D, cloth.gl.TEXTURE_MIN_FILTER, cloth.gl.LINEAR); w.rolling = true; } w.ready = true; w.whole = v.videoWidth / v.videoHeight; w.shownAt = v.currentTime; }
      catch (e) { if (!w.asked) { w.asked = true; fetch(v.src).then(r => r.blob()).then(b => { v.src = URL.createObjectURL(b); this_run(); }).catch(() => { w.bare = true; }); } else w.bare = true; }
    }
    return w;
  }
  const this_run = () => stages.forEach(s => s.run());
  // cover a frame of one shape with a picture of another
  const cover = (pic, frame) => { const k = (pic || frame) / frame; return k > 1 ? [1 / k, 1, (1 - 1 / k) / 2, 0] : [1, k, 0, (1 - k) / 2]; };

  function hang(now, dt) {
    const W = sheet.clientWidth, H = sheet.clientHeight, wide = innerWidth > 820, dy = scrollY - lastY; lastY = scrollY;
    tugged += (Math.max(-1.6, Math.min(1.6, dy / Math.max(dt, 0.008) / 1500)) - tugged) * (1 - Math.exp(-dt * 9)); pull += (tugged - pull) * (1 - Math.exp(-dt * 3.2));
    const open = document.querySelector('main').getBoundingClientRect().top;
    if (open > H * 2.2) { if (laid !== false) { laid = false; sheet.style.visibility = 'hidden'; } return; }
    const show = stages.map(s => ({ s, r: s.root.getBoundingClientRect() })), gap = show[0].r.left - document.querySelector('#prism .say').getBoundingClientRect().right, line = wide ? show[0].r.left - gap * 0.40 : -40;
    const last = document.querySelector('#all').getBoundingClientRect(), foot = last.top - 150;
    const start = document.querySelector('#open').getBoundingClientRect().top + H * 0.35;
    if (laid !== true) { laid = true; sheet.style.visibility = 'visible'; }
    const t = still.matches ? 40 : now / 1000, deep = Math.min(1, Math.max(0, -open / 5000));
    cloth.begin(t, W, H, deep, window.Deck ? Deck.night : 0);
    if (wide && foot > -100 && start < H) { cloth.line(line, Math.max(start, -20), Math.min(foot, H + 20), Math.max(start, -20) + scrollY); if (foot < H) cloth.lead(line, foot); }
    show.forEach(({ s, r }, i) => {
      const m = sails[i] || (sails[i] = { seed: i * 1.7, fade: 1, show: 0, slack: 1, pull: 0, touch: 0, point: [0.5, 0.5], shape: 16 / 9 });
      if (r.bottom < -120 || r.top > H + 120) { if (Math.abs(r.top) < H * 2.6) feed(s.words[s.at]); return; }       // fetched before it's needed
      const w = s.words[s.at]; feed(w); if (s.seen) { feed(s.words[s.after(s.at)]); s.words.forEach(n => { if (n.aside) feed(n); }); }
      if (m.on !== w && w.ready) { m.from = m.on; m.on = w; m.fade = m.from ? 0 : 1; }
      const ease = k => 1 - Math.exp(-dt * k), film = !!s.film, on = m.on || w;
      s.root.classList.toggle('bare', !!w.bare);                 // if a picture can't go on the cloth, the page shows it as it is
      m.fade = Math.min(1, m.fade + dt * 4); m.show += ((on.ready && !film && !on.bare ? 1 : 0) - m.show) * ease(6);
      m.shape += ((film ? 16 / 9 : on.shape || 16 / 9) - m.shape) * (m.show < 0.05 ? 1 : ease(7));
      m.slack += ((film ? 0.06 : still.matches ? 0.35 : wide ? 1 : 0.6) - m.slack) * ease(3); m.pull = still.matches || film ? 0 : pull;
      const full = r.width / r.height, pw = m.shape < full ? r.height * m.shape : r.width, ph = m.shape < full ? r.height : r.width / m.shape;
      Object.assign(m, { x: r.left, y: r.top, w: pw, h: ph, hem: wide ? Math.max(15, Math.min(24, r.width * 0.019)) : 11, thick: wide ? Math.max(13, r.width * 0.0135) : 9, line });
      if (!wide) m.x += (r.width - pw) / 2;
      const at = [(pointer[0] - m.x) / pw, (pointer[1] - m.y) / ph], inside = at[0] > 0 && at[0] < 1 && at[1] > 0 && at[1] < 1 && hover.matches && !film;
      m.touch += ((inside && !still.matches ? 1 : 0) - m.touch) * ease(4); if (inside) m.point = [m.point[0] + (at[0] - m.point[0]) * ease(7), m.point[1] + (at[1] - m.point[1]) * ease(7)];
      m.a = on.tex; m.b = (m.from || on).tex; m.fitA = cover(on.whole, m.shape); m.fitB = cover((m.from || on).whole || (m.from || on).shape, m.shape);
      cloth.sail(m, wide ? line - 16 : m.x - m.hem - 7);
    });
  }
  function plain() { cloth = null; document.body.classList.remove('hung'); sheet.remove(); }
  if (sheet && window.Cloth) {
    cloth = Cloth.create(sheet);
    if (cloth) {
      document.body.classList.add('hung');
      sheet.addEventListener('webglcontextlost', plain);
    }
  }

  // Only stages that are mostly on screen run.
  const io = new IntersectionObserver(es => es.forEach(e => {
    const s = stages.find(s => s.root === e.target), seen = e.intersectionRatio >= 0.55;
    if (s.seen === seen) return;
    s.seen = seen; s.run();
    if (seen) s.show(s.at);
  }), { threshold: [0, 0.55] });
  stages.forEach(s => io.observe(s.root));

  // Full pace while something is being moved, half of it while the cloth only sways.
  let looping = 0, before = 0, stirred = 0, late = 0;
  for (const e of ['scroll', 'wheel', 'pointermove', 'pointerdown', 'keydown', 'resize']) addEventListener(e, () => { stirred = performance.now(); }, { passive: true });
  function loop(now) {
    looping = requestAnimationFrame(loop);
    const gap = now - before; if (gap < 30 && now - stirred > 900) return;
    before = now;
    for (const s of stages) if (s.seen) s.tick(now);
    if (!cloth) return;
    hang(now, Math.min(0.05, Math.max(0.001, gap / 1000)));
    // a machine that can't manage it gets the plain page
    late = laid && gap > 110 && gap < 900 ? late + 1 : Math.max(0, late - 0.5); if (late > 25 && !(window.Deck && Deck.live)) plain();
  }
  const wake = () => { cancelAnimationFrame(looping); if (!document.hidden) loop(performance.now()); };
  document.addEventListener('visibilitychange', () => { wake(); stages.forEach(s => s.run()); });
  wake();

  // Lets something elsewhere on the page start a moment.
  window.playWord = key => { for (const s of stages) { const w = s.words.find(w => w.node.dataset.k === key); if (w) s.show(w.i); } };
  window.wordButton = wordButton;
})();
