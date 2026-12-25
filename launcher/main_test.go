package main

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestRelativeClientPath(t *testing.T) {
	t.Chdir(t.TempDir())
	const dir = "OP.GG Desktop"
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	relative := filepath.Join(dir, "OP.GG.exe")
	if err := os.WriteFile(relative, nil, 0600); err != nil {
		t.Fatal(err)
	}
	exe, err := findClient(relative)
	if err != nil {
		t.Fatal(err)
	}
	cmd := (launchOptions{}).command(exe, 0)
	if !filepath.IsAbs(cmd.Path) || !fileExists(cmd.Path) || cmd.Dir != filepath.Dir(cmd.Path) {
		t.Fatalf("unexpected executable %q in %q", cmd.Path, cmd.Dir)
	}
}

func TestLaunchOptions(t *testing.T) {
	const client = "C:/Apps/OP.GG Desktop/OP.GG.exe"
	for _, tc := range []struct {
		args  []string
		path  string
		block bool
		low   bool
	}{
		{nil, "", true, true},
		{[]string{client}, client, true, true},
		{[]string{"--no-low-memory"}, "", true, false},
		{[]string{"--no-adblock"}, "", false, true},
		{[]string{"--no-adblock", "--no-low-memory"}, "", false, false},
		{[]string{"--no-low-memory", client, "--no-adblock"}, client, false, false},
		{[]string{client, "--no-adblock", "--no-adblock"}, client, false, true},
		{[]string{"--no-low-memory", "--no-low-memory", client}, client, true, false},
	} {
		opts, err := parseOptions(tc.args)
		if err != nil || opts.path != tc.path || opts.adBlock != tc.block || opts.lowMemory != tc.low {
			t.Fatalf("parseOptions(%q) = %+v, %v", tc.args, opts, err)
		}
		// A zero port represents a direct launch or a fallback after a failed patch.
		for _, port := range []int{34000, 0} {
			want := []string{client}
			if tc.block && port != 0 {
				want = append(want, "--inspect-brk=127.0.0.1:34000")
			}
			if tc.low {
				want = append(want, "--disable-gpu-rasterization")
			}
			if got := opts.command(client, port).Args; !slices.Equal(got, want) {
				t.Errorf("args %q, got %q, want %q", tc.args, got, want)
			}
		}
	}
}

func TestRejectInvalidOptions(t *testing.T) {
	for _, args := range [][]string{{"--low-memory"}, {"--adblock"}, {"--no-low-mem"}, {"a.exe", "b.exe"}, {""}} {
		if _, err := parseOptions(args); err == nil {
			t.Errorf("accepted %q", args)
		}
	}
}
