"""Validated workout drafts shared by NoriKori chat and the plugin."""

from typing import Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


ExerciseKind = Literal["strength", "timed", "cardio", "bodyweight"]


class WidgetInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    @field_validator("*", mode="before")
    @classmethod
    def raw_text_limit(cls, value, info):
        cap={"name":120,"ex":120,"title":120,"description":500,"detail":100}.get(info.field_name)
        if cap is not None and isinstance(value,str) and len(value)>cap:
            raise ValueError("Text too long.")
        return value


class TemplateItem(WidgetInput):
    ex: str = Field(min_length=1, max_length=120)
    sets: int = Field(ge=1, le=20, strict=True)
    reps: int = Field(ge=1, le=100, strict=True)


class WorkoutTemplatePayload(WidgetInput):
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    items: list[TemplateItem] = Field(min_length=1, max_length=20)


class SessionSet(WidgetInput):
    reps: int | None = Field(default=None, ge=0, le=100, strict=True)
    detail: str | None = Field(default=None, max_length=100, description="Reported rep range or other set detail")
    duration_seconds: float | None = Field(default=None, ge=0, le=86400, allow_inf_nan=False, strict=True)
    distance_meters: float | None = Field(default=None, ge=0, le=1000000, allow_inf_nan=False, strict=True)
    weight: float | None = Field(default=None, ge=0, le=10000, allow_inf_nan=False, strict=True, description="Weight in kilograms, if known")
    done: bool = Field(default=False, strict=True)


class SessionExercise(WidgetInput):
    id: UUID = Field(default_factory=uuid4)
    name: str = Field(min_length=1, max_length=120)
    kind: ExerciseKind | None = None
    sets: list[SessionSet] = Field(min_length=1, max_length=20)


class WorkoutSessionPayload(WidgetInput):
    title: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    exercises: list[SessionExercise] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def unique_exercises(self):
        if len({ex.id for ex in self.exercises})!=len(self.exercises):
            raise ValueError("Duplicate exercise IDs.")
        return self


class WorkoutDraftSetPatch(WidgetInput):
    reps: int | None = Field(default=None, ge=0, le=100, strict=True)
    detail: str | None = Field(default=None, max_length=100)
    duration_seconds: float | None = Field(default=None, ge=0, le=86400, allow_inf_nan=False, strict=True)
    distance_meters: float | None = Field(default=None, ge=0, le=1000000, allow_inf_nan=False, strict=True)
    weight: float | None = Field(default=None, ge=0, le=10000, allow_inf_nan=False, strict=True)
    done: bool | None = Field(default=None, strict=True)
