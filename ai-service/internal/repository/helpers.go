package repository

import (
	"database/sql"
	"errors"

	"github.com/lib/pq"
)

// ErrConflict signals an optimistic-locking mismatch (row changed since the
// caller last read it) or a race-lost unique-constraint conflict.
var ErrConflict = errors.New("conflict")

// handleNotFound converts "no row" conditions to nil so callers can check
// (row == nil) instead of threading a driver-level error up as a 500.
// Covers two cases: sql.ErrNoRows (query matched zero rows), and Postgres
// error 22P02 invalid_text_representation (the caller passed a malformed
// value — e.g. a non-UUID string like "undefined" — into a uuid-typed
// WHERE clause; that's a not-found from the caller's perspective, not a
// server fault).
func handleNotFound(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	var pqErr *pq.Error
	if errors.As(err, &pqErr) && pqErr.Code == "22P02" {
		return nil
	}
	return err
}
