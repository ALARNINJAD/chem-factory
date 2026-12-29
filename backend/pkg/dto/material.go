package dto

// LogoGrid is a 10x10 grid of lowercase #rrggbb colors.
type LogoGrid [10][10]string

// MaterialMeta is embedded (anonymously) in material-bearing response DTOs.
type MaterialMeta struct {
	MaterialType  string    `json:"material_type"`
	MaterialLogo  *LogoGrid `json:"material_logo"`
	Favorite      bool      `json:"favorite"`
	SoldCount     int       `json:"sold_count"`
	MaterialPrice int       `json:"material_price"`
}
