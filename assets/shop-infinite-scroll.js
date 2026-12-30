(function () {
  const grid = document.getElementById('product-grid');
  const sentinel = document.querySelector('[data-shop-infinite-sentinel]');
  if (!grid || !sentinel || !grid.dataset.nextUrl) return;

  let nextUrl = grid.dataset.nextUrl;
  let loading = false;
  const sectionId = grid.dataset.sectionId;

  const appendGroups = (nextGrid) => {
    Array.from(nextGrid.children).forEach((group) => {
      const animated = [group, ...group.querySelectorAll('.scroll-trigger')];
      animated.filter((element) => element.classList.contains('scroll-trigger')).forEach((element) => {
        element.classList.add('scroll-trigger--cancel');
      });
      grid.appendChild(group);
    });
  };

  const fetchPage = async (url) => {
    if (sectionId) {
      const sectionUrl = new URL(url, window.location.origin);
      sectionUrl.searchParams.set('section_id', sectionId);
      const sectionResponse = await fetch(sectionUrl.toString());
      if (sectionResponse.ok) return sectionResponse.text();
    }

    const response = await fetch(url);
    if (!response.ok) throw new Error('Failed to load more products');
    return response.text();
  };

  const loadMore = async () => {
    if (loading || !nextUrl) return;
    loading = true;
    let loaded = false;

    try {
      const html = await fetchPage(nextUrl);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const nextGrid = doc.getElementById('product-grid');
      if (!nextGrid) throw new Error('Product grid missing');

      appendGroups(nextGrid);
      loaded = true;
      nextUrl = nextGrid.dataset.nextUrl || '';
      if (nextUrl) {
        grid.dataset.nextUrl = nextUrl;
      } else {
        delete grid.dataset.nextUrl;
        observer.disconnect();
        sentinel.remove();
      }
    } catch (error) {
      console.error(error);
    } finally {
      loading = false;
      if (loaded && nextUrl && sentinel.isConnected) {
        const rect = sentinel.getBoundingClientRect();
        if (rect.top < window.innerHeight + 400) loadMore();
      }
    }
  };

  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    },
    { rootMargin: '400px 0px' }
  );

  observer.observe(sentinel);
})();
