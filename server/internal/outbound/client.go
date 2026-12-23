// Package outbound constrains requests to explicitly configured destinations.
package outbound

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

func Validate(raw string, allowPrivate bool) error {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
		return errors.New("invalid endpoint URL")
	}
	if u.Scheme != "https" && !(allowPrivate && u.Scheme == "http") {
		return errors.New("endpoint requires verified HTTPS; internal HTTP must be explicitly allowed")
	}
	if strings.Contains(u.Hostname(), "%") {
		return errors.New("invalid endpoint host")
	}
	return nil
}
func SafeIP(ip net.IP, allowPrivate bool) bool {
	if ip == nil || ip.IsUnspecified() || ip.IsMulticast() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() {
		return false
	}
	if !allowPrivate && (ip.IsPrivate() || ip.IsLoopback()) {
		return false
	}
	return true
}
func Client(allowPrivate bool) *http.Client {
	return newClient(allowPrivate, allowPrivate, true)
}

// ModelClient separates private-network access from explicit plaintext HTTP
// permission. TLS certificates are always verified, including with HTTP enabled.
func ModelClient(allowPrivate, allowHTTP bool) *http.Client {
	return newClient(allowPrivate, allowHTTP, false)
}

// ClientWithOptions returns a guarded HTTP client supporting explicit private
// network access, explicit plaintext HTTP (when configured by URL scheme), and
// an optional custom PEM CA bundle without ever skipping TLS verification.
func ClientWithOptions(allowPrivate, allowHTTP bool, customCAPEM string) (*http.Client, error) {
	client := newClient(allowPrivate, allowHTTP, false)
	trimmed := strings.TrimSpace(customCAPEM)
	if trimmed == "" {
		return client, nil
	}
	pool, err := x509.SystemCertPool()
	if err != nil || pool == nil {
		pool = x509.NewCertPool()
	}
	if !pool.AppendCertsFromPEM([]byte(trimmed)) {
		return nil, errors.New("custom CA must be a valid PEM certificate")
	}
	guarded := client.Transport.(guardedTransport)
	if guarded.base.TLSClientConfig == nil {
		guarded.base.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12}
	} else {
		guarded.base.TLSClientConfig = guarded.base.TLSClientConfig.Clone()
	}
	guarded.base.TLSClientConfig.RootCAs = pool
	client.Transport = guarded
	return client, nil
}

func newClient(allowPrivate, allowHTTP, privateHTTPOnly bool) *http.Client {
	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	// Avoid proxy-based bypasses of destination validation.
	transport.Proxy = nil
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		host, port, err := net.SplitHostPort(address)
		if err != nil {
			return nil, err
		}
		ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
		if err != nil {
			return nil, errors.New("endpoint DNS resolution failed")
		}
		for _, candidate := range ips {
			if !SafeIP(candidate.IP, allowPrivate) || ctx.Value(plainHTTPKey{}) == true && !candidate.IP.IsPrivate() && !candidate.IP.IsLoopback() {
				return nil, errors.New("endpoint resolves to a forbidden network address")
			}
		}
		for _, candidate := range ips {
			conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(candidate.IP.String(), port))
			if err == nil {
				return conn, nil
			}
		}
		return nil, errors.New("endpoint connection failed")
	}
	return &http.Client{Transport: guardedTransport{base: transport, allowHTTP: allowHTTP, privateHTTPOnly: privateHTTPOnly}, Timeout: 45 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return errors.New("endpoint redirects are not allowed") }}
}
