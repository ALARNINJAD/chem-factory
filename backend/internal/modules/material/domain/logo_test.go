package domain_test

import (
	"encoding/json"
	"strings"
	"testing"

	"chem-factory/internal/modules/material/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/dto"
	"chem-factory/pkg/lang"
)

// palette is the fixed 7-color palette from the design, spelled out here so
// the tests do not depend on the implementation's copy.
var palette = []string{
	"#7c5cff", "#33c3a6", "#f4b942", "#ef6f6c", "#4d9de0", "#b8e986", "#f78fb3",
}

func requireInvalidLogoErr(t *testing.T, err error) *apperr.Error {
	t.Helper()
	if err == nil {
		t.Fatalf("error = nil, want kind=%s name=%q", apperr.KindBadRequest, lang.ErrorInvalidMaterialLogo)
	}
	ae := apperr.From(err)
	if ae.Kind != apperr.KindBadRequest || ae.Name != lang.ErrorInvalidMaterialLogo || ae.Message != lang.MessageInvalidMaterialLogo {
		t.Fatalf("got (kind=%s name=%q message=%q), want (kind=%s name=%q message=%q)",
			ae.Kind, ae.Name, ae.Message, apperr.KindBadRequest, lang.ErrorInvalidMaterialLogo, lang.MessageInvalidMaterialLogo)
	}
	return ae
}

// gridRows builds a rows x cols fixture of JSON-ready cell values.
func gridRows(rows, cols int, cell any) [][]any {
	g := make([][]any, rows)
	for r := range g {
		g[r] = make([]any, cols)
		for c := range g[r] {
			g[r][c] = cell
		}
	}
	return g
}

func mustJSON(t *testing.T, v any) json.RawMessage {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal fixture: %v", err)
	}
	return raw
}

func uniformGrid(color string) dto.LogoGrid {
	var g dto.LogoGrid
	for r := range g {
		for c := range g[r] {
			g[r][c] = color
		}
	}
	return g
}

// waterLogo is the pinned DefaultLogo("water") test vector computed from the
// design algorithm (FNV-1a 64 of "water" = 0xd3cacd4c82e5be70; the xorshift
// state after cell 99 is 0x65d8e02bfb0b77fc).
func waterLogo() dto.LogoGrid {
	return dto.LogoGrid{
		{"#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff"},
		{"#7c5cff", "#33c3a6", "#ef6f6c", "#f4b942", "#7c5cff", "#4d9de0", "#4d9de0", "#b8e986", "#f78fb3", "#7c5cff"},
		{"#7c5cff", "#ef6f6c", "#33c3a6", "#33c3a6", "#4d9de0", "#f4b942", "#f4b942", "#4d9de0", "#f78fb3", "#7c5cff"},
		{"#7c5cff", "#ef6f6c", "#f4b942", "#ef6f6c", "#f78fb3", "#ef6f6c", "#b8e986", "#7c5cff", "#b8e986", "#7c5cff"},
		{"#7c5cff", "#f4b942", "#ef6f6c", "#b8e986", "#7c5cff", "#4d9de0", "#f78fb3", "#33c3a6", "#7c5cff", "#7c5cff"},
		{"#7c5cff", "#4d9de0", "#33c3a6", "#f78fb3", "#7c5cff", "#f78fb3", "#b8e986", "#b8e986", "#ef6f6c", "#7c5cff"},
		{"#7c5cff", "#f4b942", "#f4b942", "#ef6f6c", "#b8e986", "#b8e986", "#33c3a6", "#f78fb3", "#4d9de0", "#7c5cff"},
		{"#7c5cff", "#ef6f6c", "#7c5cff", "#f78fb3", "#ef6f6c", "#7c5cff", "#b8e986", "#f78fb3", "#ef6f6c", "#7c5cff"},
		{"#7c5cff", "#f78fb3", "#ef6f6c", "#7c5cff", "#7c5cff", "#33c3a6", "#ef6f6c", "#7c5cff", "#ef6f6c", "#7c5cff"},
		{"#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff", "#7c5cff"},
	}
}

func TestParseLogoAbsentOrNull(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		raw  json.RawMessage
	}{
		{"nil", nil},
		{"empty", json.RawMessage("")},
		{"whitespace only", json.RawMessage(" \n\t ")},
		{"null", json.RawMessage("null")},
		{"null with whitespace", json.RawMessage("  null\n")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got, err := domain.ParseLogo(tt.raw)
			if err != nil {
				t.Fatalf("ParseLogo(%q) error = %v, want nil", tt.raw, err)
			}
			if got != (dto.LogoGrid{}) {
				t.Fatalf("ParseLogo(%q) = %v, want zero grid", tt.raw, got)
			}
			if !domain.IsZeroLogo(got) {
				t.Fatalf("IsZeroLogo(ParseLogo(%q)) = false, want true", tt.raw)
			}
		})
	}
}

func TestParseLogoValid(t *testing.T) {
	t.Parallel()

	t.Run("10x10 lowercase grid", func(t *testing.T) {
		t.Parallel()
		raw := mustJSON(t, gridRows(10, 10, "#7c5cff"))
		got, err := domain.ParseLogo(raw)
		if err != nil {
			t.Fatalf("ParseLogo() error = %v, want nil", err)
		}
		if want := uniformGrid("#7c5cff"); got != want {
			t.Fatalf("ParseLogo() = %v, want %v", got, want)
		}
	})

	t.Run("uppercase hex is normalized to lowercase", func(t *testing.T) {
		t.Parallel()
		raw := mustJSON(t, gridRows(10, 10, "#7C5CFF"))
		got, err := domain.ParseLogo(raw)
		if err != nil {
			t.Fatalf("ParseLogo() error = %v, want nil", err)
		}
		if want := uniformGrid("#7c5cff"); got != want {
			t.Fatalf("ParseLogo() = %v, want %v", got, want)
		}
	})

	t.Run("mixed case hex in every possible position", func(t *testing.T) {
		t.Parallel()
		rows := gridRows(10, 10, "#7c5cff")
		rows[0][0] = "#AbCdEf"
		rows[1][2] = "#F0F0F0"
		rows[4][5] = "#a1B2c3"
		rows[9][9] = "#ABCDEF"

		got, err := domain.ParseLogo(mustJSON(t, rows))
		if err != nil {
			t.Fatalf("ParseLogo() error = %v, want nil", err)
		}
		want := uniformGrid("#7c5cff")
		want[0][0] = "#abcdef"
		want[1][2] = "#f0f0f0"
		want[4][5] = "#a1b2c3"
		want[9][9] = "#abcdef"
		if got != want {
			t.Fatalf("ParseLogo() = %v, want %v", got, want)
		}
	})

	t.Run("surrounding JSON whitespace is allowed", func(t *testing.T) {
		t.Parallel()
		raw := append(append([]byte(" \n"), mustJSON(t, gridRows(10, 10, "#00ff00"))...), []byte("\t ")...)
		got, err := domain.ParseLogo(json.RawMessage(raw))
		if err != nil {
			t.Fatalf("ParseLogo() error = %v, want nil", err)
		}
		if want := uniformGrid("#00ff00"); got != want {
			t.Fatalf("ParseLogo() = %v, want %v", got, want)
		}
	})

	t.Run("canonical default logo round-trips", func(t *testing.T) {
		t.Parallel()
		want := domain.DefaultLogo("water")
		raw, err := domain.CanonicalLogoJSON(want)
		if err != nil {
			t.Fatalf("CanonicalLogoJSON() error = %v", err)
		}
		got, err := domain.ParseLogo(json.RawMessage(raw))
		if err != nil {
			t.Fatalf("ParseLogo() error = %v, want nil", err)
		}
		if got != want {
			t.Fatalf("ParseLogo(CanonicalLogoJSON(DefaultLogo(\"water\"))) = %v, want %v", got, want)
		}
	})
}

func TestParseLogoInvalidGridShapeAndCells(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		rows func() [][]any
	}{
		{"9 rows", func() [][]any { return gridRows(9, 10, "#7c5cff") }},
		{"11 rows", func() [][]any { return gridRows(11, 10, "#7c5cff") }},
		{"10 rows of 9 columns", func() [][]any { return gridRows(10, 9, "#7c5cff") }},
		{"10 rows of 11 columns", func() [][]any { return gridRows(10, 11, "#7c5cff") }},
		{"one short row", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[5] = rows[5][:9]
			return rows
		}},
		{"one long row", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[9] = append(rows[9], "#7c5cff")
			return rows
		}},
		{"null row", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[4] = nil
			return rows
		}},
		{"null cell", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[3][7] = nil
			return rows
		}},
		{"number cell", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[0][0] = 123456
			return rows
		}},
		{"bool cell", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[2][2] = true
			return rows
		}},
		{"object cell", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[1][1] = map[string]any{"r": "#7c5cff"}
			return rows
		}},
		{"array cell", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[8][8] = []any{"#7c5cff"}
			return rows
		}},
		{"empty cell", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[4][6] = ""
			return rows
		}},
		{"3 digit hex", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[4][6] = "#fff"
			return rows
		}},
		{"missing hash", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[4][6] = "7c5cff"
			return rows
		}},
		{"8 hex digits", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[4][6] = "#7c5cff00"
			return rows
		}},
		{"non-hex digit", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[4][6] = "#7c5cfg"
			return rows
		}},
		{"space padded color", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[4][6] = " #7c5cff"
			return rows
		}},
		{"just a hash", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[9][9] = "#"
			return rows
		}},
		{"bad hex in last cell is still rejected", func() [][]any {
			rows := gridRows(10, 10, "#7c5cff")
			rows[9][9] = "#12345"
			return rows
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got, err := domain.ParseLogo(mustJSON(t, tt.rows()))
			requireInvalidLogoErr(t, err)
			if got != (dto.LogoGrid{}) {
				t.Fatalf("ParseLogo() grid = %v, want zero grid on error", got)
			}
		})
	}
}

func TestParseLogoInvalidJSON(t *testing.T) {
	t.Parallel()

	validRaw, err := json.Marshal(gridRows(10, 10, "#7c5cff"))
	if err != nil {
		t.Fatalf("marshal fixture: %v", err)
	}

	tests := []struct {
		name string
		raw  string
	}{
		{"empty array", `[]`},
		{"object", `{}`},
		{"string", `"#7c5cff"`},
		{"number", `42`},
		{"bool", `true`},
		{"truncated", `[["#7c5cff"`},
		{"trailing garbage", string(validRaw) + ` x`},
		{"trailing comma", string(validRaw[:len(validRaw)-1]) + `,]`},
		{"uppercase NULL is not null", `NULL`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got, err := domain.ParseLogo(json.RawMessage(tt.raw))
			requireInvalidLogoErr(t, err)
			if got != (dto.LogoGrid{}) {
				t.Fatalf("ParseLogo() grid = %v, want zero grid on error", got)
			}
		})
	}
}

func TestValidateLogo(t *testing.T) {
	t.Parallel()

	t.Run("valid lowercase grids", func(t *testing.T) {
		t.Parallel()
		grids := []struct {
			name string
			grid dto.LogoGrid
		}{
			{"default water logo", domain.DefaultLogo("water")},
			{"black", uniformGrid("#000000")},
			{"white", uniformGrid("#ffffff")},
			{"default mud logo", domain.DefaultLogo("mud")},
		}
		for _, tt := range grids {
			if err := domain.ValidateLogo(tt.grid); err != nil {
				t.Errorf("ValidateLogo(%s) error = %v, want nil", tt.name, err)
			}
		}
	})

	t.Run("uppercase and mixed case are accepted without mutation", func(t *testing.T) {
		t.Parallel()
		g := uniformGrid("#ABCDEF")
		g[4][6] = "#a1B2c3"
		if err := domain.ValidateLogo(g); err != nil {
			t.Fatalf("ValidateLogo() error = %v, want nil", err)
		}
		if g[0][0] != "#ABCDEF" || g[4][6] != "#a1B2c3" {
			t.Fatalf("ValidateLogo() mutated its argument: %q, %q", g[0][0], g[4][6])
		}
	})

	t.Run("invalid cells", func(t *testing.T) {
		t.Parallel()
		cells := []struct {
			name string
			cell string
		}{
			{"empty", ""},
			{"just a hash", "#"},
			{"3 digit hex", "#fff"},
			{"7 hex digits", "#7c5cff0"},
			{"missing hash", "7c5cff"},
			{"non-hex digit", "#7c5cfg"},
			{"space padded", " #7c5cff"},
			{"trailing newline", "#7c5cff\n"},
			{"plus sign", "#+12345"},
			{"named color", "purple"},
			{"full-width hash", "＃7c5cff"},
		}
		for _, tt := range cells {
			t.Run(tt.name, func(t *testing.T) {
				t.Parallel()
				g := uniformGrid("#7c5cff")
				g[4][6] = tt.cell
				err := domain.ValidateLogo(g)
				if err == nil {
					t.Fatalf("ValidateLogo() with cell %q error = nil, want invalid logo error", tt.cell)
				}
				requireInvalidLogoErr(t, err)
			})
		}

		t.Run("bad cell in last position is rejected", func(t *testing.T) {
			t.Parallel()
			g := uniformGrid("#7c5cff")
			g[9][9] = "#12345"
			requireInvalidLogoErr(t, domain.ValidateLogo(g))
		})

		t.Run("zero grid is invalid", func(t *testing.T) {
			t.Parallel()
			requireInvalidLogoErr(t, domain.ValidateLogo(dto.LogoGrid{}))
		})
	})
}

func TestIsZeroLogo(t *testing.T) {
	t.Parallel()

	onlyLast := dto.LogoGrid{}
	onlyLast[9][9] = "#7c5cff"

	onlyFirst := dto.LogoGrid{}
	onlyFirst[0][0] = "x"

	tests := []struct {
		name string
		grid dto.LogoGrid
		want bool
	}{
		{"zero grid", dto.LogoGrid{}, true},
		{"single non-empty cell at start", onlyFirst, false},
		{"single non-empty cell at end", onlyLast, false},
		{"default logo", domain.DefaultLogo("water"), false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := domain.IsZeroLogo(tt.grid); got != tt.want {
				t.Fatalf("IsZeroLogo() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestDefaultLogo(t *testing.T) {
	t.Parallel()

	t.Run("water pinned vector", func(t *testing.T) {
		t.Parallel()
		if got, want := domain.DefaultLogo("water"), waterLogo(); got != want {
			t.Fatalf("DefaultLogo(\"water\") =\n%v\nwant\n%v", got, want)
		}
	})

	t.Run("deterministic across calls", func(t *testing.T) {
		t.Parallel()
		for _, name := range []string{"water", "mud", "", "warm_air", "a very long material name 🧪"} {
			first := domain.DefaultLogo(name)
			for i := 0; i < 3; i++ {
				if again := domain.DefaultLogo(name); again != first {
					t.Fatalf("DefaultLogo(%q) call %d differs from first call", name, i+2)
				}
			}
		}
	})

	t.Run("name affects the result", func(t *testing.T) {
		t.Parallel()
		if domain.DefaultLogo("water") == domain.DefaultLogo("mud") {
			t.Fatalf("DefaultLogo(\"water\") equals DefaultLogo(\"mud\")")
		}
	})

	t.Run("palette membership, outline and validity for many names", func(t *testing.T) {
		t.Parallel()
		allowed := make(map[string]bool, len(palette))
		for _, c := range palette {
			allowed[c] = true
		}
		for _, name := range []string{"water", "mud", "", "salt", "warm_air", "a very long material name 🧪"} {
			g := domain.DefaultLogo(name)
			if err := domain.ValidateLogo(g); err != nil {
				t.Fatalf("ValidateLogo(DefaultLogo(%q)) error = %v, want nil", name, err)
			}
			for r := 0; r < 10; r++ {
				for c := 0; c < 10; c++ {
					if !allowed[g[r][c]] {
						t.Fatalf("DefaultLogo(%q)[%d][%d] = %q, not in palette", name, r, c, g[r][c])
					}
					if r == 0 || r == 9 || c == 0 || c == 9 {
						if g[r][c] != palette[0] {
							t.Fatalf("DefaultLogo(%q)[%d][%d] = %q, want outline color %q", name, r, c, g[r][c], palette[0])
						}
					}
				}
			}
		}
	})
}

func TestCanonicalLogoJSON(t *testing.T) {
	t.Parallel()

	t.Run("water default logo equals json.Marshal of the grid", func(t *testing.T) {
		t.Parallel()
		want := waterLogo()
		got, err := domain.CanonicalLogoJSON(want)
		if err != nil {
			t.Fatalf("CanonicalLogoJSON() error = %v, want nil", err)
		}
		expectedRaw, err := json.Marshal(want)
		if err != nil {
			t.Fatalf("marshal expected: %v", err)
		}
		if got != string(expectedRaw) {
			t.Fatalf("CanonicalLogoJSON() = %s, want %s", got, expectedRaw)
		}
		if strings.ContainsAny(got, "ABCDEF \n\t") {
			t.Fatalf("CanonicalLogoJSON() = %s, want compact lowercase JSON", got)
		}
	})

	t.Run("uppercase input is lowercased", func(t *testing.T) {
		t.Parallel()
		g := uniformGrid("#ABCDEF")
		g[4][6] = "#a1B2c3"
		got, err := domain.CanonicalLogoJSON(g)
		if err != nil {
			t.Fatalf("CanonicalLogoJSON() error = %v, want nil", err)
		}
		want := uniformGrid("#abcdef")
		want[4][6] = "#a1b2c3"
		expectedRaw, err := json.Marshal(want)
		if err != nil {
			t.Fatalf("marshal expected: %v", err)
		}
		if got != string(expectedRaw) {
			t.Fatalf("CanonicalLogoJSON() = %s, want %s", got, expectedRaw)
		}
	})

	t.Run("output is a 10x10 array of lowercase colors that parses back", func(t *testing.T) {
		t.Parallel()
		for _, name := range []string{"water", "mud", "", "warm_air"} {
			g := domain.DefaultLogo(name)
			canonical, err := domain.CanonicalLogoJSON(g)
			if err != nil {
				t.Fatalf("CanonicalLogoJSON(DefaultLogo(%q)) error = %v", name, err)
			}
			if strings.ToLower(canonical) != canonical {
				t.Fatalf("CanonicalLogoJSON(DefaultLogo(%q)) is not lowercase: %s", name, canonical)
			}

			var decoded [][]string
			if err := json.Unmarshal([]byte(canonical), &decoded); err != nil {
				t.Fatalf("unmarshal canonical: %v", err)
			}
			if len(decoded) != 10 {
				t.Fatalf("canonical has %d rows, want 10", len(decoded))
			}
			for r, row := range decoded {
				if len(row) != 10 {
					t.Fatalf("canonical row %d has %d columns, want 10", r, len(row))
				}
				for c, cell := range row {
					if cell != g[r][c] {
						t.Fatalf("canonical[%d][%d] = %q, want %q", r, c, cell, g[r][c])
					}
				}
			}

			parsed, err := domain.ParseLogo(json.RawMessage(canonical))
			if err != nil {
				t.Fatalf("ParseLogo(canonical) error = %v, want nil", err)
			}
			if parsed != g {
				t.Fatalf("ParseLogo(CanonicalLogoJSON(DefaultLogo(%q))) = %v, want %v", name, parsed, g)
			}
		}
	})

	t.Run("uppercase and lowercase JSON forms canonicalize identically", func(t *testing.T) {
		t.Parallel()
		lowerRaw := mustJSON(t, gridRows(10, 10, "#7c5cff"))
		upperRaw := mustJSON(t, gridRows(10, 10, "#7C5CFF"))

		lowerGrid, err := domain.ParseLogo(lowerRaw)
		if err != nil {
			t.Fatalf("ParseLogo(lower) error = %v", err)
		}
		upperGrid, err := domain.ParseLogo(upperRaw)
		if err != nil {
			t.Fatalf("ParseLogo(upper) error = %v", err)
		}
		lowerCanonical, err := domain.CanonicalLogoJSON(lowerGrid)
		if err != nil {
			t.Fatalf("CanonicalLogoJSON(lower) error = %v", err)
		}
		upperCanonical, err := domain.CanonicalLogoJSON(upperGrid)
		if err != nil {
			t.Fatalf("CanonicalLogoJSON(upper) error = %v", err)
		}
		if lowerCanonical != upperCanonical {
			t.Fatalf("canonical forms differ:\nlower: %s\nupper: %s", lowerCanonical, upperCanonical)
		}
	})

	t.Run("invalid grids are rejected", func(t *testing.T) {
		t.Parallel()
		zero, err := domain.CanonicalLogoJSON(dto.LogoGrid{})
		requireInvalidLogoErr(t, err)
		if zero != "" {
			t.Fatalf("CanonicalLogoJSON(zero) = %q, want empty string", zero)
		}

		g := uniformGrid("#7c5cff")
		g[4][6] = "#12345"
		bad, err := domain.CanonicalLogoJSON(g)
		requireInvalidLogoErr(t, err)
		if bad != "" {
			t.Fatalf("CanonicalLogoJSON(invalid) = %q, want empty string", bad)
		}
	})
}
