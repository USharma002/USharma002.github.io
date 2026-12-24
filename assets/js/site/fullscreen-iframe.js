document.addEventListener('click', e => {
  const btn = e.target.closest('.fullscreen-btn');
  if (!btn) return;
  const iframe = btn.parentElement.querySelector('iframe');
  (iframe.requestFullscreen || iframe.webkitRequestFullscreen)?.call(iframe);
});
