package httpserver_test

import (
	"math"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

func regressionMixCount(t *testing.T, app *testApp) int64 {
	t.Helper()
	var n int64
	if err := app.db.DB().Table("mixes").Count(&n).Error; err != nil {
		t.Fatalf("count mixes: %v", err)
	}
	return n
}

// TestSecurityRegressionMixIngredientIDsAboveMaxInt64 pins F-GP-01: ingredient
// ids above math.MaxInt64 cannot be stored in a SQLite signed 64-bit INTEGER
// column and previously hit a CHECK constraint failure (500). They must be
// rejected by Mix validation with the same 400 invalid ingredient id error as
// zero ids, before any database write.
func TestSecurityRegressionMixIngredientIDsAboveMaxInt64(t *testing.T) {
	app, f := newSeededApp(t)
	headers := map[string]string{
		"Content-Type":  "application/json",
		"Authorization": "Bearer " + f.aliceToken,
	}
	mixesBefore := regressionMixCount(t, app)
	inventoryBefore := app.inventoryAmounts(f.aliceID)

	cases := []struct {
		name string
		body string
	}{
		{"exact repro max uint64 second ingredient", `{"first_ingredient_id":1,"second_ingredient_id":18446744073709551615,"amount":1}`},
		{"max uint64 first ingredient", `{"first_ingredient_id":18446744073709551615,"second_ingredient_id":1,"amount":1}`},
		{"max int64 plus one first ingredient", `{"first_ingredient_id":9223372036854775808,"second_ingredient_id":1,"amount":1}`},
		{"max int64 plus one second ingredient beats amount", `{"first_ingredient_id":1,"second_ingredient_id":9223372036854775808,"amount":0}`},
		{"max int64 plus one first beats second and amount", `{"first_ingredient_id":9223372036854775808,"second_ingredient_id":0,"amount":0}`},
		{"both max uint64", `{"first_ingredient_id":18446744073709551615,"second_ingredient_id":18446744073709551615,"amount":1}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp, raw := app.do(http.MethodPost, "/api/mixer", strings.NewReader(tc.body), headers)
			requireError(t, resp, raw, http.StatusBadRequest, "invalid ingredient id", "ingredient id must be a positive number")
			requireSingleJSONObject(t, raw)
		})
	}

	if got := regressionMixCount(t, app); got != mixesBefore {
		t.Errorf("mixes count after rejected requests = %d, want %d", got, mixesBefore)
	}
	if got := app.inventoryAmounts(f.aliceID); !reflect.DeepEqual(got, inventoryBefore) {
		t.Errorf("alice inventory after rejected requests = %v, want %v", got, inventoryBefore)
	}
}

// TestSecurityRegressionMixIngredientIDMaxInt64PassesValidation proves
// math.MaxInt64 itself is accepted by validation and reaches normal domain
// behavior (here: 409 insufficient items, transaction rolled back) instead of
// a 400 or a 500 CHECK failure.
func TestSecurityRegressionMixIngredientIDMaxInt64PassesValidation(t *testing.T) {
	app, f := newSeededApp(t)
	mixesBefore := regressionMixCount(t, app)
	inventoryBefore := app.inventoryAmounts(f.aliceID)

	requests := []map[string]any{
		{"first_ingredient_id": f.waterID, "second_ingredient_id": uint64(math.MaxInt64), "amount": 1},
		{"first_ingredient_id": uint64(math.MaxInt64), "second_ingredient_id": f.waterID, "amount": 1},
	}
	for _, body := range requests {
		resp, raw := app.post("/api/mixer", body, f.aliceToken)
		requireError(t, resp, raw, http.StatusConflict, "insufficient items", "not enough items")
	}

	if got := regressionMixCount(t, app); got != mixesBefore {
		t.Errorf("mixes count after rolled-back max-int64 requests = %d, want %d", got, mixesBefore)
	}
	if got := app.inventoryAmounts(f.aliceID); !reflect.DeepEqual(got, inventoryBefore) {
		t.Errorf("alice inventory after rolled-back requests = %v, want %v", got, inventoryBefore)
	}
}
