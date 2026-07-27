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
