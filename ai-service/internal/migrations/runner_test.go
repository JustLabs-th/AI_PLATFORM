package migrations

import (
	"testing"
	"testing/fstest"
)

func TestDiscoverUsesFullFilenameOrderAndChecksum(t *testing.T) {
	got, err := Discover(fstest.MapFS{
		"002_z.sql": &fstest.MapFile{Data: []byte("SELECT 2;")},
		"002_a.sql": &fstest.MapFile{Data: []byte("SELECT 1;")},
		"README.md": &fstest.MapFile{Data: []byte("ignored")},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].Filename != "002_a.sql" || got[1].Filename != "002_z.sql" {
		t.Fatalf("unexpected order: %#v", got)
	}
	if got[0].Checksum != "17db4fd369edb9244b9f91d9aeed145c3d04ad8ba6e95d06247f07a63527d11a" {
		t.Fatalf("unexpected checksum: %s", got[0].Checksum)
	}
}

func TestDiscoverRejectsEmptyDirectory(t *testing.T) {
	if _, err := Discover(fstest.MapFS{}); err == nil {
		t.Fatal("expected empty migration directory to fail")
	}
}
