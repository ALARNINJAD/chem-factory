package domain

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"

	"chem-factory/pkg/apperr"
	"chem-factory/pkg/dto"
	"chem-factory/pkg/lang"
)

const (
	logoSize  = 10
	logoCells = logoSize * logoSize

	// FNV-1a 64-bit parameters used by DefaultLogo.
	fnv1aOffsetBasis uint64 = 14695981039346656037
	fnv1aPrime       uint64 = 1099511628211
)

// logoPalette is the fixed 7-color palette used by DefaultLogo. Index 0 is the
// outline color.
var logoPalette = [...]string{
	"#7c5cff",
	"#33c3a6",
	"#f4b942",
	"#ef6f6c",
	"#4d9de0",
	"#b8e986",
	"#f78fb3",
}

// ParseLogo parses raw as a 10x10 grid of "#rrggbb" colors.
//
// An absent raw value (nil, empty or whitespace only) or the JSON literal null
// yields the zero grid and a nil error; the zero grid means "not provided" (see
// IsZeroLogo) and must not be passed to ValidateLogo. Any other value must be a
// JSON array of exactly 10 rows, each with exactly 10 string cells, and every
// cell must be a "#" followed by 6 hexadecimal digits in either case. Hex
// digits are normalized to lowercase. Shape, type and cell errors are all
// reported as apperr.BadRequest with the invalid material logo name/message.
func ParseLogo(raw json.RawMessage) (dto.LogoGrid, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return dto.LogoGrid{}, nil
	}

	// Decode into a slice first: decoding directly into dto.LogoGrid would let
	// encoding/json silently zero-fill missing rows and cells.
	var rows [][]string
	if err := json.Unmarshal(trimmed, &rows); err != nil {
		return dto.LogoGrid{}, invalidLogo(fmt.Errorf("decode logo: %w", err))
	}
	if len(rows) != logoSize {
		return dto.LogoGrid{}, invalidLogo(fmt.Errorf("logo has %d rows, want %d", len(rows), logoSize))
	}

	var grid dto.LogoGrid
	for r := 0; r < logoSize; r++ {
		if len(rows[r]) != logoSize {
			return dto.LogoGrid{}, invalidLogo(fmt.Errorf("logo row %d has %d columns, want %d", r, len(rows[r]), logoSize))
		}
		for c := 0; c < logoSize; c++ {
			cell, ok := normalizeHexColor(rows[r][c])
			if !ok {
				return dto.LogoGrid{}, invalidLogo(fmt.Errorf("logo cell [%d][%d] = %q, want #rrggbb", r, c, rows[r][c]))
			}
			grid[r][c] = cell
		}
	}
	return grid, nil
}

// IsZeroLogo reports whether every cell of g is the empty string. A zero grid
// is what ParseLogo returns for an absent or null logo and means "not
// provided"; usecase code checks IsZeroLogo before ValidateLogo.
func IsZeroLogo(g dto.LogoGrid) bool {
	for r := 0; r < logoSize; r++ {
		for c := 0; c < logoSize; c++ {
			if g[r][c] != "" {
				return false
			}
		}
	}
	return true
}

// ValidateLogo checks that every cell of g is a "#" followed by 6 hexadecimal
// digits in either case. A zero grid is invalid (not provided is handled
// before validation via IsZeroLogo). Any invalid cell is reported as
// apperr.BadRequest with the invalid material logo name/message.
func ValidateLogo(g dto.LogoGrid) error {
	for r := 0; r < logoSize; r++ {
		for c := 0; c < logoSize; c++ {
			if _, ok := normalizeHexColor(g[r][c]); !ok {
				return invalidLogo(fmt.Errorf("logo cell [%d][%d] = %q, want #rrggbb", r, c, g[r][c]))
			}
		}
	}
	return nil
}

// DefaultLogo builds the deterministic 10x10 logo for a material name.
//
// It hashes name with FNV-1a 64-bit, then walks the 100 cells row-major: each
// cell advances the xorshift64 state (h ^= h<<13; h ^= h>>7; h ^= h<<17,
// wrapping uint64) and takes logoPalette[h % 7]. Finally the outline (row 0,
// row 9, column 0 and column 9) is overwritten with logoPalette[0]. The result
// contains only lowercase "#rrggbb" colors and always passes ValidateLogo.
func DefaultLogo(name string) dto.LogoGrid {
	h := fnv1a64(name)

	var grid dto.LogoGrid
	for i := 0; i < logoCells; i++ {
		h ^= h << 13
		h ^= h >> 7
		h ^= h << 17
		grid[i/logoSize][i%logoSize] = logoPalette[h%uint64(len(logoPalette))]
	}

	for r := 0; r < logoSize; r++ {
		for c := 0; c < logoSize; c++ {
			if r == 0 || r == logoSize-1 || c == 0 || c == logoSize-1 {
				grid[r][c] = logoPalette[0]
			}
		}
	}
	return grid
}

// CanonicalLogoJSON returns the canonical JSON encoding of g: a compact 10x10
// array of lowercase "#rrggbb" cells. Uppercase hex input is accepted and
// lowercased. Every cell must be a valid color; otherwise it returns
// apperr.BadRequest with the invalid material logo name/message.
func CanonicalLogoJSON(g dto.LogoGrid) (string, error) {
	var canonical dto.LogoGrid
	for r := 0; r < logoSize; r++ {
		for c := 0; c < logoSize; c++ {
			cell, ok := normalizeHexColor(g[r][c])
			if !ok {
				return "", invalidLogo(fmt.Errorf("logo cell [%d][%d] = %q, want #rrggbb", r, c, g[r][c]))
			}
			canonical[r][c] = cell
		}
	}

	raw, err := json.Marshal(canonical)
	if err != nil {
		return "", apperr.Internal(err)
	}
	return string(raw), nil
}

// normalizeHexColor reports whether s is "#" followed by 6 hexadecimal digits
// in either case and returns the lowercase form.
func normalizeHexColor(s string) (string, bool) {
	if len(s) != 7 || s[0] != '#' {
		return "", false
	}
	for i := 1; i < len(s); i++ {
		c := s[i]
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') && (c < 'A' || c > 'F') {
			return "", false
		}
	}
	return "#" + strings.ToLower(s[1:]), true
}

// fnv1a64 computes the 64-bit FNV-1a hash of the bytes of s.
func fnv1a64(s string) uint64 {
	h := fnv1aOffsetBasis
	for i := 0; i < len(s); i++ {
		h ^= uint64(s[i])
		h *= fnv1aPrime
	}
	return h
}

func invalidLogo(cause error) error {
	return apperr.BadRequest(lang.ErrorInvalidMaterialLogo, lang.MessageInvalidMaterialLogo, cause)
}
