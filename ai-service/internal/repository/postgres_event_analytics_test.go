package repository

import "testing"

func TestAnalyticsFieldExpressionAllowsGovernedFields(t *testing.T) {
	for _, field := range []string{"event_type", "camera_key", "edge_key", "source.tool_key", "payload.result", "payload.metrics.score"} {
		if _, err := analyticsFieldExpression(field); err != nil {
			t.Fatalf("expected %q to be allowed: %v", field, err)
		}
	}
}

func TestAnalyticsFieldExpressionRejectsSQLSyntax(t *testing.T) {
	for _, field := range []string{"payload.x' OR 1=1--", "payload.x);DELETE", "payload.[0]"} {
		if _, err := analyticsFieldExpression(field); err == nil {
			t.Fatalf("expected %q to be rejected", field)
		}
	}
}
