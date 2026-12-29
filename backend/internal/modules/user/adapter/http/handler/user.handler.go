package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/internal/modules/user/core/port"
)

type UserHandler struct {
	service port.UserService
}

func NewUserHandler(service port.UserService) *UserHandler {
	return &UserHandler{service: service}
}

func (h *UserHandler) GetProfile(ctx *gin.Context) {

	userID := ctx.GetUint("user_id")

	response, err := h.service.GetProfile(ctx.Request.Context(), userID)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}
