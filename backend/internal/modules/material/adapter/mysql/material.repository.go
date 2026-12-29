package mysql

import (
	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/dto"
	"chem-factory/pkg/lang"
	database "chem-factory/utils/mysql"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"gorm.io/gorm"
)

type Material struct {
	ID                 uint   `gorm:"primaryKey;autoIncrement;not null;unique"`
	UserID             *uint  `gorm:"index"`
	FirstIngredientID  *uint  `gorm:"check:first_ingredient_id <= second_ingredient_id;index;uniqueIndex:idx_materials_ingredients,priority:1,where:first_ingredient_id IS NOT NULL AND second_ingredient_id IS NOT NULL"`
	SecondIngredientID *uint  `gorm:"check:first_ingredient_id <= second_ingredient_id;index;uniqueIndex:idx_materials_ingredients,priority:2,where:first_ingredient_id IS NOT NULL AND second_ingredient_id IS NOT NULL"`
	Name               string `gorm:"not null;unique"`
	Price              int    `gorm:"not null;check:price >= 0"`
	MixTime            *int   `gorm:"check:mix_time >= 0"`
	Type               string `gorm:"not null;default:'solid';check:type IN ('solid','gas','liquid');type:varchar(191) COLLATE utf8mb4_0900_bin"`
	Logo               string `gorm:"not null;default:'';size:4096"` // canonical JSON: 10 rows × 10 cols, lowercase #rrggbb
	SoldCount          int    `gorm:"not null;default:0;check:sold_count >= 0"`
}

func (Material) TableName() string {
	return "materials"
}

// decodeStoredLogo parses the canonical JSON stored in materials.logo.
//
// Stored data is validated on every read: an empty value (a row that predates
// the logo backfill), the JSON literal null, a zero grid, a wrong shape or an
// invalid color all mean the persisted row is corrupt. That is a server-side
// fault, so every failure is reported as apperr.Internal (never BadRequest);
// after the logo backfill migration every row is expected to hold a valid
// canonical grid.
func decodeStoredLogo(raw string) (dto.LogoGrid, error) {
	grid, err := materialdomain.ParseLogo(json.RawMessage(raw))
	if err != nil {
		return dto.LogoGrid{}, apperr.Internal(fmt.Errorf("material: stored logo is not a valid 10x10 grid: %w", err))
	}
	if materialdomain.IsZeroLogo(grid) {
		return dto.LogoGrid{}, apperr.Internal(errors.New("material: stored logo is empty or zero grid"))
	}
	if err := materialdomain.ValidateLogo(grid); err != nil {
		return dto.LogoGrid{}, apperr.Internal(fmt.Errorf("material: stored logo failed validation: %w", err))
	}
	return grid, nil
}

func toDomainMaterial(m Material) (materialdomain.Material, error) {
	logo, err := decodeStoredLogo(m.Logo)
	if err != nil {
		return materialdomain.Material{}, err
	}
	var uid, fid, sid uint
	var mtime int
	if m.UserID != nil {
		uid = *m.UserID
	}
	if m.FirstIngredientID != nil {
		fid = *m.FirstIngredientID
	}
	if m.SecondIngredientID != nil {
		sid = *m.SecondIngredientID
	}
	if m.MixTime != nil {
		mtime = *m.MixTime
	}
	return materialdomain.Material{
		ID:                 m.ID,
		UserID:             uid,
		FirstIngredientID:  fid,
		SecondIngredientID: sid,
		Name:               m.Name,
		Price:              m.Price,
		MixTime:            mtime,
		Type:               m.Type,
		Logo:               logo,
		SoldCount:          m.SoldCount,
	}, nil
}

// fromDomainMaterial converts the domain value to the adapter model.
// logoJSON must already be a canonical 10x10 grid produced by
// materialdomain.CanonicalLogoJSON.
func fromDomainMaterial(m materialdomain.Material, logoJSON string) Material {
	var uid, fid, sid *uint
	var mtime *int
	if m.UserID != 0 {
		uid = &m.UserID
	}
	if m.FirstIngredientID != 0 {
		fid = &m.FirstIngredientID
	}
	if m.SecondIngredientID != 0 {
		sid = &m.SecondIngredientID
	}
	if m.MixTime != 0 {
		mtime = &m.MixTime
	}
	return Material{
		ID:                 m.ID,
		UserID:             uid,
		FirstIngredientID:  fid,
		SecondIngredientID: sid,
		Name:               m.Name,
		Price:              m.Price,
		MixTime:            mtime,
		Type:               m.Type,
		Logo:               logoJSON,
		SoldCount:          m.SoldCount,
	}
}

type MaterialRepo struct{ db *database.Database }

func NewMaterialRepo(db *database.Database) *MaterialRepo { return &MaterialRepo{db: db} }

func materialNotFound(err error) error {
	return apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound, err)
}

func (r *MaterialRepo) FindByIngrID(ctx context.Context, firstID uint, secondID uint) (materialdomain.Material, error) {
	var m Material
	err := r.db.Extract(ctx).Where("first_ingredient_id = ? AND second_ingredient_id = ?", firstID, secondID).First(&m).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return materialdomain.Material{}, materialNotFound(err)
		}
		return materialdomain.Material{}, apperr.Internal(err)
	}
	return toDomainMaterial(m)
}

func (r *MaterialRepo) FindByID(ctx context.Context, id uint) (materialdomain.Material, error) {
	var m Material
	err := r.db.Extract(ctx).First(&m, id).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return materialdomain.Material{}, materialNotFound(err)
		}
		return materialdomain.Material{}, apperr.Internal(err)
	}
	return toDomainMaterial(m)
}

func (r *MaterialRepo) FindIDByName(ctx context.Context, name string) (uint, error) {
	var m Material
	err := r.db.Extract(ctx).Select("id").Where("name = ?", name).First(&m).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return 0, materialNotFound(err)
		}
		return 0, apperr.Internal(err)
	}
	return m.ID, nil
}

func (r *MaterialRepo) FindNameByID(ctx context.Context, id uint) (string, error) {
	var m Material
	err := r.db.Extract(ctx).Select("name").First(&m, id).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", materialNotFound(err)
		}
		return "", apperr.Internal(err)
	}
	return m.Name, nil
}

// Add inserts a material and writes the generated id back to material.ID.
//
// Inputs are expected to be validated upstream (Type in solid/gas/liquid, Logo
// a valid 10x10 grid). The repository defensively canonicalizes the logo; a
// zero or malformed grid here is a caller bug, so it is mapped to
// apperr.Internal rather than BadRequest.
//
// A unique-constraint violation is translated by GORM into
// gorm.ErrDuplicatedKey, which hides which constraint fired; two COUNT probes
// on the same handle/transaction then distinguish a taken name from an
// already-named recipe.
func (r *MaterialRepo) Add(ctx context.Context, material *materialdomain.Material) error {
	if material == nil {
		return apperr.Internal(errors.New("material: Add called with nil material"))
	}
	logoJSON, err := materialdomain.CanonicalLogoJSON(material.Logo)
	if err != nil {
		return apperr.Internal(fmt.Errorf("material: cannot canonicalize logo: %w", err))
	}

	m := fromDomainMaterial(*material, logoJSON)
	tx := r.db.Extract(ctx)
	err = tx.Create(&m).Error
	if err == nil {
		material.ID = m.ID
		return nil
	}
	if !errors.Is(err, gorm.ErrDuplicatedKey) {
		return apperr.Internal(err)
	}

	var count int64
	if probeErr := tx.Model(&Material{}).Where("name = ?", material.Name).Count(&count).Error; probeErr != nil {
		return apperr.Internal(probeErr)
	}
	if count > 0 {
		return apperr.Conflict(lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken, err)
	}

	if material.FirstIngredientID != 0 && material.SecondIngredientID != 0 {
		if probeErr := tx.Model(&Material{}).
			Where("first_ingredient_id = ? AND second_ingredient_id = ?", material.FirstIngredientID, material.SecondIngredientID).
			Count(&count).Error; probeErr != nil {
			return apperr.Internal(probeErr)
		}
		if count > 0 {
			return apperr.Conflict(lang.ErrorMixAlreadyNamed, lang.MessageMixAlreadyNamed, err)
		}
	}

	return apperr.Internal(err)
}

func (r *MaterialRepo) Get(ctx context.Context) ([]materialdomain.Material, error) {
	var ms []Material
	err := r.db.Extract(ctx).Find(&ms).Error
	if err != nil {
		return nil, apperr.Internal(err)
	}
	list := make([]materialdomain.Material, len(ms))
	for i, m := range ms {
		mat, decodeErr := toDomainMaterial(m)
		if decodeErr != nil {
			return nil, decodeErr
		}
		list[i] = mat
	}
	return list, nil
}

func (r *MaterialRepo) All(ctx context.Context) ([]materialdomain.Material, error) {
	return r.Get(ctx)
}

func (r *MaterialRepo) FindPriceByID(ctx context.Context, id uint) (int, error) {
	var m Material
	err := r.db.Extract(ctx).Select("price").First(&m, id).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return 0, materialNotFound(err)
		}
		return 0, apperr.Internal(err)
	}
	return m.Price, nil
}

// IncrementSoldCount atomically adds amount to materials.sold_count for the
// given material. amount must be >= 1 (else Internal). A missing material maps
// to NotFound (material not found); affecting more than one row is impossible
// with the primary-key predicate and is reported as Internal.
func (r *MaterialRepo) IncrementSoldCount(ctx context.Context, materialID uint, amount int) error {
	if amount < 1 {
		return apperr.Internal(fmt.Errorf("material: IncrementSoldCount amount must be >= 1, got %d", amount))
	}
	res := r.db.Extract(ctx).Model(&Material{}).
		Where("id = ?", materialID).
		UpdateColumn("sold_count", gorm.Expr("sold_count + ?", amount))
	if res.Error != nil {
		return apperr.Internal(res.Error)
	}
	switch {
	case res.RowsAffected == 1:
		return nil
	case res.RowsAffected == 0:
		return materialNotFound(gorm.ErrRecordNotFound)
	default:
		return apperr.Internal(fmt.Errorf("material: IncrementSoldCount updated %d rows for id %d, want 1", res.RowsAffected, materialID))
	}
}

// FindSoldCountByID returns the current sold_count of a material. A missing
// material maps to NotFound (material not found).
func (r *MaterialRepo) FindSoldCountByID(ctx context.Context, materialID uint) (int, error) {
	var m Material
	err := r.db.Extract(ctx).Select("sold_count").Where("id = ?", materialID).First(&m).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return 0, materialNotFound(err)
		}
		return 0, apperr.Internal(err)
	}
	return m.SoldCount, nil
}
