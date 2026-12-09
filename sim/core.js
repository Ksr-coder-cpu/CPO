/* CPO 광 정렬 시뮬레이션 - 모델과 제어 (브라우저와 Node 공용)
 *
 * 구성
 *   1) 광 결합 모델: 가우시안 빔 겹침. 어긋남과 간격에 따라 광출력이 줄어든다.
 *   2) 방해 요소: 검출기 노이즈, 광원 흔들림, 스테이지 위치 오차, 접착제 수축에 의한 틀어짐, 곁봉우리(가짜 최대점)
 *   3) 제어 순서: 비전 대략 정렬 -> 나선형 탐색 -> 미세 조정(간격을 좁히며 반복) -> UV 경화(나눠 굳히며 보정) -> 검증
 *
 * 제어 코드(sequence 이하)는 자기가 명령한 위치와 검출기 측정값만 사용한다.
 * 입구의 실제 위치(target)는 시뮬레이터만 알고, 결과 채점에만 쓴다.
 */
(function (root) {
  'use strict';

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const dBm = (mw) => 10 * Math.log10(Math.max(mw, 1e-8));
  const f2 = (v) => (v >= 0 ? '' : '−') + Math.abs(v).toFixed(2);
  const f1 = (v) => (v >= 0 ? '' : '−') + Math.abs(v).toFixed(1);

  // 설계 목표 (발표 자료 6쪽)
  const GOALS = { accuracy: 0.1, alignTime: 30, extraLoss: 0.5, cureShift: 0.2 };

  const DEFAULTS = {
    lambda: 1.31,        // 파장 (um)
    w0: 1.5,             // 모드 반경 (um). 모드 지름 3 um
    pIn: 0,              // 광원 출력 (dBm)
    baseLoss: 1.0,       // 정렬과 무관한 고정 손실 (dB)
    lobes: [             // 곁봉우리: 입구 주변의 약한 가짜 최대점
      { x: 13, y: -6, rel: -20, w: 2.6 },
      { x: -10, y: 10, rel: -23, w: 2.6 },
    ],
    noiseFloor: -58,     // 검출기 바닥 노이즈 (dBm)
    relNoise: 0.012,     // 측정 1회의 상대 노이즈
    sampleTime: 0.002,   // 측정 1회 시간 (s)
    stageRes: 0.05,      // 스테이지 최소 이동 단위 (um)
    stageRepeat: 0.012,  // 스테이지 반복 위치 오차 (um, 표준편차)
    home: { x: -260, y: 170, gap: 160 },
    visionMin: 15, visionMax: 32,   // 비전 정렬 후 남는 오차 범위 (um)
    searchGap: 30, gaps: [18, 10, 5], minGap: 3,
    spiralPitch: 7, spiralSpeed: 40, spiralMaxR: 46,
    firstLight: -36,     // 첫 빛 판정 기준 (dBm)
    validAtSearch: -20,  // 탐색 간격에서 진짜 봉우리로 인정하는 최소 광출력 (dBm)
    fineSpeed: 30, coarseSpeed: 220, zSpeed: 12, settle: 0.03,
    cure: { pulses: 6, pulseTime: 1.2, lockAt: 0.66, driftMin: 0.35, driftMax: 0.7, gapShrink: 0.3, dropAbort: 0.5 },
    cureCompensation: true,
    laserOn: true,
    finalFit: true,
  };

  class Sim {
    constructor(seed, opts) {
      this.seed = seed >>> 0;
      this.P = Object.assign({}, DEFAULTS, opts || {});
      this.P.cure = Object.assign({}, DEFAULTS.cure, (opts && opts.cure) || {});
      const P = this.P;
      this.rng = mulberry32(this.seed * 2654435761 + 12345);
      this.zR = Math.PI * P.w0 * P.w0 / P.lambda;       // 레일리 길이 (um)
      this.p0 = Math.pow(10, (P.pIn - P.baseLoss) / 10); // 완벽 정렬, 간격 0일 때 광출력 (mW)
      this.floor = Math.pow(10, P.noiseFloor / 10);

      // ----- 시뮬레이터만 아는 값 -----
      const r = P.visionMin + (P.visionMax - P.visionMin) * this.rng();
      const a = 2 * Math.PI * this.rng();
      this.target = { x: r * Math.cos(a), y: r * Math.sin(a) };      // 광칩 입구의 실제 위치
      const dm = P.cure.driftMin + (P.cure.driftMax - P.cure.driftMin) * this.rng();
      const da = 2 * Math.PI * this.rng();
      this.driftVec = { x: dm * Math.cos(da), y: dm * Math.sin(da) }; // 완전히 굳었을 때의 틀어짐
      this.srcPhase = 2 * Math.PI * this.rng();

      // ----- 장비 상태 -----
      this.h = P.sampleTime; this.acc = 0; this.t = 0;
      this.pos = { x: P.home.x, y: P.home.y, gap: P.home.gap };   // 스테이지 명령 위치
      this.err = { x: 0, y: 0 };
      this.lockPos = null; this.locked = false;
      this.cureFrac = 0; this.drift = { x: 0, y: 0, gap: 0 };
      this.uvOn = false; this.adhesive = false;
      this.phase = 'idle'; this.sub = ''; this.stepSize = 0; this.nMeas = 0; this.falsePeaks = 0;
      this.running = false; this.done = false; this.estop = false; this.failed = null;
      this.log = []; this.trace = []; this.path = []; this.meas = []; this.marks = [];
      this.nextTrace = 0; this.lastP = P.noiseFloor;
      this.result = null; this.alignTime = null; this.tSearchStart = null; this.preCure = null; this.refPeak = null;
      this.gen = this.sequence(); this.cur = null; this.ret = undefined;
    }

    // ---------- 모델 ----------
    gauss() { let u = 0; while (u === 0) u = this.rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.rng()); }
    seff(gap) { const Z = Math.max(gap, 0) / (2 * this.zR); return 1 + Z * Z; }
    beamRadius(gap) { const Z = Math.max(gap, 0) / this.zR; return this.P.w0 * Math.sqrt(1 + Z * Z); }
    eta(dx, dy, gap) {                       // 결합 효율 (0~1)
      const s = this.seff(gap), w2 = this.P.w0 * this.P.w0 * s;
      let e = Math.exp(-(dx * dx + dy * dy) / w2);
      for (const l of this.P.lobes) {
        e += Math.pow(10, l.rel / 10) * Math.exp(-((dx - l.x) * (dx - l.x) + (dy - l.y) * (dy - l.y)) / (l.w * l.w * s));
      }
      return e / s;
    }
    fiberBase() { return this.locked ? this.lockPos : { x: this.pos.x + this.err.x, y: this.pos.y + this.err.y, gap: this.pos.gap }; }
    offset() {                               // 입구 대비 실제 어긋남 (시뮬레이터만 아는 값)
      const b = this.fiberBase();
      return { dx: b.x - this.target.x + this.drift.x, dy: b.y - this.target.y + this.drift.y, gap: b.gap - this.drift.gap };
    }
    fiberXY() { const o = this.offset(); return { x: this.target.x + o.dx, y: this.target.y + o.dy }; }  // 광섬유 끝단의 실제 위치 (화면 표시용)
    truePower() {
      if (!this.P.laserOn) return 0;
      const o = this.offset();
      const src = 1 + 0.004 * Math.sin(2 * Math.PI * 0.7 * this.t + this.srcPhase);
      return this.p0 * this.eta(o.dx, o.dy, o.gap) * src;
    }
    sample() {                               // 검출기 측정 1회 (mW)
      const p = this.truePower();
      return Math.max(p * (1 + this.P.relNoise * this.gauss()) + this.floor * this.gauss(), this.floor * 0.05);
    }
    modelDbm(x, y, gap) { return dBm(this.p0 * this.eta(x - this.target.x, y - this.target.y, gap) + this.floor * 0.4); }

    // ---------- 기록 ----------
    setPhase(p) { this.phase = p; this.marks.push({ t: this.t, phase: p }); }
    say(msg, lvl) { this.log.push({ t: this.t, msg: msg, lvl: lvl || 'info' }); }

    // ---------- 제어 순서 ----------
    *sequence() {
      const P = this.P;
      // 1. 비전 대략 정렬
      this.setPhase('vision');
      this.say('비전 카메라로 광섬유와 칩 위치 인식');
      yield { t: 'wait', d: 0.9 };
      this.say('대략 정렬 위치로 이동');
      yield { t: 'move', x: 0, y: 0, gap: P.searchGap, speed: P.coarseSpeed, ease: true };
      this.tSearchStart = this.t;

      // 2. 나선형 탐색 (가짜 최대점이면 탐색 재개)
      let th = 0, threshold = P.firstLight, maxR = P.spiralMaxR, expanded = false, peak = 0;
      const b = P.spiralPitch / (2 * Math.PI);
      for (;;) {
        this.setPhase('search'); this.sub = '첫 빛 기준 ' + f1(threshold) + ' dBm'; this.stepSize = 0;
        if (th > 0) yield { t: 'move', x: b * th * Math.cos(th), y: b * th * Math.sin(th), gap: P.searchGap, speed: P.fineSpeed * 2 };
        const s = yield { t: 'spiral', th: th, maxR: maxR, threshold: threshold, pitch: P.spiralPitch, speed: P.spiralSpeed };
        if (!s.found) {
          if (!expanded) { expanded = true; maxR *= 1.35; th = s.th; this.say('빛 미검출: 탐색 범위 확대', 'warn'); continue; }
          this.say('빛을 찾지 못함: 정지 후 작업자 호출', 'err');
          this.failed = 'NO_LIGHT'; this.setPhase('error'); return;
        }
        this.say('첫 빛 감지 ' + f1(s.p) + ' dBm');
        // 3. 미세 조정 (탐색 간격)
        this.setPhase('fine'); this.sub = '간격 ' + P.searchGap + ' µm';
        peak = yield* this.hillClimb(3, 0.4, 16);
        if (dBm(peak) < P.validAtSearch) {
          this.falsePeaks++;
          this.say('가짜 최대점 판정 (' + f1(dBm(peak)) + ' dBm): 탐색 재개', 'warn');
          threshold = Math.max(threshold, dBm(peak) + 6); th = s.th + 0.5;
          continue;
        }
        break;
      }
      // 간격을 좁히며 반복
      for (let i = 0; i < P.gaps.length; i++) {
        const g = Math.max(P.gaps[i], P.minGap), last = i === P.gaps.length - 1;
        this.sub = '간격 ' + g + ' µm';
        this.say('간격 ' + g + ' µm로 접근');
        yield { t: 'move', x: this.pos.x, y: this.pos.y, gap: g, speed: P.zSpeed };
        const weff = P.w0 * Math.sqrt(this.seff(g));
        peak = yield* this.hillClimb(weff * 0.5, last ? 0.1 : weff * 0.12, last ? 32 : 16);
      }
      if (P.finalFit) { this.sub = '3점 맞춤'; peak = yield* this.fit3(0.4, 64); }
      this.alignTime = this.t - this.tSearchStart; this.refPeak = peak;
      const o0 = this.offset(); this.preCure = { dx: o0.dx, dy: o0.dy };
      this.stepSize = 0;
      this.say('정렬 완료 ' + f2(dBm(peak)) + ' dBm, 정렬 시간 ' + this.alignTime.toFixed(1) + ' s');

      // 4. UV 경화
      this.setPhase('cure'); this.sub = '접착제 도포';
      this.say('접착제 도포'); this.adhesive = true;
      yield { t: 'wait', d: 0.8 };
      const C = P.cure;
      const ref = yield { t: 'measure', n: 32 };
      if (!P.cureCompensation) {
        this.sub = 'UV 연속 조사'; this.say('UV 연속 조사 (보정 없음)');
        yield { t: 'uv', d: C.pulses * C.pulseTime, ref: ref, abortDrop: Infinity };
      } else {
        let left = C.pulses * C.pulseTime, k = 0;
        while (left > 1e-6) {
          k++; this.sub = 'UV ' + k + '회차';
          const d = Math.min(C.pulseTime, left);
          const r = yield { t: 'uv', d: d, ref: ref, abortDrop: C.dropAbort };
          left -= r.used;
          const p = yield { t: 'measure', n: 32 };
          const drop = 10 * Math.log10(ref / p);
          if (r.aborted) this.say('광출력 급감 (' + f2(-drop) + ' dB): 경화 일시 정지', 'warn');
          const frac = 1 - left / (C.pulses * C.pulseTime);
          if (frac < C.lockAt - 1e-6 && left > 1e-6) {
            this.sub = '틀어짐 보정';
            const x0 = this.pos.x, y0 = this.pos.y;
            yield* this.fit3(0.3, 32);
            this.say('틀어짐 보정: ' + Math.hypot(this.pos.x - x0, this.pos.y - y0).toFixed(2) + ' µm 이동');
          }
        }
      }
      this.sub = '경화 완료'; this.say('경화 완료, UV 꺼짐');
      yield { t: 'wait', d: 0.5 };

      // 5. 검증
      this.setPhase('verify'); this.sub = '최종 측정';
      const pf = yield { t: 'measure', n: 128 };
      yield { t: 'wait', d: 0.4 };
      const o = this.offset();
      const R = {
        finalDbm: dBm(pf), alignTime: this.alignTime, totalTime: this.t, nMeas: this.nMeas, falsePeaks: this.falsePeaks,
        accuracy: Math.hypot(this.preCure.dx, this.preCure.dy),
        extraLoss: -10 * Math.log10(this.eta(o.dx, o.dy, o.gap) / this.eta(0, 0, o.gap)),
        cureShift: Math.hypot(o.dx - this.preCure.dx, o.dy - this.preCure.dy),
        measuredDrop: 10 * Math.log10(this.refPeak / pf),
      };
      R.pass = { accuracy: R.accuracy <= GOALS.accuracy, alignTime: R.alignTime <= GOALS.alignTime, extraLoss: R.extraLoss <= GOALS.extraLoss, cureShift: R.cureShift <= GOALS.cureShift };
      R.allPass = R.pass.accuracy && R.pass.alignTime && R.pass.extraLoss && R.pass.cureShift;
      this.result = R;
      this.say('최종 광출력 ' + f2(R.finalDbm) + ' dBm, 추가 손실 ' + R.extraLoss.toFixed(2) + ' dB');
      this.setPhase('done'); this.sub = '';
    }

    // 언덕 오르기: 상하좌우를 재고 가장 밝은 쪽으로 이동. 더 밝아지지 않으면 스텝을 절반으로.
    *hillClimb(step, stepMin, n) {
      const gap = this.pos.gap, sp = this.P.fineSpeed;
      const margin = 1 + 2.2 * this.P.relNoise / Math.sqrt(n);
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      let cx = this.pos.x, cy = this.pos.y;
      let best = yield { t: 'measure', n: n };
      for (let guard = 0; step >= stepMin && guard < 120; guard++) {
        this.stepSize = step;
        let bi = -1, bp = best * margin;
        for (let i = 0; i < 4; i++) {
          yield { t: 'move', x: cx + dirs[i][0] * step, y: cy + dirs[i][1] * step, gap: gap, speed: sp };
          const p = yield { t: 'measure', n: n };
          if (p > bp) { bp = p; bi = i; }
        }
        if (bi < 0) { step /= 2; continue; }
        cx += dirs[bi][0] * step; cy += dirs[bi][1] * step; best = bp;
        for (let k = 0; k < 40; k++) {          // 같은 방향으로 밝아지는 동안 계속 이동
          yield { t: 'move', x: cx + dirs[bi][0] * step, y: cy + dirs[bi][1] * step, gap: gap, speed: sp };
          const p = yield { t: 'measure', n: n };
          if (p > best * margin) { cx += dirs[bi][0] * step; cy += dirs[bi][1] * step; best = p; } else break;
        }
      }
      yield { t: 'move', x: cx, y: cy, gap: gap, speed: sp };
      return yield { t: 'measure', n: n };
    }

    // 3점 맞춤: 축마다 -s, 0, +s 세 점을 재고 포물선 꼭짓점으로 이동. 노이즈보다 작은 오차까지 줄인다.
    *fit3(s, n) {
      const gap = this.pos.gap, sp = this.P.fineSpeed;
      let cx = this.pos.x, cy = this.pos.y;
      this.stepSize = s;
      for (let ax = 0; ax < 2; ax++) {
        const ux = ax === 0 ? 1 : 0, uy = 1 - ux, L = [];
        for (const k of [-1, 0, 1]) {
          yield { t: 'move', x: cx + k * s * ux, y: cy + k * s * uy, gap: gap, speed: sp };
          L.push(Math.log(yield { t: 'measure', n: n }));
        }
        const den = L[0] - 2 * L[1] + L[2];
        let d = den < -1e-5 ? s * (L[0] - L[2]) / (2 * den) : 0;
        d = Math.max(-s, Math.min(s, d));
        cx += d * ux; cy += d * uy;
      }
      yield { t: 'move', x: cx, y: cy, gap: gap, speed: sp };
      return yield { t: 'measure', n: n };
    }

    // ---------- 실행 엔진 ----------
    start() { if (this.phase === 'idle') this.running = true; }
    emergencyStop() { if (this.done) return; this.estop = true; this.uvOn = false; this.running = false; this.say('비상정지: 모든 축 정지, UV 차단', 'err'); this.setPhase('estop'); }
    step(dt) { this.acc += dt; while (this.acc >= this.h) { this.acc -= this.h; this.tick(); } }
    finish(v) { this.ret = v; this.cur = null; }

    tick() {
      const P = this.P, h = this.h;
      if (this.running && !this.done && !this.estop) {
        this.t += h;
        if (!this.cur) {
          const r = this.gen.next(this.ret); this.ret = undefined;
          if (r.done) { this.done = true; this.running = false; }
          else { this.cur = r.value; this.initCmd(this.cur); }
        }
        const c = this.cur;
        if (c) switch (c.t) {
          case 'wait': c.left -= h; if (c.left <= 0) this.finish(); break;
          case 'move': {
            if (c.settling) { c.left -= h; if (c.left <= 0) this.finish(); break; }
            const dx = c.x - this.pos.x, dy = c.y - this.pos.y, dz = c.gap - this.pos.gap, dist = Math.hypot(dx, dy, dz);
            const v = c.ease ? c.speed * Math.max(0.1, Math.min(1, dist / 70)) : c.speed, sl = v * h;
            if (dist <= sl) {
              this.pos.x = c.x; this.pos.y = c.y; this.pos.gap = c.gap;
              this.err = { x: P.stageRepeat * this.gauss(), y: P.stageRepeat * this.gauss() };
              c.settling = true; c.left = P.settle;
            } else { this.pos.x += dx / dist * sl; this.pos.y += dy / dist * sl; this.pos.gap += dz / dist * sl; }
            break;
          }
          case 'measure':
            c.sum += this.sample(); c.k++;
            if (c.k >= c.n) { this.nMeas++; const m = c.sum / c.n, f = this.fiberXY(); this.meas.push({ x: f.x, y: f.y, p: dBm(m) }); this.finish(m); }
            break;
          case 'spiral': {
            const b = c.pitch / (2 * Math.PI), r = b * c.th;
            c.th += c.speed * h / Math.sqrt(r * r + b * b);
            const r2 = b * c.th;
            this.pos.x = r2 * Math.cos(c.th); this.pos.y = r2 * Math.sin(c.th);
            const s = this.sample(); c.ema = c.ema === undefined ? s : c.ema * 0.7 + s * 0.3; c.k++;
            if (c.k > 4 && dBm(c.ema) > c.threshold) this.finish({ found: true, th: c.th, p: dBm(c.ema) });
            else if (r2 > c.maxR) this.finish({ found: false, th: c.th });
            break;
          }
          case 'uv': {
            const C = P.cure;
            this.uvOn = true; c.used += h; c.left -= h;
            this.cureFrac = Math.min(1, this.cureFrac + h / (C.pulses * C.pulseTime));
            if (!this.locked && this.cureFrac >= C.lockAt) { this.lockPos = { x: this.pos.x + this.err.x, y: this.pos.y + this.err.y, gap: this.pos.gap }; this.locked = true; }
            const f = 1 - Math.pow(1 - this.cureFrac, 2.5);
            this.drift = { x: this.driftVec.x * f, y: this.driftVec.y * f, gap: C.gapShrink * f };
            const s = this.sample(); c.ema = c.ema === undefined ? s : c.ema * 0.9 + s * 0.1;
            if (c.used > 0.1 && 10 * Math.log10(c.ref / c.ema) > c.abortDrop) { this.uvOn = false; this.finish({ aborted: true, used: c.used }); }
            else if (c.left <= 0) { this.uvOn = false; this.finish({ aborted: false, used: c.used }); }
            break;
          }
        }
      }
      // 화면용 기록 (50 Hz)
      if (this.t >= this.nextTrace && this.running) {
        this.nextTrace += 0.02;
        this.lastP = dBm(this.sample());
        this.trace.push({ t: this.t, p: this.lastP });
        const q = this.path[this.path.length - 1], f = this.fiberXY();
        if (this.phase !== 'vision' && (!q || Math.hypot(q.x - f.x, q.y - f.y) > 0.02)) this.path.push({ x: f.x, y: f.y, s: this.phase === 'search' ? 1 : 0 });
      }
    }
    initCmd(c) {
      const q = this.P.stageRes;
      if (c.t === 'wait') c.left = c.d;
      if (c.t === 'move') { c.x = Math.round(c.x / q) * q; c.y = Math.round(c.y / q) * q; c.gap = Math.max(this.P.minGap, Math.round(c.gap / q) * q); c.settling = false; }
      if (c.t === 'measure') { c.sum = 0; c.k = 0; }
      if (c.t === 'spiral') { c.k = 0; }
      if (c.t === 'uv') { c.left = c.d; c.used = 0; }
    }
  }

  const api = { Sim: Sim, GOALS: GOALS, DEFAULTS: DEFAULTS, dBm: dBm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CPOSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
