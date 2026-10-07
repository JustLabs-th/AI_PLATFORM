package migrations

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"fmt"
	"io/fs"
	"sort"
	"strings"
)

const ledgerDDL = `CREATE TABLE IF NOT EXISTS schema_migrations (
filename TEXT PRIMARY KEY,
checksum_sha256 CHAR(64) NOT NULL,
applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`

type Migration struct {
	Filename string
	SQL      string
	Checksum string
	// LineEndingChecksums are the checksums of the same file with only its
	// line endings changed (all LF, all CRLF). A Windows checkout with
	// core.autocrlf rewrites them, and the ledger already holds both kinds, so
	// they must not read as an edited migration. Any content change still does.
	LineEndingChecksums []string
}

func sha(body []byte) string {
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:])
}

func lineEndingChecksums(body []byte) []string {
	lf := strings.ReplaceAll(string(body), "\r\n", "\n")
	crlf := strings.ReplaceAll(lf, "\n", "\r\n")
	return []string{sha([]byte(lf)), sha([]byte(crlf))}
}

// matches reports whether a recorded checksum belongs to this migration's
// content, ignoring line endings.
func (m Migration) matches(recorded string) bool {
	if recorded == m.Checksum {
		return true
	}
	for _, alt := range m.LineEndingChecksums {
		if recorded == alt {
			return true
		}
	}
	return false
}

func Discover(source fs.FS) ([]Migration, error) {
	entries, err := fs.ReadDir(source, ".")
	if err != nil {
		return nil, fmt.Errorf("read migrations: %w", err)
	}
	var found []Migration
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		body, err := fs.ReadFile(source, entry.Name())
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", entry.Name(), err)
		}
		found = append(found, Migration{
			Filename:            entry.Name(),
			SQL:                 string(body),
			Checksum:            sha(body),
			LineEndingChecksums: lineEndingChecksums(body),
		})
	}
	sort.Slice(found, func(i, j int) bool { return found[i].Filename < found[j].Filename })
	if len(found) == 0 {
		return nil, fmt.Errorf("no migration files found")
	}
	return found, nil
}

func Apply(ctx context.Context, db *sql.DB, migrations []Migration, baselineThrough string) error {
	if _, err := db.ExecContext(ctx, ledgerDDL); err != nil {
		return fmt.Errorf("create migration ledger: %w", err)
	}
	for _, migration := range migrations {
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return fmt.Errorf("begin %s: %w", migration.Filename, err)
		}
		baseline := baselineThrough != "" && migration.Filename <= baselineThrough
		if err := applyOne(ctx, tx, migration, baseline); err != nil {
			_ = tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit %s: %w", migration.Filename, err)
		}
	}
	return nil
}

func applyOne(ctx context.Context, tx *sql.Tx, migration Migration, baseline bool) error {
	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(731947221)`); err != nil {
		return fmt.Errorf("lock migrations: %w", err)
	}
	var recorded string
	err := tx.QueryRowContext(ctx, `SELECT checksum_sha256 FROM schema_migrations WHERE filename = $1`, migration.Filename).Scan(&recorded)
	if err == nil {
		if !migration.matches(recorded) {
			return fmt.Errorf("migration %s checksum changed: database=%s source=%s", migration.Filename, recorded, migration.Checksum)
		}
		return nil
	}
	if err != sql.ErrNoRows {
		return fmt.Errorf("read migration %s: %w", migration.Filename, err)
	}
	if !baseline {
		if _, err := tx.ExecContext(ctx, migration.SQL); err != nil {
			return fmt.Errorf("apply %s: %w", migration.Filename, err)
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO schema_migrations (filename, checksum_sha256) VALUES ($1, $2)`, migration.Filename, migration.Checksum); err != nil {
		return fmt.Errorf("record %s: %w", migration.Filename, err)
	}
	return nil
}
