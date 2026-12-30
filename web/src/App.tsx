import { useEffect, useState, type ReactNode } from 'react';
import { sourceFromQuery, sourceQuery, type Source } from './live/source';
import knight from './pieces/wN.svg';
import { Analyse } from './views/Analyse';
import { Play } from './views/Play';
import { Train } from './views/Train';
import { Watch } from './views/Watch';

// The page is chosen by the query string: nothing to play nf3, `?train` (with
// `=<course>&line=<line>`) for the trainer, `?analyse` (with `=<id>` for a
// saved game) to go over finished games, anything in live/source.ts to watch
// a game.
type Route =
  | { page: 'play' }
  | { page: 'train'; course?: string; line?: string }
  | { page: 'analyse'; id?: string }
  | { page: 'watch'; source: Source };

function routeFrom(search: string): Route {
  const q = new URLSearchParams(search);
  if (q.has('train')) return { page: 'train', course: q.get('train') || undefined, line: q.get('line') || undefined };
  if (q.has('analyse')) return { page: 'analyse', id: q.get('analyse') || undefined };
  const source = sourceFromQuery(search);
  return source ? { page: 'watch', source } : { page: 'play' };
}

function hrefFor(route: Route): string {
  switch (route.page) {
    case 'play':
      return '/';
    case 'train': {
      const q = new URLSearchParams();
      q.set('train', route.course ?? '');
      if (route.line) q.set('line', route.line);
      return `/?${q.toString().replace(/^train=(&|$)/, 'train$1')}`;
    }
    case 'analyse':
      return route.id ? `/?analyse=${encodeURIComponent(route.id)}` : '/?analyse';
    case 'watch':
      return `/${sourceQuery(route.source)}`;
  }
}

export default function App() {
  const [route, setRoute] = useState(() => routeFrom(location.search));

  useEffect(() => {
    const onPop = () => setRoute(routeFrom(location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  /** `replace` swaps the history entry, for a route resolved from another (featured to the actual event). */
  function go(next: Route, replace = false) {
    const href = hrefFor(next);
    if (href !== location.pathname + location.search) {
      if (replace) history.replaceState(null, '', href);
      else history.pushState(null, '', href);
    }
    setRoute(next);
  }

  const watchHome: Route = { page: 'watch', source: { kind: 'featured' } };
  const link = (to: Route, label: ReactNode, current: boolean) => (
    <a
      href={hrefFor(to)}
      aria-current={current ? 'page' : undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        go(to);
      }}
    >
      {label}
    </a>
  );

  return (
    <div className="page">
      <header className="top">
        <a className="brand" href="/" aria-label="nf3, home">
          <img src={knight} alt="" width={28} height={28} />
          <span>nf3</span>
        </a>
        <nav>
          {link({ page: 'play' }, 'Play', route.page === 'play')}
          {link({ page: 'train' }, 'Train', route.page === 'train')}
          {link({ page: 'analyse' }, 'Analyse', route.page === 'analyse')}
          {link(
            watchHome,
            <>
              Watch<span className="wide-only"> live</span>
            </>,
            route.page === 'watch',
          )}
          <a href="https://github.com/RohanKhatua/nf3">Source</a>
          <a className="wide-only" href="https://rohankhatua.dev">
            rohankhatua.dev
          </a>
        </nav>
      </header>

      {route.page === 'play' && <Play />}
      {route.page === 'train' && (
        <Train
          courseId={route.course}
          lineId={route.line}
          onSelect={(course, line) => go({ page: 'train', course, line }, true)}
        />
      )}
      {route.page === 'analyse' && <Analyse gameId={route.id} onOpen={(id) => go({ page: 'analyse', id })} />}
      {route.page === 'watch' && (
        <Watch source={route.source} onSource={(source, replace) => go({ page: 'watch', source }, replace)} />
      )}

      <footer className="foot muted small">
        Built by <a href="https://rohankhatua.dev">Rohan Khatua</a>. The engine also speaks UCI, so it runs in any chess
        GUI. <a href="https://github.com/RohanKhatua/nf3#readme">How it works</a>.
        {route.page === 'watch' && (
          <>
            {' '}
            Live games and broadcasts come from <a href="https://lichess.org/tv">Lichess</a>, the free, open-source
            chess server.
          </>
        )}
      </footer>
    </div>
  );
}
