package dto

import (
	"encoding/json"
	"time"

	"chem-factory/pkg/dto"
)

type MixesResponse struct {
	Mixes []MixResponse `json:"mixes"`
}

type MixRequest struct {
	FirstIngredientID  uint `json:"first_ingredient_id"`
	SecondIngredientID uint `json:"second_ingredient_id"`
	Amount             int  `json:"amount"`
	MixerID            uint `json:"mixer_id,omitempty"`
}

type MixResponse struct {
	ID                   uint      `json:"id"`
	UserID               uint      `json:"user_id"`
	FirstIngredientID    uint      `json:"first_ingredient_id"`
	SecondIngredientID   uint      `json:"second_ingredient_id"`
	Username             string    `json:"username"`
	MaterialName         string    `json:"material_name"`
	FirstIngredientName  string    `json:"first_ingredient_name"`
	SecondIngredientName string    `json:"second_ingredient_name"`
	Amount               int       `json:"amount"`
	DateTime             time.Time `json:"date_time"`
	RemainingSeconds     int       `json:"remaining_seconds"`
	IsNew                bool      `json:"is_new"`
	MixerID              *uint     `json:"mixer_id"`
	DurationSeconds      int       `json:"duration_seconds"`
	ReadyAt              time.Time `json:"ready_at"`
	MaterialID           uint      `json:"material_id"`
	SuggestedPrice       int       `json:"suggested_price,omitempty"`
	MaxPrice             int       `json:"max_price,omitempty"`
	dto.MaterialMeta
	dto.MessageResponse
}

// response is mix response
type CheckRequest struct {
	ID uint `json:"id"`
}

type PickRequest struct {
	ID uint `json:"id"`
}

type PickResponse struct {
	IsPicked         bool `json:"is_picked"`
	IsNew            bool `json:"is_new"`
	RemainingSeconds int  `json:"remaining_seconds"`
	dto.MessageResponse
}

// response is mix response
type NewMaterialRequest struct {
	MixID    uint            `json:"id"`
	Name     string          `json:"name"`
	Price    int             `json:"price"`
	MixTime  int             `json:"mix_time,omitempty"`
	Type     string          `json:"type,omitempty"`
	Logo     json.RawMessage `json:"logo,omitempty"`
	Favorite bool            `json:"favorite,omitempty"`
}
