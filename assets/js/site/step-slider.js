(function () {
  let chain = Promise.resolve();

  function typeset(els) {
    chain = chain.then(() => MathJax.startup.promise).then(() => MathJax.typesetPromise(els)).catch(() => {});
  }

  document.querySelectorAll('.step-slider-container').forEach(box => {
    const slides = JSON.parse(box.dataset.slides);
    const wrapper = box.querySelector('.step-wrapper');
    const title = box.querySelector('.step-title'), desc = box.querySelector('.step-description');
    const prev = box.querySelector('.btn-prev'), next = box.querySelector('.btn-next');
    const count = box.querySelector('.step-count');
    let index = 0;

    function show(i) {
      if (i < 0 || i >= slides.length) return;
      index = i;
      count.textContent = `${i + 1} / ${slides.length}`;
      wrapper.style.setProperty('--current-index', i);
      title.style.opacity = desc.style.opacity = 0;
      setTimeout(() => {
        title.innerHTML = slides[index].title || '';
        desc.innerHTML = slides[index].description || '';
        prev.disabled = index === 0;
        next.disabled = index === slides.length - 1;
        title.style.opacity = desc.style.opacity = 1;
        typeset([title, desc]);
      }, 200);
    }

    prev.addEventListener('click', () => show(index - 1));
    next.addEventListener('click', () => show(index + 1));
    show(0);
  });
})();
