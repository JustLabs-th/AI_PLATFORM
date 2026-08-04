package main

import (
	"regexp"
	"strings"
	"sync"
	"time"
)

var (
	urlCredentialPattern = regexp.MustCompile(`(?i)(rtsp|https?)://[^\s/@:]+:[^\s/@]+@`)
	bearerPattern        = regexp.MustCompile(`(?i)bearer\s+[a-z0-9._~-]+`)
)

func sanitizeDeploymentLog(line string) string {
	line = urlCredentialPattern.ReplaceAllString(line, `$1://***:***@`)
	line = bearerPattern.ReplaceAllString(line, "Bearer ***")
	line = strings.TrimSpace(line)
	if len(line) > 1500 {
		line = line[:1500] + "..."
	}
	return line
}

type deploymentLogBatcher struct {
	lines chan string
	done  chan struct{}
	once  sync.Once
}

func newDeploymentLogBatcher(report func(string)) *deploymentLogBatcher {
	b := &deploymentLogBatcher{lines: make(chan string, 512), done: make(chan struct{})}
	go func() {
		defer close(b.done)
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		pending := make([]string, 0, 30)
		flush := func() {
			if len(pending) == 0 {
				return
			}
			report(strings.Join(pending, "\n"))
			pending = pending[:0]
		}
		for {
			select {
			case line, ok := <-b.lines:
				if !ok {
					flush()
					return
				}
				line = sanitizeDeploymentLog(line)
				if line != "" {
					pending = append(pending, line)
				}
				if len(pending) >= 30 {
					flush()
				}
			case <-ticker.C:
				flush()
			}
		}
	}()
	return b
}

func (b *deploymentLogBatcher) Add(line string) {
	select {
	case b.lines <- line:
	default:
	}
}

func (b *deploymentLogBatcher) Close() {
	b.once.Do(func() { close(b.lines) })
	<-b.done
}
