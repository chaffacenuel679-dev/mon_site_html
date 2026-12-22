// Engrenage du hero en 3D (WebGL, sans bibliothèque).
// Le dessin SVG se trace d'abord à plat, puis les deux roues prennent du volume :
// leurs dents sont l'extrusion exacte du profil du SVG. La projection est orthographique,
// comme en dessin technique : les traits d'axe et les cotes suivent donc l'inclinaison avec une simple matrice.
// Sans WebGL, le dessin animé d'origine reste affiché.

const VIEW = { w: 600, h: 560, cx: 310, cy: 290 };   // repère du SVG et centre de rotation
const HALF = 30;                                     // demi-largeur des dents (unités du dessin)
const REST = { yaw: -0.56, pitch: 0.42 };            // inclinaison au repos (radians)
const SPIN = 2 * Math.PI / 40;                       // roue de 20 dents : un tour en 40 s
const TEETH = [20, 12];

// rim : bord intérieur de la jante ; hub : moyeu ; bore : alésage ; key : [demi-largeur, hauteur] de la rainure de clavette
const GEARS = [
  { sel: '.gear-a', x: 240, y: 236, rim: 106, hub: 48, bore: 20, key: [6, 27], holes: { r: 15, d: 77 } },
  { sel: '.gear-b', x: 421.2, y: 367.7, rim: 55, hub: 28, bore: 13, key: [4, 18], holes: { r: 0, d: 0 } }
];

const VERT = `
attribute vec3 p; attribute vec3 n; attribute float part;
uniform mat3 view; uniform vec2 centre; uniform float turn, bias;
varying vec3 vn; varying vec3 vp; varying vec3 vt; varying vec2 vw; varying float vpart; varying float vface;
void main() {
  float c = cos(turn), s = sin(turn);
  vec3 q = vec3(c * p.x - s * p.y + centre.x, s * p.x + c * p.y + centre.y, p.z);
  vec3 w = view * q;
  vn = view * vec3(c * n.x - s * n.y, s * n.x + c * n.y, n.z);
  vt = view * vec3(-c * p.y - s * p.x, -s * p.y + c * p.x, 0.0);   // direction des stries de tournage
  vp = p; vw = w.xy; vpart = part; vface = abs(n.z);
  gl_Position = vec4((w.x + ${VIEW.cx}.0) / 300.0 - 1.0, 1.0 - (w.y + ${VIEW.cy}.0) / 280.0, -w.z / 500.0 - bias, 1.0);
}`;

// part : 0 = surface pleine, 1 = voile percé de trous, 2 = moyeu et alésage entaillés par la rainure
const FRAG = `
precision highp float;
uniform vec3 color; uniform vec3 key; uniform vec2 holes; uniform float flat_, alpha;
varying vec3 vn; varying vec3 vp; varying vec3 vt; varying vec2 vw; varying float vpart; varying float vface;
void main() {
  if (vpart > 1.5 && abs(vp.x) < key.x && vp.y < 0.0 && vp.y > -key.y) discard;
  if (vpart > 0.5 && vpart < 1.5 && holes.x > 0.0) {
    for (int i = 0; i < 3; i++) {
      float a = 2.0943951 * float(i) - 1.5707963;
      if (distance(vp.xy, holes.y * vec2(cos(a), sin(a))) < holes.x) discard;
    }
  }
  if (flat_ > 0.5) { gl_FragColor = vec4(color * alpha, alpha); return; }
  vec3 N = normalize(vn);
  // Lumières fixes (y vers le bas) : principale en haut à gauche, appoint à droite
  vec3 L = normalize(vec3(-0.5, -0.75, 0.75)), F = normalize(vec3(0.9, 0.25, 0.35));
  float d = max(dot(N, L), 0.0), f = max(dot(N, F), 0.0);
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float plane = step(0.5, vface);
  float s = pow(max(dot(N, H), 0.0), 40.0) * (1.0 - plane);
  // Faces dressées au tour : reflet en éventail, comme sur un disque de métal brossé
  float t = dot(normalize(vt), H);
  float eventail = plane * pow(max(1.0 - t * t, 0.0), 9.0);
  float degrade = 0.94 - dot(vw, vec2(0.35, 0.9)) / 1500.0;   // lumière plus forte en haut à gauche
  vec3 c = color * (0.30 + mix(0.62, 0.34, plane) * d + 0.26 * f) * degrade + mix(color, vec3(1.0), 0.45) * (0.34 * s + 0.34 * eventail);
  gl_FragColor = vec4(c * alpha, alpha);
}`;

function profileOf(svg, g) {
  const nums = svg.querySelector(`${g.sel} .gear`).getAttribute('d').match(/-?[\d.]+/g).map(Number);
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    const q = [nums[i] - g.x, nums[i + 1] - g.y], last = pts[pts.length - 1];
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 0.05) pts.push(q);
  }
  if (Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 0.05) pts.pop();
  return pts;
}

function build(g, outline) {
  const tri = [], line = [];
  const v = (p, n, part) => tri.push(p[0], p[1], p[2], n[0], n[1], n[2], part);
  const quad = (a, b, c, d, na, nb, part = 0) => { v(a, na, part); v(b, nb, part); v(c, nb, part); v(a, na, part); v(c, nb, part); v(d, na, part); };
  const seg = (a, b) => line.push(...a, 0, 0, 1, 0, ...b, 0, 0, 1, 0);
  const N = outline.length;
  const dir = outline.map(([x, y]) => { const r = Math.hypot(x, y); return [x / r, y / r]; });
  const at = (i, r, z) => [dir[i][0] * r, dir[i][1] * r, z];

  // Normales des flancs : lissées sur les courbes, franches sur les arêtes
  const area = outline.reduce((s, p, i) => { const q = outline[(i + 1) % N]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
  const flanc = outline.map((p, i) => {   // sens de parcours connu : normales vers l'extérieur
    const q = outline[(i + 1) % N], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1, s = area > 0 ? 1 : -1;
    return [s * dy / l, -s * dx / l, 0];
  });
  const mix = (a, b) => {
    if (a[0] * b[0] + a[1] * b[1] < 0.8) return null;
    const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y); return [x / l, y / l, 0];
  };

  const web = HALF * 0.42, hubZ = HALF * 1.12;
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N, a = outline[i], b = outline[j], n = flanc[i];
    const na = mix(flanc[(i + N - 1) % N], n) || n, nb = mix(n, flanc[j]) || n;
    quad([a[0], a[1], HALF], [b[0], b[1], HALF], [b[0], b[1], -HALF], [a[0], a[1], -HALF], na, nb);
    const wi = [dir[i][0], dir[i][1], 0], wj = [dir[j][0], dir[j][1], 0], ii = wi.map(t => -t), jj = wj.map(t => -t);
    for (const s of [1, -1]) {
      const nz = [0, 0, s];
      quad([a[0], a[1], s * HALF], [b[0], b[1], s * HALF], at(j, g.rim, s * HALF), at(i, g.rim, s * HALF), nz, nz);
      quad(at(i, g.rim, s * HALF), at(j, g.rim, s * HALF), at(j, g.rim, s * web), at(i, g.rim, s * web), ii, jj);
      quad(at(i, g.rim, s * web), at(j, g.rim, s * web), at(j, g.hub, s * web), at(i, g.hub, s * web), nz, nz, 1);
      quad(at(i, g.hub, s * web), at(j, g.hub, s * web), at(j, g.hub, s * hubZ), at(i, g.hub, s * hubZ), wi, wj);
      quad(at(i, g.hub, s * hubZ), at(j, g.hub, s * hubZ), at(j, g.bore, s * hubZ), at(i, g.bore, s * hubZ), nz, nz, 2);
      seg([a[0], a[1], s * HALF], [b[0], b[1], s * HALF]);
      seg(at(i, g.rim, s * HALF), at(j, g.rim, s * HALF));
      seg(at(i, g.hub, s * hubZ), at(j, g.hub, s * hubZ));
    }
    quad(at(i, g.bore, hubZ), at(j, g.bore, hubZ), at(j, g.bore, -hubZ), at(i, g.bore, -hubZ), ii, jj, 2);
  }
  // Rainure de clavette : fond et deux joues
  const [k, h] = g.key, y0 = -Math.sqrt(g.bore ** 2 - k ** 2);
  quad([-k, -h, hubZ], [k, -h, hubZ], [k, -h, -hubZ], [-k, -h, -hubZ], [0, 1, 0], [0, 1, 0]);
  for (const s of [1, -1]) quad([s * k, y0, hubZ], [s * k, -h, hubZ], [s * k, -h, -hubZ], [s * k, y0, -hubZ], [-s, 0, 0], [-s, 0, 0]);
  // Parois des trous d'allègement
  for (let t = 0; g.holes.r && t < 3; t++) {
    const a0 = t * 2 * Math.PI / 3 - Math.PI / 2, x = g.holes.d * Math.cos(a0), y = g.holes.d * Math.sin(a0), M = 36;
    for (let m = 0; m < M; m++) {
      const [c1, s1, c2, s2] = [m, m + 1].flatMap(q => [Math.cos(q * 2 * Math.PI / M), Math.sin(q * 2 * Math.PI / M)]), r = g.holes.r;
      const p1 = [x + r * c1, y + r * s1], p2 = [x + r * c2, y + r * s2];
      quad([...p1, web], [...p2, web], [...p2, -web], [...p1, -web], [-c1, -s1, 0], [-c2, -s2, 0]);
      seg([...p1, web], [...p2, web]);
    }
  }
  return { tri: new Float32Array(tri), line: new Float32Array(line) };
}

const ease = t => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);

export function initGears3D(figure, { reduceMotion = false } = {}) {
  const svg = figure?.querySelector('svg.blueprint');
  if (!svg) return false;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) return false;

  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(program, sh);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { console.warn('Engrenages 3D :', gl.getProgramInfoLog(program)); return false; }
  gl.useProgram(program);
  const U = {}, A = {};
  ['view', 'centre', 'turn', 'bias', 'color', 'key', 'holes', 'flat_', 'alpha'].forEach(n => { U[n] = gl.getUniformLocation(program, n); });
  ['p', 'n', 'part'].forEach(n => { A[n] = gl.getAttribLocation(program, n); gl.enableVertexAttribArray(A[n]); });
  const buffer = data => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return { b, n: data.length / 7 }; };
  const meshes = GEARS.map(g => { const m = build(g, profileOf(svg, g)); return { tri: buffer(m.tri), line: buffer(m.line) }; });
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  canvas.className = 'gears-canvas';
  const stage = document.createElement('div');
  stage.className = 'gears-stage';
  svg.before(stage); stage.append(canvas, svg);
  const inclined = [...svg.querySelectorAll('.axis, .dim')];

  // Couleurs lues dans le CSS : elles suivent la palette choisie par le visiteur
  let colors;
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = name => {
    probe.fillStyle = getComputedStyle(figure).getPropertyValue(name).trim() || '#888';
    probe.fillRect(0, 0, 1, 1);
    return [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map(c => c / 255);
  };
  const blend = (a, b, t) => a.map((c, i) => c + (b[i] - c) * t);
  const readColors = () => {
    const stroke = rgb('--h-stroke'), btn = rgb('--h-btn'), base = rgb('--h-g1');
    colors = [{ fill: blend(base, stroke, 0.5), edge: stroke }, { fill: btn, edge: blend(btn, [1, 1, 1], 0.45) }];
  };
  readColors();

  let yaw = 0, pitch = 0, dragYaw = 0, dragPitch = 0, solid = 0, clock = 0, last = 0, begun = null, raf = 0, visible = true, drag = null;

  function frame(now) {
    raf = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    if (begun === null) begun = now;
    const age = (now - begun) / 1000;
    solid = reduceMotion ? 1 : ease(age / 0.9);
    const tilt = reduceMotion ? 1 : ease((age - 0.35) / 1.8);
    if (!reduceMotion) clock += dt * ease((age - 1.4) / 1.2);
    if (!drag) { const back = Math.exp(-dt * 1.6); dragYaw *= back; dragPitch *= back; }   // retour doux après un glissé
    const sway = reduceMotion ? 0 : 1;
    yaw = tilt * (REST.yaw + sway * 0.16 * Math.sin(age * 0.45)) + dragYaw;
    pitch = tilt * (REST.pitch + sway * 0.07 * Math.sin(age * 0.31 + 1)) + dragPitch;
    draw();
    if (!reduceMotion || drag || Math.abs(dragYaw) + Math.abs(dragPitch) > 0.002) request();
  }
  const request = () => { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame); };

  function draw() {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), k = 0.97;
    // Lignes de la rotation (lacet puis tangage), y vers le bas, z vers l'observateur
    const R = [cy, 0, sy, sp * sy, cp, -sp * cy, -cp * sy, sp, cp * cy].map(c => c * k);
    const w = canvas.width, h = canvas.height;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix3fv(U.view, false, [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]]);
    GEARS.forEach((g, i) => {
      gl.uniform2f(U.centre, g.x - VIEW.cx, g.y - VIEW.cy);
      gl.uniform1f(U.turn, (i ? -1 : 1) * clock * SPIN * TEETH[0] / TEETH[i]);
      gl.uniform3f(U.key, g.key[0], g.key[1], 0);
      gl.uniform2f(U.holes, g.holes.r, g.holes.d);
      for (const [mesh, mode, color, flat, alpha, bias] of [
        [meshes[i].tri, gl.TRIANGLES, colors[i].fill, 0, solid, 0],
        [meshes[i].line, gl.LINES, colors[i].edge, 1, 0.55 * solid, 0.002]
      ]) {
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.b);
        gl.vertexAttribPointer(A.p, 3, gl.FLOAT, false, 28, 0);
        gl.vertexAttribPointer(A.n, 3, gl.FLOAT, false, 28, 12);
        gl.vertexAttribPointer(A.part, 1, gl.FLOAT, false, 28, 24);
        gl.uniform3fv(U.color, color); gl.uniform1f(U.flat_, flat); gl.uniform1f(U.alpha, alpha); gl.uniform1f(U.bias, bias);
        gl.drawArrays(mode, 0, mesh.n);
      }
    });
    // Axes et cotes : même projection, dans le plan de la face avant
    const z = HALF * Math.min(1, solid), { cx, cy: oy } = VIEW;
    const m = [R[0], R[3], R[1], R[4], cx + R[2] * z - R[0] * cx - R[1] * oy, oy + R[5] * z - R[3] * cx - R[4] * oy];
    inclined.forEach(e => e.setAttribute('transform', `matrix(${m.map(c => c.toFixed(4)).join(' ')})`));
    figure.dataset.yaw = yaw.toFixed(3);
  }

  function resize() {
    const r = svg.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; if (begun !== null) draw(); }
  }

  // Glisser pour faire tourner l'ensemble (vers le haut ou le bas, un doigt continue de faire défiler la page)
  stage.addEventListener('pointerdown', e => {
    if (begun === null || e.button) return;
    drag = { x: e.clientX, y: e.clientY, yaw: dragYaw, pitch: dragPitch };
    stage.setPointerCapture(e.pointerId); stage.classList.add('dragging'); request();
  });
  stage.addEventListener('pointermove', e => {
    if (!drag) return;
    dragYaw = drag.yaw + (e.clientX - drag.x) * 0.009;
    dragPitch = Math.max(-1.1, Math.min(0.75, drag.pitch - (e.clientY - drag.y) * 0.007));
    request();
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t => stage.addEventListener(t, () => { drag = null; last = 0; stage.classList.remove('dragging'); request(); }));

  // Contexte perdu (mémoire du téléphone saturée) : retour au dessin d'origine
  canvas.addEventListener('webglcontextlost', () => {
    cancelAnimationFrame(raf); visible = false; observer.disconnect();
    figure.classList.remove('is-3d'); canvas.remove();
    inclined.forEach(e => e.removeAttribute('transform'));
  });
  document.addEventListener('palettechange', () => { readColors(); if (begun !== null && !raf) draw(); });
  document.addEventListener('visibilitychange', () => { last = 0; request(); });
  new ResizeObserver(resize).observe(svg);
  resize();

  let started = false;
  const start = () => { if (started) return; started = true; figure.classList.add('is-3d'); request(); };
  const observer = new IntersectionObserver(([e]) => { visible = e.isIntersecting; last = 0; if (started) request(); });
  observer.observe(figure);
  setTimeout(start, reduceMotion ? 0 : 2600);   // quand le tracé du dessin est terminé
  return true;
}
