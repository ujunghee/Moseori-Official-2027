document.addEventListener('DOMContentLoaded', function() {
    const navMenuBtn = document.querySelector('.menu-open')
    const navMenu = document.querySelector('#shopify-section-custom-menu')
    const headerBagTxt = document.querySelectorAll('.header-cart a p, .cart-count, .menu-open, .header__heading-logo.custom-svg-logo')
    const logoImgs = document.querySelectorAll('.header__heading-logo')
    
    // 현재 페이지가 인덱스 페이지인지 확인 (URL로 체크)
    const isIndexPage = window.location.pathname === '/' || window.location.pathname === '/index' || window.location.pathname === '/index.html';

    const setLogoWhite = (isWhite) => {
      logoImgs.forEach((img) => {
        img.src = img.src.replace(/moseori_logo(_w)?\.svg/, isWhite ? 'moseori_logo_w.svg' : 'moseori_logo.svg')
      })
    }
    
    if (navMenu && navMenuBtn) {
      navMenuBtn.addEventListener('click', () => {
        navMenu.classList.toggle('active')
        if(navMenuBtn.innerHTML === 'menu') {
          navMenuBtn.innerHTML = 'close'
          setLogoWhite(true)
          
          headerBagTxt.forEach(el => {
            el.style.color = "white"
          })
        } else {
           navMenuBtn.innerHTML = 'menu'
           setLogoWhite(isIndexPage)
          
            headerBagTxt.forEach(el => {
              el.style.color = ""
            })
        }
      })
    }
});