package convert

import (
	"database/sql"
	"math"
)

func UintToNullInt64(v uint) any {
	if v == 0 {
		return nil
	}
	return int64(v)
}

func SQLiteNullInt64ToUint(v sql.NullInt64) uint {
	if !v.Valid {
		return 0
	}
	return uint(v.Int64)
}

func IntToNullInt64(v int) any {
	if v == 0 {
		return nil
	}
	return int64(v)
}

func SQLiteNullInt64ToInt(v sql.NullInt64) int {
	if !v.Valid {
		return 0
	}
	return int(v.Int64)
}

// AddInt returns a+b and true when both operands are non-negative and the sum
// fits in an int. On negative input or overflow it returns (0, false).
func AddInt(a, b int) (int, bool) {
	if a < 0 || b < 0 {
		return 0, false
	}
	if a > math.MaxInt-b {
		return 0, false
	}
	return a + b, true
}

// MulInt returns a*b and true when both operands are non-negative and the
// product fits in an int. On negative input or overflow it returns (0, false).
func MulInt(a, b int) (int, bool) {
	if a < 0 || b < 0 {
		return 0, false
	}
	if a == 0 || b == 0 {
		return 0, true
	}
	if a > math.MaxInt/b {
		return 0, false
	}
	return a * b, true
}
