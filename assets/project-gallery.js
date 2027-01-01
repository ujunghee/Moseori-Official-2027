(function () {
  if (customElements.get('project-gallery')) return;

  const SVG = 'http://www.w3.org/2000/svg';
  const RATIO = 0.7; // 목록 프레임 가로/세로
  const EASE = 'cubic-bezier(0.65, 0, 0.2, 1)';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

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
      this.menu = q('[data-pg-menu]');
      this.menuBtn = q('[data-pg-menu-btn]');
      this.tip = q('[data-pg-tip]');
      this.tipMeta = q('[data-pg-tip-meta]');
      this.detail = q('[data-pg-detail]');
      this.closeBtn = q('[data-pg-close]');
      this.progress = q('[data-pg-progress]');
      this.articles = [...this.querySelectorAll('[data-pg-article]')];
      this.baseTitle = document.title;
      this.reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const fineQuery = window.matchMedia('(hover: hover) and (pointer: fine)');
      this.fine = fineQuery.matches;
      // 모바일 화면 모드로 연 뒤 PC 화면으로 바꿔도 호버가 동작하게 한다
      this.on(fineQuery, 'change', (e) => {
        this.fine = e.matches;
        if (!this.fine) {
          this.setLit(null);
          this.setHover(null);
        }
      });
      this.mobile = window.matchMedia('screen and (max-width: 749px)');

      this.tiles = [...this.querySelectorAll('[data-pg-tile]')].map((el, i) => ({
        el, i, group: el.dataset.group, project: el.dataset.project,
        x: 0, y: 0, s: 1, o: 1, z: 0, dim: 0, lit: 0, from: null, shown: true,
      }));
      // 그리드 목록은 프로젝트별로 묶지 않고, 페이지를 열 때마다 사진을 섞어 보여 준다
      this.gridOrder = this.shuffle(this.tiles.slice());
      this.links = [];
      this.litProject = null;
      this.pickedGroup = null;
      this.hover = null;
      this.mode = this.dataset.view === 'sphere' ? 'sphere' : 'grid';
      this.mix = this.mode === 'sphere' ? 1 : 0;
      this.yaw = 0;
      this.pitch = 0.2;
      this.spin = 0;
      this.zoom = 1;
      this.zoomTo = 1;
      this.panX = 0;
      this.panTo = 0;
      this.gridScroll = window.scrollY;
      this.savedScroll = 0;
      this.current = null;
      this.closing = false;
      this.touches = new Map();

      this.articles.forEach((a) => {
        a.track = a.querySelector('[data-pg-track]');
        a.slides = [...a.querySelectorAll('[data-pg-slide]')];
        a.text = a.querySelector('[data-pg-text]');
      });

      this.gridOrder.forEach((t, i) => this.watchLoad(t, i));
      this.buildMenu();
      this.bind();
      this.bar.hidden = !this.tiles.length;
      this.applyMode();
      this.layout();
      this.route(true);
    }

    disconnectedCallback() {
      this.abort.abort();
      this.menuWatch.disconnect();
      cancelAnimationFrame(this.raf);
      cancelAnimationFrame(this.scrollRaf);
      clearTimeout(this.resizeTimer);
      clearTimeout(this.litTimer);
      clearTimeout(this.flightTimer);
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
      // 목록 너비가 나중에 바뀌어도 사진과 겹치지 않게 다시 배치한다
      this.menuWatch = new ResizeObserver(() => {
        if (this.sideMenu && this.menu.offsetLeft !== this.W) this.layout();
      });
      this.on(this.menuBtn, 'click', () => this.setMenu(!this.menuOpen));
      this.on(document, 'click', (e) => {
        if (!this.menuOpen || this.menu.contains(e.target) || this.menuBtn.contains(e.target)) return;
        this.setMenu(false);
        // 바깥을 눌러 닫을 때 뒤에 있는 사진이 열리지 않게 한다
        if (this.stage.contains(e.target)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, { capture: true });
      this.menuWatch.observe(this.menu);
      this.on(window, 'scroll', () => this.wake(), { passive: true });
      this.on(window, 'popstate', () => this.route());
      this.on(window, 'keydown', (e) => this.onKey(e));
      this.on(document, 'shopify:block:select', (e) => {
        const t = this.tiles.find((x) => x.el.dataset.blockId === e.detail.blockId);
        if (t) this.open(this.articles[t.project], t, true);
      });

      this.on(this.toggle, 'click', () => this.setMode(this.mode === 'grid' ? 'sphere' : 'grid'));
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
      this.on(this.detail, 'wheel', (e) => this.onPanWheel(e), { passive: false });
      this.on(this.detail, 'scroll', () => this.onPan(), true);
      this.on(this.detail, 'pointerdown', (e) => this.onPanDown(e));
      this.on(window, 'pointermove', (e) => this.onPanMove(e));
      this.on(window, 'pointerup', () => this.onPanUp());
      this.on(window, 'pointercancel', () => this.onPanUp());
      this.on(this.detail, 'dragstart', (e) => e.preventDefault());
    }

    shuffle(list) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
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

    /* --- 오른쪽 목록: 올리면 해당 사진이 컬러로, 누르면 상세로 --- */
    buildMenu() {
      this.groups = [...new Set(this.tiles.map((t) => t.group))];
      if (!this.tiles.length) return;
      this.menu.hidden = false;
      this.articles.forEach((article) => {
        const own = this.tiles.filter((t) => t.project === article.dataset.index);
        if (!own.length) return;
        const a = document.createElement('a');
        a.className = 'pg-menu__item';
        a.href = own[0].el.getAttribute('href');
        a.textContent = article.dataset.title;
        a.addEventListener('pointerenter', (e) => {
          if (e.pointerType === 'mouse' && this.fine) this.setLit(article.dataset.index);
        });
        a.addEventListener('pointerleave', () => {
          // 항목 사이 틈을 지날 때 사진이 깜빡이지 않게 잠깐 기다린다
          clearTimeout(this.litTimer);
          this.litTimer = setTimeout(() => this.setLit(null), 120);
        });
        a.addEventListener('focus', () => {
          if (a.matches(':focus-visible')) this.setLit(article.dataset.index);
        });
        a.addEventListener('blur', () => this.setLit(null));
        a.addEventListener('click', (e) => {
          if (!own[0].el.dataset.pgLink || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          // 표지가 화면 밖에 있으면 지금 보이는 사진에서 확대를 시작한다
          const inView = own.filter((t) => t.y > 0 && t.y < this.H && t.x > 0 && t.x < this.W);
          this.pending = this.mode === 'sphere' ? inView.sort((p, q) => q.z - p.z)[0] || own[0] : inView[0] || own[0];
          this.byKey = e.detail === 0;
          this.returnTo = this.sideMenu ? a : this.menuBtn;
          this.navigate(own[0].el.dataset.pgLink);
        });
        this.menu.appendChild(a);
      });
    }

    // 모바일에서는 목록을 하단 버튼으로 여닫는다
    setMenu(open) {
      this.menuOpen = !!open && !this.sideMenu;
      this.classList.toggle('is-menu-open', this.menuOpen);
      this.menuBtn.setAttribute('aria-expanded', this.menuOpen ? 'true' : 'false');
    }

    setLit(project) {
      clearTimeout(this.litTimer);
      if (project === this.litProject) return;
      this.litProject = project;
      this.tiles.forEach((t) => t.el.classList.toggle('is-lit', t.project === project));
      this.wake();
    }

    all() {
      return this.tiles;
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
      this.toggle.textContent = sphere ? 'list' : 'map';
    }

    /* --- 배치 계산 --- */
    layout() {
      const fullW = (this.fullW = window.innerWidth);
      const H = (this.H = this.stage.clientHeight || window.innerHeight);
      const small = fullW < 750;
      const visible = this.tiles;
      this.visible = visible;

      // 오른쪽은 텍스트 목록 자리로 비워 두고 사진은 그 왼쪽에만 놓는다
      const padX = fullW > 1020 ? 130 : small ? 20 : 24;
      const padTop = small ? 90 : fullW > 1020 ? 110 : 90;
      const padBottom = small ? 140 : 110;
      this.sideMenu = !this.menu.hidden && !small;
      if (this.sideMenu) this.setMenu(false);
      let W = fullW;
      let padR = padX;
      if (this.sideMenu) {
        this.menu.style.top = `${padTop}px`;
        W = Math.round(this.menu.offsetLeft);
        padR = fullW > 1020 ? 56 : 32;
      } else {
        this.menu.style.top = '';
      }
      this.W = W;
      this.stage.style.right = this.sideMenu ? 'auto' : '0';
      this.stage.style.width = this.sideMenu ? `${W}px` : '';
      this.cx = this.sideMenu ? (padX + W - padR) / 2 : W / 2;

      // 그리드: 빈칸 없이 앞에서부터 채운다
      const inner = W - padX - padR;
      const cols = fullW > 1020 ? 8 : clamp(Math.round(inner / (small ? 110 : 150)), small ? 2 : 3, 8);
      const gap = small ? 10 : clamp(inner / cols / 8, 12, 24);
      const tw = (inner - gap * (cols - 1)) / cols;
      const th = tw / RATIO;
      this.tw = tw;
      this.th = th;

      const order = this.gridOrder && this.gridOrder.length === visible.length ? this.gridOrder : visible;
      const n = order.length;
      const rows = Math.ceil(n / cols);

      const gridH = rows * th + Math.max(0, rows - 1) * gap;
      const offsetY = padTop;
      const place = (t, slot) => {
        const c = slot % cols;
        const r = Math.floor(slot / cols);
        t.gx = padX + c * (tw + gap) + tw / 2;
        t.gy = offsetY + r * (th + gap) + th / 2;
        t.delay = rows > 1 ? r / (rows - 1) : 0;
      };
      order.forEach((t, slot) => place(t, slot));

      this.maxScroll = Math.max(0, offsetY + gridH + padBottom - H);
      this.spacer.style.height = this.maxScroll > 0 ? `${H + this.maxScroll}px` : '0px';

      this.layoutSphere(visible, small);
      this.all().forEach((t) => {
        t.el.style.width = `${tw}px`;
        t.el.style.height = `${th}px`;
      });
      this.render();
      this.syncProgress();
      this.wake();
    }

    layoutSphere(visible, small) {
      const { H } = this;
      const W = (this.W - this.cx) * 2;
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
      if (this.current && this.panning) {
        const track = this.current.track;
        const k = this.reduce ? 1 : 1 - Math.exp(-9 * dt);
        this.panX = Math.abs(this.panTo - this.panX) < 0.5 ? this.panTo : lerp(this.panX, this.panTo, k);
        track.scrollLeft = this.panX;
        if (this.panX === this.panTo) this.panning = false;
        else busy = true;
      }

      // 목록에 올린 항목만 선명하게, 나머지는 흐리고 작게
      const ease = this.reduce ? 1 : 1 - Math.exp(-10 * dt);
      for (const t of this.all()) {
        const litTo = t.project === this.litProject ? 1 : 0;
        const dimTo = this.litProject !== null && !litTo ? 1 : 0;
        if (t.lit === litTo && t.dim === dimTo) continue;
        t.lit = Math.abs(litTo - t.lit) < 0.005 ? litTo : lerp(t.lit, litTo, ease);
        t.dim = Math.abs(dimTo - t.dim) < 0.005 ? dimTo : lerp(t.dim, dimTo, ease);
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
          const idle = this.reduce || this.hover || this.litProject || this.pickedGroup || this.zoomTo > 1.05 ? 0 : 0.08;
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

      for (const t of this.all()) {
        let x = t.gx ?? t.x;
        let y = t.gy !== undefined ? t.gy - this.gridScroll : t.y;
        let s = 1;
        let o = t.shown ? 1 : 0;
        let z = 0;
        const k = easeInOut(clamp((this.mix - (t.delay || 0) * 0.3) / 0.7, 0, 1));

        if (k > 0 && t.p && t.shown) {
          const [px, py, pz] = t.p;
          const rx = px * cy + pz * syaw;
          const rz0 = -px * syaw + pz * cy;
          const ry = py * cp - rz0 * sp;
          const rz = py * sp + rz0 * cp;
          const persp = this.cam / (cam - rz * R);
          x = lerp(x, this.cx + rx * R * this.sx * persp, k);
          y = lerp(y, H / 2 + ry * R * this.sy * persp, k);
          s = lerp(1, this.sphereScale * persp * Math.pow(this.zoom, -0.3), k);
          z = rz;
          const dim = this.pickedGroup && t.group !== this.pickedGroup ? 0.12 : lerp(0.55, 1, (rz + 1) / 2);
          o *= lerp(1, lerp(dim, 1, Math.max(t.lit, t.dim)), k);
        }
        if (t.dim > 0) {
          s *= lerp(1, 0.9, t.dim);
          o *= lerp(1, 0.3, t.dim);
        }

        t.x = x; t.y = y; t.s = s; t.o = o; t.z = z;

        // 상세가 열려 있는 동안 나머지 사진은 블러 뒤에 그대로 둔다
        const dop = t === this.source ? 0 : o;

        const half = (this.th * s) / 2;
        const off = dop < 0.01 || y + half < -20 || y - half > H + 20;
        const st = t.el.style;
        st.transform = `translate3d(${(x - this.tw / 2).toFixed(1)}px, ${(y - this.th / 2).toFixed(1)}px, 0) scale(${s.toFixed(3)})`;
        st.opacity = dop.toFixed(3);
        // 화면 밖 사진도 키보드로 이동할 수 있게 숨기지 않는다
        const reachable = t.shown && dop > 0.01 && this.mix === 0;
        st.visibility = off && !reachable ? 'hidden' : 'visible';
        st.zIndex = t === this.hover ? 450 : Math.round((z + 1) * 200);
        st.pointerEvents = !t.shown || (this.pickedGroup && t.group !== this.pickedGroup) ? 'none' : '';
      }

      const linkO = clamp((this.mix - 0.8) / 0.2, 0, 1);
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
        const flip = e.clientX > this.fullW - 200;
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
      this.returnTo = t.el;
      this.navigate(t.el.dataset.pgLink);
    }

    onKey(e) {
      if (this.closing) return;
      if (e.key === 'Escape') {
        if (this.current) this.navigate(null);
        else if (this.menuOpen) this.setMenu(false);
        else if (this.pickedGroup) {
          this.pickedGroup = null;
          this.wake();
        }
        return;
      }
      if (this.current && this.mobile.matches) {
        const dir = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (dir) {
          e.preventDefault();
          this.current.track.scrollBy({ top: dir * this.H * 0.4, behavior: this.reduce ? 'instant' : 'smooth' });
          return;
        }
      } else if (this.current) {
        const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (dir) {
          e.preventDefault();
          this.panBy(dir * this.fullW * 0.4);
          return;
        }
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
        url.searchParams.set('archive', slug);
        window.history.pushState({ pg: true }, '', url);
      } else {
        // 닫은 뒤 뒤로 가기를 눌러도 같은 상세가 다시 열리지 않게 한다
        if (window.history.state && window.history.state.pg) {
          if (this.leaving) return;
          this.leaving = true;
          window.history.back();
          return;
        }
        url.searchParams.delete('archive');
        url.searchParams.delete('project');
        window.history.replaceState({}, '', url);
      }
      this.route();
    }

    route(instant) {
      this.leaving = false;
      const params = new URLSearchParams(window.location.search);
      const slug = params.get('archive') || params.get('project');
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

    /* --- 상세 가로 스크롤 (모바일은 기본 세로 스크롤) --- */
    panMax() {
      const track = this.current.track;
      return Math.max(0, track.scrollWidth - track.clientWidth);
    }

    panBy(d) {
      const track = this.current.track;
      if (!this.panning) this.panX = this.panTo = track.scrollLeft;
      this.panTo = clamp(this.panTo + d, 0, this.panMax());
      this.panning = true;
      this.wake();
    }

    onPanWheel(e) {
      if (!this.current || e.ctrlKey || this.mobile.matches) return;
      const text = e.target.closest && e.target.closest('[data-pg-text]');
      if (text && text.scrollHeight > text.clientHeight + 1 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const end = text.scrollTop + text.clientHeight >= text.scrollHeight - 1;
        if ((e.deltaY > 0 && !end) || (e.deltaY < 0 && text.scrollTop > 0)) return;
      }
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      this.panBy(d * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? this.fullW : 1.2));
    }

    onPan() {
      if (!this.current) return;
      if (!this.panning) this.panX = this.panTo = this.current.track.scrollLeft;
      this.syncProgress();
    }

    syncProgress() {
      if (!this.current) return;
      const track = this.current.track;
      const max = this.mobile.matches ? 0 : this.panMax();
      this.progress.hidden = max < 2;
      this.current.track.classList.toggle('can-pan', max >= 2);
      if (max < 2) return;
      const size = track.clientWidth / track.scrollWidth;
      const bar = this.progress.firstElementChild.style;
      bar.width = `${size * 100}%`;
      bar.transform = `translateX(${((track.scrollLeft / max) * (1 - size) * 100) / size}%)`;
    }

    onPanDown(e) {
      if (!this.current || this.mobile.matches || e.pointerType !== 'mouse' || e.button !== 0) return;
      if (!this.current.track.contains(e.target) || e.target.closest('[data-pg-text]')) return;
      e.preventDefault();
      this.panning = false;
      this.panDrag = { x: e.clientX, from: this.current.track.scrollLeft, last: e.clientX, at: e.timeStamp, v: 0 };
      this.current.track.classList.add('is-grabbing');
    }

    onPanMove(e) {
      const d = this.panDrag;
      if (!d || !this.current) return;
      const dt = Math.max(8, e.timeStamp - d.at);
      d.v = lerp(d.v, (d.last - e.clientX) / dt, 0.4);
      d.last = e.clientX;
      d.at = e.timeStamp;
      this.current.track.scrollLeft = d.from - (e.clientX - d.x);
    }

    onPanUp() {
      const d = this.panDrag;
      if (!d) return;
      this.panDrag = null;
      if (!this.current) return;
      this.current.track.classList.remove('is-grabbing');
      if (Math.abs(d.v) > 0.2 && performance.now() - d.at < 100) this.panBy(clamp(d.v * 150, -500, 500));
    }

    // 누른 사진을 맨 앞에 두고 나머지는 원래 순서대로 오른쪽에 잇는다
    arrange(article, tile) {
      const { slides, track, text } = article;
      const start = Math.max(0, tile ? slides.findIndex((s) => s.dataset.full && s.dataset.full === tile.el.dataset.full) : 0);
      const order = slides.slice(start).concat(slides.slice(0, start));
      if (text) order.splice(1, 0, text);
      order.forEach((el, k) => {
        track.appendChild(el);
        el.classList.toggle('pg-reveal', k > 0);
        const img = el.querySelector('img');
        if (!img) return;
        img.loading = 'eager';
        if (k === 0 && tile && !(img.complete && img.naturalWidth)) {
          const thumb = tile.el.querySelector('img');
          if (thumb && thumb.currentSrc) el.style.backgroundImage = `url("${thumb.currentSrc}")`;
        }
      });
      article.hero = order[0];
      track.scrollLeft = 0;
      track.scrollTop = 0;
      this.panning = false;
      this.panX = this.panTo = 0;
    }

    // 확대가 끝나 갈 즈음 나머지 사진이 옆에서 차례로 나타난다
    reveal(article) {
      const shift = this.mobile.matches ? 'translateY(60px)' : 'translateX(140px)';
      const fade = (el, delay, from) => {
        this.reveals.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, delay, easing: 'ease', fill: 'backwards' }));
        if (from) this.reveals.push(el.animate([{ transform: from }, { transform: 'none' }], { duration: 1100, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' }));
      };
      const bg = getComputedStyle(this.detail);
      const key = 'backdropFilter' in bg ? 'backdropFilter' : 'webkitBackdropFilter';
      this.reveals.push(this.detail.animate([
        { backgroundColor: 'transparent', [key]: 'blur(0px)' },
        { backgroundColor: bg.backgroundColor, [key]: bg[key] },
      ], { duration: 600, easing: 'ease' }));
      fade(article.querySelector('.pg-info__head'), 650);
      fade(this.progress, 800);
      [...article.track.children].slice(1).forEach((el, k) => fade(el, 650 + Math.min(k, 4) * 120, shift));
    }

    endReveal() {
      (this.reveals || []).forEach((a) => a.cancel());
      this.reveals = [];
    }

    stopDetailMotion(article) {
      this.endReveal();
      this.endCloseFade();
      const nodes = [this.detail, this.closeBtn, this.progress, article, article && article.track];
      if (article) nodes.push(...article.querySelectorAll('*'));
      nodes.forEach((el) => {
        if (el && el.getAnimations) el.getAnimations().forEach((a) => a.cancel());
      });
    }

    heroInView(article) {
      const hero = article && article.hero;
      if (!hero) return false;
      const r = hero.getBoundingClientRect();
      const view = this.detail.getBoundingClientRect();
      const seenX = Math.min(r.right, view.right) - Math.max(r.left, view.left);
      const seenY = Math.min(r.bottom, view.bottom) - Math.max(r.top, view.top);
      return seenX >= Math.min(r.width, view.width) * 0.55 && seenY >= Math.min(r.height, view.height) * 0.55;
    }

    fadeOutClose(article, keepHero) {
      const nodes = [
        this.closeBtn,
        this.progress,
        article.querySelector('.pg-info__head'),
        ...article.track.children,
      ].filter((el) => el && (!keepHero || el !== article.hero));
      this.closeFades = nodes.map((el) => {
        const from = getComputedStyle(el).opacity;
        return el.animate([{ opacity: from }, { opacity: 0 }], { duration: 220, easing: 'ease', fill: 'forwards' });
      });
      return Promise.race([
        Promise.all(this.closeFades.map((a) => a.finished.catch(() => {}))),
        new Promise((resolve) => setTimeout(resolve, 280)),
      ]);
    }

    endCloseFade() {
      (this.closeFades || []).forEach((a) => a.cancel());
      this.closeFades = [];
    }

    open(article, tile, instant) {
      if (!article) return;
      cancelAnimationFrame(this.scrollRaf);
      this.closing = false;
      this.endFlight();
      this.stopDetailMotion(article);
      article.classList.remove('is-gone');
      this.detail.classList.remove('is-leaving');
      this.setHover(null);
      this.current = article;
      this.source = tile;
      this.articles.forEach((a) => (a.hidden = a !== article));
      document.title = `moseori | ${article.dataset.title}`;

      this.setLit(null);
      this.setMenu(false);

      this.classList.add('is-open');
      this.detail.hidden = false;
      this.arrange(article, tile);
      this.syncProgress();
      this.stage.inert = true;
      this.bar.inert = true;
      this.menu.inert = true;
      this.detail.tabIndex = -1;
      (this.byKey ? this.closeBtn : this.detail).focus({ preventScroll: true });
      this.render();

      if (instant || this.reduce || !tile) return;
      this.detail.classList.remove('is-moving');
      this.fly(tile, article, true);
      this.reveal(article);
      this.wake();
    }

    close() {
      if (this.closing) return;
      const article = this.current;
      const tile = this.source;
      if (!article) return;
      this.closing = true;
      this.endFlight();
      this.onPanUp();
      this.panning = false;
      this.stopDetailMotion(article);
      document.title = this.baseTitle;

      const finish = () => {
        this.current = null;
        this.closing = false;
        this.endCloseFade();
        this.detail.hidden = true;
        this.detail.classList.remove('is-moving', 'is-leaving');
        article.classList.remove('is-gone');
        article.hidden = true;
        this.source = null;
        this.stage.inert = false;
        this.bar.inert = false;
        this.menu.inert = false;
        this.classList.remove('is-open');
        this.render();
        if (this.byKey && this.returnTo) this.returnTo.focus({ preventScroll: true });
        this.returnTo = null;
      };
      if (this.reduce || !tile || !tile.shown) {
        finish();
        this.wake();
        return;
      }
      this.detail.classList.add('is-moving');
      // 스크롤로 되돌리지 않고, 남는 화면을 먼저 지운 뒤 누른 사진만 줄인다
      const keepHero = this.heroInView(article);
      this.fadeOutClose(article, keepHero).then(() => {
        if (!this.closing || this.current !== article) return;
        if (!keepHero) {
          article.track.scrollTop = 0;
          article.track.scrollLeft = 0;
        }
        this.fly(tile, article, false, finish);
        article.classList.add('is-gone');
        this.detail.classList.add('is-leaving');
        this.wake();
      });
      this.wake();
    }

    fly(tile, article, opening, done) {
      const hero = article.hero;
      const to = hero.getBoundingClientRect();
      const w = this.tw * tile.s, h = this.th * tile.s;
      const from = { left: tile.x - w / 2, top: tile.y - h / 2, width: w, height: h };
      const frame = (r) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });

      const el = document.createElement('div');
      el.className = 'pg-frame pg-fly';
      const media = hero.querySelector('img, svg').cloneNode(true);
      if (media.tagName === 'IMG') {
        media.removeAttribute('srcset');
        media.loading = 'eager';
        const img = hero.querySelector('img');
        const thumb = tile.el.querySelector('img');
        media.src = (img.complete && img.naturalWidth && img.currentSrc) || (thumb && (thumb.currentSrc || thumb.src)) || img.src;
      }
      el.appendChild(media);
      this.appendChild(el);
      hero.classList.add('is-flying');

      const frames = [frame(from), frame(to)];
      const duration = opening ? 950 : 800;
      const anim = el.animate(opening ? frames : frames.reverse(), { duration, easing: EASE, fill: 'both' });
      this.flight = { el, hero, anim, done };
      anim.onfinish = () => this.endFlight();
      // 일부 모바일 브라우저에서 finish 이벤트가 빠지면 사진이 남지 않게 한다
      clearTimeout(this.flightTimer);
      this.flightTimer = setTimeout(() => {
        if (this.flight && this.flight.anim === anim) this.endFlight();
      }, duration + 80);
    }

    endFlight() {
      const f = this.flight;
      if (!f) return;
      this.flight = null;
      clearTimeout(this.flightTimer);
      f.anim.onfinish = null;
      f.anim.cancel();
      f.el.remove();
      f.hero.classList.remove('is-flying');
      if (f.done) f.done();
    }
  }

  customElements.define('project-gallery', ProjectGallery);
})();
