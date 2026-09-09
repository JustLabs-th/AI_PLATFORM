package domain

import "time"

const (
	TaskTypeObjectDetection = "object_detection"
	TaskTypeClassification  = "classification"
	TaskTypeSegmentation    = "segmentation"
	TaskTypePose            = "pose"
	TaskTypeOBB             = "obb"
)

type Project struct {
	ID           string     `db:"id"              json:"id"`
	ProjectKey   string     `db:"project_key"     json:"project_key"`
	Name         string     `db:"name"            json:"name"`
	Description  string     `db:"description"     json:"description"`
	Status       string     `db:"status"          json:"status"` // pending | active | rejected
	RejectReason *string    `db:"reject_reason"   json:"reject_reason,omitempty"`
	TaskType     string     `db:"task_type"       json:"task_type"`
	Department   string     `db:"department"      json:"department"`
	DepartmentID *string    `db:"department_id"   json:"department_id,omitempty"`
	CreatedBy    string     `db:"created_by"      json:"created_by"`
	CreatedAt    time.Time  `db:"created_at"      json:"created_at"`
	UpdatedAt    time.Time  `db:"updated_at"      json:"updated_at"`
	DeletedAt    *time.Time `db:"deleted_at"      json:"deleted_at,omitempty"`
}

type ProjectMember struct {
	ID         string     `db:"id"         json:"id"`
	ProjectID  string     `db:"project_id" json:"project_id"`
	UserID     string     `db:"user_id"    json:"user_id"`
	Role       string     `db:"role"       json:"role"` // owner | member
	InvitedBy  *string    `db:"invited_by" json:"invited_by,omitempty"`
	JoinedAt   *time.Time `db:"joined_at"  json:"joined_at,omitempty"`
	CreatedAt  time.Time  `db:"created_at" json:"created_at"`
	UpdatedAt  time.Time  `db:"updated_at" json:"updated_at"`
	EmployeeID string     `db:"employee_id" json:"employee_id,omitempty"`
	UserName   string     `db:"user_name" json:"user_name,omitempty"`
}

const (
	ProjectRoleOwner  = "owner"
	ProjectRoleMember = "member"
)

const (
	ProjectActionRead   = "read"
	ProjectActionCreate = "create"
	ProjectActionUpdate = "update"
	ProjectActionDelete = "delete"
	ProjectActionAdmin  = "admin" // settings + delete + manage members
)

// CanDo returns true if the given role allows the action.
// owner → all; member → all except delete and admin.
func CanDo(role, action string) bool {
	switch role {
	case ProjectRoleOwner:
		return true
	case ProjectRoleMember:
		return action == ProjectActionRead ||
			action == ProjectActionCreate ||
			action == ProjectActionUpdate
	}
	return false
}
