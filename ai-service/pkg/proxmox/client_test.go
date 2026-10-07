package proxmox

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const secret = "s3cret-token-value"

func pinOf(srv *httptest.Server) string {
	sum := sha256.Sum256(srv.Certificate().Raw)
	return hex.EncodeToString(sum[:])
}

func TestPinnedClientCallsAPIWithTokenAndParses(t *testing.T) {
	var gotAuth, gotPath string
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth, gotPath = r.Header.Get("Authorization"), r.URL.EscapedPath()
		switch {
		case strings.HasSuffix(r.URL.Path, "/cluster/resources"):
			_, _ = w.Write([]byte(`{"data":[{"type":"qemu","vmid":100,"name":"jm-core-01","node":"jm-server","status":"running","cpu":0.004,"maxcpu":8,"mem":16371142656,"maxmem":17179869184,"disk":0,"maxdisk":1073741824000,"uptime":4053525}]}`))
		default:
			_, _ = w.Write([]byte(`{"data":{"result":[{"mountpoint":"/","type":"ext4","used-bytes":317523988480,"total-bytes":6200532082688}]}}`))
		}
	}))
	defer srv.Close()

	c, err := New(srv.URL, "monitor@pve!tianyan", secret, pinOf(srv))
	if err != nil {
		t.Fatal(err)
	}
	res, err := c.ClusterResources(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if gotAuth != "PVEAPIToken=monitor@pve!tianyan="+secret || gotPath != "/api2/json/cluster/resources" {
		t.Fatalf("auth/path = %q %q", gotAuth, gotPath)
	}
	if len(res) != 1 || res[0].VMID != 100 || res[0].Mem != 16371142656 || res[0].MaxCPU != 8 {
		t.Fatalf("resources = %+v", res)
	}

	fs, err := c.GuestFilesystems(context.Background(), "node/../x", 100)
	if err != nil {
		t.Fatal(err)
	}
	if gotPath != "/api2/json/nodes/node%2F..%2Fx/qemu/100/agent/get-fsinfo" {
		t.Fatalf("node name not path-escaped: %s", gotPath)
	}
	if len(fs) != 1 || fs[0].Mountpoint != "/" || *fs[0].UsedBytes != 317523988480 {
		t.Fatalf("fs = %+v", fs)
	}
}

func TestWrongPinIsRejectedAndErrorsNeverCarryTheToken(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Error("request reached the server despite a wrong pin")
	}))
	defer srv.Close()
	wrong := strings.Repeat("ab", 32)
	c, err := New(srv.URL, "monitor@pve!tianyan", secret, wrong)
	if err != nil {
		t.Fatal(err)
	}
	_, err = c.ClusterResources(context.Background())
	if err == nil || !strings.Contains(err.Error(), "pinned fingerprint") {
		t.Fatalf("want pin mismatch, got %v", err)
	}
	if strings.Contains(err.Error(), secret) {
		t.Fatal("error leaked the token secret")
	}
}

func TestUnpinnedSelfSignedCertificateIsRejected(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer srv.Close()
	c, err := New(srv.URL, "id", secret, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.ClusterResources(context.Background()); err == nil {
		t.Fatal("self-signed certificate accepted without a pin")
	}
}

func TestHTTPErrorCarriesStatusNotToken(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "No ticket", http.StatusUnauthorized)
	}))
	defer srv.Close()
	c, _ := New(srv.URL, "id", secret, pinOf(srv))
	_, err := c.ClusterResources(context.Background())
	if err == nil || !strings.Contains(err.Error(), "HTTP 401") || strings.Contains(err.Error(), secret) {
		t.Fatalf("err = %v", err)
	}
}

func TestNewValidatesConfig(t *testing.T) {
	for name, args := range map[string][4]string{
		"http scheme":     {"http://192.168.100.8:8006", "id", secret, ""},
		"no host":         {"https://", "id", secret, ""},
		"missing secret":  {"https://h:8006", "id", "", ""},
		"bad fingerprint": {"https://h:8006", "id", secret, "zz"},
	} {
		if _, err := New(args[0], args[1], args[2], args[3]); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if _, err := New("https://h:8006", "id", secret, "78:9D:CE:AE:48:AB:CF:B9:17:58:5E:B5:1F:8E:5D:E5:83:60:37:C8:3B:6E:97:A1:BA:CD:88:6E:ED:8A:07:29"); err != nil {
		t.Errorf("colon-separated fingerprint rejected: %v", err)
	}
}
