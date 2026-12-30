(function () {
  if (customElements.get('project-diary')) return;

  const mobile = window.matchMedia('(max-width: 749px)');

  class ProjectDiary extends HTMLElement {
    connectedCallback() {
      if (this.ready) return;
      this.ready = true;

      this.list = this.querySelector('[data-project-list]');
      this.paper = this.querySelector('[data-diary-paper]');
      this.nav = this.querySelector('[data-diary-nav]');
      this.prev = this.querySelector('[data-diary-prev]');
      this.next = this.querySelector('[data-diary-next]');
      this.count = this.querySelector('[data-diary-count]');
      this.details = [...this.querySelectorAll('[data-project-detail]')];
      this.templates = [...this.querySelectorAll('[data-diary-page]')].map((page) => page.cloneNode(true));
      this.baseTitle = document.title;
      this.index = 0;
      this.flip = null;

      this.prev.addEventListener('click', () => this.flip && this.flip.flipPrev('bottom'));
      this.next.addEventListener('click', () => this.flip && this.flip.flipNext('bottom'));
      this.addEventListener('click', (event) => this.onClick(event));

      this.onPop = () => this.route();
      this.onKey = (event) => this.onKeydown(event);
      this.onResize = () => this.handleResize();
      this.onSelect = (event) => {
        const i = this.templates.findIndex((page) => page.dataset.blockId === event.detail.blockId);
        if (i < 0) return;
        this.index = i;
        this.show(null);
        if (this.flip) {
          this.flip.turnToPage(i);
          this.updateNav();
        }
      };

      window.addEventListener('popstate', this.onPop);
      window.addEventListener('keydown', this.onKey);
      window.addEventListener('resize', this.onResize);
      document.addEventListener('shopify:block:select', this.onSelect);

      this.route();
    }

    disconnectedCallback() {
      window.removeEventListener('popstate', this.onPop);
      window.removeEventListener('keydown', this.onKey);
      window.removeEventListener('resize', this.onResize);
      document.removeEventListener('shopify:block:select', this.onSelect);
      this.reveal();
      this.teardown();
      this.ready = false;
    }

    /* --- 목록 / 상세 전환 --- */
    route() {
      const slug = new URLSearchParams(window.location.search).get('project');
      this.show(this.details.find((d) => d.dataset.projectDetail === slug) || null);
    }

    show(detail) {
      this.details.forEach((d) => (d.hidden = d !== detail));
      this.list.hidden = !!detail;
      document.title = detail ? `moseori | ${detail.dataset.title}` : this.baseTitle;
      if (detail) {
        this.index = parseInt(detail.dataset.index, 10) || 0;
        if (this.flip) {
          this.flip.turnToPage(this.index);
          this.updateNav();
        }
      } else {
        this.build();
      }
    }

    onClick(event) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest('[data-project-link], [data-project-back]');
      if (!link) return;
      event.preventDefault();
      const url = new URL(window.location.href);
      if (link.hasAttribute('data-project-link')) url.searchParams.set('project', link.dataset.projectLink);
      else url.searchParams.delete('project');
      window.history.pushState({}, '', url);
      this.route();
      window.scrollTo({ top: 0, behavior: 'instant' });
    }

    onKeydown(event) {
      if (!this.flip || this.list.hidden || event.altKey || event.metaKey || event.ctrlKey) return;
      if (document.querySelector('#cart-popup.active, .custom-menu-section.active')) return;
      if (event.target.closest && event.target.closest('input, textarea, select')) return;
      if (event.key === 'ArrowRight') this.flip.flipNext('bottom');
      if (event.key === 'ArrowLeft') this.flip.flipPrev('bottom');
    }

    /* --- 다이어리 --- */
    handleResize() {
      if (this.list.hidden) return;
      if (!this.flip) {
        this.build();
        return;
      }
      // 같은 레이아웃 안에서는 라이브러리가 크기를 바로 맞춘다
      if (mobile.matches === this.single) {
        this.syncSize();
        return;
      }

      // 두 면 ↔ 한 면 전환: 즉시 숨기고 다시 그린 뒤 서서히 보여준다
      this.cancelReveal();
      this.list.classList.add('is-switching');
      void this.list.offsetWidth;
      this.build();

      if (this.flip) this.flip.on('init', () => this.reveal());
      this.revealTimer = setTimeout(() => this.reveal(), 300);
    }

    syncSize() {
      const render = this.flip.getRender();
      render.update();
      if (this.flip.getState() === 'read') render.drawFrame();
    }

    cancelReveal() {
      clearTimeout(this.revealTimer);
    }

    reveal() {
      this.cancelReveal();
      this.list.classList.remove('is-switching');
    }

    teardown() {
      if (!this.flip) return;
      this.flip.destroy();
      this.flip = null;
    }

    build() {
      if (this.list.hidden || !this.templates.length || !window.St || !window.St.PageFlip) return;

      const single = mobile.matches;
      const box = this.paper.getBoundingClientRect();
      if (!box.width || !box.height) return;

      const cols = single ? 1 : 2;
      const width = box.width / cols;
      const height = box.height;
      if (this.flip && single === this.single) {
        // 상세 화면에 있는 동안 바뀐 크기를 반영
        this.syncSize();
        return;
      }

      this.teardown();
      this.single = single;
      const pages = this.templates
        .filter((page) => !(single && page.hasAttribute('data-blank')))
        .map((page) => page.cloneNode(true));
      this.pageCount = pages.length;
      this.index = Math.min(this.index, pages.length - 1);

      const book = document.createElement('div');
      book.className = 'diary__book';
      pages.forEach((page) => book.appendChild(page));
      this.paper.replaceChildren(book);

      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.flip = new window.St.PageFlip(book, {
        width,
        height,
        size: 'stretch',
        // 한 면 모드에서는 어떤 폭에서도 세로형(portrait)을 유지
        minWidth: single ? 4000 : 1,
        maxWidth: 4000,
        minHeight: 1,
        maxHeight: 4000,
        startPage: this.index,
        usePortrait: single,
        autoSize: true,
        showCover: false,
        drawShadow: true,
        maxShadowOpacity: 0.35,
        flippingTime: reduce ? 1 : 800,
        mobileScrollSupport: true,
        clickEventForward: true,
        showPageCorners: !reduce,
      });
      this.flip.on('flip', (event) => {
        this.index = event.data;
        this.updateNav();
      });
      this.flip.loadFromHTML(pages);
      // 다음 프레임을 기다리지 않고 책장을 바로 그린다
      this.flip.getRender().drawFrame();
      this.updateNav();
    }

    updateNav() {
      if (!this.flip) return;
      const per = this.single ? 1 : 2;
      const total = Math.ceil(this.pageCount / per);
      const current = Math.floor(this.flip.getCurrentPageIndex() / per) + 1;
      this.nav.hidden = total < 2;
      this.count.textContent = `${current} / ${total}`;
      this.prev.disabled = current <= 1;
      this.next.disabled = current >= total;
    }
  }

  customElements.define('project-diary', ProjectDiary);
})();
