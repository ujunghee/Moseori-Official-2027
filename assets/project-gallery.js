(function () {
  if (customElements.get('project-gallery')) return;

  const SVG = 'http://www.w3.org/2000/svg';
  const RATIO = 0.7; // 목록 프레임 가로/세로
  const EASE = 'cubic-bezier(0.65, 0, 0.2, 1)';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);

  // 새로고침해도 같은 배치가 나오도록 고정된 난수
  function seeded(seed) {
    let s = seed;
    return () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
  }

  function shuffle(list, rand) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  class ProjectGallery extends HTMLElement {
    connectedCallback() {
      if (this.ready) return;
      this.ready = true;
      this.abort = new AbortController();

      const q = (s) => this.querySelector(s);
      this.stage = q('[data-pg-stage]');
      this.spacer = q('[data-pg-spacer]');
      this.layer = q('[data-pg-tiles]');
      this.linksEl = q('[data-pg-links]');
      this.labelsEl = q('[data-pg-labels]');
      this.bar = q('[data-pg-bar]');
      this.toggle = q('[data-pg-toggle]');
      this.filterEl = q('[data-pg-filter]');
      this.filterBtn = q('[data-pg-filter-btn]');
      this.menu = q('[data-pg-menu]');
      this.tip = q('[data-pg-tip]');
      this.tipMeta = q('[data-pg-tip-meta]');
      this.detail = q('[data-pg-detail]');
      this.closeBtn = q('[data-pg-close]');
      this.articles = [...this.querySelectorAll('[data-pg-article]')];
      this.baseTitle = document.title;
      this.reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

      this.tiles = [...this.querySelectorAll('[data-pg-tile]')].map((el, i) => ({
        el, i, group: el.dataset.group, project: el.dataset.project,
        x: 0, y: 0, s: 1, o: 1, z: 0, from: null, shown: true,
      }));
      this.empties = [];
      this.links = [];
      this.filter = null;
      this.pickedGroup = null;
      this.hover = null;
      this.mode = this.dataset.view === 'sphere' ? 'sphere' : 'grid';
      this.mix = this.mode === 'sphere' ? 1 : 0;
      this.yaw = 0;
      this.pitch = 0.2;
      this.spin = 0;
      this.zoom = 1;
      this.zoomTo = 1;
      this.scatter = 0;
      this.scatterTo = 0;
      this.morph = 1;
      this.gridScroll = window.scrollY;
      this.savedScroll = 0;
      this.current = null;
      this.touches = new Map();

      this.articles.forEach((a) => {
        const hero = a.querySelector('[data-pg-hero] img');
        if (hero) a.cover = { full: hero.getAttribute('src'), ratio: a.querySelector('.pg-hero').style.getPropertyValue('--ratio') };
        const more = a.querySelector('[data-pg-more]');
        if (!more.querySelector('[data-pg-more-item]')) more.hidden = true;
      });

      this.tiles.forEach((t, i) => this.watchLoad(t, i));
      this.buildMenu();
      this.bind();
      this.bar.hidden = !this.tiles.length;
      this.applyMode();
      this.layout();
      this.route(true);
    }

    disconnectedCallback() {
      this.abort.abort();
      cancelAnimationFrame(this.raf);
      clearTimeout(this.resizeTimer);
      this.endFlight();
      this.ready = false;
    }

    on(target, type, fn, opts = {}) {
      target.addEventListener(type, fn, { ...opts, signal: this.abort.signal });
    }

    bind() {
      this.on(window, 'resize', () => {
        clearTimeout(this.resizeTimer);
        this.resizeTimer = setTimeout(() => this.layout(), 120);
      });
      this.on(window, 'scroll', () => this.wake(), { passive: true });
      this.on(window, 'popstate', () => this.route());
      this.on(window, 'keydown', (e) => this.onKey(e));
      this.on(document, 'click', (e) => {
        if (!this.menu.hidden && !this.filterEl.contains(e.target)) this.setMenu(false);
      });
      this.on(document, 'shopify:block:select', (e) => {
        const t = this.tiles.find((x) => x.el.dataset.blockId === e.detail.blockId);
        if (t) this.open(this.articles[t.project], t, true);
      });

      this.on(this.toggle, 'click', () => this.setMode(this.mode === 'grid' ? 'sphere' : 'grid'));
      this.on(this.filterBtn, 'click', () => this.setMenu(this.menu.hidden));
      this.on(this.closeBtn, 'click', () => this.navigate(null));

      this.on(this.stage, 'click', (e) => this.onStageClick(e));
      this.on(this.stage, 'pointerdown', (e) => this.onDown(e));
      this.on(window, 'pointermove', (e) => this.onMove(e));
      this.on(window, 'pointerup', (e) => this.onUp(e));
      this.on(window, 'pointercancel', (e) => this.onUp(e));
      this.on(this.stage, 'pointerleave', () => this.setHover(null));
      this.on(this.stage, 'wheel', (e) => this.onWheel(e), { passive: false });
      this.on(this.stage, 'dragstart', (e) => e.preventDefault());
      this.on(this.stage, 'focusin', (e) => this.onFocus(e));
      this.on(this.detail, 'click', (e) => {
        const item = e.target.closest('[data-pg-more-item]');
        if (item && this.current) this.swapHero(this.current, item);
      });
    }

    watchLoad(t, i) {
      const img = t.el.querySelector('img');
      const done = () => {
        t.el.style.setProperty('--delay', `${((i * 7) % 12) * 0.06}s`);
        t.el.classList.add('is-loaded');
        setTimeout(() => t.el.classList.add('is-settled'), this.reduce ? 50 : 1900);
      };
      if (!img || img.complete) done();
      else {
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      }
    }

    /* --- 필터 --- */
    buildMenu() {
      const counts = new Map();
      this.tiles.forEach((t) => counts.set(t.group, (counts.get(t.group) || 0) + 1));
      this.groups = [...counts.keys()];
      if (this.groups.length < 2) return;
      this.filterEl.hidden = false;
      const add = (value, label, n) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pg-menu__item';
        b.dataset.value = value || '';
        b.innerHTML = '<span></span><span></span>';
        b.children[0].textContent = label;
        b.children[1].textContent = n;
        b.addEventListener('click', () => {
          this.setFilter(value);
          this.setMenu(false);
        });
        this.menu.appendChild(b);
      };
      add(null, 'all projects', this.tiles.length);
      counts.forEach((n, g) => add(g, g, n));
      this.syncMenu();
    }

    syncMenu() {
      this.filterBtn.textContent = this.filter ? `${this.filter} ×` : 'all projects';
      this.menu.querySelectorAll('.pg-menu__item').forEach((b) => b.classList.toggle('is-active', b.dataset.value === (this.filter || '')));
    }

    setMenu(open) {
      this.menu.hidden = !open;
      this.filterBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    setFilter(value) {
      if (value === this.filter) return;
      this.snapshot();
      this.filter = value;
      this.pickedGroup = null;
      this.syncMenu();
      if (this.mode === 'grid') {
        window.scrollTo({ top: 0, behavior: 'instant' });
        this.gridScroll = 0;
      }
      this.savedScroll = 0;
      this.morph = this.reduce ? 1 : 0;
      this.layout();
    }

    snapshot() {
      this.all().forEach((t) => (t.from = { x: t.x, y: t.y, s: t.s, o: t.o }));
    }

    all() {
      return this.tiles.concat(this.empties);
    }

    /* --- 보기 전환 --- */
    setMode(mode) {
      if (mode === this.mode) return;
      this.setHover(null);
      this.pickedGroup = null;
      if (mode === 'sphere') {
        this.savedScroll = window.scrollY;
        this.zoomTo = 1;
      }
      this.mode = mode;
      this.applyMode();
      if (mode === 'grid') {
        window.scrollTo({ top: this.savedScroll, behavior: 'instant' });
        this.gridScroll = this.savedScroll;
      }
      if (this.reduce) this.mix = mode === 'sphere' ? 1 : 0;
      this.wake();
    }

    applyMode() {
      const sphere = this.mode === 'sphere';
      this.classList.toggle('is-sphere', sphere);
      this.classList.toggle('is-locked', sphere);
      this.toggle.setAttribute('aria-label', sphere ? '그리드 보기로 전환' : '입체 보기로 전환');
      this.toggle.title = sphere ? 'grid' : 'sphere';
    }

    /* --- 배치 계산 --- */
    layout() {
      const W = (this.W = this.stage.clientWidth || window.innerWidth);
      const H = (this.H = this.stage.clientHeight || window.innerHeight);
      const small = W < 750;
      const visible = this.tiles.filter((t) => !this.filter || t.group === this.filter);
      this.tiles.forEach((t) => (t.shown = visible.includes(t)));
      this.visible = visible;

      // 그리드
      const padX = W > 1020 ? 130 : 20;
      const padTop = small ? 90 : 110;
      const padBottom = small ? 140 : 110;
      const inner = W - padX * 2;
      const cols = clamp(Math.round(inner / (small ? 110 : 150)), 3, 12);
      const gap = small ? 14 : clamp(inner / cols / 4, 20, 40);
      const tw = (inner - gap * (cols - 1)) / cols;
      const th = tw / RATIO;
      this.tw = tw;
      this.th = th;

      const rand = seeded(visible.length * 31 + cols);
      const order = this.filter ? visible.slice() : shuffle(visible.slice(), rand);
      const n = order.length;
      const useEmpty = this.dataset.empty === 'true' && n > 0;
      const fitRows = Math.max(1, Math.floor((H - padTop - padBottom + gap) / (th + gap)));
      let rows = Math.ceil(n / cols);
      if (useEmpty) rows = Math.max(fitRows, Math.ceil((n * (this.filter ? 1 : 1.2)) / cols));
      const total = rows * cols;
      const slots = shuffle([...Array(total).keys()], rand);
      const filled = new Map();
      let chosen = useEmpty ? slots.slice(0, n).sort((a, b) => a - b) : [...Array(n).keys()];
      if (this.filter && useEmpty) {
        // 필터를 걸면 사진이 흩어지지 않게 가운데에 모은다
        const top = Math.floor((rows - Math.ceil(n / cols)) / 2);
        chosen = order.map((_, k) => {
          const r = Math.floor(k / cols);
          const inRow = Math.min(cols, n - r * cols);
          return (top + r) * cols + Math.floor((cols - inRow) / 2) + (k % cols);
        });
      }
      chosen.forEach((slot, k) => filled.set(slot, order[k]));

      const gridH = rows * th + Math.max(0, rows - 1) * gap;
      const offsetY = padTop + Math.max(0, (H - padTop - padBottom - gridH) / 2);
      const place = (t, slot) => {
        const c = slot % cols;
        const r = Math.floor(slot / cols);
        t.gx = padX + c * (tw + gap) + tw / 2;
        t.gy = offsetY + r * (th + gap) + th / 2;
        t.delay = rows > 1 ? r / (rows - 1) : 0;
      };
      filled.forEach((t, slot) => place(t, slot));

      const emptySlots = useEmpty ? [...Array(total).keys()].filter((s) => !filled.has(s)) : [];
      while (this.empties.length < emptySlots.length) {
        const el = document.createElement('div');
        el.className = 'pg-tile pg-tile--empty';
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = '<span class="pg-frame"></span>';
        this.layer.prepend(el);
        this.empties.push({ el, empty: true, x: 0, y: 0, s: 1, o: 0, z: 0, from: { x: 0, y: 0, s: 1, o: 0, fresh: true } });
      }
      this.empties.forEach((t, k) => {
        t.shown = k < emptySlots.length;
        if (t.shown) place(t, emptySlots[k]);
      });

      this.maxScroll = Math.max(0, offsetY + gridH + padBottom - H);
      this.spacer.style.height = this.maxScroll > 0 ? `${H + this.maxScroll}px` : '0px';

      this.layoutSphere(visible, small);
      this.all().forEach((t) => {
        t.el.style.width = `${tw}px`;
        t.el.style.height = `${th}px`;
      });
      this.render();
      this.wake();
    }

    layoutSphere(visible, small) {
      const { W, H } = this;
      const n = visible.length;
      const wide = W >= H;
      const R = wide ? Math.min((W * 0.38) / 1.6, H * 0.34) : Math.min(W * 0.4, (H * 0.32) / 1.15);
      const fill = clamp(Math.sqrt(n / 40), 0.7, 1);
      this.R = R * fill;
      this.sx = wide ? 1.6 : 1;
      this.sy = wide ? 1 : clamp((H * 0.27) / R, 1.15, 1.6);
      this.cam = R * 4.5;
      const tileH = clamp((R * 2) / Math.sqrt(Math.max(n, 6)), 48, small ? 100 : 150);
      this.sphereScale = tileH / this.th;

      // 같은 분류끼리 구 위에서 가까이 모이도록 자리를 나눈다
      const sorted = visible.slice().sort((a, b) => this.groups.indexOf(a.group) - this.groups.indexOf(b.group) || a.i - b.i);
      const golden = Math.PI * (3 - Math.sqrt(5));
      const sphere = (count) =>
        Array.from({ length: count }, (_, k) => {
          if (count === 1) return [0, 0, 0];
          const y = (1 - ((k + 0.5) / count) * 2) * 0.95;
          const r = Math.sqrt(Math.max(0, 1 - y * y));
          return [Math.cos(k * golden) * r, y, Math.sin(k * golden) * r];
        });
      const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const free = sphere(n);
      const names = [...new Set(sorted.map((t) => t.group))];
      const centers = sphere(names.length);
      let prev = null;
      sorted.forEach((t) => {
        const c = centers[names.indexOf(t.group)];
        const target = prev && prev.group === t.group ? c.map((v, d) => (v + prev.p[d]) / 2) : c;
        let best = 0;
        free.forEach((p, k) => {
          if (dist(p, target) < dist(free[best], target)) best = k;
        });
        t.p = free.splice(best, 1)[0];
        prev = t;
      });

      this.linksEl.replaceChildren();
      this.labelsEl.querySelectorAll('.pg-label').forEach((l) => l.remove());
      this.links = [];
      const seen = new Set();
      sorted.forEach((t, k) => {
        const next = sorted[k + 1];
        if (!next || next.group !== t.group) return;
        if (seen.has(t.group) && dist(t.p, next.p) > 1.2) return;
        const line = document.createElementNS(SVG, 'line');
        this.linksEl.appendChild(line);
        const link = { a: t, b: next, line, group: t.group, label: null };
        if (!seen.has(t.group)) {
          seen.add(t.group);
          const label = document.createElement('button');
          label.type = 'button';
          label.className = 'pg-label';
          label.tabIndex = -1;
          label.textContent = t.group;
          label.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this.dragged) return;
            this.pickedGroup = this.pickedGroup === t.group ? null : t.group;
            this.wake();
          });
          this.labelsEl.appendChild(label);
          link.label = label;
        }
        this.links.push(link);
      });
    }

    /* --- 그리기 --- */
    wake() {
      if (this.raf || !this.ready) return;
      this.last = performance.now();
      this.raf = requestAnimationFrame((now) => this.tick(now));
    }

    tick(now) {
      this.raf = 0;
      const dt = clamp((now - this.last) / 1000, 0, 0.05);
      this.last = now;
      let busy = false;
      const step = (v, to, dur) => {
        if (this.reduce) return to;
        const d = dt / dur;
        return v < to ? Math.min(to, v + d) : Math.max(to, v - d);
      };

      const mixTo = this.mode === 'sphere' ? 1 : 0;
      if (this.mix !== mixTo) {
        this.mix = step(this.mix, mixTo, 1.5);
        busy = true;
      }
      if (this.morph < 1) {
        this.morph = step(this.morph, 1, 0.9);
        busy = true;
      }
      if (this.scatter !== this.scatterTo) {
        this.scatter = step(this.scatter, this.scatterTo, 0.9);
        busy = true;
      }

      if (this.mode === 'grid' && !this.current) {
        const target = window.scrollY;
        const k = this.reduce || !this.fine ? 1 : 1 - Math.exp(-12 * dt);
        this.gridScroll = Math.abs(target - this.gridScroll) < 0.5 ? target : lerp(this.gridScroll, target, k);
        if (this.gridScroll !== target) busy = true;
      }

      if (this.mix > 0 && !this.current) {
        this.zoom = lerp(this.zoom, this.zoomTo, 1 - Math.exp(-8 * dt));
        if (Math.abs(this.zoom - this.zoomTo) > 0.002) busy = true;
        if (!this.drag) {
          const idle = this.reduce || this.hover || this.pickedGroup || this.zoomTo > 1.05 ? 0 : 0.08;
          this.yaw += dt * (idle + this.spin);
          this.spin *= Math.exp(-2.5 * dt);
          if (idle || Math.abs(this.spin) > 0.005) busy = true;
        }
      }

      this.render();
      if (busy) this.raf = requestAnimationFrame((t) => this.tick(t));
    }

    render() {
      const { W, H, R } = this;
      const cy = Math.cos(this.yaw), syaw = Math.sin(this.yaw);
      const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
      const cam = this.cam / (1 + (this.zoom - 1) * 0.6);
      const m = easeOut(this.morph);
      const sc = easeInOut(this.scatter);
      const far = Math.hypot(W, H) * 0.6;
      const origin = this.origin || { x: W / 2, y: H / 2 };

      for (const t of this.all()) {
        let x = t.gx ?? t.x;
        let y = t.gy !== undefined ? t.gy - this.gridScroll : t.y;
        let s = 1;
        let o = t.shown ? 1 : 0;
        let z = 0;
        const k = easeInOut(clamp((this.mix - (t.delay || 0) * 0.3) / 0.7, 0, 1));

        if (t.empty) {
          o *= Math.max(0, 1 - k * 3);
        } else if (k > 0 && t.p && t.shown) {
          const [px, py, pz] = t.p;
          const rx = px * cy + pz * syaw;
          const rz0 = -px * syaw + pz * cy;
          const ry = py * cp - rz0 * sp;
          const rz = py * sp + rz0 * cp;
          const persp = this.cam / (cam - rz * R);
          x = lerp(x, W / 2 + rx * R * this.sx * persp, k);
          y = lerp(y, H / 2 + ry * R * this.sy * persp, k);
          s = lerp(1, this.sphereScale * persp * Math.pow(this.zoom, -0.3), k);
          z = rz;
          const dim = this.pickedGroup && t.group !== this.pickedGroup ? 0.12 : lerp(0.55, 1, (rz + 1) / 2);
          o *= lerp(1, dim, k);
        }

        if (t.from && this.morph < 1) {
          const f = t.from.fresh ? { x, y, s, o: 0 } : t.from;
          x = lerp(f.x, x, m);
          y = lerp(f.y, y, m);
          s = lerp(f.s, s, m);
          o = lerp(f.o, o, m);
        } else if (this.morph >= 1) {
          t.from = null;
        }
        t.x = x; t.y = y; t.s = s; t.o = o; t.z = z;

        let dx = x, dy = y, dop = o;
        if (sc > 0) {
          if (t === this.source) dop = 0;
          else {
            const vx = x - origin.x, vy = y - origin.y;
            const d = Math.hypot(vx, vy) || 1;
            dx += (vx / d) * far * sc;
            dy += (vy / d) * far * sc;
            dop *= Math.max(0, 1 - sc * 1.4);
          }
        }

        const half = (this.th * s) / 2;
        const off = dop < 0.01 || dy + half < -20 || dy - half > H + 20;
        const st = t.el.style;
        st.transform = `translate3d(${(dx - this.tw / 2).toFixed(1)}px, ${(dy - this.th / 2).toFixed(1)}px, 0) scale(${s.toFixed(3)})`;
        st.opacity = dop.toFixed(3);
        // 화면 밖 사진도 키보드로 이동할 수 있게 숨기지 않는다
        const reachable = !t.empty && t.shown && dop > 0.01 && this.mix === 0;
        st.visibility = off && !reachable ? 'hidden' : 'visible';
        st.zIndex = t === this.hover ? 450 : Math.round((z + 1) * 200);
        st.pointerEvents = !t.shown || (this.pickedGroup && t.group !== this.pickedGroup) ? 'none' : '';
      }

      const linkO = clamp((this.mix - 0.8) / 0.2, 0, 1) * m * (1 - sc);
      this.linksEl.style.opacity = linkO.toFixed(2);
      this.linksEl.style.visibility = linkO > 0 ? 'visible' : 'hidden';
      for (const l of this.links) {
        if (linkO > 0) {
          l.line.setAttribute('x1', l.a.x.toFixed(1));
          l.line.setAttribute('y1', l.a.y.toFixed(1));
          l.line.setAttribute('x2', l.b.x.toFixed(1));
          l.line.setAttribute('y2', l.b.y.toFixed(1));
          const depth = ((l.a.z + l.b.z) / 2 + 1) / 2;
          l.line.style.opacity = this.pickedGroup ? (this.pickedGroup === l.group ? 0.5 : 0.04) : lerp(0.06, 0.28, depth);
        }
        if (l.label) {
          const front = (l.a.z + l.b.z) / 2 > -0.2 || this.links.length < 8;
          const show = linkO > 0.9 && (this.pickedGroup ? this.pickedGroup === l.group : front);
          l.label.classList.toggle('is-shown', show);
          l.label.classList.toggle('is-active', this.pickedGroup === l.group);
          if (linkO > 0) l.label.style.transform = `translate(${((l.a.x + l.b.x) / 2).toFixed(1)}px, ${((l.a.y + l.b.y) / 2).toFixed(1)}px) translate(-50%, -50%)`;
        }
      }
      this.classList.toggle('is-scrolled', this.mode === 'grid' && this.gridScroll > 4);
    }

    /* --- 입력 --- */
    tileOf(target) {
      const el = target && target.closest && target.closest('[data-pg-tile]');
      return el ? this.tiles.find((t) => t.el === el) : null;
    }

    setHover(t) {
      if (t === this.hover) return;
      if (this.hover) this.hover.el.classList.remove('is-hover');
      this.hover = t;
      if (t) {
        t.el.classList.add('is-hover');
        this.tipMeta.textContent = t.el.dataset.title;
      }
      this.tip.classList.toggle('is-shown', !!t);
      this.wake();
    }

    pinchGap() {
      const [a, b] = [...this.touches.values()];
      return Math.hypot(a.x - b.x, a.y - b.y) || 1;
    }

    onDown(e) {
      if (this.mode !== 'sphere' || this.current || e.button !== 0) {
        this.dragged = false;
        return;
      }
      if (e.pointerType === 'touch') {
        this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.touches.size >= 2) {
          // 두 손가락으로 벌리고 오므려 확대·축소
          this.pinch = { gap: this.pinchGap(), zoom: this.zoomTo };
          this.drag = null;
          this.dragged = true;
          this.spin = 0;
          return;
        }
      }
      this.dragged = false;
      this.drag = { x: e.clientX, y: e.clientY, dist: 0 };
      this.spin = 0;
    }

    onMove(e) {
      if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch) {
        if (this.touches.size >= 2) {
          this.zoomTo = clamp((this.pinch.zoom * this.pinchGap()) / this.pinch.gap, 1, 2.6);
          this.wake();
        }
        return;
      }
      if (this.drag) {
        const dx = e.clientX - this.drag.x;
        const dy = e.clientY - this.drag.y;
        this.drag.x = e.clientX;
        this.drag.y = e.clientY;
        this.drag.dist += Math.abs(dx) + Math.abs(dy);
        if (this.drag.dist > 6 && !this.dragged) {
          this.dragged = true;
          this.setHover(null);
          this.classList.add('is-dragging');
        }
        if (this.dragged) {
          const k = 3 / Math.max(320, Math.min(this.W, this.H)) / this.zoom;
          this.yaw += dx * k;
          this.pitch = clamp(this.pitch - dy * k, -1.1, 1.1);
          this.spin = clamp(dx * k * 30, -4, 4);
          this.render();
        }
        return;
      }
      if (e.pointerType !== 'mouse' || !this.fine || this.current) return;
      const t = this.stage.contains(e.target) ? this.tileOf(e.target) : null;
      this.setHover(t);
      if (t) {
        const flip = e.clientX > this.W - 200;
        this.tip.style.transform = `translate(${e.clientX + (flip ? -16 : 16)}px, ${e.clientY + 14}px)${flip ? ' translateX(-100%)' : ''}`;
      }
    }

    onUp(e) {
      this.touches.delete(e.pointerId);
      if (this.pinch) {
        if (!this.touches.size) {
          this.pinch = null;
          this.classList.remove('is-dragging');
          this.wake();
        }
        return;
      }
      if (!this.drag) return;
      this.drag = null;
      this.classList.remove('is-dragging');
      if (this.reduce) this.spin = 0;
      this.wake();
    }

    onWheel(e) {
      if (this.mode !== 'sphere' || this.current) return;
      e.preventDefault();
      this.zoomTo = clamp(this.zoomTo * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), 1, 2.6);
      if (!e.ctrlKey) this.yaw += (e.deltaX * 0.0025) / this.zoom;
      this.wake();
    }

    onFocus(e) {
      const t = this.tileOf(e.target);
      if (!t || this.mode !== 'grid' || !t.el.matches(':focus-visible')) return;
      if (t.y < 100 || t.y > this.H - 100) window.scrollTo({ top: clamp(t.gy - this.H / 2, 0, this.maxScroll), behavior: 'instant' });
    }

    onStageClick(e) {
      if (this.dragged && e.detail !== 0) {
        e.preventDefault();
        this.dragged = false;
        return;
      }
      const t = this.tileOf(e.target);
      if (!t) {
        if (this.pickedGroup) {
          this.pickedGroup = null;
          this.wake();
        }
        return;
      }
      if (!t.el.dataset.pgLink || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      this.pending = t;
      this.byKey = e.detail === 0;
      this.navigate(t.el.dataset.pgLink);
    }

    onKey(e) {
      if (e.key === 'Escape') {
        if (this.current) this.navigate(null);
        else if (!this.menu.hidden) this.setMenu(false);
        else if (this.pickedGroup) {
          this.pickedGroup = null;
          this.wake();
        }
        return;
      }
      if (this.current && e.key === 'Tab') {
        const items = [this.closeBtn, ...this.current.querySelectorAll('a[href], button')];
        const i = items.indexOf(document.activeElement);
        const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length;
        e.preventDefault();
        items[next].focus();
      }
    }

    /* --- 상세 --- */
    navigate(slug) {
      const url = new URL(window.location.href);
      if (slug) {
        url.searchParams.set('project', slug);
        window.history.pushState({ pg: true }, '', url);
      } else {
        // 닫은 뒤 뒤로 가기를 눌러도 같은 상세가 다시 열리지 않게 한다
        if (window.history.state && window.history.state.pg) {
          if (this.leaving) return;
          this.leaving = true;
          window.history.back();
          return;
        }
        url.searchParams.delete('project');
        window.history.replaceState({}, '', url);
      }
      this.route();
    }

    route(instant) {
      this.leaving = false;
      const slug = new URLSearchParams(window.location.search).get('project');
      const article = this.articles.find((a) => a.dataset.pgArticle === slug);
      const pending = this.pending;
      this.pending = null;
      if (article) {
        const t = pending || this.tiles.find((x) => x.project === article.dataset.index && x.shown) || null;
        this.open(article, t, instant || !!this.current);
      } else if (this.current) {
        this.close();
      }
    }

    setHero(article, full, ratio, fallback) {
      const img = article.querySelector('[data-pg-hero] img');
      if (!img || !full) return;
      article.querySelector('.pg-hero').style.setProperty('--ratio', ratio);
      article.heroFull = full;
      img.loading = 'eager';
      img.removeAttribute('srcset');
      if (fallback) {
        img.src = fallback;
        const hi = new Image();
        hi.onload = () => {
          if (article.heroFull === full) img.src = full;
        };
        hi.src = full;
      } else {
        img.src = full;
      }
    }

    // 누른 사진을 대표 사진으로 올리고, 원래 대표 사진은 그 자리로 내린다
    swapHero(article, item, animate = true) {
      const img = item.querySelector('img');
      const hero = article.querySelector('[data-pg-hero] img');
      const prev = { full: article.heroFull, ratio: article.querySelector('.pg-hero').style.getPropertyValue('--ratio'), src: hero.src };
      const next = { full: item.dataset.full, ratio: item.dataset.ratio, src: img.currentSrc || img.src };
      item.dataset.full = prev.full;
      item.dataset.ratio = prev.ratio;
      img.removeAttribute('srcset');
      img.src = prev.full;
      this.setHero(article, next.full, next.ratio, next.src);
      if (animate && !this.reduce) {
        hero.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 450, easing: 'ease' });
        if (this.W < 750) this.detail.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }

    resetHero(article) {
      if (!article.cover) return;
      const items = [...article.querySelectorAll('[data-pg-more-item]')];
      items.forEach((it) => {
        if (!it.dataset.home) {
          it.dataset.home = it.dataset.full;
          it.dataset.homeRatio = it.dataset.ratio;
        }
      });
      items.forEach((it) => {
        if (it.dataset.full === it.dataset.home) return;
        it.dataset.full = it.dataset.home;
        it.dataset.ratio = it.dataset.homeRatio;
        const img = it.querySelector('img');
        img.removeAttribute('srcset');
        img.src = it.dataset.home;
      });
      this.setHero(article, article.cover.full, article.cover.ratio);
    }

    open(article, tile, instant) {
      if (!article) return;
      this.endFlight();
      this.setHover(null);
      this.setMenu(false);
      this.current = article;
      this.source = tile;
      this.articles.forEach((a) => (a.hidden = a !== article));
      document.title = `moseori | ${article.dataset.title}`;

      this.resetHero(article);
      if (tile && tile.el.dataset.full && article.cover) {
        const thumb = tile.el.querySelector('img');
        const src = thumb.currentSrc || thumb.src;
        const item = [...article.querySelectorAll('[data-pg-more-item]')].find((it) => it.dataset.full === tile.el.dataset.full);
        if (item) this.swapHero(article, item, false);
        else if (tile.el.dataset.full === article.cover.full) this.setHero(article, article.cover.full, article.cover.ratio, src);
      }

      this.origin = tile ? { x: tile.x, y: tile.y } : null;
      this.classList.add('is-open');
      this.detail.hidden = false;
      this.detail.scrollTop = 0;
      this.stage.inert = true;
      this.bar.inert = true;
      this.closeBtn.focus({ preventScroll: true });
      this.scatterTo = 1;

      if (instant || this.reduce || !tile) {
        this.scatter = 1;
        this.render();
        return;
      }
      this.detail.classList.add('is-moving');
      void this.detail.offsetWidth;
      this.detail.classList.remove('is-moving');
      this.fly(tile, article, true);
      this.wake();
    }

    close() {
      const article = this.current;
      const tile = this.source;
      this.endFlight();
      this.current = null;
      document.title = this.baseTitle;
      this.stage.inert = false;
      this.bar.inert = false;
      this.classList.remove('is-open');
      this.scatterTo = 0;

      const finish = () => {
        this.detail.hidden = true;
        this.detail.classList.remove('is-moving');
        article.hidden = true;
        this.source = null;
        this.render();
        if (tile && this.byKey) tile.el.focus({ preventScroll: true });
      };
      if (this.reduce || !tile || !tile.shown) {
        this.scatter = 0;
        finish();
        this.wake();
        return;
      }
      this.detail.classList.add('is-moving');
      this.fly(tile, article, false, finish);
      this.wake();
    }

    fly(tile, article, opening, done) {
      const hero = article.querySelector('[data-pg-hero]');
      const to = hero.getBoundingClientRect();
      const w = this.tw * tile.s, h = this.th * tile.s;
      const from = { left: tile.x - w / 2, top: tile.y - h / 2, width: w, height: h };
      const bandFrom = getComputedStyle(tile.el).getPropertyValue('--pg-band').trim();
      const bandTo = getComputedStyle(hero).getPropertyValue('--pg-band').trim();
      const frame = (r, band) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, '--pg-band': band });

      const el = document.createElement('div');
      el.className = 'pg-frame pg-fly';
      const media = hero.querySelector('img, svg').cloneNode(true);
      if (media.tagName === 'IMG') {
        media.removeAttribute('srcset');
        media.loading = 'eager';
        media.src = hero.querySelector('img').currentSrc || hero.querySelector('img').src;
      }
      el.appendChild(media);
      this.appendChild(el);
      hero.classList.add('is-flying');

      const frames = [frame(from, bandFrom), frame(to, bandTo)];
      const anim = el.animate(opening ? frames : frames.reverse(), { duration: opening ? 950 : 800, easing: EASE, fill: 'both' });
      this.flight = { el, hero, anim, done };
      anim.onfinish = () => this.endFlight();
    }

    endFlight() {
      const f = this.flight;
      if (!f) return;
      this.flight = null;
      f.anim.onfinish = null;
      f.anim.cancel();
      f.el.remove();
      f.hero.classList.remove('is-flying');
      if (f.done) f.done();
    }
  }

  customElements.define('project-gallery', ProjectGallery);
})();
