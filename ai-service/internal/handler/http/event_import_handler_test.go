package http

import (
	"context"
	"net/http"
	"testing"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/humatest"
)

type schemaDecoyOutput struct {
	Body struct {
		// An anonymous list element: huma names its schema "Item".
		Data []struct {
			Name string `json:"name"`
		} `json:"data"`
	}
}

// ai-service 0.1.32 crash-looped in production at startup: the import result had a Go type named Item,
// and huma already uses that schema name for the anonymous list elements of the workflow handler, so
// registering the second route panicked with "duplicate name: Item". Registration is the only place
// this shows up, so the test registers the import route and then a route with an anonymous list element.
func TestEventImportRouteDoesNotClaimGenericSchemaNames(t *testing.T) {
	_, api := humatest.New(t)
	NewEventImportHandler(api, nil, nil)

	func() {
		defer func() {
			if r := recover(); r != nil {
				t.Fatalf("registering a route with anonymous list items after the import route panicked: %v", r)
			}
		}()
		huma.Register(api, huma.Operation{OperationID: "schema-decoy", Method: http.MethodGet, Path: "/decoy"},
			func(context.Context, *struct{}) (*schemaDecoyOutput, error) { return &schemaDecoyOutput{}, nil })
	}()
}
