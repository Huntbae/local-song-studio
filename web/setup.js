// 처음 준비 화면: 모델 서버와 모델이 갖춰졌는지 보여 주고, 빠진 것을 받는다.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gb = (n) => (n >= 1e9 ? (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + 'GB' : Math.max(1, Math.round(n / 1e6)) + 'MB');

function rowHTML(x, kind) {
  const busy = ['waiting', 'downloading', 'verifying'].includes(x.state);
  const done = kind === 'local' ? x.have : x.done, total = kind === 'local' ? x.total : x.pullTotal || x.total;
  const pct = total ? Math.min(100, Math.round((100 * done) / total)) : 0;
  let right;
  if (x.ready) right = '<span class="su-ok">준비됨</span>';
  else if (busy) right = `<span class="muted">${x.state === 'waiting' ? '순서 대기' : x.state === 'verifying' ? '검사 중' : pct + '%'}</span>`;
  else right = `<button class="btn tiny" data-get="${kind}:${esc(x.id)}">${x.state === 'partial' || x.state === 'cancelled' || x.state === 'error' ? '이어서 받기' : '받기'} (${gb(kind === 'local' ? x.total - x.have : x.total)})</button>`;
  const note = x.error ? `<div class="su-err">${esc(x.error)}</div>`
    : busy && x.state !== 'waiting' ? `<div class="bar"><div style="width:${pct}%"></div></div><div class="hint">${gb(done)} / ${gb(total)}${x.speed ? ' · 초당 ' + gb(x.speed) : ''}</div>`
    : kind === 'mlx' && x.ready && x.using !== x.id ? `<div class="hint">같은 일을 하는 모델을 쓰고 있습니다: ${esc(x.using)}</div>` : '';
  return `<div class="su-row"><div class="su-main"><div><b>${esc(x.name)}</b> ${x.required ? '' : '<span class="tag">선택</span>'}</div><div class="hint">${esc(x.use)}</div>${note}</div><div class="su-side">${right}</div></div>`;
}

function html(s) {
  const m = s.mlx;
  const mlxRight = m.running ? `<span class="su-ok">켜짐${m.version ? ' · ' + esc(m.version) : ''}</span>`
    : m.installed ? '<button class="btn tiny" data-open="mlx">MLX-Serve 켜기</button>'
    : '<button class="btn tiny" data-open="mlx-download">MLX-Serve 내려받기</button>';
  const needL = s.local.filter((x) => x.required && !x.ready), needR = s.remote.filter((x) => x.required && !x.ready);
  const low = s.disk.free !== null && s.disk.free < s.disk.needLocal + s.disk.needRemote + 2e9;
  return `<h3>처음 준비</h3>
    <div class="muted" style="margin-bottom:12px">${s.ready ? '필요한 것이 모두 갖춰졌습니다. 바로 만들 수 있습니다.' : '곡을 만들려면 아래 항목이 필요합니다. 한 번만 받으면 그다음부터는 인터넷 없이 동작합니다.'}</div>
    <div class="su-sec">1. 모델 서버</div>
    <div class="su-row"><div class="su-main"><div><b>MLX-Serve</b></div><div class="hint">${m.running ? '곡·가사·받아쓰기 모델을 이 맥에서 돌리는 무료 앱입니다.' : m.installed ? '설치되어 있지만 꺼져 있습니다.' : '무료 앱입니다. 내려받은 파일을 열어 응용 프로그램 폴더로 옮긴 뒤 한 번 실행해 주세요. (애플 실리콘 맥, macOS 26.2 이상)'}</div></div><div class="su-side">${mlxRight}</div></div>
    <div class="su-sec">2. 작곡·작사 모델 <span class="muted">(모델 서버가 받습니다)</span></div>
    ${s.remote.map((x) => rowHTML(x, 'mlx')).join('')}
    ${!m.running && needR.length ? '<div class="hint">모델 서버를 켜면 받을 수 있습니다.</div>' : ''}
    <div class="su-sec">3. 악보용 모델 <span class="muted">(이 프로그램이 받습니다)</span></div>
    ${s.local.map((x) => rowHTML(x, 'local')).join('')}
    <div class="su-sec">저장 위치</div>
    <div class="hint">곡: ${esc(s.paths.data)} <a href="#" data-open="data">열기</a><br>모델: ${esc(s.paths.models)} <a href="#" data-open="models">열기</a><br>
      남은 디스크 ${s.disk.free === null ? '확인 못 함' : gb(s.disk.free)}${low ? ' <span class="su-err">(받을 용량보다 모자랍니다)</span>' : ''} · MP3 변환(ffmpeg) ${s.ffmpeg ? '사용 가능' : '없음 (WAV로는 받을 수 있습니다)'}</div>
    <div class="modal-actions">
      ${s.busy ? '<button class="btn line" data-a="cancel">받기 멈춤</button>' : ''}
      ${needL.length + needR.length && !s.busy ? `<button class="btn ghost" data-a="all"${needR.length && !m.running && !needL.length ? ' disabled' : ''}>필수 항목 모두 받기${s.disk.needLocal + (m.running ? s.disk.needRemote : 0) > 0 ? ` (${gb(s.disk.needLocal + (m.running ? s.disk.needRemote : 0))})` : ''}</button>` : ''}
      <button class="btn line" data-a="close">닫기</button>
    </div>`;
}

let timer = 0;
export async function openSetup({ api, modal, toast }) {
  let s = await api('/api/setup');
  let box = null;
  const close = modal(html(s), (el) => { box = el; el.classList.add('setup-box'); });
  const stop = () => { clearInterval(timer); close(); };
  let shown = html(s);
  // 내용이 바뀌었을 때만 다시 그린다(그리는 순간 단추를 누르면 눌림이 사라지기 때문)
  const draw = () => { if (!box.isConnected) return clearInterval(timer); const h = html(s); if (h === shown) return; shown = h; const y = box.scrollTop; box.innerHTML = h; box.scrollTop = y; };
  const refresh = async () => { try { s = await api('/api/setup'); draw(); } catch {} };
  box.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-get],[data-open],[data-a]');
    if (!t || t.disabled) return;
    e.preventDefault();
    try {
      if (t.dataset.a === 'close') return stop();
      if (t.dataset.a === 'cancel') await api('/api/setup/cancel', { method: 'POST', body: {} });
      else if (t.dataset.a === 'all') await api('/api/setup/download', { method: 'POST', body: { local: s.local.filter((x) => x.required && !x.ready).map((x) => x.id), remote: s.mlx.running ? s.remote.filter((x) => x.required && !x.ready).map((x) => x.id) : [] } });
      else if (t.dataset.get) { const [kind, ...rest] = t.dataset.get.split(':'); const id = rest.join(':'); await api('/api/setup/download', { method: 'POST', body: kind === 'local' ? { local: [id], remote: [] } : { local: [], remote: [id] } }); }
      else if (t.dataset.open) { const r = await api('/api/setup/open', { method: 'POST', body: { what: t.dataset.open } }); if (!r.ok) toast('열지 못했습니다.', true); }
      await refresh();
    } catch (err) { toast(err.message, true); }
  });
  clearInterval(timer);
  timer = setInterval(refresh, 1500);
}
