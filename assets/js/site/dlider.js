(function () {
  const set = (input, v) => input.closest('.dlider-container').style.setProperty('--percent', v + '%');
  document.querySelectorAll('.dlider-input').forEach(input => {
    input.addEventListener('input', () => set(input, input.value));
    input.addEventListener('pointermove', e => {
      const r = input.getBoundingClientRect();
      input.value = 100 * Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      set(input, input.value);
    });
  });
})();
