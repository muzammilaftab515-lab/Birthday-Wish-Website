(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const MAX_PHOTOS = 6, MAX_FILE = 15 * 1024 * 1024;
  const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let photos = [];      // creator's selected photos: {file, url}
  let current = null;   // data being shown to the recipient
  let cutDone = false;

  /* ---------- Encoding ----------
     Hash format:  #b=<text>~<photo1>~<photo2>...
     Every part is base64url (A-Z a-z 0-9 - _), so no character needs escaping and '~' is a safe separator. */
  const safe = s => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const b64u = bin => safe(btoa(bin));
  const unb64u = s => atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  // Text goes JSON -> UTF-8 bytes -> binary string -> base64url, so emoji, accents and any script survive.
  function encodeText(obj) {
    let bin = '';
    new TextEncoder().encode(JSON.stringify(obj)).forEach(b => bin += String.fromCharCode(b));
    return b64u(bin);
  }
  function decodeText(s) {
    const bytes = Uint8Array.from(unb64u(s), c => c.charCodeAt(0));
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  }
  // Re-add base64 padding and the data: prefix to a stored photo part.
  const toDataUrl = s => 'data:image/jpeg;base64,' + s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice(0, (4 - s.length % 4) % 4);

  // Returns null when there is no birthday data; throws when the data is malformed.
  function parseHash(hash) {
    if (!hash.startsWith('#b=')) return null;
    const m = /^#b=([A-Za-z0-9_~-]+)$/.exec(hash);
    if (!m) throw new Error('bad characters');
    const parts = m[1].split('~');
    const d = decodeText(parts[0]);
    const imgs = parts.slice(1);
    if (!d || typeof d.n !== 'string' || !d.n.trim() || typeof d.w !== 'string' || typeof d.f !== 'string') throw new Error('bad fields');
    if (imgs.length > MAX_PHOTOS || imgs.some(p => !p)) throw new Error('bad photos');
    // Older links without a number still work; they just have no Reply button.
    return {
      n: d.n, w: d.w, f: d.f,
      s: (typeof d.s === 'string' && /^[1-9]\d{7,14}$/.test(d.s)) ? d.s : '',
      sn: typeof d.sn === 'string' ? d.sn.slice(0, 40) : '',
      p: imgs.map(toDataUrl)
    };
  }

  /* ---------- Views ---------- */
  
function showView(id) {
  ['view-creator', 'view-gate', 'view-exp'].forEach(v => {
    $(v).hidden = (v !== id);
  });

  // Enable scrolling only on the creator page
  document.body.classList.toggle('creator-page', id === 'view-creator');

  const h = $(id).querySelector('h1');
  if (h) h.focus({ preventScroll: true });

  window.scrollTo(0, 0);
}

  function showStage(id) {
    document.querySelectorAll('.stage').forEach(s => s.hidden = (s.id !== id));
    const h = $(id).querySelector('h1,h2');
    if (h) h.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  const setErr = (id, msg) => {
    const element = $(id);

    if (!element) {
        console.warn(`Error element not found: ${id}`);
        return;
    }

    element.textContent = msg || '';
};
  function notice(msg) { $('notice').textContent = msg; $('notice').hidden = !msg; }

  /* ---------- Photo picking (0 to 6 photos, no minimum) ---------- */
  $('btn-pick-photos').addEventListener('click', () => $('f-photos').click());
  $('f-photos').addEventListener('change', e => {
    const msgs = [];
    for (const f of e.target.files) {
      if (photos.length >= MAX_PHOTOS) { msgs.push(`You can add up to ${MAX_PHOTOS} photos, so "${f.name}" was skipped.`); continue; }
      if (!TYPES.includes(f.type)) { msgs.push(`"${f.name}" is not a supported image. Please use JPG, PNG or WebP.`); continue; }
      if (f.size > MAX_FILE) { msgs.push(`"${f.name}" is larger than 15 MB.`); continue; }
      photos.push({ file: f, url: URL.createObjectURL(f) });
    }
    e.target.value = '';
    setErr('e-photos', msgs.join(' '));
    renderPhotos();
  });

  function renderPhotos() {
    const ul = $('photo-list');
    ul.textContent = '';
    $('photo-count').textContent = `${photos.length} of ${MAX_PHOTOS} photos selected`;
    if (!photos.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No photos yet. They are optional, but they make the surprise special.';
      ul.appendChild(li);
      return;
    }
    photos.forEach((p, i) => {
      const li = document.createElement('li');
      const im = document.createElement('img');
      im.src = p.url; im.alt = 'Selected photo ' + (i + 1);
      const rm = document.createElement('button');
      rm.type = 'button'; rm.className = 'btn small alt'; rm.textContent = 'Remove';
      rm.setAttribute('aria-label', 'Remove photo ' + (i + 1));
      rm.addEventListener('click', () => { URL.revokeObjectURL(p.url); photos.splice(i, 1); setErr('e-photos'); renderPhotos(); });
      li.append(im, rm); ul.appendChild(li);
    });
  }

  /* ---------- Image compression ----------
     Each photo is redrawn on a canvas and saved as JPEG. We try smaller sizes and lower quality
     until it fits this photo's share of the link budget (more photos = a smaller share each). */
  const loadImage = url => new Promise((res, rej) => {
    const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('unreadable')); i.src = url;
  });
  const ATTEMPTS = [[1600, .86], [1400, .82], [1200, .8], [1000, .78], [850, .75], [700, .72], [560, .68]];
  async function compress(photo) {
    const img = await loadImage(photo.url);
    for (const [max, q] of ATTEMPTS) {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.drawImage(img, 0, 0, c.width, c.height);
      const s = safe(c.toDataURL('image/jpeg', q).split(',')[1]);
      if (s.length < 4_500_000) return s;
    }
    return null;
  }

  /* ---------- Build the surprise data ---------- */
  function readForm() {
    const d = { n: $('f-name').value.trim(), w: $('f-wish').value.trim(), f: $('f-future').value.trim(), sn: $('f-sender').value.trim() };
    // Keep digits only, so "+92 300-123 4567" becomes "923001234567"
    d.s = $('f-phone').value.replace(/[\s\-().+]/g, '');
    setErr('e-name'); setErr('e-wish'); setErr('e-future'); setErr('e-phone');
    let ok = true;
    if (!d.n) { setErr('e-name', "Please enter your friend's name."); ok = false; }
    if (!d.w) { setErr('e-wish', 'Please write a birthday wish.'); ok = false; }
    if (!d.f) { setErr('e-future', 'Please write a message about their future.'); ok = false; }
    if (!d.s) { setErr('e-phone', 'Please enter your WhatsApp number so your friend can reply to you.'); ok = false; }
    else if (!/^[1-9]\d{7,14}$/.test(d.s)) { setErr('e-phone', 'Use digits only, starting with the country code (not 0). Example: 923001234567.'); ok = false; }
    if (!ok) { document.querySelector('.err:not(:empty)').previousElementSibling.focus(); return null; }
    return d;
  }
  async function prepare() {
    const d = readForm();
    if (!d) return null;
    setErr('e-photos');
    const imgs = [];
    for (let i = 0; i < photos.length; i++) {
      let s;
      try { s = await compress(photos[i]); }
      catch { setErr('e-photos', `Photo ${i + 1} could not be read. Remove it and try another.`); return null; }
      if (!s) { setErr('e-photos', `Photo ${i + 1} could not be optimized. Please choose a smaller image.`); return null; }
      imgs.push(s);
      if (imgs.reduce((total, image) => total + image.length, 0) > 12_000_000) {
        setErr('e-photos', 'The combined optimized photos are too large. Remove a photo or choose smaller images.');
        return null;
      }
    }
    return { d, imgs };
  }

  async function saveSurprise(d, imgs) {
    const response = await fetch('/api/surprises', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...d, p: imgs })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Could not save the surprise. Please try again.');
    return location.href.split(/[?#]/)[0] + '?b=' + encodeURIComponent(result.code);
  }
  async function loadSurprise(code) {
    const response = await fetch('/api/surprises/' + encodeURIComponent(code), { cache: 'no-store' });
    const d = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(d.error || 'Could not load this surprise.');
    if (typeof d.n !== 'string' || !d.n.trim() || typeof d.w !== 'string' || typeof d.f !== 'string' || !Array.isArray(d.p) || d.p.length > MAX_PHOTOS) throw new Error('This surprise contains incomplete data.');
    return { n: d.n, w: d.w, f: d.f, s: typeof d.s === 'string' ? d.s : '', sn: typeof d.sn === 'string' ? d.sn.slice(0, 40) : '', p: d.p.filter(x => typeof x === 'string').map(toDataUrl) };
  }

  function setBusy(on) {
    $('btn-generate').disabled = $('btn-preview').disabled = on;
    $('busy').textContent = on ? 'Preparing your photos…' : '';
  }

  $('creator-form').addEventListener('submit', async e => {
    e.preventDefault(); setBusy(true);
    try {
      const r = await prepare();
      if (!r) return;
      $('busy').textContent = 'Saving your surprise to MongoDB…';
      const savedLink = await saveSurprise(r.d, r.imgs);
      const shortLink = savedLink;
      $('out-link').value = shortLink;
      $('link-len').textContent = `Share link · ${shortLink.length} characters`;
      $('link-box').hidden = false;
      $('copy-status').textContent = 'Your short link is ready. Copy it or share it.';
      $('host-warn').hidden = !(location.protocol === 'file:' || /^(localhost|127\.|\[::1\])/.test(location.hostname));
      $('out-link').focus(); $('out-link').select();
    } catch (err) {
      setErr('e-photos', err.message || 'Something went wrong while saving. Please try again.');
    } finally { setBusy(false); }
  });

  $('btn-preview').addEventListener('click', async () => {
    setBusy(true);
    try {
      const r = await prepare();
      if (!r) return;
      startExperience({ ...r.d, p: r.imgs.map(toDataUrl) }, true);
    } finally { setBusy(false); }
  });

  $('btn-copy').addEventListener('click', async () => {
    const inp = $('out-link'), s = $('copy-status');
    try {
      await navigator.clipboard.writeText(inp.value);
      s.textContent = '✔ Link copied!';
    } catch {
      // Fallback for browsers without the Clipboard API
      inp.focus(); inp.select(); inp.setSelectionRange(0, inp.value.length);
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { /* ignore */ }
      s.textContent = ok ? '✔ Link copied!' : 'Copy failed. The link is selected, so press Ctrl+C (or long-press) to copy it.';
    }
  });



  // Share button (phones and some browsers): sends the link straight to WhatsApp or any app
  if (navigator.share) {
    $('btn-share').hidden = false;
    $('btn-share').addEventListener('click', () => {
      navigator.share({ title: 'A birthday surprise for you', text: 'I made you a birthday surprise! 🎂', url: $('out-link').value }).catch(() => {});
    });
  }

  /* ---------- Recipient experience ---------- */
  $('gate-form').addEventListener('submit', e => {
    e.preventDefault();
    const typed = $('g-name').value.trim();
    if (!current) { setErr('e-gate', 'This surprise is not ready yet. Please refresh the page or contact the sender.'); return; }
    if (!typed) { setErr('e-gate', 'Please type your name to open the surprise.'); $('g-name').focus(); return; }
    setErr('e-gate');
    startExperience(current, false, typed); // the name check is just for fun, not security
  });

  function startExperience(d, isPreview, typed) {
    current = d;
    $('preview-bar').hidden = !isPreview;
    $('x-name').textContent = d.n; // textContent keeps names and wishes from being treated as HTML
    $('x-wish').textContent = d.w;
    $('x-future').textContent = d.f;
    $('x-by').textContent = (typed && typed.toLowerCase() !== d.n.toLowerCase()) ? `Opened by ${typed}. This surprise was made for ${d.n}, so enjoy the peek!` : '';

    // "Reply to the surprise" opens WhatsApp to the sender with a thank-you message ready to send.
    const reply = $('btn-reply');
    if (d.s) {
      const from = typed || d.n;
      const msg = `Hi${d.sn ? ' ' + d.sn : ''}! Thank you so much for the birthday wishes and this lovely surprise. It made my day and it was the best birthday ever! 🎂💖 - ${from}`;
      reply.href = 'https://wa.me/' + d.s + '?text=' + encodeURIComponent(msg);
      reply.hidden = false;
    } else {
      reply.hidden = true; // older links without a number have nobody to reply to
    }

    // Gallery: the class (g1 to g6) picks the layout for the number of photos.
    const g = $('gallery'); g.textContent = '';
    g.className = 'gallery g' + Math.min(Math.max(d.p.length, 1), MAX_PHOTOS);
    d.p.forEach((src, i) => {
      const fig = document.createElement('figure'), im = document.createElement('img');
      im.src = src; im.alt = `Photo ${i + 1} of ${d.p.length} for ${d.n}`;
      im.addEventListener('error', () => fig.remove());
      fig.appendChild(im); g.appendChild(fig);
    });
    $('no-photos').hidden = d.p.length > 0;
    resetCake();
    showView('view-exp'); showStage('st-hello');
    confetti();
  }

  document.addEventListener('click', e => {
    const n = e.target.closest('[data-next]');
    if (n) showStage(n.dataset.next);
  });
  $('btn-back').addEventListener('click', () => showView('view-creator'));

  /* ---------- Cake ---------- */
  const cakeDraw = '<i class="gap"></i><i class="lay l1"></i><i class="lay l2"></i><i class="lay l3"></i><i class="can c1"></i><i class="can c2"></i><i class="can c3"></i>';
  function resetCake() {
    cutDone = false;
    $('cake').className = 'cake';
    $('cake').innerHTML = `<div class="half l">${cakeDraw}</div><div class="half r">${cakeDraw}</div><span class="knife">🔪</span>`;
    $('cake-status').textContent = '';
    $('btn-cut').textContent = 'Cut the cake';
    $('btn-cut').disabled = false;
    $('btn-cut').hidden = false;
    $('btn-forward').hidden = true;
  }
  $('btn-cut').addEventListener('click', () => {
    $('cake').classList.add('slicing');
    $('btn-cut').disabled = true;
    setTimeout(() => {
      $('cake').classList.add('cut');
      cutDone = true;
      $('cake-status').textContent = `The cake is cut! Happy birthday, ${current.n}!`;
      $('btn-cut').hidden = true;       // the cake is cut, so the cut button is no longer needed
      $('btn-forward').hidden = false;  // the visitor decides when to move on (no automatic jump)
      $('btn-forward').focus();
      confetti();
    }, reduce ? 0 : 800);
  });

  /* ---------- Confetti (skipped for reduced motion) ---------- */
  const cv = $('confetti'), ctx = cv.getContext('2d');
  let bits = [], raf;
  const resize = () => { cv.width = innerWidth; cv.height = innerHeight; };
  addEventListener('resize', resize); resize();
  function confetti() {
    if (reduce) return;
    const cols = ['#c2255c', '#ffa94d', '#5f3dc4', '#ffc9de', '#74c0fc'];
    bits = Array.from({ length: 130 }, () => ({
      x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * .4,
      w: 6 + Math.random() * 6, h: 10 + Math.random() * 8,
      vx: -1 + Math.random() * 2, vy: 2 + Math.random() * 3,
      r: Math.random() * 6, vr: -.2 + Math.random() * .4, c: cols[Math.floor(Math.random() * cols.length)]
    }));
    cancelAnimationFrame(raf);
    (function loop() {
      ctx.clearRect(0, 0, cv.width, cv.height);
      bits.forEach(b => {
        b.x += b.vx; b.y += b.vy; b.r += b.vr;
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.r);
        ctx.fillStyle = b.c; ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); ctx.restore();
      });
      bits = bits.filter(b => b.y < cv.height + 30);
      if (bits.length) raf = requestAnimationFrame(loop); else ctx.clearRect(0, 0, cv.width, cv.height);
    })();
  }

  /* ---------- Start ---------- */
  renderPhotos();
  (async () => {
    const params = new URLSearchParams(location.search);
    const shortCode = params.get('b');
    if (shortCode) {
      showView('view-gate');
      $('h-gate').textContent = 'Loading your surprise…';
      try { current = await loadSurprise(shortCode); $('h-gate').textContent = 'A surprise is waiting'; }
      catch (err) { $('h-gate').textContent = 'Surprise unavailable'; setErr('e-gate', err.message || 'This surprise could not be loaded.'); }
      return;
    }
    try {
      const data = parseHash(location.hash);
      if (data) { current = data; showView('view-gate'); }
      else showView('view-creator');
    } catch {
      showView('view-creator');
      notice('This link looks damaged or incomplete. It may have been cut off when it was shared. Ask the sender for a fresh link, or create your own surprise below.');
    }
  })();
})();
