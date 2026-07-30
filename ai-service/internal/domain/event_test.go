package domain

import "testing"

func TestNullableJSON_ScanNilLeavesEmptyPayload(t *testing.T) {
	// Regression: scanning a none-mode Event's NULL payload column into a
	// plain json.RawMessage fails with "unsupported Scan, storing
	// driver.Value type <nil>" — only ever surfaced once a real none-mode
	// Event was read back, since every prior verification used full_payload.
	var n NullableJSON
	if err := n.Scan(nil); err != nil {
		t.Fatalf("unexpected error scanning nil: %v", err)
	}
	if n != nil {
		t.Fatalf("expected nil payload after scanning SQL NULL, got %v", n)
	}
}

func TestNullableJSON_ScanBytesCopiesPayload(t *testing.T) {
	var n NullableJSON
	src := []byte(`{"tick":1}`)
	if err := n.Scan(src); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if string(n) != `{"tick":1}` {
		t.Fatalf("expected payload to round-trip, got %q", string(n))
	}
	src[0] = 'X' // mutate the source; n must own its own copy
	if string(n) != `{"tick":1}` {
		t.Fatal("NullableJSON.Scan must copy, not alias, the source bytes")
	}
}

func TestNullableJSON_ScanRejectsUnsupportedType(t *testing.T) {
	var n NullableJSON
	if err := n.Scan(42); err == nil {
		t.Fatal("expected an error scanning a non-[]byte, non-nil source")
	}
}

func TestNullableJSON_ValueEmptyIsNil(t *testing.T) {
	var n NullableJSON
	v, err := n.Value()
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if v != nil {
		t.Fatalf("expected nil driver.Value for empty payload, got %v", v)
	}
}
