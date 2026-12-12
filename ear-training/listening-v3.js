(() => {
  'use strict';
  const find = id => document.getElementById(id);
  const panel = find('listening');
  const launch = find('show-listening');
  const heroLaunch = find('start-listening');
  const toggle = find('listening-toggle');
  const resetButton = find('listening-reset');
  const previousButton = find('listening-previous');
  const nextButton = find('listening-next');
  const modeSelect = find('listening-mode');
  const orderSelect = find('listening-order');
  const orderField = find('listening-order-field');
  const status = find('listening-status');
  const position = find('listening-position');
  const details = find('listening-text');
  const listeningCue = document.createElement('p');
  listeningCue.className = 'cue';
  listeningCue.id = 'listening-cue';
  listeningCue.hidden = true;
  details.append(listeningCue);
  details.querySelector('summary').textContent = 'いまの例文・日本語訳・音のコツを見る';
  const credits = find('listening-en-credit');
  const vocabulary = find('listening-vocabulary');
  const wordNotes = {
    '12': 'kettle＝やかん、（電気）ケトル ／ put the kettle on＝お湯を沸かす',
    '20': 'it worked＝うまくいった',
    '22': 'be out of ～＝〜を切らしている',
    '25': 'sort of＝なんとなく・ちょっと',
    '29': 'the good ones＝いいもの（ones は前に出たものを指します）',
    '30': 'I’ve got to run.＝もう行かなくちゃ',
    '34': 'as far as I know＝私の知る限り',
    '36': 'and things like that＝〜とか、そういうもの',
    '37': 'a couple of＝2つほど',
    '44': 'my phone was dead＝スマホの充電が切れていた',
    '47': 'a bit of＝少しの',
    '49': 'Give me a second.＝ちょっと待って'
  };
  const dataset = { review: coffeeReviewSamples, practice: samples.filter(item => !isReview(item.id)) };
  dataset.all = [...dataset.review, ...dataset.practice];
  const urls = { review: './listening-ja-review-v1.json', practice: './listening-ja-practice-v1.json' };
  const packs = new Map();
  let context;
  let current = null;

  function chooseOrder(items, shuffle) {
    const copy = [...items];
    if (shuffle) {
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
    }
    return copy;
  }

  function paint(message) {
    orderField.hidden = modeSelect.value === 'all';
    const phase = current?.phase;
    const total = current?.items.length ?? dataset[modeSelect.value].length;
    const item = current?.items[current.index];
    position.textContent = phase === 'done' ? total + ' / ' + total + ' 問' :
      (item ? current.index + 1 : 0) + ' / ' + total + ' 問';
    status.textContent = message;
    toggle.disabled = phase === 'loading';
    toggle.textContent = phase === 'playing' ? '一時停止' :
      phase === 'paused' || phase === 'error' ? '再開' :
      phase === 'done' ? 'もう一周する' : '▶ 再生する';
    resetButton.disabled = !current;
    previousButton.disabled = !current || phase === 'loading' || current.index === 0;
    nextButton.disabled = !current || phase === 'loading' || current.index >= total - 1;
    find('listening-en').textContent = item?.en || '';
    find('listening-ja').textContent = current?.pack?.[item?.id]?.ja || '';
    const words = item && wordNotes[item.id];
    vocabulary.textContent = words ? '単語・表現の意味：' + words : '';
    vocabulary.hidden = !words;
    const cue = item?.cue?.trim();
    listeningCue.textContent = cue ? '音のコツ：' + cue : '';
    listeningCue.hidden = !cue;
    details.hidden = !item || !current.pack;
    credits.textContent = !item ? '英語：公開中の練習用音声' : item.recordingBy === 'shogo' ? '英語：しょうご本人の録音' :
      '英語：OpenAIのAI合成音声';
    if (item?.recordingBy === 'ondoku') {
      const link = document.createElement('a');
      link.href = 'https://ondoku3.com/ja/';
      link.textContent = '音読さん';
      credits.textContent = '英語：';
      credits.append(link);
    }
  }

  function stopNode(run) {
    if (!run.node) return;
    const node = run.node;
    run.node = null;
    node.onended = null;
    node.stop();
    node.disconnect();
  }

  function selectionMessage() {
    return modeSelect.value === 'all' ? '全50問をシャッフルして再生します。' : '再生する範囲と順番を選んでください。';
  }

  function reset(message = selectionMessage()) {
    if (current) {
      const old = current;
      current = null;
      old.abort.abort();
      stopNode(old);
    }
    details.open = false;
    paint(message);
  }

  function pause(message = '一時停止中です。') {
    const run = current;
    if (!run || run.phase !== 'playing') return;
    run.offset = Math.min(run.buffer.duration, Math.max(0, context.currentTime - run.startedAt));
    run.phase = 'paused';
    stopNode(run);
    paint(message);
  }

  function moveQuestion(step) {
    const run = current;
    if (!run || run.phase === 'loading') return;
    const target = run.index + step;
    if (target < 0 || target >= run.items.length) return;

    const wasPlaying = run.phase === 'playing';
    stopNode(run);
    run.index = target;
    run.offset = 0;
    run.buffer = null;
    run.next = null;

    if (wasPlaying) {
      void playQuestion(run);
    } else {
      run.phase = 'paused';
      paint('一時停止中です。「再開」でこの問題の最初から聞けます。');
    }
  }

  async function loadPack(mode, signal) {
    if (packs.has(mode)) return packs.get(mode);

    let result;
    if (mode === 'all') {
      const [review, practice] = await Promise.all([
        loadPack('review', signal), loadPack('practice', signal)
      ]);
      result = { ...review, ...practice };
    } else {
      const response = await fetch(urls[mode], { signal });
      if (!response.ok) throw new Error('audio pack unavailable');
      result = await response.json();
    }

    const expected = dataset[mode];
    if (Object.keys(result).length !== expected.length ||
        !expected.every(x => typeof result[x.id]?.mp3 === 'string' && typeof result[x.id]?.ja === 'string')) {
      throw new Error('audio pack does not match questions');
    }
    packs.set(mode, result);
    return result;
  }

  function decode(base64) {
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    return context.decodeAudioData(bytes.buffer);
  }

  async function buildSet(run, index) {
    const question = run.items[index];
    const [en, ja] = await Promise.all([
      decode(question.file.split(',', 2)[1]), decode(run.pack[question.id].mp3)
    ]);
    const channels = Math.max(en.numberOfChannels, ja.numberOfChannels);
    const silence = Math.round(context.sampleRate * 1.5);
    const jaStart = en.length + silence;
    const repeatStart = jaStart + ja.length;
    const track = context.createBuffer(channels, repeatStart + en.length, context.sampleRate);
    for (let channel = 0; channel < channels; channel++) {
      const english = en.getChannelData(channel % en.numberOfChannels);
      const japanese = ja.getChannelData(channel % ja.numberOfChannels);
      const target = track.getChannelData(channel);
      target.set(english);
      target.set(japanese, jaStart);
      target.set(english, repeatStart);
    }
    return track;
  }

  function prepareNext(run) {
    const nextIndex = run.index + 1;
    if (nextIndex >= run.items.length || run.next) return;
    run.next = buildSet(run, nextIndex).then(buffer => ({ buffer }), error => ({ error }));
  }

  function playBuffer(run) {
    const node = context.createBufferSource();
    node.buffer = run.buffer;
    node.connect(context.destination);
    run.node = node;
    run.phase = 'playing';
    run.startedAt = context.currentTime - run.offset;
    node.onended = () => {
      if (current !== run || run.node !== node) return;
      node.disconnect();
      run.node = null;
      run.index++;
      run.offset = 0;
      run.buffer = null;
      if (run.index === run.items.length) {
        run.phase = 'done';
        paint('1周の再生が終わりました。');
      } else {
        void playQuestion(run);
      }
    };
    node.start(0, run.offset);
    paint('再生中');
    prepareNext(run);
  }

  async function playQuestion(run) {
    run.phase = 'loading';
    paint('音声を準備しています。');
    try {
      if (!run.pack) run.pack = await loadPack(run.mode, run.abort.signal);
      if (current !== run) return;
      if (!run.buffer) {
        const pending = run.next;
        run.next = null;
        const prefetched = pending && await pending;
        run.buffer = prefetched?.buffer || await buildSet(run, run.index);
      }
      if (current !== run) return;
      if (context.state !== 'running') {
        run.phase = 'paused';
        paint('再生が中断されました。「再開」を押してください。');
        return;
      }
      playBuffer(run);
    } catch {
      if (current !== run) return;
      run.phase = 'error';
      paint('音声を読み込めませんでした。「再開」で再試行できます。');
    }
  }

  async function startOrResume() {
    if (!context) {
      context = new (window.AudioContext || window.webkitAudioContext)();
      context.addEventListener('statechange', () => {
        if (context.state !== 'running') pause('再生が中断されました。「再開」を押してください。');
      });
    }
    if (!current || current.phase === 'done') {
      const mode = modeSelect.value;
      current = { mode, items: chooseOrder(dataset[mode], mode === 'all' || orderSelect.value === 'shuffle'),
        index: 0, offset: 0, abort: new AbortController(), phase: 'loading', next: null };
    }
    const run = current;
    run.phase = 'loading';
    paint('音声を準備しています。');
    try {
      // Resume directly from the tap before fetching or decoding audio, for mobile browsers.
      await context.resume();
    } catch {
      if (current === run) {
        run.phase = 'error';
        paint('音声を開始できませんでした。「再開」を押してください。');
      }
      return;
    }
    if (current === run) await playQuestion(run);
  }

  function hide() {
    if (panel.hidden) return;
    reset();
    panel.hidden = true;
    launch.setAttribute('aria-pressed', 'false');
    heroLaunch.setAttribute('aria-expanded', 'false');
  }

  function openListening(scrollToPanel = false) {
    if (panel.hidden) {
      showMode(false);
      find('catalogue').hidden = true;
      find('show-list').setAttribute('aria-pressed', 'false');
      launch.setAttribute('aria-pressed', 'true');
      heroLaunch.setAttribute('aria-expanded', 'true');
      panel.hidden = false;
      paint(selectionMessage());
    } else if (!scrollToPanel) {
      return;
    }

    modeSelect.focus({ preventScroll: scrollToPanel });
    if (scrollToPanel) {
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      panel.scrollIntoView({ behavior, block: 'start' });
    }
  }

  if (!(window.AudioContext || window.webkitAudioContext)) return;
  launch.hidden = false;
  heroLaunch.hidden = false;
  launch.addEventListener('click', () => openListening());
  heroLaunch.addEventListener('click', () => openListening(true));
  window.addEventListener('ear-training:hide-listening', hide);
  toggle.addEventListener('click', () => {
    if (current?.phase === 'playing') pause();
    else if (current?.phase !== 'loading') void startOrResume();
  });
  resetButton.addEventListener('click', () => reset('停止しました。'));
  previousButton.addEventListener('click', () => moveQuestion(-1));
  nextButton.addEventListener('click', () => moveQuestion(1));
  for (const select of [modeSelect, orderSelect]) {
    select.addEventListener('change', () => reset('選び直しました。「再生する」を押してください。'));
  }
})();
