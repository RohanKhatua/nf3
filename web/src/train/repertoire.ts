// What the trainer teaches: three opening courses and a set of endgames.
// Lines are written like PGN, with a comment in braces after the move it
// explains. test/train.test.ts plays every line through the engine, so a
// typo or an illegal move fails the tests.
import type { Color } from '../engine/bridge';

export interface Line {
  id: string;
  name: string;
  /** Moves from the start position, PGN-style: "1.e4 c5 2.Nf3 {why} Nc6". */
  pgn: string;
}

export interface Endgame {
  id: string;
  name: string;
  fen: string;
  /** What to do, shown before the first move. */
  task: string;
  /** Shown if the game ends in a draw instead. */
  lesson: string;
}

export interface OpeningCourse {
  kind: 'opening';
  id: string;
  name: string;
  short: string;
  side: Color;
  summary: string;
  lines: Line[];
}

export interface EndgameCourse {
  kind: 'endgame';
  id: string;
  name: string;
  short: string;
  /** The side you play in every position. */
  side: Color;
  summary: string;
  lines: Endgame[];
}

export type Course = OpeningCourse | EndgameCourse;

export interface ParsedLine {
  sans: string[];
  /** Comment after the move at each index, if any. */
  notes: (string | undefined)[];
}

/** Reads "1.e4 c5 2.Nf3 {comment} Nc6 3...d6" into SAN moves and the comments that follow them. */
export function parseLine(pgn: string): ParsedLine {
  const sans: string[] = [];
  const notes: (string | undefined)[] = [];
  for (const m of pgn.matchAll(/\{([^}]*)\}|(\S+)/g)) {
    if (m[1] !== undefined) {
      if (sans.length === 0) throw new Error(`comment before the first move: ${m[1]}`);
      notes[sans.length - 1] = m[1].trim().replace(/\s+/g, ' ');
      continue;
    }
    const san = m[2]!.replace(/^\d+\.+/, '');
    if (san) sans.push(san);
  }
  notes.length = sans.length;
  return { sans, notes };
}

const dragon: OpeningCourse = {
  kind: 'opening',
  id: 'dragon',
  name: 'The Accelerated Dragon',
  short: 'Accelerated Dragon',
  side: 'b',
  summary:
    'Your 2…Nc6 Sicilian made into one system with …g6, including the sidelines that beat you: 3.Bc4, 3.Nc3, the Alapin and the Smith-Morra.',
  lines: [
    {
      id: 'main',
      name: 'Main line: 7.Bc4 and 8.Bb3',
      pgn: `1.e4 c5 2.Nf3 Nc6 3.d4 cxd4 4.Nxd4 g6 {The Accelerated Dragon: …g6 before …d6, so …d5 can come in one move later.}
        5.Nc3 Bg7 6.Be3 Nf6 7.Bc4 O-O 8.Bb3 {White has to tuck the bishop away first. See the fork-trick line for why.}
        d6 9.f3 Bd7 10.Qd2 Nxd4 {Trade on d4 before White castles long and the attack starts.}
        11.Bxd4 b5 {The …b5 lever: your queenside pawns go after White's king while the Dragon bishop stares at b2.}`,
    },
    {
      id: 'fork-trick',
      name: 'The fork trick: 8.Qd2?',
      pgn: `1.e4 c5 2.Nf3 Nc6 3.d4 cxd4 4.Nxd4 g6 5.Nc3 Bg7 6.Be3 Nf6 7.Bc4 O-O
        8.Qd2 {Natural, but it skips Bb3, and that's a mistake.}
        Nxe4 {Take the pawn: the knight comes back with a fork.}
        9.Nxe4 d5 {The pawn hits the bishop on c4 and the knight on e4 at once, and your bishop on g7 eyes d4.}
        10.Nxc6 bxc6 {Next move you take on c4 or e4 and you're a pawn up with the two bishops.}`,
    },
    {
      id: 'maroczy',
      name: 'Maroczy Bind: 5.c4',
      pgn: `1.e4 c5 2.Nf3 Nc6 3.d4 cxd4 4.Nxd4 g6 5.c4 {The Maroczy Bind: pawns on c4 and e4 clamp down on d5.}
        Bg7 6.Be3 Nf6 7.Nc3 O-O 8.Be2 d6 9.O-O Bd7 10.Qd2 Nxd4 {Fewer pieces means less space to fight for.}
        11.Bxd4 Bc6 {The bishop presses e4 and covers d5.}
        12.f3 a5 {…a5 and later …Nd7–c5 give your knight a home. Play slowly: the bind has no quick break.}`,
    },
    {
      id: 'rossolimo',
      name: 'Rossolimo: 3.Bb5 g6 4.O-O',
      pgn: `1.e4 c5 2.Nf3 Nc6 3.Bb5 g6 4.O-O Bg7 5.Re1 e5 {Grab space and shut the e-file.}
        6.Bxc6 dxc6 {Take away from the centre: it opens the d-file for your queen, and the bishop pair is yours.}
        7.d3 Qe7 {Guard e5, then …Nf6, …O-O and …Nd7–f8–e6 or …Be6.}`,
    },
    {
      id: 'rossolimo-bxc6',
      name: 'Rossolimo: 4.Bxc6',
      pgn: `1.e4 c5 2.Nf3 Nc6 3.Bb5 g6 4.Bxc6 dxc6 {Open lines for your queen and bishops.}
        5.d3 Bg7 6.h3 Nf6 7.Nc3 O-O 8.Be3 b6 {Protect c5 with a pawn, then …e5 or …Nd7 and …e5.}`,
    },
    {
      id: 'bc4',
      name: '3.Bc4: blunt the bishop',
      pgn: `1.e4 c5 2.Nf3 Nc6 3.Bc4 e6 {One of your weak spots (1–3). …e6 and …d5 take the sting out of the bishop.}
        4.O-O d5 5.exd5 exd5 6.Bb5 Bd6 {Develop and castle. The isolated d-pawn is active, not weak, with this many pieces on.}`,
    },
    {
      id: 'nc3',
      name: '3.Nc3: back into the Dragon',
      pgn: `1.e4 c5 2.Nf3 Nc6 3.Nc3 g6 {You went 0–2 here. Same …g6 plan.}
        4.d4 cxd4 5.Nxd4 Bg7 6.Be3 Nf6 7.Bc4 O-O 8.Bb3 d6 {Exactly the main line by another move order.}`,
    },
    {
      id: 'grand-prix',
      name: 'Grand Prix: 2.Nc3 and 3.f4',
      pgn: `1.e4 c5 2.Nc3 Nc6 3.f4 g6 4.Nf3 Bg7 5.Bc4 e6 {Blunt the bishop before it lands on f7.}
        6.O-O Nge7 {The knight goes to e7 so it can back up …d5.}
        7.d3 d5 8.Bb3 O-O {Castle and let White prove the f-pawn was worth it.}`,
    },
    {
      id: 'closed',
      name: 'Closed Sicilian: 2.Nc3 and 3.g3',
      pgn: `1.e4 c5 2.Nc3 Nc6 3.g3 g6 4.Bg2 Bg7 5.d3 d6 6.Be3 e6 7.Qd2 Nge7
        {The plan: …Nd4, …Rb8 and …b5 on the queenside, where you have more space. If White plays Bh6, trade bishops.}`,
    },
    {
      id: 'alapin',
      name: 'Alapin: 2.c3',
      pgn: `1.e4 c5 2.c3 Nf6 3.e5 Nd5 4.d4 cxd4 5.Nf3 Nc6 6.cxd4 d6 {Challenge e5 before White gets comfortable.}
        7.Bc4 Nb6 8.Bb5 dxe5 9.Nxe5 Bd7 10.Nxd7 Qxd7 {White has an isolated pawn on d4; aim pieces at it.}`,
    },
    {
      id: 'smith-morra',
      name: 'Smith-Morra: 2.d4 cxd4 3.c3',
      pgn: `1.e4 c5 2.d4 cxd4 3.c3 Nf6 {Sidestep the gambit play: attack e4 instead of taking on c3.}
        4.e5 Nd5 5.cxd4 d6 6.Nf3 Nc6 7.Bc4 Nb6 8.Bb5 dxe5 9.Nxe5 Bd7 10.Nxd7 Qxd7 {The same structure as the Alapin.}`,
    },
  ],
};

const indians: OpeningCourse = {
  kind: 'opening',
  id: 'indians',
  name: "Queen's Gambit against the Indian defences",
  short: '1.d4 Nf6 2.c4 e6 3.Nf3',
  side: 'w',
  summary:
    "3.Nf3 rules out the Nimzo-Indian and steers 1…Nf6 back to the Queen's Gambit you already score well with. Plus a simple setup each against the King's Indian, Grünfeld, Old Indian and 1…e6.",
  lines: [
    {
      id: 'qgd',
      name: "3…d5: back in the Queen's Gambit",
      pgn: `1.d4 Nf6 2.c4 e6 3.Nf3 {Not 3.Nc3, which allows the Nimzo-Indian (3…Bb4).}
        d5 4.Nc3 Be7 5.Bf4 {The bishop goes outside the pawn chain, like in your London.}
        O-O 6.e3 c5 7.dxc5 Bxc5 8.Qc2 Nc6 9.a3 Qa5 10.Rd1 {Pressure on d5, then Be2, O-O and Nd2–b3 to kick the queen.}`,
    },
    {
      id: 'qid',
      name: "Queen's Indian: 3…b6 4…Bb7",
      pgn: `1.d4 Nf6 2.c4 e6 3.Nf3 b6 4.g3 {Fianchetto to fight the bishop on the long diagonal.}
        Bb7 5.Bg2 Be7 6.O-O O-O 7.Nc3 Ne4 8.Qc2 Nxc3 9.Qxc3 {Next comes b3, Bb2 and e4 to take the centre.}`,
    },
    {
      id: 'qid-ba6',
      name: "Queen's Indian: 4…Ba6",
      pgn: `1.d4 Nf6 2.c4 e6 3.Nf3 b6 4.g3 Ba6 {Black hits c4.}
        5.b3 Bb4+ 6.Bd2 Be7 {The bishop retreats on purpose: your bishop on d2 now stands on the knight's best square.}
        7.Bg2 c6 8.Bc3 d5 9.Ne5 Nfd7 10.Nxd7 Nxd7 11.Nd2 O-O 12.O-O {Then e4 to open the centre for your bishops.}`,
    },
    {
      id: 'bogo',
      name: 'Bogo-Indian: 3…Bb4+ 4.Bd2 Qe7',
      pgn: `1.d4 Nf6 2.c4 e6 3.Nf3 Bb4+ 4.Bd2 {Offer the trade: you keep a healthy structure.}
        Qe7 5.g3 Nc6 6.Bg2 Bxd2+ 7.Nbxd2 d6 8.O-O O-O 9.e4 e5 10.d5 Nb8 11.Qe2 {Closed centre: the queen guards e4 and c4, then expand with b4 and c5 on the queenside.}`,
    },
    {
      id: 'bogo-trade',
      name: 'Bogo-Indian: 4…Bxd2+',
      pgn: `1.d4 Nf6 2.c4 e6 3.Nf3 Bb4+ 4.Bd2 Bxd2+ 5.Qxd2 d5 6.g3 O-O 7.Bg2 Nbd7 8.O-O
        {Black has swapped off a developed piece. Nc3, Rac1 and pressure on the c-file.}`,
    },
    {
      id: 'benoni',
      name: 'Benoni: 3…c5',
      pgn: `1.d4 Nf6 2.c4 e6 3.Nf3 c5 4.d5 {Take the space.}
        exd5 5.cxd5 d6 6.Nc3 g6 7.e4 Bg7 8.Be2 O-O 9.O-O {Classical setup. Your plan is e4–e5 when it's ready; stop …b5 with a4 if needed.}`,
    },
    {
      id: 'kid',
      name: "King's Indian: 2…g6, Classical",
      pgn: `1.d4 Nf6 2.c4 g6 {3.Nf3 doesn't help here, so meet the King's Indian with one simple setup.}
        3.Nc3 Bg7 4.e4 d6 5.Nf3 O-O 6.Be2 e5 7.O-O Nc6 8.d5 Ne7
        9.Nd2 {Heading for c4 and backing up c5.}
        a5 10.a3 Nd7 11.Rb1 f5 12.b4 {Race on the queenside: b4, c5 and opening the c-file, while Black attacks the king.}`,
    },
    {
      id: 'kid-exd4',
      name: "King's Indian: 7…exd4",
      pgn: `1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Nf3 O-O 6.Be2 e5 7.O-O exd4 8.Nxd4 Re8
        9.f3 {Solid: e4 stays protected.}
        c6 10.Kh1 {Step off the g1–a7 diagonal, then Be3 and Qd2. Your space advantage is the long-term edge.}`,
    },
    {
      id: 'kid-nbd7',
      name: "King's Indian: 7…Nbd7",
      pgn: `1.d4 Nf6 2.c4 g6 3.Nc3 Bg7 4.e4 d6 5.Nf3 O-O 6.Be2 e5 7.O-O Nbd7 8.Be3 c6 9.d5
        {Close the centre, then play on the queenside as in the main line.}`,
    },
    {
      id: 'grunfeld',
      name: 'Grünfeld: 3…d5',
      pgn: `1.d4 Nf6 2.c4 g6 3.Nc3 d5 4.cxd5 Nxd5 5.e4 {Take the whole centre: the Exchange Variation.}
        Nxc3 6.bxc3 Bg7 7.Nf3 c5 8.Be3 Qa5 9.Qd2 O-O 10.Rc1 {Protect c3 and keep the pawn centre together.}`,
    },
    {
      id: 'old-indian',
      name: 'Old Indian: 2…d6',
      pgn: `1.d4 Nf6 2.c4 d6 3.Nc3 e5 4.Nf3 Nbd7 5.e4 Be7 6.Be2 O-O 7.O-O c6
        8.Re1 {Know the setup, then play on general principles: space, development and the d5 square.}`,
    },
    {
      id: 'e6-d5',
      name: '1…e6 2.c4 d5: the same QGD',
      pgn: `1.d4 e6 2.c4 d5 3.Nf3 Nf6 4.Nc3 Be7 5.Bf4 {Back in your Queen's Gambit with Bf4.}`,
    },
    {
      id: 'e6-bb4',
      name: '1…e6 2.c4 Bb4+',
      pgn: `1.d4 e6 2.c4 Bb4+ 3.Bd2 Qe7 4.Nf3 Nf6 5.g3 {The Bogo-Indian by another move order.}`,
    },
    {
      id: 'e6-dutch',
      name: '1…e6 2.c4 f5: the Dutch',
      pgn: `1.d4 e6 2.c4 f5 3.g3 Nf6 4.Bg2 Be7 5.Nf3 O-O 6.O-O d5 7.b3 c6 8.Bb2 {Against the Stonewall, Nc3 or Nbd2 next, then a knight to e5, the hole the Stonewall leaves. Ba3 to trade off Black's good bishop is the other plan.}`,
    },
    {
      id: 'e6-b6',
      name: '1…e6 2.c4 b6',
      pgn: `1.d4 e6 2.c4 b6 3.Nc3 Bb7 4.e4 Bb4 5.Bd3 {Keep the big centre and guard e4.}`,
    },
  ],
};

const qgd: OpeningCourse = {
  kind: 'opening',
  id: 'qgd',
  name: 'The QGD as Black, plus one anti-London plan',
  short: 'QGD and anti-London',
  side: 'b',
  summary:
    "The Queen's Gambit Declined you already know from the White side, from Black's side now, and 2…c5 with …Qb6 against the London.",
  lines: [
    {
      id: 'lasker',
      name: 'QGD: 4.Bg5, Lasker',
      pgn: `1.d4 Nf6 2.c4 e6 3.Nc3 d5 4.Bg5 Be7 5.e3 O-O 6.Nf3 h6 7.Bh4 Ne4 {Trade pieces: the cramped side wants exchanges.}
        8.Bxe7 Qxe7 9.Rc1 c6 10.Be2 Nxc3 11.Rxc3 dxc4 12.Bxc4 Nd7 13.O-O b6 {Then …Bb7 and …c5 frees your game.}`,
    },
    {
      id: 'lasker-cxd5',
      name: 'QGD: Lasker, 9.cxd5',
      pgn: `1.d4 Nf6 2.c4 e6 3.Nc3 d5 4.Bg5 Be7 5.e3 O-O 6.Nf3 h6 7.Bh4 Ne4 8.Bxe7 Qxe7 9.cxd5 Nxc3 10.bxc3 exd5
        11.Qb3 Rd8 12.c4 dxc4 13.Bxc4 Nc6 {Your pieces hit d4 and White's pawns are loose.}`,
    },
    {
      id: 'bxf6',
      name: 'QGD: 7.Bxf6',
      pgn: `1.d4 Nf6 2.c4 e6 3.Nc3 d5 4.Bg5 Be7 5.e3 O-O 6.Nf3 h6 7.Bxf6 Bxf6 8.Rc1 c6 9.Bd3 Nd7 10.O-O dxc4
        11.Bxc4 e5 {The freeing break. Your bishop pair counts for more once the centre opens.}`,
    },
    {
      id: 'exchange',
      name: 'QGD: Exchange Variation',
      pgn: `1.d4 Nf6 2.c4 e6 3.Nc3 d5 4.cxd5 exd5 5.Bg5 c6 6.e3 Be7 7.Bd3 Nbd7 8.Qc2 O-O 9.Nf3 Re8 10.O-O Nf8
        {White's usual plan is the minority attack: Rab1, b4 and b5 against c6. Yours is …Ne4, …Ng6 and kingside play. A short loss of yours came from this structure.}`,
    },
    {
      id: 'qgd-bf4',
      name: 'QGD: 5.Bf4',
      pgn: `1.d4 Nf6 2.c4 e6 3.Nc3 d5 4.Nf3 Be7 5.Bf4 O-O 6.e3 c5 {Hit the centre at once.}
        7.dxc5 Bxc5 8.Qc2 Nc6 9.a3 Qa5 {The mirror of your White line. You know these squares.}`,
    },
    {
      id: 'catalan',
      name: 'Catalan: 3.g3',
      pgn: `1.d4 Nf6 2.c4 e6 3.g3 d5 4.Bg2 Be7 5.Nf3 O-O 6.O-O dxc4 {Take the pawn and make White work to win it back.}
        7.Qc2 a6 8.Qxc4 b5 9.Qc2 Bb7 {Your bishop fights the Catalan bishop on the long diagonal.}`,
    },
    {
      id: 'london-nc3',
      name: 'London: 3.e3 Qb6 4.Nc3',
      pgn: `1.d4 Nf6 2.Bf4 c5 {Hit d4 now, before White sets up c3.}
        3.e3 Qb6 {The plan: pressure on b2 and d4, which the bishop on f4 left behind.}
        4.Nc3 Qxb2 {Take it, but know the next move.}
        5.Nb5 Na6 {Covers c7, so there's no Nc7+ fork. Bring the queen back next and you're a clean pawn up.}`,
    },
    {
      id: 'london-nd2',
      name: 'London: 3.e3 Qb6 4.Nd2',
      pgn: `1.d4 Nf6 2.Bf4 c5 3.e3 Qb6 4.Nd2 cxd4 5.exd4 Qxd4 {The d-pawn is loose once the e-pawn recaptures. Take it.}`,
    },
    {
      id: 'london-nf3',
      name: 'London: 3.e3 Qb6 4.Nf3',
      pgn: `1.d4 Nf6 2.Bf4 c5 3.e3 Qb6 4.Nf3 Qxb2 {The pawn is free here too.}
        5.Nbd2 cxd4 6.exd4 Qc3 {Back to safety, pressing d4 and c2.}`,
    },
    {
      id: 'london-qc1',
      name: 'London: 3.e3 Qb6 4.Qc1',
      pgn: `1.d4 Nf6 2.Bf4 c5 3.e3 Qb6 4.Qc1 {Solid: b2 is covered.}
        cxd4 5.exd4 Nc6 6.c3 d5 {Now …Bf5 and …e6. White's dark bishop is outside the chain, so aim at the light squares.}`,
    },
    {
      id: 'london-c3',
      name: 'London: 3.c3',
      pgn: `1.d4 Nf6 2.Bf4 c5 3.c3 Qb6 4.Qb3 cxd4 5.Qxb6 axb6 {The doubled b-pawns are fine: your rook is already on the open a-file.}
        6.cxd4 Nc6 {Hit d4, then …Nb4 or …Nd5 at the soft squares.}`,
    },
    {
      id: 'london-nf3-trap',
      name: 'London: 3.Nf3 cxd4 4.Nxd4? e5!',
      pgn: `1.d4 Nf6 2.Bf4 c5 3.Nf3 cxd4 4.Nxd4 e5 {Hits the bishop and the knight together.}
        5.Bxe5 Qa5+ {The check picks up the bishop on e5.}
        6.Nc3 Qxe5 {A piece up. If White plays 5.Bg5 instead, take the knight: 5…exd4.}`,
    },
    {
      id: 'london-d5',
      name: 'London: 3.d5',
      pgn: `1.d4 Nf6 2.Bf4 c5 3.d5 d6 4.Nc3 g6 5.e4 Bg7 {A Benoni structure with White's bishop on a slightly odd square. Castle, then …a6, …b5 or …e6.}`,
    },
  ],
};

const endgames: EndgameCourse = {
  kind: 'endgame',
  id: 'endgames',
  name: 'Win it, don’t stalemate it',
  short: 'Endgames',
  side: 'w',
  summary:
    'Two of your stalemates threw away won games. Mate the bare king, and win the king-and-pawn endings, against nf3. Before each move, check the other king has a legal move.',
  lines: [
    {
      id: 'stalemate-queen',
      name: 'Mate in one, not stalemate',
      fen: 'k7/8/1K6/8/8/8/8/2Q5 w - - 0 1',
      task: 'Mate in one. Qc7 looks like it but leaves Black no move and no check: stalemate.',
      lesson:
        'Qc8# was mate: the king on b6 covers a7 and b7. When the other king is boxed in, every move must give check.',
    },
    {
      id: 'boxed-king',
      name: 'The boxed-in king',
      fen: '7k/5K2/6P1/8/8/8/8/1B6 w - - 0 1',
      task: "Black's king has no legal move right now, so most quiet moves are stalemate. Find the check.",
      lesson:
        "g7+ was mate: the pawn checks, and moving it opens the bishop's line to h7. When the defending king has no squares, give check or give it a square.",
    },
    {
      id: 'queen-mate',
      name: 'King and queen against king',
      fen: '8/8/8/4k3/8/8/8/3QK3 w - - 0 1',
      task: "Mate the king. Box it in with the queen a knight's move away, bring your king up, then mate on the edge.",
      lesson:
        "Queen endings stalemate when the queen takes the last square without check. Keep a knight's move between queen and king, and bring your own king up before the last squeeze.",
    },
    {
      id: 'rook-mate',
      name: 'King and rook against king',
      fen: '8/8/8/4k3/8/8/8/R3K3 w - - 0 1',
      task: 'Mate the king. Cut it off with the rook, walk your king up into opposition, and check on the edge.',
      lesson: 'Shrink the box one rank at a time. When the kings face each other, a rook check along the edge is mate.',
    },
    {
      id: 'kp-front',
      name: 'King in front of the pawn',
      fen: '4k3/8/8/4K3/4P3/8/8/8 w - - 0 1',
      task: 'Win: promote and mate. Your king is ahead of its pawn, so nothing can stop it if you lead with the king.',
      lesson:
        'Lead with the king, not the pawn. Get it to the sixth rank in front of the pawn and the pawn walks in. Pushing too early lets Black block it.',
    },
    {
      id: 'kp-opposition',
      name: 'Taking the opposition',
      fen: '8/8/3k4/8/3K4/3P4/8/8 b - - 0 1',
      task: 'Black moves first and has to give way. Step past their king to c5, d5 or e5 and win.',
      lesson:
        'With the kings facing each other and Black to move, Black has to step aside. Take the square they leave: c5, d5 or e5 in front of your pawn wins.',
    },
    {
      id: 'kp-tempo',
      name: 'The spare pawn move',
      fen: '8/8/4k3/8/4K3/8/4P3/8 w - - 0 1',
      task: 'You have the move, which is the wrong side of the opposition. Fix it with a one-square pawn move, then win.',
      lesson:
        'e3! hands the move to Black without changing the kings. Keep pawn moves in reserve: one square, not two.',
    },
  ],
};

export const COURSES: readonly Course[] = [dragon, indians, qgd, endgames];

export function findCourse(id: string | null | undefined): Course | undefined {
  return COURSES.find((c) => c.id === id);
}

export const lineKey = (course: Course, lineId: string) => `${course.id}/${lineId}`;
