document.querySelectorAll('.glsl-wrapper').forEach(box => {
  const canvas = box.querySelector('canvas'), editor = box.querySelector('.glsl-editor');
  const dpr = window.devicePixelRatio || 1, mouse = [0, 0];
  const VS = `#version 300 es
in vec4 aVertexPosition;
void main() { gl_Position = aVertexPosition; }`;
  let source = clean(editor.querySelector('code').textContent);
  let gl = null, program = null, loc = {}, frame = 0, visible = false;

  function clean(s) { return s.trim().replace(/\u00A0/g, ' '); }

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) return s;
    console.error('Shader compile error:', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }

  function build() {
    const fs = compile(gl.FRAGMENT_SHADER, source);
    if (!fs) return;
    const vs = compile(gl.VERTEX_SHADER, VS), p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.error('Program link error:', gl.getProgramInfoLog(p));
      gl.deleteProgram(p);
      return;
    }
    if (program) gl.deleteProgram(program);
    program = p;
    loc = {
      pos: gl.getAttribLocation(p, 'aVertexPosition'),
      res: gl.getUniformLocation(p, 'u_resolution'),
      time: gl.getUniformLocation(p, 'u_time'),
      mouse: gl.getUniformLocation(p, 'u_mouse')
    };
  }

  function init() {
    gl = canvas.getContext('webgl2');
    if (!gl) { console.error('WebGL2 not supported'); return; }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 1, 1, 1, -1, -1, 1, -1]), gl.STATIC_DRAW);
    build();
  }

  function sync() {
    cancelAnimationFrame(frame);
    if (!visible || document.hidden) return;
    if (!gl) init();
    if (gl) frame = requestAnimationFrame(render);
  }

  function render(t) {
    if (program) {
      const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.useProgram(program);
      gl.enableVertexAttribArray(loc.pos);
      gl.vertexAttribPointer(loc.pos, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(loc.res, w, h);
      gl.uniform1f(loc.time, t * 0.001);
      gl.uniform2f(loc.mouse, mouse[0], mouse[1]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    frame = requestAnimationFrame(render);
  }

  function aim(e) {
    const r = canvas.getBoundingClientRect();
    mouse[0] = (e.clientX - r.left) * dpr;
    mouse[1] = (r.height - (e.clientY - r.top)) * dpr;
  }

  function aimTouch(e) {
    e.preventDefault();
    aim(e.touches[0]);
  }

  function release() { mouse[0] = mouse[1] = 0; }

  function insert(text) {
    const sel = getSelection();
    if (sel.rangeCount) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode(text));
      range.collapse(false);
    }
    editor.dispatchEvent(new Event('input'));
  }

  canvas.addEventListener('mousemove', aim);
  canvas.addEventListener('mouseleave', release);
  canvas.addEventListener('touchstart', aimTouch, { passive: false });
  canvas.addEventListener('touchmove', aimTouch, { passive: false });
  canvas.addEventListener('touchend', release);
  document.addEventListener('visibilitychange', sync);
  new IntersectionObserver(es => { visible = es[es.length - 1].isIntersecting; sync(); }, { rootMargin: '200px' }).observe(canvas);

  editor.addEventListener('keydown', e => { if (e.key === 'Tab') { e.preventDefault(); insert('    '); } });
  editor.addEventListener('paste', e => { e.preventDefault(); insert(e.clipboardData.getData('text')); });
  editor.addEventListener('input', () => { source = clean(editor.innerText); if (gl) build(); });
});
