package domain

import "time"

type Department struct {
	ID          string    `db:"id"          json:"id"`
	Name        string    `db:"name"        json:"name"`
	Description string    `db:"description" json:"description"`
	CreatedAt   time.Time `db:"created_at"  json:"created_at"`
}

type User struct {
	ID                  string     `db:"id"              json:"id"`
	EmployeeID          string     `db:"employee_id"     json:"employee_id"`
	Name                string     `db:"name"            json:"name"`
	PasswordHash        string     `db:"password_hash"   json:"-"`
	FailedLoginAttempts int        `db:"failed_login_attempts" json:"-"`
	LockedUntil         *time.Time `db:"locked_until"         json:"-"`
	IsAdmin             bool       `db:"is_system_admin" json:"is_system_admin"`
	IsActive            bool       `db:"is_active"       json:"is_active"`
	DepartmentID        *string    `db:"department_id"   json:"department_id,omitempty"`
	SSOSubject          *string    `db:"sso_subject"     json:"-"`
	CreatedAt           time.Time  `db:"created_at"      json:"created_at"`
	UpdatedAt           time.Time  `db:"updated_at"      json:"updated_at"`
}

type TokenClaims struct {
	UserID     string `json:"sub"`
	EmployeeID string `json:"employee_id"`
	Name       string `json:"name"`
	IsAdmin    bool   `json:"is_admin"`
}

// SSOIdentity is what a verified OIDC login proves about a person. Claims merge the verified ID
// and access tokens (ID token wins); Roles come from the verified access token only.
type SSOIdentity struct {
	Subject string
	Claims  map[string]any
	Roles   []string
}

type AuthToken struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
}
