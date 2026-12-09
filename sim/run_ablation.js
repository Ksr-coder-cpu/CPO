// 트러블슈팅 개선 효과 확인용 반복 실행
// 해결책 세 가지를 하나씩 끈 조건과 모두 켠 조건을 같은 시드 1~300으로 실행해 비교한다.
// 사용법: node run_ablation.js [결과.csv]
const fs = require('fs');
const { Sim } = require('./core.js');

function run(seed, opts) {
  const s = new Sim(seed, opts);
  s.start();
  let guard = 0;
  while (!s.done && !s.failed && guard++ < 400000) s.step(0.01);
  return s;
}

const configs = {
  all_on: {},                                   // 해결책을 모두 적용
  no_false_peak_check: { validAtSearch: -999 }, // 가짜 최대점 판정 끔
  no_final_fit: { finalFit: false },            // 3점 맞춤 끔
  no_cure_compensation: { cureCompensation: false }, // 경화 중 틀어짐 보정 끔
};

const f = v => v.toFixed(4);
const rows = [];
for (const config in configs) {
  for (let seed = 1; seed <= 300; seed++) {
    const s = run(seed, configs[config]), r = s.result;
    if (!r) { rows.push([config, seed, 'failed', '', '', '', '', '', false]); continue; }
    rows.push([config, seed, 'done', f(r.alignTime), f(r.accuracy), f(r.extraLoss),
               f(r.cureShift), s.falsePeaks, r.allPass]);
  }
}

const head = 'config,seed,status,alignTime,accuracy,extraLoss,cureShift,falsePeaks,allPass';
const out = process.argv[2] || 'ablation_300.csv';
fs.writeFileSync(out, [head, ...rows.map(r => r.join(','))].join('\n') + '\n');
console.log(rows.length + '회 실행 완료: ' + out);
