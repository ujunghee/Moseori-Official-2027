// ProductForm 웹 컴포넌트
if (!customElements.get('product-form')) {
  customElements.define(
    'product-form',
    class ProductForm extends HTMLElement {
      constructor() {
        super();

        this.form = this.querySelector('form');
        this.variantIdInput.disabled = false;
        this.form.addEventListener('submit', this.onSubmitHandler.bind(this));
        this.cart = document.querySelector('cart-notification') || document.querySelector('cart-drawer');
        this.submitButton = this.querySelector('[type="submit"]');
        this.submitButtonText = this.submitButton.querySelector('span');

        if (document.querySelector('cart-drawer')) this.submitButton.setAttribute('aria-haspopup', 'dialog');

        this.hideErrors = this.dataset.hideErrors === 'true';
      }

      // 기존 로직을 별도 함수로
      // onSubmitHandler 메소드를 이것으로 교체
      async onSubmitHandler(evt) {
  evt.preventDefault(); // 먼저 기본 제출을 막음
  
  console.log('🚀 Buy Button 클릭됨 - 재고 검증 시작');
  
  const formData = new FormData(this.form);
  const resolveCurrentVariantId = () => {
    const formVariantId = formData.get('id');
    if (formVariantId) return String(formVariantId);

    const selectedVariantJson = this.closest('product-info')
      ?.querySelector('variant-selects [data-selected-variant]')?.innerHTML;
    if (selectedVariantJson) {
      try {
        const selectedVariant = JSON.parse(selectedVariantJson);
        if (selectedVariant?.id) return String(selectedVariant.id);
      } catch (e) {
        console.warn('선택 variant 파싱 실패:', e);
      }
    }

    const urlVariantId = new URLSearchParams(window.location.search).get('variant');
    return urlVariantId ? String(urlVariantId) : '';
  };

  const variantId = resolveCurrentVariantId();
  if (!variantId) {
    alert('옵션을 다시 선택해 주세요.');
    return;
  }

  // hidden input / FormData 양쪽을 현재 선택 variant로 동기화
  this.variantIdInput.value = variantId;
  formData.set('id', variantId);
  const requestedQuantity = parseInt(formData.get('quantity')) || 1;
  
  try {
    // 1. 현재 장바구니 확인
    const cartResponse = await fetch('/cart.js');
    const currentCart = await cartResponse.json();
    
    let currentQuantityInCart = 0;
    if (currentCart.items) {
      const existingItem = currentCart.items.find(item => item.variant_id == variantId);
      if (existingItem) {
        currentQuantityInCart = existingItem.quantity;
      }
    }
    
    console.log('📦 현재 장바구니 수량:', currentQuantityInCart);
    
    // 2. variant 재고 정보 확인
    const variantResponse = await fetch(`/variants/${variantId}.js`);
    const variant = await variantResponse.json();
    
    console.log('📋 variant 정보:', variant);
    
    // 3. 🎯 재고 제한 검사 (서버 요청 전에 차단)
    if (variant.inventory_management === 'shopify' && variant.inventory_policy === 'deny') {
      const availableInventory = variant.inventory_quantity;
      const totalRequestedQuantity = currentQuantityInCart + requestedQuantity;
      
      console.log('🔍 재고 검사:', {
        availableInventory,
        currentQuantityInCart,
        requestedQuantity,
        totalRequestedQuantity
      });
      
      if (typeof availableInventory === 'number') {
        if (totalRequestedQuantity > availableInventory) {
          // ❌ 재고 부족 - 서버 요청하지 않고 바로 차단
          let errorMessage = '';
          
          if (availableInventory === 0) {
            errorMessage = '죄송합니다. 이 상품은 현재 품절되었습니다.';
          } else if (currentQuantityInCart >= availableInventory) {
            errorMessage = `이미 최대 구매 가능 수량(${availableInventory}개)을 장바구니에 담으셨습니다.`;
          } else {
            const remainingQuantity = availableInventory - currentQuantityInCart;
            errorMessage = `재고가 부족합니다. 최대 ${remainingQuantity}개까지만 추가로 구매 가능합니다.\n(현재 장바구니: ${currentQuantityInCart}개, 재고: ${availableInventory}개)`;
          }
          
          alert(errorMessage);
          console.log('❌ 재고 부족으로 차단됨 - 서버 요청 안함');
          return; // 여기서 완전히 중단 - 서버에 요청하지 않음
        }
      }
    }
    
    console.log('✅ 재고 충분 - 서버 요청 진행');
    
  } catch (error) {
    console.error('재고 확인 중 오류:', error);
    console.log('재고 확인 실패 - 서버 검증으로 진행');
  }
  
  // 4. 🎯 재고가 충분한 경우 기존 서버 요청 로직 실행
  this.submitButton.setAttribute('aria-disabled', true);
  this.submitButton.classList.add('loading');
  this.querySelector('.loading__spinner').classList.remove('hidden');

  const config = fetchConfig('javascript');
  config.headers['X-Requested-With'] = 'XMLHttpRequest';
  delete config.headers['Content-Type'];

  if (this.cart) {
    formData.append(
      'sections',
      this.cart.getSectionsToRender().map((section) => section.id)
    );
    formData.append('sections_url', window.location.pathname);
    this.cart.setActiveElement(document.activeElement);
  }
  config.body = formData;

  fetch(`${routes.cart_add_url}`, config)
    .then((response) => response.json())
    .then((response) => {
      if (response.status) {
        publish(PUB_SUB_EVENTS.cartError, {
          source: 'product-form',
          productVariantId: formData.get('id'),
          errors: response.errors || response.description,
          message: response.message,
        });
        
        // 에러 메시지 표시
        const errorWrapper = this.querySelector('.product-form__error-message-wrapper');
        const errorMessage = this.querySelector('.product-form__error-message');
        if (errorWrapper && errorMessage) {
          errorWrapper.hidden = false;
          errorMessage.textContent = response.description;
        }

        const soldOutMessage = this.submitButton.querySelector('.sold-out-message');
        if (!soldOutMessage) return;
        this.submitButton.setAttribute('aria-disabled', true);
        this.submitButtonText.classList.add('hidden');
        soldOutMessage.classList.remove('hidden');
        this.error = true;
        return;
      }
      
      // 장바구니 팝업 표시
      const cartPopup = document.getElementById('cart-popup');
      if (cartPopup && window.updateCartPopupContents && window.showCartPopup) {
        // 전체 장바구니 정보 가져오기
        fetch('/cart.js')
          .then(res => res.json())
          .then(cart => {
            window.updateCartPopupContents(cart);
            window.showCartPopup();
            
            // 버튼 상태 복원
            this.submitButton.classList.remove('loading');
            if (!this.error) this.submitButton.removeAttribute('aria-disabled');
            this.querySelector('.loading__spinner').classList.add('hidden');
          })
          .catch(err => console.error('장바구니 정보 가져오기 오류:', err));
        
        return;
      } else if (!this.cart) {
        window.location = window.routes.cart_url;
        return;
      }

      // 기존 카트 기능 (팝업이 없는 경우)
      const startMarker = CartPerformance.createStartingMarker('add:wait-for-subscribers');
      if (!this.error)
        publish(PUB_SUB_EVENTS.cartUpdate, {
          source: 'product-form',
          productVariantId: formData.get('id'),
          cartData: response,
        }).then(() => {
          CartPerformance.measureFromMarker('add:wait-for-subscribers', startMarker);
        });
      this.error = false;
      const quickAddModal = this.closest('quick-add-modal');
      if (quickAddModal) {
        document.body.addEventListener(
          'modalClosed',
          () => {
            setTimeout(() => {
              CartPerformance.measureFromMarker("add:paint-updated-sections", () => {
                this.cart.renderContents(response);
              });
            });
          },
          { once: true }
        );
        quickAddModal.hide(true);
      } else {
        CartPerformance.measureFromMarker("add:paint-updated-sections", () => {
          this.cart.renderContents(response);
        });
      }
    })
    .catch((e) => {
      console.error('장바구니 추가 처리 오류:', e);
    })
    .finally(() => {
      this.submitButton.classList.remove('loading');
      if (this.cart && this.cart.classList.contains('is-empty')) this.cart.classList.remove('is-empty');
      if (!this.error) this.submitButton.removeAttribute('aria-disabled');
      this.querySelector('.loading__spinner').classList.add('hidden');

      CartPerformance.measureFromEvent("add:user-action", evt);
    });
}

      handleErrorMessage(errorMessage = false) {
        if (this.hideErrors) return;

        this.errorMessageWrapper =
          this.errorMessageWrapper || this.querySelector('.product-form__error-message-wrapper');
        if (!this.errorMessageWrapper) return;
        this.errorMessage = this.errorMessage || this.errorMessageWrapper.querySelector('.product-form__error-message');

        this.errorMessageWrapper.toggleAttribute('hidden', !errorMessage);

        if (errorMessage) {
          this.errorMessage.textContent = errorMessage;
        }
      }

      toggleSubmitButton(disable = true, text) {
        if (disable) {
          this.submitButton.setAttribute('disabled', 'disabled');
          if (text) this.submitButtonText.textContent = text;
        } else {
          this.submitButton.removeAttribute('disabled');
          this.submitButtonText.textContent = window.variantStrings.addToCart;
        }
      }

      get variantIdInput() {
        return this.form.querySelector('[name=id]');
      }
    }
  );
}