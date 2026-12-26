(function () {
  const clips = document.querySelectorAll('.project-clip');
  if (!clips.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const play = clip => clip.play().catch(() => {});
  const stop = clip => { clip.pause(); clip.currentTime = 0; };

  if (matchMedia('(hover: hover)').matches) {
    clips.forEach(clip => {
      const card = clip.closest('.project-container');
      card.addEventListener('mouseenter', () => play(clip));
      card.addEventListener('mouseleave', () => stop(clip));
    });
  } else {
    const observer = new IntersectionObserver(entries => entries.forEach(e => e.isIntersecting ? play(e.target) : e.target.pause()), { threshold: 0.7 });
    clips.forEach(clip => observer.observe(clip));
  }
})();
