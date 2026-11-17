package project

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"context"
	"errors"
	"fmt"
	"strings"
)

var (
	ErrNotFound  = errors.New("project not found")
	ErrForbidden = errors.New("forbidden")
	ErrKeyTaken  = errors.New("project key already exists")
)

type UseCase struct {
	repo repository.ProjectRepository
	// onCreate runs after a project is created (best effort, never fails Create).
	onCreate func(ctx context.Context, projectID string)
}

func New(repo repository.ProjectRepository) *UseCase {
	return &UseCase{repo: repo}
}

// SetOnCreate registers a hook that runs after every successful Create.
func (uc *UseCase) SetOnCreate(hook func(ctx context.Context, projectID string)) {
	uc.onCreate = hook
}

// Caller carries the identity context for access-control checks.
type Caller struct {
	UserID  string
	IsAdmin bool
}

// Create inserts a new project and makes the caller the owner.
func (uc *UseCase) Create(ctx context.Context, key, name, description, taskType string, deptID string, caller Caller) (*domain.Project, error) {
	if key == "" {
		key = slugify(name)
	}
	if taskType == "" {
		taskType = domain.TaskTypeObjectDetection
	}
	var deptPtr *string
	if deptID != "" {
		deptPtr = &deptID
	}
	p := &domain.Project{
		ProjectKey:   key,
		Name:         name,
		Description:  description,
		Status:       "active",
		TaskType:     taskType,
		DepartmentID: deptPtr,
		CreatedBy:    caller.UserID,
	}
	if err := uc.repo.Create(ctx, p); err != nil {
		if strings.Contains(err.Error(), "unique") {
			return nil, ErrKeyTaken
		}
		return nil, err
	}
	_ = uc.repo.AddMember(ctx, &domain.ProjectMember{
		ProjectID: p.ID,
		UserID:    caller.UserID,
		Role:      domain.ProjectRoleOwner,
	})
	if uc.onCreate != nil {
		uc.onCreate(ctx, p.ID)
	}
	return p, nil
}

// List returns projects visible to the caller.
// deptID="" means no department filter.
func (uc *UseCase) List(ctx context.Context, caller Caller, status, deptID string, limit, offset int) ([]domain.Project, int, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	return uc.repo.List(ctx, caller.UserID, caller.IsAdmin, status, deptID, limit, offset)
}

// GetByKey fetches a project and enforces visibility rules.
func (uc *UseCase) GetByKey(ctx context.Context, key string, caller Caller) (*domain.Project, error) {
	p, err := uc.repo.GetByKey(ctx, key)
	if err != nil {
		return nil, err
	}
	if p == nil {
		return nil, ErrNotFound
	}
	if !uc.canSee(ctx, p, caller) {
		return nil, ErrForbidden
	}
	return p, nil
}

// Authorize checks whether the caller may perform action on the project.
func (uc *UseCase) Authorize(ctx context.Context, projectID string, caller Caller, action string) error {
	if caller.IsAdmin {
		return nil
	}
	m, err := uc.repo.GetMember(ctx, projectID, caller.UserID)
	if err != nil {
		return err
	}
	if m != nil && domain.CanDo(m.Role, action) {
		return nil
	}
	return ErrForbidden
}

// AddMember lets an owner/admin add a member with a given role.
func (uc *UseCase) AddMember(ctx context.Context, projectID string, caller Caller, userID, role string) error {
	if err := uc.Authorize(ctx, projectID, caller, domain.ProjectActionAdmin); err != nil {
		return err
	}
	return uc.repo.AddMember(ctx, &domain.ProjectMember{
		ProjectID: projectID,
		UserID:    userID,
		Role:      role,
		InvitedBy: &caller.UserID,
	})
}

func (uc *UseCase) ListMembers(ctx context.Context, projectID string, caller Caller) ([]domain.ProjectMember, error) {
	if err := uc.Authorize(ctx, projectID, caller, domain.ProjectActionRead); err != nil {
		return nil, err
	}
	return uc.repo.ListMembers(ctx, projectID)
}

func (uc *UseCase) AddMemberByEmployeeID(ctx context.Context, projectID string, caller Caller, employeeID, role string) error {
	if role != domain.ProjectRoleOwner && role != domain.ProjectRoleMember {
		return errors.New("invalid project member role")
	}
	if err := uc.Authorize(ctx, projectID, caller, domain.ProjectActionAdmin); err != nil {
		return err
	}
	userID, err := uc.repo.GetUserIDByEmployeeID(ctx, strings.TrimSpace(employeeID))
	if err != nil {
		return err
	}
	return uc.repo.AddMember(ctx, &domain.ProjectMember{
		ProjectID: projectID,
		UserID:    userID,
		Role:      role,
		InvitedBy: &caller.UserID,
	})
}

func (uc *UseCase) UpdateMemberRole(ctx context.Context, projectID string, caller Caller, userID, role string) error {
	if role != domain.ProjectRoleOwner && role != domain.ProjectRoleMember {
		return errors.New("invalid project member role")
	}
	if err := uc.Authorize(ctx, projectID, caller, domain.ProjectActionAdmin); err != nil {
		return err
	}
	if role == domain.ProjectRoleMember {
		owners, err := uc.repo.CountOwners(ctx, projectID)
		if err != nil {
			return err
		}
		current, err := uc.repo.GetMember(ctx, projectID, userID)
		if err != nil {
			return err
		}
		if current != nil && current.Role == domain.ProjectRoleOwner && owners <= 1 {
			return errors.New("project must retain at least one owner")
		}
	}
	return uc.repo.UpdateMemberRole(ctx, projectID, userID, role)
}

func (uc *UseCase) RemoveMember(ctx context.Context, projectID string, caller Caller, userID string) error {
	if err := uc.Authorize(ctx, projectID, caller, domain.ProjectActionAdmin); err != nil {
		return err
	}
	owners, err := uc.repo.CountOwners(ctx, projectID)
	if err != nil {
		return err
	}
	current, err := uc.repo.GetMember(ctx, projectID, userID)
	if err != nil {
		return err
	}
	if current != nil && current.Role == domain.ProjectRoleOwner && owners <= 1 {
		return errors.New("project must retain at least one owner")
	}
	return uc.repo.RemoveMember(ctx, projectID, userID)
}

// Update patches name and description of a project.
func (uc *UseCase) Update(ctx context.Context, key, name, description, taskType string, caller Caller) (*domain.Project, error) {
	p, err := uc.repo.GetByKey(ctx, key)
	if err != nil {
		return nil, err
	}
	if p == nil {
		return nil, ErrNotFound
	}
	if err := uc.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, ErrForbidden
	}
	if name != "" {
		p.Name = name
	}
	if description != "" {
		p.Description = description
	}
	if taskType != "" {
		p.TaskType = taskType
	}
	if err := uc.repo.Update(ctx, p); err != nil {
		return nil, err
	}
	return p, nil
}

// Delete soft-deletes a project. Owner or admin only.
func (uc *UseCase) Delete(ctx context.Context, key string, caller Caller) error {
	p, err := uc.repo.GetByKey(ctx, key)
	if err != nil {
		return err
	}
	if p == nil {
		return ErrNotFound
	}
	if err := uc.Authorize(ctx, p.ID, caller, domain.ProjectActionDelete); err != nil {
		return ErrForbidden
	}
	return uc.repo.Delete(ctx, p.ID)
}

// Accept transitions a pending project to active. Admin only.
func (uc *UseCase) Accept(ctx context.Context, key string, caller Caller) (*domain.Project, error) {
	if !caller.IsAdmin {
		return nil, ErrForbidden
	}
	p, err := uc.repo.GetByKey(ctx, key)
	if err != nil {
		return nil, err
	}
	if p == nil {
		return nil, ErrNotFound
	}
	p.Status = "active"
	p.RejectReason = nil
	if err := uc.repo.Update(ctx, p); err != nil {
		return nil, err
	}
	return p, nil
}

// Reject transitions a pending project to rejected. Admin only.
func (uc *UseCase) Reject(ctx context.Context, key, reason string, caller Caller) (*domain.Project, error) {
	if !caller.IsAdmin {
		return nil, ErrForbidden
	}
	p, err := uc.repo.GetByKey(ctx, key)
	if err != nil {
		return nil, err
	}
	if p == nil {
		return nil, ErrNotFound
	}
	p.Status = "rejected"
	if reason != "" {
		p.RejectReason = &reason
	}
	if err := uc.repo.Update(ctx, p); err != nil {
		return nil, err
	}
	return p, nil
}

// canSee returns true if the caller is allowed to see the project.
func (uc *UseCase) canSee(ctx context.Context, p *domain.Project, caller Caller) bool {
	if caller.IsAdmin {
		return true
	}
	m, err := uc.repo.GetMember(ctx, p.ID, caller.UserID)
	return err == nil && m != nil
}

func slugify(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = strings.ReplaceAll(s, " ", "-")
	return fmt.Sprintf("%s", s)
}
