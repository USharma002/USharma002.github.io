(function () {
  const inner = document.querySelector('.toc .inner'), content = document.querySelector('.post-content');
  if (!inner || !content) return;

  const sidebar = document.createElement('div');
  sidebar.className = 'agn-sidetoc';
  sidebar.innerHTML = '<span class="agn-sidetoc-label">Contents</span><div class="agn-sidetoc-links"></div>';
  const links = sidebar.querySelector('.agn-sidetoc-links');
  inner.querySelectorAll(':scope > ul, :scope > nav').forEach(el => links.append(el.cloneNode(true)));
  document.body.append(sidebar);

  const anchors = [...links.querySelectorAll('a[href^="#"]')];
  const headers = [...content.querySelectorAll(':is(h1, h2, h3, h4, h5, h6)[id]')];
  const headerHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-height')) || 60;
  let current = '', ticking = false;

  sidebar.addEventListener('click', e => {
    const id = e.target.closest('a[href^="#"]')?.getAttribute('href').slice(1);
    const target = id && document.getElementById(decodeURIComponent(id));
    if (!target) return;
    e.preventDefault();
    scrollTo({ top: target.getBoundingClientRect().top + scrollY - headerHeight - 40, behavior: 'smooth' });
    history.pushState(null, null, '#' + id);
  });

  function activate(id) {
    if (id === current) return;
    current = id;
    sidebar.querySelectorAll('.active, .semi_active').forEach(a => a.classList.remove('active', 'semi_active'));
    const link = id && anchors.find(a => decodeURIComponent(a.getAttribute('href').slice(1)) === id);
    if (!link) return;
    link.classList.add('active');
    for (let li = link.closest('li').parentElement.closest('li'); li; li = li.parentElement.closest('li'))
      li.querySelector(':scope > a')?.classList.add('semi_active');
    const box = links.getBoundingClientRect(), r = link.getBoundingClientRect();
    links.scrollTo({ top: r.top - box.top + links.scrollTop - links.clientHeight / 2 + r.height / 2, behavior: 'smooth' });
  }

  function update() {
    ticking = false;
    const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 10;
    const h = atEnd ? headers.at(-1) : headers.findLast(h => h.getBoundingClientRect().top <= headerHeight + 45);
    activate(h ? h.id : '');
  }

  function onScroll() {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }

  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll, { passive: true });
  onScroll();
})();
