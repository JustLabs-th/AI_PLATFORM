package main

import (
	"context"
	"time"
)

// sleepCtx waits for d or ctx cancellation, returning false if ctx was
// cancelled first. Every background loop in the agent paces itself with this
// so shutdown is prompt instead of waiting out a full interval.
func sleepCtx(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		d = time.Second
	}
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}
