// 악보 보기 · 편집 · 재생 · 내보내기
import * as core from './score-core.js';
import { ARR_STYLES, ARR_INSTRUMENTS, defaultInstruments, pickStyle } from './arrange.js';

const DURS = [[1, '16분'], [2, '8분'], [3, '점8분'], [4, '4분'], [6, '점4분'], [8, '2분'], [12, '점2분'], [16, '온']];
/** 가사·안내 글을 화면에 넣을 때 HTML로 읽히지 않게 한다 */
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const STAGE_HINT = '곡에서 보컬을 분리하고 멜로디, 박자, 코드를 받아 적는 중입니다.';

export function openScoreEditor(root, ctx) {
  const { api, toast, icon, paintIcons, askText, confirmBox, showMenu, modal, audio } = ctx;
  const songId = ctx.song.id;
  const st = {
    score: null, tokens: [], visual: null, sel: null, range: null, undo: [], redo: [],
    playing: false, useAudio: true, melodyOn: true, chordsOn: false, clickOn: false,
    saveTimer: 0, dirty: false, destroyed: false, lastCoalesce: null, elByTok: [], curTok: -1,
  };

  root.innerHTML = `
    <div class="sv-head">
      <button class="btn line" data-a="back">${icon('back').replace('<svg', '<svg width="16" height="16"')} 보관함</button>
      <div style="min-width:0"><div class="sv-title"></div><div class="sv-sub"></div></div>
      <div class="sv-spacer"></div>
      <div class="sv-save"></div>
      <button class="btn primary" data-a="fromScore" style="width:auto;padding:0 16px;height:38px" title="이 악보의 가락·코드·박자를 뼈대로 삼아 곡을 만듭니다">♪ 이 악보로 곡 만들기</button>
      <button class="btn ghost" data-a="export">${icon('download').replace('<svg', '<svg width="16" height="16"')} 내보내기</button>
    </div>
    <div class="sv-tools" hidden>
      <div class="tg">
        <button class="tb" data-a="play" title="재생/멈춤 (스페이스)" style="min-width:74px"></button>
        <button class="tb" data-t="useAudio" title="원곡을 함께 틀기">원곡</button>
        <button class="tb" data-t="melodyOn" title="악보 멜로디 소리">멜로디</button>
        <button class="tb" data-t="chordsOn" title="코드 반주 소리">코드</button>
        <button class="tb" data-t="clickOn" title="메트로놈">박자</button>
      </div>
      <div class="tg">
        <button class="tb" data-a="undo" title="되돌리기 (⌘Z)">${icon('undo').replace('<svg', '<svg width="16" height="16"')}</button>
        <button class="tb" data-a="redo" title="다시 하기 (⇧⌘Z)">${icon('redo').replace('<svg', '<svg width="16" height="16"')}</button>
      </div>
      <div class="tg"><span class="lbl">길이</span>${DURS.map(([d, n]) => `<button class="tb" data-d="${d}" title="${n}음표">${n}</button>`).join('')}</div>
      <div class="tg"><span class="lbl">음높이</span>
        <button class="tb" data-a="up" title="반음 올리기 (↑)">▲</button><button class="tb" data-a="down" title="반음 내리기 (↓)">▼</button>
        <button class="tb" data-a="octup" title="한 옥타브 올리기 (⇧↑)">8▲</button><button class="tb" data-a="octdown" title="한 옥타브 내리기 (⇧↓)">8▼</button>
      </div>
      <div class="tg"><span class="lbl">음표</span>
        <button class="tb" data-a="add" title="선택한 자리에 음표 넣기 (N)">넣기</button>
        <button class="tb" data-a="del" title="쉼표로 바꾸기 (Delete)">지우기</button>
        <button class="tb" data-a="split" title="둘로 나누기 (S)">나누기</button>
        <button class="tb" data-a="join" title="다음 음표와 합치기 (J)">합치기</button>
        <button class="tb" data-a="left" title="앞으로 당기기 (⌥←)">◀</button><button class="tb" data-a="right" title="뒤로 밀기 (⌥→)">▶</button>
      </div>
      <div class="tg"><span class="lbl">가사</span><input type="text" data-f="lyric" placeholder="음절" style="width:86px" title="입력 후 Enter 또는 스페이스: 다음 음표로">
        <span class="lbl" style="margin-left:8px">코드</span><input type="text" data-f="chord" placeholder="예: Am7" style="width:78px"></div>
      <div class="tg"><span class="lbl">조</span><select data-f="key"></select>
        <button class="tb" data-a="trdown" title="반음 아래로 조옮김">−</button><button class="tb" data-a="trup" title="반음 위로 조옮김">+</button></div>
      <div class="tg"><span class="lbl">박자</span><select data-f="timesig"><option>4/4</option><option>3/4</option><option>2/4</option><option>6/8</option><option>12/8</option></select>
        <span class="lbl" style="margin-left:8px">빠르기</span><input type="number" data-f="bpm" min="30" max="260" style="width:64px">
        <span class="lbl" style="margin-left:8px">음자리표</span><select data-f="clef"><option value="treble">높은음자리표</option><option value="treble-8">높은음자리표(8 아래)</option><option value="bass">낮은음자리표</option></select></div>
      <div class="tg"><span class="lbl">악보 형식</span><select data-f="layout" title="피아노: 오른손 멜로디 + 왼손 코드 / 멜로디: 한 줄 악보"><option value="piano">피아노 (멜로디 + 왼손 코드)</option><option value="lead">멜로디 한 줄</option></select>
        <button class="tb" data-a="lyricsToggle" title="가사 보이기/숨기기">가사 표시</button></div>
      <div class="tg"><button class="tb" data-a="tools">악보 도구 ▾</button></div>
    </div>
    <div class="sv-body">
      <div class="paper-wrap"><div class="paper"><div class="sv-wait">악보를 불러오는 중…</div></div></div>
      <div class="sv-side"></div>
    </div>`;
  paintIcons(root);
  const $ = (s) => root.querySelector(s);
  const $$ = (s) => [...root.querySelectorAll(s)];
  const paper = $('.paper'), wrap = $('.paper-wrap'), side = $('.sv-side');
  side.addEventListener('click', (e) => { if (e.target.closest('[data-a=verify]')) runVerify(); });
  const fLyric = $('[data-f=lyric]'), fChord = $('[data-f=chord]');
  $('[data-f=key]').innerHTML = core.KEY_OPTIONS.map((k, i) => `<option value="${i}">${core.keyInfo(k).label}</option>`).join('');

  const song = () => ctx.getSong() || ctx.song;
  const BT = () => core.barTicks(st.score);

  // ───────── 불러오기 ─────────
  async function load() {
    const s = song();
    $('.sv-title').textContent = s.title;
    try {
      const { score } = await api(`/api/songs/${songId}`);
      if (st.destroyed) return;
      if (score) {
        st.score = core.normalize(score);
        if (!st.score.title) st.score.title = s.title;
        st.undo = []; st.redo = []; st.sel = null; st.range = null;
        st.useAudio = !!s.hasAudio;
        $('.sv-tools').hidden = false;
        render(); renderSide(); syncControls();
      } else showWaiting();
    } catch (e) { paper.innerHTML = `<div class="sv-wait">악보를 불러오지 못했습니다.<br>${esc(e.message)}</div>`; }
  }
  function showWaiting() {
    const s = song();
    $('.sv-tools').hidden = true;
    st.score = null;
    if (s.scoreStatus === 'working' || s.scoreStatus === 'queued') {
      const pct = Math.round((s.scoreProgress?.ratio || 0) * 100);
      paper.innerHTML = `<div class="sv-wait"><div><b style="font-size:16px;color:#222">악보를 만드는 중입니다 · ${pct}%</b><br>${esc(s.scoreProgress?.label || '')}<br><span style="font-size:12px">${STAGE_HINT}</span></div></div>`;
    } else {
      paper.innerHTML = `<div class="sv-wait"><div>${s.scoreStatus === 'error' ? `악보를 만들지 못했습니다.<br><span style="font-size:12px">${esc(s.scoreError || '')}</span><br>` : '아직 악보가 없습니다.<br>'}<button class="btn ghost" style="margin-top:10px;color:#fff;background:#333" data-a="make">악보 만들기</button></div></div>`;
      paper.querySelector('[data-a=make]').onclick = () => ctx.retranscribe({}).catch((e) => toast(e.message, true));
    }
    $('.sv-sub').textContent = '';
    side.innerHTML = '';
  }

  // ───────── 그리기 ─────────
  function render() {
    if (!st.score) return;
    core.normalize(st.score);
    const keepScroll = wrap.scrollTop;
    const r = core.toAbc(st.score, { barsPerLine: 4 });
    st.tokens = r.tokens;
    st.abc = r.abc;
    const visual = window.ABCJS.renderAbc(paper, r.abc, {
      add_classes: true, responsive: 'resize', staffwidth: 1060, paddingtop: 8, paddingbottom: 30, paddingleft: 8, paddingright: 8,
      selectionColor: '#ff4d2e', selectTypes: ['note'], clickListener: onClick,
      format: {
        vocalfont: '"Apple SD Gothic Neo" 15', gchordfont: 'Helvetica 14 bold', annotationfont: 'Helvetica 12 italic',
        titlefont: '"Apple SD Gothic Neo" 22 bold', tempofont: 'Helvetica 12 bold',
      },
    });
    st.visual = visual[0];
    // 조각 ↔ 화면 요소 연결
    st.elByTok = new Array(st.tokens.length).fill(null);
    let ti = 0;
    try {
      for (const line of st.visual.lines || []) {
        for (const staff of line.staff || []) for (const voice of staff.voices || []) for (const el of voice) {
          if (el.el_type !== 'note' || el.startChar == null) continue;
          const sc = charStart(el.startChar);
          if (ti < st.tokens.length && sc < st.tokens[ti].start) continue; // 왼손 보표
          while (ti < st.tokens.length && st.tokens[ti].end <= sc) ti++;
          if (ti < st.tokens.length && sc >= st.tokens[ti].start && sc < st.tokens[ti].end) st.elByTok[ti] = el.abselem?.elemset || null;
        }
      }
    } catch {}
    st.curTok = -1;
    wrap.scrollTop = keepScroll;
    highlightSelection();
    const ki = core.keyInfo(st.score.key);
    $('.sv-sub').textContent = `${ki.label} · ${st.score.timeSig.join('/')} · 빠르기 ${st.score.bpm} · ${st.score.bars}마디 · 음표 ${st.score.notes.length}개`;
    $('.sv-title').textContent = st.score.title || song().title;
  }

  /** 악보 그리기 도구가 알려 주는 글자 위치는 앞의 빈칸을 포함할 때가 있다(코드·구간 표시가 붙은 음표). 빈칸을 건너뛴 실제 시작 위치 */
  function charStart(pos) { while (st.abc && st.abc[pos] === ' ') pos++; return pos; }
  function tokensOfNote(n) {
    const ni = st.score.notes.indexOf(n);
    return st.tokens.filter((t) => t.ni === ni && !t.rest);
  }
  function highlightSelection() {
    const eng = st.visual?.engraver;
    if (!eng) return;
    try {
      let a = -1, b = -1;
      if (st.range) {
        const toks = st.tokens.filter((t) => t.t >= st.range.a && t.t <= st.range.b && !t.rest);
        if (toks.length) { a = toks[0].start; b = toks[toks.length - 1].end; }
      } else if (st.sel?.note) {
        const toks = tokensOfNote(st.sel.note);
        if (toks.length) { a = toks[0].start; b = toks[toks.length - 1].end; }
      } else if (st.sel?.rest) {
        const tok = st.tokens.find((t) => t.rest && t.t === st.sel.rest.t);
        if (tok) { a = tok.start; b = tok.end; }
      }
      if (a >= 0) eng.rangeHighlight(a, b); else eng.rangeHighlight(-1, -1);
    } catch {}
    syncControls();
  }

  function selTick() {
    if (st.range) return st.range.a;
    if (st.sel?.note) return st.sel.note.t;
    if (st.sel?.rest) return st.sel.rest.t;
    return null;
  }
  function selectToken(tok, extend) {
    if (!tok) return;
    if (extend && selTick() != null) {
      const anchor = st.range ? st.range.anchor : selTick();
      st.range = { anchor, a: Math.min(anchor, tok.t), b: Math.max(anchor, tok.t) };
      st.sel = null;
    } else {
      st.range = null;
      st.sel = tok.rest ? { rest: { t: tok.t, d: tok.d } } : { note: st.score.notes[tok.ni] };
    }
    highlightSelection();
    renderSide();
  }
  function onClick(abcElem, tuneNumber, classes, analysis, drag, ev) {
    const pos = charStart(abcElem.startChar);
    const tok = st.tokens.find((t) => pos >= t.start && pos < t.end);
    if (!tok) return;
    selectToken(tok, ev?.shiftKey);
    if (st.playing) seekToTick(tok.t);
    else if (!tok.rest) beep(tok.p, 0.35);
    if (document.activeElement === fLyric) fLyric.select();
  }
  function moveSel(dir) {
    const cur = selTick();
    const heads = st.tokens.filter((t) => t.rest || t.first);
    if (!heads.length) return;
    let i = cur == null ? (dir > 0 ? -1 : heads.length) : heads.findIndex((t) => t.t === cur);
    if (i < 0 && cur != null) i = heads.findIndex((t) => t.t > cur) - (dir > 0 ? 1 : 0);
    const next = heads[Math.max(0, Math.min(heads.length - 1, i + dir))];
    selectToken(next);
    scrollToToken(st.tokens.indexOf(next));
  }
  function moveToNextNote(dir = 1) {
    const cur = selTick() ?? -1;
    const notes = st.score.notes;
    const n = dir > 0 ? notes.find((x) => x.t > cur) : [...notes].reverse().find((x) => x.t < cur);
    if (n) { st.range = null; st.sel = { note: n }; highlightSelection(); renderSide(); scrollToToken(st.tokens.findIndex((t) => t.ni === notes.indexOf(n))); }
    return n;
  }
  function scrollToToken(i) {
    const els = st.elByTok[i];
    const el = els && els[0];
    if (!el || !el.getBoundingClientRect) return;
    const r = el.getBoundingClientRect(), w = wrap.getBoundingClientRect();
    if (r.top < w.top + 40 || r.bottom > w.bottom - 60) wrap.scrollTop += r.top - w.top - w.height / 3;
  }

  // ───────── 편집 ─────────
  const snapshot = () => JSON.stringify({ ...st.score, sync: undefined });
  function commit(fn, coalesce) {
    if (!st.score || st.destroyed) return;
    const selInfo = st.sel?.note ? { ni: st.score.notes.indexOf(st.sel.note) } : null;
    const pushed = !(coalesce && st.lastCoalesce === coalesce);
    const redoBefore = st.redo;
    if (pushed) {
      st.undo.push({ data: snapshot(), sync: st.score.sync });
      if (st.undo.length > 200) st.undo.shift();
      st.redo = [];
    }
    st.lastCoalesce = coalesce || null;
    const res = fn(st.score);
    // 아무것도 바뀌지 않았으면(더 옮길 수 없음 등) 되돌리기 기록을 남기지 않는다
    if (res === false) { if (pushed) { st.undo.pop(); st.redo = redoBefore; st.lastCoalesce = null; } return; }
    core.normalize(st.score);
    if (st.sel?.note && !st.score.notes.includes(st.sel.note)) st.sel = selInfo && st.score.notes[selInfo.ni] ? { note: st.score.notes[selInfo.ni] } : null;
    render(); renderSide(); scheduleSave();
  }
  function restore(entry) {
    const sync = entry.sync;
    // 되돌린 뒤에도 같은 자리의 음표를 계속 고른 채로 둔다
    const ni = st.sel?.note ? st.score.notes.indexOf(st.sel.note) : -1;
    st.score = JSON.parse(entry.data);
    st.score.sync = sync;
    st.sel = ni >= 0 && st.score.notes[ni] ? { note: st.score.notes[ni] } : null;
    st.lastCoalesce = null;
    render(); renderSide(); scheduleSave();
  }
  function undo() { if (st.destroyed) return; const e = st.undo.pop(); if (!e) return; st.redo.push({ data: snapshot(), sync: st.score.sync }); restore(e); }
  function redo() { if (st.destroyed) return; const e = st.redo.pop(); if (!e) return; st.undo.push({ data: snapshot(), sync: st.score.sync }); restore(e); }

  function targets() {
    if (st.range) return st.score.notes.filter((n) => n.t >= st.range.a && n.t <= st.range.b);
    return st.sel?.note ? [st.sel.note] : [];
  }
  function defaultPitch(t) {
    const before = [...st.score.notes].reverse().find((n) => n.t < t), after = st.score.notes.find((n) => n.t > t);
    return (before || after)?.p ?? (st.score.clef === 'bass' ? 48 : st.score.clef === 'treble-8' ? 57 : 67);
  }
  /** 선택한 쉼표 자리에 음표를 만든다 */
  function ensureNote(pitch) {
    if (st.sel?.note) return st.sel.note;
    if (!st.sel?.rest) return null;
    const { t, d } = st.sel.rest;
    const n = { t, d: Math.min(d, st.score.tpb), p: pitch ?? defaultPitch(t) };
    st.score.notes.push(n);
    st.sel = { note: n };
    return n;
  }
  function shiftPitch(delta) {
    if (st.sel?.rest) return commit(() => { const n = ensureNote(); beep(n.p); });
    const ts = targets();
    if (!ts.length) return;
    commit(() => { for (const n of ts) n.p = Math.max(24, Math.min(108, n.p + delta)); }, 'pitch:' + ts.length + ':' + ts[0].t);
    if (ts.length === 1) beep(ts[0].p);
  }
  function setLetter(letter) {
    const ki = core.keyInfo(st.score.key);
    const pc = (core.spell(60, ki, st.score.key), ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 })[letter] + ki.alter[letter]);
    const t = selTick(); if (t == null) return;
    const ref = st.sel?.note ? st.sel.note.p : defaultPitch(t);
    let best = null;
    for (let o = -1; o <= 9; o++) { const p = o * 12 + ((pc % 12) + 12) % 12; if (best === null || Math.abs(p - ref) < Math.abs(best - ref)) best = p; }
    commit(() => { const n = ensureNote(best); n.p = best; });
    beep(best);
  }
  function setDuration(d) {
    const n = st.sel?.note;
    if (!n) { if (st.sel?.rest) commit(() => { const x = ensureNote(); x.d = d; trimAfter(x); }); return; }
    commit(() => { n.d = d; trimAfter(n); });
  }
  function trimAfter(n) {
    const end = n.t + n.d;
    for (const o of st.score.notes) {
      if (o === n || o.t < n.t) continue;
      if (o.t < end) { const oe = o.t + o.d; if (oe > end) { o.d = oe - end; o.t = end; } else o.d = 0; }
    }
    st.score.notes = st.score.notes.filter((x) => x.d > 0);
  }
  function resize(delta) {
    const n = st.sel?.note; if (!n) return;
    const g = 1;
    if (n.d + delta * g < 1) return;
    commit(() => { n.d += delta * g; trimAfter(n); }, 'resize:' + n.t);
  }
  function nudge(dir) {
    const n = st.sel?.note; if (!n) return;
    const notes = st.score.notes, i = notes.indexOf(n);
    commit(() => {
      if (dir < 0) {
        if (n.t === 0) return false;
        const prev = notes[i - 1];
        if (prev && prev.t + prev.d > n.t - 1) { if (prev.d <= 1) return false; prev.d -= 1; }
        n.t -= 1;
      } else {
        const next = notes[i + 1];
        if (next && n.t + 1 + n.d > next.t) { if (n.d <= 1) return false; n.d -= 1; }
        n.t += 1;
      }
    }, 'nudge:' + i);
  }
  function deleteSel() {
    const ts = targets();
    if (!ts.length) return;
    const first = ts[0];
    commit(() => { st.score.notes = st.score.notes.filter((n) => !ts.includes(n)); st.sel = { rest: { t: first.t, d: first.d } }; st.range = null; });
  }
  function addNote() {
    if (st.sel?.rest) return commit(() => { const n = ensureNote(); beep(n.p); });
    const n = st.sel?.note;
    if (!n) return toast('음표를 넣을 자리(쉼표나 음표)를 먼저 눌러 주세요.');
    commit(() => {
      const nn = { t: n.t + n.d, d: n.d, p: n.p };
      st.score.notes.push(nn); trimAfter(nn); st.sel = { note: nn };
    });
  }
  function splitNote() {
    const n = st.sel?.note; if (!n || n.d < 2) return;
    commit(() => { const d1 = Math.floor(n.d / 2); st.score.notes.push({ t: n.t + d1, d: n.d - d1, p: n.p }); n.d = d1; });
  }
  function joinNext() {
    const n = st.sel?.note; if (!n) return;
    const notes = st.score.notes, next = notes[notes.indexOf(n) + 1];
    if (!next) return;
    commit(() => { n.d = next.t + next.d - n.t; if (next.l) { n.l = (n.l || '') + next.l; n.h = next.h; } st.score.notes = notes.filter((x) => x !== next); });
  }
  function setLyric(text) {
    const n = st.sel?.note; if (!n) return;
    commit(() => {
      let v = text.trim();
      const hy = /-$/.test(v);
      v = v.replace(/-+$/, '');
      if (v) { n.l = v; if (hy) n.h = true; else delete n.h; } else { delete n.l; delete n.h; }
    }, 'lyric:' + st.score.notes.indexOf(n));
  }
  function setChord(text) {
    const t = selTick(); if (t == null) return;
    commit((s) => { s.chords = s.chords.filter((c) => c.t !== t); const v = text.trim(); if (v) s.chords.push({ t, s: v }); }, 'chord:' + t);
  }
  /** 전체를 n칸 밀거나 당긴다 (원곡과의 시간 맞춤은 유지) */
  function shiftAll(k) {
    commit((s) => {
      if (k < 0 && s.notes.some((n) => n.t + k < 0)) { toast('더 당길 수 없습니다.'); return false; }
      if (s.sync?.beats?.length > 1) {
        const old = { ...s, sync: s.sync, swing: null }; // 박 지도는 스윙을 빼고 다시 잰다
        const nb = [];
        for (let i = 0; i < s.sync.beats.length; i++) nb.push(+core.tickToTime(old, i * s.tpb - k).toFixed(4));
        s.sync = { beats: nb };
      }
      for (const n of s.notes) n.t += k;
      for (const c of s.chords) c.t = Math.max(0, c.t + k);
      for (const c of s.sections) c.t = Math.max(0, c.t + k);
      if (st.sel?.rest) st.sel = null;
    });
  }
  function setTimeSig(str) {
    const [num, den] = str.split('/').map(Number);
    commit((s) => {
      const m = core.meterOf(num, den);
      if (m.tpb !== s.tpb) {
        if (s.sync?.beats?.length > 1) {
          const total = (s.sync.beats.length - 1) * s.tpb;
          const nb = [];
          const flat = { ...s, swing: null };
          for (let t = 0; t <= total; t += m.tpb) nb.push(+core.tickToTime(flat, t).toFixed(4));
          s.sync = { beats: nb };
        }
        s.bpm = Math.round((s.bpm * s.tpb) / m.tpb);
        if (m.tpb !== 4) delete s.swing; // 스윙은 4분음표 박자에서만 쓴다
      }
      s.timeSig = [num, den]; s.tpb = m.tpb; s.beatsPerBar = m.beatsPerBar; s.minBars = 1;
    });
  }
  function transposeAll(semis) {
    commit((s) => {
      const newKey = { tonic: (((s.key.tonic + semis) % 12) + 12) % 12, mode: s.key.mode };
      const ts = st.range ? targets() : null;
      if (ts && ts.length) { for (const n of ts) n.p += semis; return; }
      core.transpose(s, semis, newKey);
    });
  }
  function simplify() {
    commit((s) => {
      for (const n of s.notes) { const a = Math.round(n.t / 2) * 2; let b = Math.round((n.t + n.d) / 2) * 2; if (b <= a) b = a + 2; n.t = a; n.d = b - a; }
      const out = [];
      for (const n of s.notes.sort((x, y) => x.t - y.t)) {
        const p = out[out.length - 1];
        if (p && p.t === n.t) { if (n.l) p.l = (p.l || '') + n.l; continue; }
        out.push(n);
      }
      s.notes = out; s.grid = 2;
    });
  }
  async function reflowLyrics() {
    const start = st.sel?.note ? st.score.notes.indexOf(st.sel.note) : 0;
    const text = await askText(st.sel?.note ? '가사 다시 붙이기 (선택한 음표부터 한 음절씩)' : '가사 다시 붙이기 (첫 음표부터 한 음절씩)', song().lyrics || '', { multiline: true, okLabel: '붙이기', placeholder: '가사를 붙여 넣으세요. [Verse] 같은 표시는 건너뜁니다.' });
    if (text == null) return;
    const syl = core.syllabify(text);
    commit((s) => {
      for (let i = start; i < s.notes.length; i++) { delete s.notes[i].l; delete s.notes[i].h; }
      for (let i = 0; i < syl.length && start + i < s.notes.length; i++) { s.notes[start + i].l = syl[i].s; if (syl[i].h) s.notes[start + i].h = true; }
    });
    toast(`음절 ${Math.min(syl.length, st.score.notes.length - start)}개를 붙였습니다.${syl.length > st.score.notes.length - start ? ' (음표가 모자라 일부는 남았습니다)' : ''}`);
  }
  async function setSection() {
    const t = selTick(); if (t == null) return toast('구간이 시작되는 음표를 먼저 눌러 주세요.');
    const cur = st.score.sections.find((c) => c.t === t)?.name || '';
    const name = await askText('구간 이름 (비우면 지움)', cur, { placeholder: '예: Verse, Chorus, 후렴' });
    if (name == null) return;
    commit((s) => { s.sections = s.sections.filter((c) => c.t !== t); if (name.trim()) s.sections.push({ t, name: name.trim() }); });
  }
  function retranscribeDialog() {
    const s = song();
    modal(`<h3>악보 다시 받아 적기</h3>
      <div class="muted" style="margin-bottom:10px">원곡을 다시 분석해 악보를 새로 만듭니다. 지금까지 고친 내용은 새 악보로 바뀝니다.</div>
      <div class="grid2">
        <label>음표 자리 <select data-k="grid"><option value="auto">정박 위주 (기본)</option><option value="16">들리는 그대로 (16분 자리까지 세밀하게)</option><option value="8">8분음표까지만 (가장 단순하게)</option></select></label>
        <label>박자 <select data-k="timeSig"><option value="auto"${s.type === 'upload' && !['4/4', '3/4', '2/4', '6/8'].includes(s.params?.timeSig) ? ' selected' : ''}>자동 (들어 보고 정함)</option>${['4/4', '3/4', '2/4', '6/8'].map((x) => `<option${x === (s.params?.timeSig || '4/4') ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
        <label>빠르기 힌트(BPM) <input data-k="bpm" type="number" min="40" max="220" value="${s.params?.bpm || ''}" placeholder="자동" style="background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:7px 10px"></label>
        <label>보컬 분리 <select data-k="redo"><option value="">기존 결과 사용 (빠름)</option><option value="1">다시 분리</option></select></label>
        <label class="span2">스윙·셔플 <select data-k="swing"><option value="">자동 (엇박을 늦게 부르는 곡이면 스윙으로 적음)</option><option value="off">쓰지 않음 (항상 고른 박으로 적음)</option></select></label>
      </div>
      <div style="margin-top:12px" class="muted">가사 (음표 밑에 붙일 글)</div>
      <textarea data-k="lyrics" rows="7">${(s.lyrics || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</textarea>
      <div class="modal-actions"><button class="btn line" data-a="no">취소</button><button class="btn ghost" data-a="ok">다시 받아 적기</button></div>`, (box, close) => {
      box.querySelector('[data-a=no]').onclick = close;
      box.querySelector('[data-a=ok]').onclick = async () => {
        const v = (k) => box.querySelector(`[data-k=${k}]`).value;
        close();
        try { await ctx.retranscribe({ grid: v('grid'), timeSig: v('timeSig'), bpm: v('bpm') || null, lyrics: v('lyrics'), redoVocals: !!v('redo'), swing: v('swing') || undefined }); showWaiting(); } catch (e) { toast(e.message, true); }
      };
    });
  }
  /** 이 악보로 곡 만들기: 악보를 안내 음원으로 바꿔 그 가락·박자대로 곡을 만든다 */
  function fromScoreDialog() {
    if (!st.score || !st.score.notes.length) return toast('악보에 음표가 없습니다.', true);
    const s = song();
    const secs = Math.round(core.tickToTime(st.score, st.score.bars * BT()));
    const guess = pickStyle(st.score, s.style || '');
    const styleName = (id) => (ARR_STYLES.find((x) => x.id === id) || {}).name || id;
    const introDone = !!s.introAdded && !s.hasAudio; // 이 악보에는 이미 전주·후주가 붙어 있다
    ctx.modal(`<h3>이 악보로 곡 만들기</h3>
      <div class="muted" style="margin-bottom:10px;line-height:1.6">악보의 <b>가락·코드·박자·길이(${Math.floor(secs / 60)}분 ${secs % 60}초)</b>를 뼈대로 삼아 곡을 만듭니다. 가사는 악보에 적힌 대로 부릅니다.${s.hasAudio ? '<br>지금 곡은 그대로 두고, 보관함에 <b>새 곡</b>으로 만듭니다.' : ''}</div>
      <div class="muted">스타일</div>
      <textarea data-k="style" rows="3" placeholder="예: 잔잔한 어쿠스틱 발라드, 따뜻한 여성 보컬, 피아노">${(s.style || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')}</textarea>
      <div class="grid2" style="margin-top:10px">
        <label>악보를 따르는 정도 <select data-k="follow">
          <option value="free">자유롭게 (가사가 가장 또렷함)</option>
          <option value="balanced" selected>균형 (권장)</option>
          <option value="strict">악보대로 (가락을 가장 잘 따름)</option>
        </select></label>
        <label>만들 곡 수 <select data-k="count"><option value="1">1곡</option><option value="2">2곡 (서로 다른 연주)</option></select></label>
      </div>
      <div class="muted" style="margin-top:8px;font-size:12px;line-height:1.6">자유롭게: 가락은 느슨하게 따릅니다. 악보대로: 반주가 옅어지고 발음이 흐려질 수 있습니다.</div>
      <div class="arr-box" style="margin-top:14px;border:1px solid var(--line);border-radius:10px;padding:12px">
        <label class="switch"><input type="checkbox" data-k="arrOn" checked><span></span>악기 더하기 (가락만 있는 악보에 반주 악기를 붙여 풍성하게)</label>
        <div data-k="arrBody">
          <div class="grid2">
            <label>반주 스타일 <select data-k="arrStyle">${ARR_STYLES.map((x) => `<option value="${x.id}">${x.id === 'auto' ? `자동 (${styleName(guess)})` : x.name}</option>`).join('')}</select></label>
            <label>풍성함 <select data-k="arrFull"><option value="1">간결하게</option><option value="2" selected>보통</option><option value="3">풍성하게</option></select></label>
          </div>
          <div class="muted" style="margin-top:10px;font-size:12px;font-weight:600">더할 악기</div>
          <div data-k="arrInst" style="display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:6px">${ARR_INSTRUMENTS.map((x) => `<label style="display:inline-flex;align-items:center;gap:5px;font-size:13px;cursor:pointer"><input type="checkbox" value="${x.id}">${x.name}</label>`).join('')}</div>
          <div class="grid2">
            <label>전주 <select data-k="arrIntro"${introDone ? ' disabled' : ''}><option value="0">없음</option><option value="2">2마디</option><option value="4">4마디</option></select></label>
            <label>후주 <select data-k="arrOutro"${introDone ? ' disabled' : ''}><option value="0">없음</option><option value="2">2마디</option><option value="4">4마디</option></select></label>
          </div>
          ${introDone ? '<div class="muted" style="margin-top:6px;font-size:12px">이 악보에는 전주·후주가 이미 붙어 있습니다.</div>' : ''}
          <div style="display:flex;gap:8px;align-items:center;margin-top:12px;flex-wrap:wrap">
            <button class="btn line" data-a="arrPlay" style="width:auto;padding:0 12px;height:32px">▶ 편곡 미리 듣기</button>
            <button class="btn line" data-a="arrMidi" style="width:auto;padding:0 12px;height:32px" title="가락과 더한 악기를 악기별 트랙으로 나눈 MIDI 파일. 개러지밴드·로직 같은 음악 프로그램에서 고칠 수 있습니다">악기별 MIDI 받기</button>
            <span class="muted" data-k="arrMsg" style="font-size:12px"></span>
          </div>
          <div class="muted" style="margin-top:8px;font-size:12px;line-height:1.6">미리 듣기는 앞 40초를 컴퓨터 악기 소리로 들려줍니다. 실제 곡은 이 편곡을 뼈대로 생성 모델이 진짜 악기 소리로 다시 연주합니다.<br>악기를 더하면 반주가 훨씬 두터워지는 대신 가락을 따르는 정도가 조금 낮아집니다. 가락과 가사를 가장 또렷하게 하려면 끄고 만드세요.</div>
        </div>
      </div>
      <div class="muted" style="margin-top:10px;font-size:12px;line-height:1.6">만든 뒤에는 곡이 악보를 얼마나 따랐는지 재서 오른쪽 "연주 검증"에 보여 줍니다. 생성 모델은 악보를 음표 하나하나 그대로 부르지는 못합니다.</div>
      <div class="modal-actions"><button class="btn line" data-a="no">취소</button><button class="btn ghost" data-a="ok">곡 만들기</button></div>`, (box, close) => {
      const q = (k) => box.querySelector(`[data-k=${k}]`);
      const v = (k) => q(k).value;
      const boxes = () => [...q('arrInst').querySelectorAll('input')];
      // 스타일을 바꾸면 그 스타일에 맞는 악기를 기본으로 고른다(직접 고른 뒤에는 건드리지 않는다)
      let touched = false;
      const setDefaults = () => { if (touched) return; const want = defaultInstruments(v('arrStyle') === 'auto' ? pickStyle(st.score, v('style')) : v('arrStyle')); for (const c of boxes()) c.checked = want.includes(c.value); };
      setDefaults();
      q('arrStyle').onchange = setDefaults;
      q('arrInst').onchange = () => { touched = true; };
      q('arrOn').onchange = () => { q('arrBody').style.display = q('arrOn').checked ? '' : 'none'; stop(); };
      const arrange = () => (q('arrOn').checked ? { on: true, style: v('arrStyle'), instruments: boxes().filter((c) => c.checked).map((c) => c.value), fullness: +v('arrFull'), intro: introDone ? 0 : +v('arrIntro'), outro: introDone ? 0 : +v('arrOutro') } : { on: false });
      // 미리 듣기
      let player = null, url = null;
      const stop = () => { if (player) { player.pause(); player = null; } if (url) { URL.revokeObjectURL(url); url = null; } const b = box.querySelector('[data-a=arrPlay]'); if (b) b.textContent = '▶ 편곡 미리 듣기'; };
      const fetchArr = async (format) => {
        const r = await fetch(`/api/songs/${songId}/arrange`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ score: st.score, style: v('style'), arrange: arrange(), format }) });
        if (!r.ok) { let msg = '편곡을 만들지 못했습니다.'; try { msg = (await r.json()).error || msg; } catch {} throw new Error(msg); }
        let info = {}; try { info = JSON.parse(decodeURIComponent(r.headers.get('x-arrange') || '%7B%7D')); } catch {}
        return { blob: await r.blob(), info };
      };
      const names = (ids) => (ids || []).map((id) => (ARR_INSTRUMENTS.find((x) => x.id === id) || {}).name || id).join(', ');
      box.querySelector('[data-a=arrPlay]').onclick = async (e) => {
        if (player) return stop();
        const b = e.currentTarget; b.disabled = true; q('arrMsg').textContent = '편곡을 만드는 중…';
        try {
          const { blob, info } = await fetchArr('wav');
          if (!box.isConnected) return;
          url = URL.createObjectURL(blob); player = new Audio(url);
          try { audio.pause(); } catch {}
          player.onended = stop;
          await player.play();
          b.textContent = '■ 멈춤';
          q('arrMsg').textContent = `${styleName(info.style)} · ${names(info.instruments)}`;
        } catch (err) { stop(); q('arrMsg').textContent = ''; toast(err.message, true); }
        finally { b.disabled = false; }
      };
      box.querySelector('[data-a=arrMidi]').onclick = async () => {
        try {
          const { blob } = await fetchArr('mid');
          const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${(s.title || '악보').replace(/[\\/:*?"<>|]/g, '_')} (편곡).mid`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
          toast('악기별 MIDI 파일을 받았습니다.');
        } catch (err) { toast(err.message, true); }
      };
      box.querySelector('[data-a=no]').onclick = () => { stop(); close(); };
      box.querySelector('[data-a=ok]').onclick = async () => {
        const body = { score: st.score, style: v('style'), follow: v('follow'), count: +v('count'), arrange: arrange() };
        stop();
        close();
        try {
          const { songs } = await api(`/api/songs/${songId}/from-score`, { method: 'POST', body });
          st.dirty = false;
          toast(songs.some((x) => x.id !== songId) ? '보관함에 새 곡으로 만들기 시작했습니다.' : '곡을 만들기 시작했습니다. 끝나면 이 화면에서 원곡과 함께 들을 수 있습니다.');
        } catch (e) { toast(e.message, true); }
      };
    });
  }
  /** 스윙 표시를 끔 → 8분 스윙 → 16분 스윙 → 끔 순서로 바꾼다. 음표는 그대로이고 연주 시간만 달라진다 */
  function cycleSwing() {
    const cur = core.swingOf(st.score);
    commit((s) => {
      if (!cur) s.swing = { unit: 8, ratio: 0.667 };
      else if (cur.unit === 8) s.swing = { unit: 16, ratio: 0.64 };
      else s.swing = null;
    });
    const now = core.swingOf(st.score);
    toast(now ? `${now.unit === 16 ? '16분' : '8분'} 스윙으로 연주합니다. 악보에는 "Swing"으로 표시됩니다.` : '스윙을 껐습니다. 고른 박으로 연주합니다.');
  }
  function toolsMenu(anchor) {
    showMenu(anchor, [
      { icon: 'edit', label: '가사 한꺼번에 다시 붙이기', run: reflowLyrics },
      { icon: 'score', label: '구간 이름 붙이기 (Verse 등)', run: setSection },
      '-',
      { label: '전체 16분음표 앞으로 당기기', run: () => shiftAll(-1) },
      { label: '전체 16분음표 뒤로 밀기', run: () => shiftAll(1) },
      { label: '첫 박 위치: 한 박 앞으로', run: () => shiftAll(-st.score.tpb) },
      { label: '첫 박 위치: 한 박 뒤로', run: () => shiftAll(st.score.tpb) },
      '-',
      { label: '전체 한 옥타브 올리기', run: () => commit((s) => { for (const n of s.notes) n.p += 12; }) },
      { label: '전체 한 옥타브 내리기', run: () => commit((s) => { for (const n of s.notes) n.p -= 12; }) },
      { label: '8분음표 단위로 단순하게', run: simplify },
      ...(st.score.tpb === 4 ? [{ label: `스윙(엇박을 늦게 연주): ${core.swingOf(st.score) ? (core.swingOf(st.score).unit === 16 ? '16분 스윙' : '8분 스윙') : '끔'} → 바꾸기`, run: cycleSwing }] : []),
      { label: '코드 모두 지우기', run: () => commit((s) => { s.chords = []; }) },
      { label: '마디 4개 더 만들기', run: () => commit((s) => { s.minBars = s.bars + 4; }) },
      '-',
      { icon: 'refresh', label: '원곡에서 다시 받아 적기…', run: retranscribeDialog },
      { icon: 'restore', label: '자동으로 만든 처음 악보로 되돌리기', run: async () => { if (!(await confirmBox('처음 악보로 되돌릴까요?', '직접 고친 내용이 사라집니다.', '되돌리기'))) return; try { const { score } = await api(`/api/songs/${songId}/score/reset`, { method: 'POST' }); st.undo.push({ data: snapshot(), sync: st.score.sync }); st.score = core.normalize(score); st.sel = null; st.range = null; render(); renderSide(); } catch (e) { toast(e.message, true); } } },
    ]);
  }

  // ───────── 저장 ─────────
  function scheduleSave() {
    if (st.destroyed) return;
    st.dirty = true;
    $('.sv-save').textContent = '저장 중…';
    clearTimeout(st.saveTimer);
    st.saveTimer = setTimeout(saveNow, 700);
  }
  async function saveNow() {
    if (!st.dirty || !st.score) return;
    st.dirty = false;
    clearTimeout(st.saveTimer);
    try { await api(`/api/songs/${songId}/score`, { method: 'PUT', body: st.score }); if (!st.dirty && !st.destroyed) $('.sv-save').textContent = '저장됨'; }
    catch (e) { st.dirty = true; if (!st.destroyed) $('.sv-save').textContent = '저장 실패'; }
  }

  // ───────── 소리 ─────────
  let ac = null, master = null, voices = [];
  function audioCtx() {
    if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.gain.value = 0.9; master.connect(ac.destination); }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }
  const freq = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function tone(midi, when, dur, gain = 0.22, type = 'triangle') {
    const c = audioCtx();
    const o = c.createOscillator(), o2 = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = freq(midi);
    o2.type = 'sine'; o2.frequency.value = freq(midi) * 2;
    const g2 = c.createGain(); g2.gain.value = 0.25;
    o.connect(g); o2.connect(g2); g2.connect(g); g.connect(master);
    const a = Math.max(c.currentTime, when), rel = 0.07;
    g.gain.setValueAtTime(0.0001, a);
    g.gain.exponentialRampToValueAtTime(gain, a + 0.012);
    g.gain.exponentialRampToValueAtTime(gain * 0.65, a + Math.min(0.25, dur * 0.5) + 0.012);
    g.gain.setValueAtTime(gain * 0.65, a + Math.max(0.03, dur - 0.02));
    g.gain.exponentialRampToValueAtTime(0.0001, a + dur + rel);
    o.start(a); o2.start(a); o.stop(a + dur + rel + 0.02); o2.stop(a + dur + rel + 0.02);
    const v = { o, o2, g, end: a + dur + rel };
    voices.push(v);
    if (voices.length > 200) voices = voices.filter((x) => x.end > c.currentTime);
    return v;
  }
  function click(when, strong) {
    const c = audioCtx();
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'square'; o.frequency.value = strong ? 1600 : 1000;
    o.connect(g); g.connect(master);
    g.gain.setValueAtTime(strong ? 0.12 : 0.07, when); g.gain.exponentialRampToValueAtTime(0.0001, when + 0.04);
    o.start(when); o.stop(when + 0.05);
  }
  function beep(midi, dur = 0.3) { try { tone(midi, audioCtx().currentTime, dur, 0.2); } catch {} }
  function silence() {
    if (!ac) return;
    const now = ac.currentTime;
    for (const v of voices) { try { v.g.gain.cancelScheduledValues(now); v.g.gain.setValueAtTime(0.0001, now); v.o.stop(now + 0.02); v.o2.stop(now + 0.02); } catch {} }
    voices = [];
  }

  // 재생 위치(초) ↔ 칸
  const withAudio = () => st.useAudio && song().hasAudio;
  const tickSecConst = () => 60 / st.score.bpm / st.score.tpb;
  // 스윙 표시가 있으면 엇박을 늦춰 연주한다
  const tickToSec = (t) => (withAudio() ? core.tickToTime(st.score, t) : core.swingWarp(st.score, t / st.score.tpb) * st.score.tpb * tickSecConst());
  const secToTick = (s) => (withAudio() ? core.timeToTick(st.score, s) : core.swingUnwarp(st.score, s / tickSecConst() / st.score.tpb) * st.score.tpb);
  let clock = { t0: 0, start: 0 }, sched = { timer: 0, noteI: 0, chordI: 0, beat: 0, lastPos: 0 }, raf = 0;
  const nowSec = () => (withAudio() ? audio.currentTime : audioCtx().currentTime - clock.t0 + clock.start);
  const acTimeFor = (sec) => audioCtx().currentTime + (sec - nowSec());

  function resetSchedule(pos) {
    const tick = secToTick(pos);
    sched.noteI = st.score.notes.findIndex((n) => n.t + n.d > tick + 0.01);
    if (sched.noteI < 0) sched.noteI = st.score.notes.length;
    sched.chordI = st.score.chords.findIndex((c) => c.t >= tick - 0.01);
    if (sched.chordI < 0) sched.chordI = st.score.chords.length;
    sched.beat = Math.ceil(tick / st.score.tpb - 0.001);
    sched.lastPos = pos;
  }
  function pump() {
    if (!st.playing || !st.score) return;
    const pos = nowSec();
    if (Math.abs(pos - sched.lastPos) > 0.6) { silence(); resetSchedule(pos); }
    sched.lastPos = pos;
    const horizon = pos + 0.35;
    const s = st.score;
    while (sched.noteI < s.notes.length) {
      const n = s.notes[sched.noteI];
      const a = tickToSec(n.t);
      if (a > horizon) break;
      const b = tickToSec(n.t + n.d);
      if (st.melodyOn && b > pos) tone(n.p, acTimeFor(Math.max(a, pos)), Math.max(0.05, b - Math.max(a, pos) - 0.02), withAudio() ? 0.2 : 0.26);
      sched.noteI++;
    }
    while (sched.chordI < s.chords.length) {
      const c = s.chords[sched.chordI];
      const a = tickToSec(c.t);
      if (a > horizon) break;
      const endTick = sched.chordI + 1 < s.chords.length ? s.chords[sched.chordI + 1].t : s.bars * BT();
      if (st.chordsOn) for (const p of core.chordPitches(c.s, 48)) tone(p, acTimeFor(a), Math.max(0.2, tickToSec(endTick) - a - 0.03), 0.055, 'sine');
      sched.chordI++;
    }
    for (;;) {
      const a = tickToSec(sched.beat * s.tpb);
      if (a > horizon) break;
      if (st.clickOn && a >= pos - 0.01) click(acTimeFor(a), sched.beat % s.beatsPerBar === 0);
      sched.beat++;
    }
    if (!withAudio() && secToTick(pos) > s.bars * BT() + 2) stop();
  }
  function frame() {
    if (st.destroyed) return;
    raf = requestAnimationFrame(frame);
    if (!st.score) return;
    const following = st.playing || (withAudio() && !audio.paused && isCurrent());
    if (!following) { if (st.curTok >= 0) setCursor(-1); return; }
    let tick = secToTick(st.playing ? nowSec() : audio.currentTime);
    // 재생을 막 시작한 순간에는 시계가 시작 자리보다 살짝 앞서 있어, 바로 앞 음표가 잠깐 표시되곤 했다
    if (st.startHold && performance.now() < st.startHold.until) tick = Math.max(tick, st.startHold.tick);
    let i = st.curTok >= 0 && st.tokens[st.curTok] && st.tokens[st.curTok].t <= tick ? st.curTok : 0;
    while (i + 1 < st.tokens.length && st.tokens[i + 1].t <= tick) i++;
    if (st.tokens[i] && tick >= st.tokens[i].t - 0.5) setCursor(i);
  }
  function setCursor(i) {
    if (i === st.curTok) return;
    const off = st.elByTok[st.curTok];
    if (off) for (const el of off) el.classList?.remove('cur');
    st.curTok = i;
    const on = st.elByTok[i];
    if (on) { for (const el of on) el.classList?.add('cur'); scrollToToken(i); }
  }
  const isCurrent = () => audio.src.includes(`/media/${songId}/`);

  function play(fromTick) {
    if (!st.score) return;
    audioCtx();
    const tick = fromTick ?? selTick() ?? 0;
    st.startHold = { tick, until: performance.now() + 300 };
    if (withAudio()) {
      if (!isCurrent()) ctx.loadSong({ autoplay: false });
      const sec = Math.max(0, core.tickToTime(st.score, tick) - 0.02);
      try { audio.currentTime = sec; } catch {}
      st.playing = true;
      audio.play().catch(() => {});
      resetSchedule(sec);
    } else {
      if (!audio.paused) audio.pause();
      clock = { t0: audioCtx().currentTime + 0.06, start: tick * tickSecConst() };
      st.playing = true;
      resetSchedule(clock.start);
    }
    clearInterval(sched.timer);
    sched.timer = setInterval(pump, 60);
    pump(); syncControls();
  }
  function stop() {
    st.playing = false;
    clearInterval(sched.timer);
    silence();
    if (withAudio() && isCurrent() && !audio.paused) audio.pause();
    syncControls();
  }
  function seekToTick(t) {
    st.startHold = { tick: t, until: performance.now() + 300 };
    if (withAudio()) { try { audio.currentTime = Math.max(0, core.tickToTime(st.score, t) - 0.02); } catch {} }
    else { clock = { t0: audioCtx().currentTime + 0.03, start: t * tickSecConst() }; }
    silence(); resetSchedule(nowSec());
  }
  const onAudioPause = () => { if (st.playing && withAudio()) { st.playing = false; clearInterval(sched.timer); silence(); syncControls(); } };
  const onAudioPlay = () => { if (!st.playing && st.score && withAudio() && isCurrent()) { st.playing = true; resetSchedule(audio.currentTime); clearInterval(sched.timer); sched.timer = setInterval(pump, 60); syncControls(); } };
  audio.addEventListener('pause', onAudioPause);
  audio.addEventListener('play', onAudioPlay);
  raf = requestAnimationFrame(frame);

  // ───────── 내보내기 ─────────
  function saveBlob(data, name, type) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  const fileBase = () => (st.score.title || song().title || '악보').replace(/[\\/:*?"<>|]+/g, ' ').trim();
  function printPdf() {
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-9999px;top:0;width:760px;background:#fff';
    document.body.appendChild(holder);
    const r = core.toAbc(st.score, { barsPerLine: 4, lineBudget: 30 });
    window.ABCJS.renderAbc(holder, r.abc, { staffwidth: 720, oneSvgPerLine: true, paddingtop: 0, paddingbottom: 6, paddingleft: 0, paddingright: 0,
      format: { vocalfont: '"Apple SD Gothic Neo" 13', gchordfont: 'Helvetica 12 bold', annotationfont: 'Helvetica 11 italic', titlefont: '"Apple SD Gothic Neo" 20 bold', tempofont: 'Helvetica 11 bold' } });
    const html = holder.innerHTML;
    holder.remove();
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${fileBase()}</title><style>@page{size:A4;margin:14mm 12mm}body{margin:0;color:#000;font-family:-apple-system,"Apple SD Gothic Neo",sans-serif}svg{display:block;width:100%;height:auto;break-inside:avoid;page-break-inside:avoid}div{break-inside:avoid}</style></head><body>${html}</body></html>`);
    doc.close();
    setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 60000); }, 350);
  }
  function exportMenu(anchor) {
    if (!st.score) return;
    showMenu(anchor, [
      { icon: 'download', label: 'PDF로 저장 / 인쇄', run: printPdf },
      { icon: 'download', label: 'MusicXML (뮤즈스코어·시벨리우스용)', run: () => saveBlob(core.toMusicXML(st.score), fileBase() + '.musicxml', 'application/vnd.recordare.musicxml+xml') },
      { icon: 'download', label: 'MIDI (멜로디 + 코드)', run: () => saveBlob(core.toMidi(st.score), fileBase() + '.mid', 'audio/midi') },
      { icon: 'download', label: 'ABC 악보 글', run: () => saveBlob(core.toAbc(st.score).abc, fileBase() + '.abc', 'text/plain') },
    ]);
  }

  // ───────── 옆 패널 · 버튼 상태 ─────────
  function posLabel(t) {
    const bar = Math.floor(t / BT()), inBar = t - bar * BT();
    return `${bar + 1}마디 ${Math.floor(inBar / st.score.tpb) + 1}박${inBar % st.score.tpb ? ` +${inBar % st.score.tpb}/${st.score.tpb}` : ''}`;
  }
  function durLabel(d) { const f = DURS.find((x) => x[0] === d); return f ? f[1] + '음표' : `16분음표 ${d}개 길이`; }
  /** 연주 검증 결과: 악보를 연주한 소리를 원곡과 견준 수치 */
  function verifyHtml(s, info) {
    if (!s.hasAudio) return '';
    const v = info.verify, pc = (x) => Math.round((x || 0) * 100) + '%';
    let body = '<span class="muted">아직 검증하지 않았습니다.</span>';
    if (st.verifying) body = '<span class="muted">악보를 연주해 원곡과 견주는 중… (10초쯤)</span>';
    else if (v) {
      const m = v.melody, off = m.offsetMs;
      const ls = info.lyricSync;
      body = `<div class="muted" style="line-height:1.7">
        <b>멜로디</b> 노래와 같은 음 ${pc(m.match)}${m.matchOctave - m.match > 0.03 ? ` (옥타브 무시 ${pc(m.matchOctave)})` : ''}<br>
        · 반음 한두 개 차이 ${pc(m.nearMiss)} · 음표가 빠진 곳 ${pc(m.missing)}<br>
        · 시간 어긋남 ${Math.abs(off) <= 20 ? '없음' : `악보가 ${Math.abs(off)}ms ${off > 0 ? '빠름' : '늦음'}`}<br>
        ${v.harmony ? `<b>화음</b> ${v.harmony.rank === 1 ? '조와 코드가 원곡과 맞음' : `다른 조가 더 잘 맞음(${v.harmony.rank}위)`} (닮은 정도 ${v.harmony.similarity.toFixed(2)}, 조를 옮기면 ${v.harmony.transposedAvg.toFixed(2)})<br>` : ''}
        ${ls && ls.method === 'align' ? `<b>가사</b> ${ls.total}음절 중 ${ls.placed}음절 배치 · 부른 시각과 0.15초 안 ${pc(ls.within)}<br>` : ''}
        ${ls && ls.method === 'score' ? `<b>가사</b> ${ls.total}음절 중 ${ls.placed}음절을 부름 · 악보의 자리(0.25초 안)에서 부른 비율 ${pc(ls.within)}<br>` : ''}
        <b>마디</b> ${v.bars.judged}마디 중 ${v.bars.good}마디가 잘 맞음${v.bars.weak.length ? `<br>· 다시 들어 볼 마디: ${v.bars.weak.slice(0, 24).join(', ')}${v.bars.weak.length > 24 ? ' …' : ''}` : ''}
      </div>`;
    }
    return `<div class="block"><h4>${info.fromScore ? '곡이 악보를 따른 정도' : '연주 검증'}</h4>${info.fromScore ? '<div class="muted" style="margin-bottom:4px">이 곡은 악보를 먼저 만들고 그 악보대로 만든 곡입니다.</div>' : ''}${body}
      <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">
        <button class="tb" data-a="verify" ${st.verifying ? 'disabled' : ''}>지금 악보로 검증</button>
        ${v && v.hasWav ? `<a class="tb" style="text-decoration:none" href="/media/${encodeURIComponent(songId)}/verify.wav?v=${encodeURIComponent(v.at)}" target="_blank" title="이어폰으로 들으면 왼쪽은 원곡, 오른쪽은 악보 연주입니다">비교해서 듣기</a>` : ''}
      </div></div>`;
  }
  async function runVerify() {
    if (st.verifying) return;
    st.verifying = true; renderSide();
    try {
      const { verify } = await api(`/api/songs/${songId}/verify`, { method: 'POST', body: { score: st.score } });
      const s = song(); s.scoreInfo = { ...(s.scoreInfo || {}), verify };
      toast(`검증 완료: 멜로디 일치 ${Math.round(verify.melody.match * 100)}%`);
    } catch (e) { toast(e.message, true); }
    st.verifying = false; if (!st.destroyed) renderSide();
  }
  function renderSide() {
    if (!st.score) return;
    const s = song(), info = s.scoreInfo || {};
    let selHtml = '<span class="muted">음표나 쉼표를 눌러 고르세요.</span>';
    if (st.range) selHtml = `<b>여러 음표 선택</b><br>${posLabel(st.range.a)} ~ ${posLabel(st.range.b)} · ${targets().length}개`;
    else if (st.sel?.note) { const n = st.sel.note; selHtml = `<b>${core.noteName(n.p, st.score.key)}</b> · ${durLabel(n.d)}<br>${posLabel(n.t)}${n.l ? `<br>가사: ${esc(n.l)}${n.h ? '-' : ''}` : ''}`; }
    else if (st.sel?.rest) selHtml = `<b>쉼표</b> · ${durLabel(st.sel.rest.d)}<br>${posLabel(st.sel.rest.t)}<br><span class="muted">↑ 또는 A~G 키로 음표를 넣습니다.</span>`;
    side.innerHTML = `
      <div class="notice">${!s.hasAudio ? '가사에서 지은 악보입니다. <b>재생</b>으로 들어 보고 음표·코드를 고친 다음, 위의 <b>이 악보로 곡 만들기</b>를 눌러 주세요.' : s.fromScore ? '이 악보대로 만든 곡입니다. <b>원곡</b>과 <b>멜로디</b>를 함께 틀면 곡이 악보를 따랐는지 들을 수 있습니다. 악보를 고쳐 다시 곡을 만들 수도 있습니다.' : '자동으로 받아 적은 악보는 완벽하지 않습니다. <b>원곡</b>과 <b>멜로디</b>를 함께 틀어 듣고, 틀린 음표를 눌러 고쳐 주세요.'}</div>
      <div class="block"><h4>선택한 곳</h4><div class="sel-info">${selHtml}</div></div>
      <div class="block"><h4>단축키</h4><div class="keys">
        <kbd>↑</kbd><kbd>↓</kbd> 반음 · <kbd>⇧</kbd>+<kbd>↑</kbd><kbd>↓</kbd> 옥타브<br>
        <kbd>←</kbd><kbd>→</kbd> 이전/다음 · <kbd>⇧</kbd>+클릭 범위 선택<br>
        <kbd>A</kbd>~<kbd>G</kbd> 음이름으로 입력<br>
        <kbd>1</kbd>~<kbd>8</kbd> 길이 · <kbd>⇧</kbd>+<kbd>←</kbd><kbd>→</kbd> 길이 줄이기/늘이기<br>
        <kbd>⌥</kbd>+<kbd>←</kbd><kbd>→</kbd> 앞뒤로 옮기기<br>
        <kbd>N</kbd> 넣기 · <kbd>S</kbd> 나누기 · <kbd>J</kbd> 합치기 · <kbd>Delete</kbd> 지우기<br>
        <kbd>L</kbd> 가사 입력 · <kbd>K</kbd> 코드 입력<br>
        <kbd>Space</kbd> 재생/멈춤 · <kbd>⌘Z</kbd> 되돌리기
      </div></div>
      ${info.bpmMeasured ? `<div class="block"><h4>분석 결과</h4><div class="muted" style="line-height:1.7">실제 빠르기 ${info.bpmMeasured} BPM${info.bpmRequested ? ` (요청 ${info.bpmRequested})` : ''}<br>${info.source === 'vocal' ? '보컬 선율을 받아 적음' : '악기 선율을 받아 적음 (연주곡)'}${info.pitchMatch ? `<br>악보와 노래 음높이 일치 ${Math.round(info.pitchMatch * 100)}%` : ''}${info.lyricMatch ? `<br>가사와 노래 일치도 ${Math.round(info.lyricMatch * 100)}%` : ''}${info.lyricsNote ? `<br>${esc(info.lyricsNote)}` : ''}</div></div>` : ''}
      ${verifyHtml(s, info)}
      ${s.lyrics ? `<div class="block"><h4>가사</h4><pre>${s.lyrics.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre></div>` : ''}`;
  }
  function syncControls() {
    if (!st.score) return;
    const pb = $('[data-a=play]');
    pb.innerHTML = st.playing ? `${icon('stop').replace('<svg', '<svg width="14" height="14"')} 멈춤` : `${icon('play').replace('<svg', '<svg width="14" height="14"')} 재생`;
    pb.classList.toggle('on', st.playing);
    for (const b of $$('[data-t]')) { b.classList.toggle('on', !!st[b.dataset.t]); if (b.dataset.t === 'useAudio') b.disabled = !song().hasAudio; }
    const n = st.sel?.note;
    for (const b of $$('[data-d]')) b.classList.toggle('on', !!n && n.d === +b.dataset.d);
    $('[data-a=undo]').disabled = !st.undo.length; $('[data-a=redo]').disabled = !st.redo.length;
    if (document.activeElement !== fLyric) fLyric.value = n ? (n.l || '') + (n.h ? '-' : '') : '';
    fLyric.disabled = !n;
    const t = selTick();
    if (document.activeElement !== fChord) fChord.value = t == null ? '' : st.score.chords.find((c) => c.t === t)?.s || '';
    fChord.disabled = t == null;
    const ki = core.KEY_OPTIONS.findIndex((k) => k.tonic === st.score.key.tonic && k.mode === st.score.key.mode);
    $('[data-f=key]').value = String(ki);
    $('[data-f=timesig]').value = st.score.timeSig.join('/');
    if (document.activeElement !== $('[data-f=bpm]')) $('[data-f=bpm]').value = st.score.bpm;
    $('[data-f=clef]').value = st.score.clef || 'treble';
    $('[data-f=layout]').value = st.score.layout === 'lead' ? 'lead' : 'piano';
    $('[data-a=lyricsToggle]').classList.toggle('on', st.score.showLyrics !== false);
  }

  // ───────── 입력 연결 ─────────
  // 악보 화면(root)은 곡을 바꿔 열 때마다 다시 쓰는 자리다. 닫을 때 이 연결을 끊지 않으면
  // 닫은 편집기가 남아 단추 클릭에 계속 반응해, 지금 열려 있지 않은 곡의 악보까지 고쳐 저장한다.
  const live = new AbortController();
  root.addEventListener('click', (e) => {
    if (st.destroyed) return;
    const b = e.target.closest('[data-a], [data-d], [data-t]');
    if (!b || b.disabled) return;
    if (b.dataset.d) return setDuration(+b.dataset.d);
    if (b.dataset.t) { const k = b.dataset.t; const was = st.playing; if (k === 'useAudio' && was) stop(); st[k] = !st[k]; if (!st.melodyOn || !st.chordsOn) silence(); if (was) resetSchedule(nowSec()); syncControls(); return; }
    const a = b.dataset.a;
    if (a === 'back') return ctx.close();
    if (a === 'export') return exportMenu(b);
    if (a === 'fromScore') return fromScoreDialog();
    if (!st.score) return;
    if (a === 'play') return st.playing ? stop() : play();
    if (a === 'lyricsToggle') return commit((s) => { s.showLyrics = s.showLyrics === false; });
    if (a === 'undo') return undo();
    if (a === 'redo') return redo();
    if (a === 'up') return shiftPitch(1);
    if (a === 'down') return shiftPitch(-1);
    if (a === 'octup') return shiftPitch(12);
    if (a === 'octdown') return shiftPitch(-12);
    if (a === 'add') return addNote();
    if (a === 'del') return deleteSel();
    if (a === 'split') return splitNote();
    if (a === 'join') return joinNext();
    if (a === 'left') return nudge(-1);
    if (a === 'right') return nudge(1);
    if (a === 'trup') return transposeAll(1);
    if (a === 'trdown') return transposeAll(-1);
    if (a === 'tools') return toolsMenu(b);
  }, { signal: live.signal });
  fLyric.addEventListener('input', () => setLyric(fLyric.value));
  fLyric.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === ' ') {
      e.preventDefault();
      setLyric(fLyric.value); st.lastCoalesce = null;
      if (moveToNextNote(e.shiftKey ? -1 : 1)) { fLyric.value = (st.sel.note.l || '') + (st.sel.note.h ? '-' : ''); fLyric.select(); }
    } else if (e.key === 'Escape') fLyric.blur();
    e.stopPropagation();
  });
  fChord.addEventListener('change', () => { setChord(fChord.value); st.lastCoalesce = null; });
  fChord.addEventListener('keydown', (e) => { if (e.key === 'Enter') { fChord.blur(); } e.stopPropagation(); });
  $('[data-f=key]').addEventListener('change', (e) => { const k = core.KEY_OPTIONS[+e.target.value]; commit((s) => { s.key = { tonic: k.tonic, mode: k.mode }; }); e.target.blur(); });
  $('[data-f=timesig]').addEventListener('change', (e) => { setTimeSig(e.target.value); e.target.blur(); });
  $('[data-f=clef]').addEventListener('change', (e) => { commit((s) => { s.clef = e.target.value; }); e.target.blur(); });
  $('[data-f=layout]').addEventListener('change', (e) => { commit((s) => { s.layout = e.target.value; }); e.target.blur(); });
  $('[data-f=bpm]').addEventListener('change', (e) => { const v = Math.round(+e.target.value); if (v >= 30 && v <= 260) commit((s) => { s.bpm = v; }); });
  $('[data-f=bpm]').addEventListener('keydown', (e) => e.stopPropagation());

  function onKey(e) {
    if (st.destroyed || !st.score) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!document.querySelector('#modal').hidden) return;
    const k = e.key;
    const meta = e.metaKey || e.ctrlKey;
    if (meta && k.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
    if (meta && k.toLowerCase() === 'y') { e.preventDefault(); return redo(); }
    if (meta) return;
    if (k === ' ') { e.preventDefault(); return st.playing ? stop() : play(); }
    if (k === 'ArrowUp') { e.preventDefault(); return shiftPitch(e.shiftKey ? 12 : 1); }
    if (k === 'ArrowDown') { e.preventDefault(); return shiftPitch(e.shiftKey ? -12 : -1); }
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault();
      const dir = k === 'ArrowLeft' ? -1 : 1;
      if (e.altKey) return nudge(dir);
      if (e.shiftKey) return resize(dir);
      return moveSel(dir);
    }
    if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); return deleteSel(); }
    if (k === 'Escape') { st.sel = null; st.range = null; highlightSelection(); renderSide(); return; }
    if (/^[1-8]$/.test(k)) return setDuration(DURS[+k - 1][0]);
    const up = k.toUpperCase();
    if (!e.altKey && /^[A-G]$/.test(up) && k.length === 1) return setLetter(up);
    if (up === 'N') return addNote();
    if (up === 'S') return splitNote();
    if (up === 'J') return joinNext();
    if (up === 'R') return deleteSel();
    if (up === 'L') { e.preventDefault(); if (st.sel?.note) { fLyric.focus(); fLyric.select(); } return; }
    if (up === 'K') { e.preventDefault(); if (selTick() != null) { fChord.focus(); fChord.select(); } return; }
  }
  document.addEventListener('keydown', onKey);
  let resizeTimer = 0;
  const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => st.score && highlightSelection(), 200); };
  window.addEventListener('resize', onResize);

  load();

  return {
    onSongUpdate(s, before) {
      if (s.id !== songId || st.destroyed) return;
      if (!st.score) {
        if (s.scoreStatus === 'ready' && s.hasScore) load(); else showWaiting();
      } else if (before && (before.scoreStatus === 'working' || before.scoreStatus === 'queued') && s.scoreStatus === 'ready') load();
      else if (s.scoreStatus === 'working' && before?.scoreStatus !== 'working' && before?.scoreStatus !== 'queued') { stop(); showWaiting(); }
    },
    destroy() {
      if (st.dirty) saveNow(); // 아직 저장하지 못한 고침은 닫기 전에 보낸다
      st.destroyed = true;
      live.abort();
      clearTimeout(st.saveTimer);
      st.playing = false;
      clearInterval(sched.timer); cancelAnimationFrame(raf); silence();
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      audio.removeEventListener('pause', onAudioPause); audio.removeEventListener('play', onAudioPlay);
      try { ac?.close(); } catch {}
    },
  };
}
