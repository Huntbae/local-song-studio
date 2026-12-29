// 악보 받아 적기·악보 대조를 서버와 다른 프로그램에서 돌린다.
// 서버가 멈추지 않게 하고, 끝나면 이 프로그램이 닫히면서 쓰던 메모리(모델·작업 공간)를 모두 돌려준다.
import { transcribe } from './transcribe.mjs';
import { checkAgainstScore } from './follow.mjs';

if (!process.send) { console.error('이 파일은 송작가 서버가 띄웁니다.'); process.exit(2); }
// 서버가 먼저 꺼지면 혼자 남아 돌지 않는다
process.on('disconnect', () => process.exit(0));
const post = (m) => new Promise((r) => { try { process.send(m, () => r()); } catch { r(); } });

const workerData = await new Promise((resolve) => {
  process.once('message', (m) => resolve(m.workerData));
  process.send({ type: 'ready' });
});

let last = 0;
try {
  const result = await (workerData.mode === 'check' ? checkAgainstScore : transcribe)({
    ...workerData,
    onProgress: (stage, ratio) => {
      const now = Date.now();
      if (now - last < 400 && ratio < 1) return;
      last = now;
      post({ type: 'progress', stage, ratio });
    },
  });
  await post({ type: 'done', result });
} catch (e) {
  await post({ type: 'error', message: e?.message || String(e) });
}
process.exit(0);
