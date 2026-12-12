package play

import (
	"reflect"
	"testing"
)

func TestParsers(t *testing.T) {
	ok := []struct {
		g    game
		in   string
		want map[string]any
	}{
		{ticTacToe{}, "1", map[string]any{"row": 0, "col": 0}},
		{ticTacToe{}, "6", map[string]any{"row": 1, "col": 2}},
		{chess{}, "E2E4", map[string]any{"move": "e2e4"}},
		{rps{}, "P", map[string]any{"choice": "paper"}},
		{rps{}, "scissors", map[string]any{"choice": "scissors"}},
		{cricket{}, "6", map[string]any{"number": 6}},
		{fight{}, "h", map[string]any{"action": "heal"}},
	}
	for _, c := range ok {
		got, err := c.g.parse(c.in)
		if err != nil || !reflect.DeepEqual(got, c.want) {
			t.Errorf("%T.parse(%q) = %v, %v", c.g, c.in, got, err)
		}
	}
	bad := []struct {
		g  game
		in string
	}{{ticTacToe{}, "0"}, {ticTacToe{}, "10"}, {chess{}, "e9e4"}, {chess{}, "e2"}, {rps{}, "lizard"}, {cricket{}, "7"}, {fight{}, "run"}}
	for _, c := range bad {
		if _, err := c.g.parse(c.in); err == nil {
			t.Errorf("%T.parse(%q) accepted", c.g, c.in)
		}
	}
}

func TestEveryGameHasAnEngine(t *testing.T) {
	for _, id := range Games() {
		if games[id] == nil {
			t.Errorf("no renderer for %s", id)
		}
	}
}
