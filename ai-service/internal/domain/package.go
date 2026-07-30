package domain

import "time"

// PythonPackage is an entry in the managed Python package registry.
type PythonPackage struct {
	Name              string    `db:"name"               json:"name"`
	DisplayName       string    `db:"display_name"       json:"display_name"`
	Description       string    `db:"description"        json:"description"`
	Allowed           bool      `db:"allowed"            json:"allowed"`
	VersionConstraint string    `db:"version_constraint" json:"version_constraint,omitempty"`
	AddedBy           string    `db:"added_by"           json:"added_by"`
	CreatedAt         time.Time `db:"created_at"         json:"created_at"`
	UpdatedAt         time.Time `db:"updated_at"         json:"updated_at"`
}

// PackageSettings controls global package install behaviour.
type PackageSettings struct {
	MaxPackagesPerWorkflow int  `json:"max_packages_per_workflow"`
	AllowUnlisted         bool `json:"allow_unlisted"`
}

// PythonPackageFile is an admin-uploaded wheel file attached to an allowed
// registry package, served to Edges via the internal PEP 503 simple index
// (GET /v1/pip/simple/...) so pip can install from local network only, with
// no public internet.
type PythonPackageFile struct {
	ID          string    `db:"id"           json:"id"`
	PackageName string    `db:"package_name" json:"package_name"`
	Filename    string    `db:"filename"     json:"filename"`
	StorageKey  string    `db:"storage_key"  json:"storage_key"`
	SizeBytes   int64     `db:"size_bytes"   json:"size_bytes"`
	SHA256      string    `db:"sha256"       json:"sha256"`
	UploadedBy  string    `db:"uploaded_by"  json:"uploaded_by"`
	CreatedAt   time.Time `db:"created_at"   json:"created_at"`
}
