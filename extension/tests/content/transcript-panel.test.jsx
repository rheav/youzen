import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import Panel from '../../src/content/transcript/Panel.jsx';
import { PLACED_EVENT } from '../../src/content/transcript/placement.js';

const CUES = {
  v1: [
    { start: 0, end: 2, text: 'Hello there.' },
    { start: 2, end: 4, text: 'Second phrase here.' },
    { start: 4, end: 6, text: 'Another phrase.' },
  ],
  v2: [{ start: 0, end: 3, text: 'Brand new video.' }],
};
const track = { lang: 'en', label: 'English', auto: true, params: { kind: 'asr', name: null, variant: null } };

function setup({ tracks = [track], host } = {}) {
  let videoId = 'v1';
  const video = new EventTarget();
  video.currentTime = 0;
  let ad = false;
  const source = {
    getPlayer: vi.fn(async (id) => ({ videoId: id, title: 'My: video', tracks, translations: [{ code: 'pt', label: 'Portuguese' }] })),
    loadTrack: vi.fn(async (id) => ({ cues: CUES[id] })),
    isAdShowing: () => ad,
    resetAttempts: vi.fn(),
  };
  const listeners = new Set();
  const store = {};
  const ch = {
    storage: {
      local: {
        get: (_k, cb) => cb({ ...store }),
        set: vi.fn((items) => Object.assign(store, items)),
        remove: (_k, cb) => cb?.(),
      },
      onChanged: {
        addListener: (fn) => listeners.add(fn),
        removeListener: (fn) => listeners.delete(fn),
      },
    },
  };
  const setStorage = (patch) =>
    act(() => {
      const changes = {};
      for (const [k, v] of Object.entries(patch)) {
        changes[k] = { oldValue: store[k], newValue: v };
        store[k] = v;
      }
      for (const fn of listeners) fn(changes, 'local');
    });
  const onClose = vi.fn();
  const utils = render(
    <Panel source={source} doc={document} ch={ch} host={host} getVideoId={() => videoId} getVideo={() => video} onClose={onClose} />,
  );
  const tick = (t) =>
    act(() => {
      video.currentTime = t;
      video.dispatchEvent(new Event('timeupdate'));
    });
  return { ...utils, source, video, onClose, tick, setStorage, setVideo: (id) => (videoId = id), setAd: (v) => (ad = v) };
}

describe('transcript panel', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
  });

  it('renders blocks and marks the active cue yellow', async () => {
    const { tick, video, container } = setup();
    // Start mid-cue: the panel reads currentTime as soon as its listener attaches,
    // so the test never races the effect that subscribes to timeupdate.
    video.currentTime = 2.5;
    await waitFor(() => expect(container.querySelector('.ph.say')?.textContent).toBe('Second phrase here.'));
    expect(container.querySelector('.row.now')).not.toBeNull();
    tick(4.5);
    expect(container.querySelector('.ph.say').textContent).toBe('Another phrase.');
  });

  it('clicking a phrase seeks the video', async () => {
    const { video } = setup();
    fireEvent.click(await screen.findByText('Another phrase.'));
    expect(video.currentTime).toBe(4);
  });

  it('search highlights matches and counts n of m', async () => {
    const { container } = setup();
    await screen.findByText('Hello there.');
    fireEvent.click(screen.getByLabelText('Search (Ctrl+F)'));
    fireEvent.change(screen.getByLabelText('Search the transcript'), { target: { value: 'PHRASE' } });
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(container.querySelectorAll('mark')).toHaveLength(2);
    expect(container.querySelector('mark.cur').textContent).toBe('phrase');
    fireEvent.keyDown(screen.getByLabelText('Search the transcript'), { key: 'Enter' });
    expect(screen.getByText('2 of 2')).toBeTruthy();
  });

  it('Esc closes search', async () => {
    setup();
    await screen.findByText('Hello there.');
    fireEvent.click(screen.getByLabelText('Search (Ctrl+F)'));
    fireEvent.keyDown(screen.getByLabelText('Search the transcript'), { key: 'Escape' });
    expect(screen.queryByLabelText('Search the transcript')).toBeNull();
  });

  it('copy writes buildTxt output to the clipboard', async () => {
    setup();
    await screen.findByText('Hello there.');
    await act(async () => fireEvent.click(screen.getByText('Copy')));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('0:00\nHello there. Second phrase here. Another phrase.');
    expect(await screen.findByText('Copied')).toBeTruthy();
  });

  it('resets when videoId changes', async () => {
    const { setVideo, source } = setup();
    await screen.findByText('Hello there.');
    setVideo('v2');
    expect(await screen.findByText('Brand new video.')).toBeTruthy();
    expect(screen.queryByText('Hello there.')).toBeNull();
    await waitFor(() => expect(source.getPlayer).toHaveBeenCalledWith('v2'));
    // Never asks for the new video with the old video's track.
    for (const [id, t] of source.loadTrack.mock.calls) expect(t.videoId).toBe(id);
  });

  it('shows No transcript for this video on noCaptions', async () => {
    const { source } = setup({ tracks: [] });
    expect(await screen.findByText('No transcript for this video')).toBeTruthy();
    expect(source.loadTrack).not.toHaveBeenCalled();
  });

  it('close button calls onClose', async () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByLabelText('Close transcript'));
    expect(onClose).toHaveBeenCalled();
  });

  it('sets the floating glass darkness from storage, live', async () => {
    const { container, setStorage } = setup();
    await screen.findByText('Hello there.');
    const root = container.querySelector('.yz-root');
    expect(root.style.getPropertyValue('--yz-glass')).toBe('0.44');
    setStorage({ transcriptGlassDarkness: 80 });
    expect(root.style.getPropertyValue('--yz-glass')).toBe('0.8');
  });

  it('toggles dynamic color leak glow live when transcriptColorLeak changes', async () => {
    document.documentElement.setAttribute('dark', '');
    const { container, setStorage } = setup();
    await screen.findByText('Hello there.');
    expect(container.querySelector('.light > i.is-on')).not.toBeNull();

    setStorage({ transcriptColorLeak: false });
    expect(container.querySelector('.light > i.is-on')).toBeNull();

    setStorage({ transcriptColorLeak: true });
    expect(container.querySelector('.light > i.is-on')).not.toBeNull();
  });

  // Regression (v1.5.0): YouTube's layout changes move the panel's host element, and a moved
  // element loses its scroll position. The list sat at the top, and once the user had scrolled
  // (Follow off) it stayed there for the rest of the video.
  it('keeps the user\'s scroll position when the host is moved (Follow off)', async () => {
    const host = document.createElement('div');
    const { container } = setup({ host });
    await screen.findByText('Hello there.');
    const list = container.querySelector('.list');
    fireEvent.wheel(list);
    list.scrollTop = 420;
    fireEvent.scroll(list);
    list.scrollTop = 0; // what a DOM move does
    act(() => host.dispatchEvent(new Event(PLACED_EVENT)));
    expect(list.scrollTop).toBe(420);
  });

  it('a scroll caused by the list changing size (browser clamping) is not taken as the user\'s position', async () => {
    const host = document.createElement('div');
    const { container } = setup({ host });
    await screen.findByText('Hello there.');
    const list = container.querySelector('.list');
    let height = 572;
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => height });
    fireEvent.wheel(list);
    list.scrollTop = 2000;
    fireEvent.scroll(list);
    fireEvent.scroll(list);
    // Leaving theater: YouTube first stretches the old slot, the list no longer scrolls → 0.
    height = 10072;
    list.scrollTop = 0;
    fireEvent.scroll(list);
    height = 572; // index.js moves the host into its new slot
    act(() => host.dispatchEvent(new Event(PLACED_EVENT)));
    expect(list.scrollTop).toBe(2000);
  });

  it('puts the position back once the list settles at its new size (entering fullscreen)', async () => {
    const observers = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb) {
          this.cb = cb;
          observers.push(this);
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      const host = document.createElement('div');
      const { container } = setup({ host });
      await screen.findByText('Hello there.');
      const list = container.querySelector('.list');
      fireEvent.wheel(list);
      list.scrollTop = 2000;
      fireEvent.scroll(list);
      fireEvent.scroll(list);
      list.scrollTop = 0; // moved while the fullscreen layout was still settling: clamped
      act(() => observers.forEach((o) => o.cb([])));
      expect(list.scrollTop).toBe(2000);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('re-centres the current line right away when the host is moved while following', async () => {
    const host = document.createElement('div');
    const { container, video } = setup({ host });
    video.currentTime = 4.5;
    await waitFor(() => expect(container.querySelector('.row.now')).not.toBeNull());
    const list = container.querySelector('.list');
    list.scrollTo = vi.fn();
    act(() => host.dispatchEvent(new Event(PLACED_EVENT)));
    expect(list.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }));
  });

  it('an ad does not move the current line (its clock is not the video\'s)', async () => {
    const { container, tick, setAd } = setup();
    await screen.findByText('Hello there.');
    tick(4.5);
    expect(container.querySelector('.ph.say').textContent).toBe('Another phrase.');
    setAd(true);
    tick(0.5);
    expect(container.querySelector('.ph.say').textContent).toBe('Another phrase.');
    setAd(false);
    tick(2.5);
    expect(container.querySelector('.ph.say').textContent).toBe('Second phrase here.');
  });

  it('makes Follow stand out once the user scrolls away, and resumes on click', async () => {
    const { container } = setup();
    await screen.findByText('Hello there.');
    const btn = screen.getByTitle('Follow the video');
    expect(btn.classList.contains('resume')).toBe(false);
    fireEvent.wheel(container.querySelector('.list'));
    const off = screen.getByTitle('Back to the line being spoken');
    expect(off.getAttribute('aria-pressed')).toBe('false');
    expect(off.classList.contains('resume')).toBe(true);
    fireEvent.click(off);
    expect(screen.getByTitle('Follow the video').getAttribute('aria-pressed')).toBe('true');
  });

  it('A−/A+ in the ⋯ menu change the text size live, within 80–160%', async () => {
    const { container, setStorage } = setup();
    await screen.findByText('Hello there.');
    const root = container.querySelector('.yz-root');
    expect(root.style.getPropertyValue('--yz-text')).toBe('1');
    fireEvent.click(screen.getByLabelText('More'));
    fireEvent.click(screen.getByLabelText('Larger text'));
    expect(root.style.getPropertyValue('--yz-text')).toBe('1.1');
    expect(screen.getByText('110%')).toBeTruthy();
    setStorage({ transcriptFontSize: 160 }); // e.g. from the side panel
    expect(root.style.getPropertyValue('--yz-text')).toBe('1.6');
    expect(screen.getByLabelText('Larger text').disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Smaller text'));
    expect(root.style.getPropertyValue('--yz-text')).toBe('1.5');
  });
});
