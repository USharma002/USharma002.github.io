(function () {
  const content = document.querySelector('.post-content');
  if (!content || !content.querySelector('.zoomable-image')) return;

  const overlay = document.createElement('div');
  overlay.className = 'zoom-overlay';
  overlay.innerHTML = '<button class="zoom-close" aria-label="Close image">&times;</button><div class="zoom-body"><img class="zoom-img" alt=""><div class="zoom-caption"></div></div>';
  content.append(overlay);
  const zoomImg = overlay.querySelector('img'), caption = overlay.querySelector('.zoom-caption');

  function open(img) {
    const svg = /\.svg/i.test(img.src), pad = svg ? 48 : 0;
    const w = img.naturalWidth || img.width || 1, h = img.naturalHeight || img.height || 1;
    const scale = Math.min((innerWidth * 0.95 - pad) / w, (innerHeight * 0.8 - pad) / h);
    zoomImg.src = img.src;
    zoomImg.style.width = w * scale + 'px';
    zoomImg.style.height = h * scale + 'px';
    caption.innerHTML = img.closest('figure')?.querySelector('figcaption')?.innerHTML || '';
    caption.hidden = !caption.innerHTML;
    overlay.classList.toggle('svg-bg', svg);
    overlay.classList.add('active');
  }

  content.addEventListener('click', e => { if (e.target.matches('.zoomable-image')) open(e.target); });
  overlay.addEventListener('click', () => overlay.classList.remove('active'));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') overlay.classList.remove('active'); });
})();
