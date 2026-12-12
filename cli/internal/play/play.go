// Package play runs the API's game sessions and quizzes in a terminal.
// The server owns the state; this package renders it and turns typed lines
// into moves.
package play

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/Mr-Destructive/apis.meetgor.com/cli/client"
	"github.com/Mr-Destructive/apis.meetgor.com/cli/internal/ui"
)

// Term is the terminal a game runs in.
type Term struct {
	In  *bufio.Scanner
	Out *ui.Output
}

// ErrQuit is returned when the player leaves before the game ends.
var ErrQuit = errors.New("quit")

// game renders a session state and parses one line of input into a move.
type game interface {
	render(t Term, state json.RawMessage)
	prompt() string
	parse(line string) (map[string]any, error)
}

var games = map[string]game{
	"tic-tac-toe":         ticTacToe{},
	"chess":               chess{},
	"rock-paper-scissors": rps{},
	"handy-cricket":       cricket{},
	"virtual-fight":       fight{},
}

// Games lists the playable game ids.
func Games() []string {
	return []string{"tic-tac-toe", "chess", "rock-paper-scissors", "handy-cricket", "virtual-fight"}
}

// Play starts a session (or resumes one by id) and loops until the game
// ends, input runs out, or the player types q.
func Play(ctx context.Context, c *client.Client, t Term, id string, opts map[string]any, resume string) (*client.Session, error) {
	g, ok := games[id]
	if !ok {
		return nil, fmt.Errorf("unknown game %q; games: %s", id, strings.Join(Games(), ", "))
	}
	var s *client.Session
	var err error
	if resume != "" {
		s, err = c.Session(ctx, id, resume)
	} else {
		s, err = c.CreateSession(ctx, id, opts)
	}
	if err != nil {
		return nil, err
	}
	t.Out.Printf("%s %s\n", t.Out.Dim("session"), s.ID)
	events(t, s)

	for {
		g.render(t, s.State)
		if s.Finished() {
			t.Out.Printf("\n%s\n", t.Out.Bold(s.Result.Summary))
			return s, nil
		}
		t.Out.Printf("%s ", t.Out.Cyan(g.prompt()+" (q to quit) >"))
		if !t.In.Scan() {
			t.Out.Printf("\n")
			return s, leave(t, s, id)
		}
		line := strings.TrimSpace(t.In.Text())
		if !t.Out.TTY {
			t.Out.Printf("%s\n", line) // echo piped input so transcripts read naturally
		}
		if line == "" {
			continue
		}
		if line == "q" || line == "quit" {
			return s, leave(t, s, id)
		}
		move, err := g.parse(line)
		if err != nil {
			t.Out.Printf("%s\n", t.Out.Red(err.Error()))
			continue
		}
		next, err := c.Move(ctx, id, s.ID, move, s.ETag)
		var p *client.Problem
		if errors.As(err, &p) && (p.Slug() == "invalid-move" || p.Slug() == "invalid-parameters") {
			t.Out.Printf("%s\n", t.Out.Red(p.Detail))
			continue
		}
		if err != nil {
			return s, err
		}
		s = next
		events(t, s)
	}
}

func leave(t Term, s *client.Session, id string) error {
	t.Out.Printf("Left the game. Resume within 24 hours: mg play %s --resume %s\n", id, s.ID)
	return ErrQuit
}

func events(t Term, s *client.Session) {
	for _, e := range s.LastEvents {
		t.Out.Printf("%s %s\n", t.Out.Dim("·"), e)
	}
}

// ─── Tic-tac-toe ─────────────────────────────────────────────────────────────

type ticTacToe struct{}

func (ticTacToe) render(t Term, raw json.RawMessage) {
	var s struct {
		Board [][]*string `json:"board"`
		Turn  string      `json:"turn"`
	}
	json.Unmarshal(raw, &s)
	t.Out.Printf("\n")
	for r, row := range s.Board {
		cells := make([]string, len(row))
		for c, v := range row {
			switch {
			case v == nil:
				cells[c] = t.Out.Dim(strconv.Itoa(r*3 + c + 1))
			case *v == "X":
				cells[c] = t.Out.Green("X")
			default:
				cells[c] = t.Out.Red("O")
			}
		}
		t.Out.Printf("  %s\n", strings.Join(cells, " | "))
		if r < 2 {
			t.Out.Printf("  ---------\n")
		}
	}
	t.Out.Printf("\n")
}

func (ticTacToe) prompt() string { return "cell 1-9" }

func (ticTacToe) parse(line string) (map[string]any, error) {
	n, err := strconv.Atoi(line)
	if err != nil || n < 1 || n > 9 {
		return nil, errors.New("type a cell number from 1 to 9")
	}
	return map[string]any{"row": (n - 1) / 3, "col": (n - 1) % 3}, nil
}

// ─── Chess ───────────────────────────────────────────────────────────────────

type chess struct{}

var glyphs = map[string]string{
	"K": "♔", "Q": "♕", "R": "♖", "B": "♗", "N": "♘", "P": "♙",
	"k": "♚", "q": "♛", "r": "♜", "b": "♝", "n": "♞", "p": "♟",
}

func (chess) render(t Term, raw json.RawMessage) {
	var s struct {
		Board [][]*string `json:"board"`
		Turn  string      `json:"turn"`
		Moves []string    `json:"moves"`
	}
	json.Unmarshal(raw, &s)
	t.Out.Printf("\n")
	for r, row := range s.Board {
		var b strings.Builder
		for _, v := range row {
			switch {
			case v == nil:
				b.WriteString(t.Out.Dim("·") + " ")
			case t.Out.TTY:
				b.WriteString(glyphs[*v] + " ")
			default:
				b.WriteString(*v + " ")
			}
		}
		t.Out.Printf("  %d %s\n", 8-r, b.String())
	}
	t.Out.Printf("    a b c d e f g h   %s to move\n\n", s.Turn)
}

func (chess) prompt() string { return "move like e2e4" }

func (chess) parse(line string) (map[string]any, error) {
	m := strings.ToLower(line)
	if len(m) != 4 || m[0] < 'a' || m[0] > 'h' || m[2] < 'a' || m[2] > 'h' || m[1] < '1' || m[1] > '8' || m[3] < '1' || m[3] > '8' {
		return nil, errors.New("type a move as from-square then to-square, like e2e4")
	}
	return map[string]any{"move": m}, nil
}

// ─── Rock paper scissors ─────────────────────────────────────────────────────

type rps struct{}

func (rps) render(t Term, raw json.RawMessage) {
	var s struct {
		BestOf int `json:"best_of"`
		Score  struct {
			Player   int `json:"player"`
			Computer int `json:"computer"`
		} `json:"score"`
	}
	json.Unmarshal(raw, &s)
	t.Out.Printf("  best of %d   you %d : %d computer\n", s.BestOf, s.Score.Player, s.Score.Computer)
}

func (rps) prompt() string { return "rock, paper or scissors (r/p/s)" }

func (rps) parse(line string) (map[string]any, error) {
	for _, c := range []string{"rock", "paper", "scissors"} {
		if strings.EqualFold(line, c) || strings.EqualFold(line, c[:1]) {
			return map[string]any{"choice": c}, nil
		}
	}
	return nil, errors.New("type r, p or s")
}

// ─── Hand cricket ────────────────────────────────────────────────────────────

type cricket struct{}

type innings struct {
	Runs    int `json:"runs"`
	Wickets int `json:"wickets"`
	Balls   int `json:"balls"`
}

func (cricket) render(t Term, raw json.RawMessage) {
	var s struct {
		Batting  string  `json:"batting"`
		Wickets  int     `json:"wickets"`
		Balls    int     `json:"balls_per_innings"`
		Player   innings `json:"player"`
		Computer innings `json:"computer"`
	}
	json.Unmarshal(raw, &s)
	line := func(who string, i innings) string {
		return fmt.Sprintf("%-9s %3d/%d  (%d/%d balls)", who, i.Runs, i.Wickets, i.Balls, s.Balls)
	}
	t.Out.Printf("  %s\n  %s\n", line("you", s.Player), line("computer", s.Computer))
	if s.Batting == "computer" {
		t.Out.Printf("  computer needs %d to win\n", s.Player.Runs+1-s.Computer.Runs)
	}
}

func (cricket) prompt() string { return "number 1-6" }

func (cricket) parse(line string) (map[string]any, error) {
	n, err := strconv.Atoi(line)
	if err != nil || n < 1 || n > 6 {
		return nil, errors.New("type a number from 1 to 6")
	}
	return map[string]any{"number": n}, nil
}

// ─── Virtual fight ───────────────────────────────────────────────────────────

type fight struct{}

type fighter struct {
	Name      string `json:"name"`
	Health    int    `json:"health"`
	MaxHealth int    `json:"max_health"`
	Special   struct {
		Name string `json:"name"`
	} `json:"special"`
}

func bar(o *ui.Output, f fighter) string {
	n := 0
	if f.MaxHealth > 0 {
		n = 20 * f.Health / f.MaxHealth
	}
	return fmt.Sprintf("%-16s %s%s %d/%d", f.Name, o.Green(strings.Repeat("#", n)), o.Dim(strings.Repeat(".", 20-n)), f.Health, f.MaxHealth)
}

func (fight) render(t Term, raw json.RawMessage) {
	var s struct {
		Player fighter `json:"player"`
		Robot  fighter `json:"robot"`
	}
	json.Unmarshal(raw, &s)
	t.Out.Printf("  %s\n  %s\n", bar(t.Out, s.Player), bar(t.Out, s.Robot))
}

func (fight) prompt() string { return "attack, special, defend or heal (a/s/d/h)" }

func (fight) parse(line string) (map[string]any, error) {
	for _, a := range []string{"attack", "special", "defend", "heal"} {
		if strings.EqualFold(line, a) || strings.EqualFold(line, a[:1]) {
			return map[string]any{"action": a}, nil
		}
	}
	return nil, errors.New("type a, s, d or h")
}

// ─── Quiz ────────────────────────────────────────────────────────────────────

// Quiz asks every question of a topic, then scores the answers with one
// QUERY request. Nothing is stored server side.
func Quiz(ctx context.Context, c *client.Client, t Term, topic string) (*client.Score, error) {
	d, err := c.QuizTopic(ctx, topic)
	if err != nil {
		return nil, err
	}
	t.Out.Printf("%s: %d questions\n", t.Out.Bold(d.Name), len(d.Questions))
	answers := map[int]int{}
	for i, q := range d.Questions {
		t.Out.Printf("\n%d. %s\n", i+1, q.Question)
		for j, o := range q.Options {
			t.Out.Printf("   %d) %s\n", j+1, o)
		}
		for {
			t.Out.Printf("%s ", t.Out.Cyan(fmt.Sprintf("answer 1-%d >", len(q.Options))))
			if !t.In.Scan() {
				t.Out.Printf("\n")
				return nil, ErrQuit
			}
			line := strings.TrimSpace(t.In.Text())
			if !t.Out.TTY {
				t.Out.Printf("%s\n", line)
			}
			if line == "q" || line == "quit" {
				return nil, ErrQuit
			}
			n, err := strconv.Atoi(line)
			if err == nil && n >= 1 && n <= len(q.Options) {
				answers[q.ID] = n - 1
				break
			}
			t.Out.Printf("%s\n", t.Out.Red(fmt.Sprintf("type a number from 1 to %d", len(q.Options))))
		}
	}
	score, err := c.ScoreQuiz(ctx, topic, answers)
	if err != nil {
		return nil, err
	}
	t.Out.Printf("\n%s\n", t.Out.Bold(fmt.Sprintf("Score: %d/%d (%d%%)", score.Score, score.Total, score.Percentage)))
	byID := map[int]client.Question{}
	for _, q := range d.Questions {
		byID[q.ID] = q
	}
	for _, r := range score.Results {
		if !r.Correct {
			q := byID[r.ID]
			t.Out.Printf("  %s %s: %s\n", t.Out.Red("x"), ui.Truncate(q.Question, 50), q.Options[r.CorrectAnswer])
		}
	}
	return score, nil
}
