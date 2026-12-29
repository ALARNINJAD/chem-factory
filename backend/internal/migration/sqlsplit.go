package migration

import "strings"

// splitStatements splits a SQL script into executable statements on top-level
// semicolons. Semicolons inside single-quoted, double-quoted or backtick
// literals and inside `-- `, `#` or `/* */` comments do not split. Comments are
// removed and empty or comment-only statements are skipped.
func splitStatements(script string) []string {
	var stmts []string
	var cur strings.Builder
	flush := func() {
		stmt := strings.TrimSpace(cur.String())
		if stmt != "" {
			stmts = append(stmts, stmt)
		}
		cur.Reset()
	}

	for i := 0; i < len(script); {
		c := script[i]
		switch {
		case c == '-' && i+1 < len(script) && script[i+1] == '-' &&
			(i+2 == len(script) || script[i+2] == ' ' || script[i+2] == '\t' || script[i+2] == '\r' || script[i+2] == '\n'):
			// `-- ` line comment: skip to end of line, keep the newline.
			for i < len(script) && script[i] != '\n' {
				i++
			}
			if i < len(script) {
				cur.WriteByte('\n')
				i++
			}
		case c == '#':
			for i < len(script) && script[i] != '\n' {
				i++
			}
			if i < len(script) {
				cur.WriteByte('\n')
				i++
			}
		case c == '/' && i+1 < len(script) && script[i+1] == '*':
			i += 2
			for i+1 < len(script) && !(script[i] == '*' && script[i+1] == '/') {
				i++
			}
			if i+1 < len(script) {
				i += 2
			} else {
				i = len(script)
			}
			cur.WriteByte(' ')
		case c == ';':
			flush()
			i++
		case c == '\'' || c == '"' || c == '`':
			quote := c
			cur.WriteByte(c)
			i++
			for i < len(script) {
				ch := script[i]
				cur.WriteByte(ch)
				i++
				if ch == '\\' && i < len(script) {
					cur.WriteByte(script[i])
					i++
					continue
				}
				if ch == quote {
					// Doubled quote is an escaped quote inside the literal.
					if i < len(script) && script[i] == quote {
						cur.WriteByte(script[i])
						i++
						continue
					}
					break
				}
			}
		default:
			cur.WriteByte(c)
			i++
		}
	}
	flush()
	return stmts
}
