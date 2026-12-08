/* Hasta Sesi — original vanilla WebGL aurora, inspired by the visual motion
   of React Bits Aurora; independent shader and implementation. */
const VERTEX = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0., 1.); }`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform vec2 pointer;
out vec4 outColor;
float ribbon(float distanceToRidge, float width) {
  float q=distanceToRidge / width;
  return exp(-q*q);
}
void main() {
  vec2 uv=gl_FragCoord.xy/resolution;
  float x=uv.x, y=uv.y;
  float t=time*.30;
  // Wide, gently curving ribbons that shift and bend toward the pointer.
  float px=pointer.x*.18;
  float py=pointer.y*.10;
  float ridge=.79+py
      + .108*sin(x*6.9+t+px*2.6)
      + .042*sin(x*15.2-t*.77+px*3.0);
  ridge+=.065*pointer.y*ribbon(x-(.5+pointer.x*.46),.28);
  float d=y-ridge;
  float curtain=ribbon(d,.17)*(.68+.32*sin(x*9.0+t)*sin(x*9.0+t));
  float threads=ribbon(d-.034,.017)*.50+ribbon(d+.034,.026)*.34;
  float second=ribbon(y-ridge+.16+.042*sin(x*8.0+t*.8),.10);
  vec3 base=vec3(.022,.075,.060);
  vec3 emerald=vec3(.035,.56,.31);
  vec3 mint=vec3(.36,.96,.60);
  vec3 teal=vec3(.015,.33,.25);
  float gradient=.5+.5*sin(x*6.0+t*.55+px);
  vec3 c=base+mix(emerald,mint,gradient)*curtain*.49
     + mix(teal,mint,gradient)*threads*.47 + teal*second*.25;
  // Keep central copy and lower screen calm and readable.
  c*=.78+.22*smoothstep(.18,.73,y);
  c+=vec3(.014,.048,.031)*ribbon(y-.27,.38);
  outColor=vec4(c,1.0);
}`;
export function mountAurora(host) {
  if (!(host instanceof HTMLElement)) throw new TypeError("Aurora host must be an element");
  host.classList.add("hs-aurora");
  host.setAttribute("aria-hidden", "true");
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  const canvas = document.createElement("canvas");
  canvas.className = "hs-aurora-canvas";
  canvas.setAttribute("aria-hidden", "true");
  host.append(canvas);

  let disposed = false, gl = null, program = null, buffer = null, vao = null, vertex = null, fragment = null;
  let raf = 0, resizeRaf = 0, resizeObserver = null, running = false;
  let targetX = 0, targetY = 0, x = 0, y = 0, elapsed = 0, last = 0;
  let uniforms = null;
  let cachedRect = { left: 0, top: 0, width: 0, height: 0 };
  let lastW = 0, lastH = 0;
  // Olcume dayali adaptif DPR (gorunumu bozmadan yavas GPU'larda akiciligi korur)
  let dprScale = 1.0;
  let emaFrameMs = 16.0;
  let slowFrames = 0;
  let fastFrames = 0;

  const compile = (kind, source) => {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(message);
    }
    return shader;
  };

  function resize() {
    if (!gl || disposed) return;
    const rect = host.getBoundingClientRect();
    cachedRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    const dpr = Math.min(window.devicePixelRatio || 1, 1.35) * dprScale;
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (w !== lastW || h !== lastH) {
      lastW = w;
      lastH = h;
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
      if (uniforms) gl.uniform2f(uniforms.resolution, w, h);
    }
  }

  function scheduleResize() {
    if (disposed || resizeRaf) return;
    resizeRaf = window.requestAnimationFrame(() => {
      resizeRaf = 0;
      resize();
      if (media.matches) draw();
    });
  }

  function draw() {
    if (!gl || !program || disposed) return;
    gl.uniform1f(uniforms.time, elapsed);
    gl.uniform2f(uniforms.pointer, x, y);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function adaptResolution(rawDtMs) {
    if (rawDtMs <= 0 || rawDtMs > 250) return;
    emaFrameMs = emaFrameMs * 0.9 + rawDtMs * 0.1;
    if (emaFrameMs > 22 && dprScale > 0.75) {
      slowFrames++;
      fastFrames = 0;
      if (slowFrames >= 30) {
        slowFrames = 0;
        dprScale = Math.max(0.75, +(dprScale - 0.125).toFixed(3));
        resize();
      }
    } else if (emaFrameMs < 17.5 && dprScale < 1.0) {
      fastFrames++;
      slowFrames = 0;
      if (fastFrames >= 90) {
        fastFrames = 0;
        dprScale = Math.min(1.0, +(dprScale + 0.125).toFixed(3));
        resize();
      }
    } else {
      slowFrames = 0;
      fastFrames = 0;
    }
  }

  function frame(now) {
    if (disposed || !running) return;
    const rawDtMs = last ? (now - last) : 0;
    const dt = last ? Math.min(rawDtMs / 1000, 0.06) : 0;
    last = now;
    if (rawDtMs > 0) adaptResolution(rawDtMs);
    elapsed += dt;
    const ease = 1 - Math.exp(-dt * 7);
    x += (targetX - x) * ease;
    y += (targetY - y) * ease;
    draw();
    raf = window.requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    window.cancelAnimationFrame(raf);
    raf = 0;
    last = 0;
  }

  function sync() {
    if (disposed || !gl || !program) return;
    stop();
    if (media.matches) {
      x = targetX = y = targetY = 0;
      elapsed = 0;
      draw();
      return;
    }
    if (!document.hidden) {
      running = true;
      raf = window.requestAnimationFrame(frame);
    }
  }

  function pointerMove(e) {
    if (disposed || media.matches || e.pointerType === "touch") return;
    // Onbelleklenmis rect kullanilir; her mousemove'da layout hesaplanmaz.
    if (!cachedRect.width || !cachedRect.height) return;
    targetX = Math.max(-1, Math.min(1, ((e.clientX - cachedRect.left) / cachedRect.width) * 2 - 1));
    targetY = Math.max(-1, Math.min(1, 1 - ((e.clientY - cachedRect.top) / cachedRect.height) * 2));
  }

  function resetPointer() { targetX = targetY = 0; }
  function lost(e) { e.preventDefault(); destroy(); }

  function destroy() {
    if (disposed) return;
    disposed = true;
    stop();
    if (resizeRaf) { window.cancelAnimationFrame(resizeRaf); resizeRaf = 0; }
    resizeObserver?.disconnect();
    window.removeEventListener("pointermove", pointerMove);
    window.removeEventListener("blur", resetPointer);
    window.removeEventListener("resize", scheduleResize);
    document.removeEventListener("visibilitychange", sync);
    media.removeEventListener("change", sync);
    canvas.removeEventListener("webglcontextlost", lost);
    if (gl) {
      if (buffer) gl.deleteBuffer(buffer);
      if (vao) gl.deleteVertexArray(vao);
      if (program) gl.deleteProgram(program);
      if (vertex) gl.deleteShader(vertex);
      if (fragment) gl.deleteShader(fragment);
    }
    canvas.remove();
  }

  try {
    gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
    if (!gl) { destroy(); return destroy; }
    vertex = compile(gl.VERTEX_SHADER, VERTEX);
    fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const location = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    uniforms = {
      resolution: gl.getUniformLocation(program, "resolution"),
      time: gl.getUniformLocation(program, "time"),
      pointer: gl.getUniformLocation(program, "pointer"),
    };
    canvas.addEventListener("webglcontextlost", lost);
    window.addEventListener("pointermove", pointerMove, { passive: true });
    window.addEventListener("blur", resetPointer);
    window.addEventListener("resize", scheduleResize, { passive: true });
    document.addEventListener("visibilitychange", sync);
    media.addEventListener("change", sync);
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(scheduleResize);
      resizeObserver.observe(host);
    }
    resize();
    draw();
    sync();
  } catch (error) {
    console.warn("Aurora: statik arka plan kullanılıyor.", error);
    destroy();
  }
  return destroy;
}
