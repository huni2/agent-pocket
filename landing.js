(() => {
  const stage = document.getElementById('preview-stage'), frame = document.getElementById('preview-frame');
  if (!stage || !frame) return;
  function fit() { const width = stage.clientWidth || stage.getBoundingClientRect().width; if (!width) return; const scale = width / 1280; frame.style.transform = 'scale(' + scale + ')'; stage.style.height = Math.round(900 * scale) + 'px'; }
  fit(); window.addEventListener('resize', fit);
  if ('ResizeObserver' in window) new ResizeObserver(fit).observe(stage);
})();
