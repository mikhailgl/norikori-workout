"""Local-only synthetic browser harness; not a deployment entry point."""
import json,sys,tempfile,os
from pathlib import Path
import uvicorn
from workout_mcp.server import setup_server
from workout_mcp.store import Store
from tests.auth_fixture import fixture,A,B

if __name__=="__main__":
    port=int(sys.argv[1]);base=f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory(prefix="workout-mcp-test-") as root:
        os.chmod(root,0o700)
        verifier,mint=fixture(base+"/mcp")
        app=setup_server(Store(Path(root)/"workouts.sqlite"),verifier,base+"/mcp")
        # Temporary signed synthetic tokens sent only over runner stdout pipe.
        print(json.dumps({"alice":mint(A),"bob":mint(B)}),flush=True)
        uvicorn.run(app,host="127.0.0.1",port=port,access_log=False,log_level="warning")
