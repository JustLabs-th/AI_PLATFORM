package auth

import (
	"errors"
	"testing"
)

func TestValidatePassword(t *testing.T) {
	tests := []struct {
		name     string
		password string
		wantErr  bool
	}{
		{name: "empty", password: "", wantErr: true},
		{name: "too short", password: "elevenchars", wantErr: true},
		{name: "leading whitespace ignored", password: "   twelve-chars", wantErr: false},
		{name: "minimum", password: "twelve-chars", wantErr: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validatePassword(tt.password)
			if (err != nil) != tt.wantErr {
				t.Fatalf("validatePassword() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func TestIsUniqueViolation(t *testing.T) {
	for msg, want := range map[string]bool{
		`pq: duplicate key value violates unique constraint "users_employee_id_key"`: true,
		`ERROR: duplicate key value violates unique constraint (SQLSTATE 23505)`:     true,
		`pq: connection refused`: false,
	} {
		if got := isUniqueViolation(errors.New(msg)); got != want {
			t.Errorf("isUniqueViolation(%q) = %v, want %v", msg, got, want)
		}
	}
}
