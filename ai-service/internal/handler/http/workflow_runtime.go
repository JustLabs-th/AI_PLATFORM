package http

import (
	"ai-service/internal/domain"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// defaultAllowlist is used as a fallback when the DB registry cannot be reached
// on startup. It mirrors the seed data in migration 018.
var defaultAllowlist = map[string]bool{
	"numpy": true, "scipy": true, "pandas": true, "matplotlib": true,
	"opencv_python": true, "opencv_python_headless": true,
	"pillow": true, "ultralytics": true, "torch": true, "torchvision": true,
	"scikit_learn": true, "paho_mqtt": true,
	"requests": true, "httpx": true, "aiohttp": true, "urllib3": true,
	"psycopg2_binary": true, "psycopg2": true, "sqlalchemy": true,
	"boto3": true, "botocore": true, "shapely": true, "pyserial": true,
	"pydantic": true, "python_dateutil": true, "pytz": true,
	"tqdm": true, "pyyaml": true, "toml": true, "python_dotenv": true,
}

// ── Version parsing ───────────────────────────────────────────────────────────

var (
	pkgNameRe    = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$`)
	exactVerRe   = regexp.MustCompile(`^[0-9]+\.[0-9]+(\.[0-9]+)?([._-][A-Za-z0-9]+)*$`)
	constraintRe = regexp.MustCompile(`^((==|>=|<=|~=|!=|<|>)[0-9]+[0-9a-zA-Z._-]*)(,\s*(==|>=|<=|~=|!=|<|>)[0-9]+[0-9a-zA-Z._-]*)*$`)
)

// normName canonicalises a package name per PEP 503 (case-fold + underscores).
func normName(name string) string {
	return strings.ToLower(strings.ReplaceAll(strings.ReplaceAll(name, "-", "_"), ".", "_"))
}

// semver parses "X.Y.Z" into [X, Y, Z]; returns nil on failure.
func semver(v string) []int {
	v = strings.TrimPrefix(v, "==")
	parts := strings.SplitN(v, ".", 3)
	r := make([]int, 3)
	for i, p := range parts {
		// strip pre-release suffix
		p = strings.FieldsFunc(p, func(c rune) bool { return c == '-' || c == '+' })[0]
		n, err := strconv.Atoi(p)
		if err != nil {
			return nil
		}
		r[i] = n
	}
	return r
}

// cmpVer returns -1/0/1 comparing semver triples.
func cmpVer(a, b []int) int {
	for i := 0; i < 3; i++ {
		ai, bi := 0, 0
		if i < len(a) {
			ai = a[i]
		}
		if i < len(b) {
			bi = b[i]
		}
		if ai < bi {
			return -1
		}
		if ai > bi {
			return 1
		}
	}
	return 0
}

// satisfiesConstraint checks whether an exact version string satisfies a
// tool-supplied constraint expression (e.g. ">=2.1,<3").
// Returns true when uncertain (better to accept than to false-block).
func satisfiesConstraint(exactVer, constraint string) bool {
	exactSV := semver(exactVer)
	if exactSV == nil {
		return true // can't parse → assume ok
	}
	for _, clause := range strings.Split(constraint, ",") {
		clause = strings.TrimSpace(clause)
		m := constraintRe.FindString(clause)
		if m == "" {
			continue
		}
		var op, ver string
		for _, opStr := range []string{"==", ">=", "<=", "~=", "!=", "<", ">"} {
			if strings.HasPrefix(clause, opStr) {
				op = opStr
				ver = strings.TrimPrefix(clause, opStr)
				break
			}
		}
		sv := semver(ver)
		if sv == nil {
			continue
		}
		c := cmpVer(exactSV, sv)
		switch op {
		case "==":
			if c != 0 {
				return false
			}
		case ">=":
			if c < 0 {
				return false
			}
		case ">":
			if c <= 0 {
				return false
			}
		case "<=":
			if c > 0 {
				return false
			}
		case "<":
			if c >= 0 {
				return false
			}
		case "!=":
			if c == 0 {
				return false
			}
		}
	}
	return true
}

// ── Resolution ────────────────────────────────────────────────────────────────

// graphRuntime mirrors the runtime section of a workflow definition JSON.
type graphRuntime struct {
	Backend       string                  `json:"backend"`
	PythonVersion string                  `json:"python_version"`
	Packages      []domain.RuntimePackage `json:"packages"`
}

// fullGraphDef includes the runtime block; nodes/edges minimal for resolution.
type fullGraphDef struct {
	SchemaVersion int          `json:"schema_version"`
	MainNodeID    string       `json:"main_node_id"`
	Runtime       graphRuntime `json:"runtime"`
	Nodes         []struct {
		ID   string `json:"id"`
		Type string `json:"type"`
		Data struct {
			ToolKey  string `json:"tool_key"`
			ToolType string `json:"toolType"`
		} `json:"data"`
	} `json:"nodes"`
	Edges []struct {
		Source string `json:"source"`
		Target string `json:"target"`
		Type   string `json:"type"`
	} `json:"edges"`
}

// ResolveRuntime merges packages from all sources and returns a validation result.
// allowlist is a map[normName]bool loaded from the package registry (DB).
func ResolveRuntime(defJSON []byte, allowlist map[string]bool) domain.ResolveRuntimeResult {
	res := domain.ResolveRuntimeResult{
		Packages:  []domain.RuntimePackage{},
		Conflicts: []domain.ResolveConflict{},
		Warnings:  []string{},
	}

	var def fullGraphDef
	if err := json.Unmarshal(defJSON, &def); err != nil {
		res.Warnings = append(res.Warnings, "could not parse definition JSON for runtime resolution")
		res.Valid = true
		return res
	}
	if def.Runtime.Backend == "deepstream" {
		res.Valid = true
		return res
	}

	pythonVer := def.Runtime.PythonVersion
	if pythonVer == "" {
		pythonVer = "3.12"
	}

	// ── 1. Collect connected tool nodes ──────────────────────────────────────
	// Every tool node in the graph is "connected" simply by having its
	// tool_key referenced from Python code text (configure_workflow() binds
	// any node with a non-empty tool_key, with no graph-edge gating at
	// runtime either) — the real Workflow editor never creates a
	// "tool_binding" edge to the main node, so gating on one here always
	// resolved zero packages for every real UI-authored workflow. Skip only
	// the main node itself; every other node's resolved type (preferring
	// data.toolType, since the editor always sets the top-level type to the
	// generic "tool" wrapper) contributes its declared runtime packages.
	mainID := def.MainNodeID
	connectedTools := map[string]string{} // node_id → tool_type
	for _, n := range def.Nodes {
		if n.ID == mainID || n.Type == "python_main" {
			continue
		}
		connectedTools[n.ID] = graphNodeType(n.Type, n.Data.ToolType)
	}

	// ── 2. Gather all requirements ───────────────────────────────────────────
	type requirement struct {
		version    string // exact or constraint
		source     string
		requiredBy string
		isExact    bool
	}

	// normalized_name → []requirement
	reqs := map[string][]requirement{}
	nameMap := map[string]string{} // normalized → original

	addReq := func(name, version, source, requiredBy string, isExact bool) {
		n := normName(name)
		nameMap[n] = name
		reqs[n] = append(reqs[n], requirement{version, source, requiredBy, isExact})
	}

	// Tool packages
	for nodeID, toolType := range connectedTools {
		m, ok := toolRegistry[toolType]
		if !ok {
			continue
		}
		for _, pkg := range m.Runtime.Packages {
			addReq(pkg.Name, pkg.VersionConstraint, "tool", nodeID, false)
		}
	}

	// User packages
	for _, pkg := range def.Runtime.Packages {
		name := strings.TrimSpace(pkg.Name)
		ver := strings.TrimSpace(pkg.Version)

		if !pkgNameRe.MatchString(name) {
			res.Conflicts = append(res.Conflicts, domain.ResolveConflict{
				Package:      name,
				Requirements: []string{"invalid package name"},
				RequiredBy:   []string{"user"},
			})
			continue
		}

		n := normName(name)
		if !allowlist[n] {
			res.Warnings = append(res.Warnings, fmt.Sprintf("package '%s' is not on the allowlist — it may be rejected by the edge runtime", name))
		}

		isExact := exactVerRe.MatchString(ver) || strings.HasPrefix(ver, "==")
		if !isExact && !constraintRe.MatchString(ver) {
			res.Conflicts = append(res.Conflicts, domain.ResolveConflict{
				Package:      name,
				Requirements: []string{ver + " (invalid version format)"},
				RequiredBy:   []string{"user"},
			})
			continue
		}
		nameMap[n] = name
		reqs[n] = append(reqs[n], requirement{ver, "user", "user", isExact})
	}

	// ── 3. Detect conflicts, build package list ──────────────────────────────
	sortedNames := make([]string, 0, len(reqs))
	for n := range reqs {
		sortedNames = append(sortedNames, n)
	}
	sort.Strings(sortedNames)

	for _, n := range sortedNames {
		rs := reqs[n]
		origName := nameMap[n]

		// Separate exact and constraint requirements
		var exactVers []requirement
		var constraintVers []requirement
		for _, r := range rs {
			if r.isExact {
				exactVers = append(exactVers, r)
			} else {
				constraintVers = append(constraintVers, r)
			}
		}

		switch {
		case len(exactVers) > 1:
			// Multiple exact versions — conflict if they differ
			first := strings.TrimPrefix(exactVers[0].version, "==")
			conflict := false
			rqts := []string{exactVers[0].version}
			rby := []string{exactVers[0].requiredBy}
			for _, r := range exactVers[1:] {
				rqts = append(rqts, r.version)
				rby = append(rby, r.requiredBy)
				if strings.TrimPrefix(r.version, "==") != first {
					conflict = true
				}
			}
			if conflict {
				res.Conflicts = append(res.Conflicts, domain.ResolveConflict{
					Package: origName, Requirements: rqts, RequiredBy: rby,
				})
				continue
			}
			// Same exact version from multiple sources — deduplicate
			res.Packages = append(res.Packages, domain.RuntimePackage{
				Name: origName, Version: first, Source: exactVers[0].source, RequiredBy: exactVers[0].requiredBy,
			})

		case len(exactVers) == 1:
			// One exact version — check it satisfies all tool constraints
			exactClean := strings.TrimPrefix(exactVers[0].version, "==")
			for _, c := range constraintVers {
				if !satisfiesConstraint(exactClean, c.version) {
					rqts := []string{exactVers[0].version}
					rby := []string{exactVers[0].requiredBy}
					for _, r := range constraintVers {
						rqts = append(rqts, r.version)
						rby = append(rby, r.requiredBy)
					}
					res.Conflicts = append(res.Conflicts, domain.ResolveConflict{
						Package: origName, Requirements: rqts, RequiredBy: rby,
					})
					goto nextPkg
				}
			}
			res.Packages = append(res.Packages, domain.RuntimePackage{
				Name: origName, Version: exactClean,
				Source: exactVers[0].source, RequiredBy: exactVers[0].requiredBy,
			})

		default:
			// Only constraints from tools — take them as-is (edge pip resolves)
			combined := make([]string, 0, len(constraintVers))
			requiredBys := make([]string, 0, len(constraintVers))
			for _, r := range constraintVers {
				combined = append(combined, r.version)
				requiredBys = append(requiredBys, r.requiredBy)
			}
			ver := strings.Join(combined, ",")
			requiredBy := strings.Join(requiredBys, ",")
			res.Packages = append(res.Packages, domain.RuntimePackage{
				Name: origName, Version: ver, Source: "tool", RequiredBy: requiredBy,
			})
		}
	nextPkg:
	}

	res.Valid = len(res.Conflicts) == 0
	return res
}

// CreateRuntimeLock builds an immutable RuntimeLock from a resolve result.
func CreateRuntimeLock(resolveResult domain.ResolveRuntimeResult, pythonVersion string) (domain.RuntimeLock, error) {
	if !resolveResult.Valid {
		return domain.RuntimeLock{}, fmt.Errorf("cannot create lock: %d conflict(s)", len(resolveResult.Conflicts))
	}
	if pythonVersion == "" {
		pythonVersion = "3.12"
	}

	// Sort packages for stable hash
	pkgs := make([]domain.RuntimePackage, len(resolveResult.Packages))
	copy(pkgs, resolveResult.Packages)
	sort.Slice(pkgs, func(i, j int) bool { return normName(pkgs[i].Name) < normName(pkgs[j].Name) })

	lock := domain.RuntimeLock{
		PythonVersion: pythonVersion,
		Packages:      pkgs,
	}

	canonical, err := json.Marshal(lock)
	if err != nil {
		return domain.RuntimeLock{}, err
	}
	sum := sha256.Sum256(canonical)
	lock.RuntimeHash = fmt.Sprintf("sha256:%x", sum)
	return lock, nil
}
