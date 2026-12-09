// CPO 광 정렬 시뮬레이션 반복 실행
// 시드 1~300으로 정렬을 300회 실행하고, 같은 시드로 경화 중 틀어짐 보정만 끄고 다시 300회 실행한다.
// 사용법: node run_batch.js [결과.csv]
const fs = require('fs');
const { Sim } = require('./core.js');

function run(seed, opts) {
  const s = new Sim(seed, opts);
  s.start();
  let guard = 0;
  while (!s.done && !s.failed && guard++ < 400000) s.step(0.01);
  if (!s.result) throw new Error('seed ' + seed + ' 실행 실패');
  return s.result;
}

const f = v => v.toFixed(4);
const configs = { on: {}, off: { cureCompensation: false } };
const rows = [];
for (const config in configs) {
  for (let seed = 1; seed <= 300; seed++) {
    const r = run(seed, configs[config]);     // 정렬 1회를 끝까지 실행
    rows.push([config, seed, f(r.alignTime), f(r.accuracy), f(r.extraLoss),
               f(r.cureShift), r.allPass]);
  }
}

const head = 'config,seed,alignTime,accuracy,extraLoss,cureShift,allPass';
const out = process.argv[2] || 'runs_300.csv';
fs.writeFileSync(out, [head, ...rows.map(r => r.join(','))].join('\n') + '\n');
console.log(rows.length + '회 실행 완료: ' + out);
