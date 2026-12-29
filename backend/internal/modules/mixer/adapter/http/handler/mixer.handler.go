package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/internal/modules/mixer/core/dto"
	"chem-factory/internal/modules/mixer/core/port"
)

type MixerHandler struct {
	service port.MixerService
}

func NewMixerHandler(service port.MixerService) *MixerHandler {
	return &MixerHandler{service: service}
}

func (h *MixerHandler) Mixes(ctx *gin.Context) {
	userID := ctx.GetUint("user_id")

	response, err := h.service.Mixes(ctx.Request.Context(), userID)
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

func (h *MixerHandler) Mix(ctx *gin.Context) {
	request := dto.MixRequest{}

	if err := ctx.ShouldBindJSON(&request); err != nil {
		respond.BindError(ctx, err)
		return
	}

	response, err := h.service.Mix(ctx.Request.Context(), request, ctx.GetUint("user_id"))
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

func (h *MixerHandler) Check(ctx *gin.Context) {
	request := dto.CheckRequest{}

	if err := ctx.ShouldBindJSON(&request); err != nil {
		respond.BindError(ctx, err)
		return
	}

	response, err := h.service.Check(ctx.Request.Context(), request, ctx.GetUint("user_id"))
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

func (h *MixerHandler) Pick(ctx *gin.Context) {
	request := dto.PickRequest{}

	if err := ctx.ShouldBindJSON(&request); err != nil {
		respond.BindError(ctx, err)
		return
	}

	response, err := h.service.Pick(ctx.Request.Context(), request, ctx.GetUint("user_id"))
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}

func (h *MixerHandler) NewMaterial(ctx *gin.Context) {
	request := dto.NewMaterialRequest{}

	if err := ctx.ShouldBindJSON(&request); err != nil {
		respond.BindError(ctx, err)
		return
	}

	response, err := h.service.NewMaterial(ctx.Request.Context(), request, ctx.GetUint("user_id"))
	if err != nil {
		respond.Error(ctx, err)
		return
	}

	ctx.JSON(http.StatusOK, response)
}
