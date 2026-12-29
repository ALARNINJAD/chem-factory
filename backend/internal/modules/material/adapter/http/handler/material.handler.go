package handler

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/internal/modules/material/core/dto"
	"chem-factory/internal/modules/material/core/port"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

// FavoriteHandler serves PUT and DELETE /api/materials/:id/favorite. Neither
// endpoint binds a request body; any body sent by the client is ignored.
type FavoriteHandler struct {
	service port.MaterialService
}

func NewFavoriteHandler(service port.MaterialService) *FavoriteHandler {
	return &FavoriteHandler{service: service}
}

func (h *FavoriteHandler) AddFavorite(ctx *gin.Context) {
	h.handleFavorite(ctx, true)
}

func (h *FavoriteHandler) RemoveFavorite(ctx *gin.Context) {
	h.handleFavorite(ctx, false)
}

// handleFavorite parses and validates the material id, then delegates to the
// matching use case. A non-integer or non-positive :id is rejected with the
// 400 invalid material id envelope before the service is called.
func (h *FavoriteHandler) handleFavorite(ctx *gin.Context, add bool) {
	materialID, err := strconv.Atoi(ctx.Param("id"))
	if err != nil || materialID <= 0 {
		respond.Error(ctx, apperr.BadRequest(lang.ErrorInvalidMaterialID, lang.MessageInvalidMaterialID))
		return
	}

	userID := ctx.GetUint("user_id")

	var response dto.FavoriteResponse
	if add {
		response, err = h.service.AddFavorite(ctx.Request.Context(), userID, uint(materialID))
	} else {
		response, err = h.service.RemoveFavorite(ctx.Request.Context(), userID, uint(materialID))
	}
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}
