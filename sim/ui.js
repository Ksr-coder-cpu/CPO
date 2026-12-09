/* CPO 광 정렬 시뮬레이션 - 화면 */
(function () {
  'use strict';
  const { Sim, GOALS } = window.CPOSim;
  const $ = (id) => document.getElementById(id);
  const REC = !!window.__REC;
  const fmt = (v, d) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(d);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const FONT = '"Nanum Gothic","Malgun Gothic","Apple SD Gothic Neo",sans-serif';
  const COL = { text: '#E8EEFF', muted: '#8FA3CC', amber: '#F2A93B', blue: '#6E8FD6', sky: '#AFCAFF', green: '#3DDC97', red: '#FF6B5E', uv: '#B07CFF', line: '#21386F' };

  const PH = {
    idle: ['대기', '시작을 누르면 다섯 단계의 자동 정렬을 실행합니다'],
    vision: ['1단계 비전 대략 정렬', '카메라로 광섬유와 칩 위치를 보고 수십 µm 이내로 접근'],
    search: ['2단계 나선형 탐색', '나선을 그리며 움직여 빛이 처음 잡히는 지점을 찾음'],
    fine: ['3단계 미세 조정', '더 밝은 쪽으로 이동하고, 더 밝아지지 않으면 스텝을 절반으로 줄임'],
    cure: ['4단계 UV 경화', '접착제를 나눠 굳히고, 굳는 동안 틀어진 만큼 다시 맞춤'],
    verify: ['5단계 검증', '최종 광출력과 위치 변화를 측정해 기록'],
    done: ['완료', '정렬과 고정이 끝났습니다'],
    error: ['정지', '탐색 범위 안에서 빛을 찾지 못해 작업자를 호출했습니다'],
    estop: ['비상정지', '모든 축을 멈추고 UV를 차단했습니다'],
  };
  const ORDER = ['vision', 'search', 'fine', 'cure', 'verify'];

  let sim, T = 0, speed = 1, paused = false, doneAt = null, pressAt = null, lastMixTarget = 0;
  const cam = { mix: 0, yawO: 0.8, pitchO: 0.38, scaleO: 1.55, cO: [0, 80, 5], yawM: 0.9, pitchM: 0.38, scaleM: 0.35, cM: [0, 0, -15] };
  const mapv = { cx: 0, cy: 0, H: 50 };

  function newSim() {
    const seed = clamp(parseInt($('seed').value, 10) || 1, 1, 9999);
    const sc = $('scenario').value;
    sim = new Sim(seed, sc === 'nocomp' ? { cureCompensation: false } : sc === 'nolight' ? { laserOn: false } : {});
    doneAt = null; paused = false; mapv.cx = 0; mapv.cy = 0; mapv.H = 50; shownLog = -1; shownPhase = '';
    $('bPause').textContent = '일시정지'; $('bStart').textContent = '시작';
    $('banner').style.opacity = 0;
  }

  // ---------------------------------------------------------------- 3D (직교 투영)
  function basis(v) {
    const sy = Math.sin(v.yaw), cy = Math.cos(v.yaw), sp = Math.sin(v.pitch), cp = Math.cos(v.pitch);
    v.c = [sy * cp, sp, -cy * cp]; v.r = [-cy, 0, -sy]; v.u = [-sy * sp, cp, cy * sp];
    return v;
  }
  function P3(v, p) {
    const x = p[0] - v.cx, y = p[1] - v.cy, z = p[2] - v.cz;
    return [v.ox + v.scale * (x * v.r[0] + z * v.r[2]), v.oy - v.scale * (x * v.u[0] + y * v.u[1] + z * v.u[2]), x * v.c[0] + y * v.c[1] + z * v.c[2]];
  }
  const LIGHT = [0.36, 0.8, -0.48];
  function shade(col, n) {
    const i = 0.44 + 0.56 * Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]);
    return 'rgb(' + (col[0] * i | 0) + ',' + (col[1] * i | 0) + ',' + (col[2] * i | 0) + ')';
  }
  function poly(g, pts, fill, stroke, lw) {
    g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.closePath();
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw || 1; g.stroke(); }
  }
  const FACES = [[[0, 3, 2, 1], [0, 0, -1]], [[4, 5, 6, 7], [0, 0, 1]], [[0, 1, 5, 4], [0, -1, 0]], [[3, 7, 6, 2], [0, 1, 0]], [[0, 4, 7, 3], [-1, 0, 0]], [[1, 2, 6, 5], [1, 0, 0]]];
  function box(g, v, mn, mx, col) {
    const c = [[mn[0], mn[1], mn[2]], [mx[0], mn[1], mn[2]], [mx[0], mx[1], mn[2]], [mn[0], mx[1], mn[2]], [mn[0], mn[1], mx[2]], [mx[0], mn[1], mx[2]], [mx[0], mx[1], mx[2]], [mn[0], mx[1], mx[2]]].map((p) => P3(v, p));
    for (const f of FACES) {
      const n = f[1];
      if (n[0] * v.c[0] + n[1] * v.c[1] + n[2] * v.c[2] <= 0) continue;
      poly(g, f[0].map((i) => c[i]), shade(col, n), 'rgba(6,12,32,.6)', 1);
    }
  }
  function frustum(g, v, ox, oy, za, ra, zb, rb, col, N) {
    const al = Math.atan2(ra - rb, zb - za), ca = Math.cos(al), sa = Math.sin(al);
    for (let k = 0; k < N; k++) {
      const a0 = 2 * Math.PI * k / N, a1 = 2 * Math.PI * (k + 1) / N, am = (a0 + a1) / 2;
      const n = [Math.cos(am) * ca, Math.sin(am) * ca, sa];
      if (n[0] * v.c[0] + n[1] * v.c[1] + n[2] * v.c[2] <= 0) continue;
      const q = [[ox + ra * Math.cos(a0), oy + ra * Math.sin(a0), za], [ox + ra * Math.cos(a1), oy + ra * Math.sin(a1), za], [ox + rb * Math.cos(a1), oy + rb * Math.sin(a1), zb], [ox + rb * Math.cos(a0), oy + rb * Math.sin(a0), zb]].map((p) => P3(v, p));
      const s = shade(col, n); poly(g, q, s, s, 1);
    }
  }
  function tag(g, x, y, text, color, alpha) {
    g.save(); g.globalAlpha = alpha === undefined ? 1 : alpha;
    g.font = '700 17px ' + FONT; const w = g.measureText(text).width + 20;
    g.fillStyle = 'rgba(7,16,40,.82)'; g.strokeStyle = color || COL.line; g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(x - w / 2, y - 16, w, 32, 8); g.fill(); g.stroke();
    g.fillStyle = COL.text; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y + 1);
    g.restore();
  }
  function leader(g, a, dx, dy, text, color, alpha) {
    if (alpha <= 0.01) return;
    g.save(); g.globalAlpha = alpha; g.strokeStyle = color || COL.sky; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(a[0] + dx, a[1] + dy); g.stroke();
    g.fillStyle = color || COL.sky; g.beginPath(); g.arc(a[0], a[1], 3.5, 0, 7); g.fill(); g.restore();
    tag(g, a[0] + dx, a[1] + dy, text, color, alpha);
  }

  // ---- 장비 전체 (mm 단위, 움직임은 보이도록 과장)
  function drawOverview(g, v) {
    const k = 0.11, sx = sim.pos.x * k, sy = sim.pos.y * k, gapmm = 2 + sim.pos.gap * k, tipZ = 34 - gapmm, dz = 5.3 - gapmm;
    box(g, v, [-235, -16, -200], [235, 0, 205], [30, 40, 70]);
    const B = [
      [[-205, 0, 14], [-187, 200, 32], [52, 64, 100]], [[187, 0, 14], [205, 200, 32], [52, 64, 100]], [[-205, 200, 10], [205, 218, 36], [60, 74, 114]],
      [[-34, 160, 12], [-8, 200, 38], [40, 52, 86]], [[-28, 146, 18], [-14, 160, 32], [18, 24, 44]],
      [[10, 162, 14], [34, 200, 38], [96, 72, 160]], [[16, 150, 20], [28, 162, 32], [150, 116, 230]],
      [[-48, 0, 44], [48, 60, 150], [62, 76, 114]], [[-40, 60, 36], [40, 66, 140], [26, 84, 100]], [[-13, 66, 34], [13, 70.5, 62], [110, 140, 215]],
      [[-24, 0, 160], [24, 32, 196], [70, 86, 126]], [[-24, 0, -188], [24, 38, -150], [156, 108, 40]],
      [[-62, 0, -140], [62, 20, -20], [58, 72, 110]],
      [[-50 + sx, 20, -130 + dz], [50 + sx, 36, -30 + dz], [72, 90, 135]],
      [[-30 + sx, 36, -110 + dz], [30 + sx, 50 + sy, -50 + dz], [88, 108, 158]],
      [[-22 + sx, 50 + sy, -100 + dz], [22 + sx, 62 + sy, -46 + dz], [112, 134, 188]],
      [[-6 + sx, 58 + sy, -46 + dz], [6 + sx, 67.5 + sy, tipZ - 9], [150, 168, 210]],
      [[-1.3 + sx, 67.5 + sy, -150 + dz], [1.3 + sx, 70.5 + sy, tipZ], [242, 190, 90]],
    ];
    const items = B.map((b) => ({ b: b, d: P3(v, [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2, (b[0][2] + b[1][2]) / 2])[2] }));
    items.sort((a, b) => a.d - b.d);
    for (const it of items) box(g, v, it.b[0], it.b[1], it.b[2]);
    // 광섬유 배선
    const lit = sim.P.laserOn && sim.running;
    g.save(); g.lineWidth = 2.5; g.strokeStyle = lit ? 'rgba(242,169,59,.95)' : 'rgba(242,169,59,.45)'; g.lineJoin = 'round';
    let p = [[0, 38, -170], [0, 96, -172], [sx, 96 + sy, -160 + dz], [sx, 69 + sy, -150 + dz]].map((q) => P3(v, q));
    g.beginPath(); g.moveTo(p[0][0], p[0][1]); for (let i = 1; i < p.length; i++) g.lineTo(p[i][0], p[i][1]); g.stroke();
    p = [[0, 69, 62], [0, 69, 150], [0, 60, 176], [0, 32, 178]].map((q) => P3(v, q));
    g.strokeStyle = 'rgba(242,169,59,' + (0.25 + 0.7 * coupled()) + ')';
    g.beginPath(); g.moveTo(p[0][0], p[0][1]); for (let i = 1; i < p.length; i++) g.lineTo(p[i][0], p[i][1]); g.stroke(); g.restore();
    const J = P3(v, [0, 69, 34]);
    // 카메라 시야와 UV
    const cone = (from, rad, rgb, a) => {
      const f = P3(v, from); g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = 'rgba(' + rgb + ',' + a + ')';
      for (let i = 0; i < 20; i++) { const a0 = i / 20 * 6.2832, a1 = (i + 1) / 20 * 6.2832; const q0 = P3(v, [rad * Math.cos(a0), 69, 34 + rad * Math.sin(a0)]), q1 = P3(v, [rad * Math.cos(a1), 69, 34 + rad * Math.sin(a1)]); g.beginPath(); g.moveTo(f[0], f[1]); g.lineTo(q0[0], q0[1]); g.lineTo(q1[0], q1[1]); g.closePath(); g.fill(); }
      g.restore();
    };
    if (sim.phase === 'vision') cone([-21, 146, 25], 34, '175,202,255', 0.035 + 0.02 * Math.sin(T * 9));
    if (sim.uvOn) cone([22, 150, 26], 20, '176,124,255', 0.06);
    if (lit && coupled() > 0.02) { g.save(); g.globalCompositeOperation = 'lighter'; const rg = g.createRadialGradient(J[0], J[1], 0, J[0], J[1], 40); rg.addColorStop(0, 'rgba(255,214,130,' + 0.8 * coupled() + ')'); rg.addColorStop(1, 'rgba(255,214,130,0)'); g.fillStyle = rg; g.fillRect(J[0] - 40, J[1] - 40, 80, 80); g.restore(); }
    // 이름표
    const L = [
      [[-21, 190, 25], -170, -34, '비전 카메라'], [[22, 190, 26], 150, -44, 'UV 경화부'], [[0, 70.5, 50], -190, -74, '광칩'],
      [[sx, 70.5 + sy, tipZ - 26], 96, -112, '광섬유'], [[sx, 62 + sy, -73 + dz], 230, -52, '6축 정밀 스테이지'],
      [[0, 30, -188], 150, 70, '광원'], [[0, 20, 196], -150, 64, '광검출기'],
    ];
    for (let i = 0; i < L.length; i++) {
      const a = sim.phase === 'idle' ? ease((T - 1.0 - i * 0.6) / 0.5) : (sim.phase === 'done' || sim.phase === 'error' || sim.phase === 'estop') ? 1 : 0;
      leader(g, P3(v, L[i][0]), L[i][1], L[i][2], L[i][3], COL.sky, a);
    }
  }
  function coupled() { return clamp(sim.truePower() / (sim.p0 * sim.eta(0, 0, 5)), 0, 1); }

  // ---- 광섬유 끝단 확대 (um 단위, 실제 비율)
  function drawMicro(g, v) {
    const o = sim.offset(), gap = Math.max(o.gap, 0.5), s = v.scale;
    box(g, v, [-340, -300, -60], [340, -190, 480], [40, 50, 82]);
    box(g, v, [-270, -190, 0], [270, 6, 430], [30, 48, 108]);
    // 칩 윗면 패드 (장식)
    g.save();
    for (let i = 0; i < 7; i++) for (const sd of [-1, 1]) {
      const x0 = sd * (70 + 0), z0 = 40 + i * 54;
      poly(g, [[x0 * 1 + sd * 0, 6.2, z0], [x0 + sd * 120, 6.2, z0], [x0 + sd * 120, 6.2, z0 + 30], [x0, 6.2, z0 + 30]].map((q) => P3(v, q)), 'rgba(175,202,255,.13)', 'rgba(175,202,255,.25)', 1);
    }
    g.restore();
    // 도파로: 들어온 빛만큼 밝아짐
    const cp = coupled(), glow = Math.pow(cp, 0.4);
    const w0p = P3(v, [0, 6.3, 0]), w1p = P3(v, [0, 6.3, 430]);
    g.save(); g.lineCap = 'round'; g.strokeStyle = 'rgba(242,169,59,' + (0.14 + 0.86 * glow) + ')'; g.lineWidth = clamp(0.5 * s, 2.5, 9);
    g.shadowColor = '#F2A93B'; g.shadowBlur = 22 * glow; g.beginPath(); g.moveTo(w0p[0], w0p[1]); g.lineTo(w1p[0], w1p[1]); g.stroke(); g.restore();
    // 입구
    const E = P3(v, [0, 0, 0]);
    const er = [[-0.25, -0.11, 0], [0.25, -0.11, 0], [0.25, 0.11, 0], [-0.25, 0.11, 0]].map((q) => P3(v, q));
    if (Math.abs(er[1][0] - er[0][0]) + Math.abs(er[1][1] - er[0][1]) > 7) poly(g, er, '#FFF3D0', '#F2A93B', 1.5);
    else { g.fillStyle = '#FFF3D0'; g.fillRect(E[0] - 3.5, E[1] - 2.5, 7, 5); }
    g.save(); g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1.5; g.setLineDash([4, 4]); g.beginPath(); g.arc(E[0], E[1], Math.max(11, 0.6 * s), 0, 7); g.stroke(); g.restore();
    // 빛: 끝단에서 퍼져 칩 단면에 맺히는 점
    if (sim.P.laserOn && sim.running) {
      const wz = sim.beamRadius(gap), tip = P3(v, [o.dx, o.dy, -gap]);
      const ring = []; for (let i = 0; i < 28; i++) { const a = i / 28 * 6.2832; ring.push(P3(v, [o.dx + wz * Math.cos(a), o.dy + wz * Math.sin(a), 0])); }
      g.save(); g.globalCompositeOperation = 'lighter';
      g.fillStyle = 'rgba(242,169,59,.05)';
      for (let i = 0; i < 28; i++) { const q0 = ring[i], q1 = ring[(i + 1) % 28]; g.beginPath(); g.moveTo(tip[0], tip[1]); g.lineTo(q0[0], q0[1]); g.lineTo(q1[0], q1[1]); g.closePath(); g.fill(); }
      poly(g, ring, 'rgba(242,169,59,.34)', 'rgba(255,224,160,.9)', 1.5);
      const inner = ring.map((q, i) => { const c0 = P3(v, [o.dx, o.dy, 0]); return [c0[0] + (q[0] - c0[0]) * 0.45, c0[1] + (q[1] - c0[1]) * 0.45]; });
      poly(g, inner, 'rgba(255,236,190,.5)', null);
      g.restore();
    }
    // 접착제
    if (sim.adhesive) {
      const m = P3(v, [o.dx * 0.5, o.dy * 0.5 - 1, -gap * 0.5]), R = (gap * 0.5 + 9) * s, c = sim.cureFrac;
      g.save(); const rg = g.createRadialGradient(m[0], m[1], R * 0.1, m[0], m[1], R);
      const col = (a) => 'rgba(' + (lerp(190, 255, c) | 0) + ',' + (lerp(222, 232, c) | 0) + ',' + (lerp(255, 190, c) | 0) + ',' + a + ')';
      rg.addColorStop(0, col(0.10 + 0.22 * c)); rg.addColorStop(0.85, col(0.16 + 0.26 * c)); rg.addColorStop(1, col(0));
      g.fillStyle = rg; g.beginPath(); g.ellipse(m[0], m[1], R, R * 0.86, 0, 0, 7); g.fill(); g.restore();
    }
    // 그리퍼와 광섬유
    box(g, v, [o.dx - 210, o.dy - 70, -gap - 1150], [o.dx - 62.5, o.dy + 70, -gap - 420], [84, 100, 146]);
    frustum(g, v, o.dx, o.dy, -gap - 1600, 62.5, -gap - 70, 62.5, [168, 190, 228], 22);
    frustum(g, v, o.dx, o.dy, -gap - 70, 62.5, -gap, 4, [196, 214, 244], 22);
    box(g, v, [o.dx + 62.5, o.dy - 70, -gap - 1150], [o.dx + 210, o.dy + 70, -gap - 420], [84, 100, 146]);
    if (sim.P.laserOn && sim.running) { const a = P3(v, [o.dx, o.dy, -gap - 1600]), b = P3(v, [o.dx, o.dy, -gap]); g.save(); g.globalCompositeOperation = 'lighter'; g.strokeStyle = 'rgba(242,169,59,.5)'; g.lineWidth = clamp(0.35 * s, 2, 12); g.lineCap = 'round'; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); g.restore(); }
    // UV
    if (sim.uvOn) {
      const j = P3(v, [o.dx * 0.5, o.dy * 0.5, -gap * 0.5]), pulse = 0.75 + 0.25 * Math.sin(T * 22);
      g.save(); g.globalCompositeOperation = 'lighter'; const lg = g.createLinearGradient(0, 0, 0, j[1] + 60);
      lg.addColorStop(0, 'rgba(176,124,255,' + 0.5 * pulse + ')'); lg.addColorStop(1, 'rgba(176,124,255,0.06)'); g.fillStyle = lg;
      g.beginPath(); g.moveTo(j[0] - 120, 0); g.lineTo(j[0] + 200, 0); g.lineTo(j[0] + 130, j[1] + 70); g.lineTo(j[0] - 130, j[1] + 70); g.closePath(); g.fill(); g.restore();
      tag(g, j[0] + 40, 78, 'UV 조사 중', COL.uv, 1);
    }
    // 이름표
    const tipS = P3(v, [o.dx, o.dy + (s > 3 ? 4 : 62), -gap - (s > 3 ? 1 : 200)]);
    leader(g, tipS, 120, -96, '광섬유 끝단', COL.sky, 1);
    leader(g, E, -150, 110, '광칩 입구', COL.amber, 1);
  }

  function scaleBar(g, v, unit) {
    const nice = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
    let L = nice[nice.length - 1]; for (const n of nice) if (n * v.scale >= 90) { L = n; break; }
    const w = L * v.scale, x = 22, y = 700 - 26;
    g.save(); g.strokeStyle = COL.text; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y - 6); g.lineTo(x, y); g.lineTo(x + w, y); g.lineTo(x + w, y - 6); g.stroke();
    g.font = '700 16px ' + FONT; g.fillStyle = COL.text; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillText(L + ' ' + unit, x + w + 10, y + 5); g.restore();
  }

  const c3 = $('c3d'), g3 = c3.getContext('2d');
  const offA = document.createElement('canvas'), offB = document.createElement('canvas');
  offA.width = offB.width = 1180; offA.height = offB.height = 700;
  const gA = offA.getContext('2d'), gB = offB.getContext('2d');
  function render3d() {
    const W = 1180, H = 700;
    const bg = g3.createRadialGradient(W * 0.5, H * 0.45, 60, W * 0.5, H * 0.5, 820);
    bg.addColorStop(0, '#13275A'); bg.addColorStop(1, '#070F26'); g3.fillStyle = bg; g3.fillRect(0, 0, W, H);
    const vO = basis({ ox: W * 0.5, oy: H * 0.56, yaw: cam.yawO, pitch: cam.pitchO, scale: cam.scaleO, cx: cam.cO[0], cy: cam.cO[1], cz: cam.cO[2] });
    const vM = basis({ ox: W * 0.5, oy: H * 0.54, yaw: cam.yawM, pitch: cam.pitchM, scale: cam.scaleM, cx: cam.cM[0], cy: cam.cM[1], cz: cam.cM[2] });
    if (cam.mix < 0.995) { gA.clearRect(0, 0, W, H); drawOverview(gA, vO); g3.globalAlpha = 1 - cam.mix; g3.drawImage(offA, 0, 0); }
    if (cam.mix > 0.005) { gB.clearRect(0, 0, W, H); drawMicro(gB, vM); g3.globalAlpha = cam.mix; g3.drawImage(offB, 0, 0); }
    g3.globalAlpha = 1;
    if (cam.mix > 0.5) scaleBar(g3, vM, 'µm'); else scaleBar(g3, vO, 'mm');
  }

  // ---------------------------------------------------------------- 카메라 연출
  function director(dt) {
    const ph = sim.phase, o = sim.offset(), gp = sim.pos.gap;
    let mix = 0, sO = 1.55, yO = 0.80 + 0.28 * Math.sin(T * 0.21), cO = [0, 80, 5];
    let sM = cam.scaleM, yM = 0.9, pM = 0.38;
    if (ph === 'vision') { const near = gp < 78; mix = near ? 1 : 0; sO = near ? 7 : lerp(1.55, 2.6, ease(sim.t / 2.0)); cO = [0, 74, 20]; sM = 1.1; yM = 0.86; }
    else if (ph === 'search') { mix = 1; sM = 5.0; yM = 0.84 + 0.09 * Math.sin(T * 0.6); }
    else if (ph === 'fine') { mix = 1; sM = sim.sub === '3점 맞춤' ? 44 : gp > 24 ? 9 : gp > 14 ? 14 : gp > 7.5 ? 22 : 34; yM = gp > 24 ? 0.95 : gp > 7.5 ? 1.05 : 1.15; }
    else if (ph === 'cure') { mix = 1; sM = 24; yM = 1.02 + 0.06 * Math.sin(T * 0.5); pM = 0.5; }
    else if (ph === 'verify') { mix = 1; sM = 30; yM = 1.08; pM = 0.44; }
    else if (ph === 'done') { mix = doneAt !== null && T - doneAt > 1.6 ? 0 : 1; sM = mix ? 30 : 6; yM = 1.08; }
    else if (ph === 'error' || ph === 'estop') { mix = cam.mix > 0.5 ? 1 : 0; }
    if (mix === 1 && lastMixTarget === 0) cam.scaleM = 0.3;
    lastMixTarget = mix;
    const k = 1 - Math.exp(-dt / 0.6), kf = 1 - Math.exp(-dt / 0.4);
    cam.mix += (mix - cam.mix) * kf;
    cam.scaleO *= Math.exp((Math.log(sO) - Math.log(cam.scaleO)) * k);
    cam.scaleM *= Math.exp((Math.log(sM) - Math.log(cam.scaleM)) * k);
    cam.yawO += (yO - cam.yawO) * k; cam.yawM += (yM - cam.yawM) * k; cam.pitchM += (pM - cam.pitchM) * k;
    const cM = [clamp(o.dx * 0.5, -60, 60), clamp(o.dy * 0.5, -60, 60), -clamp(o.gap, 0, 120) * 0.5];
    for (let i = 0; i < 3; i++) { cam.cO[i] += (cO[i] - cam.cO[i]) * k; cam.cM[i] += (cM[i] - cam.cM[i]) * k; }
    // 지도 확대
    let H = 50, mx = 0, my = 0;
    const fx = sim.fiberXY();
    if (ph === 'fine') { H = sim.sub === '3점 맞춤' ? 1.8 : gp > 24 ? 16 : gp > 14 ? 9 : gp > 7.5 ? 5 : 2.6; mx = fx.x; my = fx.y; }
    else if (ph === 'cure' || ph === 'verify' || ph === 'done') { H = 2.4; mx = sim.target.x; my = sim.target.y; }
    mapv.H *= Math.exp((Math.log(H) - Math.log(mapv.H)) * k); mapv.cx += (mx - mapv.cx) * k; mapv.cy += (my - mapv.cy) * k;
  }

  // ---------------------------------------------------------------- 광출력 지도
  const cm = $('cmap'), gm = cm.getContext('2d'), heat = document.createElement('canvas'); heat.width = heat.height = 93;
  const gh = heat.getContext('2d'), img = gh.createImageData(93, 93);
  const STOPS = [[0, 8, 18, 44], [0.3, 22, 44, 110], [0.55, 70, 105, 180], [0.78, 242, 169, 59], [1, 255, 246, 220]];
  function cmap(t) {
    for (let i = 1; i < STOPS.length; i++) if (t <= STOPS[i][0]) { const a = STOPS[i - 1], b = STOPS[i], k = (t - a[0]) / (b[0] - a[0]); return [lerp(a[1], b[1], k), lerp(a[2], b[2], k), lerp(a[3], b[3], k)]; }
    return [255, 246, 220];
  }
  function drawMap() {
    const N = 372, n = 93, H = mapv.H, cx = mapv.cx, cy = mapv.cy, gap = sim.offset().gap, on = sim.P.laserOn;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = cx + (i / (n - 1) * 2 - 1) * H, y = cy - (j / (n - 1) * 2 - 1) * H;
      const c = cmap(clamp(((on ? sim.modelDbm(x, y, gap) : -62) + 62) / 62, 0, 1)), q = (j * n + i) * 4;
      img.data[q] = c[0]; img.data[q + 1] = c[1]; img.data[q + 2] = c[2]; img.data[q + 3] = 255;
    }
    gh.putImageData(img, 0, 0); gm.imageSmoothingEnabled = true; gm.drawImage(heat, 0, 0, N, N);
    const X = (x) => (x - cx) / H * N / 2 + N / 2, Y = (y) => N / 2 - (y - cy) / H * N / 2;
    gm.save(); gm.beginPath(); gm.rect(0, 0, N, N); gm.clip();
    // 지나온 경로
    const p = sim.path; gm.lineWidth = 1.6; gm.lineJoin = 'round';
    for (const kind of [1, 0]) {
      gm.strokeStyle = kind ? 'rgba(175,202,255,.9)' : 'rgba(255,255,255,.95)'; gm.beginPath(); let pen = false;
      for (let i = 0; i < p.length; i++) { if (p[i].s !== kind) { pen = false; continue; } const a = X(p[i].x), b = Y(p[i].y); if (pen) gm.lineTo(a, b); else { if (i > 0) { gm.moveTo(X(p[i - 1].x), Y(p[i - 1].y)); gm.lineTo(a, b); } else gm.moveTo(a, b); pen = true; } }
      gm.stroke();
    }
    // 측정 지점
    gm.fillStyle = '#FFFFFF'; const m = sim.meas;
    for (let i = Math.max(0, m.length - 260); i < m.length; i++) { gm.beginPath(); gm.arc(X(m[i].x), Y(m[i].y), 2.4, 0, 7); gm.fill(); }
    // 입구(실제)
    const tx = X(sim.target.x), ty = Y(sim.target.y);
    gm.strokeStyle = '#3DDC97'; gm.lineWidth = 2; gm.beginPath(); gm.moveTo(tx - 9, ty); gm.lineTo(tx + 9, ty); gm.moveTo(tx, ty - 9); gm.lineTo(tx, ty + 9); gm.stroke();
    // 현재 위치
    const fxy = sim.fiberXY(), px = X(fxy.x), py = Y(fxy.y);
    gm.strokeStyle = '#06102A'; gm.lineWidth = 5; gm.beginPath(); gm.arc(px, py, 8, 0, 7); gm.stroke();
    gm.strokeStyle = '#F2A93B'; gm.lineWidth = 2.5; gm.beginPath(); gm.arc(px, py, 8, 0, 7); gm.stroke();
    gm.restore();
    // 축척과 범례
    const nice = [0.2, 0.5, 1, 2, 5, 10, 20, 50]; let L = 50; for (const v of nice) if (v / H * N / 2 >= 56) { L = v; break; }
    const w = L / H * N / 2;
    gm.fillStyle = 'rgba(7,16,40,.72)'; gm.fillRect(8, N - 34, w + 78, 26);
    gm.strokeStyle = COL.text; gm.lineWidth = 2; gm.beginPath(); gm.moveTo(16, N - 22); gm.lineTo(16, N - 16); gm.lineTo(16 + w, N - 16); gm.lineTo(16 + w, N - 22); gm.stroke();
    gm.font = '700 14px ' + FONT; gm.fillStyle = COL.text; gm.textAlign = 'left'; gm.textBaseline = 'middle'; gm.fillText(L + ' µm', 24 + w, N - 20);
    gm.fillStyle = 'rgba(7,16,40,.72)'; gm.fillRect(8, 8, 204, 26);
    gm.strokeStyle = '#3DDC97'; gm.lineWidth = 2; gm.beginPath(); gm.moveTo(15, 21); gm.lineTo(27, 21); gm.moveTo(21, 15); gm.lineTo(21, 27); gm.stroke();
    gm.fillStyle = COL.text; gm.fillText('입구', 32, 21);
    gm.strokeStyle = '#F2A93B'; gm.lineWidth = 2.5; gm.beginPath(); gm.arc(82, 21, 6, 0, 7); gm.stroke(); gm.fillStyle = COL.text; gm.fillText('광섬유', 94, 21);
    gm.fillStyle = '#FFFFFF'; gm.beginPath(); gm.arc(152, 21, 2.6, 0, 7); gm.fill(); gm.fillStyle = COL.text; gm.fillText('측정', 162, 21);
  }

  // ---------------------------------------------------------------- 그래프
  const cg = $('cgraph'), gg = cg.getContext('2d');
  const BAND = { vision: 'rgba(175,202,255,.10)', search: 'rgba(110,143,214,.20)', fine: 'rgba(242,169,59,.12)', cure: 'rgba(176,124,255,.20)', verify: 'rgba(61,220,151,.16)' };
  const BNAME = { vision: '비전', search: '탐색', fine: '미세 조정', cure: '경화', verify: '검증' };
  function drawGraph() {
    const W = 636, H = 216, L = 50, R = 24, Tp = 8, B = 26, pw = W - L - R, phh = H - Tp - B;
    const tmax = Math.max(40, Math.ceil((sim.t + 2) / 10) * 10), y0 = -64, y1 = 14;
    const X = (t) => L + t / tmax * pw, Y = (d) => Tp + (y1 - d) / (y1 - y0) * phh;
    gg.clearRect(0, 0, W, H); gg.fillStyle = '#0A1634'; gg.fillRect(L, Tp, pw, phh);
    const mk = sim.marks;
    gg.font = '700 12px ' + FONT; gg.textBaseline = 'top';
    for (let i = 0; i < mk.length; i++) {
      const a = mk[i].t, b = i + 1 < mk.length ? mk[i + 1].t : sim.t, c = BAND[mk[i].phase];
      if (!c) continue; gg.fillStyle = c; gg.fillRect(X(a), Tp, Math.max(0, X(b) - X(a)), phh);
      if (X(b) - X(a) > 34) { gg.fillStyle = 'rgba(232,238,255,.8)'; gg.textAlign = 'left'; gg.fillText(BNAME[mk[i].phase], X(a) + 4, Tp + 4); }
    }
    gg.strokeStyle = 'rgba(143,163,204,.22)'; gg.lineWidth = 1; gg.fillStyle = COL.muted; gg.font = '700 13px ' + FONT;
    for (const d of [-60, -40, -20, 0]) { gg.beginPath(); gg.moveTo(L, Y(d)); gg.lineTo(L + pw, Y(d)); gg.stroke(); gg.textAlign = 'right'; gg.textBaseline = 'middle'; gg.fillText(fmt(d, 0), L - 8, Y(d)); }
    for (let t = 0; t <= tmax; t += 10) { gg.textAlign = 'center'; gg.textBaseline = 'top'; gg.fillText(t + ' s', X(t), H - B + 7); }
    gg.setLineDash([5, 5]); gg.strokeStyle = 'rgba(232,238,255,.5)'; gg.beginPath(); gg.moveTo(L, Y(sim.P.firstLight)); gg.lineTo(L + pw, Y(sim.P.firstLight)); gg.stroke(); gg.setLineDash([]);
    gg.textAlign = 'right'; gg.textBaseline = 'bottom'; gg.fillStyle = 'rgba(232,238,255,.75)'; gg.font = '700 12px ' + FONT; gg.fillText('첫 빛 판정 기준', L + pw - 6, Y(sim.P.firstLight) - 3);
    const tr = sim.trace; if (!tr.length) return;
    gg.strokeStyle = COL.amber; gg.lineWidth = 2; gg.lineJoin = 'round'; gg.beginPath();
    for (let i = 0; i < tr.length; i++) { const a = X(tr[i].t), b = Y(clamp(tr[i].p, y0, y1)); if (i) gg.lineTo(a, b); else gg.moveTo(a, b); }
    gg.stroke();
    const q = tr[tr.length - 1]; gg.fillStyle = '#FFF3D0'; gg.beginPath(); gg.arc(X(q.t), Y(clamp(q.p, y0, y1)), 4.5, 0, 7); gg.fill();
  }

  // ---------------------------------------------------------------- 글자 영역
  let shownLog = -1, shownPhase = '';
  function tile(id, val, unit, d, pass) {
    const el = $(id), b = el.children[1], em = el.children[3];
    if (val === null) { b.textContent = '대기'; em.textContent = ''; el.className = 'tile'; return; }
    b.textContent = val.toFixed(d) + ' ' + unit;
    if (pass === null) { em.textContent = '측정 중'; el.className = 'tile'; } else { em.textContent = pass ? '목표 달성' : '목표 미달'; el.className = 'tile ' + (pass ? 'pass' : 'fail'); }
  }
  function renderText() {
    const o = sim.offset(), ph = sim.phase;
    $('clock').textContent = sim.t.toFixed(1) + ' s';
    $('hOff').textContent = Math.hypot(o.dx, o.dy).toFixed(Math.hypot(o.dx, o.dy) < 10 ? 2 : 1) + ' µm';
    $('hGap').textContent = o.gap.toFixed(1) + ' µm';
    $('rX').textContent = fmt(sim.pos.x, 2); $('rY').textContent = fmt(sim.pos.y, 2); $('rZ').textContent = sim.pos.gap.toFixed(1);
    $('rS').textContent = sim.stepSize ? sim.stepSize.toFixed(2) : '–'; $('rN').textContent = sim.nMeas; $('rF').textContent = sim.falsePeaks + '회';
    $('lP').textContent = fmt(sim.running || sim.done ? sim.lastP : sim.P.noiseFloor, 1) + ' dBm';
    const lit = sim.P.laserOn && (sim.running || sim.done) && sim.phase !== 'vision';
    const loss = lit ? -10 * Math.log10(Math.max(sim.eta(o.dx, o.dy, o.gap), 1e-9) / sim.eta(0, 0, Math.min(o.gap, 5))) : null;
    $('lL').textContent = loss === null ? '–' : (loss > 60 ? '60 dB 이상' : fmt(loss, 2) + ' dB');
    if (ph !== shownPhase) {
      shownPhase = ph; $('capT').textContent = PH[ph][0]; $('capD').textContent = PH[ph][1];
      const idx = ORDER.indexOf(ph);
      for (const li of $('steps').children) { const i = ORDER.indexOf(li.dataset.p); li.className = ph === 'done' ? 'ok' : idx < 0 ? '' : i < idx ? 'ok' : i === idx ? 'on' : ''; }
    }
    $('capS').textContent = sim.sub || '';
    if (sim.log.length !== shownLog) {
      shownLog = sim.log.length; const ol = $('log'); ol.textContent = '';
      for (const l of sim.log.slice(-6)) { const li = document.createElement('li'); if (l.lvl !== 'info') li.className = l.lvl; const tm = document.createElement('time'); tm.textContent = l.t.toFixed(1) + ' s'; const sp = document.createElement('span'); sp.textContent = l.msg; li.append(tm, sp); ol.append(li); }
    }
    const R = sim.result;
    if (R) { tile('tA', R.accuracy, 'µm', 2, R.pass.accuracy); tile('tT', R.alignTime, 's', 1, R.pass.alignTime); tile('tL', R.extraLoss, 'dB', 2, R.pass.extraLoss); tile('tC', R.cureShift, 'µm', 2, R.pass.cureShift); }
    else {
      tile('tA', sim.preCure ? Math.hypot(sim.preCure.dx, sim.preCure.dy) : null, 'µm', 2, sim.preCure ? Math.hypot(sim.preCure.dx, sim.preCure.dy) <= GOALS.accuracy : null);
      tile('tT', sim.alignTime !== null ? sim.alignTime : (sim.tSearchStart !== null ? sim.t - sim.tSearchStart : null), 's', 1, sim.alignTime !== null ? sim.alignTime <= GOALS.alignTime : null);
      tile('tL', null); tile('tC', null);
    }
    $('intro').style.opacity = ph === 'idle' ? ease((T - 0.2) / 0.8) : 0;
    const bn = $('banner');
    if (ph === 'done' && R) { bn.textContent = R.allPass ? '정렬과 경화 완료, 설계 목표 4개 항목 달성' : '완료, 일부 항목이 목표에 미달'; bn.className = R.allPass ? '' : 'bad'; bn.style.opacity = ease((T - doneAt - 0.3) / 0.6); }
    else if (ph === 'error' || ph === 'estop') { bn.textContent = PH[ph][0] + ': ' + PH[ph][1]; bn.className = 'bad'; bn.style.opacity = 1; }
    else bn.style.opacity = 0;
  }

  // ---------------------------------------------------------------- 진행
  function begin() { if (sim.phase !== 'idle') newSim(); sim.start(); $('bStart').textContent = '다시 실행'; }
  function frame(dt) {
    T += dt;
    if (REC && sim.phase === 'idle') {
      if (pressAt === null && T >= 8.6) { pressAt = T; $('bStart').classList.add('press'); }
      if (pressAt !== null && T >= pressAt + 0.35) { $('bStart').classList.remove('press'); begin(); }
    }
    if (!paused) sim.step(dt * speed);
    if (sim.phase === 'done' && doneAt === null) doneAt = T;
    director(dt); render3d(); drawMap(); drawGraph(); renderText();
  }
  $('bStart').onclick = begin;
  $('bPause').onclick = () => { paused = !paused; $('bPause').textContent = paused ? '계속' : '일시정지'; };
  $('bStop').onclick = () => sim.emergencyStop();
  $('speed').onchange = (e) => { speed = parseFloat(e.target.value) || 1; };
  $('scenario').onchange = newSim; $('seed').onchange = newSim;
  function fit() { const k = Math.min(innerWidth / 1920, innerHeight / 1080), el = $('fit'); el.style.transform = 'scale(' + k + ')'; el.style.left = Math.max(0, (innerWidth - 1920 * k) / 2) + 'px'; el.style.top = Math.max(0, (innerHeight - 1080 * k) / 2) + 'px'; }
  addEventListener('resize', fit); fit();

  newSim();
  const go = () => {
    if (REC) { window.__frame = frame; window.__state = () => ({ T: T, t: sim.t, phase: sim.phase, done: sim.done, doneAt: doneAt, result: sim.result }); window.__ready = true; frame(0); return; }
    let last = performance.now();
    const loop = (now) => { const dt = Math.min(0.05, (now - last) / 1000); last = now; frame(dt); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  };
  const fontsReady = document.fonts && document.fonts.load ? Promise.all([document.fonts.load('700 16px "Nanum Gothic"', '가'), document.fonts.load('800 16px "Nanum Gothic"', '가'), document.fonts.load('400 16px "Nanum Gothic"', '가')]) : Promise.resolve();
  Promise.race([fontsReady, new Promise((r) => setTimeout(r, 2500))]).then(go, go);
})();
