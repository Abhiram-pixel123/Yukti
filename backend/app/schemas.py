from typing import Literal, Optional, List
from pydantic import BaseModel, Field

AllowedActionType = Literal[
    "create_order",
    "update_order_status",
    "stock_alert",
    "create_purchase_request",
]

class ExtractedAction(BaseModel):
    action_type: AllowedActionType
    confidence: float = Field(ge=0.0, le=1.0)
    table_label: Optional[str] = None
    product_name: Optional[str] = None
    quantity: Optional[str] = None  # Kept as string for exact Decimal conversion
    unit: Optional[str] = None
    target_status: Optional[Literal["preparing", "ready", "served"]] = None
    needed_by: Optional[str] = None
    clarification_question: Optional[str] = None

class ConsentRequest(BaseModel):
    consent_version: str = "v1"

class LiveKitTokenRequest(BaseModel):
    channel_id: str