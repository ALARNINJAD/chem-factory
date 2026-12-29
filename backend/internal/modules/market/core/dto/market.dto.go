package dto

import (
	"chem-factory/pkg/dto"
	"time"
)

type MarketResponse struct {
	ID           uint      `json:"id"`
	UserID       uint      `json:"user_id"`
	MaterialID   uint      `json:"material_id"`
	Username     string    `json:"username"`
	MaterialName string    `json:"material_name"`
	Amount       int       `json:"amount"`
	Price        int       `json:"price"`
	DateTime     time.Time `json:"date_time"`
	dto.MaterialMeta
}

type MarketListResponse struct {
	MarketSlotsUsed     int              `json:"market_slots_used"`
	MarketSlotsTotal    int              `json:"market_slots_total"`
	MarketExpansionCost *int             `json:"market_expansion_cost"`
	MarketList          []MarketResponse `json:"market_list"`
}

type SetForSellRequest struct {
	MaterialID uint `json:"material_id"`
	Amount     int  `json:"amount"`
}
type SetForSellResponse struct {
	dto.MessageResponse
}

type BuyRequest struct {
	MarketID uint `json:"market_id"`
	Amount   int  `json:"amount"`
}
type BuyResponse struct {
	dto.MessageResponse
	MaterialID uint `json:"material_id"`
	Amount     int  `json:"amount"`
	SoldCount  int  `json:"sold_count"`
	Favorite   bool `json:"favorite"`
}

type ExpandResponse struct {
	dto.MessageResponse
	MarketSlotsUsed  int `json:"market_slots_used"`
	MarketSlotsTotal int `json:"market_slots_total"`
	Cost             int `json:"cost"`
	Balance          int `json:"balance"`
}
