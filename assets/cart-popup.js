(function () {
  const popup = document.getElementById('cart-popup');
  if (!popup) return;

  const panel = popup.querySelector('.cart-popup-content');
  const list = popup.querySelector('.cart-popup-items');
  const total = popup.querySelector('.cart-popup-total');
  const checkout = popup.querySelector('.btn-checkout');

  let items = [];
  let busy = false;
  let lastFocus = null;
  const stockLimits = new Map();

  const escapeHtml = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  function formatMoney(cents, currency = 'KRW') {
    if (currency !== 'KRW') {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100) + ' ' + currency;
    }
    return '₩' + Math.round(cents / 100).toLocaleString('en-US') + ' KRW';
  }

  function thumbUrl(image) {
    const src = typeof image === 'string' ? image : image?.src || '';
    if (!src) return '';
    return src + (src.includes('?') ? '&' : '?') + 'width=240';
  }

  /* 색상 / 사이즈 순서로 표시 */
  function variantValues(item) {
    const options = (item.options_with_values || []).filter((o) => o.value && o.value !== 'Default Title');
    if (!options.length) {
      return item.variant_title && item.variant_title !== 'Default Title' ? item.variant_title.split(' / ') : [];
    }
    const rank = (o) => {
      const name = String(o.name).trim().toLowerCase();
      if (['color', 'colour', '색상', '컬러', '색깔'].includes(name)) return 0;
      if (['size', '사이즈', '크기'].includes(name)) return 2;
      return 1;
    };
    return options.slice().sort((a, b) => rank(a) - rank(b)).map((o) => o.value);
  }

  function itemHtml(item, currency) {
    const title = escapeHtml(item.product_title || item.title);
    const url = escapeHtml(item.url || '#');
    const image = thumbUrl(item.image);
    const values = variantValues(item);
    const variant = values.length
      ? `<div class="cart-popup-item-variant">${values.map((v) => `<span>${escapeHtml(v)}</span>`).join('<span>/</span>')}</div>`
      : '';
    const price = item.final_line_price ?? item.line_price ?? item.price * item.quantity;

    return `
      <div class="cart-popup-item" data-key="${escapeHtml(item.key)}">
        <a class="cart-popup-item-image" href="${url}" tabindex="-1" aria-hidden="true">${
          image ? `<img src="${escapeHtml(image)}" alt="" width="96" height="119">` : ''
        }</a>
        <div class="cart-popup-item-details">
          <div>
            <a class="cart-popup-item-title" href="${url}">${title}</a>
            ${variant}
          </div>
          <div>
            <div class="cart-popup-item-actions">
              <button type="button" class="cart-popup-item-remove" data-action="remove" aria-label="Remove ${title}">REMOVE</button>
              <div class="cart-popup-item-quantity-control">
                <button type="button" data-action="decrease" aria-label="Decrease quantity">-</button>
                <span class="cart-popup-item-quantity">${item.quantity}</span>
                <button type="button" data-action="increase" aria-label="Increase quantity">+</button>
              </div>
            </div>
            <div class="cart-popup-item-price">${formatMoney(price, currency)}</div>
          </div>
        </div>
      </div>`;
  }

  function applyStockLimit(item) {
    const limit = stockLimits.get(item.variant_id);
    if (typeof limit !== 'number') return;
    const row = list.querySelector(`[data-key="${CSS.escape(item.key)}"]`);
    const plus = row?.querySelector('[data-action="increase"]');
    if (!plus) return;
    plus.disabled = item.quantity >= limit;
    plus.title = plus.disabled ? `최대 구매 가능: ${limit}개` : '';
  }

  async function checkStock(item) {
    if (!stockLimits.has(item.variant_id)) {
      try {
        const variant = await (await fetch(`/variants/${item.variant_id}.js`)).json();
        const limited =
          variant.inventory_management === 'shopify' &&
          variant.inventory_policy === 'deny' &&
          typeof variant.inventory_quantity === 'number';
        stockLimits.set(item.variant_id, limited ? variant.inventory_quantity : null);
      } catch (error) {
        return;
      }
    }
    const current = items.find((i) => i.key === item.key);
    if (current) applyStockLimit(current);
  }

  function render(cart) {
    if (!cart || !Array.isArray(cart.items)) return;
    items = cart.items;

    document.querySelectorAll('.cart-count').forEach((el) => {
      el.textContent = cart.item_count || 0;
    });

    const active = document.activeElement;
    const focusKey = active?.closest?.('.cart-popup-item')?.dataset.key;
    const focusAction = active?.dataset?.action;
    const hadFocus = list.contains(active);

    list.innerHTML = items.length
      ? items.map((item) => itemHtml(item, cart.currency)).join('')
      : '<div class="cart-popup-empty">empty</div>';
    total.textContent = formatMoney(cart.total_price || 0, cart.currency);

    if (items.length) {
      checkout.removeAttribute('aria-disabled');
      checkout.removeAttribute('tabindex');
    } else {
      checkout.setAttribute('aria-disabled', 'true');
      checkout.setAttribute('tabindex', '-1');
    }

    items.forEach((item) => {
      applyStockLimit(item);
      checkStock(item);
    });

    if (hadFocus) {
      const next = focusKey && list.querySelector(`[data-key="${CSS.escape(focusKey)}"] [data-action="${focusAction}"]`);
      (next && !next.disabled ? next : panel).focus({ preventScroll: true });
    }
  }

  const fetchCart = () => fetch('/cart.js').then((res) => res.json());

  async function changeQuantity(item, quantity, row) {
    if (busy) return;
    busy = true;
    row.classList.add('item-updating');
    try {
      const res = await fetch('/cart/change.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ id: item.key, quantity }),
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.items)) {
        render(data);
      } else {
        alert(data.description || data.message || '재고가 부족합니다.');
        render(await fetchCart());
      }
    } catch (error) {
      console.error('장바구니 수량 변경 오류:', error);
      row.classList.remove('item-updating');
      alert('수량 변경 중 오류가 발생했습니다.');
    } finally {
      busy = false;
    }
  }

  function show() {
    if (popup.classList.contains('active')) return;
    lastFocus = document.activeElement;
    popup.classList.add('active');
    panel.focus({ preventScroll: true });
  }

  function close() {
    if (!popup.classList.contains('active')) return;
    popup.classList.remove('active');
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
    lastFocus = null;
  }

  function open() {
    fetchCart()
      .then((cart) => {
        render(cart);
        show();
      })
      .catch((error) => console.error('장바구니 정보 가져오기 오류:', error));
    return false;
  }

  popup.addEventListener('click', (event) => {
    if (event.target.closest('[data-cart-close]')) {
      close();
      return;
    }
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const row = button.closest('.cart-popup-item');
    const item = items.find((i) => i.key === row.dataset.key);
    if (!item) return;

    const action = button.dataset.action;
    const quantity = action === 'remove' ? 0 : item.quantity + (action === 'increase' ? 1 : -1);
    changeQuantity(item, Math.max(0, quantity), row);
  });

  checkout.addEventListener('click', (event) => {
    if (checkout.getAttribute('aria-disabled') === 'true') event.preventDefault();
  });

  document.addEventListener('keydown', (event) => {
    if (!popup.classList.contains('active')) return;
    if (event.key === 'Escape') {
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = [...panel.querySelectorAll('a[href], button:not([disabled])')].filter((el) => el.tabIndex >= 0);
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  window.openCartPopup = open;
  window.showCartPopup = show;
  window.closeCartPopup = close;
  window.updateCartPopupContents = render;
})();
