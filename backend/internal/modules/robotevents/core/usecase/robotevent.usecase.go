package usecase

import (
	"context"
	"time"

	"chem-factory/internal/modules/robotevents/core/dto"
	"chem-factory/internal/modules/robotevents/core/port"
	"chem-factory/pkg/apperr"
	pkgdto "chem-factory/pkg/dto"
	"chem-factory/pkg/lang"
)

type robotEventUsecase struct {
	eventRepo    port.EventRepository
	materialRepo port.MaterialRepository
	favoriteRepo port.FavoriteRepository
}

func NewRobotEventUsecase(
	eventRepo port.EventRepository,
	materialRepo port.MaterialRepository,
	favoriteRepo port.FavoriteRepository,
) *robotEventUsecase {
	return &robotEventUsecase{
		eventRepo:    eventRepo,
		materialRepo: materialRepo,
		favoriteRepo: favoriteRepo,
	}
}

// List returns the caller's robot events in the order given by the repository
// (id asc), enriched with the material name/meta and the caller's favorite
// flag. An empty result is returned with a nil slice so it marshals as
// "events": null (project convention).
func (service *robotEventUsecase) List(ctx context.Context, userID uint, includeAcked bool) (dto.EventsResponse, error) {
	events, err := service.eventRepo.ListByUser(ctx, userID, includeAcked)
	if err != nil {
		return dto.EventsResponse{}, err
	}

	if len(events) == 0 {
		return dto.EventsResponse{Events: nil}, nil
	}

	favorites, err := service.favoriteRepo.FindFavoriteIDs(ctx, userID)
	if err != nil {
		return dto.EventsResponse{}, err
	}

	items := make([]dto.EventItem, 0, len(events))
	for _, event := range events {
		material, err := service.materialRepo.FindByID(ctx, event.MaterialID)
		if err != nil {
			if apperr.Is(err, apperr.KindNotFound) {
				return dto.EventsResponse{}, apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound, err)
			}
			return dto.EventsResponse{}, err
		}

		logo := material.Logo
		var acknowledgedAt *time.Time
		if event.AcknowledgedAt != nil {
			t := *event.AcknowledgedAt
			acknowledgedAt = &t
		}

		items = append(items, dto.EventItem{
			ID:           event.ID,
			MaterialID:   event.MaterialID,
			MaterialName: material.Name,
			MaterialMeta: pkgdto.MaterialMeta{
				MaterialType:  material.Type,
				MaterialLogo:  &logo,
				Favorite:      favorites[event.MaterialID],
				SoldCount:     material.SoldCount,
				MaterialPrice: material.Price,
			},
			Amount:         event.Amount,
			Price:          event.Price,
			MarketID:       event.MarketID,
			CreatedAt:      event.CreatedAt,
			AcknowledgedAt: acknowledgedAt,
		})
	}

	return dto.EventsResponse{Events: items}, nil
}

// Ack acknowledges event eventID owned by userID. A zero id is a bad request;
// missing or foreign events surface as 404 robot event not found from the
// repository; an already acknowledged owned event returns its stored
// timestamp unchanged (idempotent).
func (service *robotEventUsecase) Ack(ctx context.Context, userID, eventID uint) (dto.AckResponse, error) {
	if eventID == 0 {
		return dto.AckResponse{}, apperr.BadRequest(lang.ErrorInvalidEventID, lang.MessageInvalidEventID)
	}

	acknowledgedAt, err := service.eventRepo.AckOwned(ctx, eventID, userID, time.Now())
	if err != nil {
		if apperr.Is(err, apperr.KindNotFound) {
			return dto.AckResponse{}, apperr.NotFound(lang.ErrorRobotEventNotFound, lang.MessageRobotEventNotFound, err)
		}
		return dto.AckResponse{}, err
	}

	return dto.AckResponse{
		Message:        lang.MessageRobotEventAcknowledged,
		ID:             eventID,
		AcknowledgedAt: acknowledgedAt,
	}, nil
}
