package repository

import (
	"strings"
	"testing"
	"time"

	"ai-service/internal/domain"
)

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

func TestBuildEventAnalyticsSQLTotalHasNoConstantGroupBy(t *testing.T) {
	end := time.Now().UTC()
	query, args, err := buildEventAnalyticsSQL("project-1", domain.EventAnalyticsQuery{
		Measure: "count", EventType: "sizemark.read", Start: end.Add(-time.Hour), End: end,
	})
	if err != nil {
		t.Fatal(err)
	}
	// PostgreSQL rejects GROUP BY/ORDER BY on a string constant; a KPI total
	// must be a plain aggregate.
	for _, clause := range []string{"GROUP BY", "ORDER BY", "LIMIT"} {
		if strings.Contains(query, clause) {
			t.Fatalf("KPI total must not use %s: %s", clause, query)
		}
	}
	if len(args) != 4 {
		t.Fatalf("expected project, start, end, event_type args, got %d", len(args))
	}
}

func TestBuildEventAnalyticsSQLGroupsByDimensionAndBucket(t *testing.T) {
	end := time.Now().UTC()
	for _, q := range []domain.EventAnalyticsQuery{
		{Measure: "count", Dimension: "payload.text", Start: end.Add(-time.Hour), End: end},
		{Measure: "count", TimeBucket: "hour", Start: end.Add(-time.Hour), End: end},
	} {
		query, _, err := buildEventAnalyticsSQL("project-1", q)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(query, "GROUP BY") || strings.Contains(query, "GROUP BY 'Total'") {
			t.Fatalf("grouped query must group by an expression: %s", query)
		}
	}
}
