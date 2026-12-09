// 정렬 1회의 광출력 기록을 CSV로 저장 (기본: 영상과 같은 시드 54)
// 사용법: node export_trace.js [시드] [결과.csv]
const fs = require('fs');
const { Sim } = require('./core.js');

const seed = Number(process.argv[2] || 54);
const s = new Sim(seed, {});
s.start();
let guard = 0;
while (!s.done && !s.failed && guard++ < 400000) s.step(0.01);
if (!s.result) throw new Error('seed ' + seed + ' 실행 실패');

// 단계가 바뀐 시각을 각 점에 붙여 둔다 (vision, search, fine, cure, verify, done)
const phaseAt = t => { let p = ''; for (const m of s.marks) if (m.t <= t) p = m.phase; return p; };
const rows = s.trace.map(q => [q.t.toFixed(3), q.p.toFixed(3), phaseAt(q.t)]);
const out = process.argv[3] || 'seed' + seed + '_trace.csv';
fs.writeFileSync(out, ['t_s,power_dBm,phase', ...rows.map(r => r.join(','))].join('\n') + '\n');
console.log(rows.length + '점 저장: ' + out + ' (정렬 시간 ' + s.result.alignTime.toFixed(1) + ' s)');
