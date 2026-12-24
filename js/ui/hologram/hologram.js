/**
 * The holographic figure: assets/body.bin drawn with WebGL 2, no library. It draws only when something changes.
 * Drag or arrow keys turn it, a tap picks a muscle.
 */
import { h } from '../dom.js';
import { BODY_FRAGMENT, BODY_VERTEX, RING_FRAGMENT, RING_VERTEX } from './shaders.js';

const STRIDE = 12;
const FOV = (24 * Math.PI) / 180;
const CENTER_Y = 0.885;
const FIT = { width: 0.98, height: 1.98 }; // meters that must stay in view
const TURN_MS = 700;
const LEVEL_MS = 600;
const REACH_PX = 26; // how far from a muscle a tap still counts
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const ease = (t) => 1 - (1 - t) ** 3;

let file; // one download for the session
function loadBody() {
  file ??= fetch(new URL('../../../assets/body.bin', import.meta.url)).then(async (res) => {
    if (!res.ok) throw new Error(`body.bin: ${res.status}`);
    const buffer = await res.arrayBuffer();
    const [vertices, indices] = new Uint32Array(buffer, 0, 2);
    return { vertices, indices, points: new Uint8Array(buffer, 8, vertices * STRIDE), faces: new Uint16Array(buffer, 8 + vertices * STRIDE, indices) };
  });
  file.catch(() => { file = undefined; }); // try again next time
  return file;
}

function program(gl, vertex, fragment) {
  const p = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(p, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) || 'The figure could not be drawn.');
  return { p, at: (name) => gl.getUniformLocation(p, name) };
}

/** Two circles and a tick every five degrees, with longer ones in front, behind and at the sides. */
function ringPoints() {
  const out = [];
  const point = (deg, r, a) => { const t = (deg * Math.PI) / 180; out.push(Math.sin(t) * r, 0.002, Math.cos(t) * r, a); };
  for (let deg = 0; deg < 360; deg += 5) {
    for (const [r, a] of [[0.36, 0.5], [0.44, 0.22]]) { point(deg, r, a); point(deg + 5, r, a); }
    point(deg, 0.375, 0.4);
    point(deg, deg % 90 === 0 ? 0.43 : deg % 15 === 0 ? 0.405 : 0.388, 0.4);
  }
  for (const deg of [-3, 3]) { point(0, 0.475, 0.9); point(deg, 0.45, 0.9); } // an arrow: this is the front
  return new Float32Array(out);
}

const rgb = (name) => {
  const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
};

/**
 * @param {{ onPick?: (muscle: number) => void, label: string }} o onPick: the muscle number, 0 for none
 * @returns {{ el: HTMLElement, ready: Promise<boolean>, setLevels: (levels: number[]) => void, select: (muscle: number) => void,
 *   turnTo: (degrees: number) => void, turned: (cb: (degrees: number) => void) => void, dispose: () => void }}
 *   ready resolves to false when this browser cannot draw it. levels: 0 to 1 by muscle number.
 */
export function hologram({ onPick, label }) {
  const canvas = h('canvas', { class: 'holo-canvas', tabindex: '0', role: 'img', 'aria-label': label });
  const el = h('div', { class: 'holo' }, canvas);
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true });
  const view = new Float32Array(16);
  const projection = new Float32Array(16);
  let [yaw, tilt, spin] = [-0.42, 0.05, 0];
  let levels = new Float32Array(21);
  let [body, scene, frame, turn, fade, selected, dead] = [null, null, 0, null, null, 0, false];
  let onTurn = () => {};

  function build() {
    const make = (target, data) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); };
    const solid = program(gl, BODY_VERTEX, BODY_FRAGMENT);
    const line = program(gl, RING_VERTEX, RING_FRAGMENT);
    const figure = gl.createVertexArray();
    gl.bindVertexArray(figure);
    make(gl.ARRAY_BUFFER, body.points);
    make(gl.ELEMENT_ARRAY_BUFFER, body.faces);
    gl.vertexAttribPointer(0, 3, gl.SHORT, false, STRIDE, 0);
    gl.vertexAttribPointer(1, 3, gl.BYTE, true, STRIDE, 6);
    gl.vertexAttribPointer(2, 1, gl.UNSIGNED_BYTE, false, STRIDE, 9);
    gl.vertexAttribPointer(3, 1, gl.UNSIGNED_BYTE, true, STRIDE, 10);
    for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);
    const ring = gl.createVertexArray();
    const points = ringPoints();
    gl.bindVertexArray(ring);
    make(gl.ARRAY_BUFFER, points);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);
    scene = { solid, line, figure, ring, ringCount: points.length / 4, glow: rgb('--cyan'), shell: rgb('--chart-muted'), hot: rgb('--text-1') };
  }

  /** Column-major matrices. Positions are stored in tenths of a millimeter; `unit` brings them to meters. */
  function look(unit) {
    const [w, ht] = [canvas.width, canvas.height];
    const f = 1 / Math.tan(FOV / 2);
    const distance = Math.max(FIT.height, (FIT.width * ht) / w) / 2 * f + 0.35;
    const [cy, sy, cx, sx] = [Math.cos(yaw), Math.sin(yaw), Math.cos(tilt), Math.sin(tilt)];
    view.set([cy * unit, sx * sy * unit, -cx * sy * unit, 0, 0, cx * unit, sx * unit, 0, sy * unit, -sx * cy * unit, cx * cy * unit, 0, 0, -CENTER_Y * cx, -CENTER_Y * sx - distance, 1]);
    const [near, far] = [distance - 1.2, distance + 1.2];
    projection.set([(f * ht) / w, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
  }

  function resize() {
    const scale = Math.min(devicePixelRatio || 1, 2);
    const [w, ht] = [Math.round(canvas.clientWidth * scale), Math.round(canvas.clientHeight * scale)];
    if (w && ht && (canvas.width !== w || canvas.height !== ht)) { canvas.width = w; canvas.height = ht; }
    return w > 0 && ht > 0;
  }

  function draw(now) {
    frame = 0;
    if (dead || !scene || gl.isContextLost() || !resize()) return;
    if (turn) {
      const t = Math.min(1, (now - turn.start) / TURN_MS);
      yaw = turn.from + (turn.to - turn.from) * ease(t);
      tilt = turn.tilt + (0.05 - turn.tilt) * ease(t);
      if (t === 1) turn = null;
    } else if (Math.abs(spin) > 0.0004) {
      yaw += spin;
      spin *= 0.93;
    } else spin = 0;
    if (fade) {
      const t = Math.min(1, (now - fade.start) / LEVEL_MS);
      levels = fade.to.map((v, i) => fade.from[i] + (v - fade.from[i]) * ease(t));
      if (t === 1) fade = null;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const { solid, line } = scene;
    look(1);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(line.p);
    gl.uniformMatrix4fv(line.at('u_view'), false, view);
    gl.uniformMatrix4fv(line.at('u_projection'), false, projection);
    gl.uniform3fv(line.at('u_glow'), scene.glow);
    gl.bindVertexArray(scene.ring);
    gl.drawArrays(gl.LINES, 0, scene.ringCount);

    look(0.0001);
    gl.useProgram(solid.p);
    gl.uniformMatrix4fv(solid.at('u_view'), false, view);
    gl.uniformMatrix4fv(solid.at('u_projection'), false, projection);
    gl.uniform1fv(solid.at('u_level'), levels);
    gl.uniform1f(solid.at('u_selected'), selected);
    gl.uniform3fv(solid.at('u_glow'), scene.glow);
    gl.uniform3fv(solid.at('u_shell'), scene.shell);
    gl.uniform3fv(solid.at('u_hot'), scene.hot);
    gl.uniform1f(solid.at('u_line'), 0.052);
    gl.bindVertexArray(scene.figure);
    gl.enable(gl.CULL_FACE);
    const pass = (side, strength) => { gl.cullFace(side); gl.uniform1f(solid.at('u_strength'), strength); gl.drawElements(gl.TRIANGLES, body.indices, gl.UNSIGNED_SHORT, 0); };
    pass(gl.FRONT, 0.22); // the far side, showing through
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.colorMask(false, false, false, false);
    pass(gl.BACK, 1); // depth first, so an arm in front hides the ribs behind it
    gl.colorMask(true, true, true, true);
    pass(gl.BACK, 1);
    gl.disable(gl.CULL_FACE);
    onTurn((((yaw * 180) / Math.PI) % 360 + 360) % 360);
    if (turn || fade || spin) redraw();
  }
  function redraw() { if (!frame && !dead) frame = requestAnimationFrame(draw); }

  /** The muscle nearest the eye around a point of the canvas, 0 when the tap missed the body. */
  function pick(x, y) {
    if (!scene || !resize()) return 0;
    look(0.0001);
    const data = new DataView(body.points.buffer, body.points.byteOffset, body.points.byteLength);
    const [w, ht] = [canvas.clientWidth, canvas.clientHeight];
    let [best, muscle] = [Infinity, 0];
    for (let i = 0; i < body.vertices; i++) {
      const o = i * STRIDE;
      const [px, py, pz] = [data.getInt16(o, true), data.getInt16(o + 2, true), data.getInt16(o + 4, true)];
      const ez = view[2] * px + view[6] * py + view[10] * pz + view[14];
      const sx = ((projection[0] * (view[0] * px + view[4] * py + view[8] * pz)) / -ez + 1) * 0.5 * w;
      const sy = (1 - (projection[5] * (view[1] * px + view[5] * py + view[9] * pz + view[13])) / -ez) * 0.5 * ht;
      const off = Math.hypot(sx - x, sy - y);
      if (off > REACH_PX) continue;
      // Skin gives way to a muscle beside it; the far side of the body never wins.
      const score = -ez * 100 + off * 0.35 + (data.getUint8(o + 9) ? 0 : 5);
      if (score < best) { best = score; muscle = data.getUint8(o + 9); }
    }
    return muscle;
  }

  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, mouse: e.pointerType === 'mouse' };
    [turn, spin] = [null, 0];
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag?.id) return;
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
    Object.assign(drag, { x: e.clientX, y: e.clientY, moved: drag.moved + Math.abs(dx) + Math.abs(dy) });
    spin = dx * 0.009;
    yaw += spin;
    if (drag.mouse) tilt = Math.max(-0.5, Math.min(0.5, tilt + dy * 0.005)); // on a phone, up and down scrolls the page
    drag.at = e.timeStamp;
    redraw();
    // Hold still under the finger: only letting go sets it spinning.
    drag.spin = spin;
    spin = 0;
  });
  const release = (e, tapped) => {
    if (e.pointerId !== drag?.id) return;
    const { moved, at, spin: last } = drag;
    drag = null;
    if (tapped && moved < 6) {
      const box = canvas.getBoundingClientRect();
      onPick?.(pick(e.clientX - box.left, e.clientY - box.top));
    } else if (last && e.timeStamp - at < 60 && !calm.matches) { spin = Math.max(-0.12, Math.min(0.12, last)); redraw(); }
  };
  canvas.addEventListener('pointerup', (e) => release(e, true));
  canvas.addEventListener('pointercancel', (e) => release(e, false));
  canvas.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: -0.26, ArrowRight: 0.26 }[e.key];
    if (!by) return;
    e.preventDefault();
    [turn, spin] = [null, 0];
    yaw += by;
    redraw();
  });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); scene = null; });
  canvas.addEventListener('webglcontextrestored', () => { if (body && !dead) { build(); redraw(); } });
  const watcher = new ResizeObserver(redraw);
  watcher.observe(canvas);

  const ready = !gl ? Promise.resolve(false) : loadBody().then((loaded) => {
    if (dead) return false;
    body = loaded;
    build();
    redraw();
    return true;
  }).catch((err) => { console.error('The figure could not be drawn', err); return false; });

  return {
    el, ready,
    setLevels(next) {
      const to = Float32Array.from({ length: 21 }, (_, i) => next[i] ?? 0);
      if (calm.matches) { levels = to; fade = null; } else fade = { from: levels, to, start: performance.now() };
      redraw();
    },
    select(muscle) { selected = muscle; redraw(); },
    turnTo(degrees) {
      const target = (degrees * Math.PI) / 180;
      const full = Math.PI * 2;
      const by = ((target - yaw) % full + full * 1.5) % full - Math.PI; // the short way round
      spin = 0;
      if (calm.matches) { yaw += by; tilt = 0.05; } else turn = { from: yaw, to: yaw + by, tilt, start: performance.now() };
      redraw();
    },
    turned(cb) { onTurn = cb; },
    dispose() {
      dead = true;
      cancelAnimationFrame(frame);
      watcher.disconnect();
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
