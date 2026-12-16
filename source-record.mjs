export function speechChunks(text) {
  const chunks = [];
  let remaining = text.trim();
  while (remaining) {
    let end = Math.min(220, remaining.length);
    if (end < remaining.length) {
      const space = remaining.lastIndexOf(' ', end);
      if (space > 100) end = space;
    }
    chunks.push(remaining.slice(0, end));
    remaining = remaining.slice(end).trimStart();
  }
  return chunks;
}

export function createReadAloud({
  synthesis = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance
} = {}) {
  let version = 0;
  let current = null;
  function stop() {
    version++;
    if (synthesis) synthesis.cancel();
    current?.onState('stopped');
    current = null;
  }
  return {
    supported: Boolean(synthesis && Utterance),
    stop,
    play(text, onState) {
      stop();
      if (!synthesis || !Utterance) throw new Error('Read-aloud is not supported in this browser.');
      if (synthesis.paused) synthesis.resume();
      const chunks = speechChunks(text);
      if (!chunks.length) throw new Error('No saved text is available to read aloud.');
      const activeVersion = version;
      current = { onState };
      let index = 0;
      function next() {
        if (activeVersion !== version) return;
        if (index === chunks.length) {
          current = null;
          onState('finished');
          return;
        }
        const utterance = new Utterance(chunks[index++]);
        // Keep a reference while speaking; some browser speech engines otherwise drop callbacks.
        current.utterance = utterance;
        utterance.onend = next;
        utterance.onerror = event => {
          if (activeVersion !== version) return;
          stop();
          onState(`Read-aloud failed (${event.error || 'speech engine error'}). Try again or read the saved text.`);
        };
        synthesis.speak(utterance);
      }
      onState('playing');
      try { next(); } catch (error) { stop(); throw error; }
    },
    pause() {
      if (current) { synthesis.pause(); current.onState('paused'); }
    },
    resume() {
      if (current) { synthesis.resume(); current.onState('playing'); }
    }
  };
}

const readAloud = createReadAloud();
export const stopReadAloud = () => readAloud.stop();

export function sourceRecord({ postId, load, isCurrent, speech = readAloud,
  document = globalThis.document }) {
  const node = (tag, text) => {
    const result = document.createElement(tag);
    if (text !== undefined) result.textContent = text;
    return result;
  };
  const panel = node('details');
  panel.className = 'source-record';
  const heading = node('summary', 'Read, listen, or view saved source');
  const status = node('p');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const content = node('div');
  panel.append(heading, status, content);
  let loaded = false, loading = false, ownsPlayback = false;
  function button(label, action) {
    const result = node('button', label);
    result.type = 'button';
    result.className = 'text-button';
    result.addEventListener('click', action);
    return result;
  }
  function download(text, type, extension) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = node('a');
    link.href = url;
    link.download = `post-${postId}.${extension}`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  panel.addEventListener('toggle', async () => {
    if (!panel.open) {
      if (ownsPlayback) speech.stop();
      return;
    }
    if (loaded || loading) return;
    loading = true;
    status.textContent = 'Loading saved source...';
    try {
      const { archive, compressed_bytes: bytes } = await load(postId);
      if (!isCurrent()) return;
      loaded = true;
      status.textContent = '';
      content.append(node('h3', archive.title));
      const provenance = archive.status === 'captured'
        ? `Source captured ${archive.captured_at}.`
        : archive.status === 'unavailable'
          ? `Original page not captured: ${archive.error}. Only the submitted text is preserved (saved ${archive.captured_at}).`
          : `Submitted text saved ${archive.captured_at}; no source URL was supplied.`;
      content.append(node('p', `${provenance} Stored size: ${(bytes / 1024).toFixed(1)} KiB (compressed).`));
      content.append(node('p', 'Main points (automatically selected excerpts, not a fact-check):'),
        node('p', archive.summary));
      const reader = node('details');
      reader.append(node('summary', 'Read saved text'));
      const text = node('pre', archive.text);
      text.className = 'source-reader-text';
      reader.append(text);
      content.append(reader);
      const textFile = `${archive.title}\nSource: ${archive.source_url || 'Submitted text'}\n` +
        `Saved: ${archive.captured_at}\nStatus: ${archive.status}\n` +
        `${archive.error ? `Capture limitation: ${archive.error}\n` : ''}` +
        `\nMAIN POINTS (extractive)\n${archive.summary}\n\nSAVED TEXT\n${archive.text}\n`;
      content.append(button('Download text file', () => download(textFile, 'text/plain;charset=utf-8', 'txt')));
      const playback = node('p');
      playback.setAttribute('role', 'status');
      const pause = button('Pause', () => speech.pause());
      const resume = button('Resume', () => speech.resume());
      const stop = button('Stop', () => speech.stop());
      pause.disabled = resume.disabled = stop.disabled = true;
      const onState = state => {
        ownsPlayback = ['playing', 'paused'].includes(state);
        playback.textContent = ({ playing: 'Reading aloud.', paused: 'Paused.',
          stopped: 'Stopped.', finished: 'Finished reading.' })[state] || state;
        pause.disabled = state !== 'playing';
        resume.disabled = state !== 'paused';
        stop.disabled = !['playing', 'paused'].includes(state);
      };
      function play(value) {
        try { speech.play(value, onState); } catch (error) { onState(error.message); }
      }
      const listenSummary = button('Listen to main points', () => play(archive.summary));
      const listenText = button('Listen to saved text', () => play(archive.text));
      listenSummary.disabled = listenText.disabled = !speech.supported;
      content.append(listenSummary, listenText, pause, resume, stop, playback);
      content.append(node('p', speech.supported
        ? 'Read-aloud uses your browser or device speech engine; no audio file is stored.'
        : 'Read-aloud is unavailable in this browser. You can still read or download the text.'));
      if (archive.status === 'captured') {
        const snapshot = node('details');
        snapshot.append(node('summary', 'View frozen source snapshot'));
        const frame = node('iframe');
        frame.title = `Frozen snapshot of ${archive.title}`;
        frame.setAttribute('sandbox', '');
        frame.setAttribute('referrerpolicy', 'no-referrer');
        frame.loading = 'lazy';
        frame.srcdoc = archive.html;
        snapshot.append(node('p', 'Static, text-focused capture. Scripts, images, styles, and external requests are removed to minimize storage. This is not a pixel-identical screenshot.'), frame,
          button('Download frozen snapshot', () => download(archive.html, 'text/html;charset=utf-8', 'html')));
        content.append(snapshot);
      }
    } catch (error) {
      if (isCurrent()) status.textContent = `Could not load saved source: ${error.message} Close and reopen to retry.`;
    } finally {
      loading = false;
    }
  });
  return panel;
}
