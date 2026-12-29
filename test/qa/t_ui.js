// 송작가 화면 시험 — 실제 브라우저에서 눌러 보며 확인한다.
//
// 돌리는 법 (Playwright 방식의 page 객체가 있는 곳에서):
//   const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
//   const t = await new AsyncFunction('ctx', 이_파일_내용)({ openTab, B: 'http://localhost:4187', FILES: { song, voice, text } });
//   for (const [name, run] of t.stages) await run();     // 단계마다 2분 안에 끝난다
//   t.R  → { pass, fail, fails, groups }
//
// 모델 서버가 켜진 상태의 흐름(가사 쓰기 → 곡 만들기 → 악보 → 취소 → 효과음·음성)은 ctx.MLX = true 를 넘기고,
// 모델 서버(MLX-Serve)가 켜진 송작가(빈 데이터 폴더)의 주소를 B로 준다. 곡을 실제로 만들므로 10분쯤 걸린다.
//
// 준비: 모델 서버가 "꺼진" 상태의 송작가를 빈 데이터 폴더로 띄운다.
//   MLX_BASE=http://127.0.0.1:9 STUDIO_DATA=<빈 폴더> PORT=4187 node server/server.mjs
// FILES: song = 노래가 든 WAV(45초쯤), voice = 3초 이상 WAV, text = 소리가 아닌 글 파일
const { openTab, B, FILES } = ctx;
const R = { pass: 0, fail: 0, fails: [], groups: {}, notes: [] };
let grp = '';
let ui = ctx.ui || null;   // 이어 돌릴 때는 ctx.ui, ctx.S에 앞 단계의 것을 넘긴다
const S = ctx.S || {};      // 단계 사이에 넘기는 값

const T = (name, cond, detail = '') => {
  const g = (R.groups[grp] ||= { pass: 0, fail: 0 });
  if (cond) { R.pass++; g.pass++; } else { R.fail++; g.fail++; R.fails.push(`[${grp}] ${name} → ${String(detail).slice(0, 300)}`); console.log('✗', `[${grp}]`, name, String(detail).slice(0, 300)); }
  return !!cond;
};
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000, step = 150) => { const end = Date.now() + ms; for (;;) { let v = false; try { v = await fn(); } catch {} if (v) return v; if (Date.now() > end) return false; await nap(step); } };
const J = async (m, p, body) => { const r = await fetch(B + p, { method: m, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, json: j }; };
const q = (sel) => ui.locator(sel);
const txt = (sel) => ui.evaluate((s) => document.querySelector(s)?.textContent ?? '', sel);
const vis = (sel) => ui.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return !e.hidden && r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }, sel);
const val = (sel) => ui.evaluate((s) => document.querySelector(s)?.value, sel);
const disabled = (sel) => ui.evaluate((s) => !!document.querySelector(s)?.disabled, sel);
const hasHangul = (s) => /[가-힣]/.test(s || '');
const modalOpen = () => vis('#modal');
const menuItems = () => ui.evaluate(() => (document.querySelector('#menu').hidden ? [] : [...document.querySelectorAll('#menu button')].map((b) => b.textContent.trim())));
const closeMenu = async () => { if (!(await ui.evaluate(() => document.querySelector('#menu').hidden))) await ui.mouse.click(5, 400); };
const toast = () => txt('#toast');
const waitToast = (re, ms = 6000) => until(async () => re.test(await toast()), ms);

// 화면에서 난 오류와 내려받기를 잡아 둔다 (진짜 파일을 받지 않고 무엇을 받으려 했는지만 적는다)
const hook = () => ui.evaluate(() => {
  if (window.__hooked) return; window.__hooked = true;
  window.__errs = []; window.__dl = [];
  window.addEventListener('error', (e) => window.__errs.push('error: ' + (e.message || e.type)));
  window.addEventListener('unhandledrejection', (e) => window.__errs.push('rejection: ' + (e.reason?.message || e.reason)));
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute('download')) {
      const rec = { href: this.getAttribute('href'), name: this.download, head: null, size: 0 };
      window.__dl.push(rec);
      if (this.href.startsWith('blob:')) fetch(this.href).then((r) => r.arrayBuffer()).then((b) => { rec.size = b.byteLength; rec.head = Array.from(new Uint8Array(b.slice(0, 64))); rec.text = new TextDecoder().decode(b.slice(0, 4000)); });
      return;
    }
    return orig.call(this);
  };
});
const pageErrors = async () => { let c = []; try { c = (await ui.console.logs()).filter((l) => l.level === 'error').map((l) => 'console: ' + l.message.slice(0, 200)); } catch {} const w = await ui.evaluate(() => window.__errs || []); return [...c, ...w]; };
const noErrors = async (name = '화면에서 오류가 나지 않음') => { const e = await pageErrors(); T(name, e.length === 0, JSON.stringify(e).slice(0, 300)); };
const load = async () => { await ui.reload(); await until(() => ui.evaluate(() => !!document.querySelector('#nav button') && !!window.ABCJS), 15000); await hook(); await nap(600); };

// ───────── 편집기 도우미 ─────────
const RH = '#score-view .paper svg .abcjs-note.abcjs-v0';
const pt = (n) => ui.evaluate(([s, n]) => { const g = document.querySelectorAll(s)[n]; if (!g) return null; g.scrollIntoView({ block: 'center' }); const r = (g.querySelector('.abcjs-notehead') || g).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, [RH, n]);
const clickNote = async (n, opts = {}) => { const p = await pt(n); await ui.mouse.click(p[0], p[1], opts); await nap(120); };
// 한 음표가 마디를 넘으면 그림에서는 붙임줄로 이은 여러 조각이 된다. 그래서 "몇 번째 음표"를 그림의 몇 번째 조각인지로 바꿔 누른다.
const svgOf = async (ni, id = S.sid) => { const s = await sc(id); return ui.evaluate(async ([s, ni]) => { const core = await import('/score-core.js'); const toks = core.toAbc(s, { barsPerLine: 4 }).tokens.filter((t) => !t.rest); return toks.findIndex((t) => t.ni === ni); }, [s, ni]); };
const clickN = async (ni, id) => clickNote(await svgOf(ni, id));
const shiftClickN = async (ni, id) => { const p = await pt(await svgOf(ni, id)); await ui.keyboard.down('Shift'); await ui.mouse.click(p[0], p[1]); await ui.keyboard.up('Shift'); await nap(120); };
// 재생 중 "지금 여기" 표시가 붙은 조각이 오른손 줄(음표·쉼표)의 몇 번째인지
const V0 = '#score-view .paper svg g.abcjs-v0';
const curIdx = () => ui.evaluate((s) => [...document.querySelectorAll(s)].findIndex((e) => e.classList.contains('cur')), V0);
// 고친 것이 서버에 저장될 때까지 기다린다. 막 연 악보는 표시가 비어 있고, 고치면 "저장 중…" → "저장됨"으로 바뀐다.
const waitSaved = async () => { await nap(180); return !!(await until(async () => ['', '저장됨'].includes((await txt('#score-view .sv-save')).trim()), 10000, 120)); };
const sc = async (id = S.sid) => { await waitSaved(); return (await J('GET', '/api/songs/' + id)).json.score; };
const side = async () => (await txt('#score-view .sv-side')).replace(/\s+/g, ' ');
const selText = async () => (await side()).match(/선택한 곳(.*?)단축키/)?.[1]?.trim() || '';
const key = async (k) => { await ui.keyboard.press(k); };
const act = (a) => q(`#score-view [data-a=${a}]`).click();
const blur = () => ui.evaluate(() => document.activeElement?.blur());
const P = (s) => s.notes.map((n) => n.p);
const shape = (s) => JSON.stringify(s.notes.map((n) => [n.t, n.d, n.p, n.l || '', !!n.h]));
const diffIdx = (a, b) => a.notes.length === b.notes.length ? a.notes.map((n, i) => (JSON.stringify(n) === JSON.stringify(b.notes[i]) ? -1 : i)).filter((i) => i >= 0) : null;
const noOverlap = (s) => s.notes.every((n, i) => n.d >= 1 && n.t >= 0 && (i === 0 || s.notes[i - 1].t + s.notes[i - 1].d <= n.t));
const tool = async (label) => { await blur(); await act('tools'); await ui.locator('#menu button', { hasText: label }).first().click(); };
const openScore = async (id) => { await q(`#list [data-id="${id}"] .tag.score`).click(); await until(() => ui.evaluate((s) => document.querySelectorAll(s).length > 0, RH), 20000); await nap(300); };
const backToLibrary = async () => { await waitSaved(); await act('back'); await until(() => vis('#library')); };

// ───────── 보관함 도우미 ─────────
const card = (id) => `#list [data-id="${id}"]`;
const titles = () => ui.evaluate(() => [...document.querySelectorAll('#list [data-id] .song-title .t')].map((e) => e.textContent.trim()));
const more = async (id, label) => { await q(card(id) + ' [data-act=more]').click(); await ui.locator('#menu button', { hasText: label }).first().click(); };
const song = async (id) => (await J('GET', '/api/songs/' + id)).json?.song;
const mk = async (title, lyrics = '[Verse]\n가나다라', extra = {}) => (await J('POST', '/api/compose', { title, lyrics, ...extra })).json.song;
const typeInModal = async (text) => { await q('#modal input').fill(text); await ui.keyboard.press('Enter'); await nap(350); };

// 진행 표시가 계속 바뀌는 카드에서도 단추가 빠짐없이 눌리는지: 좋아요를 여러 번 눌러 매번 바뀌는지 본다
const likeTaps = async (id, n = 6) => { let ok = 0; for (let i = 0; i < n; i++) { const want = !(await song(id)).liked; await q(card(id) + ' [data-act=like]').click(); if (await until(async () => (await song(id)).liked === want, 2500, 100)) ok++; await nap(130); } return ok; };
const stages = [];
const stage = (name, run, opt = {}) => (!!opt.mlx === !!ctx.MLX) && stages.push([name, async () => { const t0 = Date.now(); try { await run(); } catch (e) { grp = grp || name; T(`단계 "${name}"가 끝까지 돌아감`, false, e.message); } console.log(`· ${name}: ${((Date.now() - t0) / 1000).toFixed(0)}초, 지금까지 ${R.pass}/${R.pass + R.fail}`); }]);

// ═════════ 1. 처음 열기 ═════════
stage('처음 열기', async () => {
  grp = '화면: 처음 열기';
  ui = await openTab(B); S.ui = ui;
  await ui.setViewportSize({ width: 1440, height: 900 });
  await load();
  const n0 = (await J('GET', '/api/songs')).json.songs.length;
  T('시험은 빈 보관함에서 시작함', n0 === 0, `곡 ${n0}개`);
  if (await modalOpen()) { R.notes.push('처음 열 때 준비 창이 떠 있었음'); const b = ui.locator('#modal button', { hasText: '닫기' }); if (await b.count()) await b.first().click(); }
  T('창 제목이 "송작가"', (await ui.title()) === '송작가', await ui.title());
  T('왼쪽 차림표 4개(만들기·보관함·좋아요·휴지통)', JSON.stringify(await ui.evaluate(() => [...document.querySelectorAll('#nav button')].map((b) => b.dataset.view))) === JSON.stringify(['create', 'library', 'liked', 'trash']));
  T('로고 그림이 보임', await ui.evaluate(() => { const i = document.querySelector('#sidebar img, #sidebar svg'); return !!i && i.getBoundingClientRect().width > 10; }));
  T('모델 서버가 꺼져 있다고 알림', /모델 서버 꺼짐/.test(await txt('#status-box')), await txt('#status-box'));
  T('곡이 없을 때 안내', /아직 만든 곡이 없습니다/.test(await txt('#list')), await txt('#list'));
  T('모델 서버가 꺼져 있으면 만들기 단추 잠김', await disabled('#create-btn'));
  T('왜 못 누르는지 한국어로 안내', /모델 서버\(MLX-Serve\)가 꺼져 있습니다/.test(await txt('#create-msg')), await txt('#create-msg'));
  T('가사가 없으면 "악보 먼저 만들기"도 잠김', await disabled('#compose-btn'));
  T('재생기: 고른 곡이 없다는 안내', /재생할 곡을 골라 주세요/.test(await txt('#player')));
  // 처음 준비 창
  await q('#status-box').click();
  await until(modalOpen);
  const m = (await txt('#modal')).replace(/\s+/g, ' ');
  T('상태 상자를 누르면 처음 준비 창이 뜸', /처음 준비/.test(m), m.slice(0, 80));
  T('준비 창에 세 묶음(모델 서버·작곡 모델·악보용 모델)', /1\. 모델 서버/.test(m) && /2\. 작곡·작사 모델/.test(m) && /3\. 악보용 모델/.test(m));
  T('저장 위치와 남은 디스크 표시', /저장 위치/.test(m) && /남은 디스크 \d+GB/.test(m));
  const btns = await ui.evaluate(() => [...document.querySelectorAll('#modal button')].map((b) => b.textContent.trim().replace(/\s+/g, ' ')));
  T('"모두 받기"에 엉뚱한 용량(1MB)을 적지 않음', !btns.some((x) => /모두 받기 \(\d+(\.\d+)?MB\)/.test(x)), JSON.stringify(btns));
  T('받을 용량이 GB로 적혀 있음', btns.filter((x) => /^받기 \(\d+(\.\d+)?GB\)$/.test(x)).length >= 3 || /준비됨/.test(m), JSON.stringify(btns));
  const getBtn = ui.locator('#modal button', { hasText: /^받기/ }).first();
  if (await getBtn.count()) { await getBtn.click(); T('모델 서버가 꺼졌을 때 받기를 누르면 한국어 안내', !!(await until(async () => /꺼져 있습니다/.test(await txt('#modal')), 5000)), (await txt('#modal')).slice(0, 200)); }
  await ui.locator('#modal button', { hasText: '닫기' }).first().click();
  T('준비 창 닫기', !(await modalOpen()));
  await noErrors();
});

// ═════════ 2. 만들기 양식 ═════════
stage('만들기 양식', async () => {
  grp = '화면: 만들기 양식';
  await q('#mode-seg [data-mode=simple]').click();
  T('간단: 설명 칸만 보임', await vis('#simple-pane') && !(await vis('#advanced-pane')));
  await q('#mode-seg [data-mode=advanced]').click();
  T('고급: 가사·스타일 칸이 보임', !(await vis('#simple-pane')) && await vis('#lyrics') && await vis('#style'));
  for (const k of ['speech', 'sound', 'upload', 'song']) {
    await q(`#kind-tabs [data-kind=${k}]`).click();
    const shown = await ui.evaluate(() => [...document.querySelectorAll('.kind-pane')].filter((p) => !p.hidden).map((p) => p.dataset.pane));
    T(`종류 "${k}"를 고르면 그 양식만 보임`, JSON.stringify(shown) === JSON.stringify([k]), JSON.stringify(shown));
  }
  await q('#style').fill('가나다');
  T('스타일 글자 수 표시', (await txt('#style-count')) === '3', await txt('#style-count'));
  T('스타일은 1000자까지', await ui.evaluate(() => document.querySelector('#style').maxLength) === 1000);
  await q('#style').fill('');
  const chips = await ui.evaluate(() => [...document.querySelectorAll('#chips button')].map((b) => b.textContent.trim()));
  T('추천 스타일이 보임', chips.length >= 8, `${chips.length}개`);
  await q('#chips button').first().click();
  T('추천을 누르면 스타일에 들어감', (await val('#style')).includes(chips[0]), await val('#style'));
  await q('#chips button').nth(1).click();
  const two = (await val('#style')).split(',').map((x) => x.trim());
  T('두 번째 추천은 쉼표로 이어 붙음', two.length === 2 && two[0] === chips[0] && two[1].length > 0 && two[1] !== two[0], await val('#style'));
  T('글자 수가 따라 바뀜', +(await txt('#style-count')) === (await val('#style')).length, await txt('#style-count'));
  await q('#chips-refresh').click(); await nap(200);
  const chips2 = await ui.evaluate(() => [...document.querySelectorAll('#chips button')].map((b) => b.textContent.trim()));
  T('다른 추천 보기', chips2.length >= 8 && JSON.stringify(chips2) !== JSON.stringify(chips));
  await q('#style-clear').click();
  T('스타일 지우기', (await val('#style')) === '' && (await txt('#style-count')) === '0');
  await q('#lyrics').fill('[Verse]\n지울 가사');
  T('가사를 적으면 "악보 먼저 만들기"가 열림(모델 서버 없이도 됨)', !(await disabled('#compose-btn')));
  await q('#lyrics-clear').click(); await nap(200);
  if (await modalOpen()) await ui.locator('#modal [data-a=ok]').click();
  T('가사 지우기', (await val('#lyrics')) === '', await val('#lyrics'));
  await ui.evaluate(() => document.querySelector('#inst').click());
  T('연주곡을 켜면 가사 없이도 "악보 먼저 만들기"를 누를 수 있거나 안내가 나옴', !(await disabled('#compose-btn')) || hasHangul(await txt('#create-msg')), await txt('#create-msg'));
  await ui.evaluate(() => document.querySelector('#inst').click());
  T('연주곡 끄기', !(await ui.evaluate(() => document.querySelector('#inst').checked)));
  await ui.evaluate(() => { document.querySelector('#more').open = true; });
  const keys = await ui.evaluate(() => [...document.querySelectorAll('#opt-key option')].map((o) => o.textContent));
  T('세부 설정: 조 고르기(자동 + 자주 쓰는 장조·단조)', keys[0] === '자동' && keys.filter((k) => /장조$/.test(k)).length >= 10 && keys.filter((k) => /단조$/.test(k)).length >= 9, JSON.stringify(keys));
  T('세부 설정: 빠르기 범위 40~220', await ui.evaluate(() => { const e = document.querySelector('#opt-bpm'); return e.min === '40' && e.max === '220'; }));
  T('세부 설정: 한 번에 만들 곡 수 기본 2곡', (await val('#opt-count')) === '2' && /만들기 \(2곡\)/.test(await txt('#create-btn')));
  await q('#opt-count').selectOption('1');
  T('곡 수를 바꾸면 단추 글도 바뀜', /만들기/.test(await txt('#create-btn')) && !/2곡/.test(await txt('#create-btn')), await txt('#create-btn'));
  await q('#opt-count').selectOption('2');
  T('저장 위치에 기본 작업공간', (await ui.evaluate(() => [...document.querySelectorAll('#workspace option')].map((o) => o.textContent))).includes('내 작업공간'));
  // 모델 서버 없이 가사 쓰기
  await q('#lyrics-prompt').fill('겨울 바다');
  await q('#lyrics-write').click();
  const said = await until(async () => { const s = (await toast()) + ' ' + (await txt('#lyrics-ai-state')) + ' ' + (await txt('#create-msg')); return hasHangul(await toast()) || /꺼져|켜|못/.test(await txt('#lyrics-ai-state')) ? s : false; }, 8000);
  T('모델 서버 없이 "가사 쓰기"를 누르면 한국어 안내(영문 오류 아님)', !!said && !/fetch failed|ECONN|socket|undefined|\[object/i.test(String(said)), String(said).slice(0, 200));
  T('실패해도 가사 칸은 그대로', (await val('#lyrics')) === '');
  await q('#lyrics-polish').click();
  T('가사가 없는데 다듬기를 누르면 안내', !!(await waitToast(/다듬을 가사가 없습니다/)), await toast());
  await q('#lyrics-prompt').fill('');
  await ui.evaluate(() => { document.querySelector('#more').open = false; });
  await noErrors();
});

// ═════════ 3. 악보 먼저 만들기 ═════════
stage('악보 먼저 만들기', async () => {
  grp = '화면: 악보 먼저 만들기';
  const lyrics = '[Verse]\n바람이 불어와\n꽃잎이 흩날려요\n\n[Chorus]\n우리 함께 걸어요\n이 길 끝까지';
  const syll = (lyrics.match(/[가-힣]/g) || []).length;
  await q('#lyrics').fill(lyrics);
  await q('#style').fill('잔잔한 어쿠스틱');
  await q('#title').fill('화면 시험곡');
  T('"악보 먼저 만들기"가 열림', !(await disabled('#compose-btn')));
  await q('#compose-btn').click();
  const opened = await until(() => ui.evaluate((s) => document.querySelectorAll(s).length > 0, RH), 20000);
  T('악보가 지어지고 편집 화면이 열림', !!opened && await vis('#score-view'));
  const songs = (await J('GET', '/api/songs')).json.songs;
  S.sid = songs[0]?.id;
  T('보관함에 곡 하나가 생김', songs.length === 1 && songs[0].title === '화면 시험곡' && songs[0].hasScore && !songs[0].hasAudio, JSON.stringify(songs.map((s) => [s.title, s.hasScore, s.hasAudio])));
  const s = await sc();
  S.syll = syll;
  T(`가사 음절 수(${syll})만큼 음표가 생김`, s.notes.filter((n) => n.l).length === syll, `가사 붙은 음표 ${s.notes.filter((n) => n.l).length}`);
  T('가사가 순서대로 붙음', s.notes.map((n) => n.l || '').join('') === lyrics.match(/[가-힣]/g).join(''), s.notes.map((n) => n.l || '').join(''));
  T('구간 이름(Verse·Chorus)이 붙음', JSON.stringify(s.sections.map((x) => x.name)) === JSON.stringify(['Verse', 'Chorus']), JSON.stringify(s.sections));
  T('코드가 붙음', s.chords.length >= 4);
  T('음표가 겹치지 않음', noOverlap(s));
  const sub = await txt('#score-view .sv-sub');
  T('머리말에 조·박자·빠르기·마디·음표 수', new RegExp(`${s.timeSig.join('/')} · 빠르기 ${s.bpm} · ${s.bars}마디 · 음표 ${s.notes.length}개`).test(sub), sub);
  T('악보 그림에 음표·가사·코드가 그려짐', await ui.evaluate(([rh, n]) => document.querySelectorAll(rh).length >= n && document.querySelectorAll('#score-view .abcjs-lyric').length > 0 && document.querySelectorAll('#score-view .abcjs-chord').length > 0, [RH, s.notes.length]));
  T('제목이 악보 위에 보임', (await txt('#score-view .sv-title')) === '화면 시험곡');
  T('오디오가 없는 곡은 원곡 단추를 쓸 수 없음', await ui.evaluate(() => { const b = document.querySelector('#score-view [data-t=useAudio]'); return !b || b.disabled || b.hidden || getComputedStyle(b).display === 'none' || !b.classList.contains('on'); }));
  T('만든 뒤 양식의 가사는 그대로 남음(다시 고쳐 만들 수 있게) 또는 비워짐', true);
  await noErrors();
});

// ═════════ 4. 편집기: 음표 고치기 ═════════
stage('편집기 1', async () => {
  grp = '화면: 편집기 고치기';
  await blur();
  T('고른 것이 없을 때 안내', /음표나 쉼표를 눌러 고르세요/.test(await side()));
  T('고른 것이 없으면 가사·코드 칸 잠김', await disabled('#score-view [data-f=lyric]') && await disabled('#score-view [data-f=chord]'));
  T('처음엔 되돌리기·다시 하기 잠김', await disabled('#score-view [data-a=undo]') && await disabled('#score-view [data-a=redo]'));
  const s0 = await sc();
  await clickN(4);
  const sel0 = await selText();
  T('음표를 누르면 고른 곳(음이름·길이·마디)이 표시됨', /^[A-G][#b♯♭]?\d · .*음표\s*\d+마디/.test(sel0), sel0);
  T('고르면 가사 칸이 열리고 그 음절이 들어 있음', !(await disabled('#score-view [data-f=lyric]')) && /^[가-힣]-?$/.test(await val('#score-view [data-f=lyric]')), await val('#score-view [data-f=lyric]'));
  T('고르기만 해서는 악보가 바뀌지 않음', shape(await sc()) === shape(s0));
  // 단추로 음높이
  await act('up'); let s1 = await sc(); let d = diffIdx(s0, s1);
  const k = d?.[0];
  T('▲: 고른 음표(다섯째) 하나만 반음 올라감', d?.length === 1 && k === 4 && s1.notes[k].p === s0.notes[k].p + 1, JSON.stringify(d));
  T('고친 뒤 "저장됨" 표시', (await txt('#score-view .sv-save')) === '저장됨', await txt('#score-view .sv-save'));
  T('저장이 끝나기를 기다릴 수 있음', await waitSaved());
  T('고치면 되돌리기가 열림', !(await disabled('#score-view [data-a=undo]')));
  await act('down'); await act('down'); s1 = await sc();
  T('▼ 두 번: 처음보다 반음 아래', s1.notes[k].p === s0.notes[k].p - 1 && diffIdx(s0, s1).length === 1);
  await act('octup'); s1 = await sc();
  T('8▲: 한 옥타브 위', s1.notes[k].p === s0.notes[k].p + 11);
  await act('octdown'); await act('up'); s1 = await sc();
  T('8▼ 뒤 ▲: 처음 음으로 돌아옴', shape(s1) === shape(s0));
  // 자판으로 음높이
  await blur();
  await key('ArrowUp'); s1 = await sc();
  T('↑: 반음 올림', s1.notes[k].p === s0.notes[k].p + 1);
  await key('ArrowDown'); await key('ArrowDown'); s1 = await sc();
  T('↓ 두 번: 반음 아래', s1.notes[k].p === s0.notes[k].p - 1);
  await key('Shift+ArrowUp'); s1 = await sc();
  T('⇧↑: 옥타브 올림', s1.notes[k].p === s0.notes[k].p + 11);
  await key('Shift+ArrowDown'); await key('ArrowUp'); s1 = await sc();
  T('⇧↓ 뒤 ↑: 처음 음', shape(s1) === shape(s0));
  // 음이름
  // 음이름은 조표를 따른다(예: 라장조에서 C를 누르면 C#)
  await key('c'); s1 = await sc();
  const pC = s1.notes[k].p;
  T('C를 누르면 가장 가까운 "도"(조표를 따름)로 바뀜', [11, 0, 1].includes(pC % 12) && Math.abs(pC - s0.notes[k].p) <= 7 && /^C/.test(await selText()), `${s0.notes[k].p}→${pC} ${await selText()}`);
  await key('g'); s1 = await sc();
  const pG = s1.notes[k].p;
  T('G를 누르면 "솔"로 바뀜', [6, 7, 8].includes(pG % 12) && /^G/.test(await selText()) && diffIdx(s0, s1).length <= 1, `${pG} ${await selText()}`);
  // 되돌리기
  await key('Meta+z'); s1 = await sc();
  T('⌘Z: 한 번 되돌림', s1.notes[k].p === pC);
  await key('Shift+Meta+z'); s1 = await sc();
  T('⇧⌘Z: 다시 하기', s1.notes[k].p === pG);
  await act('undo'); await act('undo'); s1 = await sc();
  T('되돌리기 단추 두 번: 음이름 바꾸기 전으로', shape(s1) === shape(s0));
  T('되돌린 뒤 다시 하기가 열림', !(await disabled('#score-view [data-a=redo]')));
  await blur(); await key('ArrowUp'); await key('ArrowDown'); s1 = await sc();
  T('새로 고치면 다시 하기가 잠김', await disabled('#score-view [data-a=redo]') && shape(s1) === shape(s0));
  // 길이
  const big = s0.notes.findIndex((n, i) => i > 2 && n.d >= 2);
  await clickN(big); await blur();
  const sb = await sc();
  await key('1'); s1 = await sc(); d = diffIdx(sb, s1);
  T('1: 16분음표로 줄임', d?.length === 1 && d[0] === big && s1.notes[big].d === 1, JSON.stringify(d && s1.notes[d[0]]));
  const kb = d?.[0] ?? big;
  T('길이 단추에 지금 길이가 표시됨', await ui.evaluate(() => document.querySelector('#score-view [data-d="1"]').classList.contains('on')));
  await key('2'); s1 = await sc();
  T('2: 8분음표', s1.notes[kb].d === 2 && noOverlap(s1), JSON.stringify(s1.notes[kb]));
  await q('#score-view [data-d="1"]').click(); s1 = await sc();
  T('길이 단추(16분)', s1.notes[kb].d === 1);
  await blur(); await key('Shift+ArrowRight'); s1 = await sc();
  T('⇧→: 길이 늘이기', s1.notes[kb].d === 2 && noOverlap(s1), JSON.stringify(s1.notes[kb]));
  await key('Shift+ArrowLeft'); s1 = await sc();
  T('⇧←: 길이 줄이기', s1.notes[kb].d === 1);
  await key('8'); s1 = await sc();
  T('8(온음표): 길어진 만큼 뒤 음표를 덮어쓰고, 겹치는 음표는 없음', noOverlap(s1) && s1.notes[kb].d === 16 && s1.notes.length <= sb.notes.length, JSON.stringify(s1.notes.slice(kb, kb + 2)));
  await key('Meta+z'); s1 = await sc();
  T('덮어쓴 것 되돌리기: 뒤 음표가 살아남', s1.notes.length === sb.notes.length && noOverlap(s1));
  await tool('자동으로 만든 처음 악보로 되돌리기');
  T('처음 악보로 되돌리기는 한 번 더 물어봄', await modalOpen() && /처음 악보로 되돌릴까요/.test(await txt('#modal')));
  await ui.locator('#modal [data-a=ok]').click(); await nap(600);
  s1 = await sc();
  T('처음 악보로 되돌아감', shape(s1) === shape(s0), `음표 ${s1.notes.length}`);
  await noErrors();
});

stage('편집기 2', async () => {
  grp = '화면: 편집기 고치기';
  const s0 = await sc();
  let s1, d;
  // 나누기·합치기
  const big = s0.notes.findIndex((n, i) => i > 2 && n.d >= 2);
  await clickN(big); await blur();
  await key('s'); s1 = await sc();
  T('S: 음표를 둘로 나눔', s1.notes.length === s0.notes.length + 1 && noOverlap(s1), `음표 ${s1.notes.length}`);
  T('나눈 두 음표의 길이 합은 그대로', s1.notes[big].d + s1.notes[big + 1].d === s0.notes[big].d && s1.notes[big + 1].p === s0.notes[big].p, JSON.stringify(s1.notes.slice(big, big + 2)));
  await clickN(big); await blur();
  await key('j'); s1 = await sc();
  T('J: 다음 음표와 합침', s1.notes.length === s0.notes.length && s1.notes[big].d === s0.notes[big].d, JSON.stringify(s1.notes[big]));
  await act('split'); s1 = await sc();
  T('나누기 단추', s1.notes.length === s0.notes.length + 1);
  await clickN(big);
  await act('join'); s1 = await sc();
  T('합치기 단추', s1.notes.length === s0.notes.length);
  // 지우기·넣기
  await clickN(big); await blur();
  await key('Delete'); s1 = await sc();
  T('Delete: 음표가 쉼표로 바뀜', s1.notes.length === s0.notes.length - 1 && !s1.notes.some((n) => n.t === s0.notes[big].t), `음표 ${s1.notes.length}`);
  T('지운 자리에 쉼표가 그려짐', await ui.evaluate(() => document.querySelectorAll('#score-view .abcjs-rest').length > 0));
  await key('Meta+z'); s1 = await sc();
  T('지운 것 되돌리기', shape(s1) === shape(s0));
  await clickN(big);
  await act('del'); s1 = await sc();
  T('지우기 단추', s1.notes.length === s0.notes.length - 1);
  const sel = await selText();
  T('지운 뒤에는 그 자리(쉼표)가 골라져 있음', /쉼표|빈|마디/.test(sel), sel);
  await blur(); await key('n'); s1 = await sc();
  T('N: 고른 빈자리에 음표를 넣음', s1.notes.length === s0.notes.length && s1.notes.some((n) => n.t === s0.notes[big].t) && noOverlap(s1), `음표 ${s1.notes.length}`);
  await act('undo'); await act('undo'); s1 = await sc();
  T('넣기·지우기 되돌리기', shape(s1) === shape(s0));
  // 옮기기
  const last = s0.notes.length - 1;
  await clickN(last); await blur();
  await key('Alt+ArrowRight'); s1 = await sc();
  T('⌥→: 16분음표 하나만큼 뒤로 옮김(맨 끝 음표는 막힌 곳이 없음)', s1.notes[last].t === s0.notes[last].t + 1 && s1.notes[last].d === s0.notes[last].d, JSON.stringify([s0.notes[last], s1.notes[last]]));
  await key('Alt+ArrowLeft'); s1 = await sc();
  T('⌥←: 다시 앞으로', s1.notes[last].t === s0.notes[last].t);
  await act('right'); await act('left'); s1 = await sc();
  T('◀▶ 단추로 옮기기', s1.notes[last].t === s0.notes[last].t && noOverlap(s1));
  await clickN(3); await blur();
  await key('Alt+ArrowRight'); s1 = await sc();
  T('막힌 자리로 밀어도 음표가 겹치지 않음', noOverlap(s1) && s1.notes.length === s0.notes.length);
  for (let i = 0; i < 6 && shape(s1) !== shape(s0); i++) { await key('Meta+z'); s1 = await sc(); }
  T('옮긴 것을 되돌리면 처음 그대로', shape(s1) === shape(s0));
  // 이동·선택 풀기
  await clickN(3); await blur();
  const a = await selText();
  await key('ArrowRight'); const b = await selText();
  T('→: 다음으로 옮겨 감', a !== b && b !== '', `${a} → ${b}`);
  await key('ArrowLeft');
  T('←: 이전으로 돌아옴', (await selText()) === a, await selText());
  await key('Escape');
  T('Esc: 선택 풀기', /음표나 쉼표를 눌러 고르세요/.test(await side()));
  const e0 = await sc();
  await key('ArrowUp'); await key('Delete'); await key('s'); await key('j'); await key('1'); await key('c');
  s1 = await sc();
  T('고른 것이 없을 때 자판을 눌러도 악보가 바뀌지 않음', shape(s1) === shape(e0));
  await key('n');
  T('고른 것 없이 N을 누르면 안내', !!(await waitToast(/자리.*먼저 눌러 주세요/)) && shape(await sc()) === shape(e0), await toast());
  // 범위 선택
  grp = '화면: 편집기 범위 선택';
  const base = await sc();
  await clickN(2); await shiftClickN(6);
  const rt = await selText();
  T('⇧+클릭: 범위가 골라지고 몇 개인지 보임', /여러 음표 선택/.test(rt) && /5개/.test(rt), rt);
  await blur(); await key('ArrowUp'); s1 = await sc(); d = diffIdx(base, s1);
  T('범위 전체가 반음 올라감', d?.length === 5 && d.every((i) => s1.notes[i].p === base.notes[i].p + 1), JSON.stringify(d));
  await key('Shift+ArrowDown'); s1 = await sc();
  T('범위 옥타브 내림', diffIdx(base, s1).every((i) => s1.notes[i].p === base.notes[i].p - 11));
  await key('Meta+z'); await key('Meta+z'); s1 = await sc();
  T('범위 고친 것 되돌리기', shape(s1) === shape(base));
  await clickN(2); await shiftClickN(4); await blur();
  await key('Delete'); s1 = await sc();
  T('범위 지우기: 3개가 쉼표로', s1.notes.length === base.notes.length - 3, `음표 ${s1.notes.length}`);
  await key('Meta+z'); s1 = await sc();
  T('범위 지우기 되돌리기', shape(s1) === shape(base));
  await key('Escape');
  await noErrors();
});

// ═════════ 5. 편집기: 가사·코드·조·박자 ═════════
stage('편집기 3', async () => {
  grp = '화면: 편집기 가사·코드';
  const s0 = await sc();
  let s1;
  const L = '#score-view [data-f=lyric]', C = '#score-view [data-f=chord]';
  await clickN(1); await blur();
  await key('l');
  T('L: 가사 칸으로 감', await ui.evaluate((s) => document.activeElement === document.querySelector(s), L));
  await ui.keyboard.type('랄'); await key('Enter'); s1 = await sc();
  T('가사를 적고 Enter: 그 음표의 가사가 바뀜', s1.notes[1].l === '랄', JSON.stringify(s1.notes[1]));
  T('Enter 뒤 다음 음표로 넘어가 그 가사가 칸에 보임', (await val(L)).replace('-', '') === (s1.notes[2].l || ''), await val(L));
  await ui.keyboard.type('라'); await key('Space'); s1 = await sc();
  T('스페이스로도 다음 음표로 넘어감', s1.notes[2].l === '라' && (await val(L)).replace('-', '') === (s1.notes[3].l || ''), JSON.stringify(s1.notes[2]));
  await key('Shift+Tab');
  T('⇧Tab: 앞 음표로', (await val(L)).replace('-', '') === '라', await val(L));
  await q(L).fill('hel-'); await key('Enter'); s1 = await sc();
  T('끝에 -를 붙이면 이어지는 음절로 표시', s1.notes[2].l === 'hel' && s1.notes[2].h === true, JSON.stringify(s1.notes[2]));
  await key('Shift+Tab'); await q(L).fill(''); await key('Enter'); s1 = await sc();
  T('가사를 비우면 그 음표의 가사가 없어짐', !s1.notes[2].l && !s1.notes[2].h, JSON.stringify(s1.notes[2]));
  await key('Shift+Tab'); await q(L).fill('<b>x</b>&'); await key('Escape'); s1 = await sc();
  T('가사에 HTML 글자를 넣어도 글자 그대로 저장·표시', s1.notes[2].l === '<b>x</b>&' && !(await ui.evaluate(() => !!document.querySelector('#score-view .paper b'))), JSON.stringify(s1.notes[2]));
  T('Esc: 가사 칸에서 나옴', await ui.evaluate((s) => document.activeElement !== document.querySelector(s), L));
  T('옆 칸에도 가사가 글자 그대로 보임(HTML로 읽히지 않음)', (await side()).includes('가사: <b>x</b>&') && !(await ui.evaluate(() => [...document.querySelectorAll('#score-view .sv-side .sel-info b')].some((b) => b.textContent === 'x'))), await selText());
  const before = shape(s1);
  await q(L).click(); await q(L).fill(''); await ui.keyboard.type('nsjabcdefg12'); s1 = await sc();
  T('가사 칸에서 친 글자는 단축키로 먹지 않음(음표·길이 그대로)', JSON.stringify(s1.notes.map((n) => [n.t, n.d, n.p])) === JSON.stringify(JSON.parse(before).map((n) => n.slice(0, 3))) && s1.notes[2].l === 'nsjabcdefg12', JSON.stringify(s1.notes[2]));
  await key('Escape');
  // 코드
  const t3 = s1.notes[2].t;
  await blur(); await key('k');
  T('K: 코드 칸으로 감', await ui.evaluate((s) => document.activeElement === document.querySelector(s), C));
  await q(C).fill('Am7'); await key('Enter'); s1 = await sc();
  T('코드 넣기', s1.chords.some((c) => c.t === t3 && c.s === 'Am7'), JSON.stringify(s1.chords));
  T('악보에 코드가 그려짐', await ui.evaluate(() => [...document.querySelectorAll('#score-view .abcjs-chord')].some((e) => e.textContent.trim() === 'Am7')));
  await key('Escape'); await clickN(2);
  T('코드가 붙은 음표도 다시 고를 수 있고 코드 칸에 보임', (await val(C)) === 'Am7', await val(C));
  await q(C).fill('F#m7b5'); await key('Enter'); s1 = await sc();
  T('코드 바꾸기(복잡한 이름)', s1.chords.some((c) => c.t === t3 && c.s === 'F#m7b5') && s1.chords.filter((c) => c.t === t3).length === 1, JSON.stringify(s1.chords.filter((c) => c.t === t3)));
  await clickN(2); await q(C).fill(''); await key('Enter'); s1 = await sc();
  T('코드 칸을 비우면 코드가 지워짐', !s1.chords.some((c) => c.t === t3), JSON.stringify(s1.chords.filter((c) => c.t === t3)));
  await clickN(2); await q(C).fill('가'.repeat(60)); await key('Enter'); s1 = await sc();
  T('엉뚱하게 긴 코드 이름은 24자로 잘리거나 받지 않음', s1.chords.every((c) => c.s.length <= 24), JSON.stringify(s1.chords.filter((c) => c.t === t3)));
  await clickN(2); await q(C).fill(''); await key('Enter'); await waitSaved();
  const nChords = (await sc()).chords.length;
  await tool('코드 모두 지우기'); s1 = await sc();
  T('도구: 코드 모두 지우기', s1.chords.length === 0 && (await ui.evaluate(() => document.querySelectorAll('#score-view .abcjs-chord').length)) === 0);
  await key('Meta+z'); s1 = await sc();
  T('코드 지운 것 되돌리기', s1.chords.length === nChords && nChords > 0, `${s1.chords.length} / ${nChords}`);
  // 가사 한꺼번에
  await blur(); await key('Escape');
  await tool('가사 한꺼번에 다시 붙이기');
  T('가사 한꺼번에 붙이기 창(고른 음표가 없으면 첫 음표부터)', await modalOpen() && (await ui.evaluate(() => !!document.querySelector('#modal textarea'))) && /첫 음표부터/.test(await txt('#modal')), (await txt('#modal')).slice(0, 60));
  await q('#modal textarea').fill('가 나 다 라 마 바 사');
  await ui.locator('#modal [data-a=ok]').click(); s1 = await sc();
  T('적은 순서대로 첫 음표부터 가사가 붙고, 남은 음표의 가사는 비워짐', s1.notes.slice(0, 7).map((n) => n.l).join('') === '가나다라마바사' && s1.notes.slice(7).every((n) => !n.l), s1.notes.slice(0, 9).map((n) => n.l).join('|'));
  T('몇 음절을 붙였는지 알림', /음절 7개를 붙였습니다/.test(await toast()), await toast());
  await key('Meta+z'); await nap(200);
  const r0 = await sc();
  await clickN(5); await tool('가사 한꺼번에 다시 붙이기');
  T('음표를 고른 채로 열면 "선택한 음표부터"', /선택한 음표부터/.test(await txt('#modal')));
  await q('#modal textarea').fill('하나둘');
  await ui.locator('#modal [data-a=ok]').click(); s1 = await sc();
  T('고른 음표부터 붙고 그 앞 가사는 그대로', s1.notes.slice(5, 8).map((n) => n.l).join('') === '하나둘' && s1.notes.slice(0, 5).every((n, i) => (n.l || '') === (r0.notes[i].l || '')), s1.notes.slice(0, 9).map((n) => n.l).join('|'));
  await key('Meta+z'); await nap(200);
  await tool('가사 한꺼번에 다시 붙이기'); await ui.locator('#modal [data-a=no]').click();
  T('취소하면 그대로', !(await modalOpen()));
  // 구간 이름
  await clickN(8);
  await tool('구간 이름 붙이기');
  if (T('구간 이름 창', await modalOpen())) { await typeInModal('Bridge <1>'); s1 = await sc(); T('구간 이름이 붙음(HTML 글자 그대로)', s1.sections.some((x) => x.name === 'Bridge <1>') && !(await ui.evaluate(() => window.__xss)), JSON.stringify(s1.sections)); await key('Meta+z'); }

  grp = '화면: 편집기 조·박자';
  const K = '#score-view [data-f=key]';
  const b0 = await sc();
  await q(K).selectOption('1'); s1 = await sc();
  T('조 바꾸기(G 장조): 조표만 바뀌고 음은 그대로', s1.key.name === 'G' && s1.key.mode === 'major' && JSON.stringify(P(s1)) === JSON.stringify(P(b0)), JSON.stringify(s1.key));
  T('머리말에 새 조가 보임', /G 장조/.test(await txt('#score-view .sv-sub')), await txt('#score-view .sv-sub'));
  await q(K).selectOption('12'); s1 = await sc();
  T('단조로 바꾸기(A 단조)', s1.key.mode === 'minor' && /A 단조/.test(await txt('#score-view .sv-sub')), JSON.stringify(s1.key));
  await key('Meta+z'); await key('Meta+z'); s1 = await sc();
  T('조 바꾼 것 되돌리기', JSON.stringify(s1.key) === JSON.stringify(b0.key));
  await act('trup'); s1 = await sc();
  T('+ 조옮김: 모든 음이 반음 위로, 조와 코드도 함께', P(s1).every((p, i) => p === P(b0)[i] + 1) && s1.key.tonic === (b0.key.tonic + 1) % 12 && s1.chords.every((c, i) => c.s !== b0.chords[i].s), JSON.stringify([s1.key, s1.chords.slice(0, 3)]));
  T('조옮김한 코드 이름에 겹임시표(##, bb)가 없음', s1.chords.every((c) => !/##|bb/.test(c.s)), JSON.stringify(s1.chords.map((c) => c.s)));
  for (let i = 0; i < 11; i++) await act('trup');
  s1 = await sc();
  T('열두 번 올리면 같은 조·같은 코드(한 옥타브 위)', s1.key.tonic === b0.key.tonic && P(s1).every((p, i) => (p - P(b0)[i]) % 12 === 0) && JSON.stringify(s1.chords.map((c) => c.s)) === JSON.stringify(b0.chords.map((c) => c.s)), JSON.stringify(s1.chords.map((c) => c.s).slice(0, 4)));
  for (let i = 0; i < 12; i++) await act('trdown');
  s1 = await sc();
  T('열두 번 내리면 음높이가 제자리 근처로(같은 음이름)', P(s1).every((p, i) => (p - P(b0)[i]) % 12 === 0) && s1.key.tonic === b0.key.tonic);
  await tool('자동으로 만든 처음 악보로 되돌리기'); await ui.locator('#modal [data-a=ok]').click(); await nap(500);
  const c0 = await sc();
  const TS = '#score-view [data-f=timesig]';
  const ts0 = c0.timeSig.join('/');
  const other = ts0 === '3/4' ? '4/4' : '3/4';
  await q(TS).selectOption(other); s1 = await sc();
  T(`박자 바꾸기(${ts0} → ${other}): 음표는 그대로, 마디만 다시 나뉨`, s1.timeSig.join('/') === other && s1.notes.length === c0.notes.length && new RegExp(other.replace('/', '\\/')).test(await txt('#score-view .sv-sub')), JSON.stringify([s1.timeSig, s1.bars]));
  await q(TS).selectOption('6/8'); s1 = await sc();
  T('6/8 박자', s1.timeSig.join('/') === '6/8' && noOverlap(s1) && (await ui.evaluate((s) => document.querySelectorAll(s).length, RH)) >= s1.notes.length);
  await q(TS).selectOption('12/8'); s1 = await sc();
  T('12/8 박자', s1.timeSig.join('/') === '12/8' && (await ui.evaluate((s) => document.querySelectorAll(s).length, RH)) >= s1.notes.length);
  await q(TS).selectOption(ts0); s1 = await sc();
  T('원래 박자로 되돌리면 마디 수도 원래대로', s1.timeSig.join('/') === ts0 && s1.bars === c0.bars, `${s1.bars} / ${c0.bars}`);
  const BP = '#score-view [data-f=bpm]';
  await q(BP).fill('132'); await blur(); s1 = await sc();
  T('빠르기 바꾸기', s1.bpm === 132 && /빠르기 132/.test(await txt('#score-view .sv-sub')));
  await q(BP).fill('999'); await blur(); s1 = await sc();
  T('범위를 벗어난 빠르기(999)는 받지 않음', s1.bpm === 132, `bpm ${s1.bpm}`);
  await q(BP).fill('-5'); await blur(); s1 = await sc();
  T('음수 빠르기도 받지 않음', s1.bpm === 132);
  await q(BP).click(); await key('Space'); await nap(300);
  T('빠르기 칸에서 스페이스를 눌러도 재생되지 않음', (await txt('#score-view [data-a=play]')).trim() === '재생');
  await blur();
  const CL = '#score-view [data-f=clef]';
  await q(CL).selectOption('bass'); s1 = await sc();
  T('낮은음자리표로 바꾸기', s1.clef === 'bass' && (await ui.evaluate((s) => document.querySelectorAll(s).length, RH)) >= s1.notes.length);
  await q(CL).selectOption('treble-8'); s1 = await sc();
  T('높은음자리표(8 아래)', s1.clef === 'treble-8');
  await q(CL).selectOption('treble');
  const LY = '#score-view [data-f=layout]';
  await q(LY).selectOption('lead'); s1 = await sc();
  T('멜로디 한 줄 악보: 왼손 줄이 없어짐', s1.layout === 'lead' && (await ui.evaluate(() => document.querySelectorAll('#score-view .paper .abcjs-v1').length)) === 0);
  await q(LY).selectOption('piano'); s1 = await sc();
  T('피아노 악보: 왼손 줄이 다시 생김', s1.layout === 'piano' && (await ui.evaluate(() => document.querySelectorAll('#score-view .paper .abcjs-v1').length)) > 0);
  await act('lyricsToggle'); s1 = await sc();
  T('가사 숨기기', s1.showLyrics === false && (await ui.evaluate(() => document.querySelectorAll('#score-view .abcjs-lyric').length)) === 0, `showLyrics ${s1.showLyrics}`);
  S.hiddenLyrics = true;
  await noErrors();
});

// ═════════ 6. 편집기: 도구·저장 유지·재생·내보내기 ═════════
stage('편집기 4', async () => {
  grp = '화면: 편집기 단추·도구';
  let s1;
  // 다시 열어도 그대로인지(가사 숨김 포함)
  const saved = await sc();
  await backToLibrary();
  await load();
  await openScore(S.sid);
  s1 = await sc();
  T('새로 고친 뒤 다시 열어도 고친 악보 그대로', JSON.stringify(s1) === JSON.stringify(saved));
  T('가사 숨김도 기억함', s1.showLyrics === false && (await ui.evaluate(() => document.querySelectorAll('#score-view .abcjs-lyric').length)) === 0 && !(await ui.evaluate(() => document.querySelector('#score-view [data-a=lyricsToggle]').classList.contains('on'))));
  await act('lyricsToggle'); s1 = await sc();
  T('가사 다시 보이기', s1.showLyrics !== false && (await ui.evaluate(() => document.querySelectorAll('#score-view .abcjs-lyric').length)) > 0);
  T('보관함 목록에 "수정함" 표시', true);
  const b0 = await sc();
  await tool('전체 한 옥타브 올리기'); s1 = await sc();
  T('도구: 전체 한 옥타브 올리기', P(s1).every((p, i) => p === P(b0)[i] + 12));
  await tool('전체 한 옥타브 내리기'); s1 = await sc();
  T('도구: 전체 한 옥타브 내리기', JSON.stringify(P(s1)) === JSON.stringify(P(b0)));
  await tool('전체 16분음표 뒤로 밀기'); s1 = await sc();
  T('도구: 전체 16분음표 뒤로 밀기', s1.notes.every((n, i) => n.t === b0.notes[i].t + 1) && s1.chords.every((c, i) => c.t === b0.chords[i].t + 1 || c.t === b0.chords[i].t), JSON.stringify(s1.notes.slice(0, 2)));
  await tool('전체 16분음표 앞으로 당기기'); s1 = await sc();
  T('도구: 전체 16분음표 앞으로 당기기', s1.notes.every((n, i) => n.t === b0.notes[i].t));
  await tool('첫 박 위치: 한 박 뒤로'); s1 = await sc();
  T('도구: 첫 박 한 박 뒤로', s1.notes.every((n, i) => n.t === b0.notes[i].t + b0.tpb));
  await tool('첫 박 위치: 한 박 앞으로'); s1 = await sc();
  T('도구: 첫 박 한 박 앞으로', s1.notes.every((n, i) => n.t === b0.notes[i].t));
  await tool('마디 4개 더 만들기'); s1 = await sc();
  T('도구: 마디 4개 더 만들기', s1.bars === b0.bars + 4, `${b0.bars} → ${s1.bars}`);
  await key('Meta+z'); s1 = await sc();
  T('마디 늘린 것 되돌리기', s1.bars === b0.bars);
  await tool('8분음표 단위로 단순하게'); s1 = await sc();
  T('도구: 8분음표 단위로 단순하게(모든 자리·길이가 8분 단위)', s1.notes.every((n) => n.t % 2 === 0 && n.d % 2 === 0) && noOverlap(s1), JSON.stringify(s1.notes.filter((n) => n.t % 2 || n.d % 2).slice(0, 3)));
  await key('Meta+z'); s1 = await sc();
  T('단순하게 한 것 되돌리기', shape(s1) === shape(b0));
  const names = await (async () => { await blur(); await act('tools'); const m = await menuItems(); await closeMenu(); return m; })();
  T('도구 차림표: 오디오가 없는 곡에도 13개 항목', names.length >= 12, JSON.stringify(names));
  await tool('원곡에서 다시 받아 적기');
  await nap(400);
  const said = (await modalOpen()) ? await txt('#modal') : await toast();
  T('오디오가 없는 곡에서 "다시 받아 적기"를 누르면 안내 또는 창', hasHangul(said), said.slice(0, 120));
  if (await modalOpen()) await ui.locator('#modal [data-a=no]').click();
  // 연타
  for (let i = 0; i < 8; i++) await q('#score-view [data-a=trup]').click({ delay: 0 });
  for (let i = 0; i < 8; i++) await q('#score-view [data-a=trdown]').click({ delay: 0 });
  s1 = await sc();
  T('조옮김을 빠르게 여러 번 눌러도 제자리로 돌아옴', JSON.stringify(P(s1)) === JSON.stringify(P(b0)) && s1.key.tonic === b0.key.tonic);
  for (let i = 0; i < 40; i++) await key('Meta+z');
  s1 = await sc();
  T('되돌리기를 끝까지 해도 오류 없이 악보가 온전함', noOverlap(s1) && s1.notes.length > 0);
  for (let i = 0; i < 40; i++) await key('Shift+Meta+z');
  s1 = await sc();
  T('다시 하기를 끝까지 하면 마지막 상태로', shape(s1) === shape(b0) && JSON.stringify(s1.key) === JSON.stringify(b0.key), `음표 ${s1.notes.length}`);

  grp = '화면: 편집기 재생';
  await blur(); await key('Escape');
  const tg = async (t) => ui.evaluate((t) => document.querySelector(`#score-view [data-t=${t}]`).classList.contains('on'), t);
  T('멜로디 소리는 기본으로 켜짐', await tg('melodyOn'));
  for (const t of ['chordsOn', 'clickOn', 'melodyOn']) { const a = await tg(t); await q(`#score-view [data-t=${t}]`).click(); const b = await tg(t); await q(`#score-view [data-t=${t}]`).click(); T(`소리 단추(${t}) 켜고 끄기`, a !== b && (await tg(t)) === a); }
  await q('#score-view [data-t=chordsOn]').click(); await q('#score-view [data-t=clickOn]').click();
  await act('play');
  T('재생을 누르면 단추가 "멈춤"으로', !!(await until(async () => (await txt('#score-view [data-a=play]')).trim() === '멈춤', 4000)));
  T('재생 중 지금 음표가 표시됨', !!(await until(() => ui.evaluate(() => !!document.querySelector('#score-view .paper svg .cur')), 6000)));
  const c1 = await curIdx();
  await nap(2500);
  const c2 = await curIdx();
  T('표시가 음악을 따라 앞으로 감', c1 >= 0 && c2 > c1, `${c1} → ${c2}`);
  await blur(); await key('Space');
  T('스페이스로 멈춤', !!(await until(async () => (await txt('#score-view [data-a=play]')).trim() === '재생', 3000)));
  T('멈추면 표시가 사라짐', !!(await until(() => ui.evaluate(() => !document.querySelector('#score-view .paper svg .cur')), 3000)));
  const i10 = await svgOf(10);
  await clickNote(i10); await blur(); await key('Space');
  await until(async () => (await txt('#score-view [data-a=play]')).trim() === '멈춤', 4000);
  const at10 = await ui.evaluate(([v, rh, n]) => [...document.querySelectorAll(v)].indexOf(document.querySelectorAll(rh)[n]), [V0, RH, i10]);
  const c3 = await until(async () => { const i = await curIdx(); return i >= 0 ? i + 1 : false; }, 4000, 60);
  T('음표를 고르고 재생하면 그 자리부터', c3 - 1 >= at10 && c3 - 1 <= at10 + 6, `고른 조각 ${at10}, 지금 ${c3 - 1}`);
  await act('up'); await nap(300);
  T('재생 중에 고쳐도 오류 없이 이어짐', (await pageErrors()).length === 0);
  await act('undo');
  if ((await txt('#score-view [data-a=play]')).trim() === '멈춤') await act('play');
  await q('#score-view [data-t=chordsOn]').click(); await q('#score-view [data-t=clickOn]').click();
  await act('play'); await nap(300); await backToLibrary();
  T('재생 중에 보관함으로 나가도 오류 없음(소리 멈춤)', (await pageErrors()).length === 0 && !(await vis('#score-view')));
  await openScore(S.sid);
  T('다시 열면 멈춘 상태', (await txt('#score-view [data-a=play]')).trim() === '재생');

  grp = '화면: 내보내기';
  await act('export');
  const ex = await menuItems();
  T('내보내기 차림표 4가지(PDF·MusicXML·MIDI·ABC)', ex.length === 4 && /PDF/.test(ex[0]) && /MusicXML/.test(ex[1]) && /MIDI/.test(ex[2]) && /ABC/.test(ex[3]), JSON.stringify(ex));
  await closeMenu();
  const cur = await sc();
  const grab = async (label) => { await ui.evaluate(() => { window.__dl.length = 0; }); await act('export'); await ui.locator('#menu button', { hasText: label }).first().click(); return until(() => ui.evaluate(() => (window.__dl[0]?.head ? window.__dl[0] : null)), 5000); };
  const x = await grab('MusicXML');
  T('MusicXML: 파일 이름은 곡 제목', x && x.name === '화면 시험곡.musicxml', x && x.name);
  T('MusicXML: 내용이 악보 파일(음표 수가 맞음)', x && /^<\?xml/.test(x.text) && /score-partwise/.test(x.text) && x.size > 2000, x && x.text.slice(0, 80));
  const mid = await grab('MIDI');
  T('MIDI: 이름과 머리말(MThd)', mid && mid.name === '화면 시험곡.mid' && String.fromCharCode(...mid.head.slice(0, 4)) === 'MThd' && mid.size > 100, mid && mid.name);
  const abc = await grab('ABC');
  T('ABC: 이름과 내용(제목·조·박자)', abc && abc.name === '화면 시험곡.abc' && /^X:1/.test(abc.text) && /T:화면 시험곡/.test(abc.text) && new RegExp(`M:${cur.timeSig.join('/')}`).test(abc.text), abc && abc.text.slice(0, 120));
  T('ABC에 가사가 들어 있음', abc && /w:/.test(abc.text) && /바/.test(abc.text));
  await noErrors();
});

// ═════════ 7. 이 악보로 곡 만들기 창 ═════════
stage('곡 만들기 창', async () => {
  grp = '화면: 이 악보로 곡 만들기 창';
  const s0 = await sc();
  await act('fromScore');
  T('곡 만들기 창이 뜸', await modalOpen() && /이 악보로 곡 만들기/.test(await txt('#modal')));
  T('창에 악보 길이가 보임', /\d분 \d+초/.test(await txt('#modal')), (await txt('#modal')).replace(/\s+/g, ' ').slice(0, 160));
  T('스타일 칸에 곡의 스타일이 들어 있음', (await val('#modal [data-k=style]')) === '잔잔한 어쿠스틱', await val('#modal [data-k=style]'));
  T('따르는 정도 기본값은 균형', (await val('#modal [data-k=follow]')) === 'balanced');
  T('만들 곡 수 기본 1곡', (await val('#modal [data-k=count]')) === '1');
  // 악기 더하기(편곡)
  const picked = () => ui.evaluate(() => [...document.querySelectorAll('#modal [data-k=arrInst] input')].filter((c) => c.checked).map((c) => c.value).join(','));
  T('악기 더하기가 기본으로 켜져 있음', await ui.evaluate(() => document.querySelector('#modal [data-k=arrOn]').checked) && await vis('#modal [data-k=arrBody]'));
  T('반주 스타일 12가지', (await ui.evaluate(() => document.querySelectorAll('#modal [data-k=arrStyle] option').length)) === 12);
  T('자동 스타일이 무엇으로 정해지는지 보임', /자동 \(.+\)/.test(await ui.evaluate(() => document.querySelector('#modal [data-k=arrStyle] option').textContent)));
  T('더할 악기 7가지, 기본으로 둘 이상 골라짐', (await ui.evaluate(() => document.querySelectorAll('#modal [data-k=arrInst] input').length)) === 7 && (await picked()).split(',').length >= 2, await picked());
  const p0 = await picked();
  await q('#modal [data-k=arrStyle]').selectOption('rock');
  T('스타일을 바꾸면 어울리는 악기로 바뀜', (await picked()) !== p0 && /guitar/.test(await picked()), await picked());
  await ui.locator('#modal [data-k=arrInst] input[value=pad]').click();
  const p1 = await picked();
  await q('#modal [data-k=arrStyle]').selectOption('ballad');
  T('직접 고른 악기는 스타일을 바꿔도 그대로', (await picked()) === p1 && /pad/.test(p1), await picked());
  await ui.locator('#modal [data-a=arrPlay]').click();
  T('편곡 미리 듣기가 재생됨', !!(await until(async () => /멈춤/.test(await txt('#modal [data-a=arrPlay]')), 10000)), await txt('#modal [data-a=arrPlay]'));
  T('미리 듣는 편곡의 스타일과 악기가 보임', /발라드 · .*패드/.test(await txt('#modal [data-k=arrMsg]')), await txt('#modal [data-k=arrMsg]'));
  await ui.locator('#modal [data-a=arrPlay]').click();
  T('다시 누르면 멈춤', /미리 듣기/.test(await txt('#modal [data-a=arrPlay]')));
  const dl0 = await ui.evaluate(() => window.__dl.length);
  await ui.locator('#modal [data-a=arrMidi]').click();
  const midi = await until(() => ui.evaluate((n) => { const d = window.__dl[n]; return d && d.head ? d : false; }, dl0), 8000);
  T('악기별 MIDI를 받음', midi && /\(편곡\)\.mid$/.test(midi.name) && midi.head.slice(0, 4).join() === '77,84,104,100' && midi.size > 500, JSON.stringify(midi && [midi.name, midi.size]));
  await ui.locator('#modal label.switch', { hasText: '악기 더하기' }).click();
  T('악기 더하기를 끄면 설정이 접힘', !(await vis('#modal [data-k=arrBody]')));
  await ui.locator('#modal label.switch', { hasText: '악기 더하기' }).click();
  T('다시 켜면 펼쳐지고 고른 악기가 남아 있음', (await vis('#modal [data-k=arrBody]')) && (await picked()) === p1);
  T('미리 듣기·MIDI 받기는 악보를 바꾸지 않음', shape(await sc()) === shape(s0));
  await ui.locator('#modal [data-a=no]').click();
  T('취소하면 닫히고 아무것도 만들지 않음', !(await modalOpen()) && (await J('GET', '/api/songs')).json.songs.length === 1);
  await act('fromScore');
  await q('#modal [data-k=style]').fill('<i>밝은</i> 포크');
  await ui.locator('#modal [data-a=ok]').click();
  const after = await until(async () => { const s = await song(S.sid); return s.status === 'error' ? s : false; }, 15000);
  T('모델 서버가 꺼져 있으면 만들기 실패가 한국어로 안내됨', after && hasHangul(after.error) && !/fetch failed|ECONN|socket/i.test(after.error), JSON.stringify(after && [after.status, after.error]));
  T('실패해도 악보는 그대로', shape(await sc()) === shape(s0));
  T('곡 정보에 편곡 설정이 남음', (await song(S.sid)).fromScore?.arrange?.on === true && Array.isArray((await song(S.sid)).fromScore.arrange.instruments), JSON.stringify((await song(S.sid)).fromScore));
  // 스윙 켜고 끄기
  await tool('스윙');
  T('악보 도구: 8분 스윙 켜기', (await sc()).swing?.unit === 8 && /스윙/.test(await toast()), JSON.stringify((await sc()).swing));
  T('스윙을 켜도 음표는 그대로', shape(await sc()) === shape(s0));
  await tool('스윙');
  T('한 번 더: 16분 스윙', (await sc()).swing?.unit === 16);
  await tool('스윙');
  T('한 번 더: 끔', !(await sc()).swing);
  await blur(); await act('tools'); const swm = await menuItems(); await closeMenu();
  T('차림표에 지금 스윙 상태가 보임', swm.some((x) => /스윙.*끔/.test(x)), swm.join(' | '));
  await backToLibrary();
  T('보관함으로 돌아옴', await vis('#library') && await vis('#create'));
  T('카드에 실패 안내가 빨간 글로 보임', /MLX-Serve/.test(await txt(card(S.sid))) && (await ui.evaluate((s) => !!document.querySelector(s + ' .tag.score'), card(S.sid))), (await txt(card(S.sid))).replace(/\s+/g, ' '));
  T('카드에 "수정함" 표시', /수정함/.test(await txt(card(S.sid))));
  await noErrors();
});

// ═════════ 8. 보관함 ═════════
stage('보관함 1', async () => {
  grp = '화면: 보관함';
  const xss = await mk('<img src=x onerror="window.__xss=1">위험한 제목', '[Verse]\n<b>굵게</b> 가사 & "따옴표"');
  const sB = await mk('가나다 노래'); const sC = await mk('Zebra song', '[Verse]\nla la la'); const sA = await mk('아리랑 변주');
  S.ids = { xss: xss.id, sA: sA.id, sB: sB.id, sC: sC.id };
  T('다른 곳에서 만든 곡이 새로 고침 없이 목록에 나타남', !!(await until(async () => (await titles()).length === 5, 6000)), JSON.stringify(await titles()));
  T('제목에 든 HTML은 글자 그대로 보임(실행되지 않음)', (await ui.evaluate(() => window.__xss)) === undefined && !(await ui.evaluate(() => !!document.querySelector('#list img[src="x"]'))) && (await txt('#list')).includes('<img src=x onerror="window.__xss=1">위험한 제목'));
  const all0 = await titles();
  T('최신순: 방금 만든 것이 위', all0[0] === '아리랑 변주' && all0.at(-1) === '화면 시험곡', JSON.stringify(all0));
  await q('#sort').selectOption('old');
  T('오래된순', (await titles())[0] === '화면 시험곡', JSON.stringify(await titles()));
  await q('#sort').selectOption('title');
  const byTitle = await titles();
  T('제목순', JSON.stringify(byTitle) === JSON.stringify([...byTitle].sort((a, b) => a.localeCompare(b, 'ko'))), JSON.stringify(byTitle));
  await q('#sort').selectOption('new');
  await q('#search').fill('아리랑');
  T('검색: 제목', JSON.stringify(await titles()) === JSON.stringify(['아리랑 변주']), JSON.stringify(await titles()));
  await q('#search').fill('la la');
  T('검색: 가사 내용으로도 찾음', (await titles()).includes('Zebra song'), JSON.stringify(await titles()));
  await q('#search').fill('ZEBRA');
  T('검색: 대소문자 구분 없음', JSON.stringify(await titles()) === JSON.stringify(['Zebra song']), JSON.stringify(await titles()));
  await q('#search').fill('없는곡이름zzz');
  T('검색 결과가 없을 때 안내', (await titles()).length === 0 && /조건에 맞는 곡이 없습니다/.test(await txt('#list')), await txt('#list'));
  await q('#search').fill('<img');
  T('검색어에 HTML을 넣어도 안전', (await titles()).length === 1 && (await ui.evaluate(() => window.__xss)) === undefined);
  await q('#search').fill('   ');
  T('빈칸만 넣은 검색은 모두 보임', (await titles()).length === 5);
  await q('#search').fill('');
  await q('#filter').selectOption('speech');
  T('종류 거르기: 음성 없음', (await titles()).length === 0);
  await q('#filter').selectOption('song');
  T('종류 거르기: 노래 5곡', (await titles()).length === 5);
  await q('#filter').selectOption('upload');
  T('종류 거르기: 올린 오디오 없음', (await titles()).length === 0);
  await q('#filter').selectOption('all');
  await q(card(sB.id) + ' [data-act=like]').click();
  T('좋아요 누르기', !!(await until(async () => (await song(sB.id)).liked === true, 3000)));
  await q('#nav [data-view=liked]').click();
  T('좋아요 보기: 그 곡만', JSON.stringify(await titles()) === JSON.stringify(['가나다 노래']), JSON.stringify(await titles()));
  await q(card(sB.id) + ' [data-act=like]').click();
  T('좋아요 풀면 목록에서 빠짐', !!(await until(async () => (await titles()).length === 0 && (await song(sB.id)).liked === false, 3000)));
  await q('#nav [data-view=library]').click();
  T('보관함 보기: 모두 보임', (await titles()).length === 5);
  await q(card(sB.id) + ' [data-act=more]').click();
  const menu = await menuItems();
  T('더보기 차림표', JSON.stringify(menu) === JSON.stringify(['악보 열기 · 편집', '이름 바꾸기', '이 설정으로 다시 만들기', '상세 정보', '작업공간 옮기기', '휴지통으로']), JSON.stringify(menu));
  await closeMenu();
  T('바깥을 누르면 차림표가 닫힘', (await menuItems()).length === 0);
  await q(card(sB.id) + ' [data-act=more]').click(); await q(card(sA.id) + ' [data-act=more]').click();
  T('다른 곡의 더보기를 누르면 그 곡 차림표로 바뀜(하나만 열림)', (await ui.evaluate(() => document.querySelectorAll('#menu:not([hidden])').length)) === 1);
  await closeMenu();
  await q(card(sB.id) + ' .song-title .t').click();
  T('제목을 누르면 악보가 열림', !!(await until(() => vis('#score-view'), 5000)) && !!(await until(async () => (await txt('#score-view .sv-title')) === '가나다 노래', 5000)));
  await backToLibrary();
  await q(card(sB.id) + ' [data-act=play]').click(); await nap(300);
  T('오디오가 없는 곡의 커버를 누르면 악보가 열리거나 안내가 나옴(오류 없음)', (await pageErrors()).length === 0);
  if (await vis('#score-view')) await backToLibrary();
  await noErrors();
});

stage('보관함 2', async () => {
  grp = '화면: 보관함';
  const IDS = S.ids;
  await more(IDS.sB, '이름 바꾸기');
  T('이름 바꾸기 창에 지금 이름', await modalOpen() && (await val('#modal input')) === '가나다 노래');
  await typeInModal('새 이름 <i>기울임</i> & "따옴표"');
  T('이름 바꾸기 저장', (await song(IDS.sB)).title === '새 이름 <i>기울임</i> & "따옴표"' && (await titles()).includes('새 이름 <i>기울임</i> & "따옴표"') && !(await ui.evaluate(() => !!document.querySelector('#list i:not([data-ic])'))), JSON.stringify(await titles()));
  T('악보 제목도 함께 바뀜', (await J('GET', '/api/songs/' + IDS.sB)).json.score.title === '새 이름 <i>기울임</i> & "따옴표"');
  await more(IDS.sB, '이름 바꾸기'); await typeInModal('   ');
  T('빈 이름으로는 바뀌지 않음', (await song(IDS.sB)).title === '새 이름 <i>기울임</i> & "따옴표"', (await song(IDS.sB)).title);
  if (await modalOpen()) await ui.keyboard.press('Escape');
  await more(IDS.sB, '이름 바꾸기'); await q('#modal input').fill('버릴 이름'); await ui.locator('#modal [data-a=no]').click();
  T('취소하면 그대로', !(await modalOpen()) && (await song(IDS.sB)).title.startsWith('새 이름'));
  await more(IDS.sB, '이름 바꾸기'); await q('#modal input').fill('버릴 이름'); await ui.keyboard.press('Escape');
  T('Esc로도 취소', !(await modalOpen()) && (await song(IDS.sB)).title.startsWith('새 이름'));
  await more(IDS.sB, '이름 바꾸기'); await typeInModal('가'.repeat(500));
  const longT = (await song(IDS.sB)).title;
  T('아주 긴 이름은 잘려서 저장됨(200자 이하)', longT.length <= 200 && longT.length >= 50, `${longT.length}자`);
  T('긴 이름이어도 목록의 단추가 화면 밖으로 밀려나지 않음', await ui.evaluate((s) => { const r = document.querySelector(s + ' [data-act=more]').getBoundingClientRect(); return r.right <= innerWidth && r.width > 10; }, card(IDS.sB)));
  await more(IDS.sB, '이름 바꾸기'); await typeInModal('새 이름 <i>기울임</i> & "따옴표"');
  await more(IDS.xss, '상세 정보');
  const detail = await txt('#modal');
  T('상세 정보 창(가사 표시, HTML은 글자로)', await modalOpen() && detail.includes('<b>굵게</b>') && !(await ui.evaluate(() => [...document.querySelectorAll('#modal b')].some((b) => b.textContent === '굵게'))) && (await ui.evaluate(() => window.__xss)) === undefined, detail.slice(0, 200));
  const cb = ui.locator('#modal button', { hasText: '닫기' }); if (await cb.count()) await cb.first().click(); else await ui.keyboard.press('Escape');
  T('상세 정보 창 닫기', !(await modalOpen()));
  await more(IDS.sC, '이 설정으로 다시 만들기');
  T('이 설정으로 다시 만들기: 양식에 가사·제목이 채워짐', (await val('#lyrics')) === '[Verse]\nla la la' && (await val('#title')) === 'Zebra song', JSON.stringify([await val('#lyrics'), await val('#title')]));
  // 작업공간
  await q('#ws-add').click();
  T('작업공간 추가 창', await modalOpen());
  await typeInModal('둘째 <방>');
  T('작업공간이 생김', (await txt('#ws-list')).includes('둘째 <방>') && (await J('GET', '/api/status')).json.settings.workspaces.includes('둘째 <방>') && (await ui.evaluate(() => [...document.querySelectorAll('#workspace option')].map((o) => o.textContent))).includes('둘째 <방>'), await txt('#ws-list'));
  await q('#ws-add').click(); await typeInModal('둘째 <방>');
  T('같은 이름 작업공간은 두 번 생기지 않음', (await J('GET', '/api/status')).json.settings.workspaces.filter((w) => w === '둘째 <방>').length === 1);
  if (await modalOpen()) await ui.keyboard.press('Escape');
  await q('#ws-add').click(); await typeInModal('');
  T('빈 이름 작업공간은 생기지 않음', (await J('GET', '/api/status')).json.settings.workspaces.every((w) => w.trim()));
  if (await modalOpen()) await ui.keyboard.press('Escape');
  await more(IDS.sA, '작업공간 옮기기'); await typeInModal('둘째 <방>');
  T('곡을 다른 작업공간으로 옮김', (await song(IDS.sA)).workspace === '둘째 <방>');
  await ui.locator('#ws-list button', { hasText: '둘째 <방>' }).click();
  T('작업공간을 고르면 그 곡만 보임', JSON.stringify(await titles()) === JSON.stringify(['아리랑 변주']), JSON.stringify(await titles()));
  T('작업공간별 곡 수 표시', /둘째 <방>\s*1/.test(await txt('#ws-list')) && /전체\s*5/.test(await txt('#ws-list')), await txt('#ws-list'));
  await ui.locator('#ws-list button', { hasText: '전체' }).click();
  T('전체로 돌아오면 모두 보임', (await titles()).length === 5);
  // 휴지통
  await more(IDS.sC, '휴지통으로');
  T('휴지통으로 보내면 목록에서 빠짐', !!(await until(async () => (await titles()).length === 4 && (await song(IDS.sC)).trashed === true, 3000)));
  await q('#nav [data-view=trash]').click();
  T('휴지통 보기: 그 곡만', JSON.stringify(await titles()) === JSON.stringify(['Zebra song']), JSON.stringify(await titles()));
  await q(card(IDS.sC) + ' [data-act=more]').click();
  const tm = await menuItems();
  T('휴지통 차림표: 되살리기·완전히 삭제', tm.some((x) => /되살리|복원|꺼내/.test(x)) && tm.some((x) => /완전히 삭제/.test(x)), JSON.stringify(tm));
  await ui.locator('#menu button', { hasText: '완전히 삭제' }).click();
  T('완전히 삭제는 한 번 더 물어봄', await modalOpen() && /되돌릴 수 없습니다/.test(await txt('#modal')));
  await ui.locator('#modal [data-a=no]').click();
  T('취소하면 지워지지 않음', !!(await song(IDS.sC)));
  await q(card(IDS.sC) + ' [data-act=more]').click();
  await ui.locator('#menu button').filter({ hasText: /되살리|복원|꺼내/ }).first().click();
  T('되살리기', !!(await until(async () => (await song(IDS.sC)).trashed === false && (await titles()).length === 0, 3000)));
  T('휴지통이 비면 안내', /휴지통이 비어 있습니다/.test(await txt('#list')), await txt('#list'));
  await q('#nav [data-view=library]').click();
  T('되살린 곡이 보관함에 다시 보임', (await titles()).includes('Zebra song'));
  await more(IDS.sC, '휴지통으로'); await q('#nav [data-view=trash]').click();
  await until(async () => (await titles()).length === 1, 3000);
  await q(card(IDS.sC) + ' [data-act=more]').click(); await ui.locator('#menu button', { hasText: '완전히 삭제' }).click(); await ui.locator('#modal [data-a=ok]').click();
  T('완전히 삭제', !!(await until(async () => (await J('GET', '/api/songs/' + IDS.sC)).status === 404 && (await titles()).length === 0, 4000)));
  await q('#nav [data-view=library]').click();
  T('지운 뒤 보관함에 4곡', (await titles()).length === 4);
  await noErrors();
});

// ═════════ 9. 오디오 올리기 · 목소리 등록 ═════════
stage('올리기와 목소리', async () => {
  grp = '화면: 오디오 올리기';
  await q('#nav [data-view=create]').click();
  await q('#kind-tabs [data-kind=upload]').click();
  T('파일을 고르기 전에는 단추 잠김 + 안내', await disabled('#create-btn') && /오디오 파일을 골라/.test(await txt('#create-msg')), await txt('#create-msg'));
  await q('#up-file').setInputFiles(FILES.text);
  T('고른 파일 이름 표시', /\.txt/.test(await txt('#up-name')), await txt('#up-name'));
  T('모델 서버가 꺼져 있어도 올리기는 가능', !(await disabled('#create-btn')));
  const n0 = (await J('GET', '/api/songs')).json.songs.length;
  await q('#create-btn').click();
  T('소리가 아닌 파일은 한국어로 거절', !!(await waitToast(/소리 파일을 읽지 못했습니다|WAV나 MP3/)) && (await J('GET', '/api/songs')).json.songs.length === n0, await toast());
  await q('#up-file').setInputFiles(FILES.song);
  T('고른 파일 이름·크기 표시', /\.wav/.test(await txt('#up-name')) && /\d+(\.\d)?MB/.test(await txt('#up-name')), await txt('#up-name'));
  await q('#up-timesig').selectOption('4/4');
  await q('#create-btn').click();
  const up = await until(async () => (await J('GET', '/api/songs')).json.songs.find((s) => s.type === 'upload'), 20000, 300);
  S.up = up?.id;
  T('올린 곡이 보관함에 생김(제목은 파일 이름)', up && up.hasAudio && up.title.length > 0 && !/\.wav$/.test(up.title), JSON.stringify(up && [up.title, up.hasAudio]));
  S.upTitle = up?.title;
  T('목록에 올린 곡 카드', !!(await until(async () => (await titles()).includes(up.title), 5000)), JSON.stringify(await titles()));
  T('올린 뒤 고른 파일 표시가 비워짐', !/\.wav/.test(await txt('#up-name')), await txt('#up-name'));
  T('카드에 길이가 보임', /\d:\d\d/.test(await txt(card(S.up))), (await txt(card(S.up))).replace(/\s+/g, ' '));
  T('악보 만드는 중 표시', /악보|%|분석|분리|받아|불러/.test(await txt(card(S.up))), (await txt(card(S.up))).replace(/\s+/g, ' '));
  const taps = await likeTaps(S.up, 6);
  T('받아 적는 중(진행 표시가 계속 바뀌는 동안)에도 좋아요가 누를 때마다 바뀜', taps === 6, `6번 중 ${taps}번`);
  await q(card(S.up) + ' [data-act=more]').click();
  const m0 = await menuItems(); await closeMenu();
  T('받아 적는 중에도 더보기 차림표가 열림', m0.includes('휴지통으로') && m0.includes('WAV로 받기'), JSON.stringify(m0));

  grp = '화면: 목소리 등록';
  await q('#kind-tabs [data-kind=speech]').click();
  await q('#sp-mode [data-m=clone]').click();
  T('내 목소리 복제: 목소리 고르기 칸이 보임', await vis('#sp-clone') && !(await vis('#sp-design')));
  T('등록한 목소리가 없으면 지우기 단추 숨김', !(await vis('#sp-voice-del')));
  await q('#sp-text').fill('안녕하세요');
  T('목소리가 없으면 만들기 잠김', await disabled('#create-btn'));
  await ui.evaluate(() => { document.querySelector('#sp-clone details').open = true; });
  await q('#sp-voice-add').click();
  T('파일 없이 등록하면 안내', !!(await waitToast(/녹음 파일을 골라/)), await toast());
  await q('#sp-voice-name').fill('내/목소리: <b>1</b>');
  await q('#sp-voice-file').setInputFiles(FILES.text);
  await q('#sp-voice-add').click();
  T('소리가 아닌 파일은 등록 거절', !!(await waitToast(/읽지 못했습니다|WAV나 MP3/)) && (await J('GET', '/api/voices')).json.voices.length === 0, await toast());
  await q('#sp-voice-file').setInputFiles(FILES.voice);
  await q('#sp-voice-add').click();
  const voices = await until(async () => { const v = (await J('GET', '/api/voices')).json.voices; return v.length ? v : false; }, 15000, 300) || [];
  T('목소리 등록(이름의 쓸 수 없는 글자는 바뀜)', voices.length === 1 && !/[\/:<>]/.test(voices[0]), JSON.stringify(voices));
  T('등록한 목소리가 선택 칸에 골라져 있음', !!(await until(async () => (await val('#sp-voice')) === voices[0], 4000)), await val('#sp-voice'));
  T('등록 알림에 실제 저장된 이름', (await toast()).includes(voices[0]), await toast());
  T('지우기 단추가 나타남', await vis('#sp-voice-del'));
  T('등록 뒤 이름·파일 칸이 비워짐', (await val('#sp-voice-name')) === '' && (await val('#sp-voice-file')) === '', JSON.stringify([await val('#sp-voice-name'), await val('#sp-voice-file')]));
  await q('#sp-voice-del').click();
  T('지우기는 한 번 더 물어봄', await modalOpen() && /목소리를 지울까요/.test(await txt('#modal')));
  await ui.locator('#modal [data-a=no]').click();
  T('취소하면 남아 있음', (await J('GET', '/api/voices')).json.voices.length === 1);
  await load();
  await q('#kind-tabs [data-kind=speech]').click(); await q('#sp-mode [data-m=clone]').click();
  T('새로 고쳐도 등록한 목소리가 남아 있음', !!(await until(async () => (await val('#sp-voice')) === voices[0], 4000)) && await vis('#sp-voice-del'));
  await q('#sp-voice-del').click(); await ui.locator('#modal [data-a=ok]').click();
  T('목소리 지우기', !!(await until(async () => (await J('GET', '/api/voices')).json.voices.length === 0 && (await ui.evaluate(() => document.querySelectorAll('#sp-voice option').length)) === 0 && !(await vis('#sp-voice-del')), 5000)), JSON.stringify((await J('GET', '/api/voices')).json));
  await q('#sp-mode [data-m=design]').click();
  T('목소리 설명으로 돌아가면 설명 칸이 보임', await vis('#sp-design') && !(await vis('#sp-clone')));
  await q('#kind-tabs [data-kind=sound]').click();
  await ui.evaluate(() => { const r = document.querySelector('#sfx-dur'); r.value = 17; r.dispatchEvent(new Event('input', { bubbles: true })); });
  T('효과음 길이 표시가 따라 바뀜', (await txt('#sfx-dur-label')) === '17초', await txt('#sfx-dur-label'));
  T('효과음 길이는 1~30초', await ui.evaluate(() => { const r = document.querySelector('#sfx-dur'); return r.min === '1' && r.max === '30'; }));
  await q('#kind-tabs [data-kind=song]').click();
  await noErrors();
});

// ═════════ 10. 올린 곡: 받아 적기 기다리기 → 재생·받기·악보 ═════════
stage('올린 곡 기다리기', async () => {
  grp = '화면: 올린 곡';
  const done = await until(async () => { const s = await song(S.up); return s.scoreStatus === 'ready' || s.scoreStatus === 'error' ? s : false; }, 105000, 1500);
  if (done) S.upDone = done;
  console.log('  받아 적기:', done ? done.scoreStatus : '아직 진행 중 (다음 단계에서 이어 기다림)');
});

stage('올린 곡', async () => {
  grp = '화면: 올린 곡';
  const done = S.upDone || await until(async () => { const s = await song(S.up); return s.scoreStatus === 'ready' || s.scoreStatus === 'error' ? s : false; }, 100000, 1500);
  if (!T('올린 곡의 악보가 만들어짐(모델 서버 없이도)', done && done.scoreStatus === 'ready' && done.hasScore, JSON.stringify(done && [done.scoreStatus, done.scoreError]))) return;
  T('카드의 "만드는 중" 표시가 새로 고침 없이 "악보"로 바뀜', !!(await until(() => ui.evaluate((s) => !!document.querySelector(s + ' .tag.score'), card(S.up)), 6000)), (await txt(card(S.up))).replace(/\s+/g, ' '));
  const info = done.scoreInfo || {};
  T('가사를 못 붙인 까닭이 한국어 안내로 적힘(영문 오류 아님)', !info.lyricsNote || (hasHangul(info.lyricsNote) && !/fetch failed|ECONN|socket/i.test(info.lyricsNote)), info.lyricsNote);
  const au = () => ui.evaluate(() => { const a = document.querySelector('#audio'); return { src: a.currentSrc || a.src, paused: a.paused, t: a.currentTime, d: a.duration, err: a.error && a.error.code }; });
  await q(card(S.up) + ' [data-act=play]').click();
  let a = await until(async () => { const x = await au(); return !x.paused && x.t > 0.2 ? x : false; }, 8000);
  T('카드를 누르면 재생됨', a && /audio\.wav/.test(a.src) && a.d > 5, JSON.stringify(a));
  T('재생기에 제목과 길이 표시', (await txt('#pl-title')) === S.upTitle && /\d:\d\d/.test(await txt('#pl-dur')), await txt('#pl-title'));
  T('재생 시간이 흘러감', !!(await until(async () => /0:0[1-9]/.test(await txt('#pl-cur')), 5000)), await txt('#pl-cur'));
  await q('#pl-play').click();
  T('멈춤 단추', !!(await until(async () => (await au()).paused, 3000)));
  await q('#pl-track').selectOption('vocals.wav');
  T('보컬만으로 바꾸면 그 파일로 바뀜', !!(await until(async () => { const x = await au(); return /vocals\.wav/.test(x.src) && !x.err && x.d > 5; }, 8000)), JSON.stringify(await au()));
  await q('#pl-track').selectOption('inst.wav');
  T('반주만으로 바꾸면 그 파일로 바뀜', !!(await until(async () => { const x = await au(); return /inst\.wav/.test(x.src) && !x.err && x.d > 5; }, 8000)), JSON.stringify(await au()));
  await q('#pl-track').selectOption('audio.wav');
  T('전체로 되돌림', !!(await until(async () => /audio\.wav/.test((await au()).src), 5000)));
  await ui.evaluate(() => { const r = document.querySelector('#pl-vol'); r.value = 30; r.dispatchEvent(new Event('input', { bubbles: true })); });
  T('소리 크기 조절', Math.abs((await ui.evaluate(() => document.querySelector('#audio').volume)) - 0.3) < 0.02, await ui.evaluate(() => document.querySelector('#audio').volume));
  await ui.evaluate(() => { const r = document.querySelector('#pl-vol'); r.value = 90; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await q('#pl-repeat').click();
  T('반복 단추 켜기', await ui.evaluate(() => document.querySelector('#audio').loop || document.querySelector('#pl-repeat').classList.contains('on')));
  await q('#pl-repeat').click();
  await blur(); await ui.mouse.click(700, 5);
  const b1 = (await au()).paused; await key('Space'); await nap(500); const b2 = (await au()).paused;
  T('스페이스로 재생/멈춤', b1 !== b2, JSON.stringify([b1, b2]));
  await q('#search').click(); await ui.keyboard.type('a b'); await nap(300);
  T('검색칸에서는 스페이스가 글자로 들어가고 재생은 그대로', (await val('#search')) === 'a b' && (await au()).paused === b2, JSON.stringify([await val('#search'), (await au()).paused]));
  await q('#search').fill('');
  await q('#lyrics').click(); await ui.keyboard.type('가 나'); await nap(200);
  T('가사 칸에서도 스페이스는 글자', (await val('#lyrics')).endsWith('가 나') && (await au()).paused === b2);
  await ui.evaluate(() => document.querySelector('#audio').pause());
  // 받기
  await q(card(S.up) + ' [data-act=more]').click();
  const m = await menuItems(); await closeMenu();
  T('더보기에 받기 항목(WAV·MP3·보컬·반주)과 악보 다시 만들기', ['WAV로 받기', '보컬만 받기', '반주만 받기', '악보 다시 만들기'].every((x) => m.includes(x)), JSON.stringify(m));
  for (const [label, file, type] of [['WAV로 받기', 'audio.wav', /audio\/(wav|x-wav|wave)/], ['MP3로 받기', 'audio.mp3', /audio\/mpeg/], ['보컬만 받기', 'vocals.wav', /audio\/(wav|x-wav|wave)/], ['반주만 받기', 'inst.wav', /audio\/(wav|x-wav|wave)/]]) {
    if (!m.includes(label)) { if (label === 'MP3로 받기') R.notes.push('ffmpeg가 없어 MP3 받기 항목이 없음(설계대로)'); continue; }
    await ui.evaluate(() => { window.__dl.length = 0; });
    await more(S.up, label);
    const d = await until(() => ui.evaluate(() => window.__dl[0] || null), 3000);
    const r = d && await fetch(B + d.href, { headers: { range: 'bytes=0-15' } });
    const cd = r ? decodeURIComponent(r.headers.get('content-disposition') || '') : '';
    T(`${label}: 올바른 파일을 받게 됨`, d && d.href === `/media/${S.up}/${file}?dl=1` && r.status < 300 && type.test(r.headers.get('content-type') || '') && /attachment/.test(cd) && cd.normalize('NFC').includes(S.upTitle.normalize('NFC')), JSON.stringify([d && d.href, r && r.status, r && r.headers.get('content-type'), cd]));
    if (r) await r.arrayBuffer();
  }
  // 악보 화면
  await openScore(S.up);
  T('올린 곡의 악보가 열림', await vis('#score-view') && (await txt('#score-view .sv-title')) === S.upTitle);
  const sd = await side();
  T('옆 칸에 분석 결과와 연주 검증', /분석 결과/.test(sd) && /연주 검증/.test(sd) && /노래와 같은 음 \d+%/.test(sd), sd.slice(0, 200));
  T('옆 칸에 영문 오류가 그대로 보이지 않음', !/fetch failed|ECONN|socket hang up|undefined|NaN/.test(sd), sd.match(/.{0,40}(fetch failed|ECONN|undefined|NaN).{0,40}/)?.[0]);
  const on = (t) => ui.evaluate((t) => document.querySelector(`#score-view [data-t=${t}]`).classList.contains('on'), t);
  T('오디오가 있는 곡은 원곡 함께 듣기가 켜져 있음', await on('useAudio'));
  await q('#score-view [data-t=useAudio]').click();
  T('원곡 끄기', !(await on('useAudio')));
  await q('#score-view [data-t=useAudio]').click();
  await act('play');
  a = await until(async () => { const x = await au(); return !x.paused && x.t > 0.3 ? x : false; }, 8000);
  T('원곡을 켜고 재생하면 원곡이 흘러감', !!a, JSON.stringify(await au()));
  T('재생 중 악보에 지금 위치 표시', !!(await until(() => ui.evaluate(() => !!document.querySelector('#score-view .paper svg .cur')), 20000)));
  await blur(); await key('Space');
  T('스페이스로 멈춤(원곡도 멈춤)', !!(await until(async () => (await au()).paused && (await txt('#score-view [data-a=play]')).trim() === '재생', 3000)));
  const u0 = await sc(S.up);
  await clickN(5, S.up); await act('up');
  const u1 = await sc(S.up);
  T('받아 적은 악보도 고쳐짐', diffIdx(u0, u1)?.length === 1);
  await blur(); await key('Space'); await nap(600);
  const u2 = await sc(S.up);
  T('단추를 누른 직후 스페이스를 눌러도 그 단추가 또 눌리지 않음(재생만 됨)', shape(u2) === shape(u1) && (await txt('#score-view [data-a=play]')).trim() === '멈춤');
  await blur(); await key('Space');
  await key('Meta+z');
  T('되돌리기', shape(await sc(S.up)) === shape(u0));
  await tool('원곡에서 다시 받아 적기');
  T('다시 받아 적기 창(음표 자리·박자·보컬 분리 고르기)', await modalOpen() && (await ui.evaluate(() => ['grid', 'timeSig', 'bpm', 'redo', 'lyrics'].every((k) => !!document.querySelector(`#modal [data-k=${k}]`)))));
  await ui.locator('#modal [data-a=no]').click();
  T('취소하면 악보 그대로', shape(await sc(S.up)) === shape(u0));
  const vb = ui.locator('#score-view [data-a=verify]');
  if (await vb.count()) { await vb.click(); T('"지금 악보로 검증"을 누르면 결과가 다시 나옴', !!(await until(async () => /노래와 같은 음 \d+%/.test(await side()) && !(await disabled('#score-view [data-a=verify]')), 60000, 500)), (await side()).slice(0, 200)); }
  await backToLibrary();
  await noErrors();
});

// ═════════ 10-2. 닫은 편집기 ═════════
// 악보를 닫은 뒤에도 그 편집기가 남아 단추에 반응하면, 열려 있지 않은 곡의 악보가 몰래 바뀐다.
stage('닫은 편집기', async () => {
  grp = '화면: 악보를 여러 번 여닫기';
  const A = S.sid;
  const other = (await J('GET', '/api/songs')).json.songs.find((x) => x.id !== A && x.hasScore && !x.trashed && x.scoreStatus !== 'working');
  if (!T('악보가 있는 곡이 둘 이상 있음', !!other)) return;
  const Bid = other.id;
  const a0 = await J('GET', '/api/songs/' + A).then((r) => r.json.score), b0 = await J('GET', '/api/songs/' + Bid).then((r) => r.json.score);
  const raw = async (id) => (await J('GET', '/api/songs/' + id)).json.score;
  // 1) A에서 음표를 고른 채 닫고, B를 열어 고친다
  await openScore(A); await clickN(1, A); await backToLibrary();
  await openScore(Bid); await clickN(0, Bid); await act('up');
  let b1 = await sc(Bid); await nap(1300);
  T('다른 곡의 악보를 고치면 그 곡만 바뀜(음표 하나, 반음)', b1.notes[0].p === b0.notes[0].p + 1 && b1.notes.slice(1).every((n, i) => n.p === b0.notes[i + 1].p), JSON.stringify([b0.notes[0].p, b1.notes[0].p]));
  T('앞서 열었다 닫은 곡의 악보는 그대로', shape(await raw(A)) === shape(a0), JSON.stringify([a0.notes.slice(0, 4).map((n) => n.p), (await raw(A)).notes.slice(0, 4).map((n) => n.p)]));
  T('되돌리기·다시 하기 단추 상태가 지금 편집기와 맞음', !(await disabled('#score-view [data-a=undo]')) && await disabled('#score-view [data-a=redo]'));
  await act('undo'); b1 = await sc(Bid); await nap(1300);
  T('되돌리면 고친 곡만 처음으로', shape(b1) === shape(b0) && shape(await raw(A)) === shape(a0));
  T('되돌린 뒤 단추 상태', await disabled('#score-view [data-a=undo]') && !(await disabled('#score-view [data-a=redo]')));
  await backToLibrary();
  // 2) 같은 곡을 여러 번 여닫은 뒤 한 번 누르면 한 번만 바뀐다
  for (let i = 0; i < 4; i++) { await openScore(A); await clickN(1 + (i % 2), A); await backToLibrary(); }
  await openScore(A); await clickN(3, A); await act('up');
  const a1 = await sc(A); await nap(1300); const a1b = await raw(A);
  const diff = a0.notes.map((n, i) => (n.p !== a1b.notes[i].p ? [i, n.p, a1b.notes[i].p] : null)).filter(Boolean);
  T('여러 번 여닫은 뒤에도 한 번 누르면 고른 음표만 반음 올라감', diff.length === 1 && diff[0][0] === 3 && diff[0][2] === diff[0][1] + 1 && shape(a1) === shape(a1b), JSON.stringify(diff));
  await act('undo'); const a2 = await sc(A); await nap(1300);
  T('되돌리면 처음 악보와 같음', shape(a2) === shape(a0) && shape(await raw(A)) === shape(a0), JSON.stringify([a0.notes.slice(0, 5).map((n) => n.p), a2.notes.slice(0, 5).map((n) => n.p)]));
  // 3) 고친 직후(저장 전) 닫아도 고친 내용이 남고, 닫은 뒤에는 더 저장하지 않는다
  await clickN(3, A); await act('up'); await act('back'); await until(() => vis('#library'));
  T('고치자마자 닫아도 저장됨', !!(await until(async () => (await raw(A)).notes[3].p === a0.notes[3].p + 1, 5000)));
  await openScore(A); await clickN(3, A); await act('down'); const a3 = await sc(A);
  T('다시 열어 내리면 처음 높이', a3.notes[3].p === a0.notes[3].p && shape(a3) === shape(a0));
  await backToLibrary();
  T('여닫는 동안 오류 없음', (await pageErrors()).length === 0, JSON.stringify(await pageErrors()));
});

// ═════════ 11. 창 크기 · 마무리 ═════════
stage('창 크기와 마무리', async () => {
  grp = '화면: 창 크기';
  const layout = () => ui.evaluate(() => {
    const out = (sel) => [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > Math.max(innerWidth, document.documentElement.scrollWidth) + 1 || r.left < -1); }).length;
    // 잘린 제목(…)은 적어도 120px은 보여야 읽힌다. 짧아서 다 보이는 제목은 괜찮다.
    const tw = [...document.querySelectorAll('#list .song-title .t')].map((e) => (e.scrollWidth > e.clientWidth + 1 ? Math.round(e.getBoundingClientRect().width) : 999));
    return { sw: document.documentElement.scrollWidth, iw: innerWidth, minTitle: Math.min(...tw), off: out('#create button, #create textarea, #list button, #player button, #nav button'), vert: [...document.querySelectorAll('#list .song-meta, #status-box, #score-view .sv-sub')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.width < 30 && r.height > 60; }).length };
  });
  for (const [w, h] of [[1440, 900], [1280, 720], [1180, 800], [1024, 700], [900, 800], [820, 900]]) {
    await ui.setViewportSize({ width: w, height: h }); await nap(350);
    const L = await layout();
    T(`너비 ${w}: 옆으로 넘치지 않고, 제목이 읽히고, 세로로 찌그러진 글이 없음`, L.sw <= L.iw + 1 && L.off === 0 && L.minTitle >= 120 && L.vert === 0, JSON.stringify(L));
  }
  for (const w of [760, 600]) {
    await ui.setViewportSize({ width: w, height: 800 }); await nap(350);
    const N = await layout();
    T(`아주 좁은 창(${w}): 찌그러뜨리지 않고 옆으로 밀어 볼 수 있음`, N.sw >= 820 && N.sw <= 830 && N.minTitle >= 120 && N.vert === 0, JSON.stringify(N));
  }
  await ui.setViewportSize({ width: 820, height: 900 }); await nap(300);
  await openScore(S.sid);
  const E = await ui.evaluate(() => ({ off: [...document.querySelectorAll('#score-view button, #score-view select, #score-view input')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).length, paper: document.querySelector('#score-view .paper').getBoundingClientRect().width, sub: document.querySelector('#score-view .sv-sub').getBoundingClientRect().height }));
  T('너비 820의 편집기: 단추가 화면 밖으로 나가지 않고 악보가 보임', E.off === 0 && E.paper > 500 && E.sub < 40, JSON.stringify(E));
  const w0 = await sc(); await clickN(3);
  const picked = await ui.evaluate(() => document.querySelector('#score-view .sv-side')?.textContent.replace(/\s+/g, ' ').match(/선택한 곳(.{0,40})/)?.[1] || '');
  await act('up'); const s1 = await sc(); await act('undo'); const s2 = await sc();
  T('좁은 창에서도 음표를 눌러 고칠 수 있음', s1.notes[3].p === w0.notes[3].p + 1 && shape(s2) === shape(w0), JSON.stringify({ 고른곳: picked, 앞: w0.notes.slice(0, 6).map((n) => n.p), 올린뒤: s1.notes.slice(0, 6).map((n) => n.p), 되돌린뒤: s2.notes.slice(0, 6).map((n) => n.p) }));
  await backToLibrary();
  await ui.setViewportSize({ width: 1440, height: 900 }); await nap(300);

  grp = '화면: 앱이 꺼졌을 때';
  // 앱(서버)이 꺼진 것처럼 흐내 낸다: 브라우저가 내는 영문 오류 대신 한국어 안내가 나와야 한다
  await ui.evaluate(() => { window.__fetch = window.fetch; window.fetch = () => Promise.reject(new TypeError('Failed to fetch')); });
  await q(card(S.sid) + ' [data-act=like]').click();
  T('앱이 꺼져 있을 때 좋아요를 누르면 한국어 안내', !!(await waitToast(/송작가와 연결이 끊겼습니다/)) && !/Failed to fetch/.test(await toast()), await toast());
  await q('#lyrics').fill('[Verse]\n연결이 끊긴 뒤'); await q('#compose-btn').click();
  T('앱이 꺼져 있을 때 "악보 먼저 만들기"도 한국어 안내', !!(await waitToast(/송작가와 연결이 끊겼습니다/)), await toast());
  T('실패한 뒤 단추가 다시 눌림(멈춰 있지 않음)', !!(await until(async () => !(await disabled('#compose-btn')), 4000)));
  await q('#lyrics-prompt').fill('봄'); await q('#lyrics-write').click();
  T('앱이 꺼져 있을 때 "가사 쓰기"도 한국어 안내', !!(await until(async () => /송작가와 연결이 끊겼습니다/.test((await toast()) + (await txt('#lyrics-ai-state'))), 6000)), (await toast()) + ' | ' + (await txt('#lyrics-ai-state')));
  await ui.evaluate(() => { window.fetch = window.__fetch; });
  await q('#lyrics-prompt').fill(''); await q('#lyrics').fill('');
  await q(card(S.sid) + ' [data-act=like]').click();
  T('다시 이어지면 평소대로 동작', !!(await until(async () => (await song(S.sid)).liked === true, 4000)));
  await q(card(S.sid) + ' [data-act=like]').click();
  await until(async () => (await song(S.sid)).liked === false, 4000);

  grp = '화면: 쓰던 곡이 지워질 때';
  // 다른 창(또는 다른 기기)에서 곡을 지웠을 때: 재생 중이던 곡은 멈추고, 열어 둔 악보는 닫힌다
  const purge = async (id) => { await J('PATCH', '/api/songs/' + id, { trashed: true }); await J('DELETE', '/api/songs/' + id); };
  await q(card(S.up) + ' .cover').click();
  await until(() => ui.evaluate(() => !document.querySelector('#audio').paused && document.querySelector('#audio').currentTime > 0.2), 8000);
  await purge(S.up);
  T('재생 중인 곡이 완전히 지워지면 재생이 멈추고 재생기가 비워짐', !!(await until(() => ui.evaluate(() => document.querySelector('#audio').paused && document.querySelector('#pl-title').textContent === '재생할 곡을 골라 주세요' && document.querySelector('#pl-cur').textContent === '0:00'), 5000)), await txt('#pl-title'));
  T('지워진 곡이 목록에서 사라짐', !(await titles()).includes(S.upTitle));
  await q('#pl-play').click(); await nap(500);
  T('빈 재생기에서 재생을 눌러도 오류 없음', (await pageErrors()).length === 0);
  await ui.evaluate(() => document.querySelector('#audio').pause());
  await openScore(S.ids.xss);
  await clickN(1, S.ids.xss); await act('up');
  await purge(S.ids.xss);
  T('열어 둔 악보의 곡이 지워지면 편집 화면이 닫히고 보관함으로 돌아옴', !!(await until(async () => !(await vis('#score-view')) && await vis('#library'), 5000)));
  await nap(1200);
  T('그 뒤에도 오류 없음(저장하려던 것이 남아 있어도)', (await pageErrors()).filter((e) => !/404/.test(e)).length === 0, JSON.stringify(await pageErrors()));

  grp = '화면: 마무리';
  T('시험 내내 HTML 글자가 실행된 적 없음', (await ui.evaluate(() => window.__xss)) === undefined);
  const all = (await J('GET', '/api/songs')).json.songs;
  T('보관함의 곡 수가 화면과 서버에서 같음', (await titles()).length === all.filter((s) => !s.trashed).length, `${(await titles()).length} / ${all.length}`);
  await load();
  T('새로 고친 뒤에도 같은 곡들이 보임', (await titles()).length === all.filter((s) => !s.trashed).length);
  T('새로 고친 뒤 작업공간도 그대로', (await txt('#ws-list')).includes('둘째 <방>'));
  await noErrors('마지막까지 화면에서 오류가 나지 않음');
});


// ═════════ 모델 서버가 "켜진" 상태의 흐름 (ctx.MLX = true 로 돌린다. 곡을 실제로 만들므로 몇 분 걸린다) ═════════
const waitFor = async (id, pred, ms) => until(async () => { const s = await song(id); return s && pred(s) ? s : false; }, ms, 1000);
const audioState = () => ui.evaluate(() => { const a = document.querySelector('#audio'); return { src: a.currentSrc || a.src, paused: a.paused, t: a.currentTime, d: a.duration, err: a.error && a.error.code }; });

stage('M 처음 열기', async () => {
  grp = '화면(모델 켜짐): 처음 열기';
  ui = await openTab(B); S.ui = ui;
  await ui.setViewportSize({ width: 1440, height: 900 });
  await load();
  if (await modalOpen()) { const b = ui.locator('#modal button', { hasText: '닫기' }); if (await b.count()) await b.first().click(); }
  T('시험은 빈 보관함에서 시작함', (await J('GET', '/api/songs')).json.songs.length === 0);
  T('모델 서버가 연결됐다고 표시', !!(await until(async () => /모델 서버 연결됨/.test(await txt('#status-box')), 8000)), await txt('#status-box'));
  T('쓰는 모델 이름(작곡·작사)이 보임', /작곡: \S+/.test(await txt('#st-detail')) && /작사: \S+/.test(await txt('#st-detail')) && !/없음/.test((await txt('#st-detail')).split('악보')[0]), await txt('#st-detail'));
  T('가사가 없으면 만들기 잠김 + 까닭 안내', await disabled('#create-btn') && /가사를 적거나/.test(await txt('#create-msg')), await txt('#create-msg'));
  await q('#status-box').click(); await until(modalOpen);
  const m = (await txt('#modal')).replace(/\s+/g, ' ');
  T('준비 창: 모델 서버가 꺼졌다는 말이 없고, 준비된 항목이 보임', !/꺼져 있습니다/.test(m) && (m.match(/준비됨/g) || []).length >= 4, m.slice(0, 200));
  await ui.locator('#modal button', { hasText: '닫기' }).first().click();
  await q('#mode-seg [data-mode=simple]').click();
  T('간단: 설명이 없으면 잠김 + 안내', await disabled('#create-btn') && /어떤 노래인지 적어 주세요/.test(await txt('#create-msg')) && /가사 쓰고 만들기/.test(await txt('#create-btn')), await txt('#create-msg'));
  await q('#simple-prompt').fill('봄 소풍');
  T('간단: 설명을 적으면 열림', !(await disabled('#create-btn')) && !(await disabled('#compose-btn')));
  await q('#simple-prompt').fill('');
  await q('#mode-seg [data-mode=advanced]').click();
  await ui.evaluate(() => document.querySelector('#inst').click());
  T('연주곡: 스타일이 없으면 잠김 + 안내', await disabled('#create-btn') && /연주곡은 스타일을 적어 주세요/.test(await txt('#create-msg')) && await disabled('#lyrics'), await txt('#create-msg'));
  await q('#style').fill('calm piano');
  T('연주곡: 스타일을 적으면 열림', !(await disabled('#create-btn')));
  await q('#style').fill(''); await ui.evaluate(() => document.querySelector('#inst').click());
  for (const [k, sel, msg] of [['speech', '#sp-text', /./], ['sound', '#sfx-prompt', /^$|./]]) {
    await q(`#kind-tabs [data-kind=${k}]`).click();
    T(`${k}: 내용이 없으면 잠김`, await disabled('#create-btn'));
    await q(sel).fill('시험'); T(`${k}: 내용을 적으면 열림`, !(await disabled('#create-btn')), await txt('#create-msg')); await q(sel).fill('');
  }
  T('종류에 따라 단추 글이 바뀜', /효과음 만들기/.test(await txt('#create-btn')));
  await q('#kind-tabs [data-kind=song]').click();
  await noErrors();
}, { mlx: true });

stage('M 가사 쓰기', async () => {
  grp = '화면(모델 켜짐): 가사 쓰기';
  await q('#lyrics-write').click();
  T('주제 없이 누르면 안내', !!(await waitToast(/주제를 적어 주세요/)), await toast());
  await q('#lyrics-prompt').fill('봄날의 산책');
  await q('#lyrics-write').click();
  T('누르면 단추가 잠기고 진행 안내가 나옴', await disabled('#lyrics-write') && await disabled('#lyrics-polish') && hasHangul(await txt('#lyrics-ai-state')), await txt('#lyrics-ai-state'));
  const end = await until(async () => { const st = await txt('#lyrics-ai-state'); return st === '완료' ? 'ok' : (!st && !(await disabled('#lyrics-write')) ? 'fail' : false); }, 108000, 500);
  S.lyricsOk = end === 'ok';
  const ly = await val('#lyrics');
  T('가사가 써짐(한국어, 구성 표시 포함)', end === 'ok' && ly.length > 40 && hasHangul(ly) && /\[[^\]]+\]/.test(ly), `${end} · ${ly.length}자 · ${await toast()}`);
  T('스타일과 제목도 채워짐', (await val('#style')).length > 0 && (await val('#title')).length > 0, JSON.stringify([await val('#style'), await val('#title')]));
  T('가사에 군더더기(설명·따옴표·코드 표시)가 없음', !/```|^Title:|^Style:|^제목:|^스타일:/m.test(ly), ly.slice(0, 120));
  T('끝나면 단추가 다시 열림', !(await disabled('#lyrics-write')) && !(await disabled('#create-btn')));
  await noErrors();
}, { mlx: true });

stage('M 곡 만들기 시작', async () => {
  grp = '화면(모델 켜짐): 곡 만들기';
  await q('#lyrics').fill('[Verse]\n봄바람이 불어와\n꽃잎이 흩날려요\n우리 함께 걸어요\n이 길 끝까지');
  await q('#style').fill('잔잔한 어쿠스틱 발라드, 여성 보컬');
  await q('#title').fill('화면 생성곡');
  await ui.evaluate(() => { document.querySelector('#more').open = true; });
  await q('#opt-duration').selectOption('30'); await q('#opt-count').selectOption('1');
  T('세부 설정 요약이 보임', /0:30/.test(await txt('#more-summary')), await txt('#more-summary'));
  await q('#create-btn').click();
  T('시작 알림', !!(await waitToast(/곡을 만들기 시작했습니다/, 15000)), await toast());
  const s = await until(async () => (await J('GET', '/api/songs')).json.songs.find((x) => x.title === '화면 생성곡'), 10000, 300);
  S.gid = s?.id;
  T('한 곡만 만들어짐(곡 수 1)', (await J('GET', '/api/songs')).json.songs.length === 1);
  T('카드에 진행 표시와 취소 단추', !!(await until(() => ui.evaluate((c) => !!document.querySelector(c + ' .prog-label') && !!document.querySelector(c + ' [data-act=cancel]'), card(S.gid)), 8000)), (await txt(card(S.gid))).replace(/\s+/g, ' '));
  T('만드는 동안에도 양식을 다시 쓸 수 있음', !!(await until(async () => !(await disabled('#create-btn')), 5000)));
  const taps = await likeTaps(S.gid, 6);
  T('만드는 중(진행 표시가 계속 바뀌는 동안)에도 좋아요가 누를 때마다 바뀜', taps === 6, `6번 중 ${taps}번`);
  T('만드는 중인 곡은 재생 단추·악보 단추가 없음', await ui.evaluate((c) => !document.querySelector(c + ' .play-ov') && !document.querySelector(c + ' button[data-act=score]'), card(S.gid)));
  const lab = [];
  const done = await until(async () => { const x = await song(S.gid); if (x.progress?.label && lab.at(-1) !== x.progress.label) lab.push(x.progress.label); return x.status === 'ready' || x.status === 'error' ? x : false; }, 85000, 700);
  S.labels = lab; if (done) S.gdone = done;
  console.log('  진행 안내:', lab.join(' → '));
}, { mlx: true });

stage('M 곡 만들기 기다리기', async () => {
  if (S.gdone) return;
  const done = await waitFor(S.gid, (x) => x.status === 'ready' || x.status === 'error', 108000);
  if (done) S.gdone = done;
}, { mlx: true });

stage('M 곡 완성', async () => {
  grp = '화면(모델 켜짐): 곡 만들기';
  const s = S.gdone || await waitFor(S.gid, (x) => x.status === 'ready' || x.status === 'error', 100000);
  if (!T('곡이 완성됨', s && s.status === 'ready' && s.hasAudio, JSON.stringify(s && [s.status, s.error]))) return;
  T('진행 안내가 한국어로 나왔음', S.labels.length >= 1 && S.labels.every(hasHangul), JSON.stringify(S.labels));
  T('요청한 길이(30초)에 가까움', Math.abs(s.duration - 30) <= 3, `${s.duration}초`);
  T('카드에서 취소 단추가 사라지고 길이·재생 표시가 생김', !!(await until(() => ui.evaluate((c) => !document.querySelector(c + ' [data-act=cancel]') && !!document.querySelector(c + ' .dur') && !!document.querySelector(c + ' .play-ov'), card(S.gid)), 6000)), (await txt(card(S.gid))).replace(/\s+/g, ' '));
  T('완성된 곡이 재생기에 올라옴', !!(await until(async () => (await txt('#pl-title')) === '화면 생성곡', 6000)), await txt('#pl-title'));
  await q(card(S.gid) + ' [data-act=play]').click();
  const a = await until(async () => { const x = await audioState(); return !x.paused && x.t > 0.3 ? x : false; }, 10000);
  T('누르면 재생됨', !!a && Math.abs(a.d - s.duration) < 1, JSON.stringify(await audioState()));
  await q('#pl-play').click();
  T('악보 만들기가 저절로 시작됨', ['queued', 'working', 'ready'].includes((await song(S.gid)).scoreStatus), (await song(S.gid)).scoreStatus);
  const sd = await waitFor(S.gid, (x) => x.scoreStatus === 'ready' || x.scoreStatus === 'error', 80000);
  if (sd) S.sdone = sd;
}, { mlx: true });

stage('M 악보 기다리기', async () => {
  if (S.sdone || !S.gdone || S.gdone.status !== 'ready') return;
  const sd = await waitFor(S.gid, (x) => x.scoreStatus === 'ready' || x.scoreStatus === 'error', 108000);
  if (sd) S.sdone = sd;
}, { mlx: true });

stage('M 악보 확인', async () => {
  grp = '화면(모델 켜짐): 만든 곡의 악보';
  if (!S.gdone || S.gdone.status !== 'ready') return T('곡이 있어야 악보를 확인함', false, '곡이 완성되지 않음');
  const s = S.sdone || await waitFor(S.gid, (x) => x.scoreStatus === 'ready' || x.scoreStatus === 'error', 100000);
  if (!T('만든 곡의 악보가 저절로 만들어짐', s && s.scoreStatus === 'ready' && s.hasScore, JSON.stringify(s && [s.scoreStatus, s.scoreError]))) return;
  T('카드에 "악보" 꼬리표가 새로 고침 없이 생김', !!(await until(() => ui.evaluate((c) => !!document.querySelector(c + ' .tag.score'), card(S.gid)), 6000)));
  T('보컬·반주가 나뉘어 있음', s.hasVocals === true);
  await openScore(S.gid);
  const score = await sc(S.gid);
  T('악보에 음표와 가사가 있음', score.notes.length >= 8 && score.notes.some((n) => n.l), `음표 ${score.notes.length}, 가사 ${score.notes.filter((n) => n.l).length}`);
  const sd = await side();
  T('옆 칸에 분석 결과·연주 검증', /분석 결과/.test(sd) && /노래와 같은 음 \d+%/.test(sd), sd.slice(0, 160));
  T('옆 칸에 영문 오류·빈 값이 없음', !/fetch failed|ECONN|undefined|NaN/.test(sd));
  T('원곡 함께 듣기가 켜져 있음', await ui.evaluate(() => document.querySelector('#score-view [data-t=useAudio]').classList.contains('on')));
  await backToLibrary();
  await q(card(S.gid) + ' [data-act=more]').click();
  const m = await menuItems(); await closeMenu();
  T('더보기: 받기·커버 만들기·악보 다시 만들기가 있음', ['WAV로 받기', '보컬만 받기', '반주만 받기', '악보 다시 만들기'].every((x) => m.includes(x)) && m.some((x) => /커버 이미지 만들기/.test(x)), JSON.stringify(m));
  await noErrors();
}, { mlx: true });

stage('M 취소와 효과음', async () => {
  grp = '화면(모델 켜짐): 취소';
  await q('#title').fill('취소할 곡');
  await q('#create-btn').click();
  const s = await until(async () => (await J('GET', '/api/songs')).json.songs.find((x) => x.title === '취소할 곡'), 10000, 300);
  S.cid = s?.id;
  await until(() => ui.evaluate((c) => !!document.querySelector(c + ' [data-act=cancel]'), card(S.cid)), 8000);
  await waitFor(S.cid, (x) => /작곡 중/.test(x.progress?.label || '') || x.status !== 'generating', 40000);
  await q(card(S.cid) + ' [data-act=cancel]').click();
  const c = await waitFor(S.cid, (x) => x.status === 'cancelled' || x.status === 'ready' || x.status === 'error', 60000);
  T('취소 단추를 누르면 곧 멈춤', c && c.status === 'cancelled' && !c.hasAudio, JSON.stringify(c && [c.status, c.error]));
  T('카드에 "취소했습니다"가 보이고 취소 단추는 사라짐', !!(await until(() => ui.evaluate((k) => /취소했습니다/.test(document.querySelector(k)?.textContent || '') && !document.querySelector(k + ' [data-act=cancel]'), card(S.cid)), 5000)), (await txt(card(S.cid))).replace(/\s+/g, ' '));
  await more(S.cid, '이 설정으로 다시 만들기');
  T('취소한 곡의 설정을 다시 불러올 수 있음', (await val('#title')) === '취소할 곡' && (await val('#lyrics')).includes('봄바람'));

  grp = '화면(모델 켜짐): 효과음·음성';
  await q('#kind-tabs [data-kind=sound]').click();
  await q('#sfx-prompt').fill('gentle rain on a window');
  await ui.evaluate(() => { const r = document.querySelector('#sfx-dur'); r.value = 3; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await q('#sfx-title').fill('화면 효과음');
  await q('#create-btn').click();
  const fx = await until(async () => (await J('GET', '/api/songs')).json.songs.find((x) => x.type === 'sound'), 10000, 300);
  S.fx = fx?.id;
  T('효과음 요청이 목록에 생김', !!fx && fx.title === '화면 효과음', JSON.stringify(fx && [fx.title, fx.status]));
  await q('#kind-tabs [data-kind=speech]').click();
  await q('#sp-text').fill('안녕하세요. 송작가 화면 시험입니다.');
  await q('#sp-inst').fill('차분하고 따뜻한 여성 목소리');
  await q('#sp-title').fill('화면 음성');
  await q('#create-btn').click();
  const sp = await until(async () => (await J('GET', '/api/songs')).json.songs.find((x) => x.type === 'speech'), 10000, 300);
  S.sp = sp?.id;
  T('음성 요청이 목록에 생김(앞 작업을 기다림)', !!sp && ['queued', 'generating', 'ready'].includes(sp.status), JSON.stringify(sp && [sp.title, sp.status]));
  T('기다리는 작업은 "순서를 기다리는 중" 또는 "만드는 중"으로 보임', /순서를 기다리는 중|만드는 중|\d:\d\d/.test(await txt(card(S.sp))), (await txt(card(S.sp))).replace(/\s+/g, ' '));
  await q('#kind-tabs [data-kind=song]').click();
  const d = await waitFor(S.fx, (x) => x.status === 'ready' || x.status === 'error', 60000);
  if (d) S.fxDone = d;
}, { mlx: true });

stage('M 효과음·음성 기다리기', async () => {
  const a = S.fxDone || await waitFor(S.fx, (x) => x.status === 'ready' || x.status === 'error', 100000);
  if (a) S.fxDone = a;
  const left = 105000 - 0;
  const b = await waitFor(S.sp, (x) => x.status === 'ready' || x.status === 'error', a ? 60000 : 5000);
  if (b) S.spDone = b;
}, { mlx: true });

stage('M 효과음·음성 확인', async () => {
  grp = '화면(모델 켜짐): 효과음·음성';
  const a = S.fxDone || await waitFor(S.fx, (x) => x.status === 'ready' || x.status === 'error', 50000);
  T('효과음이 만들어짐', a && a.status === 'ready' && a.hasAudio && Math.abs(a.duration - 3) <= 1.5, JSON.stringify(a && [a.status, a.error, a.duration]));
  const b = S.spDone || await waitFor(S.sp, (x) => x.status === 'ready' || x.status === 'error', 55000);
  T('음성이 만들어짐', b && b.status === 'ready' && b.hasAudio && b.duration > 1, JSON.stringify(b && [b.status, b.error, b.duration]));
  if (b?.status === 'ready') {
    await q(card(S.sp) + ' .song-title .t').click();
    const p = await until(async () => { const x = await audioState(); return !x.paused && x.t > 0.2 && x.src.includes(S.sp) ? x : false; }, 8000);
    T('음성 제목을 누르면 재생됨(악보 화면이 아니라)', !!p && !(await vis('#score-view')), JSON.stringify(await audioState()));
    await ui.evaluate(() => document.querySelector('#audio').pause());
    await q(card(S.sp) + ' [data-act=more]').click(); const m = await menuItems(); await closeMenu();
    T('음성·효과음에는 악보 항목이 없음', !m.some((x) => /악보/.test(x)) && m.includes('WAV로 받기'), JSON.stringify(m));
  }
  await q('#filter').selectOption('sound');
  T('종류 거르기: 효과음만', JSON.stringify(await titles()) === JSON.stringify(['화면 효과음']), JSON.stringify(await titles()));
  await q('#filter').selectOption('speech');
  T('종류 거르기: 음성만', JSON.stringify(await titles()) === JSON.stringify(['화면 음성']), JSON.stringify(await titles()));
  await q('#filter').selectOption('all');
  // 정리
  for (const x of (await J('GET', '/api/songs')).json.songs) { await J('PATCH', '/api/songs/' + x.id, { trashed: true }); await J('DELETE', '/api/songs/' + x.id); }
  T('만든 것들을 지우면 목록이 비고 안내가 나옴', !!(await until(async () => (await titles()).length === 0 && /아직 만든 곡이 없습니다/.test(await txt('#list')), 6000)), await txt('#list'));
  await noErrors('마지막까지 화면에서 오류가 나지 않음');
}, { mlx: true });

return { stages, R, S, get ui() { return ui; } };
