package domain

import (
	"encoding/json"
	"time"
)

// Setting is one stored platform setting. Value is a JSON string for a plain setting and a sealed
// envelope for a secret one; it is never sent to a client.
type Setting struct {
	Key       string          `db:"key" json:"-"`
	Value     json.RawMessage `db:"value" json:"-"`
	Secret    bool            `db:"secret" json:"-"`
	UpdatedBy string          `db:"updated_by" json:"-"`
	UpdatedAt time.Time       `db:"updated_at" json:"-"`
}

// SettingAudit describes one change. Before and After stay nil for a secret setting.
type SettingAudit struct {
	Key    string
	Actor  string
	Action string // "set" or "clear"
	Secret bool
	Before *string
	After  *string
}
