package domain_test

import (
	"encoding/json"
	"testing"

	"chem-factory/internal/modules/material/domain"
)

func TestMaterialIsRaw(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		m    domain.Material
		want bool
	}{
		{"no ingredients", domain.Material{ID: 1, Name: "water"}, true},
		{"first ingredient only", domain.Material{FirstIngredientID: 1}, false},
		{"second ingredient only", domain.Material{SecondIngredientID: 2}, false},
		{"both ingredients", domain.Material{FirstIngredientID: 1, SecondIngredientID: 2}, false},
		{"new fields do not affect rawness", domain.Material{Type: "liquid", Logo: domain.DefaultLogo("water"), SoldCount: 3}, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := tt.m.IsRaw(); got != tt.want {
				t.Fatalf("IsRaw() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestMaterialJSONRoundTrip(t *testing.T) {
	t.Parallel()

	logo := domain.DefaultLogo("water")
	want := domain.Material{
		ID:                 7,
		UserID:             3,
		FirstIngredientID:  1,
		SecondIngredientID: 2,
		Name:               "steam",
		Price:              155,
		MixTime:            30,
		Type:               "gas",
		Logo:               logo,
		SoldCount:          4,
	}

	raw, err := json.Marshal(want)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}

	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatalf("unmarshal into map: %v", err)
	}
	for _, key := range []string{
		"id", "user_id", "first_ingredient_id", "second_ingredient_id",
		"name", "price", "mix_time", "type", "logo", "sold_count",
	} {
		if _, ok := fields[key]; !ok {
			t.Errorf("marshaled material missing key %q; got keys %v", key, fields)
		}
	}
	if len(fields) != 10 {
		t.Errorf("marshaled material has %d keys, want 10: %v", len(fields), fields)
	}

	var got domain.Material
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if got != want {
		t.Fatalf("round-trip material = %+v, want %+v", got, want)
	}
	if got.Logo != logo {
		t.Fatalf("round-trip logo differs from DefaultLogo(\"water\")")
	}

	var decodedLogo [][]string
	if err := json.Unmarshal(fields["logo"], &decodedLogo); err != nil {
		t.Fatalf("unmarshal logo field: %v", err)
	}
	if len(decodedLogo) != 10 {
		t.Fatalf("logo field has %d rows, want 10", len(decodedLogo))
	}
	if len(decodedLogo[0]) != 10 {
		t.Fatalf("logo field row 0 has %d columns, want 10", len(decodedLogo[0]))
	}
	if decodedLogo[0][0] != logo[0][0] {
		t.Fatalf("logo field [0][0] = %q, want %q", decodedLogo[0][0], logo[0][0])
	}

	if string(fields["type"]) != `"gas"` {
		t.Errorf("type field = %s, want %q", fields["type"], "gas")
	}
	if string(fields["sold_count"]) != "4" {
		t.Errorf("sold_count field = %s, want 4", fields["sold_count"])
	}
}
