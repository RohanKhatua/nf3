import type { Color } from '../engine/bridge';
import { formatClock } from '../lib/chess';
import type { Player } from '../live/lichess';

export function PlayerBar({
  player,
  color,
  seconds,
  running = false,
}: {
  player?: Player;
  color: Color;
  seconds?: number;
  running?: boolean;
}) {
  return (
    <div className={`player${running ? ' to-move' : ''}`}>
      <span className={`swatch ${color}`} aria-label={color === 'w' ? 'White' : 'Black'} />
      <span className="player-name">
        {player?.title && <span className="title">{player.title}</span>}
        {player?.name ?? '…'}
        {player?.rating !== undefined && <span className="muted"> {player.rating}</span>}
      </span>
      {seconds !== undefined && <span className="clock">{formatClock(seconds)}</span>}
    </div>
  );
}
