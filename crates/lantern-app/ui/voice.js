// Audio stays in memory. An outstanding request belongs only to its original draft.
window.createDictation = function (input, notify) {
  const byId = id => document.getElementById(id);
  const mic = byId('micBtn'), send = byId('sendBtn');
  const label = byId('voiceLabel'), clock = byId('voiceTime');
  const t = key => I18N.t(key);
  let current = null, generating = false;

  function render() {
    const recording = current?.phase === 'recording';
    mic.disabled = generating || (!!current && !recording);
    mic.setAttribute('aria-pressed', String(recording));
    mic.title = t(recording ? 'voice.stop' : 'voice.start');
    mic.setAttribute('aria-label', mic.title);
    byId('voiceBar').hidden = !current;
    byId('cancelVoice').title = t('dlg.cancel');
    byId('cancelVoice').setAttribute('aria-label', t('dlg.cancel'));
    label.textContent = current ? t('voice.' + current.phase) : '';
    if (!recording) clock.textContent = '';
    send.disabled = !!current;
    window.lanternTalk?.recordState(current?.phase);
  }

  function release(session) {
    clearInterval(session.timer);
    if (session.recorder?.state === 'recording') session.recorder.stop();
    session.stream?.getTracks().forEach(track => track.stop());
  }

  function cancel() {
    if (!current) return;
    const session = current;
    current = null;
    release(session);
    render();
  }

  function fail(session, key) {
    if (current !== session) return;
    cancel();
    notify(t(key), true);
  }

  async function decode(chunks) {
    const audio = new Blob(chunks);
    if (!audio.size) throw new Error('voice.invalid');
    const context = new OfflineAudioContext(1, 1, 16000);
    const decoded = await context.decodeAudioData(await audio.arrayBuffer());
    const samples = decoded.getChannelData(0).subarray(0, 90 * 16000);
    if (samples.length < 4000) throw new Error('voice.invalid');
    const pcm = new Int16Array(samples.length);
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      pcm[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768)));
      peak = Math.max(peak, Math.abs(pcm[i]));
    }
    if (peak < 100) throw new Error('voice.silent');
    return new Uint8Array(pcm.buffer);
  }

  async function finish(session) {
    if (session !== current) return;
    release(session);
    session.phase = 'working';
    render();
    try {
      const bytes = await decode(session.chunks);
      if (session !== current) return;
      const text = (await Bridge.dictate(bytes)).trim();
      if (session !== current) return;
      if (!text) throw new Error('voice.silent');
      if (window.lanternTalk?.active()) { cancel(); await window.lanternTalk.transcript(text); return; }
      // Keep any text the person typed while waiting. Never submit automatically.
      const pos = input.selectionEnd;
      const before = input.value.slice(0, pos), after = input.value.slice(pos);
      const left = /\S$/.test(before) ? ' ' : '';
      const right = /^\w/.test(after) ? ' ' : '';
      input.setRangeText(left + text + right, pos, pos, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      cancel();
      input.focus();
    } catch (error) {
      const key = String(error?.message || error);
      fail(session, key.startsWith('voice.') ? key : 'voice.failed');
    }
  }

  function stop() {
    if (current?.phase !== 'recording') return;
    current.phase = 'working';
    release(current);
    render();
  }

  async function toggle() {
    if (current) return stop();
    if (generating) return;
    const session = { phase: 'request', chunks: [] };
    current = session;
    render();
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        return fail(session, 'voice.unavailable');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
      session.stream = stream;
      if (current !== session) return release(session);
      const recorder = new MediaRecorder(stream);
      session.recorder = recorder;
      recorder.ondataavailable = e => { if (session === current && e.data.size) session.chunks.push(e.data); };
      recorder.onstop = () => finish(session);
      recorder.onerror = () => fail(session, 'voice.unavailable');
      stream.getAudioTracks()[0].onended = () => fail(session, 'voice.unavailable');
      recorder.start();
      session.phase = 'recording';
      const started = performance.now();
      clock.textContent = '0:00';
      session.timer = setInterval(() => {
        const elapsed = Math.floor((performance.now() - started) / 1000);
        clock.textContent = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0');
        if (elapsed >= 90) stop();
      }, 250);
      render();
    } catch (error) {
      fail(session, error.name === 'NotAllowedError' ? 'voice.denied' : 'voice.unavailable');
    }
  }

  mic.onclick = toggle;
  byId('cancelVoice').onclick = cancel;
  window.addEventListener('pagehide', cancel);
  render();
  return { cancel, render, toggle, active: () => !!current, setGenerating(on) { generating = on; render(); } };
};
