package main

import (
	"crypto/rand"
	"fmt"
	"math/big"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// Launches the unmodified OP.GG client, applies the ad-free state at runtime,
// then detaches. The installation and the account store are left alone.

func main() {
	fmt.Println("OP.GG Launcher - https://github.com/Lv-Max/OP-GG-Client-AD-Patch")

	options, err := parseOptions(os.Args[1:])
	if err != nil {
		fatal(err.Error())
	}
	exe, err := findClient(options.path)
	if err != nil {
		fatal(err.Error())
	}
	if options.lowMemory {
		fmt.Println("low-memory mode (CPU rasterization)")
	}
	if !options.adBlock {
		fmt.Println("ad blocking and privacy filters disabled")
	}
	killRunning()
	fmt.Println("opening OP.GG...")
	if options.adBlock {
		err := options.startPatched(exe)
		if err == nil {
			fmt.Println("patch applied")
			holdOpen()
			return
		}
		// A failed attempt can leave the client paused. Restart without
		// the patch and keep the selected rendering mode.
		fmt.Println("patch not applied:", err)
		killRunning()
		time.Sleep(2 * time.Second)
	}
	if err := options.spawn(exe, 0); err != nil {
		fatal("failed to start client: " + err.Error())
	}
	fmt.Println("OP.GG started without the patch.")
	holdOpen()
}

func (options launchOptions) startPatched(exe string) error {
	var lastErr error
	for attempt := 1; attempt <= 2; attempt++ {
		if attempt > 1 {
			killRunning()
			time.Sleep(2 * time.Second)
		}
		port := randomPort()
		if err := options.spawn(exe, port); err != nil {
			return err
		}
		if lastErr = inject(port); lastErr == nil {
			return nil
		}
	}
	return lastErr
}

// holdOpen keeps the console visible for a few seconds so a double-click user
// can read the result before the window closes.
func holdOpen() {
	for i := 5; i > 0; i-- {
		fmt.Printf("\rclosing in %d... ", i)
		time.Sleep(time.Second)
	}
	fmt.Println()
}

func inject(port int) error {
	wsURL, err := inspectorWebSocketURL(port, 20*time.Second)
	if err != nil {
		return err
	}
	c, err := dialCDP(wsURL)
	if err != nil {
		return err
	}
	defer c.close()

	if err := applyPatch(c); err != nil {
		return err
	}
	c.evaluate(closeInspectorJS, 20*time.Second)
	return nil
}

// --- environment helpers ---------------------------------------------------

type launchOptions struct {
	path      string
	adBlock   bool
	lowMemory bool
}

func parseOptions(args []string) (launchOptions, error) {
	opts := launchOptions{adBlock: true, lowMemory: true}
	for _, arg := range args {
		switch {
		case arg == "--no-adblock":
			opts.adBlock = false
		case arg == "--no-low-memory":
			opts.lowMemory = false
		case arg == "--low-memory":
			return launchOptions{}, fmt.Errorf("low-memory mode is now on by default. Remove --low-memory from your shortcut")
		case arg == "" || strings.HasPrefix(arg, "-") || opts.path != "":
			return launchOptions{}, fmt.Errorf("usage: OP.GG Launcher.exe [--no-adblock] [--no-low-memory] [path to OP.GG.exe]")
		default:
			opts.path = arg
		}
	}
	return opts, nil
}

func findClient(path string) (string, error) {
	if path != "" {
		// Resolve against the caller's directory before command sets cmd.Dir.
		if fileExists(path) {
			return filepath.Abs(path)
		}
		return "", fmt.Errorf("given path does not exist: %s", path)
	}
	candidates := []string{
		filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "OP.GG", "OP.GG.exe"),
		filepath.Join(os.Getenv("ProgramFiles"), "OP.GG", "OP.GG.exe"),
	}
	for _, p := range candidates {
		if fileExists(p) {
			return p, nil
		}
	}
	return "", fmt.Errorf("OP.GG.exe not found. Pass its path to the launcher")
}

func fileExists(p string) bool {
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

func killRunning() bool {
	out, _ := exec.Command("tasklist", "/FI", "IMAGENAME eq OP.GG.exe", "/NH").Output()
	if !strings.Contains(string(out), "OP.GG.exe") {
		return false
	}
	exec.Command("taskkill", "/IM", "OP.GG.exe", "/F").Run()
	return true
}

func (opts launchOptions) command(exe string, port int) *exec.Cmd {
	var args []string
	if opts.adBlock && port > 0 {
		args = append(args, fmt.Sprintf("--inspect-brk=127.0.0.1:%d", port))
	}
	if opts.lowMemory {
		args = append(args, "--disable-gpu-rasterization")
	}
	cmd := exec.Command(exe, args...)
	cmd.Dir = filepath.Dir(exe)
	return cmd
}

func (opts launchOptions) spawn(exe string, port int) error {
	cmd := opts.command(exe, port)
	if err := cmd.Start(); err != nil {
		return err
	}
	// Detach: let the client keep running after the launcher exits.
	go func() { cmd.Process.Release() }()
	return nil
}

func randomPort() int {
	n, err := rand.Int(rand.Reader, big.NewInt(20000))
	if err != nil {
		return 39217
	}
	return 30000 + int(n.Int64())
}

func fatal(msg string) {
	fmt.Println("error:", msg)
	fmt.Println()
	fmt.Println("press Enter to close...")
	fmt.Scanln()
	os.Exit(1)
}
