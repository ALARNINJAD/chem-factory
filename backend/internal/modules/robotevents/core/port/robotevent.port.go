package port

import (
	"context"
	"time"

	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/internal/modules/robotevents/core/dto"
	robotdomain "chem-factory/internal/modules/robotevents/domain"
)

type EventRepository interface {
	ListByUser(ctx context.Context, userID uint, includeAcked bool) ([]robotdomain.RobotEvent, error)
	AckOwned(ctx context.Context, id, userID uint, now time.Time) (time.Time, error)
}

type MaterialRepository interface {
	FindByID(ctx context.Context, id uint) (materialdomain.Material, error)
}

type FavoriteRepository interface {
	FindFavoriteIDs(ctx context.Context, userID uint) (map[uint]bool, error)
}

type RobotEventService interface {
	List(ctx context.Context, userID uint, includeAcked bool) (dto.EventsResponse, error)
	Ack(ctx context.Context, userID, eventID uint) (dto.AckResponse, error)
}
