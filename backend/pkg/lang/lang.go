package lang

const (
	ErrorUnexpected   = "unexpected error"
	MessageUnexpected = "an unexpected error occurred"

	ErrorUserNotFound   = "user not found"
	MessageUserNotFound = "user not found"

	ErrorInvalidToken   = "invalid token"
	MessageInvalidToken = "invalid or expired token"

	ErrorMissingToken   = "missing token"
	MessageMissingToken = "authorization token is required"

	ErrorInvalidCredentials   = "invalid credentials"
	MessageInvalidCredentials = "invalid credentials"

	ErrorInvalidBody   = "invalid request body"
	MessageInvalidBody = "request body is missing or malformed"

	ErrorInvalidUsername   = "username is empty"
	MessageInvalidUsername = "username cannot be empty"

	ErrorUsernameTooLong   = "username is too long"
	MessageUsernameTooLong = "username must be at most 50 characters"

	ErrorInvalidPassword   = "password is empty"
	MessageInvalidPassword = "password cannot be empty"

	ErrorPasswordTooLong   = "password is too long"
	MessagePasswordTooLong = "password must be at most 72 bytes"

	ErrorUserAlreadyExists   = "user already exists"
	MessageUserAlreadyExists = "this username is already taken"

	ErrorForbidden   = "forbidden"
	MessageForbidden = "you do not have access to this resource"

	ErrorInventoryNotFound   = "inventory not found"
	MessageInventoryNotFound = "inventory item not found"

	ErrorMarketNotFound   = "market not found"
	MessageMarketNotFound = "market listing not found"

	ErrorMaterialNotFound   = "material not found"
	MessageMaterialNotFound = "material not found"

	ErrorMixNotFound   = "mix not found"
	MessageMixNotFound = "mix not found"

	ErrorInsufficientItems   = "insufficient items"
	MessageInsufficientItems = "not enough items"

	ErrorCannotBuyOwnItem   = "cannot buy own item"
	MessageCannotBuyOwnItem = "you cannot buy your own item"

	ErrorInsufficientBalance   = "insufficient balance"
	MessageInsufficientBalance = "insufficient balance"

	ErrorInvalidMixID   = "invalid mix id"
	MessageInvalidMixID = "mix id must be a positive number"

	ErrorInvalidMarketID   = "invalid market id"
	MessageInvalidMarketID = "market id must be a positive number"

	ErrorInvalidMaterialID   = "invalid material id"
	MessageInvalidMaterialID = "material id must be a positive number"

	ErrorInvalidIngredientID   = "invalid ingredient id"
	MessageInvalidIngredientID = "ingredient id must be a positive number"

	ErrorInvalidMixAmount   = "invalid mix amount"
	MessageInvalidMixAmount = "amount must be between 1 and 10"

	ErrorInvalidMarketAmount   = "invalid market amount"
	MessageInvalidMarketAmount = "amount must be between 1 and 10"

	ErrorInvalidMaterialName   = "invalid material name"
	MessageInvalidMaterialName = "material name is not valid"

	ErrorInvalidMaterialPrice   = "invalid material price"
	MessageInvalidMaterialPrice = "material price is not valid"

	ErrorInvalidMaterialMixTime   = "invalid material mix time"
	MessageInvalidMaterialMixTime = "material mix time is not valid"

	ErrorMixAlreadyNamed   = "mix already named"
	MessageMixAlreadyNamed = "this mix has already been named"

	ErrorMaterialNameTaken   = "material name already taken"
	MessageMaterialNameTaken = "a material with this name already exists"

	ErrorInvalidMaterialType   = "invalid material type"
	MessageInvalidMaterialType = "material type must be solid, gas or liquid"

	ErrorInvalidMaterialLogo   = "invalid material logo"
	MessageInvalidMaterialLogo = "material logo must be a 10x10 grid of #rrggbb colors"

	ErrorInvalidSlotIndex   = "invalid slot index"
	MessageInvalidSlotIndex = "slot index must be a positive number"

	ErrorSlotNotFound   = "slot not found"
	MessageSlotNotFound = "inventory slot not found"

	ErrorSlotAlreadyUpgraded   = "slot already upgraded"
	MessageSlotAlreadyUpgraded = "this slot is already upgraded"

	ErrorInventoryFull   = "inventory full"
	MessageInventoryFull = "not enough space in inventory slots"

	ErrorMaxInventoryShelves   = "max inventory shelves reached"
	MessageMaxInventoryShelves = "inventory already has the maximum number of shelves"

	ErrorMaxMarketSlots   = "max market slots reached"
	MessageMaxMarketSlots = "market already has the maximum number of spaces"

	ErrorMarketAlreadyExpanded   = "market already expanded"
	MessageMarketAlreadyExpanded = "market is already fully expanded"

	ErrorMarketSlotsFull   = "no free market spaces"
	MessageMarketSlotsFull = "all market spaces are in use"

	ErrorListingLimitReached   = "listing limit reached"
	MessageListingLimitReached = "listing amount cannot exceed 10 units"

	ErrorMixerNotFound   = "mixer not found"
	MessageMixerNotFound = "mixer not found"

	ErrorMixerBusy   = "mixer busy"
	MessageMixerBusy = "this mixer is already mixing"

	ErrorNoIdleMixer   = "no idle mixer"
	MessageNoIdleMixer = "no idle mixer available"

	ErrorMixerAlreadyAtMaxTier   = "mixer already at max tier"
	MessageMixerAlreadyAtMaxTier = "this mixer is already at the maximum tier"

	ErrorMaxMixerSlots   = "max mixers reached"
	MessageMaxMixerSlots = "all mixer slots are already owned"

	ErrorRobotEventNotFound   = "robot event not found"
	MessageRobotEventNotFound = "robot event not found"

	ErrorInvalidMixerID   = "invalid mixer id"
	MessageInvalidMixerID = "mixer id must be a positive number"

	ErrorInvalidEventID   = "invalid event id"
	MessageInvalidEventID = "event id must be a positive number"

	MessageSetForSellSuccessfully = "item listed for sale successfully"

	MessageBuySuccessfully = "purchase completed successfully"

	MessageMixSuccessfully = "materials are mixing"

	MessagePickNewMaterial = "new material discovered! name it before picking"

	MessagePickButRemaining = "mixing not complete yet, please wait"

	MessagePickSuccessfully = "material picked successfully"

	MessageMaterialNamedSuccessfully = "material named successfully"

	MessageRegisterSuccessfully = "registration successful"

	MessageLoginSuccessfully = "login successful"

	MessageSlotUpgradedSuccessfully = "slot upgraded successfully"

	MessageShelfPurchasedSuccessfully = "shelf purchased successfully"

	MessageMarketExpandedSuccessfully = "market expanded successfully"

	MessageMixerSlotPurchasedSuccessfully = "mixer purchased successfully"

	MessageMixerUpgradedSuccessfully = "mixer upgraded successfully"

	MessageFavoriteAddedSuccessfully = "favorite added successfully"

	MessageFavoriteRemovedSuccessfully = "favorite removed successfully"

	MessageRobotEventAcknowledged = "robot event acknowledged"
)
