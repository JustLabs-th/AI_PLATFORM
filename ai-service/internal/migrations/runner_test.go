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

func TestChecksumIgnoresLineEndingsButNotContent(t *testing.T) {
	lf := []byte("CREATE TABLE a (id INT);\nCREATE INDEX i ON a(id);\n")
	crlf := []byte("CREATE TABLE a (id INT);\r\nCREATE INDEX i ON a(id);\r\n")
	edited := []byte("CREATE TABLE a (id BIGINT);\nCREATE INDEX i ON a(id);\n")
	for name, body := range map[string][]byte{"lf checkout": lf, "crlf checkout": crlf} {
		m := Migration{Checksum: sha(body), LineEndingChecksums: lineEndingChecksums(body)}
		if !m.matches(sha(lf)) || !m.matches(sha(crlf)) {
			t.Errorf("%s: a line-ending-only difference was treated as an edit", name)
		}
		if m.matches(sha(edited)) {
			t.Errorf("%s: an edited migration was accepted", name)
		}
	}
}
