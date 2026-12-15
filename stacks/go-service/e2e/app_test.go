//go:build e2e

// Package e2e builds the real binary and drives it the way a user or a deploy check would.
package e2e

import (
	"bufio"
	"encoding/json"
	"net/http"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const builtCommit = "0123456789abcdef0123456789abcdef01234567"

func build(t *testing.T) string {
	bin := filepath.Join(t.TempDir(), "app")
	if out, err := exec.Command("go", "build", "-ldflags", "-X main.commit="+builtCommit, "-o", bin, "example.com/app/cmd/app").CombinedOutput(); err != nil {
		t.Fatalf("build the app: %v\n%s", err, out)
	}
	return bin
}

// serve starts `app serve` on a free port and returns its base URL and the process. It reads up to the
// server_started line; the few lines after it fit in the pipe's buffer.
func serve(t *testing.T, bin, dbPath string) (string, *exec.Cmd) {
	cmd := exec.Command(bin, "serve")
	cmd.Env = []string{"ADDR=127.0.0.1:0", "DATABASE_PATH=" + dbPath} // only what the server reads
	stdout, err := cmd.StdoutPipe()
	if err == nil {
		err = cmd.Start()
	}
	for lines := bufio.NewScanner(stdout); err == nil && lines.Scan(); {
		var line struct{ Event, Addr string }
		if json.Unmarshal(lines.Bytes(), &line) == nil && line.Event == "server_started" {
			return "http://" + line.Addr, cmd
		}
	}
	t.Fatalf("the server never logged server_started: %v", err)
	return "", nil
}

func TestNoteSurvivesRestart(t *testing.T) {
	t.Run("AC-2089-2: WHEN a note is saved through the HTTP route and the process restarts THEN the note is read back", func(t *testing.T) {
		bin, dbPath := build(t), filepath.Join(t.TempDir(), "app.db")
		base, cmd := serve(t, bin, dbPath)
		res, err := http.Post(base+"/api/v1/notes", "application/json", strings.NewReader(`{"title": "Call the bank", "body": "before Friday"}`))
		var saved struct{ ID string }
		if err != nil || res.StatusCode != http.StatusCreated || json.NewDecoder(res.Body).Decode(&saved) != nil || res.Body.Close() != nil {
			t.Fatalf("save: %v %v", res, err)
		}
		if err := cmd.Process.Kill(); err != nil || cmd.Wait() == nil {
			t.Fatalf("the first process did not end: %v", err)
		}

		base, cmd = serve(t, bin, dbPath)
		defer cmd.Process.Kill()
		res, err = http.Get(base + "/api/v1/notes/" + saved.ID)
		var got struct{ ID, Title, Body string }
		if err != nil || res.StatusCode != http.StatusOK || json.NewDecoder(res.Body).Decode(&got) != nil || res.Body.Close() != nil {
			t.Fatalf("read back: %v %v", res, err)
		}
		if got.ID != saved.ID || got.Title != "Call the bank" || got.Body != "before Friday" {
			t.Fatalf("read back %+v after the restart, want the saved note %s", got, saved.ID)
		}
	})
}

func TestVersion(t *testing.T) {
	t.Run("AC-2089-5: WHEN `app version` runs on a build with a set commit THEN it prints that commit", func(t *testing.T) {
		out, err := exec.Command(build(t), "version").Output()
		if err != nil || string(out) != builtCommit+"\n" {
			t.Fatalf("got %q, %v; want %q", out, err, builtCommit+"\n")
		}
	})
}
