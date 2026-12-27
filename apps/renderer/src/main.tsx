import '@lumora/display/style.css';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { connect } from './connection.ts';
import { Freshness } from './freshness.ts';
import { Playback } from './playback.ts';
import { Reporter } from './reporter.ts';
import './style.css';

/** Deadlines also hold while the browser draws no frames. */
const CHECK_MS = 100;

const root = createRoot(document.getElementById('root')!);
const freshness = new Freshness();
const reporter = new Reporter();
const playback = new Playback((report) => reporter.outcome(report));

/** Sequence of a state that could not be rendered. */
let crashed: number | null = null;
let rendered: unknown[] = [];

/** Brings the screen in line with the newest state and the time. */
function update(at: number) {
  const fresh = freshness.current(at);
  const state = fresh?.sequence === crashed ? null : fresh;
  playback.follow(state, at);

  const { locale } = freshness;
  const { picture } = playback;
  const second = Math.floor(freshness.instant(at) / 1000);
  const next = [state, locale, picture, state && second];
  if (next.every((value, index) => value === rendered[index])) return state;
  rendered = next;

  if (locale) document.documentElement.lang = locale;
  flushSync(() => {
    root.render(
      <App
        state={state}
        locale={locale}
        instant={second * 1000}
        picture={picture}
        onCrash={() => {
          crashed = state?.sequence ?? null;
        }}
      />,
    );
  });
  return state;
}

function frame() {
  // The time that a frame callback receives can be earlier than the last check.
  const at = performance.now();
  playback.frame(at);
  const state = update(at);
  reporter.frame(at, {
    sequence: state?.sequence ?? null,
    playId: null,
    playedMs: 0,
    ...playback.progress,
  });
  requestAnimationFrame(frame);
}

// Otherwise a weight or accent loads only when it first appears.
for (const face of document.fonts) void face.load();

update(performance.now());
setInterval(() => update(performance.now()), CHECK_MS);
requestAnimationFrame(frame);
connect((data) => {
  const at = performance.now();
  freshness.receive(data, at);
  update(at);
});
