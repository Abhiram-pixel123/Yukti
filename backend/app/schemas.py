from typing import Literal, Optional, List
from decimal import Decimal
from pydantic import BaseModel, Field, field_validator

AllowedActionType = Literal[
    "create_order",
    "update_order_status",
    "stock_alert",
    "create_purchase_request",
]


class ExtractedOrderItem(BaseModel):
    product_name: str
    quantity: Optional[str] = None
    unit: Optional[str] = None


class ExtractedAction(BaseModel):
    action_type: AllowedActionType
    confidence: float = Field(ge=0.0, le=1.0)
    table_label: Optional[str] = None
    product_name: Optional[str] = None
    quantity: Optional[str] = None  # Kept as string for exact Decimal conversion
    unit: Optional[str] = None
    items: List["ExtractedOrderItem"] = Field(default_factory=list)
    special_instructions: Optional[str] = None
    target_status: Optional[Literal["preparing", "ready", "served"]] = None
    needed_by: Optional[str] = None
    clarification_question: Optional[str] = None

class ConsentRequest(BaseModel):
    consent_version: str = "v1"

class LiveKitTokenRequest(BaseModel):
    channel_id: str

class RestaurantCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    timezone: str = "Asia/Kolkata"

class AuthRegisterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=10, max_length=128)
    restaurant_name: str = Field(min_length=2, max_length=120)

    @field_validator("name", "restaurant_name", mode="before")
    @classmethod
    def strip_registration_names(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("email", mode="before")
    @classmethod
    def normalize_registration_email(cls, value):
        return value.strip().lower() if isinstance(value, str) else value

class AuthLoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def normalize_login_email(cls, value):
        return value.strip().lower() if isinstance(value, str) else value

class DemoRoleSwitchRequest(BaseModel):
    role_key: Literal["owner", "manager", "waiter", "kitchen"]

class AuthActivateRequest(BaseModel):
    invite_code: str = Field(min_length=20, max_length=128)
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=10, max_length=128)
    preferred_language: Literal["en", "hi", "te"] = "en"

    @field_validator("email", mode="before")
    @classmethod
    def normalize_activation_email(cls, value):
        return value.strip().lower() if isinstance(value, str) else value

class InviteCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    role_key: Literal["owner", "manager", "waiter", "kitchen"]
    expires_in_hours: int = Field(default=168, ge=1, le=720)

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("email", mode="before")
    @classmethod
    def normalize_email(cls, value):
        return value.strip().lower() if isinstance(value, str) else value

class PaymentRequest(BaseModel):
    method: Literal["cash", "upi"] = "cash"
    amount: Optional[Decimal] = Field(default=None, gt=0)

class StockUpdateRequest(BaseModel):
    stock_qty: Decimal = Field(ge=0)
    low_threshold: Optional[Decimal] = Field(default=None, ge=0)

class RecipeIngredient(BaseModel):
    ingredient_product_id: str
    quantity_per_item: Decimal = Field(gt=0)

class RecipeUpdateRequest(BaseModel):
    ingredients: List[RecipeIngredient]

class OrderStatusRequest(BaseModel):
    status: Literal["preparing", "ready", "served"]