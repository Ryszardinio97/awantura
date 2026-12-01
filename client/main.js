import { DiscordSDK } from '@discord/embedded-app-sdk';

// ---------- pomocnicze ----------
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => `${Number(n).toLocaleString('pl-PL')} zł`;
const show = (el, on) => el.classList.toggle('hidden', !on);
// Kwota z osobnym "zł" – w stylu TV waluta jest ukryta, jak na telewizyjnej tablicy.
const money = (n) => `<span class="num">${Number(n).toLocaleString('pl-PL')}</span><span class="cur"> zł</span>`;

// ---------- wybór stylu: "nowy" (domyślny) albo "tv" – każdy gracz wybiera dla siebie ----------
function getTheme() {
  try { return localStorage.getItem('theme') === 'tv' ? 'tv' : 'new'; } catch { return 'new'; }
}
function applyTheme(theme) {
  document.body.classList.toggle('theme-tv', theme === 'tv');
  $('theme-toggle').textContent = theme === 'tv' ? '🎨 Styl: TV' : '🎨 Styl: nowy';
  try { localStorage.setItem('theme', theme); } catch { /* ignoruj */ }
}
applyTheme(getTheme());
$('theme-toggle').addEventListener('click', () => applyTheme(getTheme() === 'tv' ? 'new' : 'tv'));

let toastTimer;
function toast(text, kind = 'error') {
  const t = $('toast');
  t.textContent = text;
  t.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3000);
}

// ---------- logowanie ----------
// Discord otwiera aktywność z parametrem frame_id w adresie. Bez niego jesteśmy
// w zwykłej przeglądarce – wtedy włącza się tryb testowy z wpisywaniem nicku.
const inDiscord = new URLSearchParams(location.search).has('frame_id');
let hello = null; // wiadomość logująca, wysyłana po każdym (ponownym) połączeniu

async function loginDiscord() {
  const clientId = import.meta.env.VITE_DISCORD_CLIENT_ID;
  const sdk = new DiscordSDK(clientId);
  await sdk.ready();
  const { code } = await sdk.commands.authorize({
    client_id: clientId,
    response_type: 'code',
    state: '',
    prompt: 'none',
    scope: ['identify'],
  });
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (!res.ok) throw new Error('Nie udało się pobrać tokenu');
  const { access_token } = await res.json();
  await sdk.commands.authenticate({ access_token });
  // instanceId = ta konkretna gra na tym kanale głosowym
  return { type: 'hello', access_token, instanceId: sdk.instanceId };
}

function loginDev() {
  return new Promise((resolve) => {
    show($('loading'), false);
    show($('dev-login'), true);
    const saved = sessionStorageGet('devName');
    if (saved) $('dev-name').value = saved;
    $('dev-name').focus();
    $('dev-login').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('dev-name').value.trim();
      if (!name) return;
      sessionStorageSet('devName', name);
      show($('dev-login'), false);
      show($('loading'), true);
      resolve({ type: 'hello', devName: name, instanceId: 'local' });
    });
  });
}

function sessionStorageGet(k) {
  try { return sessionStorage.getItem(k); } catch { return null; }
}
function sessionStorageSet(k, v) {
  try { sessionStorage.setItem(k, v); } catch { /* ignoruj */ }
}

// ---------- połączenie z serwerem ----------
let ws;
let state = null;
let clockOffset = 0; // różnica między zegarem serwera a naszym
let fatal = false;

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => ws.send(JSON.stringify(hello));
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'state') {
      state = msg.state;
      // kolor do napisów i ramek; tła drużyn (np. czarne pola Mistrzów) ustawia CSS
      state.teamsMeta = state.teamsMeta.map((t) => ({ ...t, bg: t.color, color: t.ink ?? t.color }));
      clockOffset = state.serverNow - Date.now();
      render();
    } else if (msg.type === 'chat') {
      addChatLine(msg.entry, msg.channel);
    } else if (msg.type === 'chat_history') {
      $('chat-log').innerHTML = '';
      $('team-log').innerHTML = '';
      msg.general.forEach((e) => addChatLine(e, 'general', true));
      msg.team.forEach((e) => addChatLine(e, 'team', true));
    } else if (msg.type === 'sfx') {
      playSfx(msg.name);
    } else if (msg.type === 'error') {
      toast(msg.message);
    } else if (msg.type === 'fatal') {
      fatal = true;
      $('loading-text').textContent = msg.message;
      show($('game'), false);
      show($('loading'), true);
    }
  };
  ws.onclose = () => {
    if (fatal) return; // np. złe logowanie – nie ma sensu łączyć w kółko
    toast('Utracono połączenie – łączę ponownie…', 'info');
    setTimeout(connect, 1500);
  };
}

const sendMsg = (obj) => ws?.readyState === 1 && ws.send(JSON.stringify(obj));
const hostAction = (action, extra = {}) => sendMsg({ type: 'host', action, ...extra });

// ---------- rysowanie ----------
const PHASES = {
  lobby: 'Poczekalnia',
  category: 'Losowanie kategorii',
  bidding: 'LICYTACJA',
  question: 'Pytanie',
  result: 'Wynik rundy',
  gameover: 'Koniec gry',
  box: 'Czarna skrzynka',
  duel: '1 na 1',
};

const me = () => state.players.find((p) => p.id === state.you);

function render() {
  show($('loading'), false);
  show($('game'), true);
  const s = state;
  const my = me();

  $('round').textContent =
    s.phase === 'lobby' ? 'Przed grą'
    : `Runda ${s.round}/${s.rounds}${s.withChamps ? ' · 🏆 z Mistrzami' : ''}`;
  $('phase').textContent = PHASES[s.phase];
  $('phase').classList.toggle('live', s.phase === 'bidding');

  // Pula: w trakcie licytacji pokazujemy też to, co już zalicytowano.
  $('game').classList.toggle('is-host', s.isHost);

  const qVisible = s.question && (s.questionShown || s.phase === 'result') && s.question.text;
  const special = specialCard(s, my); // czarna skrzynka / 1 na 1
  show($('question'), !!qVisible || !!special);
  // Tło pytania w kolorze drużyny, która odpowiada (w pojedynku – neutralne).
  if (s.winnerTeam && !s.special) $('question').dataset.team = s.winnerTeam;
  else delete $('question').dataset.team;
  $('question').classList.toggle('special-card', !!special);
  if (special) {
    setQuestionHTML(special);
  } else if (qVisible) {
    // W trybie ABCD odpowiedź widać po kolorach przycisków, więc osobny napis jest zbędny.
    const showAnswerLine = s.question.answer && s.phase === 'result' && !s.options;
    setQuestionHTML(
      `<div class="q-cat">${esc(s.category)}</div>` +
      `<div>${esc(s.question.text)}</div>` +
      (showAnswerLine ? `<div class="answer">Odpowiedź: <b>${esc(s.question.answer)}</b></div>` : '') +
      optionsHtml(s, my));
  }

  // Tryb gry i oficjalna odpowiedź drużyny (tryb tekstowy)
  $('mode-pill').textContent = s.mode === 'text' ? '⌨️ Tekstowy' : '🎙️ Głosowy';
  const off = s.officialAnswer && ['question', 'result'].includes(s.phase);
  show($('official'), !!off);
  if (off) {
    const m = s.teamsMeta.find((t) => t.id === s.winnerTeam);
    $('official').style.setProperty('--c', m.color);
    $('official').innerHTML = `<span class="muted">Odpowiedź drużyny ${esc(m.name)}:</span> <b>${esc(s.officialAnswer.text)}</b>`;
  }

  maybeSpin(s);
  maybeRoundIntro(s);
  autoSwitchTab(my);
  prevPhase = s.phase;
  prevShown = s.questionShown;
  renderBoard(my);
  renderChatInput(my);
  renderQuickBid(my);
  renderJoin(my);
  show($('auto-pill'), s.autoActive && !['lobby', 'gameover'].includes(s.phase));
  renderLobby(my);
  renderHostPanel();
  tick();
}

// Tablica: górny rząd = licytacja, dolny = stan konta. Bez nazw – drużyny rozpoznaje się po kolorze.
function renderBoard(my) {
  const s = state;
  const showBids = s.phase !== 'lobby';
  const metas = s.boardTeams.map((id) => s.teamsMeta.find((t) => t.id === id));
  // liczba kolumn = drużyny w etapie + pula
  document.querySelector('.board').style.gridTemplateColumns = `repeat(${metas.length}, minmax(0, 1fr)) minmax(0, 1.15fr)`;
  document.querySelector('.board-head').style.gridColumn = `1 / ${metas.length + 1}`;
  document.querySelector('.board-head').textContent = 'LICYTACJA';
  $('bids').innerHTML = metas
    .map((m) => {
      const t = s.teams[m.id];
      const leading = s.bidding?.highestTeam === m.id && ['bidding', 'question'].includes(s.phase);
      return `<div class="tile team-${m.id} ${leading ? 'leading' : ''} ${t.out ? 'out' : ''}" style="--c:${m.color}">
        <div class="tile-value">${money(showBids ? t.bid : 0)}</div></div>`;
    })
    .join('') + '<div class="board-spacer"></div>';
  // Dymek z awatarami (jeśli był otwarty) przenosimy do nowo narysowanego pola.
  const openPopup = document.querySelector('.avatars-popup');
  $('money').innerHTML = metas
    .map((m) => {
      const t = s.teams[m.id];
      const winner = s.winnerTeam === m.id && ['result', 'gameover'].includes(s.phase);
      const mine = my?.team === m.id;
      return `<div class="tile money team-${m.id} ${winner ? 'winner' : ''} ${t.out ? 'out' : ''} ${mine ? 'mine' : ''}" data-team="${m.id}" style="--c:${m.color}" title="Kliknij, aby zobaczyć graczy">
        <div class="tile-label">STAN KONTA</div>
        <div class="tile-value">${money(t.money)}</div></div>`;
    })
    .join('');
  // Pula – czwarte pole, obok stanów kont. W trakcie licytacji doliczamy to, co już zalicytowano.
  const bidsSum = s.bidsInPool ? 0 : Object.values(s.teams).reduce((a, t) => a + t.bid, 0);
  $('money').insertAdjacentHTML('beforeend',
    `<div class="tile pool-tile"><div class="tile-label">PULA</div><div class="tile-value">${money(s.pool + bidsSum)}</div></div>`);
  if (openPopup) $('money').querySelector(`[data-team="${openPopup.dataset.team}"]`)?.append(openPopup);
}

// ---------- awatary drużyny (po kliknięciu w stan konta, na 3 s) ----------
let popupTimer;
function avatarHtml(p, color) {
  const initials = esc(p.name.trim().slice(0, 2).toUpperCase());
  const fallback = `<span class="initials" style="background:${color}">${initials}</span>`;
  // Gracze z Discorda mają prawdziwy awatar; gdy się nie wczyta, zostają inicjały.
  const crown = state.leaders?.[p.team] === p.id ? '<span class="crown">👑</span>' : '';
  return `<div class="avatar" title="${esc(p.name)}${crown ? ' (lider)' : ''}">${crown}${fallback}${
    p.discord ? `<img src="/api/avatar/${esc(p.id)}" alt="" onerror="this.remove()" />` : ''
  }</div>`;
}

function showAvatars(teamId) {
  document.querySelector('.avatars-popup')?.remove();
  clearTimeout(popupTimer);
  const meta = state.teamsMeta.find((t) => t.id === teamId);
  const players = state.players.filter((p) => p.team === teamId);
  // Kwadrat podzielony na 4 części: do 4 awatarów, przy większej drużynie ostatnie pole to "+N".
  const shown = players.length > 4 ? players.slice(0, 3) : players;
  let cells = shown.map((p) => avatarHtml(p, meta.color));
  if (players.length > 4) cells.push(`<div class="avatar more">+${players.length - 3}</div>`);
  while (cells.length < 4) cells.push('<div class="avatar empty"></div>');

  const popup = document.createElement('div');
  popup.className = 'avatars-popup';
  popup.dataset.team = teamId;
  popup.style.setProperty('--c', meta.color);
  popup.innerHTML = cells.join('');
  $('money').querySelector(`[data-team="${teamId}"]`).append(popup);
  popupTimer = setTimeout(() => popup.remove(), 3000);
}

// ---------- zakładki czatu: Ogólny / Moja drużyna ----------
let activeTab = 'general';
let prevPhase = null;
let prevShown = false;
const unread = { general: 0, team: 0 };

function setTab(tab) {
  activeTab = tab;
  unread[tab] = 0;
  for (const b of document.querySelectorAll('#chat-tabs .tab')) b.classList.toggle('active', b.dataset.tab === tab);
  show($('chat-log'), tab === 'general');
  show($('team-log'), tab === 'team');
  const log = tab === 'team' ? $('team-log') : $('chat-log');
  log.dataset.pinned = '1';
  log.scrollTop = log.scrollHeight;
  renderBadges();
  if (state) renderChatInput(me());
  $('chat-input').focus();
}

function renderBadges() {
  for (const k of ['general', 'team']) {
    const b = document.querySelector(`[data-badge="${k}"]`);
    b.textContent = unread[k] > 9 ? '9+' : unread[k];
    show(b, unread[k] > 0 && activeTab !== k);
  }
}

// Same przełączamy w ważnych momentach: licytacja -> Ogólny,
// tryb tekstowy i pytanie dla mojej drużyny -> Moja drużyna (żeby się naradzić).
function autoSwitchTab(my) {
  const s = state;
  const hasTeamTab = !!my?.team && !s.isHost;
  show($('team-tab'), hasTeamTab);
  $('chat-tabs').classList.toggle('single', !hasTeamTab);
  if (!hasTeamTab && activeTab === 'team') return setTab('general');
  if (s.phase === 'bidding' && prevPhase !== 'bidding' && activeTab !== 'general') return setTab('general');
  if (hasTeamTab && s.mode === 'text' && s.phase === 'question' && s.questionShown && !prevShown
      && s.winnerTeam === my.team && activeTab !== 'team') setTab('team');
}

function renderChatInput(my) {
  const s = state;
  const canBid = s.phase === 'bidding' && my?.team && !s.isHost && !s.teams[my.team].out;
  const duelist = s.phase === 'duel' && s.questionShown && s.duel?.players?.[my?.team]?.id === s.you && !s.duel.locked.includes(my.team);
  const canAnswer = duelist || ((s.mode === 'text' || s.answerMode === 'abcd') && s.phase === 'question' && s.questionShown && my?.team === s.winnerTeam && !s.officialAnswer);
  const answerHint = s.answerMode === 'abcd' ? 'Kliknij odpowiedź albo wpisz np. !B' : 'Odpowiedź wpisz z ! (np. !Wisła)';
  const input = $('chat-input');
  const sitOut = my?.team && !s.isHost && s.teams[my.team].out && ['bidding', 'question', 'duel', 'box'].includes(s.phase);
  if (sitOut) {
    input.placeholder = 'Twoja drużyna gra od następnej rundy – na razie możesz pisać na czacie…';
    input.inputMode = 'text';
  } else if (activeTab === 'team') {
    input.placeholder = canAnswer ? `Naradźcie się… ${answerHint}` : 'Wiadomość do drużyny (widzi tylko wasza drużyna)…';
    input.inputMode = 'text';
  } else {
    input.placeholder = canBid ? 'Wpisz kwotę, aby licytować…' : canAnswer ? answerHint : 'Napisz wiadomość…';
    input.inputMode = canBid ? 'numeric' : 'text';
  }
  const color = my?.team ? s.teamsMeta.find((t) => t.id === my.team).color : 'var(--line)';
  document.querySelector('.chat').style.setProperty('--mine', color);
}

function addChatLine(e, channel = 'general', history = false) {
  const log = channel === 'team' ? $('team-log') : $('chat-log');
  if (!history && channel !== activeTab) {
    unread[channel]++;
    renderBadges();
  }
  const nearBottom = log.dataset.pinned !== '0';
  const div = document.createElement('div');
  div.className = 'msg';
  const lead = e.uid && state?.leaders?.[e.team] === e.uid ? '👑' : '';
  const name = (cls = '') => `<b class="${cls}" style="color:${e.color || 'var(--gold)'}">${lead}${esc(e.name)}${e.host ? ' ★' : ''}:</b>`;
  if (e.sys) {
    div.classList.add('sys');
    div.textContent = e.text;
  } else if (e.bid) {
    div.classList.add('bid');
    div.innerHTML = `${name()} <span class="amount">${e.vabank ? 'VA BANQUE ' : ''}${fmt(e.amount)}</span>`;
  } else if (e.answer) {
    div.classList.add('official-msg');
    div.innerHTML = `${name()} <span class="amount">ODPOWIEDŹ: ${esc(e.text)}</span>`;
  } else {
    div.innerHTML = `${name()} ${esc(e.text)}`;
  }
  log.append(div);
  while (log.children.length > 100) log.firstChild.remove();
  if (nearBottom) log.scrollTop = log.scrollHeight;
}

function renderLobby(my) {
  const s = state;
  // Drużynę wybiera się przed grą albo gdy ktoś jeszcze nie ma drużyny (i nie trwa runda).
  const chooseTeam = !s.isHost && !!my?.team && ['lobby', 'gameover'].includes(s.phase);
  const claim = !s.isHost && (!s.hostName || !s.hostOnline);

  $('team-buttons').innerHTML = chooseTeam
    ? s.teamsMeta
        .map((t) => `<button class="btn team-btn ${my?.team === t.id ? 'active' : ''}" data-team="${t.id}" style="--c:${t.color}">${esc(t.name)}</button>`)
        .join('')
    : '';
  show($('claim-host'), claim);
  const autoStart = s.autoActive && !s.isHost && ['lobby', 'gameover'].includes(s.phase);
  show($('auto-start'), autoStart);
  const mine = my?.team ? s.teamsMeta.find((t) => t.id === my.team) : null;
  const champsInfo = (s.championsNames?.length || mine) && ['lobby', 'gameover'].includes(s.phase);
  $('champs-info').innerHTML = !champsInfo ? '' :
    (mine ? `Twoja drużyna: <b style="color:${mine.color}">${esc(mine.name)}</b>` : '') +
    (mine && s.championsNames?.length ? ' · ' : '') +
    (s.championsNames?.length ? `🏆 Mistrzowie z poprzedniej gry: <b>${s.championsNames.map(esc).join(', ')}</b>` : '');
  show($('champs-info'), !!champsInfo);
  show($('lobby'), chooseTeam || claim || !!champsInfo || autoStart);
}

const ENABLED = {
  draw_category: (s) => s.phase === 'category' && !spinActive(s),
  start_bidding: (s) => s.phase === 'category' && !!s.category && !spinActive(s),
  end_bidding: (s) => s.phase === 'bidding',
  show_question: (s) =>
    (s.phase === 'question' && !s.questionShown) ||
    (s.phase === 'duel' && !s.questionShown && Object.keys(s.duel?.players ?? {}).length >= s.boardTeams.length),
  good: (s) => (s.phase === 'question' && s.questionShown) || (s.phase === 'duel' && !!s.duel?.pending),
  bad: (s) => (s.phase === 'question' && s.questionShown) || (s.phase === 'duel' && !!s.duel?.pending),
  open_box: (s) => s.phase === 'box',
  duel_reset: (s) => s.phase === 'duel' && !s.questionShown,
  clear_champions: (s) => ['lobby', 'gameover'].includes(s.phase),
  next_round: (s) => s.phase === 'result',
  start_game: () => true,
  end_game: (s) => !['lobby', 'gameover'].includes(s.phase),
  release_host: () => true,
  voice_split: (s) => s.mode === 'voice' && s.voiceReady && !s.voiceBusy,
  voice_join: (s) => s.mode === 'voice' && s.voiceReady && !s.voiceBusy,
};

function renderHostPanel() {
  const s = state;
  show($('host-panel'), s.isHost);
  if (!s.isHost) return;
  const soundWait = soundLeft() > 0;
  for (const btn of $('host-panel').querySelectorAll('[data-action]')) {
    btn.disabled = !ENABLED[btn.dataset.action](s) || (soundWait && SOUND_GATED.includes(btn.dataset.action));
    // Nowa gra w lobby/po grze nie potrzebuje potwierdzenia
    if (btn.dataset.action === 'start_game' && !btn.dataset.armed) btn.textContent = ['lobby', 'gameover'].includes(s.phase) ? '🚀 Start gry' : '🔄 Nowa gra';
  }
  for (const b of document.querySelectorAll('.mode-btn')) {
    b.classList.toggle('active', b.dataset.mode === s.mode);
    b.disabled = ['bidding', 'question'].includes(s.phase);
  }
  show($('voice-row'), s.mode === 'voice');
  show($('voice-warn'), s.mode === 'voice' && !s.voiceReady);
  const off = s.mode === 'text' && s.phase === 'question' && s.questionShown;
  show($('host-official'), off);
  if (off) {
    $('host-official').innerHTML = s.officialAnswer
      ? `Odpowiedź drużyny: <b>${esc(s.officialAnswer.text)}</b> <span class="muted">(${esc(s.officialAnswer.by)})</span>`
      : '<span class="muted">Czekam na odpowiedź drużyny (wpisaną z !)…</span>';
  }

  const q = s.question;
  const letter = s.options && s.correctIndex != null ? `${LETTERS[s.correctIndex]}) ` : '';
  $('host-answer').innerHTML = q
    ? `<div class="muted">Kategoria: ${esc(s.category)} · pytanie widzisz tylko ty, dopóki go nie pokażesz:</div><div>${esc(q.text)}</div><div>Odpowiedź: <b>${letter}${esc(q.answer)}</b></div>`
    : '<div class="muted">Brak wylosowanego pytania.</div>';
  for (const b of document.querySelectorAll('.amode-btn')) {
    b.classList.toggle('active', b.dataset.amode === s.answerMode);
    b.disabled = ['bidding', 'question'].includes(s.phase);
  }
  const sb = document.querySelector('[data-action="start_bidding"]');
  sb.textContent = s.special === 'duel' ? '⚔️ Start 1 na 1' : s.special === 'box' ? '⬛ Licytuj skrzynkę' : '▶️ Start licytacji';
  show(document.querySelector('[data-action="open_box"]'), s.phase === 'box');
  show(document.querySelector('[data-action="duel_reset"]'), s.phase === 'duel' && !s.questionShown);
  if (s.phase === 'duel' && s.duel?.pending) {
    show($('host-official'), true);
    $('host-official').innerHTML = `Odpowiedź w pojedynku: <b>${esc(s.duel.pending.text)}</b> <span class="muted">(${esc(s.duel.pending.by)})</span> – oceń Dobrze/Źle`;
  }
  renderAssign(s);
  renderHostHint(s);
  $('auto-toggle').checked = !!s.auto;

  const sel = $('adjust-target');
  if (!sel.options.length) {
    sel.innerHTML =
      s.teamsMeta.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('') + '<option value="pool">Pula</option>';
  }
  $('host-info').textContent =
    (soundWait ? `🔊 Czekam na koniec dźwięku… ${Math.ceil(soundLeft() / 1000)} s · ` : '') + `Pozostało pytań: ${s.questionsLeft}`;
}

// Odliczanie – liczone lokalnie z czasu końca podanego przez serwer.
function tick() {
  if (!state) return;
  const now = Date.now() + clockOffset;
  let end = null;
  if (state.phase === 'bidding') end = state.bidding?.endsAt;
  else if (['question', 'duel'].includes(state.phase) && state.questionShown) end = state.answerEndsAt;
  const el = $('timer');
  if (!end) {
    el.textContent = '';
    el.className = 'timer';
    return;
  }
  const sec = Math.max(0, Math.ceil((end - now) / 1000));
  el.textContent = sec > 0 ? `⏱ ${sec}s` : 'Czas!';
  el.className = `timer ${sec <= 3 ? 'urgent' : ''}`;
}
setInterval(tick, 200);

// Przyciski następnego kroku czekają na koniec dźwięku (np. LICYTACJAEND, GOOD, FAIL).
const SOUND_GATED = ['draw_category', 'start_bidding', 'show_question', 'next_round', 'open_box'];
const soundLeft = () => (state ? Math.max(0, state.soundUntil - (Date.now() + clockOffset)) : 0);
let lastSoundSec = -1;
setInterval(() => {
  if (!state?.isHost) return;
  const sec = Math.ceil(soundLeft() / 1000);
  if (sec !== lastSoundSec) {
    lastSoundSec = sec;
    renderHostPanel(); // odświeża blokadę przycisków i odliczanie
  }
}, 250);

// ---------- obsługa kliknięć ----------
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('chat-input').value.trim();
  if (!text) return;
  sendMsg({ type: 'chat', text, channel: activeTab });
  $('chat-input').value = '';
});

$('chat-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('.tab');
  if (b) setTab(b.dataset.tab);
});

for (const sw of document.querySelectorAll('.mode-switch')) {
  sw.addEventListener('click', (e) => {
    const b = e.target.closest('.mode-btn');
    if (b && !b.disabled) hostAction('set_mode', { mode: b.dataset.mode });
    const a = e.target.closest('.amode-btn');
    if (a && !a.disabled) hostAction('set_answer_mode', { answerMode: a.dataset.amode });
  });
}

// Kliknięcie odpowiedzi A–D i podpowiedź (drużyna, która odpowiada)
$('question').addEventListener('click', (e) => {
  const opt = e.target.closest('.opt[data-i]');
  if (opt && !opt.disabled) sendMsg({ type: 'pick', index: Number(opt.dataset.i) });
  const hint = e.target.closest('#hint-btn');
  if (hint && !hint.disabled) sendMsg({ type: 'hint_request' });
  const cand = e.target.closest('.duel-cand');
  if (cand) sendMsg({ type: 'duel_pick', userId: cand.dataset.uid });
  // targowanie o podpowiedź
  if (e.target.closest('#hint-btn')) return;
  if (e.target.closest('#hint-accept')) sendMsg({ type: 'hint_accept' });
  if (e.target.closest('#hint-cancel')) sendMsg({ type: 'hint_cancel' });
  if (e.target.closest('#hint-offer-btn')) {
    const v = $('hint-offer').value.replace(/\D/g, '');
    if (v) sendMsg({ type: 'hint_counter', price: v });
  }
});

$('money').addEventListener('click', (e) => {
  const tile = e.target.closest('.tile.money');
  if (tile && state) showAvatars(tile.dataset.team);
});

$('team-buttons').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-team]');
  if (btn) sendMsg({ type: 'join_team', team: btn.dataset.team });
});

$('claim-host').addEventListener('click', () => sendMsg({ type: 'claim_host' }));

// Przyciski z data-confirm trzeba kliknąć dwa razy (w Discordzie nie ma okienek confirm()).
$('host-panel').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn || btn.disabled) return;
  const needsConfirm = btn.dataset.confirm && !(btn.dataset.action === 'start_game' && ['lobby', 'gameover'].includes(state.phase));
  if (needsConfirm && !btn.dataset.armed) {
    btn.dataset.armed = '1';
    btn.dataset.label = btn.textContent;
    btn.textContent = 'Na pewno? Kliknij ponownie';
    setTimeout(() => {
      delete btn.dataset.armed;
      if (btn.dataset.label) btn.textContent = btn.dataset.label;
    }, 3000);
    return;
  }
  delete btn.dataset.armed;
  if (btn.dataset.label) {
    btn.textContent = btn.dataset.label;
    delete btn.dataset.label;
  }
  hostAction(btn.dataset.action);
});

$('adjust-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const delta = $('adjust-delta').value.replace(/\s/g, '');
  hostAction('adjust', { target: $('adjust-target').value, delta });
  $('adjust-delta').value = '';
});

// ---------- start ----------
(async () => {
  try {
    hello = inDiscord ? await loginDiscord() : await loginDev();
    connect();
  } catch (err) {
    console.error(err);
    $('loading-text').textContent = 'Błąd logowania: ' + err.message;
  }
})();

// Czat trzyma się najnowszych wiadomości, dopóki gracz sam nie przewinie w górę
// (kółkiem, palcem albo paskiem). Zmiany układu ekranu tego nie psują.
for (const log of document.querySelectorAll('.chat-log')) {
  log.dataset.pinned = '1';
  let userAt = 0;
  const mark = () => (userAt = Date.now());
  for (const ev of ['wheel', 'touchmove', 'pointerdown', 'keydown']) log.addEventListener(ev, mark, { passive: true });
  log.addEventListener('scroll', () => {
    if (Date.now() - userAt > 1000) return; // przewinięcie przez program, nie przez gracza
    log.dataset.pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 40 ? '1' : '0';
  });
  new ResizeObserver(() => {
    if (log.dataset.pinned === '1') log.scrollTop = log.scrollHeight;
  }).observe(log);
}


// =====================================================================
// DŹWIĘKI – pliki w client/public/sounds/. Serwer mówi, kiedy grać,
// więc wszyscy słyszą je w tym samym momencie.
// =====================================================================
const SOUND_FILES = {
  losowanie: 'LOSOWANIE.mp3',
  licytacjaend: 'LICYTACJAEND.mp3',
  good1: 'GOOD1.mp3',
  good2: 'GOOD2.mp3',
  time: 'TIME.mp3',
  fail: 'FAIL.mp3',
};
const sounds = {};
for (const [name, file] of Object.entries(SOUND_FILES)) {
  const a = new Audio(`/sounds/${file}`);
  a.preload = 'auto';
  a.volume = 0.8;
  sounds[name] = a;
}

function getMuted() {
  try { return localStorage.getItem('muted') === '1'; } catch { return false; }
}
function applyMuted(m) {
  $('sound-toggle').textContent = m ? '🔇' : '🔊';
  try { localStorage.setItem('muted', m ? '1' : '0'); } catch { /* ignoruj */ }
  if (m) stopAllSfx();
}
applyMuted(getMuted());
$('sound-toggle').addEventListener('click', () => applyMuted(!getMuted()));

function stopAllSfx() {
  for (const a of Object.values(sounds)) {
    a.pause();
    a.currentTime = 0;
  }
}

let soundHintShown = false;
// offset = od której sekundy zacząć (gdy ktoś dołączy w trakcie kręcenia kołem)
function playSfx(name, offset = 0) {
  const a = sounds[name];
  if (!a || getMuted()) return;
  stopAllSfx(); // nowy dźwięk ucisza poprzedni (np. dobra odpowiedź przerywa TIME)
  try { a.currentTime = offset; } catch { /* ignoruj */ }
  a.play().catch(() => {
    // Przeglądarka blokuje dźwięk, dopóki ktoś nie kliknie w okno gry.
    if (!soundHintShown) {
      soundHintShown = true;
      toast('Kliknij gdziekolwiek w grze, żeby włączyć dźwięki 🔊', 'info');
    }
  });
}

// Pierwsze kliknięcie w grze "odblokowuje" dźwięk w przeglądarce.
function unlockAudio() {
  for (const a of Object.values(sounds)) {
    const v = a.volume;
    a.volume = 0;
    a.play().then(() => { a.pause(); a.currentTime = 0; a.volume = v; }).catch(() => { a.volume = v; });
  }
  window.removeEventListener('pointerdown', unlockAudio);
  window.removeEventListener('keydown', unlockAudio);
}
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);

// =====================================================================
// KOŁO LOSOWANIA KATEGORII
// =====================================================================
const WHEEL_COLORS = ['#3b82f6', '#22c55e', '#eab308', '#ef4444', '#a855f7', '#f97316', '#06b6d4', '#ec4899'];
let lastSpinId = null;
let wheelTimer = null;

const spinActive = (s) => !!s.spin && s.spin.endsAt > Date.now() + clockOffset;

function polar(r, deg) {
  const a = ((deg - 90) * Math.PI) / 180; // 0° = góra, zgodnie z ruchem wskazówek
  return [r * Math.cos(a), r * Math.sin(a)];
}

function drawWheel(cats) {
  const n = cats.length;
  const seg = 360 / n;
  const many = n > 12; // pełne koło z wszystkimi kategoriami
  let svg = '';
  cats.forEach((cat, i) => {
    const [x1, y1] = polar(100, i * seg);
    const [x2, y2] = polar(100, (i + 1) * seg);
    const mid = (i + 0.5) * seg;
    const box = cat === 'Czarna skrzynka';
    const duel = cat === '1 na 1';
    const fill = box ? '#111' : duel ? '#7f1d1d' : WHEEL_COLORS[i % WHEEL_COLORS.length];
    svg += `<path d="M0 0 L${x1} ${y1} A100 100 0 0 1 ${x2} ${y2} Z" fill="${fill}" stroke="${box ? '#ffc83d' : '#0b1026'}" stroke-width="${many ? 0.7 : 1.5}"/>`;
    const label = box ? '⬛ SKRZYNKA' : duel ? '⚔️ 1 NA 1' : cat;
    if (many) {
      // napis wzdłuż promienia: od brzegu koła w stronę środka
      const fit = label.length > 17 ? ' textLength="70" lengthAdjust="spacingAndGlyphs"' : '';
      svg += `<text transform="rotate(${mid}) translate(0 -95) rotate(90)" text-anchor="start" dominant-baseline="middle"${fit}
        font-size="6.3" font-weight="800" fill="#fff" stroke="#0b1026" stroke-width="0.45" paint-order="stroke">${esc(label)}</text>`;
    } else {
      const short = label.length > 14 ? label.slice(0, 13) + '…' : label;
      svg += `<text transform="rotate(${mid}) translate(0 -58) rotate(90)" text-anchor="middle" dominant-baseline="middle"
        font-size="${n > 6 ? 9 : 10.5}" font-weight="800" fill="#fff" stroke="#0b1026" stroke-width="0.6" paint-order="stroke">${esc(short)}</text>`;
    }
  });
  svg += '<circle r="101" fill="none" stroke="#ffc83d" stroke-width="3"/>';
  $('wheel').innerHTML = svg;
}

function maybeSpin(s) {
  if (!s.spin || s.phase !== 'category' || s.spin.id === lastSpinId) return;
  lastSpinId = s.spin.id;
  const now = Date.now() + clockOffset;
  const remaining = (s.spin.endsAt - now) / 1000;
  if (remaining < 0.4) return; // koło już stanęło, zanim dołączyliśmy
  const total = s.config.spinSec;
  spinWheel(s.spin, remaining, Math.max(0, total - remaining));
}

function spinWheel(spin, duration, elapsed) {
  const wheel = $('wheel');
  const n = spin.cats.length;
  const seg = 360 / n;
  drawWheel(spin.cats);
  $('wheel-result').textContent = '';
  $('wheel-result').classList.remove('show');
  show($('wheel-overlay'), true);
  show($('round-intro'), false);

  // Kąt końcowy: środek wylosowanego pola dokładnie pod wskaźnikiem (na górze) + kilka pełnych obrotów.
  const jitter = (Math.random() - 0.5) * seg * 0.5;
  const target = 360 * Math.max(3, Math.round(duration * 0.8)) - (spin.index + 0.5) * seg + jitter;
  wheel.style.transition = 'none';
  wheel.style.transform = 'rotate(0deg)';
  void wheel.getBoundingClientRect(); // wymuszenie przerysowania przed animacją
  wheel.style.transition = `transform ${duration}s cubic-bezier(0.15, 0.55, 0.1, 1)`;
  wheel.style.transform = `rotate(${target}deg)`;

  playSfx('losowanie', elapsed);

  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    $('wheel-result').textContent = spin.cats[spin.index];
    $('wheel-result').classList.add('show');
    wheelTimer = setTimeout(() => show($('wheel-overlay'), false), 2500);
  }, duration * 1000);
}

// Kliknięcie w tło zamyka koło (np. gdy ktoś chce wrócić do czatu).
$('wheel-overlay').addEventListener('click', (e) => {
  if (e.target === $('wheel-overlay')) show($('wheel-overlay'), false);
});


// =====================================================================
// ODPOWIEDZI ABCD
// =====================================================================
const LETTERS = ['A', 'B', 'C', 'D'];

function optionsHtml(s, my) {
  if (!s.options) return '';
  const duelist = s.phase === 'duel' && s.questionShown && s.duel?.players?.[my?.team]?.id === s.you;
  const answering = duelist || (s.phase === 'question' && s.questionShown && my?.team === s.winnerTeam && !s.isHost);
  const canPick = duelist ? !s.duel.locked.includes(my.team) : answering && !s.officialAnswer;
  const chosen = s.officialAnswer?.index;
  const btns = s.options
    .map((o, i) => {
      const removed = s.removed.includes(i);
      const cls = ['opt'];
      if (removed) cls.push('removed');
      if (chosen === i) cls.push('chosen');
      if (s.correctIndex === i && s.phase === 'result') cls.push('correct');
      else if (s.correctIndex === i && s.isHost) cls.push('host-correct');
      if (s.phase === 'result' && chosen === i && s.correctIndex !== i) cls.push('wrong');
      const disabled = !canPick || removed;
      return `<button type="button" class="${cls.join(' ')}" data-i="${i}" ${disabled ? 'disabled' : ''}>
        <span class="opt-letter">${LETTERS[i]}</span><span class="opt-text">${esc(o)}</span></button>`;
    })
    .join('');
  let hint = '';
  if (s.hint && s.phase === 'question') hint = hintPanel(s, my, answering && !duelist);
  else if (answering && !duelist && !s.hintUsed && !s.officialAnswer) {
    hint = `<button type="button" id="hint-btn" class="hint-btn">💡 Podpowiedź 50/50 – zapytaj o cenę</button>`;
  }
  return `<div class="options">${btns}</div>${hint}`;
}


// =====================================================================
// FINAŁ: karty czarnej skrzynki i pojedynku 1 na 1
// =====================================================================
const teamMetaOf = (id) => state.teamsMeta.find((t) => t.id === id);

function specialCard(s, my) {
  if (s.phase === 'gameover' && s.winnerTeam) {
    const w = teamMetaOf(s.winnerTeam);
    const champs = s.championsNames?.length ? `<div class="box-who">🏆 Mistrzowie: <b>${s.championsNames.map(esc).join(', ')}</b></div>` : '';
    return `<div class="box-card opened winner-card" style="--c:${w.color}">
      <div class="q-cat">KONIEC GRY</div>
      <div class="box-icon">🏆</div>
      <div class="box-prize" style="color:${w.color}">${esc(w.name)}</div>
      <div class="box-who">Stan konta: <b>${fmt(s.teams[s.winnerTeam].money)}</b></div>${champs}
      ${s.restartAt ? `<div class="restart-info">Nowa gra za <b id="restart-left"></b></div>` : ''}
    </div>`;
  }
  if (!s.special) return '';
  if (s.special === 'box') {
    if (!['box', 'result'].includes(s.phase) || (s.phase === 'result' && s.result !== 'box' && !s.boxPrize)) return '';
    const w = s.winnerTeam ? teamMetaOf(s.winnerTeam) : null;
    const opened = !!s.boxPrize;
    return `<div class="box-card ${opened ? 'opened' : ''}">
      <div class="q-cat">CZARNA SKRZYNKA</div>
      <div class="box-icon">${opened ? '📭' : '⬛'}</div>
      ${w ? `<div class="box-who">Wylicytowali: <b style="color:${w.color}">${esc(w.name)}</b></div>` : ''}
      <div class="box-prize">${opened ? esc(s.boxPrize) : 'Prowadzący zaraz otworzy skrzynkę…'}</div>
    </div>`;
  }
  if (s.special === 'duel' && s.phase === 'duel' && !s.questionShown) {
    const cols = s.boardTeams
      .map((id) => {
        const m = teamMetaOf(id);
        const pl = s.duel?.players?.[id];
        const leaderId = s.leaders[id];
        const leader = s.players.find((p) => p.id === leaderId);
        // wybiera lider; gdy lider jest offline – każdy z drużyny
        const canPick = !pl && my?.team === id && !s.isHost && (leaderId === s.you || !leader?.online);
        const members = s.players.filter((p) => p.team === id);
        let body;
        if (pl) body = `<div class="duel-name">${esc(pl.name)}</div>`;
        else if (canPick)
          body = `<div class="muted">👑 Wybierz, kto gra:</div><div class="duel-pick">${members
            .map((p) => `<button type="button" class="btn duel-cand" data-uid="${esc(p.id)}">${esc(p.name)}${p.id === s.you ? ' (ty)' : ''}</button>`)
            .join('')}</div>`;
        else body = `<div class="muted">👑 ${esc(leader?.name ?? 'Lider')} wybiera…</div>`;
        return `<div class="duel-side" style="--c:${m.color}"><div class="duel-team">${esc(m.name)}</div>${body}</div>`;
      })
      .join('<div class="duel-vs">VS</div>');
    return `<div class="q-cat">⚔️ 1 NA 1 · pula ${fmt(s.pool)}</div>
      <div class="duel-title">Liderzy 👑 wybierają, kto staje do pojedynku</div>
      <div class="duel-row">${cols}</div>`;
  }
  if (s.special === 'duel' && s.question?.text && (s.questionShown || s.phase === 'result')) {
    // pytanie pojedynku: kto gra i kto już odpadł
    const who = s.boardTeams
      .map((id) => {
        const m = teamMetaOf(id);
        const pl = s.duel?.players?.[id];
        const out = s.duel?.locked?.includes(id);
        return `<span class="duel-chip ${out ? 'out' : ''}" style="--c:${m.color}">${esc(pl?.name ?? m.name)}${out ? ' ✗' : ''}</span>`;
      })
      .join(' <b>vs</b> ');
    const pending = s.duel?.pending ? `<div class="answer">Odpowiedź: <b>${esc(s.duel.pending.text)}</b> (${esc(s.duel.pending.by)})</div>` : '';
    const answerLine = s.phase === 'result' && !s.options && s.question.answer ? `<div class="answer">Odpowiedź: <b>${esc(s.question.answer)}</b></div>` : '';
    return `<div class="q-cat">${esc(s.category)}</div>
      <div class="duel-who">${who}</div>
      <div>${esc(s.question.text)}</div>${pending}${answerLine}${optionsHtml(s, my)}`;
  }
  return '';
}

// Panel prowadzącego: kto w jakiej drużynie (np. ustalenie Mistrzów na starcie gry).
function renderAssign(s) {
  const box = $('assign-list');
  if (box.contains(document.activeElement)) return; // nie przerywamy wybierania
  const players = s.players.filter((p) => p.id !== s.you);
  if (!players.length) {
    box.innerHTML = '<div class="muted">Brak graczy.</div>';
    return;
  }
  const opts = [['', '— bez drużyny —'], ...s.teamsMeta.map((t) => [t.id, t.name])];
  box.innerHTML = players
    .map(
      (p) => `<label class="assign-row"><span class="${p.online ? '' : 'muted'}">${s.leaders[p.team] === p.id ? '👑' : ''}${esc(p.name)}</span>
      ${p.team && s.leaders[p.team] !== p.id ? `<button type="button" class="btn ghost mini lead-btn" data-uid="${esc(p.id)}" title="Zrób liderem">👑</button>` : ''}
      <select data-user="${esc(p.id)}">${opts
        .map(([v, n]) => `<option value="${v}" ${(p.team ?? '') === v ? 'selected' : ''}>${esc(n)}</option>`)
        .join('')}</select></label>`,
    )
    .join('');
}
$('assign-list').addEventListener('click', (e) => {
  const b = e.target.closest('.lead-btn');
  if (b) {
    e.preventDefault();
    hostAction('set_leader', { userId: b.dataset.uid });
  }
});
$('assign-list').addEventListener('change', (e) => {
  const sel = e.target.closest('select[data-user]');
  if (sel) hostAction('assign', { userId: sel.dataset.user, team: sel.value || null });
  sel?.blur();
});


// =====================================================================
// SZYBKA LICYTACJA: +100 / +1000 / VA BANQUE (przebijają najwyższą ofertę)
// =====================================================================
function renderQuickBid(my) {
  const s = state;
  const team = my?.team ? s.teams[my.team] : null;
  const can = s.phase === 'bidding' && team && !s.isHost && !team.out;
  show($('bid-quick'), !!can);
  if (!can) return;
  const leading = s.bidding.highestTeam === my.team;
  for (const b of document.querySelectorAll('#bid-quick .qbid')) {
    if (b.dataset.add === 'vabank') {
      b.disabled = leading || team.money <= s.bidding.highest;
      b.title = `Wszystko: ${fmt(team.money)}`;
      continue;
    }
    const amount = s.bidding.highest + Number(b.dataset.add);
    b.dataset.amount = amount;
    b.innerHTML = `+${Number(b.dataset.add).toLocaleString('pl-PL')} <small>→ ${fmt(amount)}</small>`;
    b.disabled = leading || amount > team.money;
  }
}

$('bid-quick').addEventListener('click', (e) => {
  const b = e.target.closest('.qbid');
  if (!b || b.disabled) return;
  sendMsg({ type: 'bid', text: b.dataset.add === 'vabank' ? 'vabank' : b.dataset.amount });
});

$('auto-toggle').addEventListener('change', (e) => hostAction('set_auto', { on: e.target.checked }));
$('auto-start').addEventListener('click', () => sendMsg({ type: 'auto_start' }));


// =====================================================================
// DOŁĄCZANIE DO DRUŻYNY W TRAKCIE GRY (baner dla graczy bez drużyny)
// =====================================================================
let watching = sessionStorageGet('watching') === '1';

function joinableTeams(s) {
  // do Mistrzów można dołączyć tylko przed grą; odpadnięte drużyny znikają
  const t = ['blue', 'green', 'yellow'].filter((id) => !s.eliminated.includes(id));
  if (['lobby', 'gameover'].includes(s.phase)) t.push('champs');
  return t;
}

function renderJoin(my) {
  const s = state;
  const teamless = !s.isHost && !my?.team;
  show($('join-banner'), teamless && !watching);
  show($('join-pill'), teamless && watching);
  if (!teamless || watching) return;
  $('join-teams').innerHTML = joinableTeams(s)
    .map((id) => {
      const m = s.teamsMeta.find((t) => t.id === id);
      const n = s.players.filter((p) => p.team === id).length;
      const money = ['lobby'].includes(s.phase) ? '' : ` · ${fmt(s.teams[id].money)}`;
      return `<button type="button" class="join-team" data-team="${id}" style="--c:${m.color}">
        <span class="jt-name">${esc(m.name)}</span>
        <span class="jt-info">${n} ${n === 1 ? 'gracz' : n >= 2 && n <= 4 ? 'graczy' : 'graczy'}${money}</span>
      </button>`;
    })
    .join('');
}

$('join-teams').addEventListener('click', (e) => {
  const b = e.target.closest('.join-team');
  if (b) sendMsg({ type: 'join_team', team: b.dataset.team });
});
$('join-watch').addEventListener('click', () => {
  watching = true;
  sessionStorageSet('watching', '1');
  renderJoin(me());
});
$('join-pill').addEventListener('click', () => {
  watching = false;
  sessionStorageSet('watching', '0');
  renderJoin(me());
});


// =====================================================================
// TARGOWANIE O PODPOWIEDŹ
// =====================================================================
function hintPanel(s, my, canTrade) {
  const h = s.hint;
  const team = s.teams[s.winnerTeam];
  const status =
    h.status === 'ask' ? 'Czekamy, aż prowadzący poda cenę…'
    : h.teamOffer ? `Drużyna proponuje <b>${fmt(h.teamOffer)}</b> – prowadzący się zastanawia…`
    : `Cena: <b>${fmt(h.price)}</b>${h.status === 'final' ? ' – ostatnie słowo!' : ''}`;
  let controls = '';
  if (canTrade && h.price) {
    controls = `<div class="hint-controls">
      <button type="button" id="hint-accept" class="btn good" ${team.money < h.price ? 'disabled title="Nie stać was"' : ''}>✅ Kupuję za ${fmt(h.price)}</button>
      ${h.status === 'final' ? '' : `<input id="hint-offer" inputmode="numeric" placeholder="Wasza cena" autocomplete="off" />
      <button type="button" id="hint-offer-btn" class="btn">💬 Proponuję</button>`}
      <button type="button" id="hint-cancel" class="btn ghost">✖ Rezygnuję</button>
    </div>`;
  } else if (canTrade) {
    controls = `<div class="hint-controls"><button type="button" id="hint-cancel" class="btn ghost">✖ Rezygnuję</button></div>`;
  }
  const clock = h.endsAt ? ` <span class="muted" id="hint-left"></span>` : '';
  return `<div class="hint-box"><div class="hint-title">💡 Targujemy się o podpowiedź 50/50 · zegar stoi</div>
    <div class="hint-status">${status}${clock}</div>${controls}</div>`;
}

// Enter w polu ceny = „Proponuję”
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'hint-offer') {
    e.preventDefault();
    $('hint-offer-btn')?.click();
  }
});

// Panel prowadzącego: cena podpowiedzi (gdy gra nie jest w trybie Auto)
function renderHostHint(s) {
  const box = $('host-hint');
  const h = s.hint;
  const manual = h && !s.autoActive;
  show(box, !!manual);
  if (!manual) return;
  if (box.contains(document.activeElement)) return; // nie przerywamy wpisywania
  box.innerHTML = `<div class="hint-title">💡 Drużyna chce kupić podpowiedź (pula ${fmt(s.pool)})</div>
    <div class="hint-status">${h.teamOffer ? `Drużyna proponuje: <b>${fmt(h.teamOffer)}</b>` : h.price ? `Twoja cena: <b>${fmt(h.price)}</b> – czekamy na drużynę` : 'Podaj cenę:'}</div>
    <div class="hint-controls">
      <input id="host-hint-price" inputmode="numeric" value="${h.teamOffer ? '' : s.hintSuggest}" placeholder="np. ${s.hintSuggest}" />
      <button type="button" class="btn" id="host-hint-send">💬 Cena</button>
      <button type="button" class="btn" id="host-hint-final">🔒 Ostatnia</button>
      ${h.teamOffer ? `<button type="button" class="btn good" id="host-hint-agree">🤝 Zgoda (${fmt(h.teamOffer)})</button>` : ''}
      <button type="button" class="btn ghost" id="host-hint-cancel">✖ Bez podpowiedzi</button>
    </div>`;
}
$('host-hint').addEventListener('click', (e) => {
  const price = $('host-hint-price')?.value.replace(/\D/g, '');
  if (e.target.closest('#host-hint-send') && price) hostAction('hint_offer', { price });
  if (e.target.closest('#host-hint-final') && price) hostAction('hint_offer', { price, final: true });
  if (e.target.closest('#host-hint-agree')) hostAction('hint_agree');
  if (e.target.closest('#host-hint-cancel')) hostAction('hint_cancel');
});

// =====================================================================
// PLANSZA „RUNDA X” (3 s przed losowaniem) – kuleczki: rozegrane świecą, przyszłe puste
// =====================================================================
let introKey = null;
let introTimer = null;
function maybeRoundIntro(s) {
  const key = `${s.round}|${s.restartAt ?? ''}|${s.withChamps}`;
  if (s.phase !== 'category' || s.category || s.spin || key === introKey) return;
  introKey = key;
  const dots = Array.from({ length: s.rounds }, (_, i) => {
    const cls = i + 1 < s.round ? 'done' : i + 1 === s.round ? 'now' : '';
    return `<span class="rdot ${cls}"></span>`;
  }).join('');
  $('round-intro').innerHTML = `<div class="ri-box">
    ${s.withChamps ? '<div class="ri-sub">🏆 Gramy z Mistrzami</div>' : ''}
    <div class="ri-title">RUNDA ${s.round}</div>
    <div class="ri-dots">${dots}</div>
    <div class="ri-sub">${s.round === s.rounds ? 'Ostatnia runda!' : `z ${s.rounds}`}</div>
  </div>`;
  show($('round-intro'), true);
  clearTimeout(introTimer);
  introTimer = setTimeout(() => show($('round-intro'), false), s.config.roundIntroSec * 1000);
}

// liczniki: targowanie i restart gry
setInterval(() => {
  if (!state) return;
  const now = Date.now() + clockOffset;
  const hl = $('hint-left');
  if (hl && state.hint?.endsAt) hl.textContent = `· ${Math.max(0, Math.ceil((state.hint.endsAt - now) / 1000))} s na decyzję`;
  const rl = $('restart-left');
  if (rl && state.restartAt) rl.textContent = `${Math.max(0, Math.ceil((state.restartAt - now) / 1000))} s`;
}, 250);


// Przerysowanie karty pytania bez gubienia tego, co ktoś właśnie wpisuje (np. cena podpowiedzi).
function setQuestionHTML(html) {
  const box = $('question');
  const input = $('hint-offer');
  const typed = input?.value;
  const focused = document.activeElement === input;
  box.innerHTML = html;
  const again = $('hint-offer');
  if (again && typed) again.value = typed;
  if (again && focused) again.focus();
}
