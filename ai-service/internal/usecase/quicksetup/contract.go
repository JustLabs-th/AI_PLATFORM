package quicksetup

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
)

// Contract check: follows values from `event` through models → objects →
// loop variables and verifies every field access and every literal compared
// with class_name / zone_name / zone_id / transition against the Workflow's
// LogicContext. It is conservative: anything it cannot type (dynamic keys,
// values flowing through helpers) is left to the dry-run instead of guessed.

type valueKind int

const (
	valUnknown valueKind = iota
	valEvent
	valModels
	valModelItems  // event.models.items()
	valModelValues // event.models.values()
	valModelResult
	valObjectList
	valObject
	valPeopleList
	valPerson
	valKeypointList
	valKeypoint
	valTools
	valToolGroup
	valField
	valMeasurements  // event.measurements
	valMeasurement   // event.measurements["<measure key>"]
	valMeasureGroups // ...["<measure key>"].groups
	valMeasureGroup  // one entry of groups
)

type typedValue struct {
	kind  valueKind
	model string // model node key, or the measure node key for measurement values; "" means any
	tool  string
	field string
	owner valueKind
}

type accessorKind int

const (
	accAttr accessorKind = iota
	accItem
	accCall
)

type accessor struct {
	kind     accessorKind
	key      string
	dynamic  bool
	argStart int
	argEnd   int
	end      int // token index just after this accessor
}

var dictMethods = map[string]bool{
	"get": true, "keys": true, "items": true, "values": true, "copy": true, "to_dict": true,
	"pop": true, "setdefault": true, "update": true,
}

var pythonKeywords = map[string]bool{
	"False": true, "None": true, "True": true, "and": true, "as": true, "assert": true, "async": true,
	"await": true, "break": true, "class": true, "continue": true, "def": true, "del": true, "elif": true,
	"else": true, "except": true, "finally": true, "for": true, "from": true, "global": true, "if": true,
	"import": true, "in": true, "is": true, "lambda": true, "nonlocal": true, "not": true, "or": true,
	"pass": true, "raise": true, "return": true, "try": true, "while": true, "with": true, "yield": true,
}

const maxContractErrors = 5

type contractChecker struct {
	lc       LogicContext
	toks     []pyToken
	bindings map[string]typedValue
	conflict map[string]bool
	errors   []string
}

// contractValidationError returns "" when code only uses what the Workflow's
// Node Setup provides, or a "; "-joined list of every violation found.
func contractValidationError(code string, lc LogicContext) string {
	toks, err := tokenizePython(code)
	if err != nil {
		return err.Error()
	}
	checker := &contractChecker{lc: lc, toks: toks, bindings: map[string]typedValue{}, conflict: map[string]bool{}}
	// Typed bindings can depend on each other, so resolve them to a fixpoint
	// first; the final pass also records untyped reuse of a name, which turns
	// that name's checks off instead of risking a false violation.
	for pass := 0; pass < 3; pass++ {
		checker.bindNames(false)
	}
	checker.bindNames(true)
	checker.checkChains()
	return strings.Join(checker.errors, "; ")
}

func (c *contractChecker) fail(format string, args ...any) {
	message := fmt.Sprintf(format, args...)
	if len(c.errors) < maxContractErrors && !slices.Contains(c.errors, message) {
		c.errors = append(c.errors, message)
	}
}

func (c *contractChecker) rootType(i int) typedValue {
	tok := c.toks[i]
	if tok.kind != tokName || pythonKeywords[tok.text] || (i > 0 && isOp(c.toks[i-1], ".")) {
		return typedValue{}
	}
	switch tok.text {
	case "event":
		return typedValue{kind: valEvent}
	case "tools":
		return typedValue{kind: valTools}
	}
	if c.conflict[tok.text] {
		return typedValue{}
	}
	return c.bindings[tok.text]
}

func (c *contractChecker) accessors(i int) []accessor {
	var out []accessor
	for i < len(c.toks) {
		tok := c.toks[i]
		switch {
		case isOp(tok, ".") && i+1 < len(c.toks) && c.toks[i+1].kind == tokName:
			out = append(out, accessor{kind: accAttr, key: c.toks[i+1].text, end: i + 2})
			i += 2
		case isOp(tok, "["):
			closing := matchingClose(c.toks, i)
			item := accessor{kind: accItem, dynamic: true, end: closing + 1}
			if closing == i+2 && c.toks[i+1].kind == tokString && !c.toks[i+1].fstring {
				item.key, item.dynamic = c.toks[i+1].text, false
			}
			out = append(out, item)
			i = closing + 1
		case isOp(tok, "("):
			closing := matchingClose(c.toks, i)
			out = append(out, accessor{kind: accCall, argStart: i + 1, argEnd: closing, end: closing + 1})
			i = closing + 1
		default:
			return out
		}
	}
	return out
}

// firstStringArg returns a call's first argument when it is a plain string
// literal standing alone.
func (c *contractChecker) firstStringArg(call accessor) (string, bool) {
	if call.argStart >= call.argEnd || c.toks[call.argStart].kind != tokString || c.toks[call.argStart].fstring {
		return "", false
	}
	next := c.toks[call.argStart+1]
	if call.argStart+1 == call.argEnd || isOp(next, ",") {
		return c.toks[call.argStart].text, true
	}
	return "", false
}

func isMapping(kind valueKind) bool {
	switch kind {
	case valEvent, valModels, valModelResult, valObject, valPerson, valKeypoint,
		valMeasurements, valMeasurement, valMeasureGroup:
		return true
	}
	return false
}

// evaluate walks accessors from a typed root. It returns the resulting value,
// how many accessors it consumed while the value was still typed, and records
// contract violations when report is true.
func (c *contractChecker) evaluate(root typedValue, accs []accessor, report bool) (typedValue, int) {
	current := root
	for i := 0; i < len(accs); i++ {
		if current.kind == valUnknown || current.kind == valField {
			return current, i
		}
		a := accs[i]
		key, dynamic := a.key, a.dynamic
		consumed := 1
		if isMapping(current.kind) && a.kind == accAttr && i+1 < len(accs) && accs[i+1].kind == accCall {
			if a.key == "get" {
				key, dynamic = "", true
				if literal, ok := c.firstStringArg(accs[i+1]); ok {
					key, dynamic = literal, false
				}
				consumed = 2
			} else if dictMethods[a.key] {
				switch {
				case current.kind == valModels && a.key == "items":
					current = typedValue{kind: valModelItems}
				case current.kind == valModels && a.key == "values":
					current = typedValue{kind: valModelValues}
				default:
					current = typedValue{}
				}
				i++
				continue
			}
		}
		if a.kind == accCall {
			return typedValue{}, i
		}
		next := c.step(current, key, dynamic, a.kind, report)
		i += consumed - 1
		if next.kind == valToolGroup && i+2 < len(accs) {
			c.checkToolCall(next.tool, accs[i+1], accs[i+2], report)
			return typedValue{}, i + 3
		}
		current = next
	}
	return current, len(accs)
}

func (c *contractChecker) step(current typedValue, key string, dynamic bool, kind accessorKind, report bool) typedValue {
	fail := func(format string, args ...any) typedValue {
		if report {
			c.fail(format, args...)
		}
		return typedValue{}
	}
	if dynamic {
		switch current.kind {
		case valObjectList:
			return typedValue{kind: valObject, model: current.model}
		case valPeopleList:
			return typedValue{kind: valPerson, model: current.model}
		case valKeypointList:
			return typedValue{kind: valKeypoint}
		case valMeasureGroups:
			return typedValue{kind: valMeasureGroup, model: current.model}
		}
		return typedValue{}
	}
	switch current.kind {
	case valEvent:
		if key == "measurements" {
			if !slices.Contains(c.activeEventFields(), key) {
				return fail("event.measurements is never set: this Workflow has no Image Measure node on a model that emits frame events")
			}
			return typedValue{kind: valMeasurements}
		}
		if key == "models" {
			if !c.lc.hasEventKind(eventKindFrame) {
				return fail("event.models is never set: this Workflow has no primary detection model")
			}
			return typedValue{kind: valModels}
		}
		if dictMethods[key] {
			return typedValue{}
		}
		if slices.Contains(c.activeEventFields(), key) {
			return typedValue{kind: valField, field: key, owner: valEvent}
		}
		if slices.Contains(zoneEventFields, key) {
			return fail("event.%s never exists: no camera zones are configured, so there are no zone_transition events (frame events carry only %s)", key, strings.Join(frameEventFields, ", "))
		}
		return fail("event has no field %q; available fields are %s", key, strings.Join(c.activeEventFields(), ", "))
	case valModels:
		if dictMethods[key] && kind == accAttr {
			return typedValue{}
		}
		if c.lc.model(key) == nil {
			return fail("event.models has no key %q; the model node keys are %s", key, quotedList(c.modelKeys()))
		}
		return typedValue{kind: valModelResult, model: key}
	case valModelResult:
		model := c.lc.model(current.model)
		switch key {
		case "task":
			return typedValue{kind: valField, field: key, owner: valModelResult}
		case "objects":
			if model != nil && model.Task == "pose" {
				return fail("model %q is a pose model: use .people, not .objects", current.model)
			}
			return typedValue{kind: valObjectList, model: current.model}
		case "people":
			if model != nil && model.Task != "pose" {
				return fail("model %q is a detection model: use .objects, not .people", current.model)
			}
			return typedValue{kind: valPeopleList, model: current.model}
		case "detections":
			return fail("model results have no detections field; use event.models[%q].objects", firstNonEmpty(current.model, "model-key"))
		}
		if dictMethods[key] {
			return typedValue{}
		}
		return fail("a model result has only task and objects (detect) or people (pose), not %q", key)
	case valMeasurements:
		if dictMethods[key] && kind == accAttr {
			return typedValue{}
		}
		if c.lc.measure(key) == nil {
			return fail("event.measurements has no key %q; the Image Measure node keys are %s", key, quotedList(c.measureKeys()))
		}
		return typedValue{kind: valMeasurement, model: key}
	case valMeasurement:
		if key == "groups" {
			if measure := c.lc.measure(current.model); measure != nil && measure.CenterMode != "groups" {
				return fail("Image Measure %q uses center_mode row, so its result has no groups", current.model)
			}
			return typedValue{kind: valMeasureGroups, model: current.model}
		}
		if slices.Contains(measurementFields, key) {
			return typedValue{kind: valField, field: key, owner: valMeasurement}
		}
		if dictMethods[key] {
			return typedValue{}
		}
		return fail("an Image Measure result has no field %q; it has only %s", key, strings.Join(measurementFields, ", "))
	case valMeasureGroup:
		if slices.Contains(measureGroupFields, key) {
			return typedValue{kind: valField, field: key, owner: valMeasureGroup}
		}
		if dictMethods[key] {
			return typedValue{}
		}
		return fail("an Image Measure group has no field %q; a group has only %s", key, strings.Join(measureGroupFields, ", "))
	case valObjectList, valPeopleList, valKeypointList, valMeasureGroups:
		return typedValue{}
	case valObject:
		if slices.Contains(objectFields, key) {
			return typedValue{kind: valField, field: key, owner: valObject, model: current.model}
		}
		if dictMethods[key] {
			return typedValue{}
		}
		return fail("model objects have no field %q; an object has only %s (zone and transition fields exist only on zone_transition events)", key, strings.Join(objectFields, ", "))
	case valPerson:
		if key == "keypoints" {
			return typedValue{kind: valKeypointList}
		}
		if slices.Contains(personFields, key) {
			return typedValue{kind: valField, field: key, owner: valPerson}
		}
		if dictMethods[key] {
			return typedValue{}
		}
		return fail("pose people have no field %q; a person has only %s", key, strings.Join(personFields, ", "))
	case valKeypoint:
		if slices.Contains(keypointFields, key) {
			return typedValue{kind: valField, field: key, owner: valKeypoint}
		}
		if dictMethods[key] {
			return typedValue{}
		}
		return fail("pose keypoints have no field %q; a keypoint has only %s", key, strings.Join(keypointFields, ", "))
	case valTools:
		if kind != accAttr {
			return typedValue{}
		}
		if key == "logs" {
			return typedValue{kind: valToolGroup, tool: key}
		}
		if _, callable := metadataToolFunctionNames[key]; !callable {
			return fail("tools.%s cannot be used in main(event): DeepStream already did that work or the tool is not available to metadata logic", key)
		}
		if !c.lc.hasTool(key) {
			return fail("tools.%s needs a %s node, but none is connected to this Workflow", key, key)
		}
		return typedValue{kind: valToolGroup, tool: key}
	}
	return typedValue{}
}

func (c *contractChecker) checkToolCall(tool string, function, call accessor, report bool) {
	if !report || function.kind != accAttr || call.kind != accCall {
		return
	}
	if tool == "logs" {
		if !slices.Contains(logsFunctions, function.key) {
			c.fail("tools.logs.%s does not exist; use %s", function.key, strings.Join(logsFunctions, ", "))
		}
		return
	}
	if !slices.Contains(metadataToolFunctionNames[tool], function.key) {
		c.fail("tools.%s.%s does not exist; available: %s", tool, function.key, strings.Join(metadataToolFunctionNames[tool], ", "))
		return
	}
	nodeKey, ok := c.firstStringArg(call)
	if !ok {
		c.fail("the first argument of tools.%s.%s must be the node key string %s", tool, function.key, quotedList(c.lc.toolNodeKeys(tool)))
		return
	}
	if !slices.Contains(c.lc.toolNodeKeys(tool), nodeKey) {
		c.fail("%q is not a %s node of this Workflow; use %s", nodeKey, tool, quotedList(c.lc.toolNodeKeys(tool)))
	}
}

// bindNames types loop and assignment targets so that later accesses such as
// `for obj in event.models["m"].objects: obj.zone_id` are checked too.
func (c *contractChecker) bindNames(recordUntyped bool) {
	for i := 0; i < len(c.toks); i++ {
		switch {
		case isName(c.toks[i], "for"):
			c.bindFor(i, recordUntyped)
		case c.toks[i].kind == tokName && i+2 < len(c.toks) && isOp(c.toks[i+1], "=") &&
			(i == 0 || c.toks[i-1].kind == tokNewline || isOp(c.toks[i-1], ":", ";")):
			value, _ := c.expressionType(i + 2)
			if isTyped(value) || recordUntyped {
				c.bind(c.toks[i].text, value)
			}
		}
	}
}

func isTyped(value typedValue) bool {
	switch value.kind {
	case valModels, valModelResult, valObjectList, valPeopleList, valKeypointList, valObject, valPerson, valKeypoint,
		valMeasurements, valMeasurement, valMeasureGroups, valMeasureGroup:
		return true
	}
	return false
}

func (c *contractChecker) bindFor(forIndex int, recordUntyped bool) {
	var targets []string
	i := forIndex + 1
	for i < len(c.toks) && !isName(c.toks[i], "in") {
		if c.toks[i].kind == tokName {
			targets = append(targets, c.toks[i].text)
		} else if !isOp(c.toks[i], ",", "(", ")") {
			return
		}
		i++
	}
	if i >= len(c.toks) || len(targets) == 0 {
		return
	}
	value, enumerated := c.expressionType(i + 1)
	values := make([]typedValue, len(targets))
	element := typedValue{}
	switch value.kind {
	case valObjectList:
		element = typedValue{kind: valObject, model: value.model}
	case valPeopleList:
		element = typedValue{kind: valPerson, model: value.model}
	case valKeypointList:
		element = typedValue{kind: valKeypoint}
	case valMeasureGroups:
		element = typedValue{kind: valMeasureGroup, model: value.model}
	case valModelValues:
		element = typedValue{kind: valModelResult}
	case valModelItems:
		if len(targets) == 2 && !enumerated {
			values[1] = typedValue{kind: valModelResult}
		}
	}
	if element.kind != valUnknown {
		switch {
		case enumerated && len(targets) == 2:
			values[1] = element
		case !enumerated && len(targets) == 1:
			values[0] = element
		}
	}
	for index, target := range targets {
		if isTyped(values[index]) || recordUntyped {
			c.bind(target, values[index])
		}
	}
}

// expressionType types the expression starting at i, looking through the
// order-preserving wrappers sorted(), reversed(), list() and enumerate().
func (c *contractChecker) expressionType(i int) (typedValue, bool) {
	// [x for x in <list> ...] keeps the element type of <list>.
	if i+5 < len(c.toks) && isOp(c.toks[i], "[") && c.toks[i+1].kind == tokName && isName(c.toks[i+2], "for") &&
		isName(c.toks[i+3], c.toks[i+1].text) && isName(c.toks[i+4], "in") {
		value, _ := c.expressionType(i + 5)
		switch value.kind {
		case valObjectList, valPeopleList, valKeypointList:
			return value, false
		}
		return typedValue{}, false
	}
	enumerated := false
	for i+1 < len(c.toks) && isName(c.toks[i], "sorted", "reversed", "list", "tuple", "enumerate") && isOp(c.toks[i+1], "(") {
		if c.toks[i].text == "enumerate" {
			enumerated = true
		}
		i += 2
	}
	if i >= len(c.toks) {
		return typedValue{}, enumerated
	}
	root := c.rootType(i)
	if root.kind == valUnknown {
		return typedValue{}, enumerated
	}
	accs := c.accessors(i + 1)
	value, consumed := c.evaluate(root, accs, false)
	if consumed != len(accs) {
		return typedValue{}, enumerated
	}
	return value, enumerated
}

func (c *contractChecker) bind(name string, value typedValue) {
	if existing, ok := c.bindings[name]; ok && existing != value {
		c.conflict[name] = true
		return
	}
	c.bindings[name] = value
}

func (c *contractChecker) checkChains() {
	for i := range c.toks {
		root := c.rootType(i)
		if root.kind == valUnknown {
			continue
		}
		accs := c.accessors(i + 1)
		value, consumed := c.evaluate(root, accs, true)
		if value.kind != valField || consumed != len(accs) {
			continue
		}
		end := i + 1
		if len(accs) > 0 {
			end = accs[len(accs)-1].end
		}
		c.checkComparedLiterals(value, i, end)
	}
}

// checkComparedLiterals verifies literals compared with a field:
// `x.class_name == "A"`, `"A" == x.class_name`, `x.class_name in ("A", "B")`.
func (c *contractChecker) checkComparedLiterals(field typedValue, start, end int) {
	var literals []string
	if end < len(c.toks) {
		operand := -1
		switch {
		case isOp(c.toks[end], "==", "!="):
			operand = end + 1
		case isName(c.toks[end], "in"):
			operand = end + 1
		case isName(c.toks[end], "not") && end+1 < len(c.toks) && isName(c.toks[end+1], "in"):
			operand = end + 2
		}
		if operand >= 0 && operand < len(c.toks) {
			literals = append(literals, c.literalsAt(operand, !isOp(c.toks[end], "==", "!="))...)
		}
		if field.field == "confidence" && isOp(c.toks[end], ">=", ">", "==") && end+1 < len(c.toks) && c.toks[end+1].kind == tokNumber {
			if value, err := strconv.ParseFloat(strings.ReplaceAll(c.toks[end+1].text, "_", ""), 64); err == nil && value >= 1 {
				c.fail("confidence is between 0 and 1, so comparing it with %s is always false; a class count such as \"<class> >= N\" must count distinct objects", c.toks[end+1].text)
			}
		}
	}
	if start >= 2 && isOp(c.toks[start-1], "==", "!=") && c.toks[start-2].kind == tokString && !c.toks[start-2].fstring {
		literals = append(literals, c.toks[start-2].text)
	}
	if len(literals) == 0 {
		return
	}
	allowed, subject := c.allowedLiterals(field)
	if allowed == nil {
		return
	}
	for _, literal := range literals {
		if !slices.Contains(allowed, literal) {
			c.fail("%q is not a valid %s; %s", literal, field.field, subject)
		}
	}
}

// literalsAt collects string literals at operand: a single string, or — when
// collection is true — the strings of a (…), […] or {…} literal.
func (c *contractChecker) literalsAt(operand int, collection bool) []string {
	tok := c.toks[operand]
	if tok.kind == tokString && !tok.fstring {
		if collection {
			return nil // `field in "ABC"` is a substring test, not a membership list
		}
		return []string{tok.text}
	}
	if !collection || !isOp(tok, "(", "[", "{") {
		return nil
	}
	var out []string
	closing := matchingClose(c.toks, operand)
	for j := operand + 1; j < closing; j++ {
		if c.toks[j].kind == tokString && !c.toks[j].fstring {
			out = append(out, c.toks[j].text)
		} else if !isOp(c.toks[j], ",") {
			return nil // not a plain literal collection
		}
	}
	return out
}

func (c *contractChecker) allowedLiterals(field typedValue) ([]string, string) {
	switch field.field {
	case "class_name":
		var models []ModelCapability
		if field.owner == valObject && field.model != "" {
			if model := c.lc.model(field.model); model != nil {
				models = []ModelCapability{*model}
			}
		} else if field.owner == valEvent {
			if primary := c.lc.primaryModel(); primary != nil {
				models = []ModelCapability{*primary}
			}
		} else {
			for _, model := range c.lc.Models {
				if model.Task == "detect" {
					models = append(models, model)
				}
			}
		}
		var classes []string
		for _, model := range models {
			if len(model.ClassNames) == 0 {
				return nil, "" // unknown classes: nothing to check against
			}
			classes = append(classes, model.ClassNames...)
		}
		if len(classes) == 0 {
			return nil, ""
		}
		return classes, "the model classes are " + summarizeList(classes)
	case "zone_name", "zone_id":
		values := c.lc.zoneValues(field.field)
		return values, "the configured values are " + summarizeList(values)
	case "transition":
		return transitions, `transition is "entered" or "exited"`
	}
	return nil, ""
}

func (c *contractChecker) activeEventFields() []string {
	var fields []string
	for _, kind := range c.lc.EventKinds {
		for _, field := range kind.Fields {
			if !slices.Contains(fields, field) {
				fields = append(fields, field)
			}
		}
	}
	return fields
}

func (c *contractChecker) modelKeys() []string {
	keys := make([]string, len(c.lc.Models))
	for i, model := range c.lc.Models {
		keys[i] = model.NodeKey
	}
	return keys
}

func (c *contractChecker) measureKeys() []string {
	keys := make([]string, len(c.lc.Measures))
	for i, measure := range c.lc.Measures {
		keys[i] = measure.NodeKey
	}
	return keys
}

func quotedList(values []string) string {
	if len(values) == 0 {
		return "(none)"
	}
	quoted := make([]string, len(values))
	for i, value := range values {
		quoted[i] = strconv.Quote(value)
	}
	return strings.Join(quoted, ", ")
}

func summarizeList(values []string) string {
	const limit = 40
	if len(values) <= limit {
		return quotedList(values)
	}
	return quotedList(values[:limit]) + fmt.Sprintf(" … (%d total)", len(values))
}
