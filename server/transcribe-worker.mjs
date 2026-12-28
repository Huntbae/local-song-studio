// 악보 받아쓰기를 별도 스레드에서 실행 (서버가 멈추지 않도록)
import { parentPort, workerData } from 'node:worker_threads';
import { transcribe } from './transcribe.mjs';
import { checkAgainstScore } from './follow.mjs';

let last = 0;
try {
  const result = await (workerData.mode === 'check' ? checkAgainstScore : transcribe)({
    ...workerData,
    onProgress: (stage, ratio) => {
      const now = Date.now();
      if (now - last < 400 && ratio < 1) return;
      last = now;
      parentPort.postMessage({ type: 'progress', stage, ratio });
    },
  });
  parentPort.postMessage({ type: 'done', result });
} catch (e) {
  parentPort.postMessage({ type: 'error', message: e?.message || String(e) });
}
