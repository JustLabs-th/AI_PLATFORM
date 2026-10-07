// Package proxmox is a minimal read-only client for the Proxmox VE API,
// authenticated with an API token (use a PVEAuditor token — nothing here
// writes). Errors never contain the token.
package proxmox

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const maxBody = 4 << 20

// Client calls one Proxmox VE API endpoint.
type Client struct {
	base *url.URL
	auth string
	http *http.Client
}

// New builds a client. fingerprint is the SHA-256 of the server's leaf
// certificate (hex, colons optional): Proxmox ships a self-signed
// certificate, so the client pins it instead of trusting system roots. An
// empty fingerprint means normal CA verification.
func New(baseURL, tokenID, tokenSecret, fingerprint string) (*Client, error) {
	u, err := url.Parse(strings.TrimRight(baseURL, "/"))
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return nil, errors.New("proxmox: base URL must be https://host:port")
	}
	if tokenID == "" || tokenSecret == "" {
		return nil, errors.New("proxmox: token id and secret are required")
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	if fingerprint != "" {
		want, err := parseFingerprint(fingerprint)
		if err != nil {
			return nil, err
		}
		transport.TLSClientConfig = &tls.Config{
			MinVersion: tls.VersionTLS12,
			// Chain verification is replaced by the pin check below.
			InsecureSkipVerify: true, //nolint:gosec // certificate is pinned in VerifyPeerCertificate
			VerifyPeerCertificate: func(rawCerts [][]byte, _ [][]*x509.Certificate) error {
				if len(rawCerts) == 0 {
					return errors.New("proxmox: no server certificate")
				}
				got := sha256.Sum256(rawCerts[0])
				if !bytes.Equal(got[:], want) {
					return errors.New("proxmox: server certificate does not match the pinned fingerprint")
				}
				return nil
			},
		}
	}
	return &Client{
		base: u,
		auth: "PVEAPIToken=" + tokenID + "=" + tokenSecret,
		http: &http.Client{Transport: transport, Timeout: 8 * time.Second},
	}, nil
}

func parseFingerprint(s string) ([]byte, error) {
	b, err := hex.DecodeString(strings.ReplaceAll(strings.TrimSpace(s), ":", ""))
	if err != nil || len(b) != sha256.Size {
		return nil, errors.New("proxmox: fingerprint must be a SHA-256 hex digest")
	}
	return b, nil
}

func (c *Client) get(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base.String()+"/api2/json"+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", c.auth)
	resp, err := c.http.Do(req)
	if err != nil {
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			// url.Error repeats the URL; keep only the cause.
			return fmt.Errorf("proxmox %s: %w", path, urlErr.Err)
		}
		return fmt.Errorf("proxmox %s: %w", path, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxBody))
		return fmt.Errorf("proxmox %s: HTTP %d", path, resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, maxBody)).Decode(out)
}

// Resource is one row of /cluster/resources (type "qemu", "lxc", "node", ...).
type Resource struct {
	Type     string  `json:"type"`
	VMID     int     `json:"vmid"`
	Name     string  `json:"name"`
	Node     string  `json:"node"`
	Status   string  `json:"status"`
	Template int     `json:"template"`
	CPU      float64 `json:"cpu"` // fraction of MaxCPU, 0..1
	MaxCPU   float64 `json:"maxcpu"`
	Mem      float64 `json:"mem"`
	MaxMem   float64 `json:"maxmem"`
	Disk     float64 `json:"disk"`
	MaxDisk  float64 `json:"maxdisk"`
	Uptime   float64 `json:"uptime"`
}

// ClusterResources lists every node and guest in the cluster in one call.
func (c *Client) ClusterResources(ctx context.Context) ([]Resource, error) {
	var body struct {
		Data []Resource `json:"data"`
	}
	if err := c.get(ctx, "/cluster/resources", &body); err != nil {
		return nil, err
	}
	return body.Data, nil
}

// GuestIPv4s asks a VM's guest agent for its IPv4 addresses (all interfaces).
func (c *Client) GuestIPv4s(ctx context.Context, node string, vmid int) ([]string, error) {
	var body struct {
		Data struct {
			Result []struct {
				Addresses []struct {
					IP   string `json:"ip-address"`
					Type string `json:"ip-address-type"`
				} `json:"ip-addresses"`
			} `json:"result"`
		} `json:"data"`
	}
	path := "/nodes/" + url.PathEscape(node) + "/qemu/" + strconv.Itoa(vmid) + "/agent/network-get-interfaces"
	if err := c.get(ctx, path, &body); err != nil {
		return nil, err
	}
	var ips []string
	for _, iface := range body.Data.Result {
		for _, a := range iface.Addresses {
			if a.Type == "ipv4" {
				ips = append(ips, a.IP)
			}
		}
	}
	return ips, nil
}

// Filesystem is one entry of the QEMU guest agent's get-fsinfo result.
type Filesystem struct {
	Mountpoint string   `json:"mountpoint"`
	Type       string   `json:"type"`
	UsedBytes  *float64 `json:"used-bytes"`
	TotalBytes *float64 `json:"total-bytes"`
}

// GuestFilesystems asks a VM's guest agent for its mounted filesystems.
// It fails when the VM has no running guest agent.
func (c *Client) GuestFilesystems(ctx context.Context, node string, vmid int) ([]Filesystem, error) {
	var body struct {
		Data struct {
			Result []Filesystem `json:"result"`
		} `json:"data"`
	}
	path := "/nodes/" + url.PathEscape(node) + "/qemu/" + strconv.Itoa(vmid) + "/agent/get-fsinfo"
	if err := c.get(ctx, path, &body); err != nil {
		return nil, err
	}
	return body.Data.Result, nil
}
