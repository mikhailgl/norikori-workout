from datetime import datetime,timezone,timedelta
from uuid import uuid4
from pathlib import Path
import os
import pytest
from starlette.testclient import TestClient

from workout_mcp.server import setup_server,URI
from workout_mcp.store import Store
from tests.auth_fixture import fixture,A,B

@pytest.fixture
def session(tmp_path):
    os.chmod(tmp_path,0o700)
    path=tmp_path/"workouts.sqlite"
    store=Store(path)
    assert path.stat().st_mode & 0o077==0
    verifier,mint=fixture("http://testserver/mcp")
    app=setup_server(store,verifier,"http://testserver/mcp")
    with TestClient(app) as client:
        yield client,mint,path

def rpc(client,method,params=None,token=None):
    headers={"Accept":"application/json, text/event-stream"}
    if token:headers["Authorization"]="Bearer "+token
    return client.post("/mcp",headers=headers,json={"jsonrpc":"2.0","id":1,"method":method,"params":params or {}})

MUTATIONS={"show_workout_template","save_workout_plan","update_workout_plan","delete_workout_plan","show_workout_session","start_workout_plan",
    "sync_workout_draft","update_workout_draft_set","discard_workout_draft","save_workout_session","update_saved_workout",
    "delete_workout","clear_workout_records"}
def call(client,mint,name,args=None,who=A,bad=False):
    args=dict(args or {})
    if name in MUTATIONS:args.setdefault("expected_generation",0)
    result=rpc(client,"tools/call",{"name":name,"arguments":args},mint(who)).json()["result"]
    if bad:
        assert result["isError"],result
        return
    assert not result.get("isError"),result
    return result["structuredContent"]

def test_oauth_tools_and_resources_fail_closed(session):
    client,mint,_=session
    assert rpc(client,"tools/list").status_code==401
    assert rpc(client,"tools/list",token="x"*8193).status_code==401
    for claims in [{"resource":"https://wrong.example.test/mcp"},{"client_id":"other"},{"iss":"https://wrong.example.test"},
                   {"aud":"wrong"},{"scope":"email"},{"exp":1},{"is_anonymous":True},{"role":"anon"}]:
        assert rpc(client,"tools/list",token=mint(**claims)).status_code==401,claims
    metadata=client.get("/.well-known/oauth-protected-resource/mcp").json()
    assert metadata["resource"]=="http://testserver/mcp"
    assert metadata["authorization_servers"]==["https://identity.example.test/auth/v1"]
    tools=rpc(client,"tools/list",token=mint()).json()["result"]["tools"]
    names={t["name"]:t for t in tools}
    assert len(names)==19
    assert not any(word in name for name in names for word in ("meal","wearable","journal","coach"))
    assert names["show_workout_session"]["_meta"]["ui"]["resourceUri"]==URI
    assert names["delete_workout"]["annotations"]["destructiveHint"] is True
    for item in tools:
        assert item["_meta"]["securitySchemes"]==[{"type":"oauth2","scopes":["profile"]}]
        assert "owner" not in item["inputSchema"]["properties"] and "user_id" not in item["inputSchema"]["properties"]
    resource=rpc(client,"resources/read",{"uri":URI},mint()).json()["result"]["contents"][0]
    assert resource["mimeType"]=="text/html;profile=mcp-app"
    assert resource["_meta"]["ui"]["csp"]["connectDomains"]==[]
    assert "workout_coach_message" not in resource["text"] and "window.openai" not in resource["text"]

def test_two_accounts_canonical_lifecycle(session):
    client,mint,path=session
    c=lambda name,args=None,who=A,bad=False:call(client,mint,name,args,who,bad)
    plan={"name":"Synthetic plan","items":[{"ex":"Squat","sets":2,"reps":8},{"ex":"Row","sets":3,"reps":10}]}
    draft=c("show_workout_template",{"plan":plan})
    assert c("list_workout_plans")["records"]==[]
    args={"record_id":draft["record_id"],"plan":plan}
    c("save_workout_plan",args,B,bad=True)  # other account cannot redeem the intent
    c("save_workout_plan",{"record_id":str(uuid4()),"plan":plan},bad=True)
    saved=c("save_workout_plan",args)
    assert c("save_workout_plan",args)==saved
    assert c("list_workout_plans",who=B)["records"]==[]
    c("start_workout_plan",{"plan_id":saved["id"]},B,bad=True)
    c("update_workout_plan",{"plan_id":saved["id"],"plan":plan,"expected_revision":0},B,bad=True)
    c("delete_workout_plan",{"plan_id":saved["id"],"expected_revision":0},B,bad=True)
    updated=c("update_workout_plan",{"plan_id":saved["id"],"plan":{**plan,"name":"Edited"},"expected_revision":0})
    assert updated["revision"]==1
    c("delete_workout_plan",{"plan_id":saved["id"],"expected_revision":0},bad=True)
    workout=c("start_workout_plan",{"plan_id":saved["id"]})
    assert workout["widget"]=="workout-session"
    assert [len(e["sets"]) for e in workout["payload"]["exercises"]]==[2,3]
    assert c("start_workout_plan",{"plan_id":saved["id"]})["draft_conflict"]["existing"]["record_id"]==workout["record_id"]
    c("start_workout_plan",{"plan_id":saved["id"],"replace_existing":True},bad=True)
    c("get_workout_draft",{"draft_id":workout["record_id"]},B,bad=True)
    patch={"draft_id":workout["record_id"],"exercise_id":workout["payload"]["exercises"][0]["id"],"set_index":0,"changes":{"done":True,"weight":0},"expected_revision":0}
    c("update_workout_draft_set",patch,B,bad=True)
    touched=c("update_workout_draft_set",patch)
    assert touched["draft"]["payload"]["exercises"][0]["sets"][0]["done"]
    assert not touched["draft"]["payload"]["exercises"][0]["sets"][1]["done"]
    assert c("update_workout_draft_set",patch)["conflict"]
    workout=touched["draft"]
    for e in workout["payload"]["exercises"]:
        for s in e["sets"]:s["done"]=True;s["weight"]=0
    sync=c("sync_workout_draft",{"draft_id":workout["record_id"],"revision":1,"session":workout["payload"]})
    assert sync["draft"]["revision"]==2
    assert c("sync_workout_draft",{"draft_id":workout["record_id"],"revision":0,"session":workout["payload"]})["conflict"]
    c("discard_workout_draft",{"draft_id":workout["record_id"],"expected_revision":0},bad=True)
    end=(datetime.fromisoformat(workout["started_at"])+timedelta(minutes=45)).isoformat()
    finish={"record_id":workout["record_id"],"revision":2,"ended_at":end,"session":workout["payload"]}
    done=c("save_workout_session",finish)
    assert done["revision"]==3 and done["id"]==workout["record_id"]
    assert c("save_workout_session",finish)==done
    c("show_saved_workout",{"workout_id":done["id"]},B,bad=True)
    assert c("list_workouts",who=B)["records"]==[]
    recap=c("show_saved_workout",{"workout_id":done["id"]})
    assert recap["payload"]["exercises"][0]["sets"][0]["done"] is True
    assert recap["payload"]["exercises"][0]["sets"][0]["weight"]==0
    # A new Store instance sees the same persistent records.
    assert Store(path).saved(A,done["id"])["revision"]==3
    c("update_saved_workout",{"workout_id":done["id"],"session":done["payload"],"expected_revision":1},bad=True)
    c("update_saved_workout",{"workout_id":done["id"],"session":done["payload"],"expected_revision":3})
    c("delete_workout",{"workout_id":done["id"],"expected_revision":2},bad=True)
    empty=c("show_workout_session",{"session":{"title":"Workout","exercises":[]}},B)
    assert empty["payload"]["exercises"]==[]
    stale_unsaved=c("show_workout_template",{"plan":plan})
    c("clear_workout_records",{"confirmed":False},bad=True)
    assert c("clear_workout_records",{"confirmed":True})=={"deleted_plans":1,"deleted_workouts_and_drafts":1,"generation":1}
    assert c("list_workouts")["records"]==[]
    c("save_workout_plan",args,bad=True)  # formerly resurrected record
    c("save_workout_plan",{"record_id":stale_unsaved["record_id"],"plan":plan,"expected_generation":stale_unsaved["generation"]},bad=True)
    c("show_workout_session",{"session":{"title":"Stale new workout","exercises":[]}},bad=True)
    c("clear_workout_records",{"confirmed":True},bad=True)
    assert c("get_account_generation")["generation"]==1
    # Rewriting only the generation cannot redeem a pre-clear saved or unsaved ID.
    c("save_workout_plan",{**args,"expected_generation":1},bad=True)
    c("save_workout_plan",{"record_id":stale_unsaved["record_id"],"plan":plan,"expected_generation":1},bad=True)
    c("show_workout_template",{"plan":plan},bad=True)
    fresh=c("show_workout_template",{"expected_generation":1});assert fresh["generation"]==1
    assert fresh["payload"]["items"][0]["ex"]==""
    new=c("save_workout_plan",{"record_id":fresh["record_id"],"plan":plan,"expected_generation":1})
    c("delete_workout_plan",{"plan_id":new["id"],"expected_revision":0,"expected_generation":1})
    c("save_workout_plan",{"record_id":fresh["record_id"],"plan":plan,"expected_generation":1},bad=True)
    assert c("list_workout_plans")["records"]==[]
    assert c("get_account_generation",who=B)["generation"]==0
    assert c("get_workout_draft",who=B)["record_id"]==empty["record_id"]

def test_plan_intent_is_persistent_owner_bound_single_generation_and_expires(session):
    client,mint,path=session
    c=lambda name,args=None,who=A,bad=False:call(client,mint,name,args,who,bad)
    plan={"name":"Synthetic intent","items":[{"ex":"Squat","sets":2,"reps":8}]}
    card=c("show_workout_template",{"plan":plan})
    pending=c("show_workout_template",{"plan":plan})
    other=c("show_workout_template",{"plan":plan},B)
    expired=c("show_workout_template",{"plan":plan})
    # Only non-content identifiers and expiry persist; an expired intent cannot save.
    store=Store(path)
    with store.tx() as db:
        row=db.execute("select * from plan_intents where owner=? and id=?",(A,card["record_id"])).fetchone()
        assert set(row.keys())=={"owner","id","generation","expires_at"}
        db.execute("update plan_intents set expires_at=? where owner=? and id=?",("2000-01-01T00:00:00+00:00",A,expired["record_id"]))
    def args(card,generation):return {"record_id":card["record_id"],"expected_generation":generation,"plan":plan}
    c("save_workout_plan",args(expired,0),bad=True)
    c("save_workout_plan",args(other,0),bad=True)
    c("save_workout_plan",args(card,0),B,bad=True)
    saved=c("save_workout_plan",args(card,0))
    assert c("save_workout_plan",args(card,0))==saved
    c("clear_workout_records",{"confirmed":True})
    for stale in (card,pending,expired):
        for generation in (0,1):
            c("save_workout_plan",args(stale,generation),bad=True)
    assert not c("list_workout_plans")["records"]
    assert c("save_workout_plan",args(other,0),B)["id"]==other["record_id"]
    fresh=c("show_workout_template",{"expected_generation":1})
    assert c("save_workout_plan",args(fresh,1))["id"]==fresh["record_id"]
    with Store(path).tx() as db:
        assert not db.execute("select * from plan_intents where owner=?",(A,)).fetchall()

def test_invalid_raw_shapes_nonfinite_and_nested_owner_rejected(session):
    client,mint,_=session
    for plan in [
        {"name":"X"+" "*121,"items":[{"ex":"Squat","sets":1,"reps":1}]},
        {"name":"X","items":[{"ex":"Squat","sets":0,"reps":1}]},
        {"name":"X","items":[{"ex":"Squat","sets":1,"reps":1,"owner":B}]},
    ]:
        call(client,mint,"show_workout_template",{"plan":plan},bad=True)
    call(client,mint,"show_workout_session",{"session":{"title":"Test","exercises":[{"name":"X","sets":[{"done":True,"weight":10001}]}]}},bad=True)


def test_production_config_rejects_insecure_and_secret_keys(monkeypatch,tmp_path):
    from workout_mcp.server import create_app
    os.chmod(tmp_path,0o700)
    monkeypatch.setenv("WORKOUT_MCP_PUBLIC_URL","http://localhost:8769/mcp")
    monkeypatch.setenv("WORKOUT_MCP_SUPABASE_URL","https://identity.example.test")
    monkeypatch.setenv("WORKOUT_MCP_CLIENT_ID","synthetic-client")
    monkeypatch.setenv("WORKOUT_MCP_DB_PATH",str(tmp_path/"production-fixture.sqlite"))
    with pytest.raises(ValueError,match="HTTPS"):create_app()
    monkeypatch.setenv("WORKOUT_MCP_PUBLIC_URL","https://workout.example.test/mcp")
    monkeypatch.setenv("WORKOUT_MCP_CALLBACK_URL","https://chat.example.test/oauth/callback")
    monkeypatch.setenv("WORKOUT_MCP_SUPABASE_PUBLISHABLE_KEY","not-a-publishable-key")
    with pytest.raises(ValueError,match="publishable/anon"):create_app()
    monkeypatch.setenv("WORKOUT_MCP_SUPABASE_PUBLISHABLE_KEY","sb_publishable_synthetic")
    app=create_app()
    with TestClient(app,base_url="https://workout.example.test") as client:
        config=client.get("/mcp/consent-config")
        assert config.status_code==200
        assert config.headers["cache-control"]=="no-store"
        assert set(config.json())=={"supabase_url","client_id","publishable_key","callback_url"}
        assert client.get("/mcp/consent").status_code==200
        assert client.get("/mcp/consent.js").status_code==200
        assert client.get("/mcp/callback.js").status_code==200
        for route in ["/mcp/consent","/mcp/consent.js","/mcp/callback.js","/mcp/consent-config","/.well-known/oauth-protected-resource/mcp"]:
            assert client.get(route,headers={"Host":"evil.example.test"}).status_code==421
        range_response=client.get("/mcp/consent.js",headers={"Range":"bytes=0-1,1-2,2-3"})
        assert range_response.status_code==200 and "content-range" not in range_response.headers
        assert client.get("/.well-known/oauth-protected-resource/mcp").json()["resource"]=="https://workout.example.test/mcp"
        assert client.post("/mcp",headers={"Accept":"application/json, text/event-stream"},json={"jsonrpc":"2.0","id":1,"method":"tools/list"}).status_code==401
