package dto_test

import (
	"encoding/json"
	"strings"
	"testing"

	"chem-factory/pkg/dto"
)

func TestMaterialMetaJSON(t *testing.T) {
	t.Run("nil logo marshals as null", func(t *testing.T) {
		raw, err := json.Marshal(dto.MaterialMeta{})
		if err != nil {
			t.Fatalf("marshal: %v", err)
		}
		want := `{"material_type":"","material_logo":null,"favorite":false,"sold_count":0,"material_price":0}`
		if string(raw) != want {
			t.Fatalf("got %s, want %s", raw, want)
		}
	})

	t.Run("grid marshals as 10 rows of 10 colors", func(t *testing.T) {
		var g dto.LogoGrid
		for r := range g {
			for c := range g[r] {
				g[r][c] = "#7c5cff"
			}
		}
		raw, err := json.Marshal(dto.MaterialMeta{
			MaterialType:  "solid",
			MaterialLogo:  &g,
			Favorite:      true,
			SoldCount:     3,
			MaterialPrice: 120,
		})
		if err != nil {
			t.Fatalf("marshal: %v", err)
		}
		var decoded struct {
			MaterialType  string     `json:"material_type"`
			MaterialLogo  [][]string `json:"material_logo"`
			Favorite      bool       `json:"favorite"`
			SoldCount     int        `json:"sold_count"`
			MaterialPrice int        `json:"material_price"`
		}
		if err := json.Unmarshal(raw, &decoded); err != nil {
			t.Fatalf("unmarshal: %v", err)
		}
		if len(decoded.MaterialLogo) != 10 {
			t.Fatalf("got %d rows, want 10", len(decoded.MaterialLogo))
		}
		for i, row := range decoded.MaterialLogo {
			if len(row) != 10 {
				t.Fatalf("row %d has %d cols, want 10", i, len(row))
			}
			if row[0] != "#7c5cff" {
				t.Fatalf("row %d col 0 = %q, want #7c5cff", i, row[0])
			}
		}
		if decoded.MaterialType != "solid" || !decoded.Favorite || decoded.SoldCount != 3 || decoded.MaterialPrice != 120 {
			t.Fatalf("unexpected meta: %+v", decoded)
		}
		wantKeyOrder := `"sold_count":3,"material_price":120`
		if !strings.Contains(string(raw), wantKeyOrder) {
			t.Fatalf("marshal = %s, want material_price after sold_count", raw)
		}
	})
}
