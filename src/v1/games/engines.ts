import { HttpError, type Params } from "../../lib/http"
import {
  INITIAL_FEN,
  applyMove,
  boardToFen,
  fenToBoard,
  isValidMove,
  parseUci,
  type ChessState,
} from "../../games/chess"
import { CHARACTERS, createState as createFight, playerAction, type FightState } from "../../games/virtual-fight"

// A game engine is pure: it builds a state, applies a move, and reports the
// outcome. Storage, versions and HTTP live in ./index.ts.

export interface OptionSpec {
  name: string
  type: "string" | "integer"
  values?: (string | number)[]
  minimum?: number
  maximum?: number
  default: string | number
  description: string
}

export interface Outcome {
  finished: boolean
  winner: string | null // engine specific: "player", "computer", "X", "white", "draw", ...
  summary: string
}

export interface Engine<S> {
  id: string
  name: string
  description: string
  rules: string[]
  options: OptionSpec[]
  move: OptionSpec[]
  create(p: Params): { state: S; events: string[] }
  play(state: S, p: Params): { state: S; events: string[] }
  outcome(state: S): Outcome
  view(state: S): Record<string, unknown>
}

function illegal(detail: string): HttpError {
  return new HttpError(422, "invalid-move", detail)
}

function rand<T>(xs: readonly T[]): T {
  return xs[Math.floor(Math.random() * xs.length)]
}

// ─── Tic-tac-toe ─────────────────────────────────────────────────────────────

type Mark = "X" | "O"
type Cell = Mark | null

interface TttState {
  board: Cell[][]
  turn: Mark
  player: Mark
  opponent: "computer" | "human"
  winner: Mark | "draw" | null
}

const LINES = [
  [[0, 0], [0, 1], [0, 2]], [[1, 0], [1, 1], [1, 2]], [[2, 0], [2, 1], [2, 2]],
  [[0, 0], [1, 0], [2, 0]], [[0, 1], [1, 1], [2, 1]], [[0, 2], [1, 2], [2, 2]],
  [[0, 0], [1, 1], [2, 2]], [[0, 2], [1, 1], [2, 0]],
]

function tttWinner(b: Cell[][]): Mark | "draw" | null {
  for (const [[a, b1], [c, d], [e, f]] of LINES) {
    const v = b[a][b1]
    if (v && v === b[c][d] && v === b[e][f]) return v
  }
  return b.every(row => row.every(Boolean)) ? "draw" : null
}

function other(m: Mark): Mark {
  return m === "X" ? "O" : "X"
}

// Perfect play by minimax; the board is small enough to search fully.
function minimax(b: Cell[][], turn: Mark, me: Mark): { score: number; move?: [number, number] } {
  const w = tttWinner(b)
  if (w === me) return { score: 1 }
  if (w === "draw") return { score: 0 }
  if (w) return { score: -1 }
  let best: { score: number; move?: [number, number] } = { score: turn === me ? -2 : 2 }
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      if (b[r][c]) continue
      b[r][c] = turn
      const { score } = minimax(b, other(turn), me)
      b[r][c] = null
      if (turn === me ? score > best.score : score < best.score) best = { score, move: [r, c] }
    }
  }
  return best
}

function tttPlace(s: TttState, r: number, c: number): string {
  s.board[r][c] = s.turn
  const placed = `${s.turn} on cell ${r * 3 + c + 1} (row ${r}, col ${c})`
  s.winner = tttWinner(s.board)
  s.turn = other(s.turn)
  return placed
}

function computerTtt(s: TttState, events: string[]): void {
  if (s.winner || s.opponent !== "computer" || s.turn === s.player) return
  const { move } = minimax(s.board, s.turn, s.turn)
  if (move) events.push(`computer plays ${tttPlace(s, move[0], move[1])}`)
}

export const ticTacToe: Engine<TttState> = {
  id: "tic-tac-toe",
  name: "Tic Tac Toe",
  description: "Three in a row on a 3x3 board, against the computer or a second player.",
  rules: ["X moves first.", "Place your mark on an empty cell.", "Three in a row, column or diagonal wins.", "A full board without a line is a draw."],
  options: [
    { name: "opponent", type: "string", values: ["computer", "human"], default: "computer", description: "Who plays the other mark. human means both marks are played through this session." },
    { name: "mark", type: "string", values: ["X", "O"], default: "X", description: "Your mark against the computer. With O, the computer opens." },
  ],
  move: [
    { name: "row", type: "integer", minimum: 0, maximum: 2, default: 0, description: "Row, 0 at the top" },
    { name: "col", type: "integer", minimum: 0, maximum: 2, default: 0, description: "Column, 0 on the left" },
  ],
  create(p) {
    const opponent = p.oneOf("opponent", ["computer", "human"] as const) ?? "computer"
    const player = p.oneOf("mark", ["X", "O"] as const) ?? "X"
    p.done()
    const s: TttState = { board: [[null, null, null], [null, null, null], [null, null, null]], turn: "X", player, opponent, winner: null }
    const events: string[] = []
    computerTtt(s, events)
    return { state: s, events }
  },
  play(s, p) {
    const row = p.integer("row", { min: 0, max: 2 })
    const col = p.integer("col", { min: 0, max: 2 })
    if (row === undefined && !p.errors.length) p.fail("row", "is required")
    if (col === undefined && !p.errors.length) p.fail("col", "is required")
    p.done()
    if (s.board[row!][col!]) throw illegal(`Cell row ${row}, col ${col} is taken.`)
    const events = [`you play ${tttPlace(s, row!, col!)}`]
    computerTtt(s, events)
    return { state: s, events }
  },
  outcome(s) {
    if (!s.winner) return { finished: false, winner: null, summary: `${s.turn} to move` }
    if (s.winner === "draw") return { finished: true, winner: "draw", summary: "Draw" }
    const who = s.opponent === "computer" ? (s.winner === s.player ? "you win" : "computer wins") : `${s.winner} wins`
    return { finished: true, winner: s.winner, summary: `${s.winner} wins (${who})` }
  },
  view(s) {
    return { board: s.board, turn: s.turn, player_mark: s.player, opponent: s.opponent }
  },
}

// ─── Chess ───────────────────────────────────────────────────────────────────

type Color = "white" | "black"

interface ChessSession {
  fen: string
  player: Color
  opponent: "computer" | "human"
  moves: string[]
  winner: Color | "draw" | null
  reason: string | null
}

const VALUE: Record<string, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 100 }
const FILES = "abcdefgh"
const MAX_PLIES = 300

function sq(r: number, c: number): string {
  return `${FILES[c]}${8 - r}`
}

function legalMoves(st: ChessState): { uci: string; capture: number }[] {
  const out: { uci: string; capture: number }[] = []
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = st.board[r][c]
      if (!piece || piece.color !== st.turn) continue
      for (let tr = 0; tr < 8; tr++) {
        for (let tc = 0; tc < 8; tc++) {
          if ((tr !== r || tc !== c) && isValidMove(st, r, c, tr, tc) === null) {
            const target = st.board[tr][tc]
            out.push({ uci: sq(r, c) + sq(tr, tc), capture: target ? VALUE[target.type] : 0 })
          }
        }
      }
    }
  }
  return out
}

// Applies a UCI move; promotes pawns to a queen; ends the game on king capture.
function chessApply(s: ChessSession, uci: string): string {
  const st = fenToBoard(s.fen)
  const m = parseUci(uci)
  if (!m) throw illegal(`${uci} is not a UCI move like e2e4.`)
  const why = isValidMove(st, m.fromR, m.fromC, m.toR, m.toC)
  if (why) throw illegal(`${uci}: ${why}.`)
  const captured = st.board[m.toR][m.toC]
  const next = applyMove(st, m.fromR, m.fromC, m.toR, m.toC)
  const moved = next.board[m.toR][m.toC]!
  if (moved.type === "P" && (m.toR === 0 || m.toR === 7)) moved.type = "Q"
  s.fen = boardToFen(next)
  s.moves.push(uci)
  const mover: Color = st.turn === "w" ? "white" : "black"
  if (captured?.type === "K") {
    s.winner = mover
    s.reason = "king captured"
  } else if (s.moves.length >= MAX_PLIES) {
    s.winner = "draw"
    s.reason = `${MAX_PLIES} plies reached`
  } else if (legalMoves(next).length === 0) {
    s.winner = "draw"
    s.reason = "no legal moves"
  }
  return `${mover} ${uci}${captured ? ` takes ${captured.type}` : ""}`
}

// Takes the most valuable piece on offer, otherwise a random move.
function computerChess(s: ChessSession, events: string[]): void {
  if (s.winner || s.opponent !== "computer") return
  const st = fenToBoard(s.fen)
  const turn: Color = st.turn === "w" ? "white" : "black"
  if (turn === s.player) return
  const moves = legalMoves(st)
  if (!moves.length) return
  const best = Math.max(...moves.map(m => m.capture))
  events.push(`computer plays ${chessApply(s, rand(moves.filter(m => m.capture === best)).uci)}`)
}

export const chess: Engine<ChessSession> = {
  id: "chess",
  name: "Chess",
  description: "Chess with UCI moves against a greedy computer or a second player.",
  rules: [
    "Moves use UCI notation: from square then to square, like e2e4.",
    "Pieces move by the standard rules. Pawns promote to a queen.",
    "Check is not enforced. Capturing the king wins.",
    "Castling and en passant are not supported.",
    `A side with no legal move, or ${MAX_PLIES} plies, ends in a draw.`,
  ],
  options: [
    { name: "opponent", type: "string", values: ["computer", "human"], default: "computer", description: "Who plays the other color" },
    { name: "color", type: "string", values: ["white", "black"], default: "white", description: "Your color against the computer. With black, the computer opens." },
  ],
  move: [{ name: "move", type: "string", default: "e2e4", description: "UCI move" }],
  create(p) {
    const opponent = p.oneOf("opponent", ["computer", "human"] as const) ?? "computer"
    const player = p.oneOf("color", ["white", "black"] as const) ?? "white"
    p.done()
    const s: ChessSession = { fen: INITIAL_FEN, player, opponent, moves: [], winner: null, reason: null }
    const events: string[] = []
    computerChess(s, events)
    return { state: s, events }
  },
  play(s, p) {
    const uci = p.string("move", { max: 5 })
    if (!uci && !p.errors.length) p.fail("move", "is required")
    p.done()
    const st = fenToBoard(s.fen)
    const turn: Color = st.turn === "w" ? "white" : "black"
    if (s.opponent === "computer" && turn !== s.player) throw illegal("It is the computer's turn.")
    const events = [`you play ${chessApply(s, uci!.toLowerCase())}`]
    computerChess(s, events)
    return { state: s, events }
  },
  outcome(s) {
    if (!s.winner) {
      const turn = fenToBoard(s.fen).turn === "w" ? "white" : "black"
      return { finished: false, winner: null, summary: `${turn} to move` }
    }
    return { finished: true, winner: s.winner, summary: s.winner === "draw" ? `Draw: ${s.reason}` : `${s.winner} wins: ${s.reason}` }
  },
  view(s) {
    const st = fenToBoard(s.fen)
    const board = st.board.map(row => row.map(p => (p ? (p.color === "w" ? p.type : p.type.toLowerCase()) : null)))
    return { fen: s.fen, board, turn: st.turn === "w" ? "white" : "black", player_color: s.player, opponent: s.opponent, moves: s.moves }
  },
}

// ─── Rock paper scissors ─────────────────────────────────────────────────────

const RPS = ["rock", "paper", "scissors"] as const
type Rps = (typeof RPS)[number]

interface RpsState {
  best_of: number
  rounds: { player: Rps; computer: Rps; result: "win" | "lose" | "draw" }[]
  score: { player: number; computer: number }
  winner: "player" | "computer" | "draw" | null
}

const BEATS: Record<Rps, Rps> = { rock: "scissors", paper: "rock", scissors: "paper" }

export const rockPaperScissors: Engine<RpsState> = {
  id: "rock-paper-scissors",
  name: "Rock Paper Scissors",
  description: "Best-of-N rock paper scissors against the computer.",
  rules: ["Rock beats scissors, scissors beats paper, paper beats rock.", "First to win a majority of best_of rounds wins.", "Draws do not count; after 3 x best_of rounds the leader wins."],
  options: [{ name: "best_of", type: "integer", values: [1, 3, 5, 7], default: 3, description: "Number of rounds to decide the match" }],
  move: [{ name: "choice", type: "string", values: [...RPS], default: "rock", description: "Your throw" }],
  create(p) {
    const bestOf = p.integer("best_of", { min: 1, max: 7 }) ?? 3
    if (bestOf % 2 === 0) p.fail("best_of", "must be odd")
    p.done()
    return { state: { best_of: bestOf, rounds: [], score: { player: 0, computer: 0 }, winner: null }, events: [] }
  },
  play(s, p) {
    const choice = p.oneOf("choice", RPS)
    if (!choice && !p.errors.length) p.fail("choice", "is required")
    p.done()
    const computer = rand(RPS)
    const result = choice === computer ? "draw" : BEATS[choice!] === computer ? "win" : "lose"
    s.rounds.push({ player: choice!, computer, result })
    if (result === "win") s.score.player++
    if (result === "lose") s.score.computer++
    const need = Math.floor(s.best_of / 2) + 1
    if (s.score.player >= need) s.winner = "player"
    else if (s.score.computer >= need) s.winner = "computer"
    else if (s.rounds.length >= s.best_of * 3) {
      s.winner = s.score.player === s.score.computer ? "draw" : s.score.player > s.score.computer ? "player" : "computer"
    }
    return { state: s, events: [`you throw ${choice}, computer throws ${computer}: ${result}`] }
  },
  outcome(s) {
    const score = `${s.score.player}-${s.score.computer}`
    if (!s.winner) return { finished: false, winner: null, summary: `Score ${score}` }
    return { finished: true, winner: s.winner, summary: s.winner === "draw" ? `Draw ${score}` : `${s.winner === "player" ? "You win" : "Computer wins"} ${score}` }
  },
  view(s) {
    return { ...s }
  },
}

// ─── Handy cricket ───────────────────────────────────────────────────────────

interface Innings {
  runs: number
  wickets: number
  balls: number
}

interface CricketState {
  overs: number
  wickets: number
  batting: "player" | "computer"
  innings: 1 | 2
  player: Innings
  computer: Innings
  last_ball: { player: number; computer: number; outcome: string } | null
  winner: "player" | "computer" | "draw" | null
}

export const handyCricket: Engine<CricketState> = {
  id: "handy-cricket",
  name: "Handy Cricket",
  description: "Hand cricket against the computer: pick 1 to 6 each ball.",
  rules: [
    "You bat first. Each ball, you and the computer each pick a number from 1 to 6.",
    "Different numbers: the batter scores their number. Same number: the batter is out.",
    "An innings ends when the batting side is all out or the overs run out.",
    "The computer then bats and chases your total; your number is your bowl.",
  ],
  options: [
    { name: "overs", type: "integer", minimum: 1, maximum: 10, default: 2, description: "Overs per innings (6 balls each)" },
    { name: "wickets", type: "integer", minimum: 1, maximum: 10, default: 3, description: "Wickets per innings" },
  ],
  move: [{ name: "number", type: "integer", minimum: 1, maximum: 6, default: 1, description: "Your pick for this ball" }],
  create(p) {
    const overs = p.integer("overs", { min: 1, max: 10 }) ?? 2
    const wickets = p.integer("wickets", { min: 1, max: 10 }) ?? 3
    p.done()
    const fresh = () => ({ runs: 0, wickets: 0, balls: 0 })
    return { state: { overs, wickets, batting: "player", innings: 1, player: fresh(), computer: fresh(), last_ball: null, winner: null }, events: [] }
  },
  play(s, p) {
    const n = p.integer("number", { min: 1, max: 6 })
    if (n === undefined && !p.errors.length) p.fail("number", "is required")
    p.done()
    const c = Math.floor(Math.random() * 6) + 1
    const bat = s[s.batting]
    bat.balls++
    let outcome: string
    if (n === c) {
      bat.wickets++
      outcome = `${s.batting === "player" ? "you are" : "computer is"} out`
    } else {
      const runs = s.batting === "player" ? n! : c
      bat.runs += runs
      outcome = `${s.batting === "player" ? "you score" : "computer scores"} ${runs}`
    }
    s.last_ball = { player: n!, computer: c, outcome }
    const events = [`you pick ${n}, computer picks ${c}: ${outcome}`]
    const over = bat.wickets >= s.wickets || bat.balls >= s.overs * 6
    if (s.innings === 1 && over) {
      s.innings = 2
      s.batting = "computer"
      events.push(`innings over; computer needs ${s.player.runs + 1}`)
    } else if (s.innings === 2) {
      if (s.computer.runs > s.player.runs) s.winner = "computer"
      else if (over) s.winner = s.computer.runs === s.player.runs ? "draw" : "player"
    }
    return { state: s, events }
  },
  outcome(s) {
    const score = `you ${s.player.runs}/${s.player.wickets}, computer ${s.computer.runs}/${s.computer.wickets}`
    if (!s.winner) return { finished: false, winner: null, summary: `${s.batting === "player" ? "You are" : "Computer is"} batting; ${score}` }
    return { finished: true, winner: s.winner, summary: `${s.winner === "draw" ? "Draw" : s.winner === "player" ? "You win" : "Computer wins"}; ${score}` }
  },
  view(s) {
    return { ...s, balls_per_innings: s.overs * 6 }
  },
}

// ─── Virtual fight ───────────────────────────────────────────────────────────

const ACTIONS = ["attack", "special", "defend", "heal"] as const

function fighter(f: FightState["player"]) {
  return {
    id: f.id,
    name: f.name,
    health: f.health,
    max_health: f.maxHealth,
    attack: f.attack,
    defense: f.defense,
    special: { name: f.specialName, damage: f.specialDamage, description: f.specialDescription },
  }
}

export const virtualFight: Engine<FightState> = {
  id: "virtual-fight",
  name: "Virtual Fight",
  description: "Turn-based fight against a robot. Pick a character, then attack, defend, heal or use a special.",
  rules: [
    "You act, then the robot answers.",
    "attack deals damage from your attack stat; special hits harder.",
    "defend raises defense for the robot's answer and recovers 5% health; heal recovers 20%.",
    "The fight ends when either side reaches 0 health.",
  ],
  options: [{ name: "character", type: "string", values: CHARACTERS.map(c => c.id), default: CHARACTERS[0].id, description: "Your fighter" }],
  move: [{ name: "action", type: "string", values: [...ACTIONS], default: "attack", description: "What to do this turn" }],
  create(p) {
    const id = p.oneOf("character", CHARACTERS.map(c => c.id)) ?? CHARACTERS[0].id
    p.done()
    const s = createFight(CHARACTERS.find(c => c.id === id)!)
    return { state: s, events: [`${s.player.name} vs ${s.robot.name}`] }
  },
  play(s, p) {
    const action = p.oneOf("action", ACTIONS)
    if (!action && !p.errors.length) p.fail("action", "is required")
    p.done()
    const next = playerAction(s, action!)
    return { state: next, events: next.log }
  },
  outcome(s) {
    const hp = `${s.player.health}/${s.player.maxHealth} vs ${s.robot.health}/${s.robot.maxHealth}`
    if (!s.gameOver) return { finished: false, winner: null, summary: `Round ${s.round}; ${hp}` }
    const winner = s.winner === "Player" ? "player" : "computer"
    return { finished: true, winner, summary: `${winner === "player" ? "You win" : "The robot wins"}; ${hp}` }
  },
  view(s) {
    return { player: fighter(s.player), robot: fighter(s.robot), round: s.round }
  },
}

export const ENGINES: Record<string, Engine<any>> = Object.fromEntries(
  [ticTacToe, chess, rockPaperScissors, handyCricket, virtualFight].map(e => [e.id, e]),
)
