package repository

import (
	"database/sql"
	"errors"
)

// ErrConflict signals an optimistic-locking mismatch (row changed since the
// caller last read it) or a race-lost unique-constraint conflict.
var ErrConflict = errors.New("conflict")

// handleNotFound converts sql.ErrNoRows to nil so callers can check (row == nil).
func handleNotFound(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	return err
}
