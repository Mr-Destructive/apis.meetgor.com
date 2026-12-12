package main

import (
	"bufio"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// config is read from $XDG_CONFIG_HOME/mg/config (default ~/.config/mg/config):
//
//	api_url = http://localhost:8787
//	color = never
//	timeout = 10s
//
// Flags override environment variables, which override this file.
type config struct {
	APIURL  string
	Color   string
	Timeout time.Duration
}

func configPath() string {
	dir := os.Getenv("XDG_CONFIG_HOME")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return ""
		}
		dir = filepath.Join(home, ".config")
	}
	return filepath.Join(dir, "mg", "config")
}

func loadConfig() (config, error) {
	var cfg config
	path := configPath()
	if path == "" {
		return cfg, nil
	}
	f, err := os.Open(path)
	if errors.Is(err, fs.ErrNotExist) {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	defer f.Close()
	return parseConfig(bufio.NewScanner(f), path)
}

func parseConfig(s *bufio.Scanner, path string) (config, error) {
	var cfg config
	for n := 1; s.Scan(); n++ {
		line := strings.TrimSpace(s.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			return cfg, fmt.Errorf("%s:%d: expected key = value", path, n)
		}
		key, value = strings.TrimSpace(key), strings.Trim(strings.TrimSpace(value), `"`)
		switch key {
		case "api_url":
			cfg.APIURL = value
		case "color":
			if value != "auto" && value != "always" && value != "never" {
				return cfg, fmt.Errorf("%s:%d: color must be auto, always or never", path, n)
			}
			cfg.Color = value
		case "timeout":
			d, err := time.ParseDuration(value)
			if err != nil {
				return cfg, fmt.Errorf("%s:%d: %v", path, n, err)
			}
			cfg.Timeout = d
		default:
			return cfg, fmt.Errorf("%s:%d: unknown key %q", path, n, key)
		}
	}
	return cfg, s.Err()
}
