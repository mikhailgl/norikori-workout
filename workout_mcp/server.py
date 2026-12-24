"""Workout-only MCP Apps server: scoped OAuth, no production connection."""
from functools import wraps
import os
import jwt
from pathlib import Path
from typing import Annotated, Any
from uuid import UUID
from urllib.parse import urlparse

from mcp.server import MCPServer
from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from pydantic import AnyHttpUrl, AwareDatetime, Field, ValidationError
from starlette.responses import Response, PlainTextResponse, JSONResponse

from .auth import SupabaseTokenVerifier, current_identity
from .models import WorkoutTemplatePayload, WorkoutSessionPayload, WorkoutDraftSetPatch
from .store import Store

URI="ui://norikori-workout-edition/workout-v1.html"
ROOT=Path(__file__).resolve().parents[1]
SECURITY={"securitySchemes":[{"type":"oauth2","scopes":["profile"]}]}
WIDGET={"ui":{"resourceUri":URI}}
Limit=Annotated[int,Field(ge=1,le=100)]
Offset=Annotated[int,Field(ge=0,le=100000)]
Revision=Annotated[int,Field(ge=0,le=9007199254740991,strict=True)]

class StrictHost:
    def __init__(self,app,hosts):
        self.app=app
        self.hosts={h.lower().encode("ascii") for h in hosts}

    async def __call__(self,scope,receive,send):
        if scope["type"]=="http":
            values=[value.lower() for key,value in scope.get("headers",[]) if key.lower()==b"host"]
            if len(values)!=1 or values[0] not in self.hosts:
                await PlainTextResponse("Invalid Host header",status_code=421)(scope,receive,send)
                return
        await self.app(scope,receive,send)

def setup_server(store,verifier,public_url,origin_host=None,consent=None):
    html=(ROOT/"dist/workout-widget.html").read_text(encoding="utf-8")
    mcp=MCPServer("NoriKori Workout Edition",version="0.1.0",
        instructions="Self-hosted workout-only edition. Use the real workout plan or session widget for personal plans/training. "
        "Before a new plan or session retrieve get_account_generation; pass its generation as expected_generation. Use show_workout_template to mint a new plan card, or show_workout_session with exercises: []. For every write preserve the generation from the reviewed card or record. Read only relevant account records. "
        "Confirm destructive actions, including replacing active drafts and clearing records. Save only when explicitly asked or the user activates the card action. "
        "Use returned revisions; reopen on conflicts. Data pertains only to the OAuth-connected account. No nutrition, coach, wearable, or cloud NoriKori services.",
        token_verifier=verifier,
        auth=AuthSettings(issuer_url=AnyHttpUrl(verifier.issuer),resource_server_url=AnyHttpUrl(public_url),
                          required_scopes=["profile"],validate_token_resource=True))
    def tool(*,read_only=True,destructive=False,idempotent=True,widget=False,title=None):
        def register(fn):
            @wraps(fn)
            async def protected(*args,**kwargs):
                try:return await fn(*args,**kwargs)
                except ValidationError:raise ToolError("Invalid workout data. Reopen the record or correct the request.") from None
                except (ValueError,PermissionError) as exc:raise ToolError(str(exc)) from None
                except Exception:raise ToolError("Workout operation failed. Retry by first reopening the current record.") from None
            return mcp.tool(title=title,structured_output=True,
                annotations=ToolAnnotations(readOnlyHint=read_only,destructiveHint=destructive,idempotentHint=idempotent,openWorldHint=False),
                meta={**SECURITY,**(WIDGET if widget else {})})(protected)
        return register
    owner=lambda:current_identity().user_id

    @mcp.resource(URI,title="Workout Edition cards",mime_type="text/html;profile=mcp-app",
                  meta={"ui":{"csp":{"connectDomains":[],"resourceDomains":[]}}})
    def workout_widget()->str:return html

    @tool(title="Read current workout account generation")
    async def get_account_generation()->dict[str,Any]:
        """Read a non-sensitive reset generation before a new explicit workout action. Every mutation must pass the reviewed generation; a clear invalidates older requests/cards."""
        return {"generation":store.generation(owner())}

    @tool(widget=True,title="Open Workout Edition library")
    async def list_workout_plans(limit:Limit=50,offset:Offset=0)->dict[str,Any]:
        """Show saved personal workout plans in the actual interactive workout library. Does not save anything."""
        return store.plans(owner(),limit,offset)

    @tool(read_only=False,widget=True,title="Open editable workout plan",idempotent=False)
    async def show_workout_template(expected_generation:Revision,plan:WorkoutTemplatePayload|None=None)->dict[str,Any]:
        """Open a blank or prefilled unsaved editable plan card. Only a short-lived owner-bound creation intent is stored; no plan content is saved. Save only through the user's explicit action."""
        return store.issue_plan_intent(owner(),plan,expected_generation)

    @tool(read_only=False,title="Save workout plan")
    async def save_workout_plan(plan:WorkoutTemplatePayload,record_id:UUID,expected_generation:Revision)->dict[str,Any]:
        """Explicitly save a reviewed plan. Use the returned unsaved card ID and reviewed generation for idempotent retries; never refresh an old intent after clear."""
        return store.save_plan(owner(),plan,record_id,expected_generation)

    @tool(read_only=False,title="Update workout plan")
    async def update_workout_plan(plan_id:UUID,plan:WorkoutTemplatePayload,expected_revision:Revision,expected_generation:Revision)->dict[str,Any]:
        """Edit this account's existing plan only at the last reviewed revision."""
        return store.update_plan(owner(),plan_id,plan,expected_revision,expected_generation)

    @tool(read_only=False,destructive=True,title="Delete workout plan")
    async def delete_workout_plan(plan_id:UUID,expected_revision:Revision,expected_generation:Revision)->dict[str,Any]:
        """Delete the reviewed plan after confirmation and only at the expected revision."""
        return store.delete_plan(owner(),plan_id,expected_revision,expected_generation)

    @tool(read_only=False,widget=True,title="Start a workout")
    async def show_workout_session(session:WorkoutSessionPayload,expected_generation:Revision)->dict[str,Any]:
        """Open a native workout-session card; exercises=[] starts an empty session. Resumes existing active draft without overwriting."""
        return store.start(owner(),session,expected_generation)

    @tool(read_only=False,destructive=True,widget=True,title="Start saved workout plan")
    async def start_workout_plan(plan_id:UUID,expected_generation:Revision,replace_existing:bool=False,expected_draft_id:UUID|None=None,
                                 expected_draft_revision:Revision|None=None)->dict[str,Any]:
        """Start a saved plan. If active draft exists, return a conflict card. Replace only after explicit confirmation with its reviewed ID/revision."""
        return store.start_plan(owner(),plan_id,expected_generation,replace_existing,expected_draft_id,expected_draft_revision)

    @tool(widget=True,title="Resume workout")
    async def resume_workout_session()->dict[str,Any]:
        """Open the active workout's actual last saved draft."""
        return store.draft(owner())

    @tool(title="Read workout draft")
    async def get_workout_draft(draft_id:UUID|None=None)->dict[str,Any]:
        """Read active workout revision and sets without opening another widget."""
        return store.draft(owner(),draft_id)

    @tool(read_only=False,title="Sync reviewed workout draft")
    async def sync_workout_draft(draft_id:UUID,revision:Revision,session:WorkoutSessionPayload,expected_generation:Revision)->dict[str,Any]:
        """Sync edits only if current revision matches. Return a conflict rather than overwrite other changes."""
        return store.sync(owner(),draft_id,revision,session,expected_generation)

    @tool(read_only=False,title="Update one workout set")
    async def update_workout_draft_set(draft_id:UUID,exercise_id:UUID,set_index:Annotated[int,Field(ge=0,le=19)],
                                        changes:WorkoutDraftSetPatch,expected_revision:Revision,expected_generation:Revision)->dict[str,Any]:
        """Mark or correct just one exact set in the active workout after user request. Use the reviewed revision; stale edits report a conflict without changing other sets."""
        return store.patch_set(owner(),draft_id,exercise_id,set_index,changes,expected_revision,expected_generation)

    @tool(read_only=False,destructive=True,title="Discard workout draft")
    async def discard_workout_draft(draft_id:UUID,expected_revision:Revision,expected_generation:Revision)->dict[str,Any]:
        """Discard an unfinished draft only with explicit confirmation and expected revision."""
        return store.discard(owner(),draft_id,expected_revision,expected_generation)

    @tool(read_only=False,title="Finish and save workout")
    async def save_workout_session(record_id:UUID,revision:Revision,ended_at:AwareDatetime,session:WorkoutSessionPayload,expected_generation:Revision)->dict[str,Any]:
        """Finish a reviewed workout at the current revision. An empty session cannot be saved. Idempotent by workout ID."""
        return store.finish(owner(),record_id,revision,ended_at,session,expected_generation)

    @tool(title="Read workout history")
    async def list_workouts(limit:Limit=50,offset:Offset=0)->dict[str,Any]:
        """List completed personal workouts by date. Use show_saved_workout to review one in the native card."""
        return store.history(owner(),limit,offset)

    @tool(widget=True,title="Open saved workout recap")
    async def show_saved_workout(workout_id:UUID)->dict[str,Any]:
        """Open an actual stored completed workout recap, not a new synthetic workout."""
        return store.saved(owner(),workout_id)

    @tool(read_only=False,title="Edit saved workout")
    async def update_saved_workout(workout_id:UUID,session:WorkoutSessionPayload,expected_revision:Revision,expected_generation:Revision)->dict[str,Any]:
        """Update reviewed completed workout in place; stale revisions are rejected."""
        return store.update_saved(owner(),workout_id,expected_revision,session,expected_generation)

    @tool(read_only=False,destructive=True,title="Delete saved workout")
    async def delete_workout(workout_id:UUID,expected_revision:Revision,expected_generation:Revision)->dict[str,Any]:
        """Delete this account's reviewed completed workout only after confirmation."""
        return store.delete_saved(owner(),workout_id,expected_revision,expected_generation)

    @tool(read_only=False,destructive=True,title="Clear all Workout Edition records")
    async def clear_workout_records(confirmed:bool,expected_generation:Revision)->dict[str,Any]:
        """Delete all plans and workout records (including active draft) from this self-hosted account only after explicit confirmation. Does not erase exports, chat transcripts, backups, or OAuth account."""
        return store.clear_account(owner(),confirmed,expected_generation)

    # Optional operator-configured minimal consent UI for a separate Supabase OAuth project.
    # It stores sign-in credentials/session only transiently in browser JS memory.
    if consent:
        headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff",
                 "Content-Security-Policy":f"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' {consent['supabase_url']}; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"}
        @mcp.custom_route("/mcp/consent",methods=["GET"])
        async def consent_page(request):
            return Response((ROOT/"consent/index.html").read_bytes(),media_type="text/html",headers=headers)
        @mcp.custom_route("/mcp/consent.js",methods=["GET"])
        async def consent_script(request):
            return Response((ROOT/"consent/consent.js").read_bytes(),media_type="text/javascript",headers=headers)
        @mcp.custom_route("/mcp/consent.css",methods=["GET"])
        async def consent_styles(request):
            return Response((ROOT/"consent/consent.css").read_bytes(),media_type="text/css",headers=headers)
        @mcp.custom_route("/mcp/callback.js",methods=["GET"])
        async def consent_callback_script(request):
            return Response((ROOT/"consent/callback.js").read_bytes(),media_type="text/javascript",headers=headers)
        @mcp.custom_route("/mcp/consent-config",methods=["GET"])
        async def consent_config(request):
            return JSONResponse(consent,headers=headers)

    host=urlparse(public_url).netloc
    hosts=[host]+([origin_host] if origin_host and origin_host!=host else [])
    app=mcp.streamable_http_app(stateless_http=True,json_response=True,max_request_body_size=65536,
             transport_security=TransportSecuritySettings(allowed_hosts=hosts,allowed_origins=[public_url.removesuffix("/mcp")]))
    return StrictHost(app,hosts)

def https_url(raw,required_path=None):
    value=urlparse(raw)
    if any(c.isspace() or ord(c)<32 for c in raw) or value.scheme!="https" or not value.hostname or value.username or value.password or value.query or value.fragment or (required_path is not None and value.path!=required_path):
        raise ValueError("Set explicit HTTPS URL for this edition; no credentials, query, or fragment.")
    return raw

def create_app():
    # No insecure production mode; test-only verifier exists solely in tests.
    public_url=https_url(os.environ["WORKOUT_MCP_PUBLIC_URL"],"/mcp")
    supabase_url=https_url(os.environ["WORKOUT_MCP_SUPABASE_URL"],"")
    client_id=os.environ["WORKOUT_MCP_CLIENT_ID"].strip()
    if not client_id or len(client_id)>200:raise ValueError("Set the dedicated OAuth client ID.")
    origin=os.environ.get("WORKOUT_MCP_ORIGIN_HOST")
    if origin and (any(c.isspace() or ord(c)<32 for c in origin) or "/" in origin or "@" in origin or "*" in origin):raise ValueError("Origin host must be explicit, not wildcard.")
    store=Store(os.environ["WORKOUT_MCP_DB_PATH"])
    publishable=os.environ.get("WORKOUT_MCP_SUPABASE_PUBLISHABLE_KEY")
    callback=os.environ.get("WORKOUT_MCP_CALLBACK_URL")
    consent=None
    if publishable or callback:
        if not publishable or not callback:raise ValueError("Built-in consent UI needs both public key and exact callback URL.")
        # Never serve secret or service-role keys. Legacy JWT public keys must identify the anon role.
        if not publishable.startswith("sb_publishable_"):
            try: public_role=jwt.decode(publishable,options={"verify_signature":False}).get("role")
            except jwt.PyJWTError:public_role=None
            if public_role!="anon":raise ValueError("Use only the operator's publishable/anon key for consent UI.")
        consent={"supabase_url":supabase_url,"publishable_key":publishable,"client_id":client_id,
                 "callback_url":https_url(callback)}
    return setup_server(store,SupabaseTokenVerifier(supabase_url,public_url,client_id),public_url,origin,consent)
