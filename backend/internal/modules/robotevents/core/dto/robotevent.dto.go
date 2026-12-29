package dto

import (
	"chem-factory/pkg/dto"
	"time"
)

// EventItem is one robot-event notification for the requesting seller. It
// embeds pkg/dto.MaterialMeta so the material_type, material_logo, favorite
// and sold_count keys are flattened alongside the event fields.
type EventItem struct {
	ID           uint   `json:"id"`
	MaterialID   uint   `json:"material_id"`
	MaterialName string `json:"material_name"`
	dto.MaterialMeta
	Amount         int        `json:"amount"`
	Price          int        `json:"price"`
	MarketID       uint       `json:"market_id"`
	CreatedAt      time.Time  `json:"created_at"`
	AcknowledgedAt *time.Time `json:"acknowledged_at"`
}

// EventsResponse is the GET /api/robot-events body. Events is nil when the
// caller has no matching events so it marshals as "events": null.
type EventsResponse struct {
	Events []EventItem `json:"events"`
}

// AckResponse is the PATCH /api/robot-events/:id/ack body.
type AckResponse struct {
	Message        string    `json:"message"`
	ID             uint      `json:"id"`
	AcknowledgedAt time.Time `json:"acknowledged_at"`
}
