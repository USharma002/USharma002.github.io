(function () {
  const figures = [...document.querySelectorAll('figure[id]')].map(f => f.id);
  document.querySelectorAll('.auto-fig-ref').forEach(ref => {
    const n = figures.lastIndexOf(ref.dataset.target) + 1;
    ref.textContent = n || '??';
    if (!n) ref.style.color = 'red';
  });

  const cites = {};
  document.querySelectorAll('.post-content a[href^="#ref-"]').forEach(a => {
    if (a.closest('ol')?.querySelector('span[id^="ref-"]')) return;
    const id = a.getAttribute('href').slice(1), list = cites[id] ||= [];
    a.id = `ref-src-${id.replace('ref-', '')}-${list.length + 1}`;
    list.push(a.id);
  });

  document.querySelectorAll('span[id^="ref-"]').forEach(span => {
    const src = cites[span.id];
    if (!src) return;
    const link = (id, title, text) => `<a href="#${id}" class="ref-backlink" title="${title}">${text}</a>`;
    const wrap = document.createElement('span');
    wrap.className = 'ref-backlinks';
    wrap.innerHTML = src.length === 1 ? link(src[0], 'Jump back to citation', '↩')
      : '<span class="ref-backlink-icon" title="Jump back to citations">↩</span> ' + src.map((id, i) => link(id, `Jump to citation ${i + 1}`, i + 1)).join('');
    const li = span.closest('li');
    (li ? li.querySelector('p:last-of-type') || li : span.parentNode).append(wrap);
  });

  document.addEventListener('click', e => {
    const a = e.target.closest('a[href^="#ref-"]'), id = a?.getAttribute('href').slice(1);
    const target = id && document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    const back = a.classList.contains('ref-backlink');
    const header = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-height')) || 60;
    scrollTo({ top: target.getBoundingClientRect().top + scrollY - header - (back ? 60 : 20), behavior: 'smooth' });
    history.pushState(null, null, '#' + id);
    const el = back ? target : target.closest('li'), cls = back ? 'cite-highlight' : 'ref-highlight';
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  });
})();
