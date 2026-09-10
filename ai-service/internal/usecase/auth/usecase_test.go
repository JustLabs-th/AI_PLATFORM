package auth

import "testing"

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
