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
      const setMenu = (open) => {
        navMenu.classList.toggle('active', open)
        if(open) {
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
      }

      navMenuBtn.addEventListener('click', () => setMenu(!navMenu.classList.contains('active')))

      navMenu.addEventListener('click', (e) => {
        const link = e.target.closest('a')
        if (link && !link.classList.contains('nav-submenu-toggle')) setMenu(false)
      })

      // 뒤로 가기로 돌아왔을 때 메뉴가 열린 채 남지 않게 한다
      window.addEventListener('pageshow', (e) => {
        if (e.persisted) setMenu(false)
      })
    }
});