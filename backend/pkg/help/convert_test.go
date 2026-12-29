package convert

import (
	"math"
	"strconv"
	"testing"
)

type addCase struct {
	name string
	a, b int
	want int
	ok   bool
}

func addCases() []addCase {
	max := math.MaxInt
	cases := []addCase{
		{"normal", 1, 2, 3, true},
		{"normal larger", 100, 200, 300, true},
		{"zero plus zero", 0, 0, 0, true},
		{"zero plus value", 0, 42, 42, true},
		{"value plus zero", 42, 0, 42, true},
		{"negative a", -1, 2, 0, false},
		{"negative b", 2, -1, 0, false},
		{"both negative", -1, -2, 0, false},
		{"zero plus negative", 0, -1, 0, false},
		{"negative plus zero", -1, 0, 0, false},
		{"min int plus zero", -max - 1, 0, 0, false},
		{"max int plus zero", max, 0, max, true},
		{"zero plus max int", 0, max, max, true},
		{"max int overflow plus one", max, 1, 0, false},
		{"one plus max int overflow", 1, max, 0, false},
		{"max int minus one plus one", max - 1, 1, max, true},
		{"max int minus one plus two overflow", max - 1, 2, 0, false},
		{"max int plus max int overflow", max, max, 0, false},
		{"half max plus half max", max / 2, max / 2, max - 1, true},
		{"half max plus half max plus one", max/2 + 1, max / 2, max, true},
		{"rounded halves overflow", max/2 + 1, max/2 + 1, 0, false},
		{"one million plus one million", 1_000_000, 1_000_000, 2_000_000, true},
		{"one billion plus one billion", 1_000_000_000, 1_000_000_000, 2_000_000_000, true},
	}
	if strconv.IntSize == 64 {
		trillion64 := int64(1_000_000_000_000)
		trillion := int(trillion64)
		twoTrillion64 := int64(2_000_000_000_000)
		twoTrillion := int(twoTrillion64)
		cases = append(cases,
			addCase{"one trillion plus one trillion", trillion, trillion, twoTrillion, true},
			addCase{"max int plus one trillion overflow", max, trillion, 0, false},
		)
	}
	return cases
}

func TestAddInt(t *testing.T) {
	for _, tc := range addCases() {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := AddInt(tc.a, tc.b)
			if ok != tc.ok || got != tc.want {
				t.Fatalf("AddInt(%d, %d) = (%d, %t), want (%d, %t)", tc.a, tc.b, got, ok, tc.want, tc.ok)
			}
			if !ok && got != 0 {
				t.Fatalf("AddInt(%d, %d) returned non-zero value %d on failure", tc.a, tc.b, got)
			}
		})
	}
}

type mulCase struct {
	name string
	a, b int
	want int
	ok   bool
}

func mulCases() []mulCase {
	max := math.MaxInt
	cases := []mulCase{
		{"normal", 3, 4, 12, true},
		{"normal larger", 25, 40, 1000, true},
		{"zero times zero", 0, 0, 0, true},
		{"zero times max int", 0, max, 0, true},
		{"max int times zero", max, 0, 0, true},
		{"zero times negative", 0, -5, 0, false},
		{"negative times zero", -5, 0, 0, false},
		{"negative a", -1, 5, 0, false},
		{"negative b", 5, -1, 0, false},
		{"both negative", -3, -4, 0, false},
		{"one times max int", 1, max, max, true},
		{"max int times one", max, 1, max, true},
		{"max int times two overflow", max, 2, 0, false},
		{"two times max int overflow", 2, max, 0, false},
		{"max int times max int overflow", max, max, 0, false},
		{"max int times max int minus one overflow", max, max - 1, 0, false},
		{"half max times two", max / 2, 2, max - 1, true},
		{"two times half max", 2, max / 2, max - 1, true},
		{"half max plus one times two overflow", max/2 + 1, 2, 0, false},
		{"two times half max plus one overflow", 2, max/2 + 1, 0, false},
		{"third max times three", max / 3, 3, max - 1, true},
		{"third max plus one times three overflow", max/3 + 1, 3, 0, false},
		{"one thousand times one thousand", 1000, 1000, 1_000_000, true},
		{"one million times one", 1_000_000, 1, 1_000_000, true},
	}
	if strconv.IntSize == 64 {
		million := int(int64(1_000_000))
		trillion := int(int64(1_000_000_000_000))
		billion := int(int64(1_000_000_000))
		oneQuintillion := int(int64(1_000_000_000_000_000_000))
		tenBillion := int(int64(10_000_000_000))
		sqRootMax := int(int64(3_037_000_499))
		sqRootMaxPlusOne := int(int64(3_037_000_500))
		sqRootMaxSquared := int(int64(9_223_372_030_926_249_001))
		nineQuintillion := int(int64(9_000_000_000_000_000_000))
		threeBillion := int(int64(3_000_000_000))
		cases = append(cases,
			mulCase{"one million times one million", million, million, trillion, true},
			mulCase{"one trillion times one trillion overflow", trillion, trillion, 0, false},
			mulCase{"one billion times one billion", billion, billion, oneQuintillion, true},
			mulCase{"ten billion times one billion overflow", tenBillion, billion, 0, false},
			mulCase{"three billion times three billion", threeBillion, threeBillion, nineQuintillion, true},
			mulCase{"floor sqrt max squared", sqRootMax, sqRootMax, sqRootMaxSquared, true},
			mulCase{"floor sqrt max plus one squared overflow", sqRootMaxPlusOne, sqRootMaxPlusOne, 0, false},
		)
	}
	return cases
}

func TestMulInt(t *testing.T) {
	for _, tc := range mulCases() {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := MulInt(tc.a, tc.b)
			if ok != tc.ok || got != tc.want {
				t.Fatalf("MulInt(%d, %d) = (%d, %t), want (%d, %t)", tc.a, tc.b, got, ok, tc.want, tc.ok)
			}
			if !ok && got != 0 {
				t.Fatalf("MulInt(%d, %d) returned non-zero value %d on failure", tc.a, tc.b, got)
			}
		})
	}
}
