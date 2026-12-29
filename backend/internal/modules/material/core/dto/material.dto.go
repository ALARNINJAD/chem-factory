package dto

// FavoriteResponse is returned by PUT and DELETE /api/materials/:id/favorite.
// MaterialID echoes the material from the request path, Favorite is the
// requesting user's favorite state after the operation, and Message is the
// success message from pkg/lang. The JSON keys are part of the HTTP contract.
type FavoriteResponse struct {
	MaterialID uint   `json:"material_id"`
	Favorite   bool   `json:"favorite"`
	Message    string `json:"message"`
}
