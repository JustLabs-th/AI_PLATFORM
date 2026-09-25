package quicksetup

import (
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"
)

type tokenKind int

const (
	tokName tokenKind = iota
	tokString
	tokNumber
	tokOp
	tokNewline
)

// pyToken is one lexical token of generated Python. The tokenizer covers what
// the contract check needs — names, string and number literals, operators and
// logical line ends — not the full grammar; code it cannot lex is rejected.
type pyToken struct {
	kind    tokenKind
	text    string
	fstring bool
	line    int
}

var pyOperators = []string{
	"**=", "//=", ">>=", "<<=", "...",
	"->", ":=", "==", "!=", "<=", ">=", "**", "//", "<<", ">>",
	"+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "@=",
	"+", "-", "*", "/", "%", "@", "<", ">", "=", ".", ",", ":", ";",
	"(", ")", "[", "]", "{", "}", "&", "|", "^", "~",
}

var errUnterminatedString = errors.New("generated code has an unterminated string literal")

func tokenizePython(src string) ([]pyToken, error) {
	var toks []pyToken
	depth, line, i := 0, 1, 0
	endLine := func() {
		if len(toks) > 0 && toks[len(toks)-1].kind != tokNewline {
			toks = append(toks, pyToken{kind: tokNewline, line: line})
		}
	}
	for i < len(src) {
		c := src[i]
		switch {
		case c == '\n':
			if depth == 0 {
				endLine()
			}
			line++
			i++
		case c == ' ' || c == '\t' || c == '\r' || c == '\f':
			i++
		case c == '\\':
			// Explicit line continuation.
			i++
			if i < len(src) && src[i] == '\r' {
				i++
			}
			if i < len(src) && src[i] == '\n' {
				line++
				i++
			}
		case c == '#':
			for i < len(src) && src[i] != '\n' {
				i++
			}
		case stringPrefixLength(src, i) >= 0:
			tok, next, lines, err := readPythonString(src, i)
			if err != nil {
				return nil, err
			}
			tok.line = line
			toks = append(toks, tok)
			line += lines
			i = next
		case isASCIIDigit(c) || (c == '.' && i+1 < len(src) && isASCIIDigit(src[i+1])):
			j := i + 1
			for j < len(src) {
				d := src[j]
				if isASCIIDigit(d) || d == '.' || d == '_' || unicode.IsLetter(rune(d)) {
					j++
					continue
				}
				if (d == '+' || d == '-') && (src[j-1] == 'e' || src[j-1] == 'E') {
					j++
					continue
				}
				break
			}
			toks = append(toks, pyToken{kind: tokNumber, text: src[i:j], line: line})
			i = j
		default:
			r, size := utf8.DecodeRuneInString(src[i:])
			if r == '_' || unicode.IsLetter(r) {
				j := i + size
				for j < len(src) {
					next, nextSize := utf8.DecodeRuneInString(src[j:])
					if next != '_' && !unicode.IsLetter(next) && !unicode.IsDigit(next) {
						break
					}
					j += nextSize
				}
				toks = append(toks, pyToken{kind: tokName, text: src[i:j], line: line})
				i = j
				continue
			}
			op := ""
			for _, candidate := range pyOperators {
				if strings.HasPrefix(src[i:], candidate) {
					op = candidate
					break
				}
			}
			if op == "" {
				// Unknown punctuation (e.g. "!" alone or "$") is kept as an
				// operator token; Python would reject it and so will the dry-run.
				op = string(r)
				i += size
			} else {
				i += len(op)
			}
			switch op {
			case "(", "[", "{":
				depth++
			case ")", "]", "}":
				if depth > 0 {
					depth--
				}
			}
			toks = append(toks, pyToken{kind: tokOp, text: op, line: line})
		}
	}
	endLine()
	return toks, nil
}

// stringPrefixLength returns the length of a string prefix (r, b, f, rb, …)
// when src[i:] starts a string literal, or -1.
func stringPrefixLength(src string, i int) int {
	for n := 0; n <= 2 && i+n < len(src); n++ {
		c := src[i+n]
		if c == '\'' || c == '"' {
			if n > 0 && i > 0 && isIdentByte(src[i-1]) {
				return -1
			}
			return n
		}
		if !strings.ContainsRune("rRbBuUfF", rune(c)) {
			return -1
		}
	}
	return -1
}

func readPythonString(src string, start int) (pyToken, int, int, error) {
	prefixLen := stringPrefixLength(src, start)
	prefix := strings.ToLower(src[start : start+prefixLen])
	i := start + prefixLen
	quote := src[i]
	triple := strings.HasPrefix(src[i:], strings.Repeat(string(quote), 3))
	delimiter := string(quote)
	if triple {
		delimiter = strings.Repeat(string(quote), 3)
	}
	i += len(delimiter)
	var content strings.Builder
	lines := 0
	for i < len(src) {
		if strings.HasPrefix(src[i:], delimiter) {
			return pyToken{kind: tokString, text: content.String(), fstring: strings.Contains(prefix, "f")}, i + len(delimiter), lines, nil
		}
		c := src[i]
		switch {
		case c == '\\' && i+1 < len(src):
			next := src[i+1]
			if next == '\n' {
				lines++
			}
			if strings.Contains(prefix, "r") {
				content.WriteByte(c)
			}
			content.WriteByte(next)
			i += 2
		case c == '\n':
			if !triple {
				return pyToken{}, 0, 0, errUnterminatedString
			}
			lines++
			content.WriteByte(c)
			i++
		default:
			content.WriteByte(c)
			i++
		}
	}
	return pyToken{}, 0, 0, errUnterminatedString
}

func isASCIIDigit(c byte) bool { return c >= '0' && c <= '9' }

func isIdentByte(c byte) bool {
	return c == '_' || isASCIIDigit(c) || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
}

// matchingClose returns the index of the bracket closing toks[open].
func matchingClose(toks []pyToken, open int) int {
	depth := 0
	for i := open; i < len(toks); i++ {
		if toks[i].kind != tokOp {
			continue
		}
		switch toks[i].text {
		case "(", "[", "{":
			depth++
		case ")", "]", "}":
			depth--
			if depth == 0 {
				return i
			}
		}
	}
	return len(toks) - 1
}

func isOp(tok pyToken, texts ...string) bool {
	if tok.kind != tokOp {
		return false
	}
	for _, text := range texts {
		if tok.text == text {
			return true
		}
	}
	return false
}

func isName(tok pyToken, texts ...string) bool {
	if tok.kind != tokName {
		return false
	}
	for _, text := range texts {
		if tok.text == text {
			return true
		}
	}
	return false
}
