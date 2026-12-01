// Logika gry "Awantura o kasę" – jedna instancja = jedna gra na jednym kanale Discorda.
// Serwer jest jedynym źródłem prawdy: klienci tylko wysyłają akcje, a serwer
// sprawdza zasady i rozsyła wszystkim aktualny stan.
//
// Przebieg: gra ma 7 rund. Po 7. rundzie drużyna z największą kasą zostaje Mistrzami
// (czarny kolor) i gra sama zaczyna się od nowa. Gdy w grze są Mistrzowie, na kole
// część kategorii zastępują pola specjalne: Czarna skrzynka i 1 na 1.

export const CONFIG = {
  startMoney: 10000, // kasa na start każdej drużyny
  entryFee: 200, // wpisowe zabierane po losowaniu kategorii (widać je w polach licytacji)
  bidStep: 100, // licytujemy wielokrotnościami tej kwoty
  rounds: 7, // ile rund ma jedna gra
  firstBidTimerSec: 20, // ile czasu na pierwszą ofertę po otwarciu licytacji
  bidTimerSec: 10, // ile sekund bez przebicia zamyka licytację
  answerTimerSec: 60, // czas na odpowiedź
  spinSec: Number(process.env.SPIN_SEC) || 10, // jak długo kręci się koło (LOSOWANIE.mp3 gra dalej do końca)
  roundIntroSec: 3, // plansza "Runda X" przed losowaniem
  restartSec: 12, // po końcu gry nowa gra zaczyna się sama po tylu sekundach
  // Długość dźwięków w sekundach. Gra czeka, aż się skończą, zanim przejdzie dalej.
  // Jeśli podmienisz pliki mp3 na inne, popraw tu ich długość. TIME nie blokuje (przerywa go ocena).
  soundSec: { losowanie: 15, licytacjaend: 7, good1: 6, good2: 6, fail: 8, time: 0 },
  // Podpowiedź 50/50 – targowanie się. Bot proponuje 30–40% puli.
  hint: { minPct: 0.3, maxPct: 0.4, negotiateSec: 45, maxCounters: 3 },
  // Gdy w grze są Mistrzowie: te kategorie znikają z koła, a w ich miejsce wchodzą pola specjalne.
  champsWheelRemove: ['Fizyka', 'Chemia', 'Gry', 'Astronomia'],
  // tryb Auto: przerwy między krokami (ms)
  autoDelay: { draw: 3500, bidding: 2500, show: 2500, judge: 2000, next: 4000, box: 3500, duelPick: 25000 },
  duelFee: 500, // 1 na 1: tyle wpłaca każda drużyna do puli…
  duelBonus: 1000, // …a tyle dokłada prowadzący
  // Czarna skrzynka: losowana nagroda dla drużyny, która ją wylicytuje.
  // money = dopisywana kwota, pool = drużyna zgarnia całą pulę. Dopisuj własne!
  blackBox: [
    { text: '10 000 zł!', money: 10000 },
    { text: '5 000 zł', money: 5000 },
    { text: 'Sztabka złota – 7 500 zł', money: 7500 },
    { text: '2 000 zł', money: 2000 },
    { text: 'Cała pula!', pool: true },
    { text: 'Ogórek kiszony 🥒', money: 0 },
    { text: 'Pusty karton 📦', money: 0 },
  ],
};

export const BOX = 'Czarna skrzynka';
export const DUEL = '1 na 1';

const LETTERS = ['A', 'B', 'C', 'D'];
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const round100 = (n) => Math.max(100, Math.round(n / 100) * 100);

// color = kolor pól, ink = kolor napisów (Mistrzowie: czarne pola, jasne napisy)
export const TEAMS = [
  { id: 'blue', name: 'Niebiescy', gen: 'Niebieskich', color: '#3b82f6', ink: '#60a5fa' },
  { id: 'green', name: 'Zieloni', gen: 'Zielonych', color: '#22c55e', ink: '#4ade80' },
  { id: 'yellow', name: 'Żółci', gen: 'Żółtych', color: '#eab308', ink: '#facc15' },
  { id: 'champs', name: 'Mistrzowie', gen: 'Mistrzów', color: '#000000', ink: '#e5e5e5' },
];
const COLOR_TEAMS = ['blue', 'green', 'yellow'];
const TEAM_IDS = TEAMS.map((t) => t.id);
const meta = (id) => TEAMS.find((t) => t.id === id);
const teamName = (id) => meta(id)?.name ?? id;
export const fmt = (n) => `${Number(n).toLocaleString('pl-PL')} zł`;

const VABANK_WORDS = ['vabank', 'vabanque', 'va-banque', 'vb'];
const normalizeBid = (text) => String(text ?? '').toLowerCase().replace(/\s|zł|zl|\./g, '');
// Czy wiadomość wygląda jak oferta: sama liczba (np. "500", "1 000 zł") albo "vabank".
const isBidText = (text) => {
  const t = normalizeBid(text);
  return /^\d+$/.test(t) || VABANK_WORDS.includes(t);
};

// Fazy, w których toczy się runda (wtedy nie zmienia się drużyny).
const IN_ROUND = ['bidding', 'question', 'duel', 'box'];
// Akcje, które czekają na koniec dźwięku (żeby nie przerwać np. LICYTACJAEND albo GOOD).
const SOUND_GATED = ['draw_category', 'start_bidding', 'show_question', 'next_round', 'open_box'];

function freshState() {
  return {
    phase: 'lobby', // lobby | category | bidding | question | duel | box | result | gameover
    round: 0,
    pool: 0,
    hostId: null,
    teams: Object.fromEntries(TEAMS.map((t) => [t.id, { money: CONFIG.startMoney, bid: 0, out: false }])),
    players: {}, // userId -> { id, name, team, joinedAt, discord }
    leaders: {}, // team -> userId (lider drużyny 👑)
    eliminated: [], // drużyny, których nie stać już na wpisowe – znikają z tablicy
    category: null,
    question: null,
    questionShown: false,
    usedQuestions: [],
    spin: null,
    entryTaken: false, // wpisowe w tej rundzie już pobrane
    bidsInPool: false, // kwoty z pól licytacji przeszły już do puli
    bidding: null, // { highest, highestTeam, endsAt }
    winnerTeam: null,
    result: null, // 'good' | 'bad' | 'nobid' | 'box'
    answerEndsAt: null,
    answerPaused: null, // ms czasu na odpowiedź zatrzymane na czas targowania
    officialAnswer: null, // { text, by, index? }
    mode: 'voice', // 'voice' = gracze na głosowym, 'text' = wszystko na czacie
    auto: false, // tryb Auto włączony przez prowadzącego (bez prowadzącego działa zawsze)
    answerMode: 'abcd', // 'abcd' = pytanie z 4 odpowiedziami, 'open' = bez odpowiedzi
    options: null,
    correctIndex: null,
    removed: [],
    hintUsed: false,
    hint: null, // targowanie: { status: 'ask'|'offer'|'final', price, teamOffer, counters, endsAt }
    usedSpecials: [], // pola specjalne wykorzystane w tej grze
    special: null, // bieżąca runda: null | 'box' | 'duel'
    duel: null, // { players: { team: userId }, locked: [team], pending: { team, text, by } }
    boxPrize: null,
    restartAt: null, // kiedy sama zacznie się nowa gra
    message: 'Czekamy na start gry.',
  };
}

// ---------- porównywanie odpowiedzi tekstowych (tryb Auto) ----------
const PREPS = new Set(['z', 'ze', 'w', 'we', 'na', 'do', 'od', 'o', 'i', 'the']);
function norm(t) {
  return String(t)
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !PREPS.has(w))
    .join(' ');
}
function levenshtein(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
export function answersMatch(given, correct) {
  const g = norm(given);
  const c = norm(correct);
  if (!g || !c) return false;
  if (g === c) return true;
  // liczby (lata, ilości) i bardzo krótkie odpowiedzi muszą się zgadzać dokładnie
  if (/\d/.test(c)) return g.replace(/ /g, '') === c.replace(/ /g, '');
  if (c.length <= 3) return false;
  const tol = Math.max(1, Math.floor(c.length / 5)); // drobne literówki
  if (levenshtein(g, c) <= tol) return true;
  // „Wisła” ↔ „rzeka Wisła”, „Włochy” ↔ „z Włoch”, „Mickiewicz” ↔ „Adam Mickiewicz”
  if (g.length >= 4 && c.includes(g)) return true;
  if (c.length >= 4 && g.includes(c)) return true;
  const last = c.split(' ').pop();
  if (last.length >= 4 && g.split(' ').some((w) => levenshtein(w, last) <= 1)) return true;
  return false;
}

export class Game {
  constructor(id, questions, { saved, hostIds = [], onChange, voice, champions } = {}) {
    this.id = id;
    this.questions = questions;
    this.hostIds = hostIds;
    this.onChange = onChange ?? (() => {});
    this.voice = voice ?? null; // bot przenoszący graczy między kanałami głosowymi
    // Mistrzowie zapamiętani między grami: { ids: [], names: [] } + zapis do pliku
    this.champions = champions ?? { get: () => ({ ids: [], names: [] }), set: () => {} };
    this.voiceBusy = false;
    this.sockets = new Set(); // każdy socket ma pole .userId
    this.timer = null; // timer licytacji
    this.spinTimer = null;
    this.restartTimer = null;
    this.autoPlan = null; // { key, timer } – zaplanowany krok trybu Auto
    this.soundUntil = 0;
    // Czaty: 'general' (wszyscy) i osobny dla każdej drużyny (widzą tylko jej gracze).
    this.chats = { general: [], ...Object.fromEntries(TEAM_IDS.map((t) => [t, []])) };
    this.chatRate = new Map(); // userId -> czasy ostatnich wiadomości (ochrona przed spamem)

    // Stary zapis gry (sprzed tej wersji) zaczynamy od nowa – zmienił się przebieg gry.
    this.state = saved && saved.leaders ? saved : freshState();
    if (saved && !saved.leaders) {
      this.state.players = saved.players ?? {};
      this.state.hostId = saved.hostId ?? null;
    }

    // Restart serwera w trakcie gry – wznawiamy timery.
    if (this.state.spin && this.state.spin.endsAt > Date.now()) this.armSpin();
    if (this.state.phase === 'bidding') {
      this.state.bidding.endsAt = Date.now() + CONFIG.bidTimerSec * 1000;
      this.armBidTimer();
    }
    if (this.state.phase === 'gameover' && this.state.restartAt) this.armRestart();
  }

  // ---------- połączenia ----------

  connect(user, ws) {
    ws.userId = user.id;
    this.sockets.add(ws);
    const s = this.state;
    const old = s.players[user.id];
    s.players[user.id] = {
      id: user.id,
      name: user.name,
      team: old?.team ?? null,
      joinedAt: old?.joinedAt ?? Date.now(),
      discord: !!user.discord, // true = gracz z Discorda (ma awatar)
    };
    // Mistrzowie z poprzedniej gry sami trafiają do drużyny Mistrzów (przed startem gry).
    const np = s.players[user.id];
    if (!np.team && ['lobby', 'gameover'].includes(s.phase) && this.champions.get().ids.includes(user.id)) {
      np.team = 'champs';
      np.joinedAt = Date.now();
    }
    if (!s.hostId && this.hostIds.includes(user.id)) s.hostId = user.id;
    this.ensureLeaders();
    this.changed();
    this.sendHistory(ws);
  }

  disconnect(ws) {
    this.sockets.delete(ws);
    this.changed(false);
  }

  isOnline(userId) {
    for (const ws of this.sockets) if (ws.userId === userId) return true;
    return false;
  }

  sendTo(userId, obj) {
    const data = JSON.stringify(obj);
    for (const ws of this.sockets) if (ws.userId === userId && ws.readyState === 1) ws.send(data);
  }

  // Historia obu zakładek czatu dla jednego połączenia.
  sendHistory(ws) {
    const team = this.state.players[ws.userId]?.team;
    if (ws.readyState !== 1) return;
    ws.send(
      JSON.stringify({
        type: 'chat_history',
        general: this.chats.general,
        team: team && ws.userId !== this.state.hostId ? this.chats[team] : [],
      }),
    );
  }

  changed(save = true) {
    for (const ws of this.sockets) {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'state', state: this.viewFor(ws.userId) }));
    }
    if (save) this.onChange(this);
    this.scheduleAuto();
  }

  // ---------- czat ----------

  // channel: 'general' albo id drużyny (czat drużynowy).
  addChat(entry, channel = 'general') {
    const full = { ...entry, at: Date.now() };
    if (entry.team) full.color = meta(entry.team)?.ink;
    const list = this.chats[channel];
    list.push(full);
    if (list.length > 100) list.shift();
    const data = JSON.stringify({ type: 'chat', channel: channel === 'general' ? 'general' : 'team', entry: full });
    for (const ws of this.sockets) {
      if (ws.readyState !== 1) continue;
      if (channel !== 'general') {
        // czat drużyny widzą tylko jej gracze (prowadzący też nie)
        const p = this.state.players[ws.userId];
        if (p?.team !== channel || ws.userId === this.state.hostId) continue;
      }
      ws.send(data);
    }
  }

  // Komunikat gry – trafia na czat jako wiadomość systemowa.
  say(text) {
    this.state.message = text;
    this.addChat({ sys: true, text });
  }

  chatMessage(userId, raw, channel = 'general') {
    const s = this.state;
    const text = String(raw ?? '').trim().slice(0, 200);
    if (!text) return null;

    const now = Date.now();
    const times = (this.chatRate.get(userId) ?? []).filter((t) => now - t < 4000);
    if (times.length >= 6) return 'Zwolnij trochę 🙂';
    times.push(now);
    this.chatRate.set(userId, times);

    const p = s.players[userId];
    const isHost = userId === s.hostId;

    // "!odpowiedź" = oficjalna odpowiedź (pojedynek albo drużyna, która wygrała licytację)
    if (text.startsWith('!') && p?.team && !isHost) {
      if (s.phase === 'duel') return this.duelAnswer(userId, text.slice(1).trim());
      if (s.mode === 'text' || s.answerMode === 'abcd') return this.officialAnswer(userId, text.slice(1).trim());
    }

    if (channel === 'team') {
      if (isHost || !p?.team) return 'Czat drużyny jest tylko dla graczy w drużynie.';
      this.addChat({ uid: userId, name: p.name, team: p.team, text }, p.team);
      return null;
    }

    // W trakcie licytacji sama kwota (albo "vabank") od gracza z drużyny = oferta.
    if (s.phase === 'bidding' && p?.team && !isHost && isBidText(text)) return this.bid(userId, text);
    this.addChat({ uid: userId, name: p?.name ?? '?', team: p?.team ?? null, host: isHost, text });
    return null;
  }

  // ---------- widok dla klienta ----------

  // Każdy gracz dostaje swój widok: odpowiedź widzi tylko prowadzący
  // (a wszyscy dopiero po ocenie), pytanie dopiero po odsłonięciu.
  viewFor(userId) {
    const s = this.state;
    const isHost = userId === s.hostId;
    const players = Object.values(s.players).map((p) => ({ ...p, online: this.isOnline(p.id) }));
    const q = s.question;
    return {
      you: userId,
      isHost,
      hostOnline: s.hostId ? this.isOnline(s.hostId) : false,
      hostName: s.hostId ? s.players[s.hostId]?.name ?? '?' : null,
      phase: s.phase,
      round: s.round,
      rounds: CONFIG.rounds,
      withChamps: this.withChamps(),
      pool: s.pool,
      bidsInPool: s.bidsInPool,
      teams: s.teams,
      teamsMeta: TEAMS,
      boardTeams: this.boardTeams(),
      leaders: s.leaders,
      eliminated: s.eliminated,
      players,
      category: s.category,
      question: q
        ? {
            text: isHost || s.questionShown ? q.pytanie : null,
            answer: isHost || s.phase === 'result' ? q.odpowiedz : null,
          }
        : null,
      questionShown: s.questionShown,
      bidding: s.bidding,
      winnerTeam: s.winnerTeam,
      result: s.result,
      answerEndsAt: s.answerEndsAt,
      answerPaused: s.answerPaused,
      message: s.message,
      mode: s.mode,
      officialAnswer: s.officialAnswer,
      answerMode: s.answerMode,
      options: s.options && (isHost || s.questionShown) ? s.options : null,
      correctIndex: isHost || s.phase === 'result' ? s.correctIndex : null,
      removed: s.removed,
      hintUsed: s.hintUsed,
      hint: s.hint,
      hintSuggest: s.hint ? round100(s.pool * ((CONFIG.hint.minPct + CONFIG.hint.maxPct) / 2)) : null,
      special: s.special,
      duel: s.duel
        ? {
            players: Object.fromEntries(
              Object.entries(s.duel.players).map(([t, id]) => [t, { id, name: s.players[id]?.name ?? '?' }]),
            ),
            locked: s.duel.locked,
            pending: s.duel.pending,
          }
        : null,
      boxPrize: s.boxPrize,
      championsNames: this.champions.get().names,
      restartAt: s.restartAt,
      auto: s.auto,
      autoActive: this.autoActive(),
      soundUntil: this.soundUntil,
      spin: s.spin ?? null,
      voiceReady: !!this.voice?.ready,
      voiceBusy: this.voiceBusy,
      questionsLeft: this.questions.length - s.usedQuestions.length,
      config: CONFIG,
      serverNow: Date.now(),
    };
  }

  // ---------- obsługa wiadomości od klienta ----------
  // Zwraca tekst błędu albo null, gdy wszystko poszło dobrze.

  handle(userId, msg) {
    const s = this.state;
    switch (msg.type) {
      case 'join_team':
        return this.joinTeam(userId, msg.team);
      case 'claim_host':
        return this.claimHost(userId);
      case 'auto_start':
        // bez prowadzącego (albo w trybie Auto) grę może zacząć każdy gracz
        if (!this.autoActive()) return 'Grę zaczyna prowadzący.';
        if (!['lobby', 'gameover'].includes(s.phase)) return 'Gra już trwa.';
        return this.hostAction({ action: 'start_game' });
      case 'chat':
        return this.chatMessage(userId, msg.text, msg.channel === 'team' ? 'team' : 'general');
      case 'bid':
        return this.bid(userId, msg.text);
      case 'pick': {
        // kliknięcie odpowiedzi A–D
        const p = s.players[userId];
        if (!p?.team || userId === s.hostId) return 'Odpowiada drużyna, nie prowadzący.';
        if (s.answerMode !== 'abcd') return 'To pytanie jest bez odpowiedzi do wyboru.';
        if (s.phase === 'duel') return this.duelAnswer(userId, LETTERS[msg.index] ?? '');
        return this.officialAnswer(userId, LETTERS[msg.index] ?? '');
      }
      case 'duel_pick':
        return this.duelPick(userId, msg.userId);
      case 'hint_request':
        return this.hintRequest(userId);
      case 'hint_accept':
        return this.hintAccept(userId);
      case 'hint_counter':
        return this.hintCounter(userId, msg.price);
      case 'hint_cancel':
        return this.hintCancel(userId);
      case 'host':
        if (userId !== s.hostId) return 'Tylko prowadzący może to zrobić.';
        return this.hostAction(msg);
      default:
        return 'Nieznana akcja.';
    }
  }

  // ---------- drużyny i liderzy ----------

  joinTeam(userId, team) {
    const s = this.state;
    if (team !== null && !TEAM_IDS.includes(team)) return 'Nie ma takiej drużyny.';
    if (userId === s.hostId) return 'Prowadzący nie gra w drużynie.';
    const p = s.players[userId];
    // Gracz bez drużyny może dołączyć w każdej chwili; zmiana drużyny – dopiero po rundzie.
    if (p.team && IN_ROUND.includes(s.phase)) return 'Drużynę można zmienić dopiero po tej rundzie.';
    // Do Mistrzów w trakcie gry nie da się dopisać – tytuł się wygrywa.
    if (team === 'champs' && !['lobby', 'gameover'].includes(s.phase)) return 'Do Mistrzów można dołączyć tylko przed grą.';
    if (team && s.eliminated.includes(team)) return 'Ta drużyna odpadła z gry.';
    if (p.team === team) return null;
    p.team = team;
    p.joinedAt = Date.now();
    this.ensureLeaders();
    if (team) {
      const late = s.teams[team].out && IN_ROUND.includes(s.phase);
      this.say(`👋 ${p.name} dołącza do ${meta(team).gen}!${late ? ' (drużyna gra od następnej rundy)' : ''}`);
    }
    this.changed();
    for (const ws of this.sockets) if (ws.userId === userId) this.sendHistory(ws);
    return null;
  }

  // Lider = najdłużej grający w drużynie (najlepiej ktoś online). Zmienia się, gdy lider odejdzie.
  ensureLeaders() {
    const s = this.state;
    for (const t of TEAM_IDS) {
      const members = Object.values(s.players)
        .filter((p) => p.team === t && p.id !== s.hostId)
        .sort((a, b) => (a.joinedAt ?? 0) - (b.joinedAt ?? 0));
      const cur = s.leaders[t];
      if (members.some((p) => p.id === cur)) continue;
      const pick = members.find((p) => this.isOnline(p.id)) ?? members[0];
      if (pick) s.leaders[t] = pick.id;
      else delete s.leaders[t];
    }
  }

  isLeader(userId) {
    const p = this.state.players[userId];
    return !!p?.team && this.state.leaders[p.team] === userId;
  }

  claimHost(userId) {
    const s = this.state;
    const canTake = !s.hostId || !this.isOnline(s.hostId) || this.hostIds.includes(userId);
    if (!canTake) return 'Gra ma już prowadzącego.';
    s.hostId = userId;
    s.players[userId].team = null;
    this.ensureLeaders();
    this.changed();
    for (const ws of this.sockets) if (ws.userId === userId) this.sendHistory(ws);
    return null;
  }

  // Drużyny, do których ktoś dołączył (puste drużyny nie grają).
  staffedTeams(ids = TEAM_IDS) {
    const players = Object.values(this.state.players);
    return ids.filter((id) => players.some((p) => p.team === id && p.id !== this.state.hostId));
  }

  // Drużyny biorące udział w grze (z graczami i nie wyeliminowane).
  activeTeams() {
    return this.staffedTeams().filter((t) => !this.state.eliminated.includes(t));
  }

  // Czy w tej grze grają Mistrzowie (wtedy koło ma pola specjalne).
  withChamps() {
    return this.activeTeams().includes('champs');
  }

  // Drużyny pokazywane na tablicy: przed grą trzy kolorowe (+ Mistrzowie, jeśli są),
  // w trakcie gry tylko te, które grają – odpadające drużyny znikają.
  boardTeams() {
    const s = this.state;
    if (s.phase === 'lobby') return [...COLOR_TEAMS, ...this.staffedTeams(['champs'])];
    const active = this.activeTeams();
    return active.length ? active : COLOR_TEAMS;
  }

  // ---------- licytacja ----------

  bid(userId, text) {
    const s = this.state;
    if (s.phase !== 'bidding') return 'Licytacja jest zamknięta.';
    if (userId === s.hostId) return 'Prowadzący nie licytuje.';
    const p = s.players[userId];
    if (!p?.team) return 'Najpierw dołącz do drużyny.';
    const team = s.teams[p.team];
    if (team.out) return 'Twoja drużyna nie bierze udziału w tej rundzie.';
    if (s.bidding.highestTeam === p.team) return 'Wasza oferta już jest najwyższa.';

    // Kasa schodzi z konta na bieżąco: dostępne = stan konta + to, co już leży w polu licytacji.
    const available = team.money + team.bid;
    const t = normalizeBid(text);
    let amount;
    let vabank = false;
    if (VABANK_WORDS.includes(t)) {
      amount = available;
      vabank = true;
    } else if (/^\d+$/.test(t)) {
      amount = parseInt(t, 10);
    } else {
      return 'Wpisz samą kwotę, np. 500, albo "vabank".';
    }

    if (amount > available) return `Macie tylko ${fmt(available)}.`;
    if (amount <= s.bidding.highest) return `Trzeba przebić ${fmt(s.bidding.highest)}.`;
    if (!vabank && amount % CONFIG.bidStep !== 0) return `Kwota musi być wielokrotnością ${CONFIG.bidStep} zł.`;
    if (amount === available) vabank = true;

    team.money = available - amount;
    team.bid = amount;
    s.bidding.highest = amount;
    s.bidding.highestTeam = p.team;
    s.bidding.endsAt = Date.now() + CONFIG.bidTimerSec * 1000;
    this.addChat({ uid: userId, name: p.name, team: p.team, bid: true, amount, vabank });
    if (vabank) this.say(`VA BANQUE! ${teamName(p.team)} stawiają wszystko!`);
    this.armBidTimer();
    this.changed();
    return null;
  }

  armBidTimer() {
    this.clearTimer();
    const ms = Math.max(0, this.state.bidding.endsAt - Date.now());
    this.timer = setTimeout(() => this.closeBidding(), ms);
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  closeBidding() {
    const s = this.state;
    this.clearTimer();
    if (s.phase !== 'bidding') return;
    this.sfx('licytacjaend');
    // Wszystkie kwoty z pól licytacji (z wpisowym) idą do puli – także drużyn, które przegrały.
    for (const id of TEAM_IDS) s.pool += s.teams[id].bid;
    s.bidsInPool = true;
    s.bidding.endsAt = null;
    if (s.special === 'box' && s.bidding.highestTeam) {
      s.winnerTeam = s.bidding.highestTeam;
      s.phase = 'box';
      this.say(`Czarną skrzynkę wylicytowali ${teamName(s.winnerTeam)} za ${fmt(s.bidding.highest)}! Otwieramy skrzynkę…`);
    } else if (!s.bidding.highestTeam) {
      s.phase = 'result';
      s.result = 'nobid';
      this.say('Nikt nie przebił wpisowego – pula przechodzi do następnej rundy.');
    } else {
      s.winnerTeam = s.bidding.highestTeam;
      s.phase = 'question';
      s.questionShown = false;
      this.say(`Licytację wygrywają ${teamName(s.winnerTeam)} za ${fmt(s.bidding.highest)}! Pula: ${fmt(s.pool)}.`);
    }
    this.changed();
  }

  // Wpisowe po zatrzymaniu koła: z każdego konta po 200 zł do pola licytacji.
  // Drużyny, których nie stać na wpisowe, odpadają z gry.
  takeEntry() {
    const s = this.state;
    if (s.entryTaken) return;
    s.entryTaken = true;
    s.bidsInPool = false;
    const active = this.activeTeams();
    const out = [];
    for (const id of TEAM_IDS) {
      const t = s.teams[id];
      t.bid = 0;
      t.out = !active.includes(id);
      if (t.out) continue;
      if (t.money < CONFIG.entryFee) {
        t.out = true;
        s.eliminated.push(id);
        out.push(id);
        continue;
      }
      t.money -= CONFIG.entryFee;
      t.bid = CONFIG.entryFee;
    }
    for (const id of out) this.say(`❌ ${teamName(id)} odpadają – nie stać ich na wpisowe.`);
  }

  // ---------- pytanie i odpowiedź ----------

  parseChoice(text) {
    const s = this.state;
    if (!s.options) return -1;
    const t = String(text).trim().replace(/[).:]$/, '').toUpperCase();
    const i = LETTERS.indexOf(t);
    if (i >= 0) return i;
    return s.options.findIndex((o) => o.toUpperCase() === String(text).trim().toUpperCase());
  }

  officialAnswer(userId, text) {
    const s = this.state;
    const p = s.players[userId];
    if (s.phase !== 'question' || !s.questionShown) return 'Teraz nie ma pytania do odpowiedzi.';
    if (p.team !== s.winnerTeam) return `Odpowiada drużyna ${teamName(s.winnerTeam)}.`;
    if (s.officialAnswer) return 'Wasza drużyna już podała odpowiedź.';
    if (s.hint) return 'Najpierw zakończcie targowanie o podpowiedź.';
    if (!text) return s.answerMode === 'abcd' ? 'Wpisz literę po wykrzykniku, np. !B' : 'Wpisz odpowiedź po wykrzykniku, np. !Wisła';
    if (s.answerMode === 'abcd' && s.options) {
      const i = this.parseChoice(text);
      if (i < 0) return 'Wybierz jedną z odpowiedzi: A, B, C albo D (np. !B).';
      if (s.removed.includes(i)) return 'Ta odpowiedź została odrzucona przez podpowiedź.';
      s.officialAnswer = { text: `${LETTERS[i]}) ${s.options[i]}`, index: i, by: p.name };
    } else {
      s.officialAnswer = { text: text.slice(0, 150), by: p.name };
    }
    this.addChat({ uid: userId, name: p.name, team: p.team, answer: true, text: s.officialAnswer.text });
    this.changed();
    return null;
  }

  // Tryb ABCD: poprawna + 3 błędne odpowiedzi w losowej kolejności.
  prepareOptions() {
    const s = this.state;
    s.removed = [];
    s.hintUsed = false;
    s.hint = null;
    const q = s.question;
    if (s.answerMode !== 'abcd' || !q || !(q.bledne?.length >= 3)) {
      s.options = null;
      s.correctIndex = null;
      return;
    }
    s.options = shuffle([q.odpowiedz, ...q.bledne.slice(0, 3)]);
    s.correctIndex = s.options.indexOf(q.odpowiedz);
  }

  // ---------- podpowiedź 50/50 – targowanie się ----------
  // Drużyna prosi o podpowiedź → prowadzący (albo bot w trybie Auto) podaje cenę →
  // drużyna kupuje, proponuje swoją cenę albo rezygnuje. Na czas targowania zegar stoi.

  canNegotiate(userId) {
    const s = this.state;
    if (s.answerMode !== 'abcd' || !s.options) return 'Podpowiedź działa tylko przy pytaniach z odpowiedziami ABCD.';
    if (s.phase !== 'question' || !s.questionShown) return 'Teraz nie ma pytania.';
    if (s.players[userId]?.team !== s.winnerTeam || userId === s.hostId) return 'O podpowiedź targuje się drużyna, która odpowiada.';
    if (s.hintUsed) return 'Podpowiedź została już wykorzystana.';
    if (s.officialAnswer) return 'Odpowiedź już padła.';
    return null;
  }

  pauseAnswerClock() {
    const s = this.state;
    if (s.answerEndsAt) {
      s.answerPaused = Math.max(5000, s.answerEndsAt - Date.now());
      s.answerEndsAt = null;
    }
  }

  resumeAnswerClock() {
    const s = this.state;
    if (s.answerPaused != null) {
      s.answerEndsAt = Date.now() + s.answerPaused;
      s.answerPaused = null;
    }
  }

  botPrice() {
    const { minPct, maxPct } = CONFIG.hint;
    return round100(this.state.pool * (minPct + Math.random() * (maxPct - minPct)));
  }

  hintRequest(userId) {
    const s = this.state;
    const err = this.canNegotiate(userId);
    if (err) return err;
    if (s.hint) return 'Targowanie już trwa.';
    const p = s.players[userId];
    this.pauseAnswerClock();
    if (this.autoActive()) {
      const price = this.botPrice();
      s.hint = { status: 'offer', price, teamOffer: null, counters: 0, endsAt: Date.now() + CONFIG.hint.negotiateSec * 1000 };
      this.say(`💡 ${p.name} pyta o podpowiedź. Prowadzący: „Sprzedam za ${fmt(price)}”. Kupujecie, czy się targujecie?`);
    } else {
      s.hint = { status: 'ask', price: null, teamOffer: null, counters: 0, endsAt: null };
      this.say(`💡 ${teamName(s.winnerTeam)} chcą kupić podpowiedź – prowadzący podaje cenę.`);
    }
    this.changed();
    return null;
  }

  hintAccept(userId) {
    const s = this.state;
    const err = this.canNegotiate(userId);
    if (err) return err;
    if (!s.hint?.price) return 'Nie ma jeszcze ceny podpowiedzi.';
    return this.buyHint(s.hint.price);
  }

  hintCounter(userId, rawPrice) {
    const s = this.state;
    const err = this.canNegotiate(userId);
    if (err) return err;
    if (!s.hint?.price) return 'Poczekaj na cenę prowadzącego.';
    if (s.hint.status === 'final') return 'To ostatnia oferta – kupujecie albo rezygnujecie.';
    const price = parseInt(String(rawPrice).replace(/\D/g, ''), 10);
    if (!price || price <= 0) return 'Podaj kwotę, np. 500.';
    if (price % CONFIG.bidStep !== 0) return `Kwota musi być wielokrotnością ${CONFIG.bidStep} zł.`;
    const p = s.players[userId];
    this.say(`💬 ${p.name}: „Damy ${fmt(price)}”.`);
    if (!this.autoActive()) {
      s.hint.teamOffer = price;
      this.changed();
      return null;
    }
    return this.botRespond(price);
  }

  // Bot-prowadzący: czasem się zgadza, czasem schodzi z ceny (ale nie niżej niż oferta drużyny).
  botRespond(offer) {
    const s = this.state;
    const h = s.hint;
    if (offer >= h.price) return this.buyHint(h.price);
    h.counters += 1;
    const ratio = offer / h.price;
    const acceptChance = Math.max(0, Math.min(0.65, (ratio - 0.45) * 1.4));
    if (Math.random() < acceptChance) {
      this.say('🤝 Prowadzący: „Niech stracę, zgoda!”');
      return this.buyHint(offer);
    }
    let next = round100(offer + (h.price - offer) * (0.4 + Math.random() * 0.35));
    if (next <= offer) next = offer + CONFIG.bidStep;
    if (next >= h.price) next = h.price;
    const last = h.counters >= CONFIG.hint.maxCounters || next === h.price;
    h.price = next;
    h.status = last ? 'final' : 'offer';
    h.endsAt = Date.now() + CONFIG.hint.negotiateSec * 1000;
    this.say(last ? `💡 Prowadzący: „${fmt(next)} – ostatnie słowo!”` : `💡 Prowadzący: „Mogę zejść do ${fmt(next)}”.`);
    this.changed();
    return null;
  }

  // force = koniec czasu na targowanie (tryb Auto)
  hintCancel(userId, force = false) {
    const s = this.state;
    if (!s.hint) return null;
    if (!force && userId !== s.hostId && s.players[userId]?.team !== s.winnerTeam) return 'Nie bierzesz udziału w targowaniu.';
    s.hint = null;
    this.resumeAnswerClock();
    this.say('💡 Bez podpowiedzi – gramy dalej!');
    this.changed();
    return null;
  }

  buyHint(price) {
    const s = this.state;
    const team = s.teams[s.winnerTeam];
    if (team.money < price) return `Drużyny nie stać na podpowiedź (macie ${fmt(team.money)}).`;
    team.money -= price;
    s.pool += price;
    s.removed = shuffle([0, 1, 2, 3].filter((i) => i !== s.correctIndex)).slice(0, 2);
    s.hintUsed = true;
    s.hint = null;
    this.resumeAnswerClock();
    this.say(`💡 ${teamName(s.winnerTeam)} kupują podpowiedź za ${fmt(price)} – odpadają ${s.removed.map((i) => LETTERS[i]).sort().join(' i ')}.`);
    this.changed();
    return null;
  }

  // ---------- panel prowadzącego ----------

  hostAction(msg) {
    const s = this.state;
    const need = (...phases) => (phases.includes(s.phase) ? null : 'Tej akcji nie można teraz wykonać.');
    // Kolejny krok dopiero po końcu dźwięku (np. koniec licytacji, dobra/zła odpowiedź).
    const left = this.soundLeft();
    if (left > 0 && SOUND_GATED.includes(msg.action)) return `Poczekaj, aż skończy się dźwięk (${Math.ceil(left / 1000)} s).`;

    switch (msg.action) {
      case 'start_game':
        return this.startGame();
      case 'draw_category':
        return this.drawCategory();
      case 'start_bidding': {
        const err = need('category');
        if (err) return err;
        if (!s.category) return 'Najpierw wylosuj kategorię.';
        if (this.spinning()) return 'Poczekaj, aż koło się zatrzyma.';
        if (this.activeTeams().length < 2) return this.finishGame();
        if (s.special === 'duel') return this.startDuel();
        this.takeEntry();
        const playing = TEAM_IDS.filter((id) => !s.teams[id].out);
        if (playing.length < 2) return this.finishGame();
        s.bidding = { highest: CONFIG.entryFee, highestTeam: null, endsAt: Date.now() + CONFIG.firstBidTimerSec * 1000 };
        s.phase = 'bidding';
        this.say(
          s.special === 'box'
            ? 'Licytujemy CZARNĄ SKRZYNKĘ! W środku może być fortuna… albo ogórek.'
            : `Licytacja otwarta! Przebijcie wpisowe ${fmt(CONFIG.entryFee)} – wpiszcie kwotę albo użyjcie przycisków.`,
        );
        this.armBidTimer();
        break;
      }
      case 'end_bidding': {
        const err = need('bidding');
        if (err) return err;
        this.closeBidding();
        return null;
      }
      case 'show_question': {
        const err = need('question', 'duel');
        if (err) return err;
        if (s.phase === 'duel' && Object.keys(s.duel.players).length < this.activeTeams().length)
          return 'Liderzy muszą najpierw wybrać graczy do pojedynku.';
        if (s.questionShown) return 'Pytanie jest już pokazane.';
        s.questionShown = true;
        s.answerEndsAt = Date.now() + CONFIG.answerTimerSec * 1000;
        s.answerPaused = null;
        this.sfx('time');
        if (s.phase === 'duel') {
          this.say(
            s.answerMode === 'abcd'
              ? '⚔️ Pojedynek! Kto pierwszy kliknie dobrą odpowiedź, zgarnia pulę. Błąd = koniec szans.'
              : '⚔️ Pojedynek! Odpowiedź wpiszcie z wykrzyknikiem (np. !Wisła) – liczy się pierwsza dobra.',
          );
          break;
        }
        s.officialAnswer = null;
        const who = `Pytanie dla drużyny ${teamName(s.winnerTeam)}!`;
        if (s.answerMode === 'abcd') {
          this.say(
            s.mode === 'text'
              ? `${who} Naradźcie się na czacie drużyny i kliknijcie odpowiedź (albo wpiszcie np. !B).`
              : `${who} Lider podaje odpowiedź albo klika ją na ekranie.`,
          );
        } else {
          this.say(s.mode === 'text' ? `${who} Naradźcie się na czacie drużyny i wpiszcie odpowiedź z wykrzyknikiem, np. !Wisła` : who);
        }
        break;
      }
      case 'good':
      case 'bad': {
        if (s.phase === 'duel') return this.judgeDuel(msg.action === 'good');
        const err = need('question');
        if (err) return err;
        if (!s.questionShown) return 'Najpierw pokaż pytanie.';
        const w = teamName(s.winnerTeam);
        s.hint = null;
        if (msg.action === 'good') {
          this.sfx(Math.random() < 0.5 ? 'good1' : 'good2');
          s.teams[s.winnerTeam].money += s.pool;
          this.say(`Dobra odpowiedź! ${w} zgarniają ${fmt(s.pool)}!`);
          s.pool = 0;
          s.result = 'good';
        } else {
          this.sfx('fail');
          this.say(`Zła odpowiedź! Pula ${fmt(s.pool)} przechodzi do następnej rundy.`);
          s.result = 'bad';
        }
        s.answerEndsAt = null;
        s.answerPaused = null;
        s.phase = 'result';
        break;
      }
      case 'next_round':
        return this.nextRound();
      case 'end_game': {
        if (s.phase === 'lobby' || s.phase === 'gameover') return 'Gra nie trwa.';
        return this.finishGame();
      }
      case 'hint_offer': {
        // prowadzący podaje cenę podpowiedzi (albo przyjmuje cenę drużyny)
        if (!s.hint) return 'Drużyna nie prosi o podpowiedź.';
        const price = parseInt(String(msg.price ?? '').replace(/\D/g, ''), 10);
        if (!price || price <= 0) return 'Podaj cenę, np. 800.';
        if (price % CONFIG.bidStep !== 0) return `Cena musi być wielokrotnością ${CONFIG.bidStep} zł.`;
        if (s.hint.teamOffer && price <= s.hint.teamOffer) return this.buyHint(s.hint.teamOffer);
        s.hint.price = price;
        s.hint.teamOffer = null;
        s.hint.status = msg.final ? 'final' : 'offer';
        this.say(`💡 Prowadzący: „Podpowiedź za ${fmt(price)}”${msg.final ? ' – ostatnie słowo!' : ''}`);
        break;
      }
      case 'hint_agree':
        if (!s.hint?.teamOffer) return 'Drużyna nie zaproponowała ceny.';
        return this.buyHint(s.hint.teamOffer);
      case 'hint_cancel':
        return this.hintCancel(s.hostId);
      case 'adjust': {
        const delta = parseInt(msg.delta, 10);
        if (!Number.isFinite(delta) || delta === 0) return 'Podaj kwotę, np. 500 albo -500.';
        if (msg.target === 'pool') {
          s.pool = Math.max(0, s.pool + delta);
          this.say(`Prowadzący zmienił pulę o ${fmt(delta)}.`);
        } else if (TEAM_IDS.includes(msg.target)) {
          const t = s.teams[msg.target];
          t.money = Math.max(0, t.money + delta);
          if (t.money >= CONFIG.entryFee) s.eliminated = s.eliminated.filter((x) => x !== msg.target);
          this.say(`Prowadzący zmienił kasę drużyny ${teamName(msg.target)} o ${fmt(delta)}.`);
        } else return 'Nieprawidłowy cel.';
        break;
      }
      case 'set_mode': {
        if (!['voice', 'text'].includes(msg.mode)) return 'Nieznany tryb.';
        if (IN_ROUND.includes(s.phase)) return 'Tryb zmienisz po zakończeniu rundy.';
        s.mode = msg.mode;
        this.say(msg.mode === 'voice' ? 'Tryb gry: głosowy 🎙️' : 'Tryb gry: tekstowy ⌨️');
        break;
      }
      case 'set_answer_mode': {
        if (!['abcd', 'open'].includes(msg.answerMode)) return 'Nieznany rodzaj pytań.';
        if (IN_ROUND.includes(s.phase)) return 'Rodzaj pytań zmienisz po zakończeniu rundy.';
        s.answerMode = msg.answerMode;
        this.prepareOptions();
        this.say(msg.answerMode === 'abcd' ? 'Pytania z odpowiedziami ABCD 🅰️' : 'Pytania bez odpowiedzi do wyboru ✍️');
        break;
      }
      case 'open_box':
        return this.openBox();
      case 'duel_reset': {
        if (s.phase !== 'duel' || s.questionShown) return 'Teraz nie można zmienić graczy pojedynku.';
        s.duel.players = {};
        this.say('Prowadzący zresetował wybór graczy – liderzy wybierają jeszcze raz.');
        break;
      }
      case 'assign': {
        // prowadzący przypisuje gracza do drużyny (np. ustala Mistrzów na starcie)
        const p = s.players[msg.userId];
        if (!p) return 'Nie ma takiego gracza.';
        if (msg.team !== null && !TEAM_IDS.includes(msg.team)) return 'Nie ma takiej drużyny.';
        if (p.id === s.hostId) return 'Prowadzący nie gra w drużynie.';
        if (IN_ROUND.includes(s.phase)) return 'Drużyny zmienisz po zakończeniu rundy.';
        p.team = msg.team;
        p.joinedAt = Date.now();
        this.ensureLeaders();
        for (const ws of this.sockets) if (ws.userId === p.id) this.sendHistory(ws);
        break;
      }
      case 'set_leader': {
        const p = s.players[msg.userId];
        if (!p?.team) return 'Ten gracz nie jest w drużynie.';
        s.leaders[p.team] = p.id;
        this.say(`👑 ${p.name} jest teraz liderem drużyny ${teamName(p.team)}.`);
        break;
      }
      case 'voice_split':
      case 'voice_join': {
        if (s.mode !== 'voice') return 'Przenoszenie działa tylko w trybie głosowym.';
        this.moveVoice(msg.action === 'voice_split' ? 'split' : 'join').then((err) => {
          if (err) this.sendTo(s.hostId, { type: 'error', message: err });
        });
        return null;
      }
      case 'clear_champions':
        this.champions.set({ ids: [], names: [] });
        for (const p of Object.values(s.players)) if (p.team === 'champs' && ['lobby', 'gameover'].includes(s.phase)) p.team = null;
        this.ensureLeaders();
        this.say('Prowadzący wyczyścił listę Mistrzów.');
        break;
      case 'set_auto':
        s.auto = !!msg.on;
        this.say(s.auto ? '🤖 Tryb Auto włączony – gra prowadzi się sama.' : '🤖 Tryb Auto wyłączony – prowadzący przejmuje stery.');
        break;
      case 'release_host':
        s.hostId = null;
        this.say('Gra nie ma prowadzącego.');
        break;
      default:
        return 'Nieznana akcja prowadzącego.';
    }
    this.changed();
    return null;
  }

  // ---------- przebieg gry ----------

  startGame() {
    const s = this.state;
    const keep = { hostId: s.hostId, players: s.players, leaders: s.leaders, mode: s.mode, answerMode: s.answerMode, auto: s.auto };
    this.clearTimer();
    clearTimeout(this.restartTimer);
    clearTimeout(this.spinTimer);
    this.state = Object.assign(freshState(), keep);
    this.ensureLeaders();
    if (this.activeTeams().length < 2) {
      this.state.phase = 'lobby';
      this.changed();
      return 'Do gry potrzeba co najmniej dwóch drużyn z graczami.';
    }
    this.beginRound(1);
    for (const ws of this.sockets) this.sendHistory(ws);
    this.changed();
    return null;
  }

  beginRound(n) {
    const s = this.state;
    Object.assign(s, {
      round: n,
      phase: 'category',
      category: null,
      question: null,
      questionShown: false,
      spin: null,
      entryTaken: false,
      bidsInPool: false,
      options: null,
      correctIndex: null,
      removed: [],
      hintUsed: false,
      hint: null,
      bidding: null,
      winnerTeam: null,
      result: null,
      officialAnswer: null,
      answerEndsAt: null,
      answerPaused: null,
      special: null,
      duel: null,
      boxPrize: null,
      roundStartedAt: Date.now(),
    });
    for (const id of TEAM_IDS) s.teams[id].bid = 0;
    this.say(
      `Runda ${n} z ${CONFIG.rounds}${this.withChamps() ? ' · gramy z Mistrzami 🏆' : ''} – losujemy kategorię.`,
    );
  }

  nextRound() {
    const s = this.state;
    if (s.phase !== 'result') return 'Tej akcji nie można teraz wykonać.';
    if (s.round >= CONFIG.rounds) return this.finishGame();
    const able = this.activeTeams().filter((id) => s.teams[id].money >= CONFIG.entryFee);
    if (able.length < 2) return this.finishGame();
    this.beginRound(s.round + 1);
    this.changed();
    return null;
  }

  drawCategory() {
    const s = this.state;
    if (s.phase !== 'category') return 'Tej akcji nie można teraz wykonać.';
    if (this.spinning()) return 'Koło jeszcze się kręci.';
    // Poprzednio wylosowane, ale niezagrane pytanie wraca do puli…
    if (s.question) s.usedQuestions = s.usedQuestions.filter((id) => id !== s.question.id);
    // …a niezagrane pole specjalne wraca na koło.
    if (s.special) s.usedSpecials = s.usedSpecials.filter((x) => x !== (s.special === 'box' ? BOX : DUEL));

    const champsGame = this.withChamps();
    const removed = champsGame ? CONFIG.champsWheelRemove : [];
    const free = this.questions.filter(
      (q) =>
        !s.usedQuestions.includes(q.id) &&
        !removed.includes(q.kategoria) &&
        (s.answerMode !== 'abcd' || q.bledne?.length >= 3),
    );
    if (!free.length) return 'Skończyły się pytania – dopisz nowe do questions.json.';
    const cats = [...new Set(free.map((q) => q.kategoria))]; // kategorie z niewykorzystanymi pytaniami
    // Koło jak w telewizji: zawsze wszystkie kategorie, w stałej kolejności (z pliku pytań).
    const allCats = [...new Set(this.questions.map((q) => q.kategoria))].filter((c) => !removed.includes(c));
    // Gdy grają Mistrzowie: pola specjalne (każde najwyżej raz na grę).
    const specials = champsGame ? [BOX, DUEL].filter((x) => !s.usedSpecials.includes(x)) : [];
    const wheel = [...allCats];
    specials.forEach((sp, i) => {
      wheel.splice(Math.round((wheel.length * (i + 1)) / (specials.length + 1)), 0, sp);
    });
    // Pole specjalne z szansą ok. 1/6 na każde; pod koniec gry koło musi w nie trafić.
    let picked = null;
    for (const sp of shuffle(specials)) if (!picked && Math.random() < 1 / 6) picked = sp;
    const left = CONFIG.rounds - s.round + 1;
    if (specials.length && specials.length >= left) picked = specials[Math.floor(Math.random() * specials.length)];
    if (!picked) picked = cats[Math.floor(Math.random() * cats.length)];

    s.special = picked === BOX ? 'box' : picked === DUEL ? 'duel' : null;
    s.duel = null;
    s.boxPrize = null;
    if (s.special) s.usedSpecials.push(picked);
    if (s.special === 'box') {
      s.category = BOX;
      s.question = null; // w skrzynce nie ma pytania
      s.options = null;
      s.correctIndex = null;
      s.hint = null;
    } else {
      // 1 na 1: pytanie z losowej kategorii; zwykła runda: z wylosowanej
      const cat = s.special === 'duel' ? cats[Math.floor(Math.random() * cats.length)] : picked;
      const inCat = free.filter((q) => q.kategoria === cat);
      const q = inCat[Math.floor(Math.random() * inCat.length)];
      s.usedQuestions.push(q.id);
      s.category = s.special === 'duel' ? `${DUEL} · ${cat}` : cat;
      s.question = q;
      this.prepareOptions();
    }
    s.questionShown = false;
    s.spin = { id: Date.now(), cats: wheel, index: wheel.indexOf(picked), endsAt: Date.now() + CONFIG.spinSec * 1000 };
    // LOSOWANIE.mp3 gra u graczy razem z kołem – kolejny krok dopiero po jego końcu
    this.soundUntil = Math.max(this.soundUntil, Date.now() + (CONFIG.soundSec.losowanie ?? 0) * 1000);
    this.say('Losowanie kategorii… 🎡');
    this.armSpin();
    this.changed();
    return null;
  }

  // Po zatrzymaniu koła: ogłoszenie kategorii i wpisowe (widoczne w polach licytacji).
  armSpin() {
    clearTimeout(this.spinTimer);
    const spin = this.state.spin;
    this.spinTimer = setTimeout(() => {
      const st = this.state;
      if (st.spin?.id !== spin.id || st.phase !== 'category') return;
      if (st.special === 'box') this.say('⬛ CZARNA SKRZYNKA! Licytujemy skrzynkę w ciemno.');
      else if (st.special === 'duel')
        this.say(
          `⚔️ 1 NA 1! Bez licytacji: każda drużyna daje ${fmt(CONFIG.duelFee)}, prowadzący dokłada ${fmt(CONFIG.duelBonus)}. ` +
            `Pytanie z kategorii: ${st.question.kategoria}.`,
        );
      else this.say(`Kategoria: ${st.category}`);
      if (st.special !== 'duel') {
        this.takeEntry();
        // została jedna drużyna – koniec gry
        if (TEAM_IDS.filter((id) => !st.teams[id].out).length < 2) return this.finishGame();
        this.say(`Wpisowe: po ${fmt(CONFIG.entryFee)} z każdego konta.`);
      }
      this.changed();
    }, Math.max(0, spin.endsAt - Date.now()));
  }

  spinning() {
    return !!this.state.spin && this.state.spin.endsAt > Date.now();
  }

  // Koniec gry po 7 rundach (albo gdy zostanie jedna drużyna): najbogatsi zostają Mistrzami,
  // a po chwili gra sama zaczyna się od nowa.
  finishGame() {
    const s = this.state;
    this.clearTimer();
    clearTimeout(this.spinTimer);
    s.phase = 'gameover';
    s.hint = null;
    const contenders = this.staffedTeams();
    if (!contenders.length) {
      this.say('Koniec gry.');
      this.changed();
      return null;
    }
    const top = Math.max(...contenders.map((t) => s.teams[t].money));
    const tied = contenders.filter((t) => s.teams[t].money === top);
    // remis: Mistrzowie bronią tytułu, inaczej decyduje los
    const best = tied.includes('champs') ? 'champs' : tied[Math.floor(Math.random() * tied.length)];
    s.winnerTeam = best;
    const winners = Object.values(s.players).filter((p) => p.team === best && p.id !== s.hostId);
    if (winners.length) this.champions.set({ ids: winners.map((p) => p.id), names: winners.map((p) => p.name) });
    if (best === 'champs') {
      this.say(`🏆 Koniec gry! Mistrzowie bronią tytułu z kwotą ${fmt(s.teams.champs.money)}!`);
    } else {
      this.say(`🏆 Koniec gry! ${teamName(best)} wygrywają z kwotą ${fmt(s.teams[best].money)} i zostają nowymi Mistrzami!`);
      // Nowi Mistrzowie przechodzą do czarnej drużyny, pokonani Mistrzowie wybierają drużynę od nowa.
      for (const p of Object.values(s.players)) if (p.team === 'champs') p.team = null;
      for (const p of winners) {
        p.team = 'champs';
        p.joinedAt = Date.now();
      }
      s.leaders.champs = s.leaders[best];
      delete s.leaders[best];
      this.ensureLeaders();
      for (const ws of this.sockets) this.sendHistory(ws);
    }
    s.restartAt = Date.now() + CONFIG.restartSec * 1000;
    this.say(`Nowa gra zacznie się za ${CONFIG.restartSec} s.`);
    this.armRestart();
    this.changed();
    return null;
  }

  armRestart() {
    clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      if (this.state.phase !== 'gameover') return;
      const err = this.startGame();
      if (err) {
        this.state.restartAt = null;
        this.say(`Nowa gra nie wystartowała: ${err}`);
        this.changed();
      }
    }, Math.max(0, this.state.restartAt - Date.now()));
  }

  // ---------- czarna skrzynka ----------

  openBox() {
    const s = this.state;
    if (s.phase !== 'box') return 'Teraz nie ma skrzynki do otwarcia.';
    const prize = CONFIG.blackBox[Math.floor(Math.random() * CONFIG.blackBox.length)];
    const team = s.teams[s.winnerTeam];
    let gain = 0;
    if (prize.pool) {
      gain = s.pool;
      s.pool = 0;
    } else {
      gain = prize.money ?? 0;
    }
    team.money += gain;
    s.boxPrize = prize.text;
    s.result = 'box';
    s.phase = 'result';
    this.sfx(gain > 0 ? (Math.random() < 0.5 ? 'good1' : 'good2') : 'fail');
    this.say(
      gain > 0
        ? `⬛ W skrzynce: ${prize.text} ${teamName(s.winnerTeam)} zyskują ${fmt(gain)}!`
        : `⬛ W skrzynce: ${prize.text} Pech! Pula ${fmt(s.pool)} przechodzi dalej.`,
    );
    this.changed();
    return null;
  }

  // ---------- 1 na 1 (kandydata z każdej drużyny wybiera lider) ----------

  startDuel() {
    const s = this.state;
    const active = this.activeTeams();
    let paid = 0;
    for (const id of TEAM_IDS) {
      const t = s.teams[id];
      t.bid = 0;
      t.out = !active.includes(id);
      if (t.out) continue;
      const fee = Math.min(CONFIG.duelFee, t.money);
      t.money -= fee;
      t.bid = fee; // widać w polach licytacji
      paid += fee;
    }
    s.pool += paid + CONFIG.duelBonus;
    s.bidsInPool = true;
    s.duel = { players: {}, locked: [], pending: null };
    s.phase = 'duel';
    s.questionShown = false;
    this.say(`⚔️ 1 na 1! Pula: ${fmt(s.pool)}. Liderzy 👑 wybierają, kto z drużyny staje do pojedynku.`);
    this.changed();
    return null;
  }

  // Lider wybiera kandydata. Gdy lider jest offline, wybrać może każdy z drużyny.
  duelPick(userId, candidateId) {
    const s = this.state;
    const p = s.players[userId];
    const c = s.players[candidateId];
    if (s.phase !== 'duel' || s.questionShown) return 'Teraz nie można wybrać gracza do pojedynku.';
    if (!p?.team || !this.activeTeams().includes(p.team)) return 'Twoja drużyna nie bierze udziału w pojedynku.';
    const leader = s.leaders[p.team];
    if (leader !== userId && this.isOnline(leader)) return 'Kandydata wybiera lider drużyny 👑.';
    if (!c || c.team !== p.team) return 'Wybierz gracza ze swojej drużyny.';
    if (s.duel.players[p.team]) return 'Wasz kandydat jest już wybrany.';
    s.duel.players[p.team] = c.id;
    this.say(`${teamName(p.team)}: do pojedynku staje ${c.name}!`);
    this.changed();
    return null;
  }

  // W trybie Auto: lider się nie zdecydował – losujemy gracza z drużyny (najlepiej online).
  autoPickDuelists() {
    const s = this.state;
    for (const team of this.activeTeams()) {
      if (s.duel.players[team]) continue;
      const pool = Object.values(s.players).filter((p) => p.team === team && p.id !== s.hostId);
      const online = pool.filter((p) => this.isOnline(p.id));
      const list = online.length ? online : pool;
      const pick = list[Math.floor(Math.random() * list.length)];
      if (pick) {
        s.duel.players[team] = pick.id;
        this.say(`${teamName(team)}: lider się nie zdecydował – do pojedynku losowo staje ${pick.name}.`);
      }
    }
    this.changed();
    return null;
  }

  duelAnswer(userId, text) {
    const s = this.state;
    const p = s.players[userId];
    if (s.phase !== 'duel' || !s.questionShown) return 'Pytanie pojedynku jeszcze nie padło.';
    if (s.duel.players[p?.team] !== userId) return 'Odpowiadają tylko gracze wybrani do pojedynku.';
    if (s.duel.locked.includes(p.team)) return 'Twoja odpowiedź była zła – teraz kolej rywali.';
    if (s.duel.pending) return 'Prowadzący ocenia odpowiedź rywala.';
    if (!text) return s.answerMode === 'abcd' ? 'Kliknij odpowiedź albo wpisz np. !B' : 'Wpisz odpowiedź po wykrzykniku.';
    if (s.answerMode === 'abcd' && s.options) {
      const i = this.parseChoice(text);
      if (i < 0) return 'Wybierz A, B, C albo D.';
      this.addChat({ uid: userId, name: p.name, team: p.team, answer: true, text: `${LETTERS[i]}) ${s.options[i]}` });
      if (i === s.correctIndex) return this.duelWin(p.team);
      s.duel.locked.push(p.team);
      this.say(`Źle! ${p.name} odpada – ${LETTERS[i]} to nie ta odpowiedź.`);
      if (s.duel.locked.length >= Object.keys(s.duel.players).length) return this.duelNoWin();
      this.changed();
      return null;
    }
    s.duel.pending = { team: p.team, text: text.slice(0, 150), by: p.name };
    this.addChat({ uid: userId, name: p.name, team: p.team, answer: true, text: s.duel.pending.text });
    this.changed();
    return null;
  }

  judgeDuel(good) {
    const s = this.state;
    if (!s.duel?.pending) return 'Nie ma odpowiedzi do oceny.';
    const team = s.duel.pending.team;
    s.duel.pending = null;
    if (good) return this.duelWin(team);
    s.duel.locked.push(team);
    this.say(`Źle! ${teamName(team)} tracą szansę w pojedynku.`);
    if (s.duel.locked.length >= Object.keys(s.duel.players).length) return this.duelNoWin();
    this.changed();
    return null;
  }

  duelWin(team) {
    const s = this.state;
    s.teams[team].money += s.pool;
    this.sfx(Math.random() < 0.5 ? 'good1' : 'good2');
    this.say(`Dobrze! Pojedynek wygrywają ${teamName(team)} i zgarniają ${fmt(s.pool)}!`);
    s.pool = 0;
    s.winnerTeam = team;
    s.result = 'good';
    s.answerEndsAt = null;
    s.phase = 'result';
    this.changed();
    return null;
  }

  duelNoWin() {
    const s = this.state;
    this.sfx('fail');
    this.say(`Nikt nie trafił! Pula ${fmt(s.pool)} przechodzi dalej.`);
    s.result = 'bad';
    s.answerEndsAt = null;
    s.phase = 'result';
    this.changed();
    return null;
  }

  // ---------- tryb Auto ----------
  // Gra prowadzi się sama, gdy prowadzący włączy Auto albo gdy prowadzącego nie ma (lub jest offline).

  autoActive() {
    const s = this.state;
    return s.auto || !s.hostId || !this.isOnline(s.hostId);
  }

  // Po każdej zmianie stanu planujemy jeden kolejny krok. Ten sam krok nie jest planowany dwa razy,
  // więc częste odświeżenia (np. nowe oferty) nie przesuwają go w nieskończoność.
  scheduleAuto() {
    const plan = this.autoActive() && this.sockets.size ? this.nextAutoStep() : null;
    if (plan && this.autoPlan?.key === plan.key) return;
    clearTimeout(this.autoPlan?.timer);
    this.autoPlan = null;
    if (!plan) return;
    const timer = setTimeout(() => {
      this.autoPlan = null;
      if (!this.autoActive()) return;
      const err = plan.run();
      if (err) {
        // np. za mało drużyn – spróbujemy ponownie za chwilę
        this.autoPlan = { key: plan.key, timer: setTimeout(() => { this.autoPlan = null; this.scheduleAuto(); }, 5000) };
      }
    }, Math.max(0, plan.delay));
    this.autoPlan = { key: plan.key, timer };
  }

  nextAutoStep() {
    const s = this.state;
    const D = CONFIG.autoDelay;
    const host = (action) => () => this.hostAction({ action });
    const key = (...parts) => [s.round, s.phase, ...parts].join('|');
    const now = Date.now();
    const afterSound = (ms) => {
      const left = this.soundLeft();
      return Math.max(ms, left ? left + 400 : 0); // nie wchodzimy w trwający dźwięk
    };
    switch (s.phase) {
      case 'category': {
        if (this.spinning()) return { key: key('spin', s.spin.id), delay: afterSound(s.spin.endsAt - now + D.bidding), run: host('start_bidding') };
        // plansza "Runda X" trwa chwilę – losujemy po niej
        const intro = (s.roundStartedAt ?? 0) + CONFIG.roundIntroSec * 1000 + 500 - now;
        if (!s.category) return { key: key('draw'), delay: afterSound(Math.max(D.draw, intro)), run: host('draw_category') };
        return { key: key('bid', s.spin?.id), delay: afterSound(D.bidding), run: host('start_bidding') };
      }
      case 'question':
        if (!s.questionShown) return { key: key('show'), delay: afterSound(D.show), run: host('show_question') };
        if (s.hint?.endsAt) return { key: key('hint', s.hint.endsAt), delay: s.hint.endsAt - now, run: () => this.hintCancel(null, true) };
        if (s.officialAnswer) {
          const ok = this.isCorrect(s.officialAnswer);
          return { key: key('judge'), delay: D.judge, run: host(ok ? 'good' : 'bad') };
        }
        if (s.answerEndsAt) return { key: key('timeout', s.answerEndsAt), delay: s.answerEndsAt - now + 500, run: () => this.autoTimeout() };
        return null;
      case 'duel': {
        if (!s.questionShown) {
          if (Object.keys(s.duel.players).length >= this.activeTeams().length)
            return { key: key('duelshow'), delay: afterSound(D.show), run: host('show_question') };
          return { key: key('duelpick'), delay: D.duelPick, run: () => this.autoPickDuelists() };
        }
        if (s.duel.pending) {
          const ok = this.isCorrect(s.duel.pending);
          return { key: key('dueljudge', s.duel.locked.length), delay: D.judge, run: () => this.judgeDuel(ok) };
        }
        if (s.answerEndsAt) return { key: key('dueltimeout', s.answerEndsAt), delay: s.answerEndsAt - now + 500, run: () => this.duelNoWin() };
        return null;
      }
      case 'box':
        return { key: key('box'), delay: afterSound(D.box), run: host('open_box') };
      case 'result':
        return { key: key('next'), delay: afterSound(D.next), run: () => this.nextRound() };
      default:
        return null; // lobby, licytacja (zamyka ją timer), koniec gry (nowa gra startuje sama)
    }
  }

  // Czas na odpowiedź minął, a drużyna nic nie podała.
  autoTimeout() {
    const s = this.state;
    if (s.phase !== 'question' || s.officialAnswer || s.hint) return null;
    this.say('⏱ Czas minął – brak odpowiedzi.');
    return this.hostAction({ action: 'bad' });
  }

  // Ocena odpowiedzi w trybie Auto: ABCD – po literze; bez odpowiedzi – porównanie tekstu.
  isCorrect(answer) {
    const s = this.state;
    if (answer.index != null) return answer.index === s.correctIndex;
    return answersMatch(answer.text, s.question?.odpowiedz ?? '');
  }

  // ---------- dźwięki ----------

  // Dźwięk u wszystkich graczy naraz (pliki w client/public/sounds).
  sfx(name) {
    const sec = CONFIG.soundSec[name] ?? 0;
    if (sec > 0) this.soundUntil = Math.max(this.soundUntil, Date.now() + sec * 1000);
    const data = JSON.stringify({ type: 'sfx', name });
    for (const ws of this.sockets) if (ws.readyState === 1) ws.send(data);
  }

  // Ile ms zostało do końca bieżącego dźwięku.
  soundLeft() {
    return Math.max(0, this.soundUntil - Date.now());
  }

  // ---------- kanały głosowe (tryb głosowy) ----------
  // split: każdy gracz na kanał swojej drużyny; join: wszyscy na kanał ogólny.
  async moveVoice(kind) {
    const s = this.state;
    if (!this.voice?.ready) return 'Bot nie jest skonfigurowany – uzupełnij dane bota w .env.';
    if (this.voiceBusy) return 'Przenoszę graczy, chwila…';
    const targets = [];
    for (const p of Object.values(s.players)) {
      if (!p.discord) continue; // gracze z trybu testowego nie są na Discordzie
      if (kind === 'split') {
        if (p.team && p.id !== s.hostId && this.voice.channels[p.team]) targets.push([p, this.voice.channels[p.team]]);
      } else {
        targets.push([p, this.voice.channels.main]);
      }
    }
    if (!targets.length) return 'Nie ma kogo przenieść.';
    this.voiceBusy = true;
    this.say(kind === 'split' ? 'Narada! Drużyny przechodzą na swoje kanały głosowe…' : 'Wszyscy wracają na kanał ogólny…');
    let moved = 0;
    const notInVoice = [];
    try {
      for (const [p, channelId] of targets) {
        const r = await this.voice.move(p.id, channelId);
        if (r === 'ok') moved++;
        else if (r === 'not_in_voice') notInVoice.push(p.name);
      }
    } finally {
      this.voiceBusy = false;
    }
    let text = `Przeniesiono graczy: ${moved}.`;
    if (notInVoice.length) text += ` Nie są na kanale głosowym: ${notInVoice.join(', ')}.`;
    if (moved + notInVoice.length < targets.length) text += ' Części nie udało się przenieść – sprawdź GUILD_ID i uprawnienia bota.';
    this.say(text);
    this.changed();
    return null;
  }
}
