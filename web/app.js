// 송작가 — 화면 동작
import { openScoreEditor } from './score-editor.js';
import { openSetup } from './setup.js';

// ───────── 아이콘 ─────────
const IC = {
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  library: '<rect x="3" y="4" width="4" height="16" rx="1"/><rect x="10" y="4" width="4" height="16" rx="1"/><path d="M17.5 5.5l3 14"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  eraser: '<path d="M4 16l9-9 6 6-6 6H8z"/><path d="M13 20h7"/>',
  refresh: '<path d="M20 11a8 8 0 10-2.3 5.7"/><path d="M20 5v6h-6"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4-4"/>',
  prev: '<path d="M19 5v14l-10-7z" fill="currentColor"/><path d="M6 5v14"/>',
  next: '<path d="M5 5v14l10-7z" fill="currentColor"/><path d="M18 5v14"/>',
  play: '<path d="M7 4v16l13-8z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>',
  repeat: '<path d="M4 12V9a3 3 0 013-3h11l-3-3M20 12v3a3 3 0 01-3 3H6l3 3"/>',
  volume: '<path d="M4 10v4h4l5 4V6L8 10z"/><path d="M17 9a4 4 0 010 6"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  score: '<path d="M3 7h18M3 12h18M3 17h18"/><ellipse cx="8" cy="14.5" rx="2.2" ry="1.7" fill="currentColor"/><path d="M10.2 14.5V6"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>',
  wave: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 7v10M22 12h0"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 010 12"/>',
  redo: '<path d="M15 7l5 5-5 5"/><path d="M20 12H10a6 6 0 000 12"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M4 18l5-5 4 4 3-3 4 4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  restore: '<path d="M4 12a8 8 0 108-8"/><path d="M4 4v5h5"/>',
};
export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${IC[name] || ''}</svg>`;
}
export function paintIcons(root = document) {
  root.querySelectorAll('i[data-ic]').forEach((el) => { if (!el.firstChild) el.innerHTML = icon(el.dataset.ic); });
}
paintIcons();
document.querySelectorAll('#nav button').forEach((b) => { const t = b.lastChild; if (t.nodeType === 3) { const s = document.createElement('span'); s.textContent = t.textContent; t.replaceWith(s); } });

// ───────── 공통 도구 ─────────
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const fmtTime = (t) => { if (!Number.isFinite(t)) return '0:00'; const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${m}:${String(s).padStart(2, '0')}`; };

const OFFLINE_MSG = '송작가와 연결이 끊겼습니다. 송작가 앱이 켜져 있는지 확인해 주세요.';
export async function api(path, { method = 'GET', body, raw } = {}) {
  const opt = { method, headers: {} };
  if (raw) opt.body = raw;
  else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers['content-type'] = 'application/json'; }
  let res;
  // 앱(송작가)이 꺼져 있으면 브라우저가 영문 오류("Failed to fetch")를 낸다. 알아들을 수 있는 말로 바꾼다.
  try { res = await fetch(path, opt); } catch (e) { if (e.name === 'AbortError') throw e; throw new Error(OFFLINE_MSG); }
  let json = null;
  try { json = await res.json(); } catch {}
  if (!res.ok) throw new Error(json?.error || `요청 실패 (${res.status})`);
  return json;
}

let toastTimer = 0;
export function toast(msg, bad = false, ms = 3200) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false; el.classList.toggle('bad', bad);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

export function showMenu(anchor, items) {
  const menu = $('#menu');
  menu.innerHTML = '';
  for (const it of items) {
    if (!it) continue;
    if (it === '-') { menu.appendChild(document.createElement('hr')); continue; }
    const b = document.createElement('button');
    b.innerHTML = `<i data-ic="${it.icon || ''}"></i><span>${esc(it.label)}</span>`;
    if (it.danger) b.classList.add('danger');
    b.onclick = () => { menu.hidden = true; it.run(); };
    menu.appendChild(b);
  }
  paintIcons(menu);
  menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  menu.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw)) + 'px';
  menu.style.top = (r.bottom + mh + 8 > window.innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4) + 'px';
}
document.addEventListener('mousedown', (e) => { const m = $('#menu'); if (!m.hidden && !m.contains(e.target)) m.hidden = true; });

export function modal(html, onMount) {
  const el = $('#modal');
  el.innerHTML = `<div class="modal-box">${html}</div>`;
  el.hidden = false;
  paintIcons(el);
  const close = () => { el.hidden = true; el.innerHTML = ''; };
  el.onmousedown = (e) => { if (e.target === el) close(); };
  onMount?.(el.firstChild, close);
  return close;
}
export function askText(title, value = '', { multiline = false, placeholder = '', okLabel = '확인' } = {}) {
  return new Promise((resolve) => {
    modal(`<h3>${esc(title)}</h3>${multiline ? `<textarea rows="10" placeholder="${esc(placeholder)}"></textarea>` : `<input type="text" placeholder="${esc(placeholder)}">`}
      <div class="modal-actions"><button class="btn line" data-a="no">취소</button><button class="btn ghost" data-a="ok">${esc(okLabel)}</button></div>`, (box, close) => {
      const input = box.querySelector('textarea, input');
      input.value = value; input.focus(); input.select?.();
      const done = (v) => { close(); resolve(v); };
      box.querySelector('[data-a=no]').onclick = () => done(null);
      box.querySelector('[data-a=ok]').onclick = () => done(input.value);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !multiline && !e.isComposing) done(input.value); if (e.key === 'Escape') done(null); });
    });
  });
}
export function confirmBox(title, text, okLabel = '확인') {
  return new Promise((resolve) => {
    modal(`<h3>${esc(title)}</h3><div class="muted">${esc(text)}</div><div class="modal-actions"><button class="btn line" data-a="no">취소</button><button class="btn ghost" data-a="ok">${esc(okLabel)}</button></div>`, (box, close) => {
      box.querySelector('[data-a=no]').onclick = () => { close(); resolve(false); };
      box.querySelector('[data-a=ok]').onclick = () => { close(); resolve(true); };
    });
  });
}

// ───────── 상태 ─────────
const state = { songs: new Map(), view: 'create', workspace: null, settings: { workspaces: ['내 작업공간'] }, status: null, kind: 'song', mode: 'advanced', currentId: null, scoreOpen: null };

function coverStyle(song) {
  if (song.hasCover) return `background-image:url(/media/${song.id}/cover.png?v=${song.coverVer || 0})`;
  let h = 0;
  for (const c of song.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const a = h % 360, b = (a + 40 + ((h >> 8) % 80)) % 360;
  return `background:linear-gradient(135deg,hsl(${a} 70% 45%),hsl(${b} 75% 30%))`;
}
const TYPE_GLYPH = { song: '♪', speech: '“ ”', sound: '∿', upload: '♫' };
const TYPE_NAME = { song: '노래', speech: '음성', sound: '효과음', upload: '올린 오디오' };

// ───────── 보관함 ─────────
function visibleSongs() {
  const q = $('#search').value.trim().toLowerCase();
  const filter = $('#filter').value, sort = $('#sort').value;
  let arr = [...state.songs.values()].filter((s) => {
    if (state.view === 'trash') return s.trashed;
    if (s.trashed) return false;
    if (state.view === 'liked' && !s.liked) return false;
    if (state.workspace && s.workspace !== state.workspace) return false;
    if (filter !== 'all' && s.type !== filter) return false;
    if (q && !`${s.title} ${s.style} ${s.lyrics}`.toLowerCase().includes(q)) return false;
    return true;
  });
  if (sort === 'new') arr.sort((a, b) => b.createdAt - a.createdAt);
  else if (sort === 'old') arr.sort((a, b) => a.createdAt - b.createdAt);
  else arr.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
  return arr;
}
function dayLabel(ts) {
  const d = new Date(ts), now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return '오늘';
  if (diff === 1) return '어제';
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
}

function songRowHTML(s) {
  const playing = state.currentId === s.id && !$('#audio').paused;
  const tags = [];
  if (s.type !== 'song') tags.push(`<span class="tag">${TYPE_NAME[s.type]}</span>`);
  if (s.instrumental) tags.push('<span class="tag">연주곡</span>');
  if (s.status === 'draft') tags.push('<span class="tag">악보만 있음</span>');
  else if (s.fromScore) tags.push('<span class="tag" title="악보를 먼저 만들고 그 악보대로 만든 곡">악보로 만든 곡</span>');
  if (s.type === 'song' || s.type === 'upload') {
    if (s.scoreStatus === 'ready' || (s.hasScore && s.scoreStatus !== 'working' && s.scoreStatus !== 'queued')) tags.push(`<span class="tag score" data-act="score" title="악보 열기">악보${s.scoreEdited ? ' · 수정함' : ''}</span>`);
    else if (s.scoreStatus === 'error') tags.push(`<span class="tag err" title="${esc(s.scoreError || '')}">악보 실패</span>`);
  }
  let body = '';
  if (s.status === 'queued') body = '<div class="prog-label">순서를 기다리는 중…</div><div class="bar"><div class="shimmer" style="width:100%"></div></div>';
  else if (s.status === 'generating') body = `<div class="prog-label">${esc(s.progress?.label || '만드는 중')}</div><div class="bar"><div style="width:${Math.round((s.progress?.ratio || 0.02) * 100)}%"></div></div>`;
  else if (s.status === 'error' || s.status === 'cancelled') body = `<div class="prog-label" style="color:var(--bad)">${esc(s.error || '실패했습니다')}</div>`;
  else {
    body = `<div class="song-style">${esc(s.type === 'speech' ? s.lyrics : s.style || '')}</div>`;
    if (s.scoreStatus === 'working' || s.scoreStatus === 'queued') body += `<div class="prog-label">${esc(s.scoreProgress?.label || '악보 준비 중')}</div><div class="bar score"><div style="width:${Math.round((s.scoreProgress?.ratio || 0.02) * 100)}%"></div></div>`;
    else if (s.type === 'song' && s.params) body += `<div class="song-meta">${s.params.bpm} BPM · ${esc(s.params.key || '')} · ${esc(s.params.timeSig || '')}${s.workspace ? ' · ' + esc(s.workspace) : ''}</div>`;
  }
  return `<div class="cover${s.status === 'queued' || s.status === 'generating' ? ' shimmer' : ''}" style="${s.status === 'queued' || s.status === 'generating' ? '' : coverStyle(s)}" data-act="play">
      ${s.hasCover ? '' : `<span class="glyph">${TYPE_GLYPH[s.type] || '♪'}</span>`}
      ${s.duration ? `<span class="dur">${fmtTime(s.duration)}</span>` : ''}
      ${s.hasAudio ? `<span class="play-ov"><i>${icon(playing ? 'pause' : 'play')}</i></span>` : ''}
    </div>
    <div class="song-main">
      <div class="song-title"><span class="t" data-act="${s.type === 'song' || s.type === 'upload' ? 'score' : 'play'}">${esc(s.title || '제목 없음')}</span>${tags.join('')}</div>
      ${body}
    </div>
    <div class="song-actions">
      ${s.status === 'generating' || s.status === 'queued' ? `<button class="btn tiny" data-act="cancel">취소</button>` : ''}
      ${(s.type === 'song' || s.type === 'upload') && (s.hasAudio || s.hasScore) ? `<button class="btn tiny" data-act="score">${icon('score').replace('<svg', '<svg width="15" height="15"')} 악보</button>` : ''}
      <button class="icon-btn${s.liked ? ' on' : ''}" data-act="like" title="좋아요">${icon('heart').replace('fill="none"', s.liked ? 'fill="currentColor"' : 'fill="none"')}</button>
      <button class="icon-btn" data-act="more" title="더보기">${icon('more')}</button>
    </div>`;
}

// 줄마다 마지막으로 그린 내용. 진행 표시만 바뀌었을 때 줄 전체를 갈아 끼우지 않으려고 기억해 둔다.
const rowHtml = new Map();
const progressless = (h) => h.replace(/<div class="prog-label"[^>]*>[^<]*<\/div>/g, '<P>').replace(/(<div class="bar[^"]*"><div(?: class="[^"]*")? style="width:)[\d.]+(%")/g, '$1X$2');
function renderList() {
  const list = $('#list');
  const arr = visibleSongs();
  rowHtml.clear();
  if (!arr.length) {
    const msg = state.view === 'trash' ? '<b>휴지통이 비어 있습니다</b>' : state.songs.size ? '<b>조건에 맞는 곡이 없습니다</b>' : '<b>아직 만든 곡이 없습니다</b><br>왼쪽에서 가사와 스타일을 적고 <b>만들기</b>를 눌러 보세요.<br>곡이 만들어지면 악보도 함께 만들어집니다.';
    list.innerHTML = `<div class="empty">${msg}</div>`;
    return;
  }
  let html = '', last = '';
  const grouped = $('#sort').value !== 'title';
  for (const s of arr) {
    const d = dayLabel(s.createdAt);
    if (grouped && d !== last) { html += `<div class="day">${d}</div>`; last = d; }
    const inner = songRowHTML(s);
    rowHtml.set(s.id, inner);
    html += `<div class="song${state.currentId === s.id ? ' current' : ''}${state.currentId === s.id && !$('#audio').paused ? ' playing' : ''}" data-id="${s.id}">${inner}</div>`;
  }
  list.innerHTML = html;
}
function updateRow(s) {
  const row = $(`.song[data-id="${s.id}"]`);
  const shouldShow = visibleSongs().some((x) => x.id === s.id);
  if (!row && !shouldShow) return; // 지금 보는 목록에 없는 곡(다른 작업공간·검색 결과 밖)은 건드릴 것이 없다
  if (!row || !shouldShow) return renderList();
  row.classList.toggle('current', state.currentId === s.id);
  row.classList.toggle('playing', state.currentId === s.id && !$('#audio').paused);
  const html = songRowHTML(s), prev = rowHtml.get(s.id);
  if (prev === html) return;
  rowHtml.set(s.id, html);
  // 만드는 동안에는 진행 표시가 1초에도 몇 번씩 바뀐다. 그때마다 줄을 통째로 갈아 끼우면
  // 누르는 도중에 단추가 바뀌어 「취소」·「좋아요」·「더보기」가 눌리지 않곤 했다. 글자와 막대만 고친다.
  if (prev && progressless(prev) === progressless(html)) {
    const tmp = document.createElement('div'); tmp.innerHTML = html;
    const a = row.querySelectorAll('.prog-label, .bar > div'), b = tmp.querySelectorAll('.prog-label, .bar > div');
    if (a.length === b.length) {
      a.forEach((el, i) => { if (el.classList.contains('prog-label')) { if (el.textContent !== b[i].textContent) el.textContent = b[i].textContent; } else el.style.width = b[i].style.width; });
      return;
    }
  }
  row.innerHTML = html;
}
function renderWorkspaces() {
  const counts = {};
  for (const s of state.songs.values()) if (!s.trashed) counts[s.workspace] = (counts[s.workspace] || 0) + 1;
  const total = [...state.songs.values()].filter((s) => !s.trashed).length;
  const names = [...new Set([...(state.settings.workspaces || []), ...Object.keys(counts).filter(Boolean)])];
  $('#ws-list').innerHTML = `<button data-ws="" class="${state.workspace ? '' : 'active'}"><span>전체</span><span class="cnt">${total}</span></button>` +
    names.map((w) => `<button data-ws="${esc(w)}" class="${state.workspace === w ? 'active' : ''}"><span>${esc(w)}</span><span class="cnt">${counts[w] || 0}</span></button>`).join('');
  const sel = $('#workspace');
  const cur = sel.value || state.workspace || names[0];
  sel.innerHTML = names.map((w) => `<option${w === cur ? ' selected' : ''}>${esc(w)}</option>`).join('');
}
$('#ws-list').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.workspace = b.dataset.ws || null;
  if (state.workspace) $('#workspace').value = state.workspace;
  renderWorkspaces(); renderList();
};
$('#ws-add').onclick = async () => {
  const name = (await askText('새 작업공간 이름', ''))?.trim();
  if (!name) return;
  const ws = [...new Set([...(state.settings.workspaces || []), name])];
  state.settings = await api('/api/settings', { method: 'PUT', body: { workspaces: ws } });
  renderWorkspaces(); $('#workspace').value = name;
};
['#search', '#filter', '#sort'].forEach((s) => $(s).addEventListener('input', renderList));

function setView(v) {
  state.view = v;
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  closeScore();
  const wide = v !== 'create';
  $('#create').hidden = wide;
  $('#library').style.gridColumn = wide ? '2 / 4' : '';
  renderList();
}
$('#nav').onclick = (e) => { const b = e.target.closest('button'); if (b) setView(b.dataset.view); };

// ───────── 곡 조작 ─────────
async function patchSong(id, patch) {
  try { await api(`/api/songs/${id}`, { method: 'PATCH', body: patch }); } catch (e) { toast(e.message, true); }
}
function download(url) {
  const a = document.createElement('a');
  a.href = url; a.download = ''; document.body.appendChild(a); a.click(); a.remove();
}
function reuse(s) {
  setView('create');
  if (s.type === 'speech') { setKind('speech'); $('#sp-text').value = s.lyrics || ''; $('#sp-inst').value = s.params?.instructions || ''; return; }
  if (s.type === 'sound') { setKind('sound'); $('#sfx-prompt').value = s.style || ''; return; }
  setKind('song'); setMode('advanced');
  $('#lyrics').value = s.lyrics || ''; $('#style').value = s.style === '직접 올린 오디오' ? '' : s.style || ''; $('#title').value = s.title === '제목 없음' ? '' : s.title;
  $('#inst').checked = !!s.instrumental;
  if (s.params && s.type === 'song') {
    $('#opt-bpm').value = s.auto?.bpm ? '' : s.params.bpm || '';
    $('#opt-key').value = s.auto?.key ? 'auto' : s.params.key || 'auto';
    $('#opt-timesig').value = s.params.timeSig || '';
    $('#opt-vocal').value = s.params.vocal || 'auto';
  }
  refreshCreate();
  toast('가사와 스타일을 불러왔습니다.');
}
function showInfo(s) {
  const p = s.params || {};
  const info = s.scoreInfo || {};
  const rows = [
    ['종류', TYPE_NAME[s.type]], ['만든 때', new Date(s.createdAt).toLocaleString('ko-KR')], ['길이', s.duration ? fmtTime(s.duration) : '-'],
    s.type === 'song' && ['빠르기', `${p.bpm} BPM${s.auto?.bpm ? ' (자동)' : ''}`], s.type === 'song' && ['조', `${p.key}${s.auto?.key ? ' (자동)' : ''}`], s.type === 'song' && ['박자', p.timeSig],
    s.type === 'song' && ['시드', p.seed], ['스타일', s.style || '-'], s.promptUsed && s.promptUsed !== s.style && ['모델에 보낸 스타일', s.promptUsed],
    info.bpmMeasured && ['악보 분석', `실제 빠르기 ${info.bpmMeasured} BPM · 음표 ${info.noteCount}개 · ${info.source === 'vocal' ? '보컬 선율' : '악기 선율'}${info.lyricMatch ? ` · 가사 일치 ${Math.round(info.lyricMatch * 100)}%` : ''}`],
    info.lyricsNote && ['참고', info.lyricsNote], s.lyrics && [s.type === 'speech' ? '글' : '가사', s.lyrics],
  ].filter(Boolean);
  modal(`<h3>${esc(s.title)}</h3><dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl><div class="modal-actions"><button class="btn ghost" data-a="ok">닫기</button></div>`, (box, close) => { box.querySelector('[data-a=ok]').onclick = close; });
}
function songMenu(anchor, s) {
  const isSong = s.type === 'song' || s.type === 'upload';
  if (s.trashed) {
    return showMenu(anchor, [
      { icon: 'restore', label: '복원', run: () => patchSong(s.id, { trashed: false }) },
      { icon: 'trash', label: '완전히 삭제', danger: true, run: async () => { if (await confirmBox('완전히 삭제할까요?', `"${s.title}"의 오디오와 악보가 이 맥에서 지워지며 되돌릴 수 없습니다.`, '삭제')) api(`/api/songs/${s.id}`, { method: 'DELETE' }).catch((e) => toast(e.message, true)); } },
    ]);
  }
  showMenu(anchor, [
    isSong && (s.hasAudio || s.hasScore) && { icon: 'score', label: '악보 열기 · 편집', run: () => openScore(s.id) },
    { icon: 'edit', label: '이름 바꾸기', run: async () => { const t = await askText('곡 이름', s.title); if (t?.trim()) patchSong(s.id, { title: t.trim() }); } },
    { icon: 'spark', label: '이 설정으로 다시 만들기', run: () => reuse(s) },
    { icon: 'info', label: '상세 정보', run: () => showInfo(s) },
    '-',
    s.hasAudio && { icon: 'download', label: 'WAV로 받기', run: () => download(`/media/${s.id}/audio.wav?dl=1`) },
    s.hasAudio && state.status?.ffmpeg && { icon: 'download', label: 'MP3로 받기', run: () => download(`/media/${s.id}/audio.mp3?dl=1`) },
    s.hasVocals && { icon: 'mic', label: '보컬만 받기', run: () => download(`/media/${s.id}/vocals.wav?dl=1`) },
    s.hasVocals && { icon: 'wave', label: '반주만 받기', run: () => download(`/media/${s.id}/inst.wav?dl=1`) },
    s.hasAudio && '-',
    isSong && state.status?.models?.image && { icon: 'image', label: s.hasCover ? '커버 이미지 다시 만들기' : '커버 이미지 만들기', run: async () => { toast('커버 이미지를 만드는 중입니다. 1~3분쯤 걸립니다.'); api(`/api/songs/${s.id}/cover`, { method: 'POST', body: {} }).catch((e) => toast(e.message, true)); } },
    isSong && s.hasAudio && !s.fromScore && { icon: 'refresh', label: '악보 다시 만들기', run: () => api(`/api/songs/${s.id}/transcribe`, { method: 'POST', body: {} }).then(() => toast('악보를 다시 만드는 중입니다.')).catch((e) => toast(e.message, true)) },
    { icon: 'library', label: '작업공간 옮기기', run: async () => { const w = await askText('옮길 작업공간 이름', s.workspace || ''); if (w?.trim()) { const ws = [...new Set([...(state.settings.workspaces || []), w.trim()])]; state.settings = await api('/api/settings', { method: 'PUT', body: { workspaces: ws } }); patchSong(s.id, { workspace: w.trim() }); } } },
    '-',
    { icon: 'trash', label: '휴지통으로', danger: true, run: () => patchSong(s.id, { trashed: true }) },
  ]);
}
$('#list').addEventListener('click', (e) => {
  const row = e.target.closest('.song'); if (!row) return;
  const s = state.songs.get(row.dataset.id); if (!s) return;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'play') togglePlay(s.id);
  else if (act === 'like') patchSong(s.id, { liked: !s.liked });
  else if (act === 'more') songMenu(e.target.closest('[data-act]'), s);
  else if (act === 'score') { if (s.hasAudio || s.hasScore) openScore(s.id); }
  else if (act === 'cancel') api(`/api/songs/${s.id}/cancel`, { method: 'POST' }).catch(() => {});
});

// ───────── 재생 ─────────
const audio = $('#audio');
function setPlayerInfo(s) {
  $('#pl-title').textContent = s ? s.title : '재생할 곡을 골라 주세요';
  $('#pl-sub').textContent = s ? (s.type === 'song' ? s.style || '' : TYPE_NAME[s.type]) : '';
  const c = $('#pl-cover');
  c.setAttribute('style', s ? coverStyle(s) : '');
  $('#pl-track').hidden = !(s && s.hasVocals);
}
export function loadSong(id, { track = $('#pl-track').value, autoplay = true, at = 0 } = {}) {
  const s = state.songs.get(id); if (!s || !s.hasAudio) return;
  const prev = state.currentId;
  if (!s.hasVocals) track = 'audio.wav';
  const src = `/media/${id}/${track}?v=${s.audioVer || 0}`;
  state.currentId = id;
  if (!audio.src.endsWith(src)) { audio.src = src; audio.currentTime = at; }
  $('#pl-track').value = track;
  setPlayerInfo(s);
  if (autoplay) audio.play().catch(() => {});
  if (prev && prev !== id) { const p = state.songs.get(prev); if (p) updateRow(p); }
  updateRow(s);
}
function togglePlay(id) {
  if (state.currentId === id) { if (audio.paused) audio.play(); else audio.pause(); }
  else loadSong(id, { track: 'audio.wav' });
}
function step(dir) {
  const arr = visibleSongs().filter((s) => s.hasAudio);
  const i = arr.findIndex((s) => s.id === state.currentId);
  const n = arr[i + dir];
  if (n) loadSong(n.id, { track: 'audio.wav' });
}
$('#pl-play').onclick = () => { if (!state.currentId) { const f = visibleSongs().find((s) => s.hasAudio); if (f) loadSong(f.id); return; } if (audio.paused) audio.play(); else audio.pause(); };
$('#pl-prev').onclick = () => step(-1);
$('#pl-next').onclick = () => step(1);
$('#pl-repeat').onclick = (e) => { audio.loop = !audio.loop; e.currentTarget.classList.toggle('on', audio.loop); };
$('#pl-vol').oninput = (e) => { audio.volume = e.target.value / 100; };
audio.volume = 0.9;
$('#pl-track').onchange = (e) => { if (!state.currentId) return; const t = audio.currentTime, playing = !audio.paused; const s = state.songs.get(state.currentId); audio.src = `/media/${s.id}/${e.target.value}?v=${s.audioVer || 0}`; audio.currentTime = t; if (playing) audio.play().catch(() => {}); };
let seeking = false;
$('#pl-range').addEventListener('input', (e) => { seeking = true; $('#pl-cur').textContent = fmtTime((e.target.value / 1000) * (audio.duration || 0)); });
$('#pl-range').addEventListener('change', (e) => { audio.currentTime = (e.target.value / 1000) * (audio.duration || 0); seeking = false; });
audio.addEventListener('timeupdate', () => { if (seeking) return; $('#pl-range').value = audio.duration ? Math.round((audio.currentTime / audio.duration) * 1000) : 0; $('#pl-cur').textContent = fmtTime(audio.currentTime); });
audio.addEventListener('durationchange', () => { $('#pl-dur').textContent = fmtTime(audio.duration); });
const syncPlayIcon = () => { $('#pl-play').innerHTML = icon(audio.paused ? 'play' : 'pause'); const s = state.songs.get(state.currentId); if (s) updateRow(s); };
audio.addEventListener('play', syncPlayIcon); audio.addEventListener('pause', syncPlayIcon);
audio.addEventListener('ended', () => { if (!audio.loop && !state.scoreOpen) step(1); });
audio.addEventListener('error', () => { if (audio.src) toast('오디오를 불러오지 못했습니다.', true); });
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || state.scoreOpen) return;
  if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(document.activeElement?.tagName)) return;
  e.preventDefault(); $('#pl-play').click();
});

// ───────── 악보 화면 ─────────
let scoreHandle = null;
function openScore(id) {
  const s = state.songs.get(id); if (!s) return;
  closeScore();
  state.scoreOpen = id;
  $('#create').hidden = true; $('#library').hidden = true;
  const view = $('#score-view');
  view.hidden = false;
  scoreHandle = openScoreEditor(view, {
    song: s, audio, api, toast, icon, paintIcons, askText, confirmBox, showMenu, modal, fmtTime,
    getSong: () => state.songs.get(id),
    loadSong: (opts) => loadSong(id, opts),
    close: () => { closeScore(); },
    retranscribe: (body) => api(`/api/songs/${id}/transcribe`, { method: 'POST', body }),
  });
}
function closeScore() {
  if (!state.scoreOpen) return;
  scoreHandle?.destroy(); scoreHandle = null; state.scoreOpen = null;
  $('#score-view').hidden = true; $('#score-view').innerHTML = '';
  $('#library').hidden = false; $('#create').hidden = state.view !== 'create';
}

// ───────── 만들기 ─────────
const STYLE_POOL = ['acoustic ballad', 'warm male vocal', 'gentle female vocals', 'K-pop', 'city pop', 'lo-fi hip hop', 'indie folk', 'piano ballad', 'synth pop', '90s R&B', 'trot', 'soft rock', 'jazz trio', 'bossa nova', 'orchestral cinematic', 'dream pop', 'funk groove', 'EDM drop', 'acoustic guitar', 'fingerpicked guitar', 'felt piano', 'string quartet', 'upright bass', 'brushed drums', '80s retro synth', 'rockabilly shuffle', 'gospel choir', 'chill', 'uplifting', 'melancholic', 'nostalgic', 'energetic', 'intimate', 'husky low male voice', 'airy vocals', 'duet', 'waltz 3/4', '6/8 lilting', '92 bpm', '120 bpm', '76 bpm', 'A minor', 'catchy chorus', 'gayageum', 'neo-classical violin', 'Christmas carol', 'children song', 'anthemic', 'ambient pads', 'tropical house'];
function renderChips() {
  const pool = STYLE_POOL.slice().sort(() => Math.random() - 0.5).slice(0, 16);
  $('#chips').innerHTML = pool.map((c) => `<button class="chip">${esc(c)}</button>`).join('');
}
$('#chips').onclick = (e) => {
  const c = e.target.closest('.chip'); if (!c) return;
  const ta = $('#style');
  const cur = ta.value.trim();
  if (cur.toLowerCase().split(/,\s*/).includes(c.textContent.toLowerCase())) return;
  ta.value = cur ? `${cur.replace(/,\s*$/, '')}, ${c.textContent}` : c.textContent;
  c.remove(); refreshCreate();
};
$('#chips-refresh').onclick = renderChips;
renderChips();

const KEYS = ['C major', 'G major', 'D major', 'A major', 'E major', 'B major', 'F major', 'Bb major', 'Eb major', 'Ab major', 'A minor', 'E minor', 'B minor', 'F# minor', 'C# minor', 'D minor', 'G minor', 'C minor', 'F minor'];
const KEY_KO = (k) => k.replace(' major', ' 장조').replace(' minor', ' 단조');
$('#opt-key').innerHTML = '<option value="auto">자동</option>' + KEYS.map((k) => `<option value="${k}">${KEY_KO(k)}</option>`).join('');

function setKind(k) {
  state.kind = k;
  $$('#kind-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.kind === k));
  $$('.kind-pane').forEach((p) => (p.hidden = p.dataset.pane !== k));
  refreshCreate();
}
function setMode(m) {
  state.mode = m;
  $$('#mode-seg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
  $('#simple-pane').hidden = m !== 'simple'; $('#advanced-pane').hidden = m !== 'advanced';
  refreshCreate();
}
$('#kind-tabs').onclick = (e) => { const b = e.target.closest('button'); if (b) setKind(b.dataset.kind); };
$('#mode-seg').onclick = (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.mode); };
$('#sp-mode').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; $$('#sp-mode button').forEach((x) => x.classList.toggle('active', x === b)); $('#sp-design').hidden = b.dataset.m !== 'design'; $('#sp-clone').hidden = b.dataset.m !== 'clone'; refreshCreate(); };
$('#sfx-dur').oninput = (e) => { $('#sfx-dur-label').textContent = e.target.value + '초'; };
$('#lyrics-clear').onclick = () => { $('#lyrics').value = ''; refreshCreate(); };
$('#style-clear').onclick = () => { $('#style').value = ''; refreshCreate(); };

let busy = false;
function refreshCreate() {
  $('#style-count').textContent = $('#style').value.length;
  const inst = $('#inst').checked;
  $('#lyrics').disabled = inst; $('#lyrics').style.opacity = inst ? 0.35 : 1;
  const btn = $('#create-btn');
  let ok = true, label = '만들기', msg = '';
  if (state.kind === 'song') {
    if (state.mode === 'simple') { ok = !!$('#simple-prompt').value.trim(); if (!ok) msg = '어떤 노래인지 적어 주세요'; }
    else {
      const hasL = !!$('#lyrics').value.trim(), hasS = !!$('#style').value.trim();
      ok = inst ? hasS : hasL;
      if (!ok) msg = inst ? '연주곡은 스타일을 적어 주세요' : '가사를 적거나 "가사 쓰기"를 눌러 주세요';
    }
    const n = +$('#opt-count').value;
    label = state.mode === 'simple' ? '가사 쓰고 만들기' : `만들기${n > 1 ? ` (${n}곡)` : ''}`;
  } else if (state.kind === 'speech') { ok = !!$('#sp-text').value.trim() && ($('#sp-clone').hidden || !!$('#sp-voice').value); label = '음성 만들기'; if (!ok) msg = $('#sp-text').value.trim() ? '복제할 목소리를 먼저 등록해 주세요' : '읽을 글을 적어 주세요'; }
  else if (state.kind === 'sound') { ok = !!$('#sfx-prompt').value.trim(); label = '효과음 만들기'; }
  else if (state.kind === 'upload') { ok = !!uploadFile; label = '악보 만들기'; if (!ok) msg = '오디오 파일을 골라 주세요'; }
  if (state.status && !state.status.mlx && state.kind !== 'upload') { ok = false; msg = '모델 서버(MLX-Serve)가 꺼져 있습니다. 앱을 켜 주세요.'; }
  btn.disabled = !ok || busy;
  const cb = $('#compose-btn'); cb.hidden = state.kind !== 'song'; cb.disabled = busy || (state.mode === 'simple' ? !$('#simple-prompt').value.trim() : !($('#inst').checked || $('#lyrics').value.trim()));
  $('#create-label').textContent = busy ? '준비 중…' : label;
  if (!busy) $('#create-msg').textContent = msg;
  const parts = [];
  if ($('#opt-bpm').value) parts.push($('#opt-bpm').value + ' BPM');
  if ($('#opt-key').value !== 'auto') parts.push(KEY_KO($('#opt-key').value));
  if ($('#opt-timesig').value) parts.push($('#opt-timesig').value);
  if ($('#opt-duration').value) parts.push(fmtTime(+$('#opt-duration').value));
  $('#more-summary').textContent = parts.join(' · ');
}
$('#create').addEventListener('input', refreshCreate);

// 가사 쓰기 (이 맥의 언어 모델이 한 글자씩 써 내려간다)
function parseLyricDraft(text) {
  const out = { title: '', style: '', lyrics: '' };
  const clean = text.replace(/^```.*$/gm, '').replace(/\*\*/g, '');
  const tm = /^\s*#*\s*제목\s*[:：]\s*(.+)$/m.exec(clean); if (tm) out.title = tm[1].trim().replace(/^["'「『]|["'」』]$/g, '');
  const sm = /^\s*스타일\s*[:：]\s*(.+)$/m.exec(clean); if (sm) out.style = sm[1].trim();
  const li = clean.search(/^\s*가사\s*[:：]/m);
  if (li >= 0) out.lyrics = clean.slice(li).replace(/^\s*가사\s*[:：]\s*/, '').trim();
  else { const br = clean.search(/^\s*\[/m); if (br >= 0) out.lyrics = clean.slice(br).trim(); }
  return out;
}
let lyricAbort = null;
async function writeLyrics({ prompt, language, mode, onDraft }) {
  lyricAbort?.abort();
  lyricAbort = new AbortController();
  let res;
  try { res = await fetch('/api/lyrics', { method: 'POST', headers: { 'content-type': 'application/json' }, signal: lyricAbort.signal, body: JSON.stringify({ prompt, language, mode, current: mode === 'rewrite' ? $('#lyrics').value : undefined, style: $('#style').value.trim() || undefined }) }); } catch (e) { if (e.name === 'AbortError') throw e; throw new Error(OFFLINE_MSG); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '가사 쓰기에 실패했습니다');
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
    onDraft(parseLyricDraft(text), text);
  }
  if (/\[오류\]/.test(text)) throw new Error(text.split('[오류]')[1].trim());
  return parseLyricDraft(text);
}
async function runLyricAI(mode) {
  const state2 = $('#lyrics-ai-state');
  const prompt = $('#lyrics-prompt').value.trim();
  if (mode === 'write' && !prompt) { $('#lyrics-prompt').focus(); return toast('어떤 노래인지 주제를 적어 주세요.'); }
  if (mode === 'rewrite' && !$('#lyrics').value.trim()) return toast('다듬을 가사가 없습니다.');
  const styleWasEmpty = !$('#style').value.trim(), titleWasEmpty = !$('#title').value.trim();
  $('#lyrics-write').disabled = $('#lyrics-polish').disabled = true;
  state2.textContent = '언어 모델을 깨우는 중… (처음엔 10초쯤 걸려요)';
  try {
    await writeLyrics({ prompt, language: $('#lyrics-lang').value, mode, onDraft: (d) => {
      state2.textContent = '쓰는 중…';
      if (d.lyrics) { $('#lyrics').value = d.lyrics; $('#lyrics').scrollTop = $('#lyrics').scrollHeight; }
      if (d.style && styleWasEmpty) $('#style').value = d.style;
      if (d.title && titleWasEmpty) $('#title').value = d.title;
    } });
    state2.textContent = '완료';
    $('#inst').checked = false;
  } catch (e) { if (e.name !== 'AbortError') { state2.textContent = ''; toast(e.message, true); } }
  $('#lyrics-write').disabled = $('#lyrics-polish').disabled = false;
  refreshCreate();
}
$('#lyrics-write').onclick = () => runLyricAI('write');
$('#lyrics-polish').onclick = () => runLyricAI('rewrite');
$('#lyrics-prompt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) runLyricAI('write'); });

// 오디오 올리기
let uploadFile = null;
const drop = $('#drop');
drop.onclick = () => $('#up-file').click();
$('#up-file').onchange = (e) => { uploadFile = e.target.files[0] || null; $('#up-name').textContent = uploadFile ? `선택한 파일: ${uploadFile.name} (${(uploadFile.size / 1048576).toFixed(1)}MB)` : ''; refreshCreate(); };
['dragover', 'dragenter'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) { uploadFile = f; $('#up-name').textContent = `선택한 파일: ${f.name} (${(f.size / 1048576).toFixed(1)}MB)`; refreshCreate(); } });

async function loadVoices() {
  try { const { voices } = await api('/api/voices'); $('#sp-voice').innerHTML = voices.map((v) => `<option>${esc(v)}</option>`).join(''); $('#sp-voice-del').hidden = !voices.length; } catch {}
  refreshCreate();
}
$('#sp-voice-del').onclick = async () => {
  const name = $('#sp-voice').value;
  if (!name || !(await confirmBox('목소리를 지울까요?', `"${name}" 목소리가 이 맥에서 지워집니다. 이미 만든 음성은 그대로 남습니다.`, '지우기'))) return;
  try { await api(`/api/voices?name=${encodeURIComponent(name)}`, { method: 'DELETE' }); toast(`"${name}" 목소리를 지웠습니다.`); } catch (e) { toast(e.message, true); }
  await loadVoices();
};
$('#sp-voice-add').onclick = async () => {
  const f = $('#sp-voice-file').files[0];
  const name = $('#sp-voice-name').value.trim() || '내 목소리';
  if (!f) return toast('녹음 파일을 골라 주세요.');
  const btn = $('#sp-voice-add');
  if (btn.disabled) return; // 올리는 동안 또 누르면 두 번 등록된다
  btn.disabled = true;
  try {
    const r = await api(`/api/voices?name=${encodeURIComponent(name)}&text=${encodeURIComponent($('#sp-voice-text').value.trim())}`, { method: 'POST', raw: f });
    const saved = r?.name || name; // 이름에 쓸 수 없는 글자가 있으면 서버가 고친 이름으로 저장된다
    toast(`"${saved}" 목소리를 등록했습니다.`); await loadVoices(); $('#sp-voice').value = saved;
    // 등록이 끝난 칸은 비워 둔다(같은 녹음을 또 올리지 않게)
    $('#sp-voice-name').value = ''; $('#sp-voice-file').value = ''; $('#sp-voice-text').value = '';
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; }
};

// 악보 먼저 만들기: 가사에서 악보를 짓고 편집기를 연다 (곡은 편집기에서 「이 악보로 곡 만들기」)
$('#compose-btn').onclick = async () => {
  if (busy) return;
  busy = true; refreshCreate();
  const msg = $('#create-msg');
  const ws = $('#workspace').value;
  try {
    let body;
    if (state.mode === 'simple') {
      const prompt = $('#simple-prompt').value.trim();
      if ($('#simple-inst').checked) body = { title: $('#title').value.trim() || prompt.slice(0, 20), style: prompt, lyrics: '', instrumental: true, workspace: ws };
      else {
        msg.textContent = '가사와 스타일을 쓰는 중…';
        const d = await writeLyrics({ prompt, language: $('#simple-lang').value, mode: 'write', onDraft: (x) => { if (x.title) msg.textContent = `"${x.title}" 가사를 쓰는 중…`; } });
        if (!d.lyrics) throw new Error('가사를 받지 못했습니다. 다시 시도해 주세요.');
        body = { title: $('#title').value.trim() || d.title, style: d.style || prompt, lyrics: d.lyrics, workspace: ws };
      }
    } else {
      body = {
        title: $('#title').value.trim(), lyrics: $('#lyrics').value, style: $('#style').value, instrumental: $('#inst').checked, vocal: $('#opt-vocal').value,
        bpm: $('#opt-bpm').value || null, key: $('#opt-key').value, timeSig: $('#opt-timesig').value || null, seed: $('#opt-seed').value === '' ? null : $('#opt-seed').value, workspace: ws,
      };
    }
    msg.textContent = '악보를 짓는 중…';
    const { song } = await api('/api/compose', { method: 'POST', body });
    state.songs.set(song.id, song);
    msg.textContent = '';
    toast('악보를 지었습니다. 고친 다음 「이 악보로 곡 만들기」를 눌러 주세요.');
    openScore(song.id);
  } catch (e) { msg.textContent = ''; toast(e.message, true); }
  busy = false; refreshCreate();
};

$('#create-btn').onclick = async () => {
  if (busy) return;
  busy = true; refreshCreate();
  const msg = $('#create-msg');
  const ws = $('#workspace').value;
  try {
    if (state.kind === 'song') {
      let body;
      if (state.mode === 'simple') {
        const prompt = $('#simple-prompt').value.trim();
        if ($('#simple-inst').checked) body = { title: $('#title').value.trim() || prompt.slice(0, 20), style: prompt, lyrics: '', instrumental: true, count: 2, workspace: ws };
        else {
          msg.textContent = '가사와 스타일을 쓰는 중…';
          const d = await writeLyrics({ prompt, language: $('#simple-lang').value, mode: 'write', onDraft: (x) => { if (x.title) msg.textContent = `"${x.title}" 가사를 쓰는 중…`; } });
          if (!d.lyrics) throw new Error('가사를 받지 못했습니다. 다시 시도해 주세요.');
          body = { title: $('#title').value.trim() || d.title, style: d.style || prompt, lyrics: d.lyrics, count: 2, workspace: ws };
        }
      } else {
        body = {
          title: $('#title').value.trim(), lyrics: $('#lyrics').value, style: $('#style').value, instrumental: $('#inst').checked, vocal: $('#opt-vocal').value,
          duration: $('#opt-duration').value || null, bpm: $('#opt-bpm').value || null, key: $('#opt-key').value, timeSig: $('#opt-timesig').value || null,
          seed: $('#opt-seed').value === '' ? null : $('#opt-seed').value, count: +$('#opt-count').value, workspace: ws,
        };
      }
      await api('/api/generate', { method: 'POST', body });
      msg.textContent = '';
      toast('곡을 만들기 시작했습니다. 끝나면 악보도 자동으로 만들어집니다.');
    } else if (state.kind === 'speech') {
      const clone = !$('#sp-clone').hidden;
      await api('/api/speech', { method: 'POST', body: { text: $('#sp-text').value, title: $('#sp-title').value, mode: clone ? 'clone' : 'design', voice: $('#sp-voice').value, instructions: $('#sp-inst').value, workspace: ws } });
    } else if (state.kind === 'sound') {
      await api('/api/sound', { method: 'POST', body: { prompt: $('#sfx-prompt').value, duration: +$('#sfx-dur').value, title: $('#sfx-title').value, workspace: ws } });
    } else if (state.kind === 'upload') {
      msg.textContent = '파일을 올리는 중…';
      const q = new URLSearchParams({ name: uploadFile.name, lyrics: $('#up-lyrics').value, timeSig: $('#up-timesig').value, bpm: $('#up-bpm').value, instrumental: $('#up-inst').checked ? '1' : '0', workspace: ws });
      await api('/api/upload?' + q, { method: 'POST', raw: uploadFile });
      uploadFile = null; $('#up-name').textContent = ''; $('#up-file').value = '';
      msg.textContent = '';
      toast('올렸습니다. 악보를 만드는 중입니다.');
    }
  } catch (e) { msg.textContent = ''; if (e.name !== 'AbortError') toast(e.message, true, 6000); }
  busy = false; refreshCreate();
};

// ───────── 서버 연결 ─────────
async function refreshStatus() {
  try {
    const st = await api('/api/status');
    state.status = st; state.settings = st.settings;
    $('#st-dot').className = 'dot ' + (st.mlx ? 'ok' : 'bad');
    $('#st-text').textContent = st.mlx ? '모델 서버 연결됨' : '모델 서버 꺼짐';
    const short = (id) => (id ? id.split('/').pop().replace(/-MLX-Serve.*|-8bit|-4bit/gi, '') : '없음');
    $('#st-detail').innerHTML = st.mlx
      ? `작곡: ${esc(short(st.models.music))}<br>작사: ${esc(short(st.models.chat))}<br>악보: 보컬 분리 ${st.separator ? '준비됨' : '없음'}${st.queue.generate + st.queue.transcribe ? `<br>대기 중인 작업 ${st.queue.generate + st.queue.transcribe}개` : ''}`
      : 'MLX-Serve 앱을 켜면 자동으로 연결됩니다.';
  } catch {
    $('#st-dot').className = 'dot bad'; $('#st-text').textContent = '서버와 연결이 끊겼습니다';
  }
  renderWorkspaces(); refreshCreate();
}
function connectEvents() {
  const es = new EventSource('/api/events');
  es.onmessage = (e) => {
    const { type, payload } = JSON.parse(e.data);
    if (type === 'song') {
      const isNew = !state.songs.has(payload.id);
      const before = state.songs.get(payload.id);
      state.songs.set(payload.id, payload);
      if (isNew || before.trashed !== payload.trashed || before.workspace !== payload.workspace || before.liked !== payload.liked) { renderList(); renderWorkspaces(); }
      else updateRow(payload);
      if (state.currentId === payload.id) setPlayerInfo(payload);
      scoreHandle?.onSongUpdate?.(payload, before);
      if (before && before.status === 'generating' && payload.status === 'ready' && !state.currentId) loadSong(payload.id, { autoplay: false });
    } else if (type === 'removed') {
      state.songs.delete(payload.id);
      // 완전히 지운 곡이 재생기에 올라 있었다면 멈추고 비운다(지운 곡이 계속 흐르지 않게)
      if (state.currentId === payload.id) {
        state.currentId = null;
        audio.pause(); audio.removeAttribute('src'); audio.load();
        setPlayerInfo(null);
        $('#pl-cur').textContent = '0:00'; $('#pl-dur').textContent = '0:00'; $('#pl-range').value = 0;
      }
      if (state.scoreOpen === payload.id) closeScore();
      renderList(); renderWorkspaces();
    }
  };
  es.onerror = () => { $('#st-dot').className = 'dot bad'; $('#st-text').textContent = '서버와 연결이 끊겼습니다'; };
  // 앱을 껐다 켠 뒤 다시 이어지면, 끊긴 동안 바뀐 것(끝난 곡·멈춘 작업)을 놓치지 않게 목록을 새로 받는다
  let opened = false;
  es.onopen = async () => {
    refreshStatus();
    if (opened) {
      try {
        const { songs } = await api('/api/songs');
        state.songs.clear();
        for (const s of songs) state.songs.set(s.id, s);
        renderList(); renderWorkspaces();
      } catch {}
    }
    opened = true;
  };
}
async function init() {
  const { songs } = await api('/api/songs');
  for (const s of songs) state.songs.set(s.id, s);
  await refreshStatus();
  renderWorkspaces(); renderList(); loadVoices(); connectEvents();
  setInterval(refreshStatus, 15000);
  // 처음 준비: 상태 상자를 누르면 열리고, 필수 항목이 빠져 있으면 처음 한 번 자동으로 연다
  const showSetup = () => openSetup({ api, modal, toast }).catch((e) => toast(e.message, true));
  $('#status-box').addEventListener('click', showSetup);
  try { const su = await api('/api/setup'); if (!su.ready && !sessionStorage.getItem('setupSeen')) { sessionStorage.setItem('setupSeen', '1'); showSetup(); } } catch {}
  const m = /#score=([\w]+)/.exec(location.hash);
  if (m && state.songs.has(m[1])) openScore(m[1]);
}
init().catch((e) => toast('서버에 연결하지 못했습니다: ' + e.message, true, 10000));
